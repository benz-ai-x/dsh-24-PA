import { expect, it } from 'vitest';
import { todoInstruction, todoSource } from '../../lib/todo-instruction.js';

const personal = { domain: 'todo', id: 'personal', name: '个人清单', platform: 'feishu', resourceId: 'home', access: 'readwrite', enabled: true };
const team = { ...personal, id: 'team', name: '研发清单', resourceId: 'work', platform: 'wecom' };
const project = { domain: 'todo', kind: 'project', name: '星河', sourceId: team.id };
const sources = { entries: [personal, team], defaults: { todo: personal.id }, mappings: [project] };

const parse = (quote, date = '2026-12-10T15:59:59Z', zone = 'Asia/Shanghai') =>
  todoInstruction('task_create', quote, new Date(date), zone);
const source = (quote, config = sources) => todoSource(config, parse(quote));

it.each([
  ['2026-12-10T15:59:59Z', 'Asia/Shanghai', '2026-12-11'],
  ['2026-12-10T16:00:00Z', 'America/Los_Angeles', '2026-12-11'],
  ['2026-12-11T16:00:00Z', 'Asia/Shanghai', '2026-12-18'],
  ['2026-12-27T16:00:00Z', 'Asia/Shanghai', '2027-01-01'],
])('按工作区收到消息时的日期解释周五前，只设置日期 %s %s', (date, zone, due) => {
  expect(parse('记个待办：周五前交年报', date, zone)).toEqual({
    action: 'task_create', timeZone: zone, selector: '', summary: '交年报', due,
  });
});

it('工作区已是周五时先问明确日期，不猜今天或下周', () => {
  expect(() => parse('记个待办：周五前交年报', '2026-12-10T16:00:00Z')).toThrow(/周五/);
});

it('解析截止后再核对完整的项目名称，明确清单优先于标题主题', () => {
  const config = { ...sources, mappings: [{ ...project, name: 'A' }] };
  const quote = '记个待办：周五前提交 A 项目方案';
  expect(parse(quote)).toMatchObject({ summary: '提交 A 项目方案', due: '2026-12-11' });
  expect(source(quote, config)).toBe(team.id);
  expect(source('记个待办：周五前提交A项目方案', config)).toBe(team.id);
  expect(() => source('记个待办：提交新A项目方案', config)).toThrow();
  expect(source('在个人清单' + quote, config)).toBe(personal.id);
});

it('标题内的资料与文档不等于转述，不隐含截止时间', () => {
  expect(parse('记个待办：整理文档')).toMatchObject({ summary: '整理文档' });
  expect(parse('记个待办：整理资料')).not.toHaveProperty('due');
  expect(parse('记个待办：整理周报，截止到明天 10:30')).toMatchObject({ due: '2026-12-11T02:30:00Z' });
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
  expect(() => parse('记个待办：' + title)).toThrow();
});

