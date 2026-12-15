import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { desktopGoal } from './desktop-goal.js';
import type { DesktopItem } from './desktop-journal.js';
import type { OwnerMessage } from './desktop-intent.js';
import type { DesktopCandidates } from './desktop-selection.js';
import type { Requirement, Understand } from './requirement.js';

type DesktopMessage = OwnerMessage & { panel?: boolean; rpcId?: string; clientTimeZone?: string; receivedAt?: number };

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
  private pending?: { scope: string; expires: number; draft: GoalPreview; input: OwnerMessage; request: Requirement;
    business: DesktopItem[]; sourceRequestIds: string[] };
  private choosing?: { scope: string; expires: number };
  private last?: { scope: string; expires: number; input: DesktopMessage; request: Requirement; readyAt: number;
    entry: 'desktop'|'wecom'; candidates: DesktopCandidates; previous?: string };

  constructor(private readonly understand: Understand) {}

  current(scope: string) {
    const expired = (item: { scope:string; expires:number }) => item.scope !== scope || item.expires <= Date.now();
    if (this.pending && expired(this.pending)) this.pending = undefined;
    if (this.choosing && expired(this.choosing)) this.choosing = undefined;
    if (this.last && expired(this.last)) this.last = undefined;
    return this.pending?.draft;
  }

  private sameSubmission(input: DesktopMessage) {
    const last = this.last;
    if (!last) return false;
    if (isDeepStrictEqual(input, last.input)) return true;
    // The host must have admitted this exact input after the preview.
    return last.input.panel && !input.panel && input.receivedAt !== undefined && input.receivedAt >= last.readyAt
      && input.rpcId === last.input.rpcId && input.clientTimeZone === last.input.clientTimeZone
      && input.text === last.input.text && this.pending?.draft.requestId === last.previous;
  }

  observeStatus(scope: string, input: DesktopMessage) {
    // A tool checking the environment as part of the current request
    // is not a new owner question.
    if (this.sameSubmission(input)) return;
    this.last = undefined;
    this.choosing = { scope, expires: Date.now() + lifetime };
  }

  async interpret(scope: string, input: DesktopMessage, timeZone: string, entry: 'desktop'|'wecom', active: () => void,
    candidates: DesktopCandidates) {
    const previous = this.current(scope);
    const last = this.last;
    if (last && (!last.input.panel || last.entry === entry) && this.sameSubmission(input)
      && isDeepStrictEqual(candidates, last.candidates)) {
      // After transfer, all tools (including the independent read) must
      // carry that same host message ID. Each still checks its own grant.
      last.input = input;
      return last.request;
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
      this.clear();
      throw error;
    }
    if (request.intent === 'clarify' || request.intent === 'application' ||
      request.intent === 'other' && request.excluded.length)
      this.pending = undefined;
    if (request.revision && (!previous || this.current(scope) !== previous)) throw changed();
    this.choosing = request.intent === 'status' ? { scope, expires:Date.now() + lifetime } : undefined;
    this.last = { scope, input, request, entry, candidates, previous:previous?.requestId, readyAt:Date.now(), expires };
    return request;
  }

  propose(scope: string, request: Requirement, input: OwnerMessage, revision: number, timeZone: string,
    { existing, sourceRequestId, prepareBusiness }: Handoff) {
    const previous = this.current(scope);
    const pending = this.pending;
    if (request.revision && !previous) throw changed();
    this.pending = undefined;
    const business = request.mixed ? prepareBusiness?.() ?? (request.revision && pending ? pending.business : []) : [];
    if (request.mixed && !business.length) return;
    if (business.some(item => item.target && request.excluded.includes(item.target))) throw changed();
    if (pending && isDeepStrictEqual(pending.input, input) && isDeepStrictEqual(pending.request, request)
      && isDeepStrictEqual(pending.business, business)) {
      this.pending = pending;
      return pending.draft;
    }
    const text = request.revision && previous ? previous.text + '\n' + input.text : input.text;
    if (text.length > 8000) throw changed();
    // A caller can reuse an RPC id, even after cancellation. Confirmation
    // always names the unique server proposal that was actually displayed.
    const requestId = randomUUID();
    const goal = desktopGoal(request, text, requestId, timeZone);
    const steps = request.mixed ? mixedSteps(request, goal, business, existing) : goal;
    const draft = { requestId, text, steps, revision, timeZone };
    const sourceRequestIds = request.revision && pending ? [...pending.sourceRequestIds] : [];
    if (sourceRequestId && !sourceRequestIds.includes(sourceRequestId)) sourceRequestIds.push(sourceRequestId);
    this.pending = { scope, expires: Date.now() + lifetime, draft, input, request, business, sourceRequestIds };
    return draft;
  }

  matching(scope: string, requestId: unknown, ownerMessage?: string) {
    const draft = this.current(scope);
    if (!draft || draft.requestId !== requestId || ownerMessage && ownerMessage === this.pending?.input.id) throw changed();
    return { ...draft, sourceRequestIds:this.pending?.sourceRequestIds };
  }

  clear() {
    this.last = this.pending = this.choosing = undefined;
  }
}
