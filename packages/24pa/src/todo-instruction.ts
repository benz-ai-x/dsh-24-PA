import { isDeepStrictEqual } from 'node:util';
import { Temporal } from '@js-temporal/polyfill';
import { localDay } from './calendar-time.js';
import { selectSource, type SourceConfiguration } from './source-config.js';
import type { TodoReference } from './todo-reference.js';
import { assertWriteConsent } from './write-consent.js';
import { todoPlatform } from './todo-selector.js';

export type TodoActor = { subject: string } | { verb: string };
export interface TodoObjectEvidence { text: string; head: string; attribute?: string }

export interface TodoInstruction {
  action: 'task_create' | 'task_update' | 'task_complete';
  timeZone: string;
  selector: string;
  /** Earlier grants have no intent and must keep their original verification. */
  intent?: 'create_self';
  actor?: TodoActor;
  /** Only new grants retain the independent reading of the performer. */
  reviewedPerformer?: 'owner' | 'implicit';
  reviewedObject?: TodoObjectEvidence;
  summary?: string;
  due?: string;
  effect?: 'whole' | 'self';
  evidence?: TodoChangeEvidence;
}

export type TodoChangeEvidence =
  | { action: 'task_update'; selector: string; deadline: string }
  | { action: 'task_complete'; selector: string; effect?: 'whole' | 'self' };

function clarify(): never {
  throw new Error('请明确一条待办、来源和要做的修改。改截止或标记完成时请引用原列表或办理结果。');
}

function deadline(words: string, at: Date, zone: string) {
  const date = /^(今天|明天|后天|\d{4}-\d{2}-\d{2})(?:\s*(\d{2}:\d{2}))?$/u.exec(words);
  if (!date) return clarify();
  const offset = ['今天', '明天', '后天'].indexOf(date[1]!);
  const day = offset < 0 ? Temporal.PlainDate.from(date[1]!).toString() : localDay(at, zone, offset).date;
  if (!date[2]) return day;
  return Temporal.PlainDateTime.from(day + 'T' + date[2]).toZonedDateTime(zone, { disambiguation: 'reject' }).toInstant().toString();
}

// Only a leading first-person subject can make 来 refer to the owner.
function ownerSubject(clause: string) {
  return /^(?:我本人|我自己|我|本人|自己)(?:来|到公司|去公司)?/u.exec(clause)?.[0];
}

// Propose only a whole label, never a suffix. Source resolution verifies it.
function topicLabel(title: string, forAction = false) {
  const qualifiers = [...title.matchAll(/项目|公司/gu)];
  const qualifier = qualifiers[0];
  if (!qualifier) return;
  // A second 公司 inside an explicitly personal action is part of its
  // object. It still cannot choose a destination without an explicit list.
  if (qualifiers.length > 1 && !(forAction && ownerSubject(title.slice(qualifier.index + qualifier[0].length).trim()))) return;
  const prefix = title.slice(0, qualifier.index).trim();
  const name = prefix.replace(/^提交\s*/u, '');
  const kind = qualifier[0] === '项目' ? 'project' : 'company';
  const end = qualifier.index + qualifier[0].length;
  return { prefix, name, kind, start: qualifier.index, end, text: title.slice(0, end).normalize('NFKC') };
}

type TopicLabel = ReturnType<typeof topicLabel>;

function actionScope(title: string, qualified: TopicLabel) {
  const compact = title.replace(/\s+/gu, '');
  const candidate = qualified?.text.replace(/\s+/gu, '');
  // In 我来复核公司预算 the subject and action precede 公司.
  const label = candidate && compact.startsWith(candidate) && !ownerSubject(compact)?.endsWith('来') ? candidate : '';
  return { compact, label, clause: compact.slice(label.length) };
}

// Use the same verbs for personal instructions and the two sides of
// an actor clause. “整理客户到公司提交的材料” describes the material.
const sharedVerb = /^(?:写|做|整理|提交|完成|更新|核对|复核|填写|修改|检查|上交|汇总|打印|确认|审核)/u;
const otherTaskVerb = /^(?:核算|收集|查看|查阅|核实|校验|比对|排查|对比|分析|查证|查询|编制|准备|完善|编辑|制定|制作|撰写|编写|起草|统计|复查|计算|申报|报送|校对|归档|编排|导出|下载|上传|交)/u;

function taskVerb(text: string) {
  return sharedVerb.exec(text)?.[0] ?? otherTaskVerb.exec(text)?.[0];
}

function clauseVerb(text: string) {
  return /^(?:交付|交接|办理|办|处理|执行|递交|规划|跟进|签字|盖章)/u.exec(text)?.[0] ?? taskVerb(text);
}

const companyVisit = /(?:到|去|来)(?:我|我们|本|咱们|贵)?公司/u;
const visitAdverb = /(?:期间|时|之际)/u;
const visitTime = new RegExp('^(.*)' + companyVisit.source + visitAdverb.source, 'u');
const duringVisit = new RegExp('^' + visitAdverb.source, 'u');
const visitMarker = new RegExp(companyVisit.source + '|来', 'gu');

