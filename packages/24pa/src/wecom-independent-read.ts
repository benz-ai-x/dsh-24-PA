import { randomUUID } from 'node:crypto';
import { localDay } from './calendar-time.js';
import { digest, type OwnerMessage } from './desktop-intent.js';
import type { Requirement } from './requirement.js';
import { asksForWecomRead } from './desktop-goal.js';
import { desktopRead } from './desktop-journal.js';
import type { DesktopContext } from './desktop-conversation.js';
import type { HealthRepo, HealthIdentityRow } from './repo/health.js';
import { checkLedger } from './ontology-actions.js';
import { effectiveSources, sourceIdentityKey, sourceScopeFingerprint, type SourceDomain, type SourceRegistration } from './source-config.js';
import type { SourceIdentity, SourceTarget } from './source-registry.js';
import { SourceCalendarReader } from './source-calendar-reader.js';
import { SourceTodoReader } from './source-todo-reader.js';
import { wecomActor, wecomFailure, type WecomCliResult } from './wecom.js';

type Service = SourceDomain;
type Scope = DesktopContext & {
  requirement(message: OwnerMessage): Promise<Requirement>;
  health: HealthRepo;
  sources: SourceRegistration[];
  version: string;
  ownerIdentity(): Promise<{ name: string; userid: string; authority: string }>;
  observe(identity: { ownerId: string; authority: string }): Promise<void>;
  run(args: string[]): Promise<WecomCliResult>;
};
type Status = {
  state: 'unconfirmed' | 'confirmed' | 'verified' | 'blocked' | 'stale';
  checkedAt: string | null; reason: string | null;
  sourceVersion?: string;
  goalId?: string; complete?: boolean; date?: string; count?: number;
  result?: Record<string, unknown>;
};
type Snapshot = Record<Service, Status & { earlier?: Status[] }>;
type RecordOfCheck = {
  identity: string;
  organization: string;
  organizationEvidence: 'owner';
  sessionId: string;
  version: string;
  services: Partial<Snapshot>;
}
interface Offer {
  id: string; scope: string; identity: string; service: Service; source: SourceRegistration; organization: string;
  expires: number; messageId?: string; date: string; goalId?: string; revision?: number;
}
const displaySource = (scope: Scope, source: SourceRegistration) => ({
  id:source.id, name:source.name, filter:source.filter, oneTimeScope:!scope.sources.some(row=>row.id===source.id),
});
const recordKey = 'wecom.ownerRead';
const none = (): Snapshot[Service] => ({ state:'unconfirmed', checkedAt:null, reason:null });
const empty = (): Snapshot => ({ calendar: none(), todo: none() });
const changed = () => new Error('本次只读确认已失效，或账号、组织、日期、工作区发生变化。请重新核对。');
const statusOf = (state: Status['state'], reason: string | null = null): Status => ({ state, checkedAt: new Date().toISOString(), reason });
const title = (service: Service) => service === 'calendar' ? '日程' : '待办';
const stamp = (row: HealthIdentityRow | null) => !row || row.changed ? '' : digest(JSON.stringify([
  row.accepted.ownerId, row.accepted.authority, row.accepted_at, row.observed_at,
]));
const scopeKey = (scope: Scope) => digest(JSON.stringify([scope.workspaceId, scope.owner, scope.sessionId, scope.authority]));
const evidence = async (repo: HealthRepo) => await repo.monitor(recordKey) as RecordOfCheck | null;
const sourceVersion = (sources: SourceRegistration[], service: Service) => digest(JSON.stringify(
  sources.filter(s => s.domain === service && s.platform === 'wecom').map(s => [sourceScopeFingerprint(s), s.filter])));

export function wecomReadContext(config: Parameters<typeof effectiveSources>[0] & { timeZone: string },
  health: HealthRepo, workspaceId: string, sessionId: string, cliPath: string) {
  const { timeZone } = config;
  return { health, sessionId, timeZone, sources: effectiveSources(config).entries,
    version: digest(JSON.stringify([workspaceId, sessionId, timeZone, cliPath])) };
}

