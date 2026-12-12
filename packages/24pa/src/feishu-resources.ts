import { randomUUID } from 'node:crypto';
import type { PaConfig } from './config.js';
import { effectiveSources, type SourceRegistration } from './source-config.js';

export class SetupError extends Error {}
export type ResourceKind = 'calendar' | 'tasklist' | 'folder';
export type Resource = {
  kind: ResourceKind; id: string; name: string; primary?: boolean; shared?: boolean;
  access: 'read' | 'write' | 'unknown' | 'deleted' | 'denied';
};
export type RunUser = (args: string[]) => Promise<any>;
const text = (value: unknown) => typeof value === 'string' ? value.trim() : '';
export function identifier(value: unknown): string {
  if (!text(value) || /[\u0000-\u001f\u007f]/.test(String(value)) || text(value).length > 256) throw new SetupError('invalid');
  return text(value);
}

export function feishuCalendarAccess(row: any) {
  const role = String(row?.role ?? 'unknown');
  const readable = !row?.is_deleted && ['reader', 'writer', 'owner'].includes(role);
  const writable = readable && role !== 'reader' && !row?.is_third_party;
  const shared = row?.type === 'shared' || role !== 'owner';
  return { role, readable, writable, shared };
}

export function feishuListAccess(row: any, owner: string) {
  const owns = row?.owner?.id === owner && row.owner.type === 'user';
  const members = Array.isArray(row?.members) ? row.members : [];
  const role = owns ? 'owner' : members.find((m: any) => m?.type === 'user' && m.id === owner)?.role ?? 'unknown';
  const archived = Number(row?.archive_msec) > 0 || !!row?.is_deleted;
  const shared = !owns || members.some((m: any) => m?.type !== 'user' || m.id !== owner);
  return { role, shared, archived, writable: !archived && (owns || role === 'editor') };
}

function resource(kind: ResourceKind, row: any, owner: string): Resource {
  if (kind === 'calendar') {
    const id = identifier(row?.calendar_id), name = text(row.summary_alias) || text(row.summary);
    const { role, readable, writable, shared } = feishuCalendarAccess(row);
    return { kind, id, name, shared, primary: row.type === 'primary' && role === 'owner',
      access: row.is_deleted ? 'deleted' : !readable ? 'denied' : writable ? 'write' : 'read' };
  }
  if (kind === 'tasklist') {
    const id = identifier(row?.guid), name = text(row.name);
    const { shared, archived, writable } = feishuListAccess(row, owner);
    return { kind, id, name, shared, access: archived ? 'deleted' : writable ? 'write' : 'read' };
  }
  return { kind, id: identifier(row?.token), name: text(row?.name), access: row?.is_deleted ? 'deleted' : 'unknown' };
}

interface Location { kind: ResourceKind; parent?: string; cursor?: string }
export async function listResources(run: RunUser, owner: string, { kind, parent, cursor }: Location) {
  const args = kind === 'calendar' ? ['calendar', 'calendars', 'list']
    : kind === 'tasklist' ? ['task', 'tasklists', 'list', '--user-id-type', 'open_id']
    : ['drive', 'files', 'list', ...(parent ? ['--folder-token', parent] : [])];
  if (kind !== 'folder' || parent) args.push('--page-size', '50');
  if (cursor) args.push('--page-token', cursor);
  const data = await run(args);
  const rows = kind === 'calendar' ? data?.calendar_list : kind === 'tasklist' ? data?.items : data?.files;
  const next = text(kind === 'folder' ? data?.next_page_token : data?.page_token);
  if (!Array.isArray(rows) || typeof data?.has_more !== 'boolean' || (data.has_more && (!next || next === cursor))) throw new SetupError('incomplete');
  const items = rows.filter(row => kind !== 'folder' || row?.type === 'folder').map(row => resource(kind, row, owner));
  return { items, cursor: data.has_more ? next : undefined };
}