function visitSubject(before: string, label: string) {
  // A prior visit can be the time clause, with its own separate actor.
  const time = visitTime.exec(before);
  const current = time ? before.slice(time[0].length) : before;
  if (!current && time) {
    // When a time clause names someone, a following omitted subject
    // cannot silently reset the task to the owner.
    const previous = time[1]!;
    return { kind: previous && previous === ownerSubject(previous) ? 'owner' : 'uncertain', action: '' };
  }
  const actor = label && current.startsWith(label) ? current.slice(label.length) : current;
  const owner = ownerSubject(actor) ?? '';
  const action = actor.slice(owner.length).replace(/^公司/u, word => owner.endsWith('来') ? '' : word);
  const explicitlySelf = owner && /^(?:会|将|要|将会)?$/u.test(actor.slice(owner.length));
  const kind = !actor ? 'omitted' : explicitlySelf ? 'owner' : 'other';
  return { kind, action };
}

function personalAction(prefix: string, qualified: TopicLabel) {
  const { clause } = actionScope(prefix, qualified);
  const action = clause.slice(ownerSubject(clause)?.length ?? 0);
  const verb = taskVerb(action);
  return !!verb && /^(?:一下|好|相关的?)?$/u.test(action.slice(verb.length));
}

// A marker inside a noun is content only when the surrounding phrase
// supports that reading. In particular 线路+由 and 一事+由 introduce actors.
function contentMarker(left: string, right: string, qualified: TopicLabel) {
  if (/路由$/u.test(left) && /^器(?:密码|配置|设置|日志|故障|参数|地址|信息|网络|问题|异常|型号|版本|固件|清单|说明书|管理页面|的)*$/u.test(right)) return true;
  if (/(?:线路|道路|公路|铁路|电路|思路|一事|件事|此事)由$/u.test(left)) return false;
  if (/(?:理由|事由|缘由|原由|自由)$/u.test(left)) return /^(?:表格?|明细|详情|清单|记录|材料|报告|证明|汇总|分析|书|栏|单|字段)?$/u.test(right);
  if (/路由$/u.test(left)) return /^(?:器|表|配置|策略|规则|协议|故障|信息|设置|日志|问题|方案|地址|网络|参数|异常|的)*$/u.test(right);
  if (/请$/u.test(left) && /^假/u.test(right)) {
    // 期间 can introduce a second clause, so only accept a complete noun phrase.
    if (right.startsWith('假期间')) return (left === '请' || personalAction(left.slice(0, -1), qualified)) && /^假期间的?(?:工资|薪资|薪酬|考勤|补贴|福利|待遇|社保|费用|出勤|工作交接)(?:记录|明细)?(?:表|单|报表)?$/u.test(right);
    return /^假(?:单|条|申请|记录|流程|手续|原因|制度|时间|天数|证明|$)/u.test(right)
      || /^假(?:审批|登记|统计|申请|备案|汇总|考勤|记录)?表(?:格)?$/u.test(right);
  }
  return /(?:转让|申请)$/u.test(left) || (/请$/u.test(left) && /^(?:款|求)/u.test(right));
}

const ownReview = /(?:本人|我)(?:复核|审核|审阅|签字|签名|确认)/u;
const personalReview = new RegExp('^供?' + ownReview.source
  + '(?:的(?:合同|文件|协议|材料|资料|文档|报告|表格|原件|复印件)(?:原件|副本|复印件)?)?$', 'u');
const reviewPurpose = new RegExp('^(?:供|交)' + ownReview.source + '$', 'u');
const reviewEnding = new RegExp(ownReview.source + '$', 'u');

// Parse at most one activity before the material. After 文档 or 文件
// only a complete subordinate noun can extend the title. In particular
// 编辑 followed by another action may denote a person.
function documentNameLength(clause: string) {
  const type = /^(?:交付|交接|跟进|变更处理|变更跟进|处理)/u.exec(clause)?.[0] ?? '';
  const description = /^(?:综合|分类|逐项|变更|调研|调查|记录|差异|影响|优先级|规格|登记)*/u;
  const prefix = type.length + description.exec(clause.slice(type.length))![0].length;
  const activity = taskVerb(clause.slice(prefix)) ?? '';
  if (activity === '交') return 0;
  const afterActivity = prefix + activity.length;
  const pos = afterActivity + description.exec(clause.slice(afterActivity))![0].length;
  const head = /^(?:报告|规范|(?:文档|文件)(?:编写规范|审核记录表|交接单|交付确认单)?|表[格单]?|单|书)(?:的?(?:附件|原件|复印件|正本|副本)|[vV]\d+(?:\.\d+)*)?/u.exec(clause.slice(pos));
  return head ? pos + head[0].length : 0;
}

function materialSuffix(title: string, clause: string) {
  const nameLength = /^(?:原件|摘要)$/u.test(title) ? title.length : documentNameLength(title);
  const rest = clause.slice(nameLength);
  return !rest || reviewPurpose.test(rest);
}

