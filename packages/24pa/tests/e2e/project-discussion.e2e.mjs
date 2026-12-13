import { expect, it } from 'vitest';
import { withDiscussion } from '../helpers/project-discussion.mjs';

it('本人按项目核对已审核讨论、纠正同名人，跨重启保留修订，撤权后不再显示原文', async () => {
  await withDiscussion(async fixture => {
    const { ask, calls, rows, field, noteId, versionId, start, transcript, rpc } = fixture;
    const before = await calls();
    const matches = await ask('星桥上次和谁讨论过？', { action: 'project_find', name: '星桥' });
    expect(matches).toContain('展陈'); expect(matches).toContain('培训');
    const selected = { projectId: 'p-one', noteId };
    const read = () => ask('看展陈的讨论和待跟进约定', { action: 'project_read', projectId: selected.projectId });
    const revisions = () => ask('查这次讨论的更正记录', { action: 'project_history', ...selected });
    expect(await read()).not.toContain('阿禾');
    const document = await ask('核对这份已审核会议原文', { action: 'project_material', noteId });
    expect(document).toContain(transcript);
    const original = { action: 'project_preview', operation: 'link', ...selected, versionId, expectedRevision: 0,
      discussedAt: start.toISOString(), commitments: [{ text: '我来交样稿' }] };
    const ambiguous = await ask('参与者是阿禾', { ...original, participants: [{ text: '阿禾' }] });
    expect(ambiguous).not.toContain('projectIntentId');
    const preview = await ask('实际讨论时间是' + start.toISOString() + '，展陈的阿禾，交样稿仍需跟进。',
      { ...original, participants: [{ text: '阿禾', start: transcript.indexOf('阿禾') }] });
    const approve = (value, words) => ask(words || field(value, 'confirmationText'),
      { action: 'project_confirm', projectIntentId: field(value, 'projectIntentId') });
    await approve(preview, '好');
    expect(await rows('select * from pa24.project_discussion')).toHaveLength(0);
    expect(await approve(preview)).toContain('recorded');
    const latest = await read();
    expect(latest).toContain('交样稿'); expect(latest).toContain('brief_0');
    expect(latest).not.toContain('核预算');
    expect(latest).toContain('"discussionsIncomplete":false');
    expect(latest).toContain('"confirmedAt":');
    expect(await ask('培训的呢？', { action: 'project_read', projectId: 'p-two' })).not.toContain('阿禾');
    const correction = await ask('更正成培训的阿禾，其他不变', { ...original, expectedRevision: 1,
      participants: [{ text: '阿禾', start: transcript.lastIndexOf('阿禾') }] });
    expect(await approve(correction)).toContain('recorded');
    expect(await calls()).toEqual(before);
    await fixture.reboot();
    const after = await read();
    expect(after).toContain('"start":' + transcript.lastIndexOf('阿禾'));
    expect(after).not.toContain('"start":' + transcript.indexOf('阿禾') + '}');
    const history = await revisions();
    expect(history).toContain('"revision":1'); expect(history).toContain('"revision":2');
    const decisions = await rows('select * from pa24.project_discussion');
    expect(decisions).toHaveLength(2); expect(JSON.stringify(decisions)).not.toContain('阿禾');
    const revoke = await ask('撤销这一次讨论关联', { action: 'project_preview', operation: 'revoke', ...selected, versionId, expectedRevision: 2 });
    expect(await approve(revoke)).toContain('recorded');
    expect(await read()).not.toContain('交样稿');
    const again = await ask('重新关联展陈会议与待跟进约定', { ...original, expectedRevision: 3,
      participants: [{ text: '阿禾', start: transcript.lastIndexOf('阿禾') }] });
    expect(await approve(again)).toContain('recorded');
    expect(await read()).toContain('交样稿');
    const stale = await ask('撤销之前先预览', { action: 'project_preview', operation: 'revoke', ...selected, versionId, expectedRevision: 4 });
    const registered = await fixture.host.api('sources');
    const sources = registered.config;
    sources.entries = sources.entries.filter(row => row.domain !== 'calendar');
    sources.defaults.calendar = null;
    await rpc('workspace.config-update', { expectedSourcesHash: registered.configHash, config: { sources } });
    const limited = await read();
    expect(limited).toContain('"discussionsIncomplete":true');
    expect(limited).toContain('部分讨论暂时无法核实');
    expect(limited).not.toContain('阿禾');
    expect(limited).not.toContain('brief_0');
    expect(await revisions()).not.toContain('交样稿');
    expect(await approve(stale)).not.toContain('recorded');
    expect(await ask('再看原文', { action: 'project_material', noteId })).not.toContain('阿禾');
    expect(await rows('select * from pa24.project_discussion')).toHaveLength(4);
  });
}, 150000);
