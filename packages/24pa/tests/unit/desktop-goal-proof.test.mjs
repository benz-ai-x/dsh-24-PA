import { expect, it, vi } from 'vitest';
import { fixture } from '../helpers/runtime.mjs';
import * as tts from '../../lib/tts.js';
import { workspaceLedgerIdentity } from '../../lib/ledger-identity.js';
import { goalProofs, saveGoalProof } from '../../lib/desktop-goal-proof.js';

it.each([['单独试听语音。',false],['单独试听一段语音。',false],['现在改成语音晨报。',true],
  ['单独试听语音晨报的发音。',false],['试听语音晨报后只发文字。',false]])('保存后按最后指定的形式建议投递 · %s', async (tail,voice) => {
  const f = await fixture();
  try {
    const { rt } = f;
    await rt.bind(await f.workspace('voice-choice',{ storage:'sqlite' }));
    const { workspaceBinding } = rt.snapshot();
    const call = (op, args={}) => rt.ownerWorkspace.desktop({ workspaceBinding,op,...args });
    const text = '用飞书查日程和待办，每天早上八点把晨报发到飞书，只发文字。' + tail;
    const preview = await call('goal_preview',{text,requestId:'voice-choice',expectedRevision:0});
    await call('goal_save',{...preview,expectedRevision:0,confirm:true});
    const {items} = await call('read');
    expect(items.some(item => item.title === 'voice')).toBe(true);
    const itemId = items.find(item => item.kind === 'brief').id;
    expect((await call('morning_read',{itemId})).schedule).toMatchObject({voice,channel:'feishu'});
    expect(await rt.repos.outbox.recent()).toEqual([]);
    expect(await rt.repos.digests.listPlans()).toEqual([]);
  } finally { await f.cleanup(); }
});

it('语音晨报试听只能记在本人确认的原交办。生成才计入结果，不关联投递', async () => {
  const f = await fixture();
  try {
    const { rt } = f;
    await rt.bind(await f.workspace('voice-proof',{ storage:'sqlite', tts:{engine:'melo',voice:'',speed:1,meloDir:f.root} }));
    const { workspaceBinding, workspace } = rt.snapshot();
    const call = (op, args={}) => rt.ownerWorkspace.desktop({ workspaceBinding,op,...args });
    const text = '帮我接入飞书和听记，每天早上八点把语音晨报发到飞书。';
    const proposal = await call('goal_preview',{text,requestId:'voice',expectedRevision:0});
    const { state } = await call('goal_save',{...proposal,expectedRevision:0,confirm:true});
    const brief = state.items.find(row=>row.kind==='brief'), goalId = brief.sourceId;
    const { workspaceId } = await workspaceLedgerIdentity(workspace.path, workspace.config.ownerOpenId);
    const scope = { workspaceId, sessionId:workspace.localSessionId, owner:workspace.config.ownerOpenId };
    const inspect = await call('morning_read',{ itemId:brief.id });
    expect(inspect.schedule).toMatchObject({voice:true,channel:'feishu'});
    const synth = vi.fn(async () => Buffer.from('OggS'));
    vi.spyOn(tts, 'resolveTtsEngine').mockReturnValue(synth);
    const play = (args={}) => call('morning_listen',{ fingerprint:inspect.voice.fingerprint,
      itemId:brief.id,goalId,confirm:true,...args });
    await expect(play({goalId:'another-goal'})).rejects.toThrow();
    await expect(play({confirm:false})).rejects.toThrow();
    expect(synth).not.toHaveBeenCalled();
    expect((await call('read')).goalProofs).toEqual({});
    await play();
    expect(synth).toHaveBeenCalledOnce();
    const proofs = (await call('read')).goalProofs;
    expect(proofs[goalId]).toEqual({voice:{state:'generated',checkedAt:expect.any(String)}});
    expect(await rt.repos.outbox.recent()).toEqual([]);
    expect(await rt.repos.digests.listPlans()).toEqual([]);
    const evidence = { state:'read', checkedAt:new Date().toISOString() };
    await saveGoalProof(rt.repos.health,scope,goalId,'minutes','version',evidence);
    const versions = {sample:'version',voice:inspect.voice.fingerprint};
    const read = (other={},v=versions) => goalProofs(rt.repos.health,{ ...scope,...other },state.items,v);
    expect((await read())[goalId].minutes).toEqual(evidence);
    for (const change of [{owner:'other'}, {sessionId:'other'}, {workspaceId:'other'}]) expect(await read(change)).toEqual({});
    expect(await read({}, {sample:'new',voice:'changed'})).toEqual({});
    const voice = state.items.find(row=>row.title==='voice');
    await call('edit',{ id:voice.id,expectedRevision:1,requestId:'pause',patch:{paused:true} });
    await expect(play()).rejects.toThrow();
    expect(synth).toHaveBeenCalledOnce();
  } finally { vi.restoreAllMocks(); await f.cleanup(); }
});

it('明示不发到飞书的交办保存后默认只留工作区，未限制的草稿仍用偏好', async () => {
  const f = await fixture();
  try {
    const { rt } = f;
    await rt.bind(await f.workspace('excluded', { storage: 'sqlite', preferences: { notify: 'feishu' } }));
    const { workspaceBinding } = rt.snapshot();
    const call = (op, data = {}) => rt.ownerWorkspace.desktop({ workspaceBinding, op, ...data });
    for (const [text, channel] of [
      ['每天早上八点发晨报，不要发到飞书', 'none'],
      ['Send my morning brief at 8 am daily, but not to Feishu.', 'none'],
      ['每天早上八点发晨报，不要发到企微', 'none'],
      ['每天早上八点把晨报发到企微，不要发到飞书', 'wecom'],
      ['每天早上八点发晨报', 'feishu'],
    ]) {
      const expectedRevision = (await call('read')).revision;
      const preview = await call('goal_preview', { text, requestId: 'proposal-' + expectedRevision, expectedRevision });
      const itemId = preview.steps[0].id;
      await call('goal_save', { ...preview, confirm: true, expectedRevision });
      const { items, gaps } = await call('read');
      const stored = items.find(item => item.id === itemId);
      expect(stored).toEqual(preview.steps[0]);
      expect(gaps.some(gap => gap.id === itemId)).toBe(!stored.target && !stored.excludedChannels);
      expect((await call('morning_read', { itemId })).schedule).toMatchObject({ channel, voice: false, time: '08:00', repeat: 'daily' });
    }
    expect(await rt.repos.outbox.recent()).toEqual([]);
    expect(await rt.repos.digests.listPlans()).toEqual([]);
  } finally { await f.cleanup(); }
});
