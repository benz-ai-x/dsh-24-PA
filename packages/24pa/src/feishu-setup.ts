import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { DEFAULT_CONFIG, type PaConfig } from './config.js';
import type { Repos } from './repo/index.js';
import type { SourceRegistry } from './source-registry.js';
import type { WorkspacePreferences } from './workspace-config.js';
import { CliUnavailableError } from './cli-source.js';
import { LarkCliError, verifiedLarkUser } from './lark.js';
import { withExecutionSignal } from './execution-cancellation.js';
import { effectiveSources, selectSource, sourceConfigurationFingerprint } from './source-config.js';
import { checkNameAvailable, configuredId, identifier, inspectResource, listResources, resourcePatch, SetupError, type Resource, type ResourceKind } from './feishu-resources.js';
import { hash } from './util.js';

export function knownTenant(tenant: unknown): tenant is string {
  return typeof tenant === 'string' && !!tenant && tenant.trim() === tenant && tenant !== 'unknown';
}

type Input = Record<string, unknown>;
type Impact = Awaited<ReturnType<WorkspacePreferences['impact']>>;
type Identity = { appId: string; owner: string; tenant: string; name: string };
interface Context {
  binding: string; version: string; sourceHash: string; config: PaConfig; repos: Repos<'bindings' | 'health'>;
  appId: string; credentials: boolean; connected: boolean; run(args: string[]): Promise<any>;
  sources: Pick<SourceRegistry, 'check' | 'list'>;
}
interface Dependencies {
  context(binding: string): Context;
  read<T>(work: () => Promise<T>): Promise<T>;
  impact: WorkspacePreferences['impact'];
  save: WorkspacePreferences['update'];
}
type Page = { kind: ResourceKind; items: Resource[]; parent?: Resource; cursor?: string };
type Preview = { ticket: string } & (
  | { action: 'create'; kind: 'folder' | 'tasklist'; parent?: Resource; name: string; key: string }
  | { action: 'bind' | 'save' | 'enable' | 'messages'; resources: Resource[]; patch: Input; impact: Impact }
);
type Session = {
  token: string; identity: Identity; expires: number; binding: string; version: string;
  page?: Page; preview?: Preview;
};
const kinds: ResourceKind[] = ['calendar', 'tasklist', 'folder'];
const scope = (kind: ResourceKind) => 'feishu.resource:' + kind;
const sameAccount = (a: Identity, b: Identity) => a.appId === b.appId && a.owner === b.owner && a.tenant === b.tenant;
const asUser = (ctx: Context) => (args: string[]) => ctx.run([...args, '--as', 'user']);
const pin = (owner: string) => 'feishu-setup:owner:' + hash(owner);

// Binding an untouched demo materializes legacy rows. Preferences may already
// have materialized them without an owner. Only mark the actual placeholders.
function demoPlaceholders(config: PaConfig) {
  const sources = effectiveSources(config);
  return effectiveSources(DEFAULT_CONFIG).entries.filter(row => {
    const entry = sources.entries.find(item => item.id === row.id);
    return entry && (!entry.ownerId || entry.ownerId === config.ownerOpenId) &&
      !sources.mappings.some(mapping => mapping.sourceId === row.id) &&
      isDeepStrictEqual(entry, { ...row, ownerId: entry.ownerId });
  });
}

async function messagesPlan(ctx: Context) {
  const { config } = ctx;
  const sources = structuredClone(effectiveSources(config));
  const binding = await ctx.repos.health.monitor(pin(config.ownerOpenId));
  const patch: Input = { mode: 'feishu', sources };
  const retained: Resource[] = [];
  const generated = binding?.demoDefaults as string[] | undefined;
  for (const row of demoPlaceholders(config)) {
    // Older bindings cannot distinguish a selected primary calendar from
    // the demo row. Login failures and retention can erase health receipts.
    if (row.domain === 'calendar' && !generated) {
      retained.push({ kind: 'calendar', id: row.resourceId, name: row.name, primary: true, access: 'unknown' });
      continue;
    }
    if (!binding || (generated && !generated.includes(row.id))) continue;
    if (row.domain === 'calendar' && binding.primaryCalendar) continue;
    sources.entries = sources.entries.filter(entry => entry.id !== row.id);
    if (sources.defaults[row.domain] === row.id) {
      sources.defaults[row.domain] = null;
      if (row.domain === 'calendar' && config.calendarId === row.resourceId) patch.calendarId = '';
    }
  }
  return { patch, retained };
}

