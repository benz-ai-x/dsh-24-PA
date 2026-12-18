import { formatLocalWallTime } from './calendar-time.js';
import { sourceObjectId, sourceIdentityKey } from './source-config.js';
import { isDeepStrictEqual } from 'node:util';
import type { ObservedSourceItem, SourceMembershipRow, SourceRoles } from './repo/source-projection.js';
import type { SourcePlatform } from './source-config.js';
import type { SourceTarget } from './source-registry.js';
import type { SourceTodo, TodoRole } from './source-todo.js';
import { activeTodoPerson, type TodoPerson } from './source-todo-reader.js';
import { todoObservation } from './source-todo-version.js';
import { todoPlatform } from './todo-selector.js';

// Only this call's reads can lend a version to its page. Partial observations
// retain older memberships, even when their timestamps happen to coincide.
export interface TodoRead {
  target: SourceTarget;
  observedAt: Date;
  items: Map<string, ObservedSourceItem>;
}
interface PageLocation {
  sourceId: string;
  roles: string[];
  unknown: string[];
  checkedAt: string;
  state: 'verified' | 'cache' | 'unverified';
  version: string | null;
}
export interface TodoPage {
  text: string;
  complete: boolean;
  fresh: boolean;
  total: number | null;
  offset: number;
  timeZone: string;
  limit: number;
  hasMore: boolean;
  sources: {
    sourceId: string; name: string; platform: SourcePlatform; filter: TodoRole;
    state: string; checkedAt: string | null; unknownRoles: number; sourceTarget: SourceTarget | null;
  }[];
  tasks: {
    assigneeCount: number; number: number; guid: string; objectId: string; summary: string;
    dueAt: string | null; dueDate: string | null; status: string; ownerStatus: string | null;
    locations: PageLocation[];
  }[];
}

const platform = { feishu: '飞书', wecom: '企微' };
const role = { all: '全部授权可见', responsible: '我负责', following: '我关注', assigned: '我交办', creator: '我创建' };
const status: Record<string, string> = { all: '全部状态', open: '未完成', completed: '已完成', canceled: '已取消',
  finished: '已完成', accept: '未完成', reject: '已拒绝', removed: '已移除', notshow: '不可见' };
