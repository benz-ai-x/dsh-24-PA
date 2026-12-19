import { randomUUID } from 'node:crypto';
import type { PaConfig } from './config.js';
import type { PaDb } from './db.js';
import type { InboundEvent } from './feishu.js';
import { feishuBindingConflict, knownTenant } from './feishu-setup.js';
import type { HandwritingPipeline } from './handwriting-pipeline.js';
import type { ContentBlock } from './host.js';
import type { KeyedQueue } from './keyed-queue.js';
import type { MaintenanceHealth } from './maintenance-health.js';
import type { InboxRow } from './repo/inbox.js';
import type { NewOutbox, Repos } from './repo.js';
import type { RoutingEntry } from './routing-entry.js';
import { hash, nowIso } from './util.js';
import type { WorkspaceExecution } from './workspace-execution.js';

type OwnerMessage = Parameters<RoutingEntry['registerMessage']>[0];

interface EntryContext {
  config: PaConfig | null;
  repos: Repos | null;
  db: PaDb | null;
}

interface FeishuEntryDeps {
  executions: Pick<WorkspaceExecution, 'run'>;
  context(): EntryContext;
  expectedApp(config: PaConfig): string;
  configuredApp(): string;
  pilot(): boolean;
  routing(): RoutingEntry | null;
  handwriting: Pick<HandwritingPipeline, 'processReviewCard' | 'isNoteImage' | 'collectNotePage'>;
  readiness(): ReturnType<MaintenanceHealth['readiness']>;
  ownerNotification(key: string, text: string): Promise<NewOutbox | null>;
  notifyOwner(key: string, text: string): Promise<void>;
  recordConnectionEvidence(scope: string, message: string, detail: unknown): Promise<void>;
  received(at: string): void;
  kick(): void;
  establishSessions(): Promise<void>;
  sessionId(): string;
  gate: KeyedQueue['run'];
  attach(message: OwnerMessage, parent: string): Promise<boolean>;
  submit(sessionId: string, requestId: string, content: ContentBlock[], timeZone: string, inboxId: string): Promise<void>;
  followUp(workItemId: string, input: string, inboxEventId: string): Promise<void>;
}

/** Owns Feishu event admission, dispatch and original-message associations. */
export class FeishuEntry {
  constructor(private readonly deps: FeishuEntryDeps) {}

  private async rejection(event: InboundEvent, config: PaConfig, repos: Repos,
    { expectedApp, pilot, receipt }: { expectedApp: string; pilot: boolean; receipt?: InboxRow }) {
    const checkBinding = pilot || (this.deps.context().db?.kind === 'sqlite' && event.appId && knownTenant(event.tenantKey));
    if (receipt) {
      const { pilotProfile, receivedProfile } = receipt.payload;
      const changed = [pilotProfile, receivedProfile].some(profile => profile !== undefined && profile !== config.larkProfile);
      if (changed || (pilot && (receipt.kind !== event.kind || receipt.event_id !== event.eventId))) return '飞书事件与入账记录不符。';
      if (!checkBinding) return null;
    }
    if (event.kind === 'message' && event.chatType !== 'p2p') return '仅处理主人私聊消息。';
    if (!config.ownerOpenId || event.senderOpenId !== config.ownerOpenId) return '发送者不是已绑定的主人。';
    if (expectedApp && event.appId && event.appId !== expectedApp) return '事件来自另一个应用，不属于本24私助。';
    if (pilot || config.storage === 'sqlite' && config.sources && config.mode === 'feishu' && (!config.folderToken || !config.tasklistId)) {
      if (config.mode !== 'feishu' || !expectedApp || !event.appId || !knownTenant(event.tenantKey)) return '飞书事件的应用或租户无法核对。';
      if (event.kind === 'card' && !event.eventId?.trim()) return '飞书审核卡缺少可核验的事件号。';
    }
    let refreshProfile = false;
    if (checkBinding) {
      const previous = await repos.bindings.get(event.appId, event.tenantKey, config.ownerOpenId);
      // A profile change takes effect on the first new owner message only.
      // The binding update below is conditional on successful inbox deduplication.
      refreshProfile = !!previous && previous.lark_profile !== config.larkProfile;
      const mayRefresh = !pilot && !receipt && event.kind === 'message' && config.mode === 'feishu' && !!expectedApp;
      if (previous && (previous.status !== 'active' || (refreshProfile && !mayRefresh))) return '飞书事件的绑定无法核对。';
    }
    const conflict = await feishuBindingConflict(repos, config.ownerOpenId, event.appId || expectedApp, event.tenantKey, {
      requireEstablishedTenant: pilot && event.kind === 'card', requireUniqueTenant: pilot || refreshProfile,
    });
    if (conflict === 'app') return '事件应用与已确认的主人归属不一致。';
    if (conflict === 'tenant') return '事件租户缺失或与已绑定的主人身份不一致。';
    return null;
  }

