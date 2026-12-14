import { desktopCommit, desktopRead, desktopReverse, type DesktopItem, type DesktopScope, type DesktopState } from './desktop-journal.js';
import { chooseByWords } from './desktop-selection.js';
import { DesktopGoalPreview } from './desktop-goal-preview.js';
import type { Understand } from './requirement.js';
import { composeRequest, type AppSchedule } from './skill-app-draft.js';
import { desktopGaps, digest, editDraft, extractNote, localDay, prepareDrafts, propose,
  requireDirectMessage, requireInstruction, type DesktopChoice, type OwnerMessage } from './desktop-intent.js';

type Direction = 'undo' | 'redo';
interface Pending {
  identity: string;
  revision: number;
  choice?: DesktopChoice;
  reversal?: Direction;
}
type Input = Record<string, unknown>;
export interface DesktopContext extends DesktopScope {
  authority: string;
  notify?: AppSchedule['channel'];
  timeZone: string;
  meetingDurationMinutes?: number | null;
  defaults?: Parameters<typeof prepareDrafts>[5];
  destinations?: { id: string; name: string; domain: string; platform: string }[];
}

const stale = () => new Error('原选择或草稿已经变化，请重新核对后再操作。');
const cancel = /^(?:先不改|算了|取消|不改了|暂不修改|cancel)[。！! ]*$/i;
// Only an explicit new owner reply can confirm a displayed proposal. This
// check is an authorization boundary, not an intent supplied by the model.
const prepareGoal = /^(?:好[的啊]?[,， ]*)?(?:确认并准备|确认准备|确认这个安排|按这个安排准备|按这个来|就这样准备|确认|confirm(?: and prepare)?|go ahead)[。！!. ]*$/i;
const cancelGoal = /^(?:取消(?:接入|预览|准备|这次安排)?|算了|先不接了|不要接入|cancel(?: setup)?)[。！!. ]*$/i;
const reverse = /^(?:刚才改错了[，, ]*|请|帮我)?(撤销|重做|undo|redo)(?:上一步|刚才的修改)?[。！! ]*$/i;
const idOf = (scope: DesktopContext) => digest(JSON.stringify([scope.workspaceId, scope.sessionId, scope.owner, scope.timeZone, scope.authority]));

/** Only unexecuted choices live in memory. A restart discards them. Durable
 * objects, deduplication, history and version comparisons live in SQLite. */
export class DesktopConversation {
  private pending?: Pending;
  private readonly goals: DesktopGoalPreview;
  constructor(understand: Understand) {
    this.goals = new DesktopGoalPreview(understand);
  }

  async readRequirement(scope: DesktopContext, message: OwnerMessage) {
    const state = await desktopRead(scope);
    scope.active();
    return this.goals.interpret(idOf(scope) + ':' + state.revision, message, scope.timeZone, 'wecom', scope.active);
  }

  private view(scope: DesktopContext, state: DesktopState) {
    const pending = this.pending;
    if (pending && (pending.identity !== idOf(scope) || pending.revision !== state.revision)) this.pending = undefined;
    const goalPreview = this.goals.current(idOf(scope) + ':' + state.revision);
    return { ...state, destinations: scope.destinations ?? [], gaps: desktopGaps(state.items), ...(this.pending?.choice ? { choice: this.pending.choice } : {}),
      ...(goalPreview && { goalPreview: structuredClone(goalPreview) }),
      ...(this.pending?.reversal ? { reversal: this.pending.reversal } : {}) };
  }

  async read(scope: DesktopContext) {
    return this.view(scope, await desktopRead(scope));
  }

