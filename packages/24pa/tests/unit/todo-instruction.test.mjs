import { personalTodoTitles } from '../helpers/personal-todo-titles.mjs';
import { expect, it } from 'vitest';
import { todoInstruction, todoSource } from '../../lib/todo-instruction.js';
import { todoGrant } from '../../lib/todo-reference.js';
import { skillHash } from '../../lib/skill-package.js';

const personal = { domain: 'todo', id: 'personal', name: '个人清单', platform: 'feishu', resourceId: 'home', access: 'readwrite', enabled: true };
const team = { ...personal, id: 'team', name: '研发清单', resourceId: 'work', platform: 'wecom' };
const project = { domain: 'todo', kind: 'project', name: '星河', sourceId: team.id };
const sources = { entries: [personal, team], defaults: { todo: personal.id }, mappings: [project] };

const at = '2026-12-10T15:59:59Z', zone = 'Asia/Shanghai', tomorrow = '2026-12-11';
const listed = { selector: personal.name, due: tomorrow };
const friday = { prefix: '周五前', due: tomorrow };

// The snapshot is supplied separately from the message. No new-text parser
// can provide the action, target or evidence needed to exercise the old grants.
function replay(summary, { selector = '', sourceId = personal.id, date = at, timeZone = zone, prefix = '', due,
  actor, quote = (selector && '在' + selector) + '记个待办：' + prefix + summary + (!prefix && due ? '，明天截止' : ''),
  config = sources, event = quote } = {}) {
  const basis = { quote, start: 0, end: quote.length };
  const instruction = { action: 'task_create', timeZone, selector, summary, ...(due && { due }), ...(actor && { intent: 'create_self', actor }) };
  const mandate = { id: 'original', access: 'item', ownerEvidence: { triggerIds: ['trigger'], ownerIntentRef: basis, instructionDigest: skillHash(quote) },
    capabilities: [{ kind: 'pa24', effect: 'write', name: 'task_create', exactAction: true, basis, todoInstruction: instruction,
      targets: [{ sourceId, domain: 'todo', capability: 'create' }] }] };
  const trigger = { id: 'trigger', source: 'feishu', text: event, occurred_at: new Date(date) };
  return todoGrant(mandate, 'task_create', trigger, config).instruction;
}

const source = (summary, selector = '', config = sources) => todoSource(config,
  { action: 'task_create', intent: 'create_self', summary, selector });

it('创建必须走需求提取和独立复核，不能凭原话调用变更入口', () => {
  expect(() => todoInstruction('task_create', '记个待办：提交复盘', new Date(at), zone)).toThrow();
});

it.each([undefined, { verb: '提交' }])('旧待办授权按原事件复核正文、来源、日期与办理人 %j', actor => {
  const quote = '在个人清单记个待办：提交复盘，明天截止';
  const record = { ...listed, actor, quote };
  expect(replay('提交复盘', record)).toMatchObject({ selector: personal.name, summary: '提交复盘', due: tomorrow });
  expect(() => replay('提交复盘', { ...record, event: '不要' + quote })).toThrow();
  expect(() => replay('提交复盘', { ...record, event: quote + '，先不记' })).toThrow();
  expect(() => replay('提交复盘', { ...record, selector: team.name })).toThrow();
  expect(() => replay('提交复盘', { ...record, sourceId: team.id })).toThrow();
  expect(replay('提交复盘', { actor, sourceId: team.id })).toMatchObject({ selector: '', summary: '提交复盘' });
  expect(() => replay('提交报告', record)).toThrow();
  expect(() => replay('提交复盘', { ...record, due: '2026-12-13' })).toThrow();
  expect(() => replay('李四负责提交复盘', { ...listed, actor: actor && { verb: '李四' } })).toThrow(/负责人/);
  expect(() => replay('李四来公司签字', { ...listed, actor: actor && { verb: '李四' } })).toThrow();
});