// Inspect the whole required action, including any 的 inside its object.
// A verb can also be the material itself (年度财务分析, 手写签字).
function singleMaterial(phrase: string, raw: string, qualifier: string) {
  const end = phrase.slice(phrase.lastIndexOf('的') + 1);
  if (!end) return false;
  // A new requirement or a separate clause can name its own actor.
  // Neither a conjunction inside it nor a final 我 cancels that actor.
  for (const boundary of raw.matchAll(/(?:需[求要]?|须|应当|务必|要求(?!书|的)|(?<![主重次纪摘必简概])要(?!求)[素点]?|(?<=\p{Script=Han})\s+(?=\p{Script=Han}))/gu)) {
    const tail = raw.slice(boundary.index + boundary[0].length);
    const clause = tail.replace(/\s+/gu, '');
    const document = boundary[0] === '需求'
      || (/^要[素点]$/u.test(boundary[0]) && !raw.slice(0, boundary.index).endsWith('还'));
    if (document) {
      // Never fall back to a verb guess when the complete material
      // cannot be identified. A further actor may use an unknown verb.
      // A space may introduce a new subject. The optional purpose is
      // checked separately and must account for all remaining words.
      const title = tail.split(/\s+/u, 1)[0]!;
      if (!materialSuffix(title, clause)) return false;
      continue;
    }
    // A new clause can require an action outside our verb vocabulary.
    // A later noun or a recognised purpose cannot validate its subject.
    if (boundary[0] === '须' && tail === '知' && !raw.slice(0, boundary.index).endsWith('必')) continue;
    if (!personalReview.test(clause)) return false;
  }
  // A bare second subject and predicate may have no modal word.
  // Preserve unambiguous noun compounds and an explicit purpose for self.
  if (!reviewEnding.test(end) && !/^(?:(?:年|季|月)度)?财务分析$|^(?:原始)?手写签字$/u.test(end)) {
    for (let start = 1; start < end.length; start++) {
      const tail = end.slice(start);
      if (clauseVerb(tail) === tail || tail === '批准') return false;
    }
  }
  // Only a serial identifying the material itself can conflict with the
  // qualifier. A report about an earlier product version can describe it.
  const serial = /^(.+?)([0-9]+)$/u.exec(qualifier.toLowerCase());
  if (serial) {
    const identity = phrase.toLowerCase();
    for (const match of identity.matchAll(/\d+/gu)) {
      const prefix = identity.slice(0, match.index);
      if (prefix.endsWith('关于' + serial[1]) && /^\p{Script=Han}*的/u.test(identity.slice(match.index + match[0].length))) continue;
      if (match[0] !== serial[2] && prefix.endsWith(serial[1]!)) return false;
    }
  }
  return !/(?:是|改为|改成|变为|只剩)[a-zA-Z\p{Script=Han}]*\d+[a-zA-Z0-9_-]*$/u.test(end);
}

const responsibility = /代我|替我|帮我|负责|经办|处理人|执行人|责任人|承担/u;
const assignmentMarkers = /[由让请]/gu;
const segmenter = new Intl.Segmenter('zh', { granularity: 'word' });