// A confirmed login can predate the first incoming event. Keep it separate from
// actual traffic, and keep accepting legacy CLI replies with no tenant when
// the owner never confirmed one.
export async function feishuBindingConflict(repos: Context['repos'], owner: string, appId: string, tenant: string,
  { requireEstablishedTenant = false, requireUniqueTenant = false } = {}) {
  const saved = await repos.health.monitor(pin(owner));
  if (saved && saved.appId !== appId) return 'app';
  if (saved?.tenant && saved.tenant !== tenant) return 'tenant';
  if (tenant && appId) {
    const tenants = await repos.bindings.tenantsFor(appId, owner);
    if (requireUniqueTenant && !saved?.tenant && tenants.length > 1) return 'tenant';
    // A review click cannot be the first evidence of the tenant it claims.
    if ((tenants.length || (requireEstablishedTenant && !saved?.tenant)) && !tenants.includes(tenant)) return 'tenant';
  }
  return null;
}

/** Only a small category crosses the RPC boundary. CLI stderr may contain an OAuth link. */
function problem(error: unknown): string {
  if (error instanceof SetupError) return error.message;
  if (error instanceof CliUnavailableError) return 'connector';
  if (error instanceof LarkCliError) {
    const detail = (error.detail as any)?.error;
    if (error.outcome === 'unknown') return 'timeout';
    if (detail?.subtype === 'not_configured') return 'unconfigured';
    const code = String(detail?.code ?? '');
    if (['404','1470404','1061003','1061043','191004'].includes(code) || /not.found|deleted|不存在|已删除/i.test(error.message)) return 'deleted';
    if (['401','99991663','99991668'].includes(code) || /expired|not.logged.in|登录失效|已过期/i.test(error.message)) return 'expired';
    if (['403','1470403','99991672','1061004'].includes(code) || /permission|scope|forbidden|denied|权限|未授权/i.test(error.message)) return 'denied';
    return 'unavailable';
  }
  if ((error as any)?.code === 'workspace_config_not_applied') return 'notApplied';
  return 'changed';
}

async function evidence(ctx: Context, id: string, verified: boolean, detail: Input) {
  await ctx.repos.health.save({ scope: id, checkedAt: new Date().toISOString(), configVersion: ctx.version,
    state: verified ? 'verified' : 'unverified', coverage: '本人按需核验飞书登录或指定资源的读取权限',
    impact: '不证明写入、机器人收发或审核回调。', message: verified ? '本次只读核验通过。' : '本次未能核实，请在飞书接入中重新检查。',
    nextSteps: verified ? [] : ['在飞书接入中核对账号和资源。'], detail });
}

