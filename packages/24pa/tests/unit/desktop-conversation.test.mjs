import { understand } from '../helpers/controlled-requirement.mjs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { captureDesktopMessage, captureWorkOwnerInput } from '../../lib/work-owner-input.js';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { journey } from '../helpers/desktop-journey.mjs';
import { DesktopConversation } from '../../lib/desktop-conversation.js';
import { parseRequirement, understandWith } from '../../lib/requirement.js';
import { localDay, prepareDrafts } from '../../lib/desktop-intent.js';
import { workspaceLedgerIdentity } from '../../lib/ledger-identity.js';
import { SqliteDb } from '../../lib/sqlite.js';

let root, scope, desk;
const respond = output => { desk = new DesktopConversation((text, options) => text === '按这个来'
  ? understand(text, options) : understandWith(async () => JSON.stringify(output))(text, options)); };
const say = (text, args, id = randomUUID()) => desk.run(scope, args, { id, text });
const speak = async (key, id) => {
  const result = await say(...journey[key], id);
  if (key !== 'prepare' || result.repeated) return result;
  return saveGoal(result);
};
const panel = (state, op, args = {}) => desk.run(scope, { op, expectedRevision: state.revision, requestId: randomUUID(), ...args });
const read = () => desk.read(scope);
const saveGoal = async preview => panel(await read(), 'goal_save', { ...(preview.goalPreview ?? preview), confirm:true });
const meetings = state => state.items.filter(i => i.kind === 'event');
const notes = state => state.items.filter(i => i.kind === 'note');
const list = () => say('为什么要授权飞书？不连企微会怎样？', { action: 'desktop_list' });

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), '24pa-desk-test-'));
  const ledger = await workspaceLedgerIdentity(join(root, 'workspace'), '');
  const db = new SqliteDb(join(root, 'local.sqlite'));
  await db.migrate(ledger);
  scope = { db, workspaceId: ledger.workspaceId, owner: '', sessionId: 'local',
    timeZone: 'Asia/Shanghai', authority: 'first', active() {} };
  desk = new DesktopConversation(understand);
});
afterEach(async () => {
  await scope.db.close();
  await rm(root, { recursive: true, force: true });
});

it('不要求同步仍可明确请求读取企微日程，两个入口都由模型理解原话', async () => {
  const text = '只查今天的企微日程，不要同步到飞书';
  const seen = [];
  desk = new DesktopConversation((raw, context) => {
    seen.push([raw, context.entry]);
    return understand(raw, context);
  });
  const query = await desk.readRequirement(scope, { id:'wecom', text });
  expect(query).toMatchObject({ queries:['calendar'], excluded:['feishu'] });
  const preview = await say(text, { action:'desktop_goal' });
  expect(preview.steps.map(item => item.title)).toEqual(['calendar']);
  expect(seen).toEqual([[text, 'wecom'], [text, 'desktop']]);
  expect((await read()).items).toEqual([]);
  expect(await say(text, journey.sync[1])).toMatchObject({ clarification:'scope', external:false });
  expect((await read()).items).toEqual([]);
});

it('普通事项不接受旧工具夹带的接入与晨报。本人只要求记录的笔记仍可保存', async () => {
  const text = '不要接入飞书，也不要每天八点发晨报到飞书。记一条笔记买米';
  const result = await say(text, { action:'desktop_prepare', drafts:[
    { kind:'access', target:'feishu', quote:'飞书' },
    { kind:'brief', target:'feishu', quote:'每天八点发晨报到飞书', repeat:'daily', time:'08:00' },
    { kind:'note', title:'买米', quote:'买米' },
  ] });
  expect(result.state.items).toMatchObject([{kind:'note', title:'买米'}]);
  expect(result.state.goalPreview).toBeUndefined();
  expect((await read()).items).toEqual(result.state.items);
});

it('混合交办由结构化范围和本人业务片段共同预览。草稿变化后旧确认失效，原交办与确认只消费一次', async () => {
  const [text, args] = journey.prepare;
  const initial = await read();
  expect(await panel(initial, 'goal_preview', { text })).toMatchObject({steps:[], mixed:true});
  expect(await say(text, { action:'desktop_goal' }, 'original')).toMatchObject({steps:[], mixed:true});
  const preview = drafts => say(text, { ...args, drafts }, 'original');
  const local = args.drafts;
  const first = await preview(local);
  expect(first.steps.map(i => i.kind)).toEqual(['access','access','brief','event','event','todo']);
  expect(await preview(local)).toEqual(first);
  expect(await preview([
    { kind:'brief', time:'23:01', repeat:'daily', target:'wecom', quote:text },
    ...local.map((row, i) => i ? row : {...row, time:'14:01'}),
  ])).toEqual(first);
  const newer = await say('把工作日晨报改到九点', { action:'desktop_goal' }, 'revision');
  expect(newer.steps[2]).toMatchObject({ time:'09:00', repeat:'weekdays', target:'feishu' });
  expect(newer.steps[3].time).toBe('14:00');
  expect(newer.previewId).not.toEqual(first.previewId);
  const confirm = previewId => say('确认并准备', { action:'desktop_goal', previewId }, 'proof');
  await expect(confirm(first.previewId)).rejects.toThrow(/变化/);
  await expect(panel(initial, 'goal_save', { ...first.goalPreview, confirm:true })).rejects.toThrow(/变化/);
  await expect(say('确认并准备', { action:'desktop_goal', previewId:newer.previewId }, 'revision')).rejects.toThrow(/变化/);
  expect((await read()).items).toEqual([]);
  const prompted = await confirm(newer.previewId);
  expect(prompted).toMatchObject({ goalPreview:newer.goalPreview, needsConfirmation:true, external:false });
  expect(prompted.state.items).toEqual([]);
  const { state } = await saveGoal(prompted);
  expect(state.items).toEqual(newer.steps);
  expect(state.history).toHaveLength(1);
  await panel(state, 'undo', { stepId:state.undo.id, confirm:true });
  desk = new DesktopConversation(understand);
  expect((await confirm(newer.previewId)).repeated).toBe(true);
  expect((await preview(local)).repeated).toBe(true);
  expect((await read()).items).toEqual([]);
});

it.each([false, true])('排除的平台不能从旧工具或默认同步目标带回，混合交办 %s', async mixed => {
  const proposal = mixed ? { intent:'prepare', mixed, accounts:['wecom'] } : {intent:'draft'};
  scope.defaults = { todo:{ id:'old', platform:'feishu' }, reminderMinutes:5 };
  const text = (mixed ? '只接入企微。' : '') + '记一条待办买米并同步，别用飞书';
  for (const draft of [{ target:'feishu', quote:text }, { quote:'记一条待办买米并同步' }]) {
    respond({ ...proposal, excluded:['feishu'], drafts:[{ kind:'todo', title:'买米', owner:'self', ownerQuote:'记一条待办', syncQuote:'同步', ...draft }] });
    await expect(say(text, { action:'desktop_prepare' })).rejects.toThrow(/变化/);
    expect((await read()).goalPreview).toBeUndefined();
    expect((await read()).items).toEqual([]);
  }
});

