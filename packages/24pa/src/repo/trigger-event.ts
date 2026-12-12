import type { PaDb, PaQueryer } from '../db.js';
import { readLedgerOwner } from './ledger.js';

/** Who sent one event, as the source adapter verified it. WeChat carries its binding generation. */
export type TriggerSource =
  | { kind: 'feishu'; app: string; tenant: string; owner: string; originEventId: string }
  | { kind: 'weixin'; account: string; owner: string; generation: string; originEventId: string };

export interface TriggerEventRow {
  id: string;
  kind: 'message.received' | 'schedule.occurred' | 'manual.requested' | 'domain.changed';
  source: TriggerSource['kind'];
  /** The ledger's registered workspace identity, never a per-activation binding token. */
  workspace_id: string;
  source_identity: string;
  origin_event_id: string;
  /** The message's own id on the platform, where it has one: what a reply to it quotes. */
  origin_message_id: string | null;
  binding_generation: string | null;
  /** The entry session that received the event. */
  session_id: string;
  /** The entry conversation this event belongs to; its evaluations run one batch at a time. */
  route_key: string;
  text: string | null;
  /** Where results of work from this event go back to, fixed by the source adapter. */
  reply_target: unknown;
  occurred_at: Date;
  received_at: Date;
}

export interface TriggerRegistration {
  source: TriggerSource;
  sessionId: string;
  kind?: TriggerEventRow['kind'];
  text?: string;
  replyTarget?: unknown;
  occurredAt?: Date;
  /** The message's own id on the platform. */
  originMessageId?: string;
}

export const triggerIdentity = (source: TriggerSource): string =>
  source.kind === 'feishu' ? `${source.app}/${source.tenant}/${source.owner}` : `${source.account}/${source.owner}`;

/** Feishu has no binding generation; WeChat's is part of the conversation's identity. */
export function triggerRouteKey(workspaceId: string, source: TriggerSource): string {
  return source.kind === 'feishu'
    ? `feishu:${workspaceId}:${source.app}/${source.tenant}/${source.owner}`
    : `weixin:${workspaceId}:${source.generation}:${source.account}/${source.owner}`;
}

export function triggerEventId(workspaceId: string, source: TriggerSource): string {
  return source.kind === 'feishu'
    ? `feishu:${workspaceId}:${source.app}:${source.tenant}:${source.originEventId}`
    : `weixin:${workspaceId}:${source.generation}:${source.originEventId}`;
}