function hasAssignment(title: string, qualified: TopicLabel) {
  const { compact, label, clause } = actionScope(title, qualified);
  // A duty can be addressed to a person without a visit or a separator.
  // Its subject is the whole prefix, not a later purpose such as 供我审核.
  if (/另派|改派|委派/u.test(compact)) return true;
  const sentence = ownerSubject(compact) ? compact : clause;
  for (const duty of sentence.matchAll(/务必|必须|应当|应该|须(?!知$)|(?<!所)需(?!求)要?|要求(?!书|的|$)|(?<![主重次纪摘必简概])要(?!求)[素点件]?/gu)) {
    const before = sentence.slice(0, duty.index);
    if (duty[0] === '要求') return true;
    if (ownerSubject(sentence) === before) continue;
    if (/^要[素点件]$/u.test(duty[0])) {
      // 要点 can straddle the subject and its predicate (王五要点名).
      // Match the noun on both sides. A verb prefix can be a job
      // title (检查员), or belong to an earlier, separate action.
      const prefix = before + duty[0];
      const noun = /(?:会议|技术|工作|谈话|讨论|汇报|培训|项目)要点$|(?:合同|风险|技术|生产|项目)要素$|(?:申请|审批|备案|办理)要件$/u.exec(prefix);
      if (!noun) return true;
      const owner = ownerSubject(prefix);
      const actionWithProject = prefix.slice(owner?.length ?? 0, noun.index)
        .replace(/(?:客户|供应商|合作方)(?:(?:来|到|去)公司)?提交的$/u, '');
      // A versioned project can qualify the object of a personal
      // action. Its code cannot serve as confirmation of the actor.
      // Read one name and one serial from the original words so
      // neither a preceding attachment nor a second code can join it.
      const project = owner && /[A-Za-z]+\s*\d+\s*项目/u.exec(title)?.[0].replace(/\s+/gu, '');
      const action = project && actionWithProject.endsWith(project)
        ? actionWithProject.slice(0, -project.length) : actionWithProject;
      if (action !== '记录' && clauseVerb(action) !== action) return true;
      const suffix = sentence.slice(prefix.length);
      if (materialSuffix(suffix, suffix)) continue;
      return true;
    }
    const after = sentence.slice(duty.index + duty[0].length);
    // A visiting person's time clause is checked with its subject below.
    if (visitTime.exec(before)?.[0] === before && clauseVerb(after)) continue;
    if (before.endsWith('的') && /^(?:本人|我)/u.test(after) && personalReview.test(after)) continue;
    return true;
  }
  if (/代为|代替|代写|代做/u.test(compact)) return true;
  for (const marker of compact.matchAll(visitMarker)) {
    // For 蔚来公司 the last character of the registered name and 公司
    // form the apparent visit. Unregistered labels are rechecked at source selection.
    if (qualified?.kind === 'company' && marker.index + marker[0].length === label.length) continue;
    const before = compact.slice(0, marker.index);
    const rest = compact.slice(marker.index + marker[0].length);
    // Time and modality qualify the predicate. Neither supplies an actor
    // or rules out a description like 客户来公司时要签字的合同.
    const predicate = marker[0] === '来' ? rest : rest.replace(duringVisit, '');
    const inner = predicate.replace(/^(?:需要|将会|还要|务必|必须|要|应当|应该|须|需|得|会|将)+/u, '');
    if (marker[0] === '来' && before.endsWith('往') && inner.startsWith('交易')) continue;
    const subject = visitSubject(before, label);
    if (subject.kind === 'owner' || (subject.kind === 'omitted' && marker[0] !== '来')) continue;
    const verb = clauseVerb(inner);
    if (!verb) continue;
    // The whole predicate before 的 modifies the material. Do not split
    // 交付、交接 or result complements such as 打印好 after their first verb.
    const tail = inner.slice(verb.length);
    const result = /^(?:好|好后|完|过|完成|完毕|出来|成功|通过|完后)?的./u.test(tail);
    const signed = (verb === '签字' || verb === '盖章') && /^(?:确认|签字|盖章)?(?:过|后)?的./u.test(tail);
    const reviewed = verb === '审核' && /^确认过?的./u.test(tail);
    const outer = clauseVerb(subject.action);
    // Test the boundary after the complete predicate, including complements.
    const objectClause = tail.slice(tail.indexOf('的') + 1);
    // An attribution can have its own modifier, e.g. 包含报价单的材料.
    // Otherwise a copula or count after 的 starts a separate assertion.
    const modifier = /^(?:共(?:有|包含|包括)[0-9一二三四五六七八九十几多半两]+[^的]+|为期[0-9一二三四五六七八九十几数多半两]+个?(?:年|月|周|天)|(?:只|仅)?有[0-9一二三四五六七八九十几多半两]+页|(?:有(?![0-9一二三四五六七八九十几数多半两]+(?:份|个|件|张|本|项))|包括|包含).+)的./u;
    const independent = /^(?:则|就|却|也|才|又|还|都|全|共|仍|只|仅|正|应当|应该|应|必须|需要|将)*(?:是|为(?!民服务)|改为|改成|变为|只有|仅有|包括|包含|有(?=[0-9一二三四五六七八九十几数多半两]))/u;
    if (!outer || !(result || signed || reviewed) || (independent.test(objectClause) && !modifier.test(objectClause))) return true;
    // Do not merge the end of an object and the next actor across a space.
    const characters = [...title.matchAll(/\S/g)];
    const rawBefore = title.slice(0, characters[marker.index]?.index);
    const rawObject = title.slice(characters[compact.length - objectClause.length]?.index);
    const words = rawBefore.trim().split(/\s+/u);
    const last = words.at(-1)!;
    const object = subject.action.slice(outer.length);
    const name = object.slice(0, -last.length);
    // Whitespace can end an object before the next actor. Resolve
    // product versions and standard numbers only as project qualifiers,
    // and never through a second statement (材料是…).
    const previous = words.at(-2) ?? '';
    const joined = previous.endsWith(name);
    const singleCode = joined && /^[A-Za-z0-9_-]+$/u.test(name);
    const product = name.slice(0, -previous.length);
    const version = /^\d+$/u.test(previous) && name.endsWith(previous)
      && /^[A-Za-z]+$/u.test(product) && words.at(-3)?.endsWith(product);
    const numbered = version || (joined && /^\p{Script=Han}+\d+$/u.test(name));
    const separateObject = /^(?:附件|合同|文件|材料|方案|报告|表格|发票|单据|文档|pdf|pptx?|docx?|xlsx?|csv|txt)\d*$/iu.test(name);
    const project = numbered && last.startsWith('项目');
    const named = (project || (singleCode && /^(?:项目|公司|客户)/u.test(last)))
      && !separateObject && !/(?:材料|图纸|附件|文件|合同|方案|报告|清单|原件|内容|订单)(?:是|改为|改成|变为|只剩)/u.test(objectClause);
    const describesContent = words.length === 1 || last.length >= object.length || named;
    if (!describesContent || !singleMaterial(objectClause, rawObject, name)) return true;
  }
  for (const match of title.matchAll(/代\s*交/gu)) {
    // In 迭代交付、现代交通、一代交换机 the noun starts before 代.
    const before = title.slice(0, match.index);
    const after = title.slice(match.index);
    const compound = /^代交付/u.test(after) ? /迭$/u : /^代交通/u.test(after) ? /[现古当近]$/u
      : /^代交换机/u.test(after) ? /(?:新一|第?[一二三四五六七八九十\d]|新|上|中|下)$/u : null;
    const stem = compound?.exec(before);
    if (!stem) return true;
    const prefix = before.slice(0, stem.index).trim().replace(/(?:本次|下一次|下次|这次|此次|本轮|下轮|当前|本期|下期|最新)$/u, '').trim();
    if (qualified && (match.index < qualified.start || prefix === qualified.text)) continue;
    if (prefix && !personalAction(prefix, qualified)) return true;
  }
  if (responsibility.test(compact) || /分配|分派|指派|指定|转交|安排|委托|派给|交给/u.test(compact)
    || /^(?:给|替|代|帮|叫)|(?:给|替|帮|叫).+(?:做|写|执行|整理|跟进|提交|完成|处理|办理|审核|签字)/u.test(compact)) return true;
  for (const marker of title.matchAll(assignmentMarkers)) {
    const left = title.slice(0, marker.index + 1);
    const right = title.slice(marker.index + 1);
    if (!contentMarker(left, right, qualified)) return true;
  }
  return false;
}