async function login(ctx: Context, expected?: Identity): Promise<Identity> {
  let signedIn = false;
  try {
    const data = await ctx.run(['auth', 'status', '--verify']);
    const user = data?.identities?.user;
    if (!user?.openId || ['missing','not_configured'].includes(user.status)) throw new SetupError('signedOut');
    if (!verifiedLarkUser(data)) throw new SetupError('expired');
    signedIn = true;
    const account = { appId: identifier(data.appId), owner: identifier(user.openId), name: typeof user.userName === 'string' ? user.userName : '',
      tenant: data.tenantKey || user.tenantKey ? identifier(data.tenantKey ?? user.tenantKey) : '' };
    const bound = ctx.config.ownerOpenId;
    if ((ctx.appId && account.appId !== ctx.appId) || (expected && account.appId !== expected.appId)) throw new SetupError('app');
    if ((bound && account.owner !== bound) || (expected && account.owner !== expected.owner)) throw new SetupError('owner');
    if (data.tenantKey && user.tenantKey && data.tenantKey !== user.tenantKey) throw new SetupError('tenant');
    if (expected && !sameAccount(account, expected)) throw new SetupError('tenant');
    if (bound) {
      const conflict = await feishuBindingConflict(ctx.repos, bound, account.appId, account.tenant);
      if (conflict) throw new SetupError(conflict);
      const actual = { ownerId: account.owner, authority: 'app:' + account.appId + ':tenant:' + (account.tenant || 'unverified') };
      const observed = await ctx.repos.health.observeIdentity('feishu', actual);
      if (observed.changed) await ctx.repos.health.acceptIdentity('feishu', actual);
      await evidence(ctx, 'feishu.identity', true, { openId: account.owner, appId: account.appId, profile: ctx.config.larkProfile, tenantKey: account.tenant || null });
      await evidence(ctx, 'feishu.tenant', !!account.tenant, {});
      await evidence(ctx, 'feishu.application', account.appId === ctx.appId, { appId: account.appId });
    }
    await evidence(ctx, 'feishu.login', true, {});
    return account;
  } catch (error) {
    await evidence(ctx, 'feishu.login', signedIn, signedIn ? {} : { reason: problem(error) });
    if (ctx.config.ownerOpenId) {
      await evidence(ctx, 'feishu.identity', false, { reason: problem(error) });
      await evidence(ctx, 'feishu.tenant', false, { reason: problem(error) });
      await evidence(ctx, 'feishu.application', false, { reason: problem(error) });
      for (const kind of kinds) {
        if (configuredId(ctx.config, kind)) await evidence(ctx, scope(kind), false, { reason: problem(error) });
      }
    }
    throw error;
  }
}

async function checkTarget(ctx: Context, account: Identity, kind: ResourceKind, id: string, expected?: Resource) {
  const result = await inspectResource(asUser(ctx), account.owner, kind, id, expected?.primary);
  if (expected && (result.id !== expected.id || (expected.name && result.name && expected.name !== result.name))) throw new SetupError('changed');
  if (kind === 'folder' && expected) result.name = expected.name;
  return result;
}

async function recheck(ctx: Context, session: Session, targets: Resource[], afterSave = false) {
  const results: Resource[] = [];
  for (const item of targets) {
    const id = afterSave ? configuredId(ctx.config, item.kind) : item.id;
    try {
      const next = await checkTarget(ctx, session.identity, item.kind, id, item);
      if (item.shared !== next.shared || item.access !== next.access) throw new SetupError('changed');
      if (afterSave && item.kind !== 'folder') {
        const domain = item.kind === 'calendar' ? 'calendar' : 'todo';
        const { source } = selectSource(effectiveSources(ctx.config), domain, {}, false);
        if (source.platform !== 'feishu' || source.resourceId !== id) throw new SetupError('changed');
        if (ctx.config.mode === 'feishu') {
          const proof = await ctx.sources.check(source.id);
          if (proof.state !== 'verified' || proof.capabilities.read !== 'allowed' || proof.resource?.id !== item.id ||
            proof.identity?.authority !== 'app:' + session.identity.appId || proof.identity.ownerId !== session.identity.owner) throw new SetupError('changed');
        }
      }
      results.push(next);
    } catch (error) {
      if (id === configuredId(ctx.config, item.kind)) await evidence(ctx, scope(item.kind), false, { reason: problem(error) });
      throw error;
    }
  }
  await login(ctx, session.identity);
  if (afterSave) for (const item of results) await evidence(ctx, scope(item.kind), true, {
    id: item.kind, value: configuredId(ctx.config, item.kind), access: item.access, resourceId: item.id,
  });
}

/** Only the host can issue an identity, choose from the returned page or prepare a patch.
 * The UI returns opaque tickets. A later confirmation rechecks identity and versions. */
export class FeishuSetup {
  private readonly sessions = new Map<string, Session>();
  constructor(private readonly deps: Dependencies) {}

