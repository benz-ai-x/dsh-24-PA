import { expect, it, vi } from 'vitest';
import { fixture } from '../helpers/runtime.mjs';
import { morningPreview } from '../../lib/morning-preview.js';
import { goalProofs, saveGoalProof } from '../../lib/desktop-goal-proof.js';

it('语音晨报试听只能记在本人确认的原交办。生成才计入结果，不关联投递', async () => {
  const f = await fixture();
  try {
    const { rt } = f;
    await rt.bind(await f.workspace('voice-proof',{ storage:'sqlite', tts:{engine:'melo',voice:'',speed:1,meloDir:f.root} }));
    const workspaceBinding = rt.workspaceBinding;
    const call = (op, args={}) => rt.desktopWorkspace({ workspaceBinding,op,...args });
    const text = '帮我接入飞书和听记，每天早上八点把语音晨报发到飞书。';
    const proposal = await call('goal_preview',{text,requestId:'voice',expectedRevision:0});
    const { state } = await call('goal_save',{...proposal,expectedRevision:0,confirm:true});
    const brief = state.items.find(row=>row.kind==='brief'), goalId = brief.sourceId;
    const scope = { workspaceId:rt.backupWorkspaceId,db:rt.dbRef,sessionId:rt.localSessionId,owner:rt.config.ownerOpenId, active(){} };
    const inspect = await call('morning_read',{ itemId:brief.id });
    expect(inspect.schedule).toMatchObject({voice:true,channel:'feishu'});
    const synth = vi.fn(async () => Buffer.from('OggS'));
    const play = (args={}) => morningPreview(rt,scope,{workspaceBinding,op:'morning_listen',fingerprint:inspect.voice.fingerprint,
      itemId:brief.id,goalId,confirm:true,...args},{synth:()=>synth});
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
  } finally { await f.cleanup(); }
});