// Interpret the whole phrase around a holiday. A deadline cue or a second
// action takes priority over any deliverable at the end of the sentence.
function holidayUse(prefix: string, subject: string, qualified: TopicLabel): 'time' | 'topic' | 'unclear' {
  const phrase = subject.replace(/^假期/u, '');
  if (/^(?:送|写|上交)/u.test(phrase)) {
    // 上交所有材料 / 上交所需材料 use 上交 as the verb.
    const exchange = /^上交所(?:的|[AB]股|(?:最新)?发布的?|公布的?|公告的?|官网|交易|休市|开市|放假|开盘|闭市|节假日|日历|通知|日程|时间|规则|市场|证券|股票|上市|披露|数据|监管|业务|交易日)/u;
    if (!personalAction(prefix, qualified) || !(/^(?:送礼|写作)/u.test(phrase) || exchange.test(phrase))) return 'unclear';
  }
  if (/(?:于|在|到|等|赶|从|至|临近|之前|之后|最晚|最早|限|限定|须|只能|务必|必须|争取|定在|定为|安排在|不得晚于)$/u.test(prefix)
    || /^(?:假期)?(?:前|后|期间|当|这天|那天|时|起|结束|内|过后|开始|提交|交付|完成|处理|去|再|发出|办理|交(?!通|易|接|流)|做|发给)/u.test(subject)) return 'time';
  const deliverable = /(?:活动|预算|方案|海报|宣传|礼品|文案|物料|贺卡|策划|排班|表|计划|报告|材料|合同|总结|稿|文件|资料|订单|策划书)$/u;
  const noun = deliverable.exec(subject);
  if (noun && (prefix || noun.index === 0 || subject === '值班表')) return 'topic';
  return 'unclear';
}

function hasUnresolvedTime(text: string, hasDeadline: boolean, qualified: TopicLabel) {
  const occasion = /(?:元旦|春节|清明|劳动节|五一|端午|中秋|国庆|圣诞|除夕)节?/gu;
  for (const holiday of text.matchAll(occasion)) {
    if (!hasDeadline || holidayUse(text.slice(0, holiday.index), text.slice(holiday.index + holiday[0].length), qualified) !== 'topic') return true;
  }
  const relative = /(?:年|月|日|号|周|节|假|午|晚|开会|会议|上班|放假|开工|开学|出发|出差)(?:前|内|底|末)|每[天周月年]|周[一二三四五六日天末内1-7]|星期|礼拜|[今明昨][天日早晚晨]|后天|[上本这下]个?[周月季年]|[年月季][初中末底内]/u;
  const dateOrTime = /[明后]年|[上中下]午|凌晨|傍晚|晚上|下班|最迟|之前|以内|[0-9一二两三四五六七八九十半]个?(?:[年月周日天号点时分晚]|小时)|\d{1,4}[-.]\d{1,2}[-.]\d{1,2}/u;
  return /截止|到期|提醒|重复|定时/u.test(text) || /当天|当日|当晚/u.test(text) || relative.test(text) || dateOrTime.test(text);
}

function checkTitleShape(summary: string, actor?: TodoActor) {
  const words = actor ? summary.replace(/[\p{Pi}\p{Pf}]/gu, '') : summary;
  if (!words.trim() || summary.length > 500 || !/^[\p{L}\p{N} &+._-]+$/u.test(words)) return clarify();
}

// Historical grants were checked with this grammar. Keep it stable for replay.
function checkLegacyTitle(summary: string, hasDeadline: boolean, label: TopicLabel, actor: TodoActor | undefined, sources: SourceConfiguration) {
  checkTitleShape(summary, actor);
  const title = summary.normalize('NFKC');
  const text = title.replace(/\s+/gu, '');
  // A label absent from the registry cannot hide a visit by a named person.
  const unregistered = label && !matchingMappings(sources, label).length
    && !(/^[A-Za-z0-9_-]+$/u.test(label.prefix) && ownerSubject(summary.slice(label.end).trim()));
  const readings = unregistered ? [label, undefined] : [label];
  if (readings.some(qualified => hasAssignment(title, qualified))) throw new Error('请确认待办负责人。本次只能为本人记录，指定他人需先核实身份与分派授权。');
  if (readings.some(qualified => hasUnresolvedTime(text, hasDeadline, qualified)))
    throw new Error('请单独说明截止日期或时间，例如“提交复盘，明天截止”。提醒和重复安排请另行确认。');
  const placement = /(?:放|写|存|记|加|转|移动|保存|添加|归档|记录|录入)(?:在|到|入|进)/u;
  if (placement.test(text.replace(/写入权限|^加入(?=.+会$)/gu, '·'))) return clarify();
  const extra = /待办|发送|通知|邀请|抄送|发给|标记|勾选|另[记加建外]|再|(?<!合)并|然后|接着|顺便|同时|以及|和|或/u;
  const conditional = /若|如果|假如|一旦|除非|的话|^等|之后|后才|后就|(?:完成|确认|同意|通过|批准|回复|结束)后/u;
  const indirect = /写着|提到|引述|转述|转发|原文|示例|说|(?:文档|资料)(?:中|里)?(?:写|要求|建议)|不|别|勿|取消|撤回|能否|是否|[吗呢]$/u;
  if (extra.test(text) || conditional.test(text) || ((!actor || 'verb' in actor) && indirect.test(text))) return clarify();
}