  async handle(input: Input, signal?: AbortSignal) {
    const workspaceBinding = typeof input.workspaceBinding === 'string' ? input.workspaceBinding : '';
    const timeout = AbortSignal.timeout(45_000);
    const request = signal ? AbortSignal.any([timeout, signal]) : timeout;
    try {
      const result = await withExecutionSignal(request, async () => {
        if (input.op === 'cancel') {
          if (this.sessions.get(String(input.token))?.binding === workspaceBinding) this.sessions.delete(String(input.token));
          return {};
        }
        if (input.op === 'confirm') return this.confirm(workspaceBinding, input);
        return this.deps.read(() => this.prepare(this.context(workspaceBinding), input));
      });
      return { workspaceBinding, ...result };
    } catch (error) {
      return { workspaceBinding, problem: request.aborted ? 'timeout' : problem(error) };
    }
  }

  private context(binding: string): Context {
    const ctx = this.deps.context(binding);
    if (!binding || ctx.binding !== binding) throw new SetupError('changed');
    if (ctx.config.storage !== 'sqlite') throw new SetupError('storage');
    return ctx;
  }

  private session(ctx: Context, token: unknown): Session {
    const item = this.sessions.get(String(token));
    if (!item || item.expires <= Date.now()) throw new SetupError('stale');
    if (ctx.binding !== item.binding || ctx.version !== item.version) throw new SetupError('changed');
    return item;
  }

  private async start(ctx: Context, identity: Identity) {
    for (const [key, old] of this.sessions) if (old.expires <= Date.now() || old.binding !== ctx.binding ||
      old.version !== ctx.version || !sameAccount(identity, old.identity)) this.sessions.delete(key);
    if (this.sessions.size >= 24) this.sessions.delete(this.sessions.keys().next().value!);
    const session: Session = { token: randomUUID(), identity, expires: Date.now() + 300_000, binding: ctx.binding, version: ctx.version };
    this.sessions.set(session.token, session);
    const bound = !!ctx.config.ownerOpenId;
    let preview;
    if (!bound) {
      const patch: Input = { ownerOpenId: identity.owner };
      // An untouched demo has no historical targets. Don't duplicate its blank legacy entries.
      if (!ctx.config.sources && ctx.config.calendarId === 'primary' && !ctx.config.tasklistId) {
        patch.sources = effectiveSources({ ...ctx.config, ownerOpenId: identity.owner });
      }
      preview = await this.preview(ctx, session, 'bind', patch, []);
    }
    return { token: session.token, expires: session.expires, configVersion: ctx.version, account: identity, bound, credentials: ctx.credentials, connected: ctx.connected,
      mode: ctx.config.mode, checkedAt: new Date().toISOString(), preview };
  }

  private async preview(ctx: Context, session: Session, action: 'bind' | 'save' | 'enable' | 'messages', patch: Input, resources: Resource[]) {
    const impact = await this.deps.impact(patch, [], ctx.binding);
    if (impact.pendingSavedChanges) throw new SetupError('changed');
    const ticket = randomUUID();
    session.preview = { action, patch, impact, resources, ticket };
    return { action, impact, resources, ticket };
  }

