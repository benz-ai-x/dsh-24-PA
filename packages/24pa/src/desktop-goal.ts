import { accounts, actionBoundary, connect, deliveryCandidates, deliveryScope, documentAccess, explicitDelivery, inConnectionList, isAppList, lookup, negative, oneOff, polite, readRestrictions, rejectsDelivery, remainingRequest, reportInstructions, retainedBrief, revisedDestination, sending, sendsVoiceVersion, separateRestrictions, skipVoice, stopVoiceBrief, textOnly, voiceStopBoundary } from './request-scope.js';
import { suggestedTime } from './calendar-time.js';
import { digest, requireInstruction } from './desktop-intent.js';
import type { DesktopItem } from './desktop-journal.js';

type Account = keyof typeof accounts;
const accountNames = Object.keys(accounts) as Account[];
const appsIn = (clause: string) => accountNames.filter(app => accounts[app].test(clause));
const use = /用|取自|来自|走|来源|\b(?:use|using|from|via)\b/i;
const calendar = /日历|日程|安排|\b(?:calendars?|schedules?|agenda)\b/i;
const tasks = /待办|任务|\b(?:to-?dos?|tasks?)\b/i;
const brief = /晨报|早报|\b(?:morning|daily|feishu|lark|wecom) brief(?:ing)?\b/i;
const recurring = /工作日|每天|每日|每早|周一至周五|定时|\b(?:weekdays?|workdays?|daily|every day|every morning|recurring)\b/i;
const deferred = /稍后|以后再接|暂缓|先跳过|\blater\b/i;
const status = /正常|是否可用|能用吗|可用了?吗|状态|现状|进度|情况|是否|是不是|有没有|好了没|了[吗么没]|(?:接入|接上|接通|连接|连上|绑定|配置)好?没(?:有)?|已(?:经|接入|接上|接通|连接|连上|绑定|配置)|怎么样|如何|怎么|指南|教程|能否接|\b(?:status|already|whether|check if|how (?:can|do|to)|(?:is|are|has|have) .*(?:ready|connected|working|available|set up|linked)|(?:did|have|has) (?:you|we|i) (?:connect|link|set up))\b/i;
const otherDate = /明天|昨天|后天|明日|昨日|周[一二三四五六日]|下周|本周|下月|\d+月\d+日|\b(?:tomorrow|yesterday|week|next month)\b/i;
const weeklyReport = /周报|\bweekly (?:work )?reports?\b/i;
const customize = /开发|制作|新建|创建|定制|做(?:个|一[个份])|\b(?:make|build|create|customi[sz]e|personali[sz]e|custom)\b/i;
const otherWork = /创建|新建|新增|添加|改期|取消日程|安排.{0,8}(?:会议|讨论|见面)|记一|写入|删除|同步到|定制|开发|试送|试发|暂停|停用|恢复|预览|\b(?:create|update|delete|reschedule|preview|pause|resume)\b/i;

export function environmentQuestion(text: string) {
  return /环境|配置|安装|接入|连接|\b(?:setup|environment|installation|connection)\b/i.test(text)
    && (status.test(text) || /(?:基础)?环境.*[?？]|\bready\b/i.test(text));
}