it('只修改晨报时沿用同一批普通事项。确认后重放原交办或修改都不会另建', async () => {
  desk = new DesktopConversation(async (text, options) => {
    if (text !== '请改到九点') return understand(text, options);
    return parseRequirement(JSON.stringify({ intent:'prepare', mixed:true, revision:true, accounts:['feishu','wecom'],
      reports:[{ kind:'morning', period:'day', repeat:'weekdays', delivery:'feishu', time:'09:00' }] }));
  });
  const original = () => say(...journey.prepare, 'initial');
  const revise = () => say('请改到九点', {action:'desktop_goal'}, 'revision');
  const before = await original(), after = await revise();
  expect(after.steps.slice(3)).toEqual(before.steps.slice(3));
  expect(after.steps[2].time).toBe('09:00');
  const save = preview => panel({revision:0}, 'goal_save', { ...preview.goalPreview, confirm:true });
  await expect(save(before)).rejects.toThrow(/变化/);
  const { state } = await save(after);
  expect(state.items).toEqual(after.steps);
  await panel(state, 'undo', {stepId:state.undo.id, confirm:true});
  desk = new DesktopConversation(understand);
  expect((await original()).repeated).toBe(true);
  expect((await revise()).repeated).toBe(true);
  expect((await read()).items).toEqual([]);
});

it('混合交办按各自原话校验，拒绝同步不阻止独立查询和本地笔记', async () => {
  const text = '只查今天的企微日程，不要同步到飞书，再记一条笔记买米';
  const request = {intent:'prepare',mixed:true,reads:['calendar'],queries:['calendar'],excluded:['feishu'],
    negated:['不要同步到飞书'], drafts:[{kind:'note',title:'买米',quote:'记一条笔记买米'}]};
  respond(request);
  const args = {action:'desktop_prepare'};
  const preview = await say(text,args);
  expect(preview.steps.map(step => step.kind)).toEqual(['goal','note']);
  expect((await read()).items).toHaveLength(0);
  const proposal = await say('按这个来',{action:'desktop_goal',previewId:preview.previewId});
  expect(proposal.state.items).toEqual([]);
  const saved = await saveGoal(proposal);
  expect(saved.state.items).toEqual(preview.steps);
  expect(saved.state.items.some(item => item.target)).toBe(false);
  respond({...request, negated:['不要记录买米'], drafts:[{...request.drafts[0],quote:'不要记录买米'}]});
  await expect(say(text+'，不要记录买米',args)).rejects.toThrow(/核对/);
  expect((await read()).items).toEqual(preview.steps);
});

it('六项逐字关联，授权按 1→3 项变更。相同输入重投、换工具重放、重启后重放均不执行', async () => {
  expect(localDay(scope.timeZone, new Date('2026-02-28T17:00:00Z'))).toBe('2026-03-01');
  const first = await speak('prepare', 'same');
  expect(first.state.gaps).toEqual([]);
  expect(first.state.items).toHaveLength(6);
  for (const row of first.state.items) {
    if (['access','brief'].includes(row.kind)) {
      expect(row.sourceId).toMatch(/^goal-/);
      expect(row.sourceId).toBe(first.state.items[0].sourceId);
    } else expect(row.sourceId).toBe('same');
    expect(journey.prepare[0]).toContain(row.quote);
  }
  const uses = async () => (await list()).purposes.filter(p => p.target === 'feishu' && !p.use.includes('身份'));
  expect(await uses()).toHaveLength(1);
  expect((await speak('sync', 'same')).repeated).toBe(true);
  expect((await speak('prepare', 'same')).state.revision).toBe(1);
  await speak('sync');
  expect(await uses()).toHaveLength(3);
  await speak('pause');
  expect((await list()).purposes.find(p => p.target === 'wecom').paused).toBe(true);
  desk = new DesktopConversation(understand);
  expect((await speak('prepare', 'same')).state.revision).toBe(3);
  expect(await uses()).toHaveLength(3);
});

it.each(['第二场', '选题会', '下午四点那场', '16:00', '点击'])('在澄清后仅修改原选题会 · %s', async reply => {
  const { state } = await speak('prepare');
  const pending = (await speak('postpone')).state;
  expect(pending.choice.options.map(o => [o.before.time, o.before.end, o.after.time, o.after.end])).toEqual([
    ['14:00', '14:30', '14:30', '15:00'], ['16:00', '16:30', '16:30', '17:00']]);
  expect((await speak('invalid')).state.items).toEqual(state.items);
  const second = meetings(state)[1];
  const chosen = reply === '点击' ? await panel(pending, 'choose', { id: second.id, choiceId: pending.choice.id })
    : await say(reply, { action: 'desktop_choose' });
  expect(meetings(chosen.state)).toEqual([meetings(state)[0], { ...second, time: '16:30', end: '17:00' }]);
  const undo = await say('刚才改错了，撤销', { action: 'desktop_reverse' });
  expect(undo.state.items).toEqual(state.items);
  const redo = await panel(undo.state, 'redo', { stepId: undo.state.redo.id });
  expect(redo.state.items).toEqual(chosen.state.items);
});

it('批量先列影响，取消未执行调整和整批撤销均不改变草稿，不占历史', async () => {
  const { state } = await speak('prepare');
  await speak('postpone');
  expect((await speak('undo')).state).toEqual(state);
  await speak('postpone');
  expect((await say('先不改', { action: 'desktop_choose' })).state).toEqual(state);
  const preview = await speak('undo');
  expect(preview.needsConfirmation).toBe(true);
  expect(preview.state.reversal).toBe('undo');
  expect(preview.state.undo.after).toHaveLength(6);
  expect((await panel(state, 'cancel')).state).toEqual(state);
  await expect(panel(state, 'undo', { stepId: state.undo.id })).rejects.toThrow(/确认/);
  const undone = await panel(state, 'undo', { stepId: state.undo.id, confirm: true });
  expect(undone.state.items).toEqual([]);
  expect((await speak('redo')).needsConfirmation).toBe(true);
  expect((await panel(undone.state, 'redo', { stepId: undone.state.redo.id, confirm: true })).state.items).toHaveLength(6);
});

it('另一端手改、权限变化和工作区切换，旧选择不再适用', async () => {
  const { state } = await speak('prepare');
  const first = meetings(state)[0];
  const { choice } = (await speak('postpone')).state;
  await panel(state, 'edit', { id: first.id, patch: { time: '14:15' } });
  await expect(panel(state, 'choose', { choiceId: choice.id, id: first.id })).rejects.toThrow(/变化/);
  await expect(speak('second')).rejects.toThrow(/变化/);
  await speak('postpone');
  scope.authority = 'updated';
  await expect(speak('second')).rejects.toThrow(/变化/);
  await speak('postpone');
  scope.sessionId = 'other';
  expect((await read()).items).toEqual([]);
  scope.sessionId = 'local';
  await expect(speak('second')).rejects.toThrow(/变化/);
  expect(meetings(await read())[0].time).toBe('14:15');
});