it.each([
  ['2026-12-10T15:59:59Z', 'Asia/Shanghai', '2026-12-11'],
  ['2026-12-10T16:00:00Z', 'America/Los_Angeles', '2026-12-11'],
  ['2026-12-11T16:00:00Z', 'Asia/Shanghai', '2026-12-18'],
  ['2026-12-27T16:00:00Z', 'Asia/Shanghai', '2027-01-01'],
])('按工作区收到消息时的日期解释周五前，只设置日期 %s %s', (date, zone, due) => {
  expect(replay('交年报', { ...friday, date, timeZone: zone, due })).toEqual({
    action: 'task_create', timeZone: zone, selector: '', summary: '交年报', due,
  });
});

it('工作区已是周五时先问明确日期，不猜今天或下周', () => {
  expect(() => replay('交年报', { ...friday, date: '2026-12-10T16:00:00Z' })).toThrow(/周五/);
});

it('解析截止后再核对完整的项目名称，明确清单优先于标题主题', () => {
  const config = { ...sources, mappings: [{ ...project, name: 'A' }] };
  const { summary } = replay('提交 A 项目方案', { ...friday, config, sourceId: team.id });
  expect(source(summary, '', config)).toBe(team.id);
  expect(source('提交A项目方案', '', config)).toBe(team.id);
  expect(() => source('提交新A项目方案', '', config)).toThrow();
  expect(source(summary, personal.name, config)).toBe(personal.id);
});

it('标题内的资料与文档不等于转述，不隐含截止时间', () => {
  expect(replay('整理文档')).toMatchObject({ summary: '整理文档' });
  expect(replay('整理资料')).not.toHaveProperty('due');
  expect(replay('整理周报', { quote: '记个待办：整理周报，截止到明天 10:30', due: '2026-12-11T02:30:00Z' })).toMatchObject({ due: '2026-12-11T02:30:00Z' });
});

it.each([
  '这条线路 由李四处理', '请假期值班的李四提交日报', '本次转 让张三整理合同',
  '这件事由李四审核', '合同签署一事由李四签字', '元旦当天交年报', '国庆当天提交方案',
  '周五前一晚寄出合同', '周五前 1 个小时提交方案', '周五前两天打印合同',
  '合并报表 请李四执行', '整理 由李四执行', '合并报表叫老王执行', '合并报表 清明节前交', '整理报表 放到研发清单',
  '整理周报 明年元旦前交', '周五前往北京', '周五前进场', '整理文档 由李四执行', '整理文档让李四执行', '整理文档 李四来执行',
  '李四负责整理周报', '李四 负 责 整理周报', '由李四整理周报', '让李四整理周报', '整理周报交给李四',
  '周五前', '周五前后交年报', '周五前交年报，明天截止', '周五前李四负责交年报', '周五下午交年报', '下周五前交年报',
  '下个月交年报', '三天内交年报', '2026-12-17交年报', '明早整理周报', '下午三点整理周报', '交年报，截止月底',
  '整理周报并提交年报', '整理周报再提醒我', '确认通过后整理周报', '若通过就整理周报', '等李四确认整理周报',
  '资料中写着整理周报', '文档要求整理周报', '李四说整理周报', '整理周报可以吗', '不要整理周报',
])('负责人、时间或单一动作不能落实时，不能当作无截止的本人标题 %s', title => {
  expect(() => replay(title)).toThrow();
  if (title.startsWith('周五前')) expect(() => replay(title.slice(3), friday)).toThrow();
});

