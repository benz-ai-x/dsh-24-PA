import type { PaConfig } from './config.js';
import { effectiveSources, type SourceConfiguration, type SourcePlatform } from './source-config.js';

export interface Preferences {
  name: string;
  reminderMinutes: number;
  quiet: boolean;
  quietStart: string;
  quietEnd: string;
  /** Preferred platform only when no particular destination is selected. */
  calendar: SourcePlatform | null;
  todo: SourcePlatform | null;
  notify: SourcePlatform | 'weixin' | null;
  todoFilter: 'responsible' | 'following' | 'assigned' | 'creator' | 'all' | null;
}
export const DEFAULT_PREFERENCES: Preferences = {
  name: '', reminderMinutes: 5, quiet: false, quietStart: '22:00', quietEnd: '08:00',
  calendar: null, todo: null, notify: null, todoFilter: null,
};

export function validatePreferences(input: unknown): Preferences {
  if (input === undefined) return { ...DEFAULT_PREFERENCES };
  if (!input || typeof input !== 'object' || Array.isArray(input)
      || Object.keys(input).some(k => !Object.hasOwn(DEFAULT_PREFERENCES, k))) throw new Error('preferences 仅接受已知的偏好字段。');
  const value = { ...DEFAULT_PREFERENCES, ...input };
  if (typeof value.name !== 'string' || [...value.name].length > 32 || /[\u0000-\u001f\u007f]/.test(value.name)) {
    throw new Error('preferences.name 请填写最多 32 个字的单行称呼。');
  }
  if (!Number.isInteger(value.reminderMinutes) || value.reminderMinutes < 0 || value.reminderMinutes > 1440) {
    throw new Error('preferences.reminderMinutes 必须为 0–1440 的整数。');
  }
  if (typeof value.quiet !== 'boolean') throw new Error('preferences.quiet 必须是布尔值。');
  for (const key of ['quietStart', 'quietEnd'] as const) {
    if (typeof value[key] !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value[key])) throw new Error('preferences.' + key + ' 请使用 HH:mm。');
  }
  if (value.quiet && value.quietStart === value.quietEnd) throw new Error('preferences.quietEnd 不能与开始时间相同。');
  for (const key of ['calendar', 'todo', 'notify'] as const) {
    const choices = key === 'notify' ? [null, 'feishu', 'wecom', 'weixin'] : [null, 'feishu', 'wecom'];
    if (!choices.includes(value[key])) throw new Error('preferences.' + key + ' 渠道无效。');
  }
  if (![null, 'all', 'responsible', 'following', 'assigned', 'creator'].includes(value.todoFilter)) throw new Error('preferences.todoFilter 筛选项无效。');
  return { ...value, name: value.name.trim() };
}

/** Use local clock readings, including DST gaps and repeated hours. */
export function quietUntil(prefs: Preferences | undefined, timeZone: string, now: number): Date | null {
  if (!prefs?.quiet) return null;
  const fmt = new Intl.DateTimeFormat('en-GB', { timeZone, hourCycle: 'h23', hour: '2-digit', minute: '2-digit' });
  const { quietStart: start, quietEnd: end } = prefs;
  const inWindow = (ms: number) => {
    const value = fmt.format(ms);
    return start < end ? start <= value && value < end : start <= value || value < end;
  };
  if (!inWindow(now)) return null;
  // A clock change can skip the end minute. Find the first unmuted instant.
  let at = now - now % 60000;
  const minute = (time: string) => 60 * Number(time.slice(0, 2)) + Number(time.slice(3));
  at += ((minute(end) - minute(fmt.format(now)) + 1440) % 1440) * 60000;
  if (!inWindow(at) && inWindow(at - 60000)) return new Date(at);
  for (let ms = now - now % 60000 + 60000; ms <= now + 26 * 3600000; ms += 60000) {
    if (!inWindow(ms)) return new Date(ms);
  }
  return new Date(at);
}

export function draftDefaults(prefs: Preferences, sources: SourceConfiguration) {
  const destination = (domain: 'calendar' | 'todo') => {
    if (prefs[domain]) return { platform: prefs[domain] };
    const target = sources.entries.find(row => row.id === sources.defaults[domain] && row.domain === domain);
    return target ? { platform: target.platform, id: target.id } : undefined;
  };
  return { calendar: destination('calendar'), todo: destination('todo'), reminderMinutes: prefs.reminderMinutes };
}

/** The draft editor sees only enabled writable locations and the owner's saved defaults. */
export function desktopDraftPreferences(config: Parameters<typeof effectiveSources>[0] & Pick<PaConfig, 'mode' | 'preferences'>) {
  const sources = effectiveSources(config);
  const destinations = config.mode === 'feishu' ? sources.entries.filter(row => row.enabled && row.access === 'readwrite')
    .map(({ id, name, domain, platform }) => ({ id, name, domain, platform })) : [];
  return { destinations, meetingDurationMinutes: sources.meetingDurationMinutes,
    defaults: draftDefaults(config.preferences, sources), notify: config.preferences?.notify ?? 'none' as const };
}