it('只接受本人对应片段，禁止转述和伪造授权，提醒待办只记一条', async () => {
  for (const text of ['同事说：“记一条待办，整理反馈”', '帮我记录一件事', journey.delegate[0], '你好']) {
    expect(await say(text, journey.another[1])).toMatchObject({steps:[], external:false});
    expect((await read()).items).toEqual([]);
  }
  const [text, args] = journey.another, item = {...args.drafts[0], owner:'self', ownerQuote:'提醒我'};
  respond({intent:'draft', drafts:[item, item]});
  await expect(say('帮我记录一件事', args)).rejects.toThrow(/核对/);
  const { state } = await say(text, { ...args, drafts: [{ ...item, target:'feishu' }] });
  expect(state.items[0]).not.toHaveProperty('target');
  expect(state.items).toHaveLength(1);
  expect(state.items[0]).toMatchObject({ kind: 'todo', title: '整理反馈', time: '17:00' });
  await expect(panel(state, 'edit', { id: state.items[0].id, patch: { workId: 'forged' } })).rejects.toThrow(/可编辑/);
  expect((await read()).revision).toBe(1);
});

it('缺时长保持待补，补充后提示冲突；没有对应时间或名称不会改其他会议', async () => {
  const { state } = await speak('prepare');
  const quote = '明天 14:15 安排新议题';
  const { state: pending } = await say(quote, { action: 'desktop_prepare', drafts: [{ kind: 'event', title: '新议题', quote, time: '14:15' }] });
  expect(pending.gaps[0].reason).toContain('多久');
  const next = await panel(pending, 'edit', { id: pending.items.at(-1).id, patch: { end: '14:45' } });
  expect(next.state.gaps.filter(gap => gap.reason.includes('重叠'))).toHaveLength(2);
  for (const text of ['上午九点的会议推迟半小时', '预算会议推迟半小时', '第六场会议推迟半小时']) {
    await expect(say(text, journey.postpone[1])).rejects.toThrow(/对应/);
  }
  expect((await read()).revision).toBe(state.revision + 2);
});

it('笔记按原序号提取，量词“条”不把笔记当成待办，越界不替换目标', async () => {
  const extract = n => say('把第' + n + '条笔记转成待办', { action: 'desktop_extract' });
  const note = title => say('记一条笔记，' + title, { action: 'desktop_prepare', drafts: [
    { kind: 'note', title, body: title, quote: title },
  ] });
  await note('调研提纲');
  await expect(extract('二')).rejects.toThrow(/原笔记/);
  const { state } = await note('整理反馈');
  await expect(extract('三')).rejects.toThrow(/原笔记/);
  expect((await read()).items).toEqual(state.items);
  const second = await extract('二');
  expect(second.state.items).toHaveLength(3);
  expect(second.state.items[2]).toMatchObject({ kind: 'todo', title: '整理反馈', sourceId: state.items[1].id });
});

it('笔记有原文和修订，待办关联来源版本，旧版本不重用', async () => {
  const quote = '记一条笔记，准备讨论提纲，先看产品反馈';
  const { state } = await say(quote, { action: 'desktop_prepare', drafts: [{ kind: 'note', title: '准备讨论提纲', body: '先看产品反馈', quote }] });
  const { id } = notes(state)[0];
  const revised = await panel(state, 'edit', { id, patch: { body: '先看设计反馈' } });
  expect(notes(revised.state)[0]).toMatchObject({ quote, body: '先看设计反馈' });
  const extract = () => say('把笔记转成待办', { action: 'desktop_extract' });
  const extracted = await extract();
  expect(extracted.state.items[1]).toMatchObject({ sourceId: id, quote: '先看设计反馈', kind: 'todo' });
  expect((await extract()).state.revision).toBe(extracted.state.revision);
  await expect(panel(state, 'extract', { id })).rejects.toThrow(/变化/);
  await panel(extracted.state, 'edit', { id, patch: { body: '先看客户反馈' } });
  expect((await extract()).state.items[2].quote).toBe('先看客户反馈');
});

it('多来源只保存明确指定的同平台同类目标，不改变默认日历，不越权替换来源', async () => {
  scope.destinations = [
    { id: 'a', domain: 'calendar', platform: 'feishu', name: '项目' },
    { id: 'b', domain: 'calendar', platform: 'feishu', name: '办公' },
    { id: 'c', domain: 'todo', platform: 'feishu', name: '清单' },
    { id: 'd', domain: 'calendar', platform: 'wecom', name: '企微' },
  ];
  const prepared = await speak('prepare');
  const id = meetings(prepared.state)[0].id;
  const select = (state, destinationId) => panel(state, 'destination', { id, destinationId });
  await expect(select(prepared.state, 'a')).rejects.toThrow(/变化/);
  const { state } = await speak('sync');
  for (const target of ['c', 'd', 'missing']) await expect(select(state, target)).rejects.toThrow(/变化/);
  const selected = await select(state, 'b');
  expect(meetings(selected.state)[0]).toMatchObject({ destinationId: 'b', target: 'feishu' });
  expect(meetings(selected.state)[1]).not.toHaveProperty('destinationId');
  expect(selected.external).toBe(false);
  const moved = await say('把产品讨论同步到企微', { action: 'desktop_adjust', target: 'wecom' });
  expect(meetings(moved.state)[0]).not.toHaveProperty('destinationId');
});

it('取消和澄清也有去重回执。重启后重投同一“撤销”不会撤掉上次保存的待办', async () => {
  await speak('prepare');
  const before = (await speak('another')).state;
  await speak('postpone', 'ask');
  await speak('undo', 'cancel');
  expect((await speak('undo', 'cancel')).repeated).toBe(true);
  desk = new DesktopConversation(understand);
  expect((await speak('undo', 'cancel')).state).toEqual(before);
  expect((await speak('postpone', 'ask')).state.choice).toBeUndefined();
  expect(await read()).toEqual(before);
});

it('不把否定和不存在的时间、日期、标题当成确认，避免跨类别和名称子串误改', async () => {
  const first = (await speak('prepare')).state;
  const sync = text => say(text, journey.sync[1]);
  await expect(say('今天的会议推迟半小时', journey.postpone[1])).rejects.toThrow(/对应/);
  await expect(sync('把预算待办同步到飞书')).rejects.toThrow(/对应/);
  await expect(sync('把产品讨论和没有的待办同步到飞书')).rejects.toThrow(/对应/);
  await speak('postpone');
  const negative = await say('不是选题会', { action: 'desktop_choose' });
  expect(negative.needsChoice).toBe(true);
  expect(negative.state.items).toEqual(first.items);
  await speak('undo');
  const quote = '明天 15:00 到 15:30 安排讨论';
  await say(quote, { action: 'desktop_prepare', drafts: [{ kind: 'event', quote, title: '讨论', time: '15:00', end: '15:30' }] });
  const result = (await sync('把产品讨论同步到飞书')).state;
  expect(meetings(result).map(row => row.target)).toEqual(['feishu', undefined, undefined]);
});

it('单一待办不能代替会议，重复引用原话同一待办只记一次', async () => {
  const [text, args] = journey.another;
  const first = await say(text, args);
  expect(first.state.items).toHaveLength(1);
  await expect(say('把会议同步到飞书', journey.sync[1])).rejects.toThrow(/对应/);
  expect((await read()).items).toEqual(first.state.items);
});