/** Saved evidence is suitable for the desktop's progress view. It never grants a read. */
export async function wecomReadStatus(context?: Pick<Scope,'health'|'version'|'sessionId'|'timeZone'|'sources'>, includeDetails = false): Promise<Snapshot> {
  if (!context) return empty();
  const { health:repo, version, sources, sessionId, timeZone } = context;
  const record = await evidence(repo);
  if (!record) return empty();
  const row = await repo.identity('wecom'), diagnostics = await repo.latest();
  const result = { ...empty(), ...record.services };
  for (const key of ['calendar', 'todo'] as const) {
    const { earlier, ...last } = result[key];
    const valid = (entry: Status) => {
      const time = Date.parse(entry.checkedAt ?? '');
      const withdrawn = diagnostics.some(d => (d.scope === 'wecom.identity' || d.scope === 'wecom.'+key)
        && d.state === 'fault' && Date.parse(d.checkedAt) >= time);
      return record.version === version && record.identity === stamp(row) && !withdrawn && Number.isFinite(time)
        && Date.now() - time <= 6 * 3600000 && sessionId === record.sessionId
        && (!entry.sourceVersion || entry.sourceVersion === sourceVersion(sources,key))
        && (!entry.date || localDay(new Date(),timeZone).date === entry.date);
    };
    if (last.checkedAt && !valid(last)) {
      result[key] = { state:'stale', checkedAt:last.checkedAt, reason: record.identity !== stamp(row) ? 'changed' : 'stale',
        ...(includeDetails && sessionId === record.sessionId && last.goalId ? { goalId:last.goalId } : {}) };
    } else if (!includeDetails) {
      const { result: _private, ...summary } = last;
      result[key] = summary;
    } else if (earlier?.length) {
      result[key] = { ...last, earlier:earlier.filter(valid) };
    }
  }
  return result;
}

/** The fixed connector exposes a single authorized scope. Intersect it with
 * any existing registration. Never resurrect an explicitly disabled source. */
function select(scope: Scope, service: Service, owner: string): SourceRegistration | null {
  const matches = scope.sources.filter(s => s.domain === service && s.platform === 'wecom');
  const existing = matches[0];
  if (!existing) return { id: 'wecom-authorized-' + service, domain: service, platform:'wecom',
    name:'企微本人授权范围', ownerId:owner, enabled:true, purpose:'personal', access:'read',
    resourceKind:'authorized_scope', resourceId:'authorized', filter:'all' };
  if (matches.length !== 1 || !existing.enabled || existing.resourceKind !== 'authorized_scope'
      || existing.resourceId !== 'authorized' || (existing.ownerId && existing.ownerId !== owner)) return null;
  return { ...existing, access:'read' };
}

async function checkGoal(scope: Scope, service: Service, goalId: unknown) {
  if (goalId === undefined) return;
  const state = await desktopRead(scope);
  if (typeof goalId !== 'string' || !goalId || !state.items
    .some(row=>row.kind === 'goal' && row.title === service && !row.paused && row.sourceId === goalId)) throw changed();
  scope.active();
  return state.revision;
}

function organizationOf(input: Record<string, unknown>, offer: Offer, message?: OwnerMessage) {
  let organization: unknown;
  if (message) {
    // A model argument or copied document cannot supply the owner's confirmation.
    const match = /^(?:确认只读|Confirm read) ([a-f0-9]{8}) (?:组织|Organization)[：:] *([^\r\n]+)$/i.exec(message.text.trim());
    if (message.id === offer.messageId || match?.[1] !== offer.id.slice(0, 8)) throw changed();
    organization = match[2];
  } else if (input.confirm === true) organization = input.organization;
  if (typeof organization !== 'string' || !organization.trim() || organization.length > 100
      || /[\p{C}<>【】]/u.test(organization) || (offer.organization && organization.trim() !== offer.organization)) throw changed();
  return organization.trim();
}

const guidance: Record<string, string> = {
  changed: '企微真人或机器人与已核对的身份不一致。请先在接入卡处理原工作并确认身份。',
  identity: '未核实企微本人和机器人，请在官方企业微信插件中检查连接。',
  source: '请核对已登记企微来源的身份、范围和启用状态，当前不能代选来源。',
  unauthorized: '请本人在企业微信为该服务授权后重试。',
  expired: '当前授权已过期，请在企业微信只续期本项。',
  unavailable: '当前企业未开放该项服务，请向管理员核对。',
  connectorUnavailable: '请先在宿主插件页核对官方企业微信插件是否已加载。',
  timeout: '只读查询超时，请检查连接后重试。',
  fault: '未能核实本次结果，请检查授权和服务状态。',
};
function blocked(service: Service, reason: string) {
  return { state:'blocked' as const, service, reason, nextStep:guidance[reason] || guidance.fault!, checkedAt:new Date().toISOString() };
}

export class WecomIndependentRead {
  // Only the short-lived, one-shot challenge lives in memory. Restarting
  // invalidates it. A previous observation is never accepted as a live account.
  private readonly pending = new Map<string, Offer>();