  private async prepare(ctx: Context, input: Input): Promise<Input> {
    if (input.op === 'check') return this.start(ctx, await login(ctx));
    const session = this.session(ctx, input.token);
    if (!ctx.config.ownerOpenId) throw new SetupError('unbound');
    const previous = session.page;
    session.preview = undefined;
    const owner = session.identity.owner;
    await login(ctx, session.identity);
    if (input.op === 'messagesPreview') {
      if (ctx.config.mode !== 'demo' || !ctx.credentials) throw new SetupError('credentials');
      const { patch, retained } = await messagesPlan(ctx);
      // Display the retained registration for review. The saved ticket has
      // no resource targets to probe or treat as a new selection on confirm.
      const preview = await this.preview(ctx, session, 'messages', patch, []);
      return { preview: { ...preview, resources: retained } };
    }
    if (input.op === 'enablePreview') {
      if (ctx.config.mode !== 'demo' || !ctx.credentials) throw new SetupError('credentials');
      const targets: Resource[] = [];
      for (const kind of kinds) {
        const id = configuredId(ctx.config, kind);
        if (!id) throw new SetupError('partial');
        if (kind !== 'folder') {
          const { source } = selectSource(effectiveSources(ctx.config), kind === 'calendar' ? 'calendar' : 'todo', {}, false);
          if (source.platform !== 'feishu' || source.resourceId !== id) throw new SetupError('ambiguous');
        }
        targets.push(await checkTarget(ctx, session.identity, kind, id));
      }
      if (ctx.config.wikiNodeToken) await asUser(ctx)(['wiki', '+node-get', '--node-token', ctx.config.wikiNodeToken]);
      return { preview: await this.preview(ctx, session, 'enable', { mode: 'feishu' }, targets) };
    }
    if (input.op === 'list') {
      const kind = input.kind as ResourceKind;
      if (!kinds.includes(kind)) throw new SetupError('invalid');
      let parent: Resource | undefined, cursor: string | undefined;
      if (input.next === true) {
        if (!previous?.cursor || previous.kind !== kind) throw new SetupError('stale');
        ({ parent, cursor } = previous);
      } else if (input.into !== undefined) {
        parent = previous?.items.find(row => row.id === input.into);
        if (kind !== 'folder' || !parent || parent.kind !== 'folder') throw new SetupError('stale');
      }
      const result = await listResources(asUser(ctx), owner, { kind, parent: parent?.id, cursor });
      await login(ctx, session.identity);
      const page = { kind, items: result.items, parent, cursor: result.cursor };
      session.page = page;
      return { page: { kind, parent, items: page.items, more: !!page.cursor } };
    }
    if (!previous) throw new SetupError('stale');
    const { kind, parent } = previous;
    if (input.op === 'createPreview' && kind !== 'calendar') {
      const name = typeof input.name === 'string' ? input.name.trim().normalize() : '';
      if (!name || /[\u0000-\u001f\u007f]/.test(name) || name.length > 100 || Buffer.byteLength(name) > 256) throw new SetupError('name');
      const key = 'feishu-setup:create:' + hash(JSON.stringify([owner, session.identity.appId, kind, parent?.id, name]));
      await checkNameAvailable(asUser(ctx), owner, { kind, parent: parent?.id }, name);
      if (await ctx.repos.health.monitor(key)) throw new SetupError('reconcile');
      const ticket = randomUUID();
      session.preview = { action: 'create', kind, parent, name, key, ticket };
      return { preview: { action: 'create', kind, name, parent, ticket } };
    }
    if (input.op !== 'preview') throw new SetupError('invalid');
    const selected = previous.items.find(item => item.id === input.id);
    if (!selected) throw new SetupError('stale');
    if (selected.access === 'denied' || selected.access === 'deleted') throw new SetupError(selected.access);
    const item = await checkTarget(ctx, session.identity, kind, selected.id, selected);
    return { preview: await this.preview(ctx, session, 'save', resourcePatch(ctx.config, item), [item]) };
  }

  // Called under the exclusive configuration transition, after the version
  // and owner checks. The pin must survive a crash or a failed reload.
  private async reserveOwner(binding: string, session: Session) {
    const ctx = this.context(binding);
    this.session(ctx, session.token);
    const { appId, tenant, owner } = session.identity;
    const key = pin(owner), record = { appId, tenant, attempt: randomUUID(), demoDefaults: demoPlaceholders(ctx.config).map(row => row.id) };
    const repo = ctx.repos.health;
    if (await repo.reserveMonitor(key, record)) return () => repo.releaseMonitor(key, record);
    const saved = await repo.monitor(key);
    if (saved?.appId !== appId || saved.tenant !== tenant) throw new SetupError('changed');
  }