it.each(['核对元旦上交所最新发布的休市时间表', '核对元旦上交所A股休市时间表', '核对元旦上交所发布的休市时间表', '我来复核请假期间的考勤记录表', '我核算春节送礼预算', '整理迭代交付计划', '核对新一代交换机型号', '核对元旦上交所休市时间表', '核对请假期间的工资明细表', '整理请假期间的考勤记录表', '提交春节送礼预算', '提交元旦写作活动方案', '检查无线路由器配置', '提交请假表', '提交春节活动策划书', '更新路由器密码', '提交请假审批表', '春节预算', '提交国庆活动策划书', '核对请假期间的工资', '填写出差事由表', '核对退货理由明细', '提交春节促销方案', '提交国庆假期值班表', '提交春节采购预算', '核对退货理由', '填报出差事由', '提交春节预算', '提交国庆活动方案'])('明确截止与正文主题分开处理 %s', title => {
  const quote = '在个人清单记个待办：' + title + '，明天截止';
  expect(parse(quote)).toMatchObject({ summary: title, due: '2026-12-11' });
  expect(source(quote)).toBe(personal.id);
});
it.each(['我来准备元旦上交所在部门的考勤表', '星河项目我准备元旦上交所欠的材料', '李四来复核迭代交付计划', '李四代交换机申请表', '李四帮忙核对新一代交换机型号', '我准备元旦上交所有材料', '我准备元旦上交所需材料', '李四来复核请假期间的考勤记录表', '李四帮忙核对请假期间的工资明细表', '仅能元旦送礼品', '李四元旦送礼品', '只准元旦送礼品', '仅允许元旦写作文初稿', '李四来更新路由器密码', '李四代为提交请假表', '只能元旦上交策划书', '限定元旦上交策划书', '须元旦上交策划书', '请假期间值班的李四提交日报', '请假期间李四代我提交日报', '最晚元旦交报告', '仅限元旦交报告', '最晚春节交报告', '国庆活动线路由李四规划', '这条线路由李四处理', '请假日值班的李四提交日报', '国庆提交方案', '提交春节期间交付的方案', '这条线路 由李四处理', '请假期值班的李四提交日报', '国庆当天提交方案', '元旦当天交年报'])('额外截止不掩盖有歧义的分派或日期 %s', title => {
  expect(() => parse('在个人清单记个待办：' + title + '，明天截止')).toThrow();
});

it.each(['整理请假期间的考勤记录表', '提交春节送礼预算'])('项目标签之后仍按个人动作核实 %s', title => {
  expect(source('记个待办：星河项目' + title + '，明天截止')).toBe(team.id);
});

it.each(['我来整理客户来公司提交的包含报价单的材料', '我来整理客户来公司提交的有数字签名的合同', '我来整理客户来公司提交的包含所有附件的合同原件', '我来提交 Windows 11 项目客户来公司盖章后的合同', '我来整理双11 项目客户来公司提交的验收单', '我来打印 Windows 11 项目客户来公司提交的材料', '我来整理客户来公司提交的为期数月的合同', '我来整理客户来公司提交的包括所有附件在内的合同原件', '我来整理客户来公司提交的包括验收报告在内的材料', '我来整理双11 项目客户代表来公司提交的材料', '我来整理双11 项目经理来公司提交的报告', '我来整理客户来公司提交的只有一页的合同', '我来整理 Windows 11 项目客户来公司提交的合同原件', '我来整理 Windows 11 项目客户来公司提交的验收报告', '我来整理客户来公司提交的为期多年的合同', '我来整理客户来公司提交的为民服务申请表', '我来整理 Windows 11 项目客户来公司提交的材料', '我来整理 Office 365 项目客户来公司提交的材料', '我来整理双11 项目客户来公司提交的材料', '我来整理客户到公司时需要提交的材料', '我来准备客户来公司时要签字的合同', '我来准备客户来公司期间需填写的表格', '我来整理客户到公司时审核确认过的材料', '我来整理 A 项目客户来公司提交的材料', '我来整理 A 客户到公司提交的材料', '我来整理客户来公司盖章签字的合同', '我来整理客户到公司审核确认的材料', '李四来我公司期间我本人去公司签字', '我来整理客户到我公司签字后的材料', '我来整理客户来我公司签字确认过的材料', '我本人会去我们公司签字', '我来整理客户来公司签字确认的材料', '我来整理客户来签字确认的文件', '我来整理客户来签字盖章的文件', '客户来公司期间我本人来核算项目预算', '客户到公司期间我来核算项目预算', '客户到公司时我来交接材料', '我来核对往来交易记录', '我来整理客户来交接的材料', '客户来公司期间我本人到公司核对项目预算', '我来处理客户到公司递交的材料', '我来整理客户到公司办理的手续', '我来公司整理客户到公司提交的材料', '我来整理客户到公司打印好的材料', '我整理客户到公司交付的材料', '我来整理客户到公司交接的材料', '星河项目我来整理客户到公司交付的材料', '我整理客户到公司提交的材料', '星河项目我来整理客户到公司提交的材料', '我本人到公司复核项目预算', '整理客户到公司提交的材料', '我来复核公司预算', '我来复核星河项目预算', '我到公司核对新一代交换机项目预算', '星河项目我来复核迭代交付给公司的方案', '星河项目我来复核元旦上交所发布的上市公司财务报告', 'A项目我来核对请假期间的考勤表'])('显式本人动作不因正文提及公司而丢失 %s', title => {
  expect(source('在个人清单记个待办：' + title + '，明天截止')).toBe(personal.id);
});

