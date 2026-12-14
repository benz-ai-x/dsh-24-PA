import { readFileSync } from 'node:fs';
import { OFFICIAL, type CliSource } from './cli-source.js';
import type { DshContext, ProfileContextService } from './host.js';

type Host = Pick<DshContext, 'get'>;
type App = 'wecom' | 'feishu';
type Supply = CliSource | 'missing';
type ComponentState = 'missing' | 'disabled' | 'pending' | 'failed' | 'incompatible' | 'broken' | 'loaded' | 'unknown';

// Narrow, read-only views of the host. Installation specs, user settings and
// raw diagnostics must never be returned in a readiness response.
interface Bundle {
  name: string;
  availability: 'profile' | 'installation' | 'missing';
  version?: string;
  enabled: boolean;
  installed: boolean;
  readOnlyReason?: string;
  error?: { code: string };
  rows: { entryId?: string; moduleName: string }[];
}
interface Entry {
  moduleName: string;
  enabled: boolean;
  entryId: string;
  readOnlyReason?: string;
  fiberPhase: 'pending' | 'loading' | 'active' | 'failed' | 'unloading' | null;
}
interface Manager {
  listBundles(filter: { names: string[] }): Promise<Bundle[]>;
  listPlugins(): Promise<Entry[]>;
}

function component(name: string, cli: Supply, bundles: Bundle[], entries: Entry[] | null, hmr: boolean) {
  const matches = bundles.filter(item => item.name === name);
  const bundle = matches.length === 1 ? matches[0] : undefined;
  const result = (state: ComponentState, canRetry = false) => ({
    state, cli, version: bundle?.version ?? null, reload: canRetry && hmr, hmr,
  });
  // rc.1 lists the on-demand catalog here, but the connector catalog lives
  // separately. A successful empty listing with no live entry is a real
  // absence. An unavailable manager or conflicting evidence is not.
  if (!bundle) return result(!matches.length && entries && !entries.some(entry => entry.moduleName === name)
    && cli !== 'official' ? 'missing' : 'unknown');
  if (bundle.error?.code === 'incompatible-version' || bundle.error?.code === 'unsupported-platform') return result('incompatible');
  if (bundle.error) return result('broken');
  const plugins = entries?.filter(entry => entry.moduleName === name);
  if (bundle.availability === 'missing') {
    if (bundle.installed || bundle.enabled) return result('broken');
    if (cli === 'official' || !plugins || plugins.length) return result('unknown');
    return result('missing');
  }
  if (!bundle.enabled) return result('disabled');
  if (!plugins || plugins.length > 1) return result('unknown');
  const rows = bundle.rows.filter(row => row.moduleName === name);
  if (rows.length !== 1) return result('unknown');
  const entry = plugins[0];
  if (!entry) return result('pending');
  if (entry.entryId !== rows[0]!.entryId) return result('unknown');
  if (!entry.enabled) return result('disabled');
  if (entry.fiberPhase === 'failed') return result('failed', !bundle.readOnlyReason && !entry.readOnlyReason);
  if (entry.fiberPhase !== 'active') return result('pending');
  return result(cli === 'missing' ? 'broken' : 'loaded');
}

/** A catalog entry is not proof of installation. A CLI is not proof of a live Loader entry. */
export async function inspectComponents(ctx: Host, supplies: Record<App, Supply>) {
  const manager = ctx.get('pluginManager') as Manager | undefined;
  const hmr = !!ctx.get('hmr');
  const names = [OFFICIAL.wecom.connector, OFFICIAL.lark.connector];
  let bundles: Bundle[] = [], entries: Entry[] | null = null;
  if (manager) {
    try {
      bundles = await manager.listBundles({ names });
      entries = await manager.listPlugins();
    } catch { /* Installation may be changing. Keep unknown facts unknown. */ }
  }
  return {
    wecom: component(OFFICIAL.wecom.connector, supplies.wecom, bundles, entries, hmr),
    feishu: component(OFFICIAL.lark.connector, supplies.feishu, bundles, entries, hmr),
  };
}

/** Only the launcher's own manifest identifies this instance. Provider registration is local metadata,
 * whereas discovering models or proving a successful conversation can contact a remote account. */
export function installationHost(ctx: Host) {
  const profile = ctx.get('profileContext') as ProfileContextService | undefined;
  let model: 'registered' | 'missing' | 'unknown' = 'unknown';
  let version: string | null = null, compatibility: 'compatible' | 'incompatible' | 'unknown' = 'unknown';
  try {
    const providers = ctx.get('llm')?.listProviders();
    if (Array.isArray(providers)) model = providers.length ? 'registered' : 'missing';
  } catch { /* Optional service unavailable. */ }
  if (profile?.installAnchor) {
    try {
      const host = JSON.parse(readFileSync(profile.installAnchor, 'utf8'));
      const required = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).engines?.dsh;
      if (host.name === '@deepseek-ai/dsh' && typeof host.version === 'string' && host.version) {
        version = host.version;
        if (required) compatibility = version === required ? 'compatible' : 'incompatible';
      }
    } catch { /* The optional peer dependency could resolve to a different installation. */ }
  }
  return { profile: profile?.name ?? null, version, compatibility, model };
}
