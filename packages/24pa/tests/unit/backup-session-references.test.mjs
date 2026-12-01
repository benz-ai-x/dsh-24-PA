import { expect, it } from 'vitest';
import { sessionReferences } from '../../lib/backup-restore.js';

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