it.each(['核对元旦上交所最新发布的休市时间表', '核对元旦上交所A股休市时间表', '核对元旦上交所发布的休市时间表', '我来复核请假期间的考勤记录表', '我核算春节送礼预算', '整理迭代交付计划', '核对新一代交换机型号', '核对元旦上交所休市时间表', '核对请假期间的工资明细表', '整理请假期间的考勤记录表', '提交春节送礼预算', '提交元旦写作活动方案', '检查无线路由器配置', '提交请假表', '提交春节活动策划书', '更新路由器密码', '提交请假审批表', '春节预算', '提交国庆活动策划书', '核对请假期间的工资', '填写出差事由表', '核对退货理由明细', '提交春节促销方案', '提交国庆假期值班表', '提交春节采购预算', '核对退货理由', '填报出差事由', '提交春节预算', '提交国庆活动方案'])('明确截止与正文主题分开处理 %s', title => {
  expect(replay(title, listed)).toMatchObject({ summary: title, due: tomorrow });
  expect(source(title, personal.name)).toBe(personal.id);
});
it.each(['我来准备元旦上交所在部门的考勤表', '星河项目我准备元旦上交所欠的材料', '李四来复核迭代交付计划', '李四代交换机申请表', '李四帮忙核对新一代交换机型号', '我准备元旦上交所有材料', '我准备元旦上交所需材料', '李四来复核请假期间的考勤记录表', '李四帮忙核对请假期间的工资明细表', '仅能元旦送礼品', '李四元旦送礼品', '只准元旦送礼品', '仅允许元旦写作文初稿', '李四来更新路由器密码', '李四代为提交请假表', '只能元旦上交策划书', '限定元旦上交策划书', '须元旦上交策划书', '请假期间值班的李四提交日报', '请假期间李四代我提交日报', '最晚元旦交报告', '仅限元旦交报告', '最晚春节交报告', '国庆活动线路由李四规划', '这条线路由李四处理', '请假日值班的李四提交日报', '国庆提交方案', '提交春节期间交付的方案', '这条线路 由李四处理', '请假期值班的李四提交日报', '国庆当天提交方案', '元旦当天交年报'])('额外截止不掩盖有歧义的分派或日期 %s', title => {
  expect(() => replay(title, listed)).toThrow();
});

it.each(['整理请假期间的考勤记录表', '提交春节送礼预算'])('项目标签之后仍按个人动作核实 %s', title => {
  const { summary } = replay('星河项目' + title, { due: tomorrow, sourceId: team.id });
  expect(source(summary)).toBe(team.id);
});

it.each(personalTodoTitles)('旧授权逐字保留本人任务和材料来源 %s', title => {
  expect(replay(title, listed)).toMatchObject({ summary: title, due: tomorrow });
});

it('显式清单和项目代码后的本人原话不依赖项目映射', () => {
  const { summary } = replay('A项目我来复核请假期间的考勤表', listed);
  expect(source(summary, personal.name)).toBe(personal.id);
});