  async handleInbound(event: InboundEvent): Promise<void> {
    return this.deps.executions.run(async () => {
      const { config, repos, db } = this.deps.context();
      if (!config || !repos || !db) throw new Error('24私助尚未就绪。');
      const expectedApp = this.deps.expectedApp(config);
      const pilot = this.deps.pilot();
      const accept = async () => {
        const reason = await this.rejection(event, config, repos, { expectedApp, pilot });
        if (reason) {
          // The digest identifies only a refusal. It must never authorize a click.
          const eventId = event.eventId?.trim() ? event.eventId : 'unnumbered:' + hash(JSON.stringify({ ...event, eventId: '' }));
          await repos.inbox.insertRejected({ eventId, source: 'feishu', kind: event.kind, payload: event }, reason);
          return false;
        }
        // Never promote a local row key to a platform ID. Only this entry can
        // declare which profile was in use at receipt, never the sender.
        const { inserted } = await repos.inbox.insert({
          eventId: event.kind === 'card' && !event.eventId ? randomUUID() : event.eventId,
          source: 'feishu',
          kind: event.kind,
          payload: { ...event, pilotProfile: pilot ? config.larkProfile : undefined,
            receivedProfile: !pilot && db.kind === 'sqlite' ? config.larkProfile : undefined,
            // Scope a replay to this receiver without treating its app as evidence from the event.
            dedupScope: db.kind === 'sqlite' && expectedApp && event.kind === 'message'
              ? { app: expectedApp, tenant: knownTenant(event.tenantKey) ? event.tenantKey : null } : undefined,
            identityRejected: undefined, rejected: undefined, reservedNoteId: undefined },
          // The question is classified later, outside the receipt transaction.
          // A queued message must never pick up a subsequent acceptance.
          planTimeZone: event.kind === 'message' ? config.timeZone : undefined,
        });
        if (!inserted || config.mode !== 'feishu') return inserted;
        const tenantKey = event.tenantKey || 'unknown';
        if (db.kind === 'sqlite') {
          // A click or an incomplete application identity cannot establish a tenant.
          if (event.kind !== 'message' || !expectedApp || event.appId !== expectedApp) return true;
          if (!knownTenant(tenantKey)) {
            // Preserve the legacy placeholder once, never refresh it or store a malformed tenant.
            if (tenantKey !== 'unknown' || await repos.bindings.get(event.appId, tenantKey, config.ownerOpenId)) return true;
          }
        }
        await repos.bindings.upsert({
          appId: event.appId || expectedApp, tenantKey,
          ownerOpenId: config.ownerOpenId, larkProfile: config.larkProfile, chatId: event.chatId,
        });
        return true;
      };
      // Keep the first tenant claim and inbox receipt indivisible. SQLite
      // repository calls join this transaction, including nested inbox inserts.
      const inserted = db.kind === 'sqlite' ? await db.withTransaction(accept) : await accept();
      if (!inserted) return;
      this.deps.received(nowIso());
      if (config.ownerOpenId && event.senderOpenId === config.ownerOpenId && expectedApp && event.appId === expectedApp && knownTenant(event.tenantKey)) {
        await this.deps.recordConnectionEvidence('feishu.inbound-enterprise', '真实入站携带企业标识，已通过当前主人与应用校验；授权企业另列。', { appId: event.appId, tenantKey: event.tenantKey, ownerOpenId: event.senderOpenId });
        await this.deps.recordConnectionEvidence(event.kind === 'card' ? 'feishu.card-receive' : 'feishu.receive',
          '已接纳通过主人、应用与企业归属校验的入站；消息处理与审核裁决分别记录。', { eventId: event.eventId, kind: event.kind, tenantKey: event.tenantKey, profile: config.larkProfile });
      }
      this.deps.kick();
    });
  }