  async run(scope: Scope, input: Record<string, unknown>, message?: OwnerMessage) {
    const op = message ? String(input.action).slice('desktop_'.length) : input.op;
    await checkLedger(scope.db, scope.workspaceId, scope.owner);
    scope.active();
    if (op === 'wecom_status') return wecomReadStatus(scope);
    if (op === 'wecom_revoke' && !message && input.confirm === true) {
      this.pending.clear();
      await scope.health.saveMonitor(recordKey, { version:scope.version, identity:'', organization:'', services:{} });
      return empty();
    }
    if (op === 'wecom_preview' && (input.service === 'calendar' || input.service === 'todo')) {
      if (message && !asksForWecomRead(await scope.requirement(message), input.service))
        throw new Error('请直接说明要查今天的企微日程或企微待办。');
      const revision = await checkGoal(scope,input.service,input.goalId);
      return this.preview(scope, input.service, message, typeof input.goalId === 'string' ? input.goalId : undefined, revision);
    }
    if (op !== 'wecom_confirm' || typeof input.previewId !== 'string') throw changed();
    const offer = this.pending.get(input.previewId);
    if (!offer || !!message !== !!offer.messageId || offer.expires <= Date.now() || offer.scope !== scopeKey(scope)
        || offer.date !== localDay(new Date(),scope.timeZone).date || offer.goalId !== input.goalId) throw changed();
    if (await checkGoal(scope,offer.service,offer.goalId) !== offer.revision) throw changed();
    const organization = organizationOf(input, offer, message);
    this.pending.delete(offer.id);
    return this.read(scope, offer, organization);
  }

  private async preview(scope: Scope, service: Service, message?: OwnerMessage, goalId?: string, revision?: number) {
    let person;
    try { person = await scope.ownerIdentity(); }
    catch (error) { return this.failure(scope, service, error, true, goalId); }
    const row = await scope.health.identity('wecom'), identity = stamp(row);
    if (!identity || row?.accepted.ownerId !== person.userid || row.accepted.authority !== person.authority) return blocked(service,'changed');
    const source = select(scope, service, person.userid);
    if (!source) return blocked(service,'source');
    const prior = await evidence(scope.health);
    scope.active();
    const organization = prior?.identity === identity ? prior.organization : '';
    const now = Date.now(), date = localDay(new Date(now), scope.timeZone).date;
    for (const [id, p] of this.pending) if (p.expires <= now || p.scope !== scopeKey(scope)) this.pending.delete(id);
    if (this.pending.size >= 32) this.pending.delete(this.pending.keys().next().value!);
    const id = randomUUID();
    this.pending.set(id, { id, scope:scopeKey(scope), identity, service, source, organization, date,
      expires: now + 10*60000, messageId: message?.id, goalId, revision });
    return { state:'confirmation', previewId:id, service, ownerId:person.userid, name:person.name, authority:person.authority,
      date, timeZone:scope.timeZone, source:displaySource(scope,source), organization,
      confirmationText: '确认只读 '+id.slice(0,8)+' 组织：'+(organization || '【本人核对的组织全名】'),
      confirmationTextEn:'Confirm read '+id.slice(0,8)+' Organization: '+(organization || '<confirmed organization>'),
      nextStep:'核对官方客户端显示的本人、组织和机器人。组织由本人核对。请另发完整确认文字，替换组织名称。仅本次读取'+
        (service==='calendar' ? '今天的' : '授权范围内的')+title(service)+'，不写入、不推送、不改默认来源或计划。' };
  }

  private async failure(scope: Scope, service: Service, error: unknown, identity: boolean, goalId?: string) {
    scope.active();
    const row = await scope.health.identity('wecom'), previous = await evidence(scope.health);
    const code = wecomFailure(error);
    const reason = row?.changed ? 'changed' : identity && code === 'fault' ? 'identity' : code;
    if (previous || goalId) {
      const record: RecordOfCheck = previous?.sessionId === scope.sessionId && previous.version === scope.version
        ? previous : { version:scope.version, sessionId:scope.sessionId, identity:'', organization:'', organizationEvidence:'owner', services:{} };
      if (identity || row?.changed) { record.identity = ''; record.services = {}; }
      record.services[service] = { ...statusOf('blocked',reason), ...(goalId && { goalId }) };
      await scope.health.saveMonitor(recordKey, record);
    }
    return blocked(service,reason);
  }