/** A read at the exact target, independent of the name or role shown in discovery. */
export async function inspectResource(run: RunUser, owner: string, kind: ResourceKind, id: string, primary = false): Promise<Resource> {
  let target = identifier(id);
  if (kind === 'folder') {
    const data = await run(['drive', 'files', 'list', '--folder-token', target, '--page-size', '1']);
    if (!Array.isArray(data?.files)) throw new SetupError('invalid');
    return { kind, id, name: '', access: 'unknown' };
  }
  if (kind === 'calendar' && (target === 'primary' || primary)) {
    const data = await run(['calendar', 'calendars', 'primary', '--user-id-type', 'open_id']);
    const matches = Array.isArray(data?.calendars) ? data.calendars.filter((row: any) => row?.user_id === owner) : [];
    if (matches.length !== 1 || (target !== 'primary' && matches[0].calendar?.calendar_id !== target)) throw new SetupError('changed');
    target = identifier(matches[0].calendar?.calendar_id);
    primary = true;
  }
  const data = await run(kind === 'calendar' ? ['calendar', 'calendars', 'get', '--calendar-id', target]
    : ['task', 'tasklists', 'get', '--tasklist-guid', target, '--user-id-type', 'open_id']);
  const result = resource(kind, kind === 'calendar' ? data : data?.tasklist, owner);
  if (result.id !== target) throw new SetupError('changed');
  if (result.access === 'denied' || result.access === 'deleted') throw new SetupError(result.access);
  if (kind === 'calendar') result.primary = primary;
  return result;
}

export async function checkNameAvailable(run: RunUser, owner: string, location: Location, name: string) {
  let cursor: string | undefined;
  for (let page = 0; page < 20; page++) {
    const batch = await listResources(run, owner, { ...location, cursor });
    if (batch.items.some(row => row.name.normalize() === name.normalize() && row.access !== 'deleted')) throw new SetupError('exists');
    cursor = batch.cursor;
    if (!cursor) return;
  }
  throw new SetupError('incomplete');
}

export function configuredId(config: PaConfig, kind: ResourceKind) {
  return kind === 'folder' ? config.folderToken : kind === 'calendar' ? config.calendarId : config.tasklistId;
}

/** Preserve old registrations, explicit access restrictions, mappings and frozen targets. */
export function resourcePatch(config: PaConfig, item: Resource): Record<string, unknown> {
  if (item.kind === 'folder') return { folderToken: item.id };
  const sources = structuredClone(effectiveSources(config));
  const domain = item.kind === 'calendar' ? 'calendar' : 'todo';
  const matches = sources.entries.filter(row => row.platform === 'feishu' && row.domain === domain
    && row.resourceKind === item.kind && (row.resourceId === item.id || (item.primary && row.resourceId === 'primary'))
    && (!row.ownerId || row.ownerId === config.ownerOpenId));
  const selected = matches.find(row => row.id === sources.defaults[domain]) ?? matches[0];
  // A fresh demo includes an empty legacy task list. It has never identified
  // an object. Fill only this placeholder so it stays out of error summaries.
  const placeholder = sources.entries.find(row => row.id === 'legacy-todo-feishu' && row.id === sources.defaults[domain] &&
    row.platform === 'feishu' && row.resourceKind === item.kind && !row.resourceId && row.enabled && row.ownerId === config.ownerOpenId);
  if (matches.length > 1 && selected?.id !== sources.defaults[domain]) throw new SetupError('ambiguous');
  if (selected && !selected.enabled) throw new SetupError('disabled');
  const entry: SourceRegistration = selected ?? {
    id: 'fs-' + randomUUID(), domain, platform: 'feishu', resourceKind: item.kind,
    name: (item.name || item.id).replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 120), purpose: item.shared ? 'project' : 'personal',
    ownerId: config.ownerOpenId, filter: !item.shared ? 'all' : domain === 'calendar' ? 'involved' : 'responsible', enabled: true, resourceId: item.primary ? 'primary' : item.id,
    access: item.access === 'write' ? 'readwrite' : 'read',
  };
  if (!selected && placeholder) {
    placeholder.resourceId = entry.resourceId;
    placeholder.name = entry.name;
    placeholder.purpose = entry.purpose;
    placeholder.filter = entry.filter;
    if (entry.access === 'read') placeholder.access = 'read';
    entry.id = placeholder.id;
  } else if (!selected) sources.entries.push(entry);
  sources.defaults[domain] = entry.id;
  return domain === 'calendar' ? { calendarId: entry.resourceId, calendarChannel: 'feishu', sources }
    : { tasklistId: entry.resourceId, todoChannel: 'feishu', sources };
}
