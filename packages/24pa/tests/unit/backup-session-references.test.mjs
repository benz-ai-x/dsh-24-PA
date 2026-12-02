import { expect, it } from 'vitest';
import { sessionReferences, sessionsStep } from '../../lib/backup-restore.js';

// #314: a restore drill must say what a missing session costs. A finished run or a retired binding only refers to
// history; a running one, an active binding and the workspace sessions are still in use.
const historyOf = (records) => Object.fromEntries(sessionReferences(records, '/workspace').map(row => [row.id, row.history]));
it('已结束的运行与已退休的绑定只算历史；在途运行、在用绑定与工作区会话算在用', () => {
  expect(historyOf({
    workspace_state: [{ local_session_id: 'local', feishu_session_id: 'feishu' }],
    weixin_binding: [{ session_id: 'wx-active', state: 'active', session_ready: true }, { session_id: 'wx-retired', state: 'retired', session_ready: true }],
    work_item: [
      { id: 'done', parent_session_id: 'local', child_session_id: 'child-done', status: 'completed' },
      { id: 'waiting', parent_session_id: 'local', child_session_id: 'child-waiting', status: 'waiting_input' },
    ],
    worker_run: [
      { work_item_id: 'done', session_id: 'child-done', status: 'completed', snapshot: {} },
      { work_item_id: 'waiting', session_id: 'child-waiting', status: 'waiting', snapshot: {} },
    ],
    skill_run: [{ id: 'skill-done', source_session_id: 'local', session_id: 'skill-session', mode: 'local', status: 'completed' }],
    skill_run_call: [{ run_id: 'skill-done', call_id: 'c1' }],
    material_read_evidence: [{ session_id: 'evidence-session' }],
  })).toEqual({ local: false, feishu: false, 'wx-active': false, 'wx-retired': true, 'child-done': true, 'child-waiting': false, 'skill-session': true, 'evidence-session': true });
});
it('同一会话只要仍有一个在途引用就算在用；退休绑定的会话即使被交办当作父会话引用也只算历史', () => {
  expect(historyOf({
    weixin_binding: [{ session_id: 'wx-retired', state: 'retired' }],
    work_item: [{ id: 'old', parent_session_id: 'wx-retired', child_session_id: 'child', status: 'completed' }],
    worker_run: [{ work_item_id: 'old', session_id: 'child', status: 'completed', snapshot: {} }, { work_item_id: 'old', session_id: 'child', status: 'waiting', snapshot: {} }],
  })).toEqual({ 'wx-retired': true, child: false });
});
it('已退休的绑定仍被在途交办当作父会话时算在用；不属于任何绑定、只被已结束运行引用的会话算历史；待激活的绑定算在用', () => {
  expect(historyOf({
    weixin_binding: [{ session_id: 'wx-retired', state: 'retired' }, { session_id: 'wx-pending', state: 'pending', session_ready: true }],
    work_item: [
      { id: 'running', parent_session_id: 'wx-retired', child_session_id: 'child-running', status: 'running' },
      { id: 'done', parent_session_id: 'old-root', child_session_id: 'child-done', status: 'completed' },
    ],
    worker_run: [{ work_item_id: 'running', session_id: 'child-running', status: 'running', snapshot: {} }],
    skill_run: [{ id: 'skill-done', source_session_id: 'old-root', session_id: 'skill-session', mode: 'local', status: 'stopped' }],
    skill_run_call: [{ run_id: 'skill-done', call_id: 'c1' }],
  })).toEqual({ 'wx-retired': false, 'wx-pending': false, 'child-running': false, 'old-root': true, 'child-done': true, 'skill-session': true });
});

// #336 (the owner's ruling of 2026-12-02): only a session still in use that is gone fails the step; one only history refers to passes with a warning.
const found = overrides => ({ checked: 3, required: 4, formats: [4], attachments: 0, failures: [], warnings: [], missing: { inFlight: 0, history: 0 }, consumersStarted: 0, ...overrides });
it('只有历史引用的会话缺失时会话步骤通过并带警告，数量写进信息与证据', () => {
  const step = sessionsStep(found({ warnings: ['历史会话 old 缺失：无法找回，只影响回看'], missing: { inFlight: 0, history: 1 } }));
  expect(step).toMatchObject({ id: 'sessions', status: 'passed', warning: true });
  expect(step.message).toBe('原生 Session 冷读、父子归属及必要附件检查通过；必要会话缺失 1 个：在用 0、历史 1：历史会话无法找回，不影响恢复，只影响回看。');
  expect(step.evidence).toMatchObject({ failures: [], warnings: ['历史会话 old 缺失：无法找回，只影响回看'], missing: { inFlight: 0, history: 1 } });
});
it('在用会话缺失时仍不通过，历史缺失的数量一并写明；没有缺失的其它失败只写原因', () => {
  const step = sessionsStep(found({ failures: ['会话 local：必要会话缺失'], warnings: ['历史会话 old 缺失：无法找回，只影响回看'], missing: { inFlight: 1, history: 2 } }));
  expect(step).toMatchObject({ id: 'sessions', status: 'failed' }); expect(step.warning).toBeUndefined();
  expect(step.message).toBe('必要会话缺失 3 个：在用 1、历史 2；会话 local：必要会话缺失');
  expect(sessionsStep(found({ failures: ['会话 x：会话身份或原工作区路径不符'] })).message).toBe('会话 x：会话身份或原工作区路径不符');
});
it('没有缺失时与原来一样通过，不带警告', () => {
  expect(sessionsStep(found({}))).toEqual({ id: 'sessions', status: 'passed', message: '原生 Session 冷读、父子归属及必要附件检查通过。', evidence: found({}) });
});
