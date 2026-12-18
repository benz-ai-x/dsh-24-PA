import { randomBytes } from 'node:crypto';
import { absoluteInstant } from './calendar-time.js';
import type { MeetingContext } from './meeting-material.js';
import type { Repos } from './repo.js';
import type { DiscussionDecision, DiscussionQuote, DiscussionSelection } from './repo/project-discussion.js';
import type { WorkOwnerInput } from './work-owner-input.js';
import { checkDiscussionEvidence, discussionMaterial, readQuote, selectQuote } from './project-material.js';
import { hash } from './util.js';

type Args = Record<string, unknown>;
type Material = Awaited<ReturnType<typeof discussionMaterial>>;
interface Context extends MeetingContext {
  repos: MeetingContext['repos'] & Repos<'projects' | 'projectDiscussions'>;
  binding: string;
  sessionId: string;
  authority: string;
  ownerInput(): Promise<WorkOwnerInput | null>;
  withMaterial<T>(noteId: string, work: () => Promise<T>): Promise<T>;
  tasks(projectId: string): Promise<unknown>;
}
interface Intent {
  binding: string; sessionId: string; authority: string; workspaceId: string; owner: string;
  turn: number; messageId: string; expires: number;
  selection: DiscussionSelection; previous: number; revoke: boolean; previewHash: string;
}
function required(value: unknown) {
  if (typeof value !== 'string' || !value.trim() || value.length > 250) throw new Error('请明确指定项目和原资料。');
  return value.trim();
}
const changed = () => new Error('确认范围或原资料已变化，请重新查阅和预览。');
const confirmation = (id: string) => ({ confirmationText: '确认项目关联 ' + id, confirmationTextEn: 'Confirm project link ' + id });
async function localOwner(ctx: Context) {
  const input = await ctx.ownerInput();
  if (!ctx.owner || !ctx.authority || input?.kind !== 'session' || input.sourceId !== ctx.sessionId || input.authority !== ctx.authority
    || input.turn == null || input.messages.length !== 1 || !input.messages[0]?.id) throw new Error('请在当前电脑端本人会话中单独提出这项要求。');
  return { turn: input.turn, message: input.messages[0] };
}

function select(material: Material, values: unknown) {
  if (!Array.isArray(values) || values.length > 20) throw new Error('请逐项核对原文，每次至多选择 20 项。');
  const result: DiscussionQuote[] = [];
  for (const value of values) {
    if (!value || typeof value.text !== 'string' || value.text.length > 500 ||
      (value.start !== undefined && !Number.isSafeInteger(value.start))) throw new Error('请按原文明确指出具体提及及其位置。');
    const quote = selectQuote(material.transcript, value.text, value.start);
    if (result.some(other => quote.start < other.end && quote.end > other.start)) throw new Error('同一处提及不能重复选择。');
    result.push(quote);
  }
  return result;
}

function proposal(input: Args, material: Material, projectId: string): DiscussionSelection {
  let instant: Date;
  try { instant = absoluteInstant(input.discussedAt); }
  catch { throw new Error('请核对实际讨论时间，日期和时间需要带时区偏移。'); }
  if (instant.getTime() > Date.now()) throw new Error('请核对已发生的讨论时间，不能把未来安排当作讨论记录。');
  const participants = select(material, input.participants);
  if (!participants.length) throw new Error('请先核对讨论人在原资料中的具体提及。');
  return { projectId, noteId: material.noteId, versionId: material.versionId, fingerprint: material.fingerprint,
    discussedAt: instant.toISOString(), participants, commitments: select(material, input.commitments) };
}

// A name denotes a mention in this version only. Never join by display name.
function references(material: Material, selected: DiscussionSelection) {
  if (material.fingerprint !== selected.fingerprint || material.versionId !== selected.versionId || material.noteId !== selected.noteId) throw changed();
  const mention = (quote: DiscussionQuote) => {
    const text = readQuote(material.transcript, quote);
    const prefix = material.transcript.slice(0, quote.start).split(/[。！？\n]/u).at(-1)!;
    const suffix = material.transcript.slice(quote.end).split(/[。！？\n]/u, 1)[0]!;
    const context = [...prefix].slice(-18).join('') + '【' + text + '】' + [...suffix].slice(0, 18).join('');
    return { text, context, start: quote.start };
  };
  return { noteId: selected.noteId, versionId: selected.versionId, version: material.version, title: material.title,
    meeting: material.event, discussedAt: selected.discussedAt,
    participants: selected.participants.map(mention), commitments: selected.commitments.map(mention) };
}