function directWords(body: string) {
  return body.trim().replace(/[。!！]+$/u, '').replace(/^(?:请|麻烦)?(?:帮我|替我|给我|为我)?/u, '').trim();
}

// Evidence for a write must cover the whole command. Only the calendar
// conversion is derived. A model cannot choose a list, date, or revised title.
function creation(words: string, at: Date, timeZone: string) {
  const create = /^(?:在([^，,。:：]+?))?(?:记(?:一?个|一?条)?|新增|添加|创建|新建)(?:一?个|一?条)?待办(?:事项)?(?:[：:]|\s+)(.+)$/u.exec(words);
  if (!create) return undefined;
  if (create[1] !== undefined && !create[1].trim()) return clarify();
  const body = create[2]!;
  let dueText = '';
  const [title, dueWords, extra] = body.split(/[,，]/u);
  let summary = title!.trim();
  let due: string | undefined;
  if (summary.startsWith('周五前')) {
    dueText = '周五前';
    const rest = summary.slice(dueText.length).trim();
    // A relative period is not Friday itself. Keep 前往、前进 and other words
    // intact, but allow a new word such as 面试 after the deadline.
    if (!rest || /^(?:往|后|进|夕|期|端|台|任|面(?!试)|景|置|线|方|程)/u.test(rest)
      || /^(?:[一二两三四五六七八九十几\d]+|半)(?:个)?(?:晚|夜|早|天|日|周|月|小时|分钟)/u.test(rest.normalize('NFKC').replace(/\s+/gu, ''))) return clarify();
    if (dueWords !== undefined) return clarify();
    const today = Temporal.PlainDate.from(localDay(at, timeZone).date);
    const days = (5 - today.dayOfWeek + 7) % 7;
    if (!days) throw new Error('收到消息时已是周五，请明确截止日期。');
    due = today.add({ days }).toString();
    summary = rest;
  } else if (dueWords !== undefined) {
    const date = /^(?:截止(?:到|时间)?\s*(.+)|(.+?)\s*(?:截止|到期))$/u.exec(dueWords.trim());
    if (!date || extra !== undefined) return clarify();
    dueText = (date[1] ?? date[2])!.trim();
    due = deadline(dueText, at, timeZone);
  }
  if (!summary) return clarify(); // checkTitleShape applies the limit to the unquoted title.
  return { summary, selector: create[1]?.trim() ?? '', dueText, ...(due && { due }) };
}

export function assertTodoInput(quote: string, at: Date, timeZone: string) {
  if (!quote.trim() || quote.length > 800 || !Number.isFinite(at.getTime()) || !timeZone) return clarify();
}

// For explicit ownership the evidence must be a first-person subject of
// the task, not a name mentioned elsewhere. An omitted subject leaves only
// the imperative, possibly following a registered project or company label.
function checkActor(summary: string, actor: TodoActor | undefined, label: TopicLabel) {
  if (!actor || typeof actor !== 'object' || Object.keys(actor).length !== 1) return clarify();
  const afterLabel = label && summary.slice(label.end).trimStart();
  if ('subject' in actor) {
    const { subject } = actor;
    if (typeof subject !== 'string' || ownerSubject(subject) !== subject) return clarify();
    const before = visitTime.exec(summary)?.[0];
    const clause = [summary, before && summary.slice(before.length).trimStart(), afterLabel].find(text => text?.startsWith(subject));
    if (clause) return clause.slice(ownerSubject(clause)!.length);
  } else if (typeof actor.verb === 'string' && actor.verb && actor.verb.trim() === actor.verb) {
    if (summary.startsWith(actor.verb)) return summary;
    if (afterLabel?.startsWith(actor.verb)) return afterLabel;
  }
  throw new Error('请明确这件事是否由本人办理。');
}

function checkReviewedCommand(action: string, actor: TodoActor, object?: TodoObjectEvidence) {
  // Only a complete attributive word, independently quoted by both readers,
  // can account for a marker inside it. The rest of the command stays intact.
  let attribute: string | undefined, predicate = action;
  if (object !== undefined) {
    if (!object || Object.keys(object).length !== ('attribute' in object ? 3 : 2)
      || !Object.values(object).every(value => typeof value === 'string' && value && value.trim() === value)) return clarify();
    const { text, head } = object;
    if (!text || !head || !action.endsWith(text) || !text.endsWith(head)) return clarify();
    predicate = action.slice(0, -text.length).trimEnd();
    if (!predicate || ('verb' in actor && predicate !== actor.verb)) return clarify();
    attribute = object.attribute;
    if (attribute && (attribute.length < 2 || !text.endsWith(attribute + head))) return clarify();
  }
  if ('verb' in actor) {
    const assignment = responsibility.exec(action.replace(/\s+/gu, ''));
    if (assignment && assignment.index <= actor.verb.length) {
      // An assignment predicate must never merge with the following action.
      // ICU may split the agent noun into its root and the nominal suffix 人.
      const noun = assignment[0].endsWith('人') ? assignment[0] : assignment[0] + '人';
      if (assignment.index !== actor.verb.length || attribute !== noun
        || !action.slice(assignment.index).startsWith(noun)) return clarify();
    }
  }
  // The owner can be delegating. Keep the separately reviewed object
  // out of the explicit subject's predicate (e.g. the author of a report).
  const scope = 'subject' in actor ? predicate : action;
  const words = segmenter.segment(scope);
  for (const marker of scope.matchAll(assignmentMarkers)) {
    if (words.containing(marker.index)?.segment === marker[0]) return clarify();
  }
}