it('先归一原话里的日期再去重，明天与等价的工具参数不产生两条提醒', async () => {
  const [text, args] = journey.another;
  const todo = { ...args.drafts[0], owner:'self', ownerQuote:'提醒我' };
  respond({intent:'draft', drafts:[{...todo, day:undefined, quote:text}, todo]});
  const { state } = await say(text, { action:'desktop_prepare' });
  expect(state.items).toHaveLength(1);
  expect(state.items[0]).toMatchObject({ title: '整理反馈', time: '17:00', quote: text });
  expect(state.items[0].date).toBeTruthy();
});

it('会议和待办混合时先按量词确定类别，不能把第三项待办当成第三场会议', async () => {
  const { state } = await speak('prepare');
  for (const label of ['第三场', '第二条待办', '第三场待办']) {
    await expect(say('把' + label + '同步到飞书', journey.sync[1])).rejects.toThrow(/对应/);
  }
  expect((await read()).items).toEqual(state.items);
  const next = await say('把第一条同步到飞书', journey.sync[1]);
  expect(next.state.items.filter(item => item.kind === 'todo')[0].target).toBe('feishu');
  expect(meetings(next.state)).toEqual(meetings(state));
});

it('答复同时指明日期与编号时，始终按原始候选校验，限定不一致则继续问', async () => {
  const quote = '今天 11:00 到 11:30 安排例会';
  await say(quote, { action: 'desktop_prepare', drafts: [{ kind: 'event', quote, title: '例会', time: '11:00', end: '11:30' }] });
  const { state } = await speak('prepare');
  const pending = (await speak('postpone')).state;
  expect(pending.choice.options.map(o => o.before.title)).toEqual(['例会', '产品讨论', '选题会']);
  for (const text of ['明天第一场', '今天第二场', '第二条', '16:00第二场']) {
    const result = await say(text, { action: 'desktop_choose' });
    expect(result.needsChoice).toBe(true);
    expect(result.state.items).toEqual(state.items);
  }
  const chosen = await say('明天第二场', { action: 'desktop_choose' });
  expect(meetings(chosen.state).map(row => row.time)).toEqual(['11:00', '14:30', '16:00']);
});

it('按当前可编辑对象消歧，改时只采用需求中的变化，旧工具不能覆盖或直接确认', async () => {
  await speak('review');
  const before = (await read()).items[0];
  const model = vi.fn(understand);
  desk = new DesktopConversation(model);
  const result = await say(journey.later[0], { action:'desktop_adjust', id:'other', shiftMinutes:-60, confirm:true, target:'feishu' });
  const {rows} = model.mock.calls[0][1].candidates;
  expect(rows).toEqual([{kind:'event',title:'评审会',date:before.date,time:'14:00',end:'15:00'}]);
  expect(result).toMatchObject({ external:false, preview:[{before,after:{...before,time:'14:30',end:'15:30'}}] });
  expect(result.state.items).toEqual([result.preview[0].after]);
  const another = '明天 17:00 安排评审会';
  respond({intent:'draft',drafts:[{kind:'event', title:'评审会', quote:another, day:'tomorrow', time:'17:00'}]});
  await say(another, {action:'desktop_prepare'});
  desk = new DesktopConversation(understand);
  const original = await read();
  const choices = await speak('move');
  expect(choices.needsChoice).toBe(true);
  expect(choices.state.choice.options.map(row => row.after.time)).toEqual(['15:00','17:30']);
  expect(choices.state.items).toEqual(original.items);
  const requestId = randomUUID(), text = '先不改';
  expect(await panel(choices.state, 'goal_preview', {text,requestId})).toMatchObject({ steps:[] });
  const cancelled = await desk.run(scope, {action:'desktop_choose',confirm:true,id:before.id}, consumed(text,requestId));
  expect(cancelled.state.items).toEqual(original.items);
  expect(cancelled.state.choice).toBeUndefined();
});

it('原文缺失、否定、越权字段、负责人不明与错误的改时参数不能改动现有草稿', async () => {
  const original = (await speak('review')).state;
  const text = '评审会后移三十分钟';
  const ref = {kind:'event', title:'评审会', quote:'评审会'};
  const move = {intent:'adjust',references:[ref],change:{quote:'后移三十分钟',shiftMinutes:30}};
  for (const invalid of [
    {...move, negated:[text]}, {...move, negated:['原文中没有']}, {...move, intent:'other'},
    {...move, references:[]}, {...move, references:[{...ref, id:original.items[0].id}]},
    {...move, references:[{...ref, title:'别的会议'}]}, {...move, references:[{...ref, position:0}]},
    {...move, references:[{...ref, position:1}]},
    ...[{ quote:'提前一小时' }, { time:'15:00' }, { shiftMinutes:1.1 }, { shiftMinutes:'30' }, { shiftMinutes:0 },
      { shiftMinutes:600 }, { confirm:true }, { workId:'injected' }].map(patch => ({...move, change:{...move.change,...patch}})),
  ]) {
    respond(invalid);
    await expect(say(text, {action:'desktop_adjust'})).rejects.toThrow();
  }
  for (const patch of [{}, {owner:'other'}, {owner:'self'}, {owner:'self',ownerQuote:'整理反馈'}, {owner:'self',target:'feishu'}, {owner:'self',time:'30:00'}, {owner:'self',permission:true}]) {
    respond({intent:'draft',drafts:[{kind:'todo',title:'整理反馈',quote:'整理反馈',...patch}]});
    await expect(say(journey.delegate[0],{action:'desktop_prepare'})).rejects.toThrow(/核对/);
  }
  expect((await read()).items).toEqual(original.items);
  expect((await read()).revision).toBe(original.revision);
});

it('同名会议不能用无依据的序号消歧，选项的原话和数值须一致', async () => {
  await speak('review');
  const original = (await speak('review')).state;
  const ref = {kind:'event',title:'评审会',quote:'把评审会'};
  const change = {quote:'推迟半小时',shiftMinutes:30};
  for (const patch of [{position:1},{position:1,positionQuote:'一'},{target:'wecom'},{time:'14:00'},{day:'tomorrow'}]) {
    respond({intent:'adjust', change, references:[{...ref,...patch}]});
    await expect(speak('delay')).rejects.toThrow();
  }
  respond({intent:'adjust',change,references:[{kind:'event',quote:'第1',position:1,positionQuote:'1'}]});
  await expect(say('第13场推迟半小时',{action:'desktop_adjust'})).rejects.toThrow(/核对/);
  const replies = [
    {intent:'adjust', change, references:[ref]},
    ...[{quote:'第三场',position:1,positionQuote:'三'}, {quote:'第13场',position:1,positionQuote:'1'},
      {quote:'15:00那场',time:'14:00',timeQuote:'15:00'}].map(row => ({intent:'choose', references:[{kind:'event',...row}]})),
  ];
  desk = new DesktopConversation(understandWith(async () => JSON.stringify(replies.shift())));
  expect((await speak('delay')).needsChoice).toBe(true);
  for (const text of ['第三场','第13场','15:00那场']) {
    expect((await say(text,{action:'desktop_choose'})).needsChoice).toBe(true);
    expect((await read()).items).toEqual(original.items);
  }
});