  private async read(scope: Scope, offer: Offer, organization: string) {
    const { source, service, date } = offer;
    const previous = await evidence(scope.health);
    if (previous?.identity === offer.identity && previous.organization !== organization) throw changed();
    const person = async () => {
      scope.active();
      const actor = await scope.ownerIdentity();
      const row = await scope.health.identity('wecom');
      if (stamp(row) !== offer.identity || row?.accepted.ownerId !== actor.userid || row.accepted.authority !== actor.authority) throw changed();
      scope.active();
      return { platform:'wecom', ownerId:actor.userid, authority:actor.authority } as const;
    };
    let identity: SourceIdentity;
    try { identity = await person(); }
    catch (error) { return this.failure(scope,service,error,true,offer.goalId); }
    const status: RecordOfCheck = { version:scope.version, identity:offer.identity, organization, organizationEvidence:'owner',
      sessionId:scope.sessionId, services: previous?.identity === offer.identity && previous.version === scope.version
        && previous.sessionId === scope.sessionId ? previous.services : {} };
    // Keep earlier scoped answers in their own requests, never as authority
    // for the next read. A failed identity or service check discards them.
    const { earlier:history = [], ...last } = status.services[service] ?? none();
    const earlier = [last, ...history].filter(entry => entry.goalId && entry.goalId !== offer.goalId
      && entry.state === 'verified' && entry.sourceVersion === sourceVersion(scope.sources,service)
      && Date.now() - Date.parse(entry.checkedAt!) <= 6*3600000).slice(0,24);
    status.services[service] = { ...statusOf('confirmed'), sourceVersion:sourceVersion(scope.sources,service), earlier,
      ...(offer.goalId && { goalId:offer.goalId }) };
    await scope.health.saveMonitor(recordKey, status);
    const target: SourceTarget = { sourceId:source.id, domain:service, platform:'wecom', identity, identityKey:sourceIdentityKey(identity),
      resource:{kind:'authorized_scope',id:'authorized'}, registrationRevision:0, scopeHash:sourceScopeFingerprint(source),
      connectionHash:scope.version, selectedBy:'explicit', checkedAt:new Date().toISOString() };
    const day = localDay(date,scope.timeZone);
    const range = { from:day.from.toISOString(), to:day.to.toISOString() };
    let problem: unknown;
    const adapters = {
      timeZone: () => scope.timeZone,
      lark: async (): Promise<never> => { throw changed(); },
      wecom: async (args:string[]) => {
        try {
          scope.active();
          const reply = await scope.run(args);
          const actor = wecomActor(reply.raw);
          if (actor && (actor.ownerId !== identity.ownerId || actor.authority !== identity.authority)) {
            await scope.observe({ ownerId:actor.ownerId, authority:actor.authority });
            throw changed();
          }
          await person();
          return reply;
        } catch (error) { problem = error; throw error; }
      },
    };
    const observation = service === 'calendar' ? await new SourceCalendarReader(adapters).read(target,range)
      : await new SourceTodoReader(adapters).read(target);
    if (problem || observation.state === 'failed') return this.failure(scope,service,problem,false,offer.goalId);
    await checkLedger(scope.db,scope.workspaceId,scope.owner);
    scope.active();
    const filter = source.filter;
    const incomplete = filter !== 'all' && observation.items.some(row => !row.roles.complete
      && (!row.roles.unknown || row.roles.unknown.includes(filter)));
    const visible = observation.items.filter(row=>row.active && (filter==='all' || (filter==='involved'
      ? row.roles.values.some(v=>v==='participant'||v==='organizer') : row.roles.values.includes(filter))));
    const complete = observation.state==='complete' && !incomplete;
    const checkedAt = observation.observedAt.toISOString();
    const items = visible.map(row => service === 'calendar' ?
      { id:row.nativeId, title:String(row.body.summary || ''), start:row.startTime!.toISOString(), end:row.endTime!.toISOString(), allDay:row.body.allDay===true } :
      { id:row.nativeId, title:String(row.body.summary || ''), dueAt: row.body.dueAt ?? null, dueDate:row.body.dueDate ?? null, completed:row.body.status==='completed' });
    const result = { state:complete?'verified':'partial', service, date, timeZone:scope.timeZone, checkedAt, complete,
      ...(service==='calendar'? range : {}), source:{...displaySource(scope,source), platform:'wecom'},
      reason: incomplete ? '部分事项的角色关系无法核实' : observation.reason ?? null, items };
    status.services[service] = { ...statusOf('verified'), ...(offer.goalId ? { goalId:offer.goalId } : {}),
      date, complete, count:items.length, result, sourceVersion:sourceVersion(scope.sources,service), earlier };
    await scope.health.saveMonitor(recordKey, status);
    scope.active();
    return result;
  }
}