it('显式清单和项目代码后的本人原话不依赖项目映射', () => {
  expect(source('在个人清单记个待办：A项目我来复核请假期间的考勤表，明天截止')).toBe(personal.id);
});

it.each(['我来整理附件1 公司财务来提交的共有两份报告', '我来整理附件1 公司财务来提交的全是发票', '我来整理 PDF 1 项目客户来提交的全是发票', '我来提交 PDF 1 项目客户来提交的有两份报告', '我来提交 PPT 1 项目客户来提交的应该是验收报告', '我来提交附件1 公司客户来提交的有两份报告', '我来提交 PDF 1 项目客户来提交的则包含合同原件', '我来提交附件1 公司财务来提交的为期末财务报告', '我来提交附件1 公司财务来提交的为期初余额表', '我来提交附件1 公司财务来提交的包括附件2', '我来提交 PDF 1 项目客户来提交的只有 PDF 2', '我来提交 PPT 1 项目客户来提交的改为 PPT 2', '我来提交附件1 公司财务来提交的只有附件2', '我来签字 李四来公司时要盖章的为合同', '我来签字 李四来我公司时要做的只是盖章', '我来提交附件1 公司财务来提交的为附件2', '我来提交方案1 项目经理来提交的为方案2', '李四来我公司必须要签字', '我来提交 PPT A 公司来提交的则是预算', '我来核对 PDF A 公司来核对的就是发票', '我来核对 PDF A 公司来签字确认的合同', '李四来我公司要签字', '李四来我公司时必须签字', '我来复核 李四来盖章签字的是合同', '我来盖章 李四来审核确认的是预算', '我来审核合同A 项目经理来签字确认的是合同B', '我来签字 李四来审核确认的是合同', '李四来我公司时要签字', '我来盖章 李四来做的是复核', '李四来我公司时签字盖章', '李四来公司期间签字', '我来核对发票 李四来签字确认的合同', '我来核对发票 李四来提交盖章的合同', '李四来我公司期间去公司签字', '李四来我们公司盖章', '李四来我公司签字', '李四来我们公司签字', '李四来签字', '李四来公司签字', '李四来交接材料', '李四来核算项目预算', '客户来公司期间李四到公司核对项目预算', '李四来公司执行项目计划', '李四来公司跟进合同', '李四来公司处理合同', '李四来公司递交材料', '李四来公司审核项目预算', '我司李四到公司核对星河项目预算', '李四来公司核对项目预算', '我的同事到公司核对项目预算', '李四来复核公司项目预算', '李四到公司核对星河项目预算', '李四到公司核对新一代交换机项目预算', '李四到公司核对元旦上交所发布的上市公司财务报告', '李四到公司整理迭代交付项目计划'])('多处公司或项目不能用其中一个掩盖分派 %s', title => {
  expect(() => source('在个人清单记个待办：' + title + '，明天截止')).toThrow();
});

it.each([' ', '本次', ' 本次 '])('按完整项目标签核对修饰词和空格 %s', modifier => {
  expect(source('记个待办：周五前提交 星河 项目' + modifier + '迭代交付计划')).toBe(team.id);
});

it.each(['李四到公司整理请假期间的考勤记录表', '李四去星河公司核对请假期间的工资'])('明确清单不免除标签与负责人的核实 %s', title => {
  expect(() => source('在个人清单记个待办：' + title + '，明天截止')).toThrow(/负责人/);
});