it('平台名只在标题中不能充当同步要求，已排除的目标不参与调整', async () => {
  const text = '记个待办，请核对飞书文档';
  respond({intent:'draft',drafts:[{kind:'todo',quote:text,title:'核对飞书文档',owner:'self',ownerQuote:'记个待办',target:'feishu',syncQuote:'飞书文档'}]});
  await expect(say(text,{action:'desktop_prepare'})).rejects.toThrow(/核对/);
  const quote = '明天 14:00 到 15:00 安排评审会并同步到飞书';
  respond({intent:'draft',drafts:[{kind:'event',quote,title:'评审会',day:'tomorrow',time:'14:00',end:'15:00',endQuote:'15:00',target:'feishu',syncQuote:'同步到飞书'}]});
  const {state} = await say(quote,{action:'desktop_prepare'});
  respond({intent:'adjust', excluded:['feishu'], negated:['不要调整飞书那场'],
    references:[{kind:'event',title:'评审会',quote:'评审会'}],change:{quote:'后移三十分钟',shiftMinutes:30}});
  await expect(say('不要调整飞书那场，评审会后移三十分钟',{action:'desktop_adjust'})).rejects.toThrow(/对应/);
  expect((await read()).items).toEqual(state.items);
});

it('同一名称在排除项和肯定项重复时仅采信没有被否定的那一处', async () => {
  const before = (await speak('review')).state.items[0];
  respond({ intent:'adjust', negated:['不要同步评审会'], references:[{kind:'event',title:'评审会',quote:'评审会'}],
    change:{quote:'后移三十分钟',shiftMinutes:30} });
  const adjust = text => say(text, {action:'desktop_adjust'});
  await expect(adjust('不要同步评审会，后移三十分钟')).rejects.toThrow(/核对/);
  const {state} = await adjust('不要同步评审会，评审会后移三十分钟');
  expect(state.items).toEqual([{ ...before, time:'14:30', end:'15:30' }]);
});

it.each([
  ['不要同步评审会后移三十分钟', ['不要同步评审会后移'], '后移三十分钟'],
  ['不要同步评审会后移三十分钟', ['不要同步评审会','评审会后移三十'], '三十分钟'],
  ['不要记录哈哈哈', ['哈哈'], '哈'],
])('跨过否定边界、部分交叠或自身交叠的原话不能作为新草稿依据 · %#', async (text, negated, quote) => {
  respond({ intent:'draft', negated, drafts:[{ kind:'note', title:quote, quote }] });
  await expect(say(text, {action:'desktop_prepare'})).rejects.toThrow(/核对/);
  expect((await read()).items).toEqual([]);
});

it.each(['application','wecom'])('非桌面入口 %s 沿用原结构，不发送草稿摘要或接受改动', async entry => {
  const model = vi.fn(async () => '{"intent":"other"}');
  const interpret = understandWith(model), options = {entry,timeZone:scope.timeZone,candidates:{rows:[{title:'私有草稿'}]}};
  await interpret('你好',options);
  const [system, input] = model.mock.calls[0];
  expect(system).not.toContain('shiftMinutes');
  expect(JSON.parse(input)).toEqual({entry,timeZone:scope.timeZone,text:'你好'});
  model.mockResolvedValueOnce('{"intent":"undo"}');
  await expect(interpret('撤销',options)).rejects.toThrow(/核对/);
});

it('明确预设才补会议时长，独立待办没有截止日期。修改时长后不再标为默认值', async () => {
  scope.meetingDurationMinutes = 45;
  const { state } = await say('明天14点开周会，另外记一个待办买米', { action: 'desktop_prepare', drafts: [
    { kind: 'event', quote: '明天14点开周会', title: '周会', time: '14:00' },
    { kind: 'todo', quote: '另外记一个待办买米', title: '买米' },
  ] });
  expect(state.items[0]).toMatchObject({ time: '14:00', end: '14:45', defaultMinutes: 45 });
  expect(state.items[1]).not.toHaveProperty('date');
  const changed = await panel(state, 'edit', { id: state.items[0].id, patch: { end: '14:30' } });
  expect(changed.state.items[0]).not.toHaveProperty('defaultMinutes');
});

it('首次交办预览和暂缓只改变当前目标，重开 SQLite 恢复原话和晨报草稿', async () => {
  const text = '先查企微日程和待办，以后工作日早八点把晨报发到飞书，个人微信稍后再接';
  const initial = await read();
  const { steps } = await panel(initial, 'goal_preview', { text });
  expect(steps.map(step => step.title)).toEqual(['calendar', 'todo', 'weixin', '工作晨报']);
  expect(steps.at(-1)).toMatchObject({ kind: 'brief', repeat: 'weekdays', time: '08:00', target: 'feishu' });
  expect((await panel(initial, 'goal_preview', { text: '查企微日程，以后每天上午十一点半发晨报' })).steps.at(-1).time).toBe('11:30');
  expect(await read()).toMatchObject(initial);
  await expect(panel(initial, 'goal_save', { text })).rejects.toThrow();
  const args = { text, requestId: randomUUID(), timeZone: scope.timeZone, confirm: true };
  args.requestId = (await panel(initial, 'goal_preview', args)).requestId;
  const { state } = await panel(initial, 'goal_save', args);
  await expect(panel(initial, 'goal_save', args)).rejects.toThrow();
  expect(state.items.every(item => item.quote === text && !item.workId && !item.planId)).toBe(true);
  await panel(state, 'edit', { id: state.items[1].id, patch: { paused: true } });
  await scope.db.close();
  scope.db = new SqliteDb(join(root, 'local.sqlite'));
  const restored = await new DesktopConversation(understand).read(scope);
  expect(restored.items).toEqual(state.items.map((item, i) => i === 1 ? { ...item, paused: true } : item));
  for (const other of ['明天提醒我提交周报', '给企微日历添加会议', '不要查企微日程', '查明天企微日程']) {
    expect((await panel(restored, 'goal_preview', { text: other })).steps).toEqual([]);
  }
});

it('个人 Skill 交给编辑器，工作区与本人会话均不生成普通晨报或接入步骤', async () => {
  const initial = await read();
  for (const text of [
    '制作一份只看日程的晨报', '每天早上八点，帮我制作一份只看日程的晨报，留在工作区。',
    '每天早上八点，帮我做一份只看日程的晨报，留在工作区。',
    '定制一个每天早上八点的晨报', '创建一个只看日程的工作日晨报应用',
    '帮我做一个每周五发到飞书的周报 Skill',
    'Customize a morning brief using only my calendar.', 'Make a daily morning brief using only my calendar.',
    'Make a Skill that sends my weekly report to Feishu every Friday.',
  ]) {
    const result = await panel(initial, 'goal_preview', { text });
    expect(result, text).toMatchObject({ steps: [], personalSkill: true, external: false });
    expect(await say(text, { action:'desktop_goal' })).toEqual(result);
  }
  expect(await panel(initial, 'goal_preview', {text:'每周五只用飞书查日程和文档做周报'}))
    .toMatchObject({steps:[], clarification:'sources', external:false});
  for (const text of ['你好', '飞书已接入吗？', '明天提醒我写周报', '一次性制作一份晨报',
    '不要制作晨报', '示例：创建一个周报 Skill', 'Remind me to submit the weekly report tomorrow.']) {
    const result = await panel(initial, 'goal_preview', { text });
    expect(result.steps, text).toEqual([]);
    expect(result.personalSkill, text).not.toBe(true);
  }
  expect(await read()).toEqual(initial);
});

