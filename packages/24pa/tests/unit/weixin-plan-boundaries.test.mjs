import { expect, it, vi } from 'vitest';
import { PlanConversation, WeixinPlanRefusal } from '../../lib/plan-conversation.js';
import { routingFixture } from '../helpers/routing-runtime.mjs';
import { taskPlanFingerprint } from '../../lib/task-plan-access.js';
import { WorkControls } from '../../lib/work-controls.js';

function conversation() {
  const row = { id: 'legacy-plan', title: '原固定晨报', skill: 'digest-morning', kind: 'morning', status: 'paused', revision: 1,
    task_config: null, schedule_spec: { daily: { time: '09:00:00' } }, voice: true };
  let builtin = true, source = { kind: 'weixin', sourceId: 'input-a', authority: 'wx-authority', remoteIdentity: { sessionId: 'wx-session' }, messages: [{ id: 'a', text: '恢复原计划' }] };
  const item = { id: 'work', role: 'reminders', origin: 'weixin', parent_session_id: 'wx-session' };
  const plans = { preview: vi.fn(async () => ({ fingerprint: 'f', revision: 1 })), change: vi.fn(async () => ({ plan: row })) };
  const service = new PlanConversation({ context: () => ({ binding: 'workspace', authority: 'wx-authority', repos: { digests: { listPlans: async () => [row] }, taskPlans: { get: async () => row, blocks: async () => [] } } }),
    plans, ownerInput: async () => source, legacyBuiltin: async () => builtin, gate: (_key, work) => work(),
    customPreview: async () => null, customCreate: vi.fn(), legacyControl: vi.fn() });
  return { service, item, plans, setBuiltin: value => { builtin = value; }, confirm: (preview, text = preview.confirmationText) => {
    source = { ...source, sourceId: 'input-b', messages: [{ id: 'b', text }] };
    return { op: 'confirm', previewId: preview.previewId, instruction: text };
  } };
}
it('同名自定义旧计划不进入微信列表，也不能按已知编号恢复', async () => {
  const f = conversation(); f.setBuiltin(false);
  expect((await f.service.list({}, f.item)).plans).toEqual([]);
  await expect(f.service.control({ planId: 'legacy-plan', op: 'resume' }, f.item)).rejects.toBeInstanceOf(WeixinPlanRefusal);
  expect(f.plans.preview).not.toHaveBeenCalled(); expect(f.plans.change).not.toHaveBeenCalled();
});
it('预览后同名目录胜者改变，真实后续确认也不能启用旧计划', async () => {
  const f = conversation(), preview = await f.service.control({ planId: 'legacy-plan', op: 'resume' }, f.item);
  f.setBuiltin(false);
  await expect(f.service.control(f.confirm(preview), f.item)).rejects.toBeInstanceOf(WeixinPlanRefusal);
  expect(f.plans.change).not.toHaveBeenCalled();
});
it('实际内置旧计划仍可明确恢复，保留原对象和语音', async () => {
  const f = conversation(); expect((await f.service.list({}, f.item)).plans[0].planId).toBe('legacy-plan');
  const preview = await f.service.control({ planId: 'legacy-plan', op: 'resume' }, f.item);
  expect(await f.service.control(f.confirm(preview), f.item)).toMatchObject({ plan: { planId: 'legacy-plan', voice: true } });
  expect(f.plans.change).toHaveBeenCalledTimes(1);
});
it.each(['zh', 'en'])('WX-14 明确原交办编号与确认词可共存于同一条完整主人原文：%s', async language => {
  const f = conversation(), preview = await f.service.control({ planId: 'legacy-plan', op: 'resume' }, f.item);
  const text = language === 'zh' ? `继续交办 ${f.item.id}。${preview.confirmationText}` : `Continue work ${f.item.id}. ${preview.confirmationTextEn}`;
  expect(language === 'zh' ? preview.continuationConfirmationText : preview.continuationConfirmationTextEn).toBe(text);
  const input = f.confirm(preview, text);
  expect(await f.service.control(input, f.item)).toMatchObject({ plan: { planId: 'legacy-plan', voice: true } });
  expect(f.plans.change).toHaveBeenCalledTimes(1);
});
it('WX-14 编号确认拒绝其他交办、附加要求及模型截取的确认子串', async () => {
  const f = conversation(), preview = await f.service.control({ planId: 'legacy-plan', op: 'resume' }, f.item);
  for (const text of [`继续交办 other-work。${preview.confirmationText}`, `继续交办 ${f.item.id}。${preview.confirmationText}，但不要修改`,
    `不要${preview.confirmationText}`, `继续交办 ${f.item.id}。${preview.confirmationText}，改为另一个时间`]) {
    await expect(f.service.control(f.confirm(preview, text), f.item)).rejects.toBeInstanceOf(WeixinPlanRefusal);
  }
  const full = f.confirm(preview, `继续交办 ${f.item.id}。${preview.confirmationText}`);
  await expect(f.service.control({ ...full, instruction: preview.confirmationText }, f.item)).rejects.toThrow('完整消息');
  expect(f.plans.change).not.toHaveBeenCalled();
});
it('微信新目标返回刚创建的关联交办，保留旧交办编号供追溯', async () => {
  const old = { id: 'pa24-work-memo-old', role: 'memo', title: '旧交办', status: 'completed', result: '旧结果', revision: 1 };
  const created = { id: 'new', role: 'memo', title: '新目标', status: 'queued', result: null, parent_work_id: old.id };
  const repos = { workItems: { get: async id => id === 'new' ? created : old }, workControls: { get: async () => null } };
  const controls = new WorkControls({
    context: () => ({ repos, binding: 'active', sqlite: true, routerPilot: false }), lease: work => work(),
    assertCall: async () => {}, role: () => 'weixin-access', remoteWork: async () => true,
    capture: async () => ({ kind: 'weixin', messages: [{ text: '以交办 ' + old.id + ' 新建目标' }] }),
    projector: async () => async () => null,
    remoteView: item => ({ id: item.id, title: item.title, status: item.status, parent_work_id: item.parent_work_id }),
  });
  const change = vi.spyOn(controls, 'changeInContext').mockResolvedValue({ workId: 'new' });
  const caller = { id: 'wx-session' };
  await expect(controls.tool({ action: 'new-goal', workId: 'pa24-work-memo-other' }, caller)).rejects.toThrow('交办编号');
  expect(change).not.toHaveBeenCalled();
  expect(await controls.tool({ action: 'new-goal', workId: old.id }, caller)).toMatchObject({ work: { id: 'new', title: '新目标', status: 'queued', parent_work_id: old.id } });
  expect(change).toHaveBeenCalledTimes(1);
});

