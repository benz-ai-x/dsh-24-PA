import { randomUUID } from 'node:crypto';
import { desktopGoal } from './desktop-goal.js';
import type { DesktopItem } from './desktop-journal.js';
import type { OwnerMessage } from './desktop-intent.js';
import type { Requirement, Understand } from './requirement.js';

interface GoalPreview {
  requestId: string; text: string; steps: DesktopItem[]; timeZone: string; revision: number;
}

const changed = () => new Error('接入预览已变化。请回到原交办，重新核对范围。');
const lifetime = 15 * 60_000;

/** Only unconfirmed proposals live here. The runtime serializes desktop
 * operations per session. No model output is accepted from RPC arguments. */
export class DesktopGoalPreview {
  private pending?: { scope: string; expires: number; draft: GoalPreview; ownerMessage?: string };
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
    if (request.intent === 'clarify' || request.intent === 'application') this.pending = undefined;
    if (request.revision && (!previous || this.current(scope) !== previous)) throw changed();
    this.last = { scope, input, request, expires:Date.now() + lifetime };
    this.choosing = undefined;
    if (request.intent === 'status') this.observeStatus(scope);
    return request;
  }

  propose(scope: string, request: Requirement, input: OwnerMessage, revision: number, timeZone: string) {
    const previous = this.current(scope);
    if (previous && this.pending?.ownerMessage === input.id) return previous;
    if (request.revision && !previous) throw changed();
    this.pending = undefined;
    const text = request.revision && previous ? previous.text + '\n' + input.text : input.text;
    if (text.length > 8000) throw changed();
    // A caller can reuse an RPC id, even after cancellation. Confirmation
    // always names the unique server proposal that was actually displayed.
    const requestId = randomUUID();
    const steps = desktopGoal(request, text, requestId, timeZone);
    const draft = { requestId, text, steps, revision, timeZone };
    this.pending = { scope, expires: Date.now() + lifetime, draft, ownerMessage:input.id };
    return draft;
  }

  matching(scope: string, requestId: unknown, ownerMessage?: string) {
    const draft = this.current(scope);
    if (!draft || draft.requestId !== requestId || ownerMessage && ownerMessage === this.pending?.ownerMessage) throw changed();
    return draft;
  }

  clear() {
    this.last = this.pending = this.choosing = undefined;
  }
}