it('同一份本人预览可以回到工作区取消和确认，确认前只读，取消后旧卡失效', async () => {
  const initial = await read();
  const goal = { action: 'desktop_goal' };
  await say('现在是不是已经配置好基础环境？', { action: 'desktop_list' });
  const accounts = await say('飞书和企业微信', goal);
  expect(accounts.steps.map(s => s.title)).toEqual(['wecom','feishu']);
  expect((await read()).goalPreview).toEqual(accounts.goalPreview);
  expect((await read()).items).toEqual([]);
  const cancelled = await panel(initial, 'goal_cancel', { requestId: accounts.requestId });
  expect(cancelled.state).toEqual(initial);
  await expect(panel(initial, 'goal_save', { ...accounts.goalPreview, confirm:true })).rejects.toThrow();
  expect(await read()).toEqual(initial);
  const request = '先查企微日程和待办，以后工作日早八点把晨报发到飞书';
  const first = await say(request, goal);
  const second = await say('把工作日八点改为九点', goal);
  expect(second.steps.map(s => s.time).filter(Boolean)).toEqual(['09:00']);
  await expect(say('确认并准备', { ...goal, previewId:first.previewId })).rejects.toThrow();
  await expect(panel(initial, 'goal_save', { ...second.goalPreview, confirm:true, text:request })).rejects.toThrow();
  const saved = await panel(initial, 'goal_save', { ...second.goalPreview, confirm:true });
  expect(saved.state.items).toEqual(second.steps);
  expect(saved.state.goalPreview).toBeUndefined();
  expect((await list()).state.items).toEqual(second.steps);
  await expect(say('确认并准备', { ...goal, previewId:second.previewId })).rejects.toThrow();
  expect((await read()).revision).toBe(1);
});

it('工作区预览在原生会话继续，模型参数不能确认，换身份、换会话、重启及修订后原确认都失效', async () => {
  const initial = await read();
  const goal = { action: 'desktop_goal' };
  const propose = () => panel(initial, 'goal_preview', { text: '帮我接入飞书和企微' });
  const save = preview => panel(initial, 'goal_save', { ...preview, confirm:true });
  const a = await propose();
  scope.authority = 'new';
  await expect(save(a)).rejects.toThrow();
  const b = await propose();
  scope.sessionId = 'other';
  await expect(save(b)).rejects.toThrow();
  scope.sessionId = 'local';
  const c = await propose();
  desk = new DesktopConversation(understand);
  await expect(save(c)).rejects.toThrow();
  const d = await propose();
  await say('我再想想', { ...goal, previewId:d.requestId, confirm:true });
  expect((await read()).items).toEqual([]);
  const confirmation = { ...goal, previewId:d.requestId };
  const suggestion = await say('确认并准备', confirmation, 'same-proof');
  expect(suggestion.state.items).toEqual([]);
  const confirmed = await saveGoal(suggestion);
  expect(confirmed.state.items).toEqual(d.steps);
  expect((await say('确认并准备', confirmation, 'same-proof')).repeated).toBe(true);
  await expect(save(d)).rejects.toThrow();
  expect((await read()).revision).toBe(1);
});

it('旧版工具调用不能把纯接入需求直接写成草稿，取消后只保留原会话记录', async () => {
  const initial = await read();
  const input = { action:'desktop_prepare', drafts:[{ kind:'access', target:'feishu', quote:'飞书' }] };
  expect(await say('不要接入',{ action:'desktop_goal' })).toMatchObject({steps:[],cancelled:true,external:false});
  for (const text of ['不要接入飞书','只看飞书接入状态','怎么配置飞书？']) {
    expect(await say(text,input)).toMatchObject({steps:[],external:false});
    expect(await read()).toEqual(initial);
  }
  const preview = await say('连接飞书和企微', input);
  expect(preview.steps.map(i => i.title)).toEqual(['wecom','feishu']);
  const cancelled = await say('取消', { action:'desktop_goal', previewId:preview.previewId });
  expect(cancelled.state).toEqual(initial);
  expect(await read()).toEqual(initial);
});

it('同一输入重复预览复用结果，取消后重新核对，旧确认不能命中新版本', async () => {
  const initial = await read();
  let calls = 0;
  desk = new DesktopConversation(async (...args) => { calls++; return understand(...args); });
  const args = {text:'帮我接入飞书和企微',requestId:'retry'};
  const first = await panel(initial,'goal_preview',args);
  expect(await panel(initial,'goal_preview',args)).toEqual(first);
  await panel(initial,'goal_cancel',{requestId:first.requestId});
  const next = await panel(initial,'goal_preview',args);
  expect(next.requestId).not.toBe(first.requestId);
  await expect(panel(initial,'goal_save',{...first,confirm:true})).rejects.toThrow();
  const suggestion = await say('按这个来',{action:'desktop_goal'},'same-preview-agreement');
  expect(suggestion.goalPreview.requestId).toBe(next.requestId);
  expect(await say('按这个来',{action:'desktop_goal',previewId:next.requestId},'same-preview-agreement')).toEqual(suggestion);
  expect((await read()).items).toEqual([]);
  await saveGoal(suggestion);
  expect((await read()).items).toEqual(next.steps);
  expect(calls).toBe(3);
});

it('修改时模型失败，旧范围失效。重试与独立读取共用同一条本人输入', async () => {
  let calls = 0;
  desk = new DesktopConversation(async (...args) => {
    calls++;
    if (calls === 2) throw Error('模型不可用');
    return understand(...args);
  });
  const action = {action:'desktop_goal'};
  const old = await say('帮我接入飞书和企微',action);
  const message = {id:'request',text:'只查今天的企微日程，不接飞书'};
  await expect(desk.run(scope,action,message)).rejects.toThrow(/模型不可用/);
  await expect(say('确认并准备',{...action,previewId:old.previewId})).rejects.toThrow();
  expect((await read()).items).toEqual([]);
  const proposal = await desk.run(scope,action,message);
  expect(proposal.steps.map(row => row.title)).toEqual(['calendar']);
  expect((await desk.readRequirement(scope,message)).queries).toEqual(['calendar']);
  expect(calls).toBe(3);
});

it.each([
  ['后天改为明天开会', 'tomorrow', '明天', '后天', '2026-12-16'],
  ['明天改为后天开会', 'day_after_tomorrow', '后天', '明天', '2026-12-17'],
  ['明天开会，后天那次取消', 'tomorrow', '明天', '后天', '2026-12-16'],
])('日期改口依照结构化的最终选择，后续会议承接日期而独立待办无截止 %s', (quote, day, dayQuote, old, expected) => {
  const message = { id: randomUUID(), text: quote + '，然后讨论，再记个待办买米' };
  const items = prepareDrafts(message, [
    { kind: 'event', title: '开会', quote, day, dayQuote, supersededDays: [old] },
    { kind: 'event', title: '讨论', quote: '然后讨论' },
    { kind: 'todo', title: '买米', quote: '再记个待办买米' },
  ], '2026-12-15');
  expect(items.map(item => item.date)).toEqual([expected, expected, undefined]);
});