it.each([false, true])('微信提醒按受理时的权限办理，切换后当前试点=%s', async pilot => {
  const f = await routingFixture({ config: { enabledWorkers: ['reminders'] } });
  try {
    if (pilot) {
      f.options.env.PA24_ROUTER_WORKSPACES = (await f.catalog()).workspaceId;
      await f.restart();
    }
    const target = { accountId: 'bot', ownerId: 'owner', sessionId: 'wx-session', generation: 'original' };
    const issue = async (key, sourceId) => {
      const id = 'pa24-work-reminders-' + key;
      await f.repos.workItems.insert({ id, title: '原交办', role: 'reminders', instruction: '查询清单', status: 'running',
        parent_session_id: target.sessionId, child_session_id: id, origin: 'weixin', delivery: 'weixin', delivery_target: target,
        owner_input: { kind: 'weixin', sourceId, remoteIdentity: target, messages: [{ id: sourceId, text: '查询清单' }] } });
      return { id };
    };
    const old = await issue(crypto.randomUUID(), 'old');
    const plan = await issue(taskPlanFingerprint([target.sessionId, 'plan']), 'plan');
    const list = agent => f.rt.workerActions.run({ action: 'reminder_list' }, agent);
    expect(await list(old)).toMatchObject({ rules: [], occurrences: [] });
    expect(await list(plan)).toMatchObject({ status: 'rejected', businessExecuted: false, allowedActions: ['digest_list', 'digest_control', 'digest_enable'] });
    expect(await f.rows('select work_item_id, action, code from pa24.action_refusal')).toEqual([
      { work_item_id: plan.id, action: 'reminder_list', code: 'not_granted' },
    ]);
    const changed = await issue(taskPlanFingerprint([target.sessionId, 'original']), 'other');
    expect(await f.rt.workerActions.run({ action: 'digest_list' }, changed)).toMatchObject({ status: 'rejected', businessExecuted: false, allowedActions: [] });
  } finally { await f.cleanup(); }
});

it('微信远程会话不能通过偏好默认选择微信为新计划接收位置', async () => {
  const f = conversation();
  f.plans.draft = vi.fn(async () => ({ form: {}, configuration: { delivery: { channel: 'weixin' } } }));
  f.plans.creationPreview = vi.fn();
  await expect(f.service.enable({ kind: 'evening' }, f.item)).rejects.toBeInstanceOf(WeixinPlanRefusal);
  expect(f.plans.draft).toHaveBeenCalledOnce();
  expect(f.plans.creationPreview).not.toHaveBeenCalled();
  expect(f.plans.change).not.toHaveBeenCalled();
});
