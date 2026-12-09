import { describe, expect, it } from 'vitest';
import { legacyContinuationEvidence } from '../../lib/legacy-work-evidence.js';

// #352: the rule an old piece of work is continued by, apart from any run — what has to still hold, read from the
// work's own record. Complete, or not complete with everything that is missing; nothing is filled in.

/** An item as a delegation from a conversation keeps it: the owner's words as that conversation received them. */
const ITEM = { id: 'pa24-work-tasks-old', origin: 'feishu', parent_session_id: 'session-lead', child_session_id: 'session-worker', skill: null, skill_definition: null,
  owner_input: { kind: 'session', sourceId: 'session-lead', turn: 1, messages: [{ id: 'm1', text: '列出今天到期的待办' }] }, delivery: 'feishu:owner' };
const nothingWrong = { writes: [], sourceBound: async () => true, deliveryBound: async () => true, skillUsable: async () => true };
/** What is missing, in the order the rule reads the record; nothing for a record that holds. */
async function gapsOf(item, deps = {}) {
  const evidence = await legacyContinuationEvidence({ ...ITEM, ...item }, { ...nothingWrong, ...deps });
  return evidence.complete ? [] : evidence.gaps.map(gap => gap.what);
}
const TARGET = { sourceId: 'cal-old', domain: 'calendar', platform: 'feishu', identityKey: 'as-it-was', resource: { id: 'cal_old', kind: 'calendar' }, registrationRevision: 1, scopeHash: 'as-it-was' };

describe('旧交办的证据：逐项判定', () => {
  it('记录齐全：没有缺口', async () => { expect(await gapsOf({})).toEqual([]); });

  it('主人原话：没有记下它依据的本人消息', async () => {
    expect(await gapsOf({ owner_input: null })).toEqual(['owner_words']);
    expect(await gapsOf({ owner_input: { ...ITEM.owner_input, messages: [] } })).toEqual(['owner_words']);
  });

  it('原话与来源：来源不明，或原话记在别的会话里', async () => {
    expect(await gapsOf({ origin: 'carrier-pigeon' })).toEqual(['origin']);
    expect(await gapsOf({ parent_session_id: 'session-another' })).toEqual(['origin']);
  });

  it('结果投递：没有记投到哪里；微信投递缺原投递身份', async () => {
    expect(await gapsOf({ delivery: null })).toEqual(['delivery']);
    expect(await gapsOf({ origin: 'weixin', delivery: 'weixin' })).toEqual(['delivery']);
    expect(await gapsOf({ origin: 'weixin', delivery: 'weixin', delivery_target: { accountId: 'a', generation: 'g1' } })).toEqual([]);
  });

  it('原投递身份：结果已回不到当初投给的那个身份', async () => {
    expect(await gapsOf({}, { deliveryBound: async () => false })).toEqual(['binding']);
  });

  it('旧写入的来源：已变更、移除或换了身份', async () => {
    const write = extra => [{ id: 'op-1', action: 'calendar.create', params: { sourceContract: 1, sourceTarget: TARGET, sourceName: '旧日历', ...extra } }];
    expect(await gapsOf({}, { writes: write({}) })).toEqual([]);
    expect(await gapsOf({}, { writes: write({}), sourceBound: async () => false })).toEqual(['write_source']);
    // A write the source contract does not describe has no source to check.
    expect(await gapsOf({}, { writes: [{ id: 'op-2', action: 'task.create', params: {} }], sourceBound: async () => false })).toEqual([]);
  });

  it('运行：没有原运行的会话记录', async () => {
    expect(await gapsOf({ child_session_id: null })).toEqual(['run']);
  });

  it('任务 Skill：它的定义或放行已不在', async () => {
    expect(await gapsOf({ skill: 'weekly-report', skill_definition: null })).toEqual(['skill']);
    expect(await gapsOf({ skill: 'weekly-report', skill_definition: { name: 'weekly-report' } }, { skillUsable: async () => false })).toEqual(['skill']);
    expect(await gapsOf({ skill: 'weekly-report', skill_definition: { name: 'weekly-report' } })).toEqual([]);
  });

  it('缺口有几项列几项，一项也不补', async () => {
    const evidence = await legacyContinuationEvidence({ ...ITEM, owner_input: null, delivery: null, child_session_id: null }, nothingWrong);
    expect(evidence.complete).toBe(false);
    expect(evidence.gaps.map(gap => gap.what)).toEqual(['owner_words', 'delivery', 'run']);
    expect(evidence.gaps.every(gap => gap.detail.length > 0)).toBe(true);
  });
});