  private async confirm(binding: string, input: Input): Promise<Input> {
    const { session, preview, baseline } = await this.deps.read(async () => {
      const ctx = this.context(binding), session = this.session(ctx, input.token);
      const preview = session.preview;
      if (!preview || preview.ticket !== input.ticket || input.confirm !== true) throw new SetupError('stale');
      session.preview = undefined;
      return { session, preview, baseline: { hash: ctx.sourceHash, sources: sourceConfigurationFingerprint(effectiveSources(ctx.config)) } };
    });
    if (preview.action === 'create') return this.deps.read(() => this.create(this.context(binding), session, preview));
    if (input.impactVersion !== preview.impact.version) throw new SetupError('changed');
    // updateWorkspaceConfig owns the exclusive transition. No workspace lease crosses this boundary.
    await this.deps.save(preview.patch, { binding, sourcesHash: baseline.sources, sourceHash: baseline.hash,
      impactVersion: preview.impact.version, verifyTarget: async () => {
        const ctx = this.context(binding);
        this.session(ctx, session.token);
        await login(ctx, session.identity);
        if (preview.action === 'messages') {
          if (!ctx.credentials) throw new SetupError('credentials');
          if (!isDeepStrictEqual(preview.patch, (await messagesPlan(ctx)).patch)) throw new SetupError('changed');
        }
        if (preview.resources.length) await recheck(ctx, session, preview.resources);
        if (preview.action === 'enable' && ctx.config.wikiNodeToken) await asUser(ctx)(['wiki', '+node-get', '--node-token', ctx.config.wikiNodeToken]);
        this.session(ctx, session.token);
      },
      reserveOwner: preview.action === 'bind' ? () => this.reserveOwner(binding, session) : undefined,
    });
    this.sessions.delete(session.token);
    try {
      return await this.deps.read(async () => {
        const ctx = this.context(binding);
        if (ctx.config.ownerOpenId !== session.identity.owner || (['enable','messages'].includes(preview.action) && ctx.config.mode !== 'feishu')) throw new SetupError('changed');
        // Selecting the primary calendar can leave every configuration field
        // unchanged. Keep the confirmed choice independent of live health.
        const primary = preview.resources.find(item => item.kind === 'calendar' && item.primary);
        if (primary) {
          const key = pin(session.identity.owner), record = await ctx.repos.health.monitor(key);
          if (record) await ctx.repos.health.saveMonitor(key, { ...record, primaryCalendar: primary.id });
        }
        await recheck(ctx, session, preview.resources, true);
        return { ...await this.start(ctx, session.identity), saved: preview.action, resources: preview.resources };
      });
    } catch (error) {
      return { saved: preview.action, problem: problem(error) };
    }
  }

  private async create(ctx: Context, session: Session, preview: Extract<Preview, { action: 'create' }>): Promise<Input> {
    const { kind, name, parent, key } = preview;
    this.session(ctx, session.token);
    await login(ctx, session.identity);
    const run = asUser(ctx);
    await checkNameAvailable(run, session.identity.owner, { kind, parent: parent?.id }, name);
    await login(ctx, session.identity);
    this.session(ctx, session.token);
    const repo = ctx.repos.health;
    if (!await repo.reserveMonitor(key, { state: 'pending' })) throw new SetupError('reconcile');
    let id: string;
    try {
      const data = kind === 'folder'
        ? await run(['drive', 'files', 'create_folder', '--data', JSON.stringify({ folder_token: parent?.id ?? '', name })])
        : await run(['task', 'tasklists', 'create', '--data', JSON.stringify({ name })]);
      id = identifier(kind === 'folder' ? data?.token : data?.tasklist?.guid);
      await repo.saveMonitor(key, { state: 'created', id });
    } catch (error) {
      const reason = problem(error);
      await repo.saveMonitor(key, { state: 'unknown', reason });
      return { problem: 'reconcile', reason };
    }
    try {
      await login(ctx, session.identity);
      const item = await checkTarget(ctx, session.identity, kind, id);
      if (item.name && item.name !== name) throw new SetupError('changed');
      item.name = name;
      session.page = { kind, parent, items: [item] };
      return { created: item, page: { ...session.page, more: false } };
    } catch (error) {
      return { problem: 'reconcile', reason: problem(error) };
    }
  }
}