it.each([
  ['Asia/Shanghai', '2026-12-15T15:59:59Z', '2026-12-16'],
  ['Asia/Shanghai', '2026-12-15T16:00:00Z', '2026-12-17'],
  ['America/New_York', '2026-03-09T03:15:00Z', '2026-03-09'],
  ['America/New_York', '2026-11-01T04:15:00Z', '2026-11-02'],
])('跨午夜或夏令时变更以工作区当地日期核对改口 %s %s', (zone, instant, expected) => {
  const quote = '后天改为明天 23:45 开会';
  const [event] = prepareDrafts({ id: randomUUID(), text: quote }, [
    { kind: 'event', title: '开会', quote, day: 'tomorrow', dayQuote: '明天', supersededDays: ['后天'], time: '23:45' },
  ], localDay(zone, new Date(instant)), 45);
  expect(event.date).toBe(expected);
  expect(event.end).toBeUndefined();
});

it('核对本地日期与最终选中的日期原话，待办标题中的日期不生成截止日', () => {
  const quote = '12月17日改到12月16日开会';
  const event = day => prepareDrafts({ id: randomUUID(), text: quote }, [
    { kind: 'event', title: '开会', quote, day, dayQuote: '12月16日', supersededDays: ['12月17日'] },
  ], '2026-12-15');
  for (const patch of [{ day: '2026-12-17' },
    { day: '2026-02-16', dayQuote: '2月16日', supersededDays: ['12月17日'] }]) {
    expect(() => prepareDrafts({ id: randomUUID(), text: quote }, [
      { kind: 'event', title: '开会', quote, ...patch },
    ], '2026-12-15')).toThrow(/最终采用/);
  }
  expect(() => event('2026-12-17')).toThrow(/最终采用/);
  expect(event('2026-12-16')[0].date).toBe('2026-12-16');
  const title = '整理2026-12-12会议记录', text = '记个待办：' + title;
  expect(prepareDrafts({ id: randomUUID(), text }, [
    { kind: 'todo', title, quote: text },
  ], '2026-12-15')[0].date).toBeUndefined();
});

it('缺少日期取舍证据或与原话冲突时先澄清，不保存草稿', async () => {
  const quote = '后天改为明天开会';
  for (const patch of [{}, { dayQuote: '明天' }, { dayQuote: '今日', supersededDays: ['后天'] },
    { dayQuote: '后天', supersededDays: ['明天'] }, { dayQuote: '明天', supersededDays: ['明天'] }]) {
    respond({ intent:'draft', drafts:[{ kind:'event', title:'开会', quote, day:'tomorrow', ...patch }] });
    await expect(say(quote, { action:'desktop_prepare' })).rejects.toThrow(/最终采用的日期/);
    expect((await read()).items).toEqual([]);
  }
});

function consumed(text, rpcId, { source, time = Date.now(), earlier = [], extra = [] } = {}) {
  const event = { type:'user/message', time, data:{ id:randomUUID(), content:[{ type:'text', text }, ...extra],
    source:{ kind:'user', rpcId, clientTimeZone:'Asia/Shanghai', ...source } } };
  const session = { id:scope.sessionId, ownEvents:() => [...earlier, { type:'turn/start', data:{ turn:2 } }, event] };
  return captureDesktopMessage(session, captureWorkOwnerInput(session));
}

it('先问环境再交办，原提交及同一消息的多个工具只理解一次。同文另发重新核对上一版', async () => {
  const [text, prepare] = journey.prepare, requestId = randomUUID();
  const model = vi.fn(understand);
  desk = new DesktopConversation(model);
  await list();
  await panel(await read(), 'goal_preview', { text, requestId });
  const original = consumed(text, requestId);
  await desk.run(scope, { action:'desktop_list' }, original);
  await desk.run(scope, { action:'desktop_goal' }, original);
  const first = await desk.run(scope, prepare, original);
  expect(first.steps.at(-1).sourceId).toBe(original.id);
  expect(model).toHaveBeenCalledOnce();
  expect(model.mock.calls[0][1].choosing).toBe(true);
  const next = await desk.run(scope, prepare, consumed(text, randomUUID()));
  expect(next.previewId).not.toBe(first.previewId);
  expect(model.mock.calls[1][1]).toMatchObject({ choosing:false, previous:text });
  await panel(await read(), 'goal_cancel', { requestId:next.previewId });
  await desk.run(scope, prepare, original);
  expect(model.mock.calls[2][1].previous).toBeUndefined();
});

it.each([
  ['另一次同文', () => ({ source:{ rpcId:randomUUID() } })],
  ['时区不同', () => ({ source:{ clientTimeZone:'UTC' } })],
  ['原话不同', () => ({ text:'你好' })],
  ['另含附件', () => ({ extra:[{type:'image'}] })],
  ['先入会话', () => ({ time:Date.now() - 60_000 })],
  ['旧编号已用于别的消息', id => ({ earlier:[{ type:'user/message', data:{ id:'old', source:{kind:'user',rpcId:id} } }] })],
  ['授权已变', () => { scope.authority = 'new'; }],
  ['会话已变', () => { scope.sessionId = 'other'; }],
  ['工作区时区已变', () => { scope.timeZone = 'UTC'; }],
  ['已重新询问环境', async () => { await list(); }],
  ['过期', () => { vi.setSystemTime(Date.now() + 15 * 60_000); }],
])('%s 时即便工具参数带着原提交编号也不复用', async (_, change) => {
  vi.useFakeTimers({ toFake:['Date'] });
  try {
    const text = journey.another[0], requestId = randomUUID(), model = vi.fn(understand);
    desk = new DesktopConversation(model);
    await panel(await read(), 'goal_preview', { text, requestId });
    const patch = await change(requestId);
    const message = consumed(patch?.text ?? text, requestId, patch);
    await desk.run(scope, { action:'desktop_goal', rpcId:requestId, requestId, text }, message);
    expect(model).toHaveBeenCalledTimes(2);
    expect(model.mock.calls[1][0]).toBe(message.text);
    expect((await read()).items).toEqual([]);
  } finally { vi.useRealTimers(); }
});

it('拒绝宿主标明的访客、错工作区或非本人账本', async () => {
  const [text, prepare] = journey.another, requestId = randomUUID();
  await panel(await read(), 'goal_preview', { text, requestId });
  expect(() => consumed(text, requestId, { source:{principal:{id:'guest'}} })).toThrow(/本人|当前电脑/);
  for (const change of [{ owner:'other' }, { workspaceId:'other' }])
    await expect(desk.run({ ...scope, ...change }, prepare, consumed(text, requestId))).rejects.toThrow(/账本/);
  expect((await read()).items).toEqual([]);
});

const ownerTodo = (quote, title) => ({ kind:'todo', title, owner:'self', ownerQuote:'记一条待办', quote });

