import { isDeepStrictEqual } from 'node:util';
import type { PaConfig } from './config.js';
import { effectiveSources, type SourceConfiguration } from './source-config.js';

/** The three existing configuration boundaries that need an explanation before saving. */
export function configurationImpactKinds(config: PaConfig, next: PaConfig, secretKeys: string[]) {
  const changed = (keys: (keyof PaConfig)[]) => keys.some(key => !isDeepStrictEqual(next[key], config[key]));
  const identity = changed(['mode', 'ownerOpenId', 'larkProfile', 'appIdEnv', 'appSecretEnv'])
    || secretKeys.some(key => key === 'feishuAppId' || key === 'feishuAppSecret');
  const postgres = changed(['pgDsnEnv']) || secretKeys.includes('pgDsn');
  // A label-only edit does not change identity, access, query scope or routing.
  const withoutNames = ({ entries, ...sources }: SourceConfiguration) => ({
    ...sources, entries: entries.map(({ name: _name, ...entry }) => entry),
  });
  const targets = changed(['calendarChannel', 'todoChannel', 'notifyChannel', 'calendarId', 'tasklistId', 'folderToken', 'wikiNodeToken'])
    || !isDeepStrictEqual(withoutNames(effectiveSources(next)), withoutNames(effectiveSources(config)));
  return { identity, targets, postgres };
}
