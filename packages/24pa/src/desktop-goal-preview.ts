import { desktopGoal, environmentQuestion, goalTimeChange } from './desktop-goal.js';
import type { DesktopItem } from './desktop-journal.js';

interface GoalPreview {
  requestId: string; text: string; steps: DesktopItem[]; timeZone: string; revision: number;
}

const changed = () => new Error('接入预览已变化。请回到原交办，重新核对范围。');
const lifetime = 15 * 60_000;

/** Only a proposal lives here. Losing it cannot lose an accepted request or
 * confer permission after the owner, source configuration or session changes. */
export class DesktopGoalPreview {
  private pending?: { scope: string; expires: number; draft: GoalPreview; ownerMessage?: string };
  private choosing?: { scope: string; expires: number };

  current(scope: string) {
    if (this.pending && (this.pending.scope !== scope || this.pending.expires <= Date.now())) this.pending = undefined;
    if (this.choosing && (this.choosing.scope !== scope || this.choosing.expires <= Date.now())) this.choosing = undefined;
    return this.pending?.draft;
  }

  observeStatus(scope: string, text: string) {
    this.choosing = environmentQuestion(text) ? { scope, expires: Date.now() + lifetime } : undefined;
  }

  propose(scope: string, raw: unknown, requestId: string, revision: number, timeZone: string, ownerMessage?: string) {
    const previous = this.current(scope);
    if (typeof raw !== 'string' || !raw.trim() || raw.length > 8000) return;
    let text = raw.trim();
    if (previous?.requestId === requestId && previous.text === text && this.pending?.ownerMessage === ownerMessage) return previous;
    const time = previous?.steps.some(s => s.kind === 'brief') && goalTimeChange(text);
    let steps: DesktopItem[];
    if (time && previous) {
      text = previous.text + '\n' + text;
      if (text.length > 8000) throw changed();
      steps = previous.steps.map(row => ({ ...row, quote: text, ...(row.kind === 'brief' && { time }) }));
    } else {
      steps = desktopGoal(text, requestId, !!this.choosing);
    }
    this.observeStatus(scope, text);
    if (!steps.length) return;
    const draft = { requestId, text, steps, revision, timeZone };
    this.pending = { scope, expires: Date.now() + lifetime, draft, ownerMessage };
    return draft;
  }

  matching(scope: string, requestId: unknown, ownerMessage?: string) {
    const draft = this.current(scope);
    if (!draft || draft.requestId !== requestId || ownerMessage && ownerMessage === this.pending?.ownerMessage) throw changed();
    return draft;
  }

  clear() {
    this.pending = this.choosing = undefined;
  }
}