it.each(['蔚来', '未来'])('登记公司 %s 的末字不充当分派动词', name => {
  const config = { ...sources, mappings: [{ ...project, name, kind: 'company' }] };
  const quote = '记个待办：' + name + '公司核对发票，明天截止';
  expect(source(quote, config)).toBe(team.id);
  expect(source('在个人清单' + quote, config)).toBe(personal.id);
  expect(() => source('在个人清单记个待办：' + name + '公司李四来签字，明天截止', config)).toThrow(/负责人/);
});

it.each(['现代交通', '北京现代交通', '中国现代交通'])('项目全名中的 %s 不会触发代交指令', name => {
  const config = { ...sources, mappings: [{ ...project, name }] };
  expect(source('记个待办：周五前提交 ' + name + ' 项目方案', config)).toBe(team.id);
  expect(() => parse('记个待办：李四代交合同')).toThrow(/负责人/);
});

it('期限后的面试是任务正文', () => {
  expect(parse('记个待办：周五前 面试候选人')).toMatchObject({ summary: '面试候选人', due: '2026-12-11' });
});

it.each(['申请报销', '提交报销申请', '检查写入权限', '加入读书会', '整理客户清单', '寄出合同', '打印合同', '排查路由故障', '核对转让合同', '提交去年财报', '整理交付清单'])('在有无日期时保留完整标题 %s', title => {
  const quote = '记个待办：' + title;
  expect(parse(quote)).toMatchObject({ summary: title });
  expect(parse(quote)).not.toHaveProperty('due');
  expect(source(quote)).toBe(personal.id);
  expect(parse('记个待办：周五前' + title)).toMatchObject({ summary: title, due: '2026-12-11' });
});

it('公司与项目映射按全名核对，不能用已知名称的子串代替', () => {
  const config = { ...sources, mappings: [project, { ...project, kind: 'company', sourceId: personal.id }] };
  expect(source('记个待办：星河项目整理周报', config)).toBe(team.id);
  expect(source('记个待办：星河公司整理周报', config)).toBe(personal.id);
  for (const summary of ['新星河项目整理周报', '新星河项 目整理周报', '新星河公司整理周报', '星河项目和新星河项目整理周报']) {
    expect(() => source('记个待办：' + summary, config)).toThrow();
  }
  expect(() => source('在星河记个待办：整理周报', config)).toThrow();
  expect(() => source('在星河项目记个待办：星河公司整理周报', config)).toThrow();
  expect(() => source('在星河项目记个待办：新星河项目整理周报', config)).toThrow();
});

it.each(['里', '中'])('末字“%s”可能属于名称，按完整登记与省略方位词两种解释核对', suffix => {
  const name = '研发' + suffix;
  const quote = '在' + name + '记个待办：整理周报';
  expect(parse(quote).selector).toBe(name);
  expect(source(quote, { ...sources, entries: [personal, { ...team, name }] })).toBe(team.id);
  expect(source(quote, { ...sources, entries: [personal, { ...team, name: '研发' }] })).toBe(team.id);
  expect(() => source(quote, { ...sources, entries: [{ ...personal, name: '研发' }, { ...team, name }] })).toThrow();
});

it.each(['飞书', '企微', '企业微信'])('平台词“%s”不可被另一平台的清单名替代', word => {
  const quote = '在' + word + '记个待办：整理周报';
  const [right, wrong] = word === '飞书' ? [personal, team] : [team, personal];
  expect(source(quote)).toBe(right.id);
  const other = { ...wrong, name: word };
  expect(() => source(quote, { ...sources, entries: [other] })).toThrow();
  expect(() => source(quote, { ...sources, entries: [right, other] })).toThrow();
});

it('清单名称同名、与另一来源 ID 或项目映射冲突时，不能按顺序或可写性选中', () => {
  for (const name of ['研发清单', 'team', '星河', '星河项目']) {
    const entries = [{ ...personal, name, enabled: false }, team];
    expect(() => source('在' + name + '记个待办：整理周报', { ...sources, entries })).toThrow();
  }
  expect(() => source('在个人清单记个待办：企微研发清单整理周报')).toThrow();
  expect(() => source('在  记个待办：整理周报')).toThrow();
});