export class TriggerEventRepo {
  constructor(private readonly db: PaDb) {}
  async get(id: string, tx: PaQueryer = this.db): Promise<TriggerEventRow | null> {
    return (await tx.query<TriggerEventRow>('select * from pa24.trigger_event where id = $1', [id])).rows[0] ?? null;
  }
  /** The entry conversations a Lead session has events from. */
  async routeKeys(sessionId: string, tx: PaQueryer = this.db): Promise<string[]> {
    return (await tx.query<{ route_key: string }>('select distinct route_key from pa24.trigger_event where session_id = $1', [sessionId])).rows.map(row => row.route_key);
  }
  /** The event a source message was registered as, by the source's own id of that message. */
  async byOrigin(source: TriggerSource['kind'], originEventId: string, tx: PaQueryer = this.db): Promise<TriggerEventRow | null> {
    return (await tx.query<TriggerEventRow>('select * from pa24.trigger_event where source = $1 and origin_event_id = $2', [source, originEventId])).rows[0] ?? null;
  }
  /** Look up an admitted message through its own channel. A host request supplies no authority to choose one. */
  async forInbox(eventId: string): Promise<TriggerEventRow | null> {
    const { rows } = await this.db.query<TriggerEventRow>(`select t.* from pa24.trigger_event t
      join pa24.inbox i on i.event_id = t.origin_event_id and i.source = t.source
      where i.event_id = $1`, [eventId]);
    return rows.length === 1 ? rows[0]! : null;
  }
  /** The existing plan conversation delegates directly. It has no routing receipt, but a
   * WorkItem already names this message, so an evaluation timeout must not delegate again. */
  async hasDirectWeixinWork(trigger: TriggerEventRow, tx: PaQueryer = this.db): Promise<boolean> {
    if (trigger.source !== 'weixin' || this.db.kind !== 'sqlite') return false;
    const result = await tx.query(`select 1 from pa24.work_item where origin = 'weixin'
      and parent_session_id = $1 and decision_id is null and owner_input ->> 'sourceId' = $2 limit 1`,
    [trigger.session_id, trigger.origin_event_id]);
    return result.rowCount > 0;
  }
  /** The event a source message was registered as, by that message's own id on the platform. */
  async byOriginMessage(source: TriggerSource['kind'], originMessageId: string, tx: PaQueryer = this.db): Promise<TriggerEventRow | null> {
    return (await tx.query<TriggerEventRow>('select * from pa24.trigger_event where source = $1 and origin_message_id = $2 order by received_at desc limit 1', [source, originMessageId])).rows[0] ?? null;
  }
  /** Events of one entry conversation waiting to be handed to the Lead, oldest first: never evaluated, or
   * sent back by an evaluation that ended without a decision. An evaluation in progress, or one that left
   * the event waiting for the owner, keeps the event out of this list. So does a reply the entry settled
   * without the Lead (#350) — offered to work while the owner was asked which, attached to work, or reached
   * it: where it went is on record, and it is not the Lead's to evaluate — unless the work handed it back:
   * then it is the Lead's again. What an evaluation accepted is no reason to keep an event from the Lead: its
   * other items may still be waiting for a decision. A message a run handed back, or that went back because the
   * run ended without reading it (#352), is waiting until the entry has taken it up again — whatever became of
   * the evaluation it had on arrival: the return is an evaluation of its own. */
  async waiting(routeKey: string, tx: PaQueryer = this.db): Promise<string[]> {
    return (await tx.query<{ id: string }>(`select t.id from pa24.trigger_event t
      where t.route_key = $1
        and (t.source <> 'weixin' or not exists (select 1 from pa24.weixin_input_review x where x.event_id = t.origin_event_id))
        and not exists (select 1 from pa24.routing_eval e where e.trigger_id = t.id and e.status = 'active')
        and (exists (select 1 from pa24.trigger_disposition h where h.trigger_id = t.id and h.kind = 'handback')
          or not exists (select 1 from pa24.trigger_disposition d where d.trigger_id = t.id and (d.kind in ('offered', 'reached')
            or d.kind = 'decision' and exists (select 1 from pa24.routing_decision r where r.id = d.decision_id and r.kind = 'attach'))))
        and (coalesce((select e.reason from pa24.routing_eval e where e.trigger_id = t.id order by e.seq desc limit 1), '') in ('', 'expired', 'policy_changed')
            and (t.source <> 'weixin' or not exists (select 1 from pa24.routing_eval w where w.trigger_id = t.id))
          or (exists (select 1 from pa24.trigger_disposition h where h.trigger_id = t.id and h.kind = 'handback')
            and not exists (select 1 from pa24.trigger_disposition r where r.trigger_id = t.id and r.kind = 'reevaluated')))
      order by t.received_at, t.id`, [routeKey])).rows.map(row => row.id);
  }
  /** Registers the event once under the ledger's own workspace identity. The same event under another
   * identity is refused: it is not the caller's event and its result is not theirs to read. */
  async register(input: TriggerRegistration, tx: PaQueryer): Promise<{ trigger: TriggerEventRow; repeated: boolean }> {
    const owner = await readLedgerOwner(tx);
    if (!owner) throw new Error('账本尚未登记工作区，不能登记触发事件。');
    const identity = triggerIdentity(input.source), generation = input.source.kind === 'weixin' ? input.source.generation : null;
    const id = triggerEventId(owner.workspace_id, input.source);
    // WorkRouter holds SQLite's immediate transaction across lookup and insert. A new envelope
    // for the same Feishu message must not create a second trigger. Keep exact historical IDs
    // authoritative, including the identity check below on a conflicting event ID.
    if (this.db.kind === 'sqlite' && input.source.kind === 'feishu' && input.originMessageId && (input.kind ?? 'message.received') === 'message.received') {
      const prior = (await tx.query<TriggerEventRow>(`select * from pa24.trigger_event
        where source = 'feishu' and kind = 'message.received' and origin_message_id = $1
          and workspace_id = $2 and source_identity = $3 and binding_generation is null
          and not exists (select 1 from pa24.trigger_event where id = $4)
        order by received_at, id limit 1`, [input.originMessageId, owner.workspace_id, identity, id])).rows[0];
      if (prior) return { trigger: prior, repeated: true };
    }
    const inserted = await tx.query<TriggerEventRow>(`insert into pa24.trigger_event
      (id, kind, source, workspace_id, source_identity, origin_event_id, origin_message_id, binding_generation, session_id, route_key, text, reply_target, occurred_at)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) on conflict (id) do nothing returning *`,
    [id, input.kind ?? 'message.received', input.source.kind, owner.workspace_id, identity, input.source.originEventId, input.originMessageId ?? null, generation,
      input.sessionId, triggerRouteKey(owner.workspace_id, input.source), input.text ?? null, input.replyTarget === undefined ? null : JSON.stringify(input.replyTarget), input.occurredAt ?? new Date()]);
    if (inserted.rows[0]) return { trigger: inserted.rows[0], repeated: false };
    const prior = (await tx.query<TriggerEventRow>('select * from pa24.trigger_event where id = $1', [id])).rows[0]!;
    if (prior.source_identity !== identity || prior.binding_generation !== generation) {
      throw new Error('该事件已由其他来源身份或绑定代次登记，不能取得它的结果。');
    }
    return { trigger: prior, repeated: true };
  }
}