it.each([
  '我来整理客户来公司时必须签字的合同另派王五寄回原件',
  '我来整理客户来公司时必须签字的合同改派王五寄回原件',
  '我来整理 PDF1 PPT2 Windows 11 项目会议要点',
  '我来整理 PDF1 Windows11 项目会议要点',
  '我来整理 PDF Windows 11 项目会议要点',
  '我来整理 ISO 9001 2023 项目合同要素',
  '检查员王五整理 Windows 11 项目会议要点',
  '李老师来记录 ISO 9001 项目合同要素',
  '检查员王五整理会议要点',
  '技术部李四提交会议要点汇总表',
  '李老师来记录会议要点供我审核',
  '张三记录会议要点',
  '秘书王五整理会议要点供本人审核',
  '检查员王五要点检设备',
  '我来整理设备清册 王五要点检设备',
  '审核员李老师要点名',
  '整理会议要点检设备',
  '王五要点检设备',
  '李老师要点名',
  '我来整理客户提交的设备清册还要点检员王五核对设备编号',
  '我要求王五亲自签字',
  '王五须签字',
  '王五需签字',
  '王五需要签字',
  '王五要签字',
  '我来整理客户提交的合同王五须寄回原件供我确认',
  '我来整理客户提交的合同王五需要寄回原件供我确认',
  '王五务必签字',
  '王五务必寄回原件',
  '王五必须寄回原件',
  '我来整理客户提交的合同王五务必寄回原件供我确认',
  '我来整理客户来公司提交的合同王五务必供我审核',
  '我来整理客户来公司提交的合同王五务必供我审阅',
  '我来整理客户来公司提交的合同王五务必寄回原件供我确认',
  '我来整理客户来公司提交的合同 本人签名的原件王五务必寄回',
  '我来整理客户来公司提交的须我审阅的合同另派王五寄回原件',
  '我来整理客户来公司提交的须我审阅的合同叫王五签名',
  '我来整理客户来公司提交的合同王五需另附会议要点摘要',
  '我来整理客户来公司提交的合同王五需要另附会议要点摘要',
  '我来整理客户来公司提交的合同还要求王五另附会议要点摘要',
  '我来整理客户来公司提交的合同还需王五寄回客户需求原件',
  '我来整理客户来公司提交的合同还需要王五另附会议要点摘要',
  '我来整理客户来公司提交的材料 王五必须提供会议要点摘要',
  '我来整理客户来公司提交的资料 王五须寄回需求原件',
  '我来整理客户来公司提交的合同 王五必须寄回客户需求原件',
  '我来整理客户来公司提交的合同 王五须另附会议要点摘要',
  '我来整理客户来公司提交的合同王五须另附会议要点摘要',
  '我来整理客户来公司提交的需求变更 编辑逐项登记文件原件',
  '我来整理客户来公司提交的需求变更 编辑逐项登记表单',
  '我来整理客户来公司提交的需求审核记录表 王五必须签名',
  '我来整理客户来公司提交的需求确认变更单 王五必须签名',
  '我来整理客户来公司提交的需求分析差异表 王五签名后寄回原件',
  '我来整理客户来公司提交的需求分析记录表 王五须寄出原件',
  '我来整理客户来公司提交的需求确认登记表 王五必须签名',
  '我来整理客户来公司提交的需求分析调研报告 王五必须寄出',
  '我来整理客户来公司提交的需求文档编辑 下载报告附件',
  '我来整理客户来公司提交的需求文档编辑 打印表格',
  '我来整理客户来公司提交的需求文档 编辑逐项登记表单',
  '我来整理客户来公司提交的需求文档编辑逐项填写表单交我签字',
  '我来整理客户来公司提交的需求文档编辑逐项处理变更单',
  '我来整理客户来公司提交的需求文档编辑逐项核对交接单原件交我签字',
  '我来整理客户来公司提交的需求文档编辑 交付报告原件',
  '我来整理客户来公司提交的需求文件编辑 交付文档原件',
  '我来整理客户来公司提交的需求文档编辑 跟进报告',
  '我来整理客户来公司提交的需求文档编辑校对报告 张三寄回原件',
  '我来整理客户来公司提交的需求文档编辑逐项核对报告后寄回原件',
  '我来整理客户来公司提交的需求文档编辑逐项核对表内金额后寄出原件',
  '我来整理客户来公司提交的需求文档审核记录表 王五必须签名',
  '我来整理客户来公司提交的需求规格确认书 王五必须签名',
  '我来整理客户来公司提交的产品需求变更影响分析报告 王五必须签名',
  '我来整理客户来公司提交的合同要素综合办盖章交本人审核',
  '我来整理客户来公司提交的产品需求规划办逐项核对预算',
  '我来整理客户来公司提交的会议要点综合办盖章后寄出原件',
  '我来整理客户来公司提交的产品需求综合办交我签字',
  '我来整理客户来公司提交的产品需求综合办逐项核对金额',
  '我来整理客户来公司提交的需求文档王五另行填写报价单',
  '我来整理客户来公司提交的产品需求王五另行编写测试报告',
  '我来整理客户来公司提交的需求表王五把原件交本人审核',
  '我来整理客户来公司提交的需求确认书王五将原件交我签字',
  '我来整理客户来公司提交的需求文档而王五则核对报价单',
  '我来整理客户来公司提交的需求文档王五还应提交测试报告',
  '我来整理客户来公司提交的需求确认书王五亲自交我签字',
  '我来整理客户来公司提交的需求确认书王五还应亲自交我签字',
  '我来整理客户来公司提交的设备清册还要点检员王五核对设备编号',
  '我来整理客户来公司提交的照片还要素材组王五核对版权',
  '我来整理客户来公司提交的合同要素核对表还得王五填写金额',
  '我来整理客户来公司提交的技术要点分析报告还得王五核对金额',
  '我来整理客户来公司提交的风险要素分析报告还要王五签署',
  '我来整理客户来公司提交的需求表还得王五填写金额',
  '我来整理客户来公司提交的产品需求分析报告还得王五核对金额',
  '我来整理客户来公司提交的需求表王五务必核对金额',
  '我来整理客户来公司提交的需求表还得王五跟我确认',
  '我来整理客户来公司提交的产品需求确认单还要王五签署',
  '我来整理客户来公司提交的产品需求确认单还要王五亲自签名',
  '我来整理客户来公司提交的合同还要王五核对附件上的原始手写签字',
  '我来整理客户来公司提交的合同还要王五复核附件里的财务分析',
  '我来整理客户来公司提交的合同还要王五核对甲方的原始手写签字',
  '我来整理客户来公司提交的合同还要王五复核去年的财务分析',
  '我来整理 Windows 11 项目客户来公司提交的关于 Windows 10 系统的兼容性报告还要王五核对版本号',
  '我来整理 Windows 11 项目客户来公司提交的关于 Windows 10 系统的兼容性报告还要王五核对数据',
  '我来整理客户来公司提交的产品需求分析报告还要王五核对金额',
  '我来整理客户来公司提交的需求表要王五填写金额',
  '我来整理客户来公司提交的需求表要王五跟我确认',
  '我来整理客户来公司提交的合同要王五手写签字',
  '我来整理客户来公司提交的合同要王五做财务分析',
  '我来整理客户来公司提交的合同要王五亲自手写签字',
  '我来整理客户来公司提交的报表要王五做财务分析',
  '我来提交图纸1 项目经理来公司提交的图纸2是关于厂房的设计图',
  '我来提交图纸1 项目经理来公司提交的图纸2是关于厂房的平面图',
  '我来整理客户来公司提交的合同 需要王五核对我的签字',
  '我来整理客户来公司提交的合同 需要王五跟我确认',
  '我来提交图纸1 项目经理来公司提交的图纸1需王五复核尺寸',
  '我来提交图纸1 项目经理来公司提交的图纸1改为图纸1A',
  '我来整理客户来公司提交的合同 需要王五做最后的复核',
  '我来整理客户来公司提交的合同 需要王五复核后交我签字',
  '我来签字 李四来公司盖章的共有两家供应商的合同需王五复核',
  '我来提交图纸1 项目经理来提交的第二份图纸需王五复核',
  '我来提交报价单1 项目经理来公司提交的报价单改为报价单2',
  '我来签字 李四来公司盖章的共有两份合同 甲方的那份王五签字',
  '我来提交图纸1 项目经理来提交的第二张图纸需王五复核',
  '我来提交图纸1 项目经理来公司提交的版本是图纸2 需王五复核',
  '我来提交报价单1 项目经理来公司提交的报价单2须王五复核',
  '我来提交 JPG 1 项目经理来公司提交的 JPG 2需要王五复核',
  '我来提交图纸1 项目经理来公司提交的图纸2需要王五复核',
  '我来签字 李四来公司盖章的共有两家供应商的合同需要王五复核',
  '我来核对双11 公司财务来核对的订单是双12的',
  '我来提交 pdf 1 公司财务来提交的材料是 pdf 2',
  '我来提交 pdf 1 项目经理来提交的材料是 pdf 2',
  '我来提交 PPT 公司财务来提交的共包含三份已盖章的合同',
  '我来整理附件1 公司财务来提交的包括附件2中的发票',
  '我来整理附件1 公司财务来提交的包括去年的发票',
  '我来整理附件1 公司财务来提交的有两家供应商的发票',
  '我来整理附件1 公司财务来提交的包括三份已盖章的合同',
  '我来提交附件1 项目经理来公司提交的正好是附件2',
  '我来提交附件1 项目经理来公司提交的主要是发票',
  '我来提交附件1 项目经理来公司提交的材料是附件2',
  '我来提交附件1 项目经理来公司提交的只剩附件2',
  '我来整理附件1 公司财务来提交的共有两份报告', '我来整理附件1 公司财务来提交的全是发票', '我来整理 PDF 1 项目客户来提交的全是发票', '我来提交 PDF 1 项目客户来提交的有两份报告', '我来提交 PPT 1 项目客户来提交的应该是验收报告', '我来提交附件1 公司客户来提交的有两份报告', '我来提交 PDF 1 项目客户来提交的则包含合同原件', '我来提交附件1 公司财务来提交的为期末财务报告', '我来提交附件1 公司财务来提交的为期初余额表', '我来提交附件1 公司财务来提交的包括附件2', '我来提交 PDF 1 项目客户来提交的只有 PDF 2', '我来提交 PPT 1 项目客户来提交的改为 PPT 2', '我来提交附件1 公司财务来提交的只有附件2', '我来签字 李四来公司时要盖章的为合同', '我来签字 李四来我公司时要做的只是盖章', '我来提交附件1 公司财务来提交的为附件2', '我来提交方案1 项目经理来提交的为方案2', '李四来我公司必须要签字', '我来提交 PPT A 公司来提交的则是预算', '我来核对 PDF A 公司来核对的就是发票', '我来核对 PDF A 公司来签字确认的合同', '李四来我公司要签字', '李四来我公司时必须签字', '我来复核 李四来盖章签字的是合同', '我来盖章 李四来审核确认的是预算', '我来审核合同A 项目经理来签字确认的是合同B', '我来签字 李四来审核确认的是合同', '李四来我公司时要签字', '我来盖章 李四来做的是复核', '李四来我公司时签字盖章', '李四来公司期间签字', '我来核对发票 李四来签字确认的合同', '我来核对发票 李四来提交盖章的合同', '李四来我公司期间去公司签字', '李四来我们公司盖章', '李四来我公司签字', '李四来我们公司签字', '李四来签字', '李四来公司签字', '李四来交接材料', '李四来核算项目预算', '客户来公司期间李四到公司核对项目预算', '李四来公司执行项目计划', '李四来公司跟进合同', '李四来公司处理合同', '李四来公司递交材料', '李四来公司审核项目预算', '我司李四到公司核对星河项目预算', '李四来公司核对项目预算', '我的同事到公司核对项目预算', '李四来复核公司项目预算', '李四到公司核对星河项目预算', '李四到公司核对新一代交换机项目预算', '李四到公司核对元旦上交所发布的上市公司财务报告', '李四到公司整理迭代交付项目计划'])('多处公司或项目不能用其中一个掩盖分派 %s', title => {
  expect(() => replay(title, listed)).toThrow();
});