  async run(scope: DesktopContext, input: Input, message?: OwnerMessage) {
    // Always project transient choices from the stored snapshot. Spreading
    // an earlier view would put its cancelled goalPreview back in the reply.
    const stored = await desktopRead(scope);
    const state = this.view(scope, stored);
    scope.active();
    const identity = idOf(scope);
    const goalScope = identity + ':' + state.revision;
    const origin = message ? 'chat' : 'panel';
    const today = localDay(scope.timeZone);
    let op = message ? String(input.action).slice('desktop_'.length) : input.op;
    if (message && op === 'list') {
      this.goals.observeStatus(goalScope);
      return { state, today, timeZone: scope.timeZone,
        purposes: state.items.filter(item => item.target && !item.workId && !item.planId).map(({ id, title, kind, target, paused }) =>
          ({ id, title, target, paused: !!paused, use: kind === 'brief' ? '仅向本人投递晨报' :
            kind === 'event' ? '确认后向指定日历写入该日程' : kind === 'todo' ? '确认后向指定清单写入该待办' : '连接并核对本人身份' })),
        boundary: '暂缓应用只影响对应草稿。接入不等于写权限，不自动启用或补发。企微机器人仅单向推送。' };
    }
    const expectedRevision = state.revision;
    if (!message && input.expectedRevision !== expectedRevision) throw stale();
    const requestId = message ? 'chat-' + digest(message.id) : input.requestId;
    if (typeof requestId !== 'string' || !requestId.trim() || requestId.length > 160 || (!message && requestId.startsWith('chat-'))) throw stale();
    if (message) {
      // A second tool call for this consumed message cannot apply to a new
      // revision, even if the prompt retried with different arguments.
      const receipt = await scope.db.query('select 1 from pa24.desktop_journal where owner_open_id=$1 and session_id=$2 and request_id=$3',
        [scope.owner, scope.sessionId, requestId]);
      scope.active();
      if (receipt.rows.length) return { state, repeated: true };
      const command = reverse.exec(message.text);
      if (cancel.test(message.text) && op !== 'goal') op = 'cancel';
      if (command) op = /重做|redo/i.test(command[1]!) ? 'redo' : 'undo';
      if (op === 'reverse') throw new Error('请明确说撤销或重做。');
      if (op !== 'goal' && op !== 'prepare') {
        if (state.choice && op !== 'undo' && op !== 'cancel') op = 'choose';
        requireInstruction(message);
      }
    }
    const commit = async (label: string, items: DesktopItem[], sourceRequestIds?: string[]) => {
      const next = await desktopCommit(scope, { origin, requestId, sourceRequestIds, expectedRevision, label, items });
      this.pending = undefined;
      return { state: this.view(scope, next), status: 'local', external: false };
    };
    const replace = (changes: DesktopItem[]) => state.items.map(item => changes.find(row => row.id === item.id) || item);
    // A retry must not reinterpret a cancelled change as "undo the prior
    // edit", even across a restart. Unchanged commits store a request receipt
    // without a revision, a draft write, or a position in the undo stack.
    const acknowledge = async (label: string) => desktopCommit(scope, {
      origin, requestId, expectedRevision, label, items: state.items,
    });

    if (!message && op === 'goal_save') {
      const preview = this.goals.matching(goalScope, requestId);
      if (input.confirm !== true || input.timeZone !== preview.timeZone || typeof input.text !== 'string'
          || input.text.trim() !== preview.text) throw stale();
      return commit('首次交办', [...state.items, ...preview.steps], preview.sourceRequestIds);
    }
    if (!message && op === 'goal_cancel' || message && op === 'goal' && cancelGoal.test(message.text)) {
      if (message && !state.goalPreview && input.previewId === undefined) return { steps: [], cancelled: true, external: false };
      this.goals.matching(goalScope, message ? input.previewId ?? state.goalPreview?.requestId : requestId, message?.id);
      this.goals.clear();
      return { state: this.view(scope, stored), cancelled: true, external: false };
    }
    if (message && op === 'goal' && prepareGoal.test(message.text)) {
      const preview = this.goals.matching(goalScope, input.previewId, message.id);
      return commit('首次交办', [...state.items, ...preview.steps], preview.sourceRequestIds);
    }
    if (!message && op === 'goal_preview' || message && (op === 'goal' || op === 'prepare')) {
      const raw = message?.text ?? input.text;
      if (typeof raw !== 'string' || !raw.trim() || raw.length > 8000) throw stale();
      const source = message ?? { id:'panel-' + digest(JSON.stringify([requestId, raw])), text:raw.trim() };
      const request = await this.goals.interpret(goalScope, source, scope.timeZone, 'desktop', scope.active);
      const empty = { steps:[], external:false };
      // Tool-provided access and brief rows cannot create a scope. Only
      // ordinary drafts still use the local write and source-span checks.
      const drafts = message && op === 'prepare' && Array.isArray(input.drafts)
        ? input.drafts.filter(row => row?.kind !== 'access' && row?.kind !== 'brief') : [];
      const business = () => {
        if (request.mixed) requireDirectMessage(source);
        else requireInstruction(source);
        const items = prepareDrafts([], source, drafts, today, scope.meetingDurationMinutes, scope.defaults);
        if (request.mixed) for (const item of items) requireInstruction({ id:source.id, text:item.quote! });
        return items;
      };
      if (request.intent === 'prepare') {
        const proposal = structuredClone(this.goals.propose(goalScope, request, source, expectedRevision, scope.timeZone,
          { existing:state.items, sourceRequestId:message ? requestId : undefined, prepareBusiness:drafts.length ? business : undefined }));
        if (!proposal) return { ...empty, mixed:true };
        if (!message) return proposal;
        return { ...proposal, goalPreview:proposal, previewId:proposal.requestId, external:false,
          question:'这样安排，可以吗？', nextStep:'仅在本人确认后保存到本地。接入、读取资料、定时与试送分别核对。可修改需求、暂缓或回到24私助交办。' };
      }
      if (request.intent === 'cancel') {
        this.goals.clear();
        return { ...empty, cancelled:true };
      }
      if (request.intent === 'clarify') return { ...empty, clarification:request.clarification };
      if (request.intent === 'application') {
        const application = composeRequest(request, scope.timeZone, scope.notify);
        return { ...empty, personalSkill:true, application };
      }
      if (request.intent !== 'other' || !drafts.length) return empty;
      const items = business();
      if (items.some(item => item.target && request.excluded.includes(item.target))) throw stale();
      return commit('交办 · ' + items.length + ' 项', [...state.items, ...items]);
    }
    if (op === 'cancel' || op === 'undo' && state.choice) {
      if (!this.pending || (!message && state.choice && input.choiceId !== state.choice.id)) throw stale();
      const unchanged = await acknowledge('取消待选调整');
      this.pending = undefined;
      return { state: this.view(scope, unchanged), cancelled: true };
    }
    if (op === 'undo' || op === 'redo') {
      const step = state[op];
      if (!step) throw new Error(op === 'undo' ? state.undoUnavailable || '当前没有可撤销的本地修改。' : '当前没有可重做的本地修改。');
      if (message && step.needConfirm) {
        await acknowledge('等待本人确认范围');
        this.pending = { identity, revision: state.revision, reversal: op };
        return { state: this.view(scope, stored), needsConfirmation: true };
      }
      if (!message && step.id !== input.stepId) throw stale();
      const next = await desktopReverse(scope, { origin, expectedRevision, requestId, direction: op,
        stepId: step.id, confirm: !message && input.confirm === true });
      this.pending = undefined;
      return { state: this.view(scope, next), status: op, external: false };
    }
    if (op === 'choose') {
      const choice = state.choice;
      if (!choice || (!message && input.choiceId !== choice.id)) throw stale();
      const candidates = choice.options.map(o => o.before);
      const selected = message ? chooseByWords(candidates, message.text, today) : candidates.filter(item => item.id === input.id);
      if (selected.length !== 1) {
        await acknowledge('等待有效选择');
        return { state, needsChoice: true, reason: '未选中，请按原编号、名称或时间选择。' };
      }
      const change = choice.options.find(o => o.before.id === selected[0]!.id)!;
      return commit('调整 · ' + change.before.title, replace([change.after]));
    }
    if (message && op === 'adjust') {
      const { applyAllNamedMatches, ...choice } = propose(state.items, message.text, input, today);
      if (!applyAllNamedMatches && choice.options.length > 1) {
        await acknowledge('等待选择事项');
        this.pending = { identity, revision: state.revision, choice };
        return { state: this.view(scope, stored), needsChoice: true };
      }
      return commit('调整 · ' + choice.options.map(o => o.before.title).join('、'), replace(choice.options.map(o => o.after)));
    }
    if (op === 'extract') {
      const notes = state.items.filter(i => i.kind === 'note');
      const reference = message?.text.replace(/(?:转[成为]?|变成|提取为|生成)(?:一条)?待办.*$|\s+(?:in)?to\s+(?:a\s+)?todo.*$/i, '')
        .replace(/(?:这条|那条|这个|那个)(?=笔记)/, '').replace(/^(?:convert|turn)\s+(?:this |that )?/i, '');
      const matches = reference !== undefined ? chooseByWords(notes, reference, today, true) : notes.filter(i => i.id === input.id);
      if (matches.length !== 1 || message && !/待办|todo/i.test(message.text)) throw new Error('请指明要转成待办的原笔记。');
      return commit('笔记转待办 · ' + matches[0]!.title, extractNote(state, matches[0]!));
    }
    if (!message && op === 'destination') {
      const item = state.items.find(x => x.id === input.id);
      if (!item || item.planId || item.workId || !item.target || !['todo', 'event'].includes(item.kind)) throw stale();
      const destination = state.destinations.find(d => d.id === input.destinationId && d.platform === item.target
        && d.domain === (item.kind === 'event' ? 'calendar' : 'todo'));
      if (!destination) throw stale();
      return commit('目标 · ' + destination.name, replace([{ ...item, destinationId: destination.id }]));
    }
    if (!message && op === 'edit') {
      const item = state.items.find(x => x.id === input.id);
      if (!item) throw stale();
      const edited = editDraft(item, input.patch);
      const changes = [edited];
      if (item.kind === 'goal' && item.title === 'voice' && item.sourceId && !item.paused && edited.paused) {
        for (const brief of state.items) {
          if (brief.kind === 'brief' && brief.sourceId === item.sourceId && !brief.planId && brief.briefSchedule?.voice)
            changes.push({ ...brief, briefSchedule:{ ...brief.briefSchedule, voice:false } });
        }
      }
      return commit('微调 · ' + item.title, replace(changes));
    }
    throw new Error('无法识别这次本地交办，请重新说明要处理的事项。');
  }
}
