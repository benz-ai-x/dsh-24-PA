import type { ReminderRepo } from './repo.js';

export class ReminderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ReminderError';
  }
}

// F45: Native calendars own clock reminders. The ledger only reads backups
// and historical occurrences, including their original delivery receipts.
export class ReminderLedger {
  constructor(private readonly repo: ReminderRepo) {}

  async list(): Promise<unknown> {
    const rules = await this.repo.listRules();
    const occurrences = await this.repo.recentOccurrences(30);
    const rulesView = [];
    for (const rule of rules) {
      const next = await this.repo.nextPendingOccurrence(rule.id);
      rulesView.push({
        ruleId: rule.id,
        kind: rule.kind,
        text: rule.text,
        status: rule.status,
        timeZone: rule.time_zone,
        expression: rule.origin_expression,
        nextDueAt: rule.record?.type === 'calendar' ? null : rule.next_due_at ? new Date(rule.next_due_at).toISOString() : null,
        calendarChannel: rule.record?.type === 'calendar' ? rule.record.channel ?? null : null,
        eventId: rule.record?.event_id ?? null,
        firstStart: rule.record?.start ?? null,
        firstReminderAt: rule.record?.verification ? rule.record.reminder_at ?? null : rule.record?.type === 'calendar' && Number.isFinite(Date.parse(rule.record.start))
          ? new Date(Date.parse(rule.record.start) - (rule.record.reminder_minutes?.[0] ?? 5) * 60000).toISOString() : null,
        verification: rule.record?.verification ?? null,
        pendingCancellation: rule.status !== 'stopped' && rule.record?.cancel_requested === true,
        stopReason: rule.record?.stopReason ?? null,
        nextOccurrence: next ? { id: next.id, dueAt: new Date(next.due_at).toISOString(), status: next.status } : null,
      });
    }
    return {
      rules: rulesView,
      occurrences: occurrences.map(o => ({
        id: o.id,
        ruleId: o.rule_id,
        dueAt: new Date(o.due_at).toISOString(),
        status: o.status,
        deferredUntil: o.deferred_until ? new Date(o.deferred_until).toISOString() : null,
        origin: o.origin_occurrence_id,
      })),
    };
  }

  async occurrenceStatus(occurrenceId: string): Promise<unknown> {
    const occurrence = await this.repo.occurrence(occurrenceId);
    if (!occurrence) throw new ReminderError('提醒实例不存在。');
    const delivery = occurrence.delivery_status ? { status: occurrence.delivery_status, messageId: occurrence.message_id } : null;
    return {
      id: occurrence.id,
      ruleId: occurrence.rule_id,
      dueAt: new Date(occurrence.due_at).toISOString(),
      status: occurrence.status,
      // Platform acceptance only — never infer read or done.
      delivery,
      message: !delivery ? '未查到投递回执。'
        : delivery.status === 'sent' ? `发送状态：sent${delivery.messageId ? `（平台消息 ${delivery.messageId}）` : ''}；仅代表平台接受，不代表已读。`
        : `发送状态：${delivery.status}。未确认投递成功，请核对原消息。`,
    };
  }
}