it.each([' ', '本次', ' 本次 '])('按完整项目标签核对修饰词和空格 %s', modifier => {
  const { summary } = replay('提交 星河 项目' + modifier + '迭代交付计划', { ...friday, sourceId: team.id });
  expect(source(summary)).toBe(team.id);
});

it.each(['李四到公司整理请假期间的考勤记录表', '李四去星河公司核对请假期间的工资'])('明确清单不免除标签与负责人的核实 %s', title => {
  expect(() => replay(title, listed)).toThrow(/负责人/);
});

it.each(['蔚来', '未来'])('登记公司 %s 的末字不充当分派动词', name => {
  const config = { ...sources, mappings: [{ ...project, name, kind: 'company' }] };
  const title = name + '公司核对发票';
  expect(source(replay(title, { config, due: tomorrow, sourceId: team.id }).summary, '', config)).toBe(team.id);
  expect(source(replay(title, { ...listed, config }).summary, personal.name, config)).toBe(personal.id);
  expect(() => replay(name + '公司李四来签字', { ...listed, config })).toThrow(/负责人/);
});

it.each(['现代交通', '北京现代交通', '中国现代交通'])('项目全名中的 %s 不会触发代交指令', name => {
  const config = { ...sources, mappings: [{ ...project, name }] };
  const { summary } = replay('提交 ' + name + ' 项目方案', { ...friday, sourceId: team.id, config });
  expect(source(summary, '', config)).toBe(team.id);
});