const deadline: Record<string, string> = { all: '不限截止', overdue: '已逾期', today: '今日到期', upcoming: '后续到期', undated: '无截止' };
// Keep user-controlled titles and names on their own numbered line.
export const todoLine = (value: unknown) => String(value).replace(/[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/gu, ' ');
export const todoPeople = (people: TodoPerson[] = [], ownerId?: string) => people.filter(activeTodoPerson)
  .map(person => person.id === ownerId ? '我' : todoLine(person.name || person.id)).join('、');

export function todoLocator(guid: string, url: unknown) {
  const link = typeof url === 'string' && /^https:\/\/(?:[\w-]+\.)*(?:feishu\.cn|larksuite\.com)\/[^\s]+$/u.test(url) ? ' · ' + todoLine(url) : '';
  return `原件 ${todoLine(guid)}${link}`;
}

function locationProof(location: { sourceId: string; roles: SourceRoles; checkedAt: string; locator: ObservedSourceItem['locator'] }, row: SourceMembershipRow,
  read?: TodoRead): PageLocation {
  const result: PageLocation = { sourceId: location.sourceId, roles: location.roles.values, unknown: location.roles.unknown ?? [],
    checkedAt: location.checkedAt, state: 'cache', version: null };
  const item = read?.items.get(row.native_id);
  if (!read || !item || location.checkedAt !== read.observedAt.toISOString()) return result;
  result.state = 'unverified';
  // A merged task shows just one body. Don't let the body observed in a
  // different list authorize an operation on a conflicting version.
  if (!item.active || !isDeepStrictEqual(item.locator, location.locator) || !isDeepStrictEqual(item.body, row.body)) return result;
  try {
    const proof = todoObservation(read.target, item, read.observedAt);
    if (proof.objectId === row.object_id) return { ...result, state: 'verified', version: proof.version };
  } catch { /* A readable summary can lack a verified detail or assignee. */ }
  return result;
}

export function buildTodoPage(result: Awaited<ReturnType<SourceTodo['query']>>, reads: Map<string, TodoRead>,
  objects: Map<string, { row: SourceMembershipRow }>, zone: string, args: Record<string, unknown>, paginate: boolean): TodoPage {
  const { complete, fresh, total, hasMore } = result;
  const offset = paginate ? result.offset : 0, limit = paginate ? result.limit : result.tasks.length;
  const wall = (iso: string) => formatLocalWallTime(new Date(iso), zone);
  const filters = [status[String(args.status ?? 'all')], deadline[String(args.deadline ?? 'all')], zone];
  if (args.channel) filters.push(platform[args.channel as SourcePlatform]);
  if (args.query) filters.push(`含「${todoLine(args.query)}」`);
  if (args.projectId) filters.push(`项目 ${todoLine(args.projectId)}`);
  const lines = [`待办 · ${filters.join(' · ')}`, result.message];
  if (!fresh) lines.push(complete ? '仅显示缓存，当前总数未知。' : '范围不完整，总数未知。');
  const sources = result.sources.map(({ sourceId, name, platform: channel, filter, state, checkedAt, unknownRoles, reason }) => {
    const read = reads.get(sourceId);
    const info = state === 'disabled' ? '已停用' : state === 'failed' ? '读取失败' : !read ? '本次未核验'
      : state === 'complete' ? '已核验' : '仅部分核验';
    const notes = [info];
    // Raw CLI failures may include private output. Describe the gap using
    // known categories without copying exception messages to the recipient.
    if (state === 'failed' && /授权|权限|无权/.test(reason ?? '')) notes.push('请核对来源授权');
    if (read && reason?.includes('已读取企微接口全部分页')) notes.push('已读完接口分页');
    if (state === 'partial' && /游标|分页达到/.test(reason ?? '')) notes.push('接口分页未读完');
    if (state === 'partial' && args.status === 'canceled') notes.push('平台不提供完整的已删除待办范围');
    if (checkedAt && state !== 'disabled') notes.push(`${read ? '读取' : '上次记录'} ${wall(checkedAt)}`);
    if (unknownRoles) notes.push(`${unknownRoles} 项角色未知，可能遗漏`);
    if (channel === 'wecom' && state !== 'disabled') notes.push('企微仅限接口可见范围，可能遗漏他人分派的待办，无独立关注角色');
    lines.push(`${platform[channel]}「${todoLine(name)}」· ${role[filter]} · ${notes.join('，')}`);
    return { sourceId, name, platform: channel, filter, state, checkedAt, unknownRoles, sourceTarget: read?.target ?? null };
  });
  lines.push(`本页 ${result.tasks.length} 项${offset ? `，已跳过 ${offset} 项` : ''}${hasMore ? '，还有下一页' : '，已到当前结果末页'}。`);
  const tasks = result.tasks.map(({ objectId, guid, summary, locations, status: overall }, index) => {
    const { row } = objects.get(objectId)!;
    const { body } = row;
    const dueDate = typeof body.dueDate === 'string' ? body.dueDate : null;
    const dueAt = typeof body.dueAt === 'string' ? body.dueAt : null;
    const ownerStatus = typeof body.ownerStatus === 'string' ? body.ownerStatus : null;
    const number = index + 1;
    const labels: string[] = [];
    const positions = locations.map(location => {
      const proof = locationProof(location, row, reads.get(location.sourceId));
      const note = proof.state === 'verified' ? '' : proof.state === 'cache' ? `（缓存 ${wall(proof.checkedAt)}）` : '（详情未核验）';
      labels.push(`${platform[row.platform]}「${todoLine(location.sourceName)}」${note}`);
      return proof;
    });
    const mine = (key: string) => row.roles.values.includes(key);
    const unknown = (key: string) => row.roles.unknown?.includes(key) ? '未知' : '无';
    const creator = body.creator as TodoPerson | null;
    const roles = [`负责人 ${todoPeople(body.assignees as TodoPerson[]) || unknown('responsible')}`,
      `创建人 ${mine('creator') ? '我' : creator ? todoLine(creator.name || creator.id) : '未知'}`,
      `关注人 ${todoPeople(body.followers as TodoPerson[]) || unknown('following')}`];
    if (mine('responsible')) roles[0] += '（我负责）';
    if (mine('following')) roles[2] += '（我关注）';
    roles.push(mine('assigned') ? '我交办' : '交办关系未核实');
    const due = dueAt ? `截止 ${wall(dueAt)}` : dueDate ? `截止 ${dueDate}` : '未设截止';
    const own = ownerStatus ? `，本人份额${status[ownerStatus] ?? '未知'}` : '';
    lines.push(`${number}. ${todoLine(summary)} · ${labels.join('、')} · ${due} · 平台${status[overall] ?? '状态未知'}${own}\n   ${roles.join(' · ')} · ${todoLocator(guid, row.locator.url)}`);
    return { assigneeCount: (body.assignees as TodoPerson[] ?? []).filter(activeTodoPerson).length,
      number, guid, objectId, summary, dueAt, dueDate, status: overall, ownerStatus, locations: positions };
  });
  if (tasks.length) lines.push('平台完成状态仅反映待办勾选情况，工作成果是否获采纳需另行确认。');
  return { text: lines.join('\n'), timeZone: zone, complete, fresh, total, offset, limit, hasMore, sources, tasks };
}

/** Resolve against every displayed position *before* checking freshness or
 * permissions. An unavailable row must not silently select a different row. */
export function selectTodo(page: TodoPage, selector: string) {
  const unclear = () => new Error('请按原列表编号或唯一的来源全名指明一条待办，无法区分时请重新查询。');
  if (!page?.text || !Array.isArray(page.tasks) || !Array.isArray(page.sources) || typeof selector !== 'string') throw unclear();
  const channel = todoPlatform(selector);
  const numbered = /^[1-9]\d*$/.test(selector);
  if (selector.trim() !== selector || (selector !== '' && !numbered && /^\d+$/.test(selector))) throw unclear();
  const named = page.sources.filter(source => source.name === selector);
  if (named.length > 1 || (named.length && (numbered || (channel && named[0]!.platform !== channel)))) throw unclear();
  const matches = page.tasks.flatMap((task, index) => {
    if (task?.number !== index + 1 || !Array.isArray(task.locations) || !task.locations.length) throw unclear();
    return task.locations.flatMap(location => {
      const sources = page.sources.filter(source => source.sourceId === location.sourceId);
      if (sources.length !== 1) throw unclear();
      const source = sources[0]!;
      const match = selector === '' || (numbered ? String(task.number) === selector : channel ? source.platform === channel : source.name === selector);
      return match ? [{ task, location, source }] : [];
    });
  });
  if (matches.length !== 1) throw unclear();
  const { task, location, source } = matches[0]!;
  const sourceTarget = source.sourceTarget;
  if (!sourceTarget || !['complete', 'partial'].includes(source.state) || location.state !== 'verified'
    || typeof location.version !== 'string' || !/^[0-9a-f]{64}$/.test(location.version) || !task.guid
    || !source.checkedAt || source.checkedAt !== location.checkedAt || !Number.isFinite(Date.parse(source.checkedAt))
    || !sourceTarget.resource?.id || !sourceTarget.scopeHash || !sourceTarget.connectionHash || !(sourceTarget.registrationRevision > 0)
    || !sourceTarget.identity?.ownerId || !sourceTarget.identity.authority || sourceTarget.identity.platform !== source.platform
    || sourceTarget.permission?.capability !== 'read' || sourceTarget.permission.verdict !== 'allowed'
    || sourceTarget.sourceId !== source.sourceId || sourceTarget.domain !== 'todo' || sourceTarget.platform !== source.platform
    || sourceTarget.identityKey !== sourceIdentityKey(sourceTarget.identity) || sourceObjectId(sourceTarget, task.guid) !== task.objectId)
    throw new Error('原待办只有缓存或缺少本次核验的版本，请重新查询原清单后再办理。');
  return { sourceTarget, assigneeCount: task.assigneeCount, guid: task.guid, objectId: task.objectId, version: location.version };
}
