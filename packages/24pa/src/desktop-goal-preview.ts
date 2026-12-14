import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { desktopGoal } from './desktop-goal.js';
import type { DesktopItem } from './desktop-journal.js';
import type { OwnerMessage } from './desktop-intent.js';
import type { Requirement, Understand } from './requirement.js';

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
    const [account] = steps.splice(index, 1);
    if (existing.some(item => item.kind === 'access' && item.target === target)) continue;
    access.push({ ...account!, kind:'access', target, title:target === 'wecom' ? '企业微信' : '飞书' });
  }
  const result = [...access, ...steps];
  if (!steps.some(step => step.kind === 'goal')) {
    for (const item of result) item.sourceId = business[0]!.sourceId;
  }
  return [...result, ...business];
}

/** Only unconfirmed proposals live here. The runtime serializes desktop
 * operations per session. No model output is accepted from RPC arguments. */
export class DesktopGoalPreview {
  private pending?: { scope: string; expires: number; draft: GoalPreview; input: OwnerMessage; request: Requirement;
    business: DesktopItem[]; sourceRequestIds: string[] };
  private choosing?: { scope: string; expires: number };
  private last?: { scope: string; expires: number; input: OwnerMessage; request: Requirement };

  constructor(private readonly understand: Understand) {}

  current(scope: string) {
    const expired = (item: { scope:string; expires:number }) => item.scope !== scope || item.expires <= Date.now();
    if (this.pending && expired(this.pending)) this.pending = undefined;
    if (this.choosing && expired(this.choosing)) this.choosing = undefined;
    if (this.last && expired(this.last)) this.last = undefined;
    return this.pending?.draft;
  }

  observeStatus(scope: string) {
    this.choosing = { scope, expires: Date.now() + lifetime };
  }

  async interpret(scope: string, input: OwnerMessage, timeZone: string, entry: 'desktop'|'wecom', active: () => void) {
    const previous = this.current(scope);
    if (this.last?.input.id === input.id && this.last.input.text === input.text) return this.last.request;
    let request: Requirement;
    try {
      request = await this.understand(input.text, { entry, timeZone, previous:previous?.text, choosing:!!this.choosing });
      active();
    } catch (error) {
      // A failed edit must not leave an older scope available for approval.
      this.clear();
      throw error;
    }
    if (request.intent === 'clarify' || request.intent === 'application' || request.intent === 'cancel' ||
      request.intent === 'other' && request.excluded.length)
      this.pending = undefined;
    if (request.revision && (!previous || this.current(scope) !== previous)) throw changed();
    this.last = { scope, input, request, expires:Date.now() + lifetime };
    this.choosing = undefined;
    if (request.intent === 'status') this.observeStatus(scope);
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
