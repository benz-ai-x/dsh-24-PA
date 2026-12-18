import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { desktopGoal } from './desktop-goal.js';
import type { DesktopItem } from './desktop-journal.js';
import type { OwnerMessage } from './desktop-intent.js';
import type { DesktopCandidates } from './desktop-selection.js';
import type { Requirement, Understand } from './requirement.js';

type DesktopMessage = OwnerMessage & { panel?: boolean; rpcId?: string; clientTimeZone?: string; receivedAt?: number };
const submissionKey = (input: DesktopMessage) => input.rpcId ? 'rpc:' + input.rpcId : 'message:' + input.id;

interface Interpretation {
  scope: string; expires: number; readyAt: number; input: DesktopMessage; request: Requirement;
  base?: { text: string; sourceRequestIds: string[]; business: DesktopItem[] };
}

interface GoalPreview {
  requestId: string; text: string; steps: DesktopItem[]; timeZone: string; revision: number;
}
interface Handoff {
  existing: DesktopItem[];
  sourceRequestId?: string;
  prepareBusiness?: () => DesktopItem[];
}

const changed = () => new Error('接入预览已变化。请回到原交办，重新核对范围。');
const lifetime = 15 * 60_000;

// Keep the existing editable access cards for a mixed handoff. Neither the
// account nor the report comes from the tool's legacy access/brief fields.
function mixedSteps(request: Requirement, steps: DesktopItem[], business: DesktopItem[], existing: DesktopItem[]) {
  const access: DesktopItem[] = [];
  for (const target of request.accounts) {
    if (target !== 'wecom' && target !== 'feishu') continue;
    const index = steps.findIndex(step => step.kind === 'goal' && step.title === target);
    if (index < 0) continue; // An explicit read has its own scope and proof.
    // An existing editable access card stays unique. Keep its corresponding
    // goal in this request so the owner can still check progress here.
    if (existing.some(item => item.kind === 'access' && item.target === target)) continue;
    const [account] = steps.splice(index, 1);
    access.push({ ...account!, kind:'access', target, title:target === 'wecom' ? '企业微信' : '飞书' });
  }
  return [...access, ...steps, ...business];
}

/** Only unconfirmed proposals live here. The runtime serializes desktop
 * operations per session. No model output is accepted from RPC arguments. */
export class DesktopGoalPreview {
  private pending?: { scope: string; offeredAt: number; expires: number; draft: GoalPreview; input: OwnerMessage; request: Requirement;
    business: DesktopItem[]; sourceRequestIds: string[] };
  private choosing?: { scope: string; expires: number };
  // Several panel messages may already be queued in DSH before the first
  // reaches a tool. Share one candidate snapshot across those submissions.
  private readonly submissions = new Map<string, Interpretation>();
  private candidates?: DesktopCandidates;

  constructor(private readonly understand: Understand) {}

  current(scope: string) {
    const expired = (item: { scope:string; expires:number }) => item.scope !== scope || item.expires <= Date.now();
    if (this.pending && expired(this.pending)) { this.pending = undefined; this.submissions.clear(); }
    if (this.choosing && expired(this.choosing)) { this.choosing = undefined; this.submissions.clear(); }
    for (const [key, value] of this.submissions) if (expired(value)) this.submissions.delete(key);
    if (!this.submissions.size) this.candidates = undefined;
    return this.pending?.draft;
  }

  private matchingSubmission(input: DesktopMessage) {
    const saved = this.submissions.get(submissionKey(input));
    if (!saved || isDeepStrictEqual(input, saved.input)) return saved;
    // The host must have admitted this exact input after the preview.
    if (saved.input.panel && !input.panel && input.receivedAt !== undefined && input.receivedAt >= saved.readyAt
      && input.clientTimeZone === saved.input.clientTimeZone && input.text === saved.input.text) return saved;
  }

  observeStatus(scope: string, input: DesktopMessage) {
    // A tool checking the environment as part of the current request
    // is not a new owner question.
    if (this.matchingSubmission(input)) return;
    this.submissions.clear();
    this.choosing = { scope, expires: Date.now() + lifetime };
  }