// A literal title is data only when the owner sends this complete form.
// A model response cannot mark a command confirmed.
const confirmPrefix = '本人确认：';
export function todoCommand(list: string, title: string, due: string, confirm = false) {
  const body = confirm ? '「' + title + '」' : title;
  const request = '在' + list + '记个待办：' + (due === '周五前' ? due + body : body + (due ? '，' + due + '截止' : ''));
  return confirm ? confirmPrefix + request : request;
}

/** A direct owner command must account for every character, including the
 * destination and deadline. The caller independently checks who acts. */
export function personalTodoEvidence(quote: string, at: Date, timeZone: string, actor: TodoActor, object?: TodoObjectEvidence) {
  assertTodoInput(quote, at, timeZone);
  const confirmed = quote.startsWith(confirmPrefix);
  const consent = creation(confirmed ? quote.slice(confirmPrefix.length) : directWords(quote), at, timeZone);
  if (!consent) return;
  const { dueText, ...fields } = consent;
  if (confirmed) {
    fields.summary = fields.summary.slice(1, -1);
    if (!fields.selector || quote !== todoCommand(fields.selector, fields.summary, dueText, true)) return clarify();
    assertWriteConsent(fields.selector);
  }
  let needsConfirmation = false;
  checkTitleShape(fields.summary, actor);
  checkReviewedCommand(checkActor(fields.summary, actor, topicLabel(fields.summary, true)), actor, object);
  if (!confirmed) {
    try { assertWriteConsent(quote); }
    catch (error) {
      if (!object || !quote.includes(fields.summary)) throw error;
      // The title can be previewed, but never overrule a missing consent.
      assertWriteConsent(quote.replace(fields.summary, ''));
      needsConfirmation = true;
    }
  }
  const instruction: TodoInstruction = { action: 'task_create', intent: 'create_self', actor, timeZone, ...fields };
  return { instruction, confirmed, needsConfirmation, evidence: { intent: instruction.intent, actor, summary: fields.summary, selector: fields.selector,
    deadline: dueText, ...(object && { object }) } };
}

function matchingMappings(config: SourceConfiguration, label: TopicLabel) {
  return label ? config.mappings.filter(m => m.domain === 'todo' && m.kind === label.kind
    && (m.name === label.prefix || m.name === label.name)) : [];
}

/** Verify an existing creation after singleWrite and the original event are
 * checked. Never issue a new instruction or substitute today's default list. */
export function matchesTodoCreation(instruction: TodoInstruction, quote: string, at: Date, sources: SourceConfiguration, sourceId: string) {
  const { timeZone, actor, reviewedPerformer, reviewedObject, intent } = instruction;
  if (reviewedPerformer !== undefined) {
    if (!actor) return false;
    const command = personalTodoEvidence(quote, at, timeZone, actor, reviewedObject);
    return !!command && !command.needsConfirmation && isDeepStrictEqual(instruction, { ...command.instruction,
      reviewedPerformer: 'subject' in actor ? 'owner' : 'implicit', ...(reviewedObject && { reviewedObject }) });
  }

  // Neither #396 (literal command) nor #415 (one reading) recorded an
  // independent performer. Both require the original title vetoes.
  assertTodoInput(quote, at, timeZone);
  const { summary, selector, due } = creation(directWords(quote), at, timeZone) ?? clarify();
  const label = topicLabel(summary, true);
  if (intent) {
    assertWriteConsent(quote);
    checkActor(summary, actor, label);
  }
  checkLegacyTitle(summary, !!due, label, actor, sources);
  const target = todoDestination(sources, instruction);
  return (!target || target === sourceId) && isDeepStrictEqual(instruction, { action: 'task_create', timeZone, selector, summary,
    ...(due && { due }), ...(intent && { intent: 'create_self', actor }) });
}

function selectWords(words: string) {
  const item = words.replace(/^(?:把|将)?(?:其中的?)?/u, '');
  if (!item && words) return clarify();
  if (!item || /^(?:这|该|那)(?:一?条|个)?(?:待办)?$/u.test(item)) return '';
  const ordinal = /^第?([1-9]\d{0,2})(?:项|条)(?:待办)?$/u.exec(item);
  if (ordinal) return ordinal[1]!;
  const name = /^(.+?)(?:的?(?:这|那)(?:一?条|个)(?:待办)?|的待办)$/u.exec(item);
  if (!name || /^[0-9]+$/u.test(name[1]!)) return clarify();
  return name[1]!;
}

const todoDeadlineChange = /^(.*?)的?(?:截止(?:日期|时间)?|到期日)(?:改到|改为|改成|调整到|设为|延到|延期到)(.+)$/u;
const todoCompletion = /^(.*?)(?:标记(?:为)?完成|标为已完成|标记为已完成|勾选完成)(?:[，,]?(只完成我的部分|确认完成整项))?$/u;
const todoWords = (quote: string, source?: 'feishu' | 'weixin') => directWords(source === 'weixin'
  ? quote.trim().replace(/^(?:交办(?:编号)?\s*[:：]?\s*)?pa24-work-[a-zA-Z0-9_-]+(?:\s+|\s*[,，:：]\s*)/u, '') : quote);