  /** Whether the turn that took `row` had taken work from it before the process was lost (#346). Through the
   *  entry the acceptance is on record against the message itself. The direct path keeps no such record: what the
   *  session went on to do is on record by time — work it made after the message was handed to it, in the turn
   *  that had it. Work that ended at its admission and never reached a Worker was not taken: nothing of it comes
   *  back to the owner. */
  async turnTookWork(row: InboxRow, db: PaDb, repos: Repos): Promise<boolean> {
    const standing = `(w.status <> 'failed' or exists (select 1 from pa24.worker_run r where r.work_item_id = w.id))`;
    const trigger = await repos.triggerEvents.byOrigin('feishu', row.event_id);
    if (trigger) {
      const found = await db.query(`select 1 from pa24.routing_decision d join pa24.work_item w on w.id = d.work_item_id
        where d.trigger_id = $1 and d.kind = 'accept' and ${standing} limit 1`, [trigger.id]);
      return found.rowCount > 0;
    }
    if (!row.target_session || !row.processed_at) return false;
    const found = await db.query(`select 1 from pa24.work_item w where w.parent_session_id = $1 and w.decision_id is null and w.created_at >= $2
      and ${standing} limit 1`, [row.target_session, row.processed_at]);
    return found.rowCount > 0;
  }