async function project(ctx: { repos: Repos<'projects'> }, id: string) {
  const row = await ctx.repos.projects.get(id);
  if (!row) throw new Error('未找到此项目，请按名称重新查找。');
  return { projectId: row.id, name: row.name, goal: row.goal };
}
function assertScope(ctx: MeetingContext, row: DiscussionDecision) {
  if (row.workspaceId !== ctx.workspaceId || row.owner !== ctx.owner) throw changed();
}
async function visible(ctx: MeetingContext, row: DiscussionDecision) {
  assertScope(ctx, row);
  const { noteId, versionId } = row.selection;
  const material = await discussionMaterial(ctx, noteId, versionId);
  return { ...references(material, row.selection), revision: row.revision, confirmedAt: row.confirmedAt };
}

export async function reviewProject(ctx: Pick<Context, keyof MeetingContext | 'tasks' | 'withMaterial'>, projectId: string) {
  const info = await project(ctx, projectId);
  const records = await ctx.repos.projectDiscussions.list(projectId);
  const discussions = [];
  let discussionsIncomplete = false;
  for (const row of records) {
    if (row.revoked) continue;
    const entry = await ctx.withMaterial(row.selection.noteId, () => visible(ctx, row)).catch(() => null);
    if (entry) discussions.push(entry);
    else discussionsIncomplete = true;
  }
  const latest = discussions[0]?.discussedAt;
  return { ...info, discussionsIncomplete, latest: discussions.filter(row => row.discussedAt === latest),
    followUps: discussions.filter(row => row.commitments.length).map(({ noteId, versionId, discussedAt, confirmedAt, commitments }) =>
      ({ noteId, versionId, discussedAt, confirmedAt, commitments })),
    tasks: await ctx.tasks(projectId),
    nextStep: (discussionsIncomplete ? '部分讨论暂时无法核实，不能据此认定最后一次讨论。' : '')
      + '只列最近可核实的讨论和本人确认时间。时间并列时请主人指明。人名限本次原文。需跟进事项是主人确认时的判断，请按原资料核实最新进展。待办状态不能证明交付。' };
}

async function history(ctx: Context, projectId: string, noteId: string) {
  const rows = await ctx.repos.projectDiscussions.history(projectId, noteId);
  const revisions = [];
  for (const row of rows) {
    const entry = await visible(ctx, row).catch(() => null);
    if (entry) revisions.push({ ...entry, revoked: row.revoked });
  }
  // A new approved edition can replace an earlier, now unreadable one.
  // Do not return any old fields through the replacement flow.
  const latest = await ctx.repos.notes.latestVersion(noteId);
  await discussionMaterial(ctx, noteId, latest?.id ?? '');
  return { revisions, currentRevision: rows.at(-1)?.revision ?? 0, nextStep: '仅列当前可核验的历史决定，旧版不作为现行关联。' };
}

async function scope(ctx: Context, selected: DiscussionSelection, previous: number, revoke: boolean) {
  const info = await project(ctx, selected.projectId);
  const row = await ctx.repos.projectDiscussions.current(selected.projectId, selected.noteId);
  if (row) assertScope(ctx, row);
  if ((row?.revision ?? 0) !== previous || (revoke && (!row || row.revoked))) throw changed();
  const before = row && !row.revoked ? await visible(ctx, row).catch(() => null) : null;
  if (revoke && !before) throw changed();
  const priorUnavailable = !!row && !row.revoked && !before;
  const after = revoke ? null : references(await discussionMaterial(ctx, selected.noteId, selected.versionId), selected);
  return { ...info, before, priorUnavailable, after, revision: previous + 1, operation: revoke ? 'revoke' : row && !row.revoked ? 'correct' : 'link' };
}

/** Unconfirmed selections exist only in memory. Only the later, adopted
 * owner message can append an immutable decision to this workspace. */