/** A separate owner instruction for each effect. No LLM-supplied title, GUID, or date identifies a write. */
export function todoInstruction(action: string, quote: string, at: Date, timeZone: string, source?: 'feishu' | 'weixin'): TodoInstruction {
  assertTodoInput(quote, at, timeZone);
  // The reference resolver separately verifies the ID against the full,
  // unmodified owner message, binding and delivered result before granting.
  const words = todoWords(quote, source);
  if (action === 'task_update') {
    const change = todoDeadlineChange.exec(words);
    if (!change) return clarify();
    return { action, timeZone, selector: selectWords(change[1]!), due: deadline(change[2]!.trim(), at, timeZone) };
  }
  if (action === 'task_complete') {
    const done = todoCompletion.exec(words);
    if (!done) return clarify();
    return { action, timeZone, selector: selectWords(done[1]!),
      ...(done[2] && { effect: done[2] === '只完成我的部分' ? 'self' as const : 'whole' as const }) };
  }
  return clarify();
}

/** Convert only the requested deadline and the selection supplied in this
 * item. The original result and its version are checked by todoReference. */
export function structuredTodoChange(quote: string, at: Date, timeZone: string, evidence: TodoChangeEvidence, source?: 'feishu' | 'weixin'): TodoInstruction {
  assertTodoInput(quote, at, timeZone);
  assertWriteConsent(quote);
  const { action, selector } = evidence;
  if (typeof selector !== 'string' || selector.trim() !== selector || !quote.includes(selector)) return clarify();
  const original = (action === 'task_update' ? todoDeadlineChange : todoCompletion).exec(todoWords(quote, source));
  if (!original || selectWords(original[1]!) !== selector) return clarify();
  const pinned = { action, selector, timeZone, evidence };
  if (evidence.action === 'task_update') {
    if (original[2]!.trim() !== evidence.deadline) return clarify();
    return { ...pinned, due: deadline(evidence.deadline, at, timeZone) };
  }
  const effect = original[2] === '只完成我的部分' ? 'self' : original[2] ? 'whole' : undefined;
  if (evidence.effect !== effect) return clarify();
  return { ...pinned, ...(evidence.effect && { effect: evidence.effect }) };
}

function todoDestination(config: SourceConfiguration, { selector, summary = '', intent, actor }: TodoInstruction) {
  const sources = config.entries.filter(s => s.domain === 'todo');
  const mappings = config.mappings.filter(m => m.domain === 'todo');
  const topic = summary.replace(/ +/gu, '');
  // A checklist can be the deliverable. Only accept a single content phrase,
  // never reinterpret an embedded destination as the title of a personal task.
  if (!(intent === 'create_self' && selector) && /清单/u.test(topic) && !/^(?:整理|编制|核对|提交|合并|归档)(?:客户|交付|验收|物料|采购|费用|发货)?清单$/u.test(topic)) return clarify();
  if (/企业微信|飞书|企微/u.test(topic) || /项 +目|公 +司/u.test(summary)) return clarify();
  const ids = new Set<string>();
  if (selector) {
    // 里 and 中 may be part of a registered name or a postposition. Consider
    // both readings, including unavailable sources, before checking access.
    let explicit = false;
    for (const word of new Set([selector, selector.replace(/[里中]$/u, '').trimEnd()])) {
      const platform = todoPlatform(word);
      if (platform && !sources.some(s => s.platform === platform)) return clarify();
      for (const s of sources) {
        if (word === s.name || word === s.id || platform === s.platform) {
          explicit = true;
          ids.add(s.id);
        }
      }
      for (const m of mappings) {
        if (word === m.name || word === m.name + (m.kind === 'project' ? '项目' : '公司')) ids.add(m.sourceId);
      }
    }
    if (ids.size !== 1) return clarify();
    if (explicit) {
      // A label absent from the registry cannot stand in for the quoted actor.
      const label = topicLabel(summary, true);
      if (actor && 'verb' in actor && label && !matchingMappings(config, label).length && taskVerb(summary) !== actor.verb) return clarify();
      return [...ids][0]!;
    }
  }
  if (!/项目|公司/u.test(summary)) return [...ids][0];
  const matches = matchingMappings(config, topicLabel(summary));
  if (!matches.length) return clarify();
  for (const m of matches) ids.add(m.sourceId);
  if (ids.size !== 1) return clarify();
  return [...ids][0]!;
}

export function todoSource(config: SourceConfiguration, instruction: TodoInstruction, reference?: TodoReference) {
  const sourceId = reference?.sourceTarget.sourceId ?? todoDestination(config, instruction);
  if (instruction.action !== 'task_create' && !reference) return clarify();
  return selectSource(config, 'todo', { sourceId }).source.id;
}

export function bindTodoInstruction(instruction: TodoInstruction, sourceId: string, args: Record<string, unknown>, ref?: TodoReference) {
  const { action, summary, due, effect } = instruction;
  const bound: Record<string, unknown> = { action, sourceId, _authorization: args._authorization,
    ...(summary && { summary }), ...(due && { due }), ...(effect && { effect }),
    ...(ref && { guid: ref.guid, objectId: ref.objectId, _sourceTarget: ref.sourceTarget }) };
  for (const [name, value] of Object.entries(args)) {
    if (!Object.hasOwn(bound, name) || !isDeepStrictEqual(bound[name], value)) return clarify();
  }
  return bound;
}