it.each([false,true])('混合改稿带新待办时，等同条消息完成准备才可确认，面板转交 %s', async throughPanel => {
  const original = '接入飞书并记一条待办买米', edit = '改为记一条待办买油，接入飞书不变';
  const prepare = { action:'desktop_prepare' }, goal = { action:'desktop_goal' };
  const model = vi.fn(understandWith(async (_, input) => {
    const {text, previous} = JSON.parse(input);
    const revision = text === edit;
    if (revision) expect(previous).toBe(original);
    return JSON.stringify({ intent:'prepare', accounts:['feishu'], mixed:true, revision,
      drafts:[ownerTodo(text, revision ? '买油' : '买米')] });
  }));
  desk = new DesktopConversation(model);
  const before = await say(original, prepare, 'original');
  const requestId = randomUUID(), state = await read();
  if (throughPanel) expect(await panel(state,'goal_preview',{text:edit, requestId})).toMatchObject({mixed:true,steps:[]});
  const message = consumed(edit, requestId);
  for (let retry = 0; retry < 2; retry++)
    expect(await desk.run(scope, goal, message)).toMatchObject({mixed:true,steps:[]});
  expect((await read()).goalPreview).toBeUndefined();
  const save = preview => panel(state,'goal_save',{ ...preview.goalPreview, confirm:true });
  await expect(save(before)).rejects.toThrow(/变化/);
  const revised = await desk.run(scope, prepare, message);
  expect(revised.text).toBe(original+'\n'+edit);
  expect(revised.steps.map(row => row.title)).toEqual(['飞书','买油']);
  expect(revised.steps[1].sourceId).toBe(message.id);
  expect(await desk.run(scope, goal, message)).toEqual(revised);
  expect(await desk.run(scope, prepare, message)).toEqual(revised);
  expect(model).toHaveBeenCalledTimes(2);
  await expect(save(before)).rejects.toThrow(/变化/);
  expect((await save(revised)).state.items).toEqual(revised.steps);
  expect((await say(original, prepare, 'original')).repeated).toBe(true);
  expect((await desk.run(scope, prepare, message)).repeated).toBe(true);
});

it('面板转入同一消息先查企微再准备，沿用完整需求和原话。另条消息独立核对', async () => {
  const text = '只查今天的企微日程，再记一条待办买米', requestId = randomUUID();
  const model = vi.fn(understandWith(async (_, input) => JSON.stringify({
    intent:'prepare', mixed:true, reads:['calendar'], queries:['calendar'],
    ...(JSON.parse(input).entry === 'desktop' && { drafts:[ownerTodo(text,'买米')] }),
  })));
  desk = new DesktopConversation(model);
  await panel(await read(),'goal_preview',{text, requestId});
  const message = consumed(text, requestId);
  expect((await desk.readRequirement(scope, message)).queries).toEqual(['calendar']);
  const proposal = await desk.run(scope, {action:'desktop_prepare'}, message);
  expect(proposal.steps.map(item => item.title)).toEqual(['calendar','买米']);
  expect((await read()).items).toEqual([]);
  expect(model).toHaveBeenCalledOnce();
  expect((await desk.readRequirement(scope, consumed(text, randomUUID()))).drafts).toEqual([]);
  expect(model.mock.calls[1][1].entry).toBe('wecom');
});

it('忙时两笔面板提交各自保留。消费前若另一笔已经改动草稿，后续消息重新核对候选', async () => {
  const text = '记一条待办买米', other = '嗨', requestId = randomUUID(), otherId = randomUUID();
  const model = vi.fn(understandWith(async (_, input) => JSON.stringify(JSON.parse(input).text === text
    ? {intent:'draft', drafts:[ownerTodo(text,'买米')]} : {intent:'other'})));
  desk = new DesktopConversation(model);
  const initial = await read();
  await panel(initial, 'goal_preview', {text, requestId});
  const first = consumed(text,requestId);
  await panel(initial, 'goal_preview', {text:other, requestId:otherId});
  const second = consumed(other,otherId);
  const result = await desk.run(scope, {action:'desktop_prepare'}, first);
  expect(result.state.items).toMatchObject([{title:'买米',sourceId:first.id}]);
  expect(model).toHaveBeenCalledTimes(2);
  await desk.run(scope, {action:'desktop_goal'}, second);
  expect(model).toHaveBeenCalledTimes(3);
  expect(model.mock.calls[2][1].candidates.rows).toMatchObject([{title:'买米'}]);
});

it('另一笔请求预算不足时，排队的原交办仍只理解一次', async () => {
  const text = '记一条待办买米', requestId = randomUUID(), initial = await read();
  const model = vi.fn(understandWith(async (_, input) => {
    if (JSON.parse(input).text !== text) throw Error('预算不足');
    return JSON.stringify({intent:'draft',drafts:[ownerTodo(text,'买米')]});
  }));
  desk = new DesktopConversation(model);
  await panel(initial,'goal_preview',{text,requestId});
  const first = consumed(text,requestId);
  await expect(panel(initial,'goal_preview',{text:'嗨'})).rejects.toThrow(/预算/);
  const result = await desk.run(scope,{action:'desktop_prepare'},first);
  expect(result.state.items.map(item => item.title)).toEqual(['买米']);
  expect(model).toHaveBeenCalledTimes(2);
});

it.each([true,false])('多项混合改稿须核对原项，保留其余内容和来源，有原项依据 %s', async named => {
  const original = '接入飞书并记一条待办买米，再记一条待办报销';
  const edit = '把买米改为记一条待办买油，其余不变', prepare = {action:'desktop_prepare'};
  const common = {intent:'prepare',accounts:['feishu'],mixed:true};
  desk = new DesktopConversation(understandWith(async (_, input) => JSON.stringify(JSON.parse(input).text === original
    ? {...common,drafts:[ownerTodo('记一条待办买米','买米'),ownerTodo('记一条待办报销','报销')]}
    : {...common,revision:true,replaces:named ? '买米' : undefined,drafts:[ownerTodo('记一条待办买油','买油')]})));
  const before = await say(original,prepare);
  const revise = say(edit,prepare);
  if (named) {
    const revised = await revise;
    const saved = await saveGoal(revised);
    expect(saved.state.items.map(item => item.title)).toEqual(['飞书','买油','报销']);
    expect(saved.state.items[2]).toEqual(before.steps[2]);
  } else {
    await expect(revise).rejects.toThrow(/原事项/);
    await expect(say('确认并准备',{action:'desktop_goal',previewId:before.previewId})).rejects.toThrow(/变化/);
    expect((await read()).items).toEqual([]);
  }
});

it('调整不能从时刻中截掉数字、时段或从任务标题中借用平台名', async () => {
  const text = '明天 04:00 评审会，明天 14:00 评审会，记一条待办核对飞书文档';
  respond({intent:'draft',drafts:['04:00','14:00'].map(time => ({
    kind:'event',day:'tomorrow',time,quote:'明天 '+time+' 评审会',title:'评审会',
  })).concat(ownerTodo('记一条待办核对飞书文档','核对飞书文档'))});
  const original = (await say(text,{action:'desktop_prepare'})).state;
  const adjust = text => say(text,{action:'desktop_adjust'});
  for (const [full,part] of [['14:00','4:00'],['下午四点','四点']]) {
    respond({intent:'adjust',references:[{kind:'event',title:'评审会',quote:part+'的评审会',timeQuote:part,time:'04:00'}],
      change:{quote:'推迟半小时',shiftMinutes:30}});
    await expect(adjust('把'+full+'的评审会推迟半小时')).rejects.toThrow(/对应/);
  }
  const title = '核对飞书文档';
  for (const quote of [title, '飞书文档']) {
    respond({intent:'adjust',references:[{kind:'todo',title,quote:title}],change:{target:'feishu',quote}});
    await expect(adjust('完成'+title)).rejects.toThrow(/对应/);
  }
  expect((await read()).items).toEqual(original.items);
});