  async receive(row: InboxRow): Promise<void> {
    const { config, repos, db } = this.deps.context();
    if (!config || !repos) return;
    const event = row.payload as InboundEvent;
    // A crash may leave an older receipt queued across an identity or pilot
    // change. Recheck it before processing, including non-routed cards and photos.
    if (row.source === 'feishu' && db?.kind === 'sqlite') {
      const pilot = this.deps.pilot() || row.payload.pilotProfile !== undefined;
      const expectedApp = this.deps.expectedApp(config);
      const error = await this.rejection(event, config, repos, { expectedApp, pilot, receipt: row });
      if (error) {
        await repos.inbox.rejectIdentityRecheck(row.event_id, error);
        return;
      }
    }
    if (row.kind === 'card') {
      await this.deps.handwriting.processReviewCard(row.event_id, event);
      const receipt = await repos.inbox.get(row.event_id);
      if (receipt?.status === 'delivered' && knownTenant(event.tenantKey) && event.appId && event.appId === this.deps.configuredApp() && event.senderOpenId === config.ownerOpenId) {
        await this.deps.recordConnectionEvidence('feishu.review-callback', '真实版本审核回调已通过主人、应用、企业与版本校验并保存裁决。', { eventId: row.event_id, requestId: receipt.request_id });
      }
      return;
    }
    const isInboundImage = this.deps.handwriting.isNoteImage(event);
    // Replies pin to their original target before any fresh handling: a photo
    // answering a note ack appends a page to that note instead of opening a
    // new one (P28: never auto-merge different discussions).
    if (event.parentMessageId && isInboundImage) {
      const route = await repos.messageRoutes.lookup(event.parentMessageId);
      if (route?.note_id) {
        await this.deps.handwriting.collectNotePage(row.event_id, event, route.note_id);
        return;
      }
    }
    if (isInboundImage) {
      await this.deps.handwriting.collectNotePage(row.event_id, event, null);
      return;
    }
    const input = String(event.text ?? '').trim();
    if (!input) {
      await repos.inbox.mark(row.event_id, { status: 'rejected', error: '空消息' });
      return;
    }
    if (input === '/24pa' || input === '/帮助') {
      const ready = this.deps.readiness();
      const pg = ready.items.find(i => i.id === 'postgres');
      const reply = await this.deps.ownerNotification(
        `status:${event.eventId}`,
        [
          '24私助已收到你的消息。',
          `绑定：${config.ownerOpenId ? '已按配置绑定主人' : '尚未在配置中绑定主人'}`,
          `业务账本（${db?.kind === 'sqlite' ? 'SQLite' : 'PostgreSQL'}）：${pg?.state === 'ok' ? '正常' : pg?.message ?? '未知'}`,
          '直接告诉我需要办理什么；也可以说“查看正在处理的事”。配置与记忆维护请到 dsh 的24私助会话。',
        ].join('\n'),
      );
      if (reply) await repos.outbox.enqueue({ ...reply, association: { inboxEventId: row.event_id } });
      await repos.inbox.mark(row.event_id, { status: 'delivered', requestId: `status:${event.eventId}` });
      return;
    }
    // A reply to one of our messages is pinned to its original target
    // (work item / note / object); it never falls back to a fresh delegation.
    if (event.parentMessageId) {
      const route = await repos.messageRoutes.lookup(event.parentMessageId);
      // With the isolated entry on, a reply that names work the entry routed goes to that work as a
      // supplement (#350): no new evaluation, and the Lead is not asked. What names nothing routed goes on as before.
      if (this.deps.routing() && await this.deps.gate(this.deps.sessionId(), () => this.deps.attach(this.ownerMessage(row, event, input), event.parentMessageId!))) return;
      if (!route) {
        await this.deps.notifyOwner(
          `route-unknown:${event.eventId}`,
          '这条引用没有可恢复的事项记录；请直接说明需要办理什么，或告诉我事项名称。',
        );
        await repos.inbox.mark(row.event_id, { status: 'rejected', error: '引用目标未知' });
        return;
      }
      if (route.work_item_id) {
        await this.deps.followUp(route.work_item_id, input, row.event_id);
        return;
      }
      if (route.note_id) {
        const note = await repos.notes.getNote(route.note_id);
        const pages = note ? await repos.notes.pagesOf(note.id) : [];
        const saved = pages.filter(p => p.status === 'saved').length;
        await this.deps.establishSessions();
        const requestId = `feishu:${event.eventId}`;
        const content: ContentBlock[] = [
          {
            type: 'text',
            text: `${input}\n\n[关联手写笔记：${note?.id ?? route.note_id}（已收 ${saved} 页原稿）。需要识别整理时用 pa24_delegate 委派 handwriting 并传 noteId=${note?.id ?? route.note_id}；当前时间 ${nowIso()}，用户时区 ${config.timeZone}。]`,
          },
        ];
        await this.deps.gate(this.deps.sessionId(), () =>
          this.deps.submit(this.deps.sessionId(), requestId, content, config.timeZone, row.event_id),
        );
        return;
      }
      // reply/status routes point at the access session conversation itself
    }
    // Regular delegation: durable admission into the fixed access session.
    await this.deps.establishSessions();
    const routing = this.deps.routing();
    if (routing) {
      // The isolated entry: one event, evaluated in its turn; the message waits here while another
      // evaluation of the conversation is in progress.
      await this.deps.gate(this.deps.sessionId(), () => routing.receive(this.ownerMessage(row, event, input)));
      return;
    }
    const requestId = `feishu:${event.eventId}`;
    const content: ContentBlock[] = [
      {
        type: 'text',
        text: `${input}\n\n[接入信息：当前时间 ${nowIso()}，用户时区 ${config.timeZone}。]`,
      },
    ];
    await this.deps.gate(this.deps.sessionId(), () =>
      this.deps.submit(this.deps.sessionId(), requestId, content, config.timeZone, row.event_id),
    );
  }

  private ownerMessage(row: InboxRow, event: InboundEvent, text: string): OwnerMessage {
    const config = this.deps.context().config!, owner = config.ownerOpenId || event.senderOpenId;
    const app = event.appId || this.deps.expectedApp(config);
    return { row, text, source: { kind: 'feishu', app, tenant: event.tenantKey ?? '', owner, originEventId: event.eventId },
      replyTarget: `feishu:${owner}`, originMessageId: event.messageId };
  }
}
