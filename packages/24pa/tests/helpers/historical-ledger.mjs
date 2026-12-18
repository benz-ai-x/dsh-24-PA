/** Test fixtures for persisted rows from the retired local dispatcher. */
export async function seedReminderOccurrence(db, { id, ruleId, dueAt, status = 'pending', outboxKey = null, deferredUntil = null }) {
  await db.query(`insert into pa24.reminder_occurrence (id, rule_id, due_at, status, outbox_dedup_key, deferred_until)
    values ($1, $2, $3, $4, $5, $6)`, [id, ruleId, dueAt, status, outboxKey, deferredUntil]);
}

export async function outboxForWeixinInput(repos, eventId) {
  const inbox = await repos.inbox.get(eventId);
  if (!inbox?.binding_generation) return [];
  const matching = [];
  for (let offset = 0; ; offset += 50) {
    const page = await repos.outbox.weixinRows(inbox.binding_generation, offset);
    matching.unshift(...page.filter(row => row.channel === 'weixin' && row.association?.inboxEventId === eventId).reverse());
    if (page.length < 50) return matching;
  }
}