export class ProjectConversation {
  private readonly pending = new Map<string, Intent>();
  async run(ctx: Context, input: Args) {
    const { turn, message } = await localOwner(ctx);
    for (const [id, intent] of this.pending) if (intent.expires <= Date.now()) this.pending.delete(id);
    switch (input.action) {
      case 'project_find': {
        const matches = await ctx.repos.projects.findByName(required(input.name));
        return { matches: matches.map(({ id, name, goal }) => ({ projectId: id, name, goal })),
          nextStep: matches.length === 1 ? '按此项目编号核对。' : matches.length ? '有同名项目。请列出目标并让主人选定，不要自动合并。' : '没有匹配的项目，请核对名称。' };
      }
      case 'project_read': return reviewProject(ctx, required(input.projectId));
      case 'project_material': {
        if (input.noteId === undefined) {
          const found = await ctx.repos.notes.materialList({ query: required(input.name), status: 'approved', offset: 0, limit: 20 },
            async source => !!(await ctx.canRead?.(source)));
          const matches = [];
          for (const row of found.items) {
            const current = await ctx.withMaterial(row.id, () => discussionMaterial(ctx, row.id, row.latest?.id ?? '')).catch(() => null);
            if (current) matches.push({ noteId: current.noteId, title: current.title, version: current.version, meeting: current.event });
          }
          return { matches, nextStep: '仅核对最近 20 个标题或编号匹配的已审候选。请按原会议和版本选定，找不到时可在资料中查编号。' };
        }
        const noteId = required(input.noteId);
        return ctx.withMaterial(noteId, async () => {
          const version = await ctx.repos.notes.latestVersion(noteId);
          return discussionMaterial(ctx, noteId, version?.id ?? '');
        });
      }
      case 'project_history': {
        const noteId = required(input.noteId);
        return ctx.withMaterial(noteId, () => history(ctx, required(input.projectId), noteId));
      }
      case 'project_preview': {
        const noteId = required(input.noteId), projectId = required(input.projectId);
        return ctx.withMaterial(noteId, async () => {
          const prior = await ctx.repos.projectDiscussions.current(projectId, noteId);
          const previous = prior?.revision ?? 0;
          if (prior) assertScope(ctx, prior);
          if (input.operation !== 'link' && input.operation !== 'revoke') throw new Error('请指定关联或撤销。');
          const revoke = input.operation === 'revoke';
          const selection = revoke ? prior?.selection : proposal(input, await discussionMaterial(ctx, noteId, required(input.versionId)), projectId);
          if (previous !== input.expectedRevision || !selection || (revoke && input.versionId !== selection.versionId)) throw changed();
          const preview = await scope(ctx, selection, previous, revoke);
          const id = randomBytes(12).toString('hex');
          this.pending.set(id, { workspaceId: ctx.workspaceId, owner: ctx.owner, binding: ctx.binding, authority: ctx.authority, sessionId: ctx.sessionId,
            turn, messageId: message.id, expires: Date.now() + 600_000, selection, previous, revoke, previewHash: hash(JSON.stringify(preview)) });
          return { ...preview, ...confirmation(id), projectIntentId: id,
            nextStep: '请展示项目、原会议、讨论时间、原文位置和全部变更。只更新本项目的讨论依据，不修改原资料或办理候选。请本人核对，在十分钟内另发完整确认文字。' };
        });
      }
      case 'project_confirm': {
        const id = required(input.projectIntentId);
        if (!Object.values(confirmation(id)).includes(message.text)) throw new Error('请在预览后另发完整的项目关联确认文字。');
        const repo = ctx.repos.projectDiscussions;
        const saved = await repo.byRequest(id);
        if (saved) {
          assertScope(ctx, saved);
          if (saved.sessionId !== ctx.sessionId || saved.messageId !== message.id) throw changed();
          return { state: 'recorded', repeated: true };
        }
        const intent = this.pending.get(id);
        if (!intent || intent.turn >= turn || intent.messageId === message.id || intent.binding !== ctx.binding ||
          intent.workspaceId !== ctx.workspaceId || intent.owner !== ctx.owner || intent.authority !== ctx.authority || intent.sessionId !== ctx.sessionId) throw changed();
        return ctx.withMaterial(intent.selection.noteId, async () => {
          const preview = await scope(ctx, intent.selection, intent.previous, intent.revoke);
          const current = await localOwner(ctx);
          if (current.turn !== turn || current.message.id !== message.id || current.message.text !== message.text ||
            intent.expires <= Date.now() || intent.previewHash !== hash(JSON.stringify(preview))) throw changed();
          const decision = await repo.save({ selection: intent.selection, revision: preview.revision, revoked: intent.revoke,
            requestId: id, requestHash: hash(JSON.stringify([id, message.text, intent.previewHash])), sessionId: ctx.sessionId,
            messageId: message.id, owner: ctx.owner, workspaceId: ctx.workspaceId }, checkDiscussionEvidence);
          this.pending.delete(id);
          return { state: 'recorded', revision: decision.revision, operation: preview.operation };
        });
      }
      default: throw new Error('请选择有效的项目操作。');
    }
  }
}