it('他人代交不因项目名称豁免', () => {
  expect(() => replay('李四代交合同')).toThrow(/负责人/);
});

it('期限后的面试是任务正文', () => {
  expect(replay('面试候选人', { ...friday, prefix: '周五前 ' })).toMatchObject({ summary: '面试候选人', due: tomorrow });
});

it.each(['申请报销', '提交报销申请', '检查写入权限', '加入读书会', '整理客户清单', '寄出合同', '打印合同', '排查路由故障', '核对转让合同', '提交去年财报', '整理交付清单'])('在有无日期时保留完整标题 %s', title => {
  expect(replay(title)).toEqual({ action: 'task_create', selector: '', timeZone: zone, summary: title });
  expect(source(title)).toBe(personal.id);
  expect(replay(title, friday)).toMatchObject({ summary: title, due: tomorrow });
});

it('公司与项目映射按全名核对，不能用已知名称的子串代替', () => {
  const config = { ...sources, mappings: [project, { ...project, kind: 'company', sourceId: personal.id }] };
  expect(source('星河项目整理周报', '', config)).toBe(team.id);
  expect(source('星河公司整理周报', '', config)).toBe(personal.id);
  for (const summary of ['新星河项目整理周报', '新星河项 目整理周报', '新星河公司整理周报', '星河项目和新星河项目整理周报']) {
    expect(() => source(summary, '', config)).toThrow();
  }
  expect(() => source('整理周报', '星河', config)).toThrow();
  expect(() => source('星河公司整理周报', '星河项目', config)).toThrow();
  expect(() => source('新星河项目整理周报', '星河项目', config)).toThrow();
});

