import type { ActionOperationRow, WorkItemRow } from './repo.js';
import type { SourceTarget } from './source-registry.js';

/** Where work made from an owner's message comes from, by the kind of record kept of that message — for the
 *  records that name a channel. Words kept as a conversation received them (`session`) name no channel: a
 *  delegation from a conversation keeps them so, whichever access session that conversation is. */
const ORIGIN_OF: Record<string, WorkItemRow['origin']> = { feishu: 'feishu', weixin: 'weixin', panel: 'local' };

/** What does not add up between the words and where the work says it came from, where something does not. */
function wordsNotOfThisWork(item: WorkItemRow, words: NonNullable<WorkItemRow['owner_input']>): string | null {
  if (words.kind === 'session') {
    // The words belong to the work when they were captured in the very conversation that made it: that
    // conversation's access session is what the work's origin was read from.
    return words.sourceId === item.parent_session_id ? null
      : `原话记在别的会话里（交办由「${item.parent_session_id ?? '未记录的会话'}」建立，原话来自「${words.sourceId}」）`;
  }
  return ORIGIN_OF[words.kind] === item.origin ? null : `来源与主人消息对不上（交办来自「${item.origin}」，原话来自「${words.kind}」）`;
}

export interface LegacyEvidenceGap { what: 'owner_words' | 'origin' | 'delivery' | 'binding' | 'write_source' | 'run' | 'skill'; detail: string }

/** Whether work the entry did not accept may go on as it always did (#352). Complete, or not complete with
 * everything that is missing — nothing is filled in, and no decision or authorization is made up for it. */
export type LegacyEvidence = { complete: true } | { complete: false; gaps: LegacyEvidenceGap[] };

/** What has to still hold for an old piece of work — made before the entry, or delegated directly — to be
 * continued on the rule it always had, and for its results to go back to the identity they went to when it was
 * made. Read from the work's own record: what the owner said, where it came from and where its results go, the
 * sources its old writes went to, its run, and the Skill it runs under. A gap is named; nothing is assumed. */
export async function legacyContinuationEvidence(item: WorkItemRow, deps: {
  /** The platform writes the work made. */
  writes: ActionOperationRow[];
  /** Whether a source an old write went to is still registered as it was, to the same identity and resource. */
  sourceBound(target: SourceTarget): Promise<boolean>;
  /** Whether results may still go back to the identity they were sent to when the work was made. */
  deliveryBound(item: WorkItemRow): Promise<boolean>;
  /** Whether a task Skill the work runs under is still known to the workspace and still allowed. */
  skillUsable(item: WorkItemRow): Promise<boolean>;
}): Promise<LegacyEvidence> {
  const gaps: LegacyEvidenceGap[] = [];
  const words = item.owner_input?.messages?.some(message => message.text?.trim()) ? item.owner_input : null;
  if (!words) gaps.push({ what: 'owner_words', detail: '缺主人原话（交办没有记下它依据的本人消息）' });
  if (!['feishu', 'local', 'weixin'].includes(item.origin)) gaps.push({ what: 'origin', detail: `来源不明（origin 记为「${String(item.origin)}」）` });
  else if (words) {
    const notOfThisWork = wordsNotOfThisWork(item, words);
    if (notOfThisWork) gaps.push({ what: 'origin', detail: notOfThisWork });
  }
  if (!item.delivery) gaps.push({ what: 'delivery', detail: '未记录结果投到哪里' });
  else if (item.delivery === 'weixin' && !item.delivery_target) gaps.push({ what: 'delivery', detail: '微信投递缺原投递身份' });
  else if (!(await deps.deliveryBound(item))) gaps.push({ what: 'binding', detail: `结果无法回到原投递身份（原投递「${item.delivery}」，当前绑定已不同）` });
  for (const row of deps.writes) {
    const target = row.params?.sourceContract === 1 ? row.params.sourceTarget as SourceTarget | undefined : undefined;
    if (!target) continue;
    if (!(await deps.sourceBound(target))) {
      const name = row.params.sourceName ?? target.sourceId;
      gaps.push({ what: 'write_source', detail: `旧写入的来源「${name}（${target.sourceId}）」已变更、移除或换了身份` });
    }
  }
  if (!item.child_session_id) gaps.push({ what: 'run', detail: '缺原运行的会话记录' });
  if (item.skill && !(item.skill_definition && await deps.skillUsable(item))) {
    gaps.push({ what: 'skill', detail: `它所用的任务 Skill「${item.skill}」的定义或放行已不在` });
  }
  return gaps.length ? { complete: false, gaps } : { complete: true };
}