  async interpret(scope: string, input: DesktopMessage, timeZone: string, entry: 'desktop'|'wecom', active: () => void,
    candidates: DesktopCandidates) {
    const previous = this.current(scope);
    if (!isDeepStrictEqual(candidates, this.candidates)) this.submissions.clear();
    const saved = this.matchingSubmission(input);
    if (saved) {
      // After transfer, all tools (including the independent read) must
      // carry that same host message ID. Each still checks its own grant.
      saved.input = input;
      return saved.request;
    }
    // Consuming a status question here is part of this submission. Another
    // status check, a changed proposal or expiry invalidates the handoff.
    const expires = Math.min(this.choosing?.expires ?? Infinity, this.pending?.expires ?? Infinity, Date.now() + lifetime);
    let request: Requirement;
    try {
      request = await this.understand(input.text, { entry, timeZone, previous:previous?.text, choosing:!!this.choosing, candidates });
      active();
    } catch (error) {
      // A failed edit must not leave an older scope available for approval.
      if (previous || this.choosing) this.clear();
      else this.submissions.delete(submissionKey(input));
      throw error;
    }
    if ((request.revision || request.intent === 'confirm_preview') && (!previous || this.current(scope) !== previous)) throw changed();
    // Retire the displayed card as soon as an edit is understood. A revised
    // business draft must wait for desktop_prepare on this actual message.
    const base = request.revision && this.pending ? { text:this.pending.draft.text,
      sourceRequestIds:this.pending.sourceRequestIds, business:this.pending.business } : undefined;
    if (request.revision || request.intent === 'clarify' || request.intent === 'application' ||
      request.intent === 'other' && request.excluded.length)
      this.pending = undefined;
    if (this.pending?.draft !== previous || this.choosing || request.intent === 'status') this.submissions.clear();
    this.choosing = request.intent === 'status' ? { scope, expires:Date.now() + lifetime } : undefined;
    this.candidates = candidates;
    this.submissions.set(submissionKey(input), { scope, input, request, base, readyAt:Date.now(), expires });
    return request;
  }

  propose(scope: string, request: Requirement, input: OwnerMessage, revision: number, timeZone: string,
    { existing, sourceRequestId, prepareBusiness }: Handoff) {
    this.current(scope);
    const saved = this.matchingSubmission(input);
    if (!saved || saved.request !== request) throw changed();
    if (this.pending?.request === request) return this.pending.draft;
    const prior = saved.base?.business ?? [];
    const waiting = request.mixed && !prepareBusiness && (request.drafts.length || !prior.length);
    if (this.pending || !waiting) {
      this.pending = undefined;
      this.submissions.clear();
      this.submissions.set(submissionKey(input), saved);
    }
    if (waiting) return;
    let business = request.mixed ? prepareBusiness?.() ?? prior : [];
    if (request.replaces || prior.length && request.drafts.length) {
      const matches = prior.filter(item => !request.replaces || item.title === request.replaces);
      if (matches.length !== 1 || business.length !== 1) throw new Error('请指明确切的原事项和新内容，或重新说明完整安排。');
      business = prior.map(item => item === matches[0] ? business[0]! : item);
    }
    if (business.some(item => item.target && request.excluded.includes(item.target))) throw changed();
    const text = saved.base ? saved.base.text + '\n' + input.text : input.text;
    if (text.length > 8000) throw changed();
    // A caller can reuse an RPC id, even after cancellation. Confirmation
    // always names the unique server proposal that was actually displayed.
    const requestId = randomUUID();
    const goal = desktopGoal(request, text, requestId, timeZone);
    const steps = request.mixed ? mixedSteps(request, goal, business, existing) : goal;
    const draft = { requestId, text, steps, revision, timeZone };
    const sourceRequestIds = [...(saved.base?.sourceRequestIds ?? [])];
    if (sourceRequestId && !sourceRequestIds.includes(sourceRequestId)) sourceRequestIds.push(sourceRequestId);
    const offeredAt = Date.now();
    this.pending = { scope, offeredAt, expires: offeredAt + lifetime, draft, input, request, business, sourceRequestIds };
    return draft;
  }

  matching(scope: string, requestId: unknown, ownerMessage?: string) {
    const draft = this.current(scope);
    if (!draft || draft.requestId !== requestId || ownerMessage && ownerMessage === this.pending?.input.id) throw changed();
    return { ...draft, sourceRequestIds:this.pending?.sourceRequestIds };
  }

  /** Keep the same offer visible. The chat suggestion can be recorded with the
   * later panel commit, but cannot commit the proposal on its own. */
  suggestSave(scope: string, requestId: unknown, input: DesktopMessage, sourceRequestId: string) {
    this.matching(scope, requestId, input.id);
    const pending = this.pending!;
    if (input.receivedAt !== undefined && input.receivedAt < pending.offeredAt) throw changed();
    if (pending.sourceRequestIds.length < 32 && !pending.sourceRequestIds.includes(sourceRequestId)) pending.sourceRequestIds.push(sourceRequestId);
    return structuredClone(pending.draft);
  }

  clear() {
    this.submissions.clear();
    this.candidates = this.pending = this.choosing = undefined;
  }
}