it.each(['里', '中'])('末字“%s”可能属于名称，按完整登记与省略方位词两种解释核对', suffix => {
  const name = '研发' + suffix;
  const config = { ...sources, entries: [personal, { ...team, name }] };
  expect(replay('整理周报', { selector: name, sourceId: team.id, config }).selector).toBe(name);
  expect(source('整理周报', name, config)).toBe(team.id);
  expect(source('整理周报', name, { ...sources, entries: [personal, { ...team, name: '研发' }] })).toBe(team.id);
  expect(() => source('整理周报', name, { ...sources, entries: [{ ...personal, name: '研发' }, { ...team, name }] })).toThrow();
});

it.each(['飞书', '企微', '企业微信'])('平台词“%s”不可被另一平台的清单名替代', word => {
  const [right, wrong] = word === '飞书' ? [personal, team] : [team, personal];
  expect(source('整理周报', word)).toBe(right.id);
  const other = { ...wrong, name: word };
  expect(() => source('整理周报', word, { ...sources, entries: [other] })).toThrow();
  expect(() => source('整理周报', word, { ...sources, entries: [right, other] })).toThrow();
});

it('清单名称同名、与另一来源 ID 或项目映射冲突时，不能按顺序或可写性选中', () => {
  for (const name of ['研发清单', 'team', '星河', '星河项目']) {
    const entries = [{ ...personal, name, enabled: false }, team];
    expect(() => source('整理周报', name, { ...sources, entries })).toThrow();
  }
  expect(() => source('企微研发清单整理周报', personal.name)).toThrow();
  expect(() => replay('整理周报', { selector: '  ' })).toThrow();
});

it('仅微信变更可在动作前给出交办编号，选择器保留正文选项', () => {
  const now = new Date('2026-12-10T15:59:59Z'), zone = 'Asia/Shanghai';
  const prefix = '交办编号：pa24-work-tasks-a1，';
  const update = prefix + '把第2条截止改到明天';
  expect(todoInstruction('task_update', update, now, zone, 'weixin')).toMatchObject({ selector: '2', due: '2026-12-11' });
  expect(todoInstruction('task_complete', prefix + '标记完成', now, zone, 'weixin')).toMatchObject({ selector: '' });
  expect(() => todoInstruction('task_create', prefix + '记个待办：看报告', now, zone, 'weixin')).toThrow();
  expect(() => todoInstruction('task_update', update, now, zone, 'feishu')).toThrow();
});
