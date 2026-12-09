import type { OutboxRow } from './repo/outbox.js';

/** A step of a start is beginning, and nothing of it is done yet. A start is made of two, in order: execution
 *  capacity is claimed, then the right to submit. A start the process lost in the middle of is told from the step
 *  it is had go on at: after a restart a start may be heard from `submit` alone, its capacity having been claimed
 *  before. */
export type Pa24Start =
  /** Execution capacity is about to be claimed for the work item. */
  | { step: 'capacity'; workItemId: string }
  /** The right to submit a Worker's first input, or to start a Skill run, is about to be claimed. `launchId` is
   *  the first input's own id, or the Skill run's. */
  | { step: 'submit'; launchId: string };

/** What the plugin tells the rest of the host as it goes, only while the isolated message entry is on
 *  (`PA24_ROUTER_ENTRY`): with it off nothing of this branch is in the path. `pa24/start` is told of the entry's
 *  work. `pa24/delivery` is told of every outbox row the plugin asks a channel for, whichever part of the plugin
 *  queued it, and hands the row over as the plugin's own record: a listener that changes it changes what is sent.
 *  Each is told at the line it names and before the plugin's next one, so that a listener knows where a start
 *  or a delivery stands without reaching into the plugin (#351: the recovery e2e loses the process as a step
 *  begins, the way a crash does). A listener is called with the event and what it returns is not waited for; one
 *  that fails — at once, or in what it returned — is said in the log, and keeps no other listener from hearing. */
export interface Pa24Events {
  'pa24/start'(event: Pa24Start): void;
  /** An outbox row at the channel: `asked` — the channel is asked for the row now, and has not answered;
   *  `accepted` — the channel took it, and `messageId` is the id it goes by there where the channel gave one. */
  'pa24/delivery'(event: { phase: 'asked'; row: OutboxRow } | { phase: 'accepted'; row: OutboxRow; messageId?: string }): void;
}

declare module '@deepseek-ai/cordis' {
  interface Events extends Pa24Events {}
}