// Split coordinated requests at changes of action, not between names in a list.
// Keep exclusions local so “只查企微日程，不接飞书” still has one positive request.
function clausesOf(text: string) {
  return separateRestrictions(text).split(/[。！!，,；;\n]|\.\s+|然后|接着|之后|(?=以后(?!再接))|(?<=日程|日历|待办|任务|晨报|早报)(?=(?:不|别).{0,8}(?:飞书|企微|微信|日程|日历|待办|任务))|\s+(?=without\b|not to\b)|(?:并且|但是|但|以及|和|\b(?:but|and)\s+)(?=不|别|无需|只|再|发|查|用|每天|工作日|no\b|without\b|don['’]t\b|send\b|then\b|use\b|check\b)/i)
    .map(s => s.trim()).filter(Boolean);
}

function sourceOf(clause: string) {
  const options = appsIn(clause).filter(app => app === 'wecom' || app === 'feishu');
  return options.length === 1 ? options[0] : undefined;
}

// Both entries defer a personal Skill to the editor, before inferring a
// standard morning brief or a one-time account read from the same words.
export function desktopRoute(raw: unknown) {
  return desktopRequest(raw).route;
}

function desktopRequest(raw: unknown) {
  const other = {route: 'other'} as const;
  if (typeof raw !== 'string') return other;
  const quote = raw.trim();
  try { requireInstruction({ id: '', text:quote }); } catch { return other; }
  const request = reportInstructions(quote);
  if (oneOff.test(request) || environmentQuestion(request)) return other;
  const text = remainingRequest(request);
  if (text !== request && !reportTitleOrAction(text)) return other;
  const clauses = clausesOf(text);
  const personal = clauses.some(clause => {
    if (status.test(clause)) return false;
    const split = clause.search(negative);
    const instruction = split < 0 ? clause : clause.slice(0, split);
    // “做一份不含待办的周报” limits the inputs. A bare refusal or a
    // cancellation after the title (“周报不要做了”) declines the report.
    if (split >= 0) {
      const restriction = clause.slice(split);
      if (!/含|读|查|资料|来源|语音|定时|\b(?:without|excluding|except)\b/i.test(restriction)
        && !calendar.test(restriction) && !tasks.test(restriction) && !sending.test(restriction)
        && !appsIn(restriction).length) return false;
    }
    return weeklyReport.test(instruction) || customize.test(instruction)
      && (weeklyReport.test(clause) || brief.test(clause) || /应用|skill|\bapps?\b/i.test(clause));
  });
  if (personal) return {route: 'personalSkill'} as const;
  if (otherWork.test(text) || weeklyReport.test(text)) return other;
  return {route: 'goal', quote, clauses} as const;
}

function reportTitleOrAction(text: string) {
  return weeklyReport.test(text) || brief.test(text) || connect.test(text) || lookup.test(text);
}

const readDomains = { calendar, todo: tasks };
type Domain = keyof typeof readDomains;
const domains = Object.keys(readDomains) as Domain[];

// Interpret a named account exclusion in both setup and read previews. A
// restriction on delivery alone never withdraws a separate read request.
function accountExclusion(clause: string) {
  return negative.test(clause) && !sending.test(clause) && !documentAccess.test(clause)
    && !domains.some(key => readDomains[key].test(clause));
}

function requestedReads(input: string[], requireLookup = false) {
  const clauses = input.flatMap(part => readRestrictions(part).split('，'));
  const result = new Set<string>();
  // In “发布记录和待办” and “发布相关的待办”, 发布 describes data.
  // A compound noun cannot override an explicit exclusion of that domain.
  const topic = /(?<!不|要|用|别|再|先|禁止|请勿|对外|公开|擅自|私自|随意|任意|直接|自动|主动|随便|提前|立即|继续|定时)发布(?=(?:会(?!议)|会议(?=的|记录|纪要|相关|.*(?:算进|计入|纳入|和任何))|记录|数据|相关|明细|信息|资料|消息).*?(?:的|和|与|及|、|或))/g;
  const addressed = /(?:在|往|向|给|通过)[^，。；,;.!！\n]+发布会议|(?:不准|不许|不得|(?:不(?:本人)?|未经[^，。；,;.!！\n]*?)(?:允许|同意|许可|授权|批准|确认))发布会议/;
  // A quoted subject in a data filter is not an instruction to publish.
  const quotedTopic = /[「『《“"][^」』》”"]*发布会议[^」』》”"]*[」』》”"]/g;
  const hasDomain = (value: string) => domains.some(key => readDomains[key].test(value));
  const exclusions = clauses.filter(c => negative.test(c)).map(c => {
    const outside = c.replace(quotedTopic, '');
    // A quoted object can itself be the whole exclusion or part of a list.
    // Otherwise the title qualifies the domain named outside the quotes.
    if (!hasDomain(outside)) return c;
    return c.replace(quotedTopic, (title, start) => {
      const after = c.slice(start + title.length).trimStart();
      // In “发布会议日程”这条待办 the classifier introduces the object.
      const object = after.replace(/^[这那该]一?[项条件个份类]?\s*/, '');
      const modifier = domains.some(key => readDomains[key].exec(object)?.index === 0)
        || /^[^和与及或、]*?(?:的|相关|有关)/.test(after) && hasDomain(after);
      // Keep the data names in a list, never the quoted delivery verb.
      return modifier ? '' : domains.map(key => readDomains[key].exec(title)?.[0]).join(' ');
    });
  }).filter(c => !sending.test(hasDomain(c) && !addressed.test(c) ? c.replace(topic, '') : c));
  for (const clause of clauses) {
    const source = sourceOf(clause);
    if (!source || negative.test(clause) || otherDate.test(clause) || status.test(clause)) continue;
    if (!lookup.test(clause) && (requireLookup || !use.test(clause) || brief.test(clause))) continue;
    for (const domain of domains) {
      if (!readDomains[domain].test(clause)) continue;
      if (exclusions.some(c => {
        const accounts = appsIn(c);
        if (accounts.length && !accounts.includes(source)) return false;
        if (!accountExclusion(c)) return readDomains[domain].test(c);
        return accounts.length > 0 || lookup.test(c) || connect.test(c);
      })) continue;
      result.add(source === 'feishu' ? 'feishu-' + domain : domain);
    }
  }
  return result;
}

// The broader setup grammar is never sufficient to run a connector probe.
export function asksForWecomRead(text: string, service: string) {
  const request = desktopRequest(text);
  if (request.route !== 'goal' || !domains.some(key => key === service)) return false;
  return requestedReads(request.clauses, true).has(service);
}

export function goalTimeChange(text: string) {
  const change = /^(?:(?:请|帮我|把|将|工作日|每天|每日|晨报|早报|早上|上午|时间|的|[\d:：点时分一二三四五六七八九十半 ])*)(?:改到|改为|改成|换成|调整到|调整为|推迟到)\s*(.+)$|^(?:please )?(?:change|move|switch) (?:it|the (?:morning )?brief|[\d: ]+[ap]m) to (.+)$/i.exec(text);
  return change && !negative.test(text) && suggestedTime(change[1] ?? change[2]!);
}

/** Build only local, separately deferrable items. No item grants access.
 * Calendar and todo retain their historical WeCom-only meaning in SQLite. */
export function desktopGoal(raw: unknown, request: string, choosingAccounts = false): DesktopItem[] {
  const parsed = desktopRequest(raw);
  if (parsed.route !== 'goal') return [];
  const {quote:text, clauses} = parsed;
  const selected = new Set<Account>();
  const later = new Set<Account>();
  const services = requestedReads(clauses);
  const positive = clauses.filter(c => !negative.test(c) && !status.test(c));
  const wantsBrief = positive.some(c => brief.test(c)) && positive.some(c => recurring.test(c) || /设(?:置)?晨报|安排晨报|schedule .*brief/i.test(c));
  const sourceId = 'goal-' + digest(request).slice(0, 32);
  const step = (title: string): DesktopItem => ({ id: sourceId + '-' + title, sourceId, kind: 'goal', title, quote: text });

  // A bare list is a choice only in the immediately preceding setup context.
  if (choosingAccounts && !negative.test(text) && !status.test(text)) {
    if (isAppList(text)) {
      for (const app of appsIn(text)) selected.add(app);
      if (!selected.size && /两[个项]都|\bboth\b/i.test(text)) { selected.add('wecom'); selected.add('feishu'); }
    }
  }
  let listing = false;
  for (const clause of clauses) {
    if (negative.test(clause) || status.test(clause)) { listing = false; continue; }
    const apps = appsIn(clause);
    listing = !brief.test(clause) && inConnectionList(clause, listing);
    if (listing) {
      for (const app of apps) {
        selected.add(app);
        if (deferred.test(clause)) later.add(app);
      }
    }
  }
  for (const clause of clauses) {
    if (accountExclusion(clause))
      for (const app of appsIn(clause)) selected.delete(app);
  }
  // A platform-specific read already includes its identity check. A separate
  // account step is needed only when that check has a purpose of its own.
  if (services.has('calendar') || services.has('todo')) selected.delete('wecom');
  if (services.has('feishu-calendar') || services.has('feishu-todo')) selected.delete('feishu');
  const items = Array.from(services, step);
  for (const app of selected) items.push({ ...step(app), ...(later.has(app) && { paused: true }) });
  if (wantsBrief) {
    const timing = positive.join(' ');
    const time = suggestedTime(timing);
    const repeat = /工作日|周一至周五|\b(?:weekdays?|workdays?)\b/i.test(timing) ? 'weekdays'
      : /每天|每日|每早|\b(?:daily|every day|every morning)\b/i.test(timing) ? 'daily' : undefined;
    const instructions = clauses.filter(c => !rejectsDelivery(c) && !status.test(c))
      .flatMap(c => c.split(voiceStopBoundary));
    const destination = instructions.flatMap(deliveryCandidates).map(c => {
      const change = revisedDestination(c);
      if (change) return sourceOf(change);
      if (brief.test(c) && /发|送|推|接收|\b(?:send|deliver|to|on)\b/i.test(c)
        || retainedBrief.test(c) || /\binstead\b/i.test(c) && sending.test(c)) return sourceOf(c);
    }).findLast(Boolean);
    // Keep exclusions with the draft. Missing recipient information alone
    // would let a notification preference reintroduce an excluded channel.
    const { excludedFor, retainedInbox } = deliveryScope(clauses);
    const target = retainedInbox ? sourceOf(retainedInbox) : destination;
    const excludedChannels = excludedFor(target);
    // An audition is independent of the last requested delivery format.
    let listen = false, spoken = false;
    for (const action of instructions.flatMap(c => c.split(actionBoundary))) {
      const choice = action.trim().replace(polite, '');
      if (skipVoice.test(choice)) listen = spoken = false;
      else if (textOnly.test(choice)) spoken = false;
      else if (stopVoiceBrief.test(choice)) {
        if (!target || accounts[target].test(choice)) spoken = false;
      }
      else if (/语音|朗读|播报|\b(?:audio|voice|spoken)\b/i.test(choice)) {
        if (choice.includes('试听')) {
          listen = true;
          const voiceBrief = /语音(?:版)?(?:工作)?(?:晨报|早报)/;
          const sent = choice.split('试听').find(explicitDelivery) ?? '';
          const written = /(?:发送?|把|将)文字(?:版)?(?:(?:工作)?(?:晨报|早报)|(?=推|发|投递))/.exec(sent);
          const earlier = sent.slice(0, written?.index);
          const sendsBoth = written && (voiceBrief.test(sent.slice(written.index))
            || sent.split('、').some(sendsVoiceVersion)
            || new RegExp('发送?' + voiceBrief.source).test(earlier)
            || voiceBrief.test(earlier) && explicitDelivery(earlier));
          if (/(?:只|仅)(?:发送?|推送)文字/.test(choice) || written && !sendsBoth) {
            spoken = false;
            continue;
          }
          if (!voiceBrief.test(choice) || !explicitDelivery(choice)) continue;
        }
        spoken = true;
      }
    }
    if (spoken || listen) items.push({ ...step('voice'), ...(!spoken && { listenOnly: true }) });
    items.push({ ...step('brief'), kind: 'brief', title: '工作晨报', ...(time && { time }), ...(repeat && { repeat }),
      ...(excludedChannels.length && { excludedChannels }), ...(target && !excludedChannels.includes(target) && { target }) });
  }
  return items;
}
