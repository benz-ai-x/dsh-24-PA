import { suggestedTime } from './calendar-time.js';

// Interpret restrictions before inferring steps or applying a saved notification
// preference. A prohibition can follow the noun ("日程不要读") or precede it.
export const negative = /不(?!仅|论|同|少)|(?<!分|特|区)别|无需|拒绝|取消|禁止|排除|除外|而非|请勿|\b(?:no|not|never|without|don['’]t|exclude|excluding|except|skip|avoid)\b/i;
export const oneOff = /提醒我|一次性|临时|明天|\b(?:remind me|tomorrow|one[ -](?:off|time))\b/i;

export const connect = /接入|接上|连上|连入|连接|接通|绑定|开通|配置|对接|接进来|加进来|[接连]起来|再接|\b(?:connect|link|bind|set up|integrate|hook up)\b/i;
export const lookup = /查|看|读|列出|列一下|获取|\b(?:show|check|read|list|fetch|look up|view)\b/i;
export const reportTitle = /(?:工作)?(?:周报|晨报|早报|日报|周回顾|复盘)(?:\s*(?:应用|skill))?/i;
export const polite = /^(?:(?:麻烦(?:你|您)?|请(?:你|您)?|帮我|劳驾|谢谢(?:你|您)?|多谢|辛苦了|please\b|thank you\b|thanks\b)\s*)+/i;
export const dateOrTime = /^(?:每个?|本|这|工作日|周|星期|礼拜|日|天|早上|晚上|上午|下午|中午|傍晚|[\d:：零一二三四五六七八九十点时分半]|every|weekdays?|daily|day|morning|evening|at|on|(?:mon|tues|wednes|thurs|fri|satur|sun)day|[ap]m|\s)+$/i;
const reportReference = /(?:这(?:一)?份|本份|该)(?:工作)?报告/;

// Pausing delivery leaves scheduled generation available for local use.
const pause = '(?:暂停|停止|停用|关闭|关掉)';
const scheduledDelivery = '定时(?:推送|发送|投递|通知)';
// A list can start with an unsupported source. Split it before validating
// each item. Keep “提及”, “涉及” and the adverb “及时” intact, but
// the nouns “时间”, “时长” and “时事” introduce another source.
const conjunction = '(?:以及|和|与|(?<!涉|提|触|波|谈|顾|论|普|危|惠)及(?!时(?!间|长|事))|、)';
export const listBoundary = new RegExp(conjunction + '|\\b(?:and|or)\\b', 'i');
export const actionBoundary = /并且|(?<!一)并|同时|然后|接着|且|[！!]/;
const channel = '(?:企业微信|企微|飞书|个人微信|微信)';
const recipients = channel + '(?:' + conjunction + channel + ')*';
const toRecipient = '(?:到|至|给|往)';
const sendVerb = '(?:发送?|推送|投递)';
const routeVerb = sendVerb + toRecipient;
const briefVerb = '(?:' + sendVerb + '|推)';
const briefRoute = briefVerb + toRecipient;
const viaChannel = '(?:通过|使用|用)';
const changeVerb = '(?:只|仅)?(?:' + briefVerb + '|' + viaChannel + ')';
const changeRoute = '改(?:为|成)?(?=' + changeVerb + ')';
export const changedOption = new RegExp('改为(?!' + changeVerb + ')', 'g');
const afterStop = new RegExp('(?:(?:之|以)?后再?|再)(?=' + changeRoute + ')');
const shortPush = new RegExp('推(?=' + toRecipient + ')', 'g');
const route = routeVerb + recipients;
export const reportGeneration = /(?:定时|自动)生成(?:(?:这(?:一)?份|该|本份)?(?:工作)?(?:报告|周报|晨报))?/;
const sharedPause = '(?:' + reportGeneration.source + conjunction + ')?';
const pauseAfterDelivery = scheduledDelivery + '(?:先|暂时)?' + pause;
const pausedDelivery = new RegExp(pause + sharedPause + '(?:' + route + ')?的?(?:所有|全部)?' + scheduledDelivery
  + '|' + pauseAfterDelivery);
// Capture the whole list before splitting independent actions. In
// “暂停发到飞书的定时推送、发到企微的定时推送” both routes are paused.
const routedDelivery = route + '的(?:所有|全部)?' + scheduledDelivery;
export const deliveryOption = new RegExp('^' + pause + '?' + scheduledDelivery + '[了吧啦！!]*$');
const postposedPause = '(?:把|将)?' + recipients + '的' + pauseAfterDelivery;
const leadingPause = new RegExp('(' + pause + sharedPause + routedDelivery + '(?:' + conjunction + routedDelivery + ')*)');
export const pausedRoutes = new RegExp(leadingPause.source + '|' + postposedPause, 'g');
const notification = '(?:定时)?(?:推送|通知|投递|发送)';
const deliveryNoun = '的' + notification;
const nextObject = new RegExp('^\\s*' + conjunction + '\\s*((?:请|先|暂时)?[把将])?.*?' + channel + '(?:发送|推送|投递)?' + deliveryNoun);
const pauseVerb = new RegExp(pause);
// “并” joins actions even when the verb is qualified (“并继续发到…”).
// “和” can instead join two recipients of the same action.
const actionPrefix = '(?:请)?(?:先|暂时)?';
const pauseAction = actionPrefix + pause;
const deliveryBoundary = new RegExp('(?:' + conjunction + '|也)(?=' + pauseAction + '|' + actionPrefix + '(?:把|将|发|推送|投递|改发))');
const noticePause = channel + '的?通知也?' + pauseAction;
const independentPause = new RegExp(conjunction + '(?=' + noticePause + '|' + pauseAction + ')');
const sharedNoticePause = new RegExp('^改(?:' + route + '|用' + channel + '(?:发送?|投递|推送))' + deliveryNoun + conjunction + noticePause);
// “暂停再改发” starts a new action. Keep “不要再改发” together.
// “稍后发到企微的定时推送” still names a delivery, not a new action.
const routePrefix = '(?:请)?(?:只|仅)?';
const namedRoute = routePrefix + route + deliveryNoun;
// “把企微的定时推送暂停后发到飞书的通知也暂停” has two paused objects.
const alsoPaused = namedRoute + '(?:也|请|先|暂时)*' + pause;
const actionEnd = '[了吧啦\\s]*(?=[！!，]|$)';
const pauseEnd = '(?:一下)?' + actionEnd;
const standalonePause = new RegExp('^(?:先|暂时)?[把将]?' + alsoPaused + pauseEnd);
const pausedNotice = (clause: string) => standalonePause.test(clause.trim().replace(polite, ''));
const continueVerb = '(?:请)?(?:仍然?)?(?:照常|照旧|继续|正常)(?:发送?|投递|推送|通知)';
const keepSending = new RegExp('^' + continueVerb);
const trailingPause = new RegExp(pause + pauseEnd);
const trailingJoin = new RegExp(conjunction + '$');
export const continuedDestination = new RegExp('(?:^|[！!，]|' + conjunction + ')\\s*(' + channel + ')' + deliveryNoun + '\\s*' + continueVerb + actionEnd);
// Separate the instruction following a cancellation before checking its
// own verb and restrictions. “取消后勿再发” cannot resume a route.
const afterCancellation = /(?<=取消)(?=(?:之|以)?后|再)/;
// “避免重复发送” asks for one delivery. It does not withdraw the destination.
const deliveryHold = /停发|终止|撤销|切勿|勿|严禁|暂缓|无须|避免(?!重复|多次|反复)|跳过|搁置/;
const skip = actionPrefix + '跳过\\s*';
const skippedChannel = new RegExp(skip + channel);
export const skippedDestination = new RegExp('^' + skippedChannel.source + '[了吧啦！!\\s]*$');
const skippedRecipient = new RegExp('并(?:且)?' + skippedChannel.source, 'g');
export const skipVoice = new RegExp('^' + skip + '语音(?:消息|播报|版)?[了吧啦！!\\s]*$');
// Stopping a format or the *other* channels keeps the named recipient.
const inboxBrief = '(?:工作)?(?:晨报|早报)';
const deliveryTail = '(?:上)?(?:给我|给本人)?(?:即可|就行|就好|就可以)?';
const deliveryEnd = deliveryTail + actionEnd;
const textVersion = '文字(?:版)?(?:' + inboxBrief + ')?';
const writtenOnly = '(?:只|仅)' + sendVerb + textVersion;
const writtenTo = '(?:' + writtenOnly + toRecipient + '|(?:只|仅)[把将]' + textVersion + briefRoute + ')' + channel;
const declineVoice = '(?:(?:停止|暂停)' + sendVerb + '|停发|(?:不(?:要|用|必|需要)?|别|勿|无需)' + sendVerb + '?)语音(?:消息|播报|通知|版)?';
export const textOnly = new RegExp('^' + actionPrefix + '(?:' + declineVoice + '|(?:只|仅)要' + textVersion
  + '|' + writtenOnly + '|' + writtenTo + ')' + deliveryEnd);
const otherRoutes = '其[他它]渠道';
const remainingRoutes = '(?:所有|全部)?' + otherRoutes;
const otherChannelsOnly = new RegExp('^' + remainingRoutes);
const stopOtherRoutes = new RegExp('^(?:停止|暂停)' + routeVerb + otherRoutes + actionEnd);
const documentNotice = '文档(?:更新)?通知';
const stopDocumentNotices = new RegExp('^(?:停发|' + pause + sendVerb + ')(?:' + remainingRoutes + '|' + recipients + ')的?' + documentNotice + actionEnd);
const stopRoute = new RegExp('^(?:先|暂时)?(?:停止|暂停)' + route + actionEnd);
const stopAll = new RegExp('^' + pauseAction + '(?:所有|全部)(?:投递|发送|推送|通知)' + actionEnd);
// A standalone reminder about duplicates is neither a new destination nor
// a prohibition on sending the first copy.
const duplicateReminder = new RegExp('^(?:避免|不要|别|勿|请勿)(?:重复|多次|反复)(?:发送?|推送|投递|通知)(?:(?:这(?:一)?份|该|本份)?' + reportTitle.source + ')?(?:(?:到|至|给|往)' + channel + ')?[了吧啦！!\\s]*$');
const instruction = (clause: string) => clause.trim().replace(polite, '').replace(/^(?:先|暂时)/, '');
function formatActions(clause: string, includeNotices = false) {
  const actions = clause.split(actionBoundary).map(instruction).filter(Boolean);
  return actions.every(item => textOnly.test(item) || writtenRoute.test(item)
    || includeNotices && stopDocumentNotices.test(item)) ? actions : null;
}
// Declining the voice version alone still allows delivery of the text.
export const rejectsDelivery = (clause: string) => negative.test(clause) && !formatActions(clause);
function changeAfterStop(part: string) {
  const change = afterStop.exec(part);
  return change && stopRoute.test(part.slice(0, change.index).trim().replace(polite, '')) ? change : null;
}
const keepsDestination = (text: string) => stopOtherRoutes.test(text) || !!formatActions(text, true);
const inboxTerm = /收件|收取|渠道/;
const withoutDocumentNotices = (text: string) => text.replace(new RegExp(documentNotice, 'g'), '文档');
const inboxItems = (text: string) => text.split(/还有|但/).flatMap(part => part.split(listBoundary));
function heldDelivery(clause: string) {
  const text = instruction(clause);
  if (keepsDestination(text) || stopVoiceBrief.test(text)) return false;
  if (stopAll.test(text) || heldVia.test(text) || stopBriefRoute.test(text)) return true;
  const skipped = skippedChannel.exec(text);
  if (skipped) {
    const object = withoutDocumentNotices(text.slice(skipped.index).split('但保留', 1)[0]!);
    const inbox = inboxItems(object).some(part => !part.includes('文档') && inboxTerm.test(part));
    return sending.test(object) || inbox
      || !(dataRequest(object) || object.includes('文档'));
  }
  return (deliveryHold.exec(text)?.index === 0 || /^(?:停止|暂停)(?:发|推送|投递|通知)/.test(text)) && sending.test(text);
}
export const deliveryTarget = /(?:发送?|投递|推送|送达|sends?|deliver|post)[^，。,\n]{0,64}?(飞书|feishu|lark|企微|企业微信|wecom|个人微信|微信|wechat)/i;
// Require a delivery verb paired with its own destination. A trailing
// “给我” or “即可” does not change it. “发到飞书的…” names an object.
const channelBeforeVerb = '(' + channel + ')(?:发送?|推送|投递)';
const sendVia = new RegExp(viaChannel + channelBeforeVerb);
const heldVia = new RegExp('^' + sendVia.source + deliveryNoun + '(?:也)?' + actionPrefix + '(?:' + pause + '|搁置)' + pauseEnd);
// A following account reference belongs to the document's channel. Do
// not restore unrelated document authorizations elsewhere in the list.
const documentAuthorization = new RegExp(channel + '的?文档的?授权', 'g');
const namedChannel = new RegExp(channel);
const accountReference = /(?:该|这个)(?:账号|平台)/;
const nextRestriction = /、(?:停发|跳过)/;
const retainedItem = new RegExp('但保留[^、]+(?=' + nextRestriction.source + '(?!' + remainingRoutes + '))', 'g');
const reportName = '(?:工作)?(?:晨报|早报|周报)';
const writtenRoute = new RegExp('^(?:[把将]?' + textVersion + actionPrefix + briefRoute + channel
  + '|' + writtenTo + ')' + deliveryEnd);
const stopReport = (report: string) => '(?:' + pause + '(?:[把将]?' + report + briefRoute + recipients
  + '|(?:给|向)' + recipients + sendVerb + report + '|(?:通过|用)' + recipients + sendVerb + report + ')'
  + '|' + report + actionPrefix + '(?:' + pause + briefRoute + '|停发' + toRecipient + ')' + recipients + ')';
const stopBriefRoute = new RegExp('^' + stopReport('(?:' + reportName + '|' + textVersion + ')') + deliveryEnd);
const stopVoiceRoute = stopReport('语音(?:版(?:' + inboxBrief + ')?|' + inboxBrief + ')');
export const stopVoiceBrief = new RegExp('^' + stopVoiceRoute + deliveryEnd);
export const voiceStopBoundary = new RegExp('、(?=' + stopVoiceRoute + deliveryEnd + ')');
const keepInbox = '但保留(?:通过)?(' + channel + ')的?';
const receiveBrief = '(?:收取|接收)' + inboxBrief;
export const retainedBrief = new RegExp(keepInbox + receiveBrief + actionEnd);
const briefNotice = '(?:' + reportName + '|(?:' + reportName + ')?' + notification + ')';
const stoppedInbox = new RegExp('(?:' + briefNotice + '|收件)' + actionEnd);
const stopChannel = new RegExp('^停发' + channel + actionEnd);
const otherInboxStop = '停发' + remainingRoutes + '(?:的?' + briefNotice + ')?';
const stopOtherInboxes = new RegExp('^' + otherInboxStop + actionEnd);
// Only a complete stop on the other inboxes limits delivery. Stopping
// document notices, for example, does not redirect a morning brief.
const onlyInbox = new RegExp(keepInbox + '(?:' + receiveBrief + '|' + inboxBrief + '?(?:收件|推送|通知))'
  + '、' + otherInboxStop
  + '(?:' + conjunction + '(.+))?' + actionEnd);
const nextStop = new RegExp('、(?=停发' + channel + ')');
function recipientNames(clause: string) {
  if (!skippedChannel.test(clause)) return clause;
  return clause.replace(documentAuthorization, (auth, offset) => {
    const scope = clause.slice(offset + auth.length).split(namedChannel, 1)[0]!;
    const reference = accountReference.exec(scope);
    if (!reference) return '';
    const object = scope.slice(reference.index + reference[0].length);
    if (/^的?文档/.test(object)) {
      // “文档更新通知” belongs to the document. A coordinated “晨报通知”
      // can refer to this account only before the next account is named.
      const rest = withoutDocumentNotices(inboxItems(object).slice(1).join(' '));
      if (!sending.test(rest) && !inboxTerm.test(rest)) return '';
    }
    return auth;
  });
}
// “跳过企微文档授权但保留上述晨报推送” names no new inbox.
export function deliveryCandidates(clause: string) {
  const formats = formatActions(clause);
  if (formats) return formats;
  const action = instruction(clause);
  if (stopBriefRoute.test(action) || stopVoiceBrief.test(action) || action.startsWith('停发')) return [];
  const skipped = skippedChannel.exec(clause);
  const keep = clause.indexOf('但保留');
  if (skipped && keep > skipped.index) {
    const original = clause.slice(0, skipped.index);
    const retained = clause.slice(keep).split(nextRestriction, 1)[0]!;
    if (namedChannel.test(retained)) return [original, retained];
    if (accountReference.test(retained)) return [original, clause.slice(skipped.index, keep) + retained];
    return [original];
  }
  return [clause.replace(skippedRecipient, '')];
}
// Only a complete affirmative “通过…发送” clause can supply a new route.
export const standaloneVia = new RegExp('(?:^|，)\\s*(?:请)?(?:只|仅)?通过' + channelBeforeVerb + actionEnd);
export const deliveryVia = new RegExp('(?:只|仅)?(?:使用|用)' + channelBeforeVerb
  + '|\\b(?:only use|use only|use) (feishu|lark|wecom|wechat) to (?:send|deliver|post)\\b', 'i');
// An explicit change comes after the original delivery in the owner's text.
const redirectTo = changeRoute + '(?:只|仅)?(?:' + briefVerb + toRecipient + '?(?:我的)?(' + channel + ')|' + sendVia.source + ')';
const redirect = new RegExp(redirectTo + deliveryEnd);
// A reminder reroute is neither a data request nor the report's route.
// Remove only that action, retaining local-only or opt-out instructions.
const noticeNoun = '(?:通知|提醒|消息)';
const noticeSubject = '(?:' + channel + '的?)?(?:日程|日历|待办|任务|会议|文档(?:更新)?|其[他它])的?' + noticeNoun;
const noticeModifier = '(?:也|都|全部|请|以后|之后|后续|今后|单独|统一|还是|现在|另外|此外|只|仅|再|还)*';
const noticePrefix = '(?:并且?|但是?|而|、)?' + noticeModifier + '[把将]?';
const reportNotice = '(其[他它]|另(?:外)?(?:一)?[份个]?)?(' + reportName + ')的?(?:定时)?任务的?' + noticeNoun;
const title = '《[^》]*》';
const documentTitle = new RegExp(title + '(?=\\s*文档)|(?<=文档\\s*)' + title, 'g');
const changeNotice = new RegExp(title + '|' + noticePrefix + '(?:' + reportNotice + '|(?:其[他它])?' + noticeSubject + ')'
  + noticeModifier + redirectTo + deliveryTail + '[了吧啦！!]*', 'g');
const reportKind = (name?: string) => name?.replace(/^工作|(?:应用|skill)$/gi, '').trim().replace('早报','晨报');
export function reportInstructions(text: string) {
  // A document name can itself contain a request. Keep it in the
  // original quote, out of both the source and destination checks.
  const request = text.replace(documentTitle, '');
  const current = reportKind(remainingRequest(request.replace(changeNotice, '')).match(reportTitle)?.[0]);
  return request.replace(changeNotice, (item, other, report) => {
    if (item.startsWith('《')) return item;
    if (!report || other || current && reportKind(report) !== current) return '，';
    return item.replace(/(?:定时)?任务的?/, '');
  });
}
export function revisedDestination(allowed: string) {
  const current = reportKind(allowed.match(reportTitle)?.[0]);
  for (let part of allowed.split('，').flatMap(c => c.split(actionBoundary)).reverse()) {
    const change = changeAfterStop(part);
    if (change) part = part.slice(change.index + change[0].length);
    if (negative.test(part) || pauseVerb.test(part) || deliveryHold.test(part)) continue;
    const action = instruction(part);
    if (writtenRoute.test(action)) {
      const written = reportKind(action.match(reportTitle)?.[0]);
      if (!written || written === current) return namedChannel.exec(action)?.[0];
    }
    const match = redirect.exec(action);
    if (match) return match[1] ?? match[2];
  }
}
export function explicitDelivery(text: string) {
  if (sendVia.test(text)) return true;
  text = text.replace(shortPush, '推送');
  const target = deliveryTarget.exec(text);
  if (!target) return false;
  // A report may come between the verb and the destination, but the
  // mention must still be the object of a positive delivery instruction.
  const before = target[0].slice(0, -target[1]!.length).trim();
  const after = text.slice(target.index + target[0].length);
  const addressed = /到|至|给|往|用$|^(?:发送?|投递|推送|送达)(?:一条|一份)?$|^(?:sends?|deliver|post)\b/i.test(before);
  return addressed && !/^的(?!私聊)/.test(after);
}
export function sendsVoiceVersion(action: string) {
  if (pauseVerb.test(action) || deliveryHold.test(action) || negative.test(action)) return false;
  const voice = /语音版(?:也要?|要)?(?:发送?|推送?|投递)/.exec(action);
  return !!voice && explicitDelivery(action.slice(voice.index));
}
const pauseList = new RegExp('^(?:先|暂时)?[把将][^把将]*?' + pauseAfterDelivery + '(?:(?:后再?|再)' + alsoPaused + ')?');
const nextDelivery = new RegExp('(?:(?<=' + pause + ')(?:后再?|再)(?!' + alsoPaused + ')'
  + '|(?:后再?|(?<=' + channel + ')再)(?!' + namedRoute + '))'
  + '(?=把|将|' + changeRoute + '|继续发|' + routePrefix + routeVerb + ')');

export function reportFrequency(text: string) {
  const weekly = /每(?:个)?(?:周|星期|礼拜)([一二三四五六日天1-7])|every\s+(monday|tuesday|wednesday|thursday|friday|saturday|sunday)/i.exec(text);
  const weekdays = /工作日|周一至周五|weekday/i.exec(text);
  const daily = /每天|每日|每早|每晚|daily|every day/i.exec(text);
  const repeat = weekdays ? 'weekdays' : weekly ? 'weekly' : daily ? 'daily' : null;
  const match = weekdays ?? weekly ?? daily;
  const prefix = !!match && !text.slice(0,match.index).trim().replace(polite, '') && text[match.index + match[0].length] !== '的';
  return { weekly, repeat, prefix } as const;
}

// “周报，不要做了” cancels the preceding report. Keep independent clauses
// (a lookup, connection or another report) and the original quote intact.
export function remainingRequest(text: string) {
  if (!reportTitle.test(text) || !negative.test(text)) return text;
  const refusal = /^(?:请|也|先|还是|暂时|\s)*(?:(?:不(?:要|用|必|想|需要)?|别|请勿|无需)(?:再|继续|帮我|给我|\s)*(?:做|制作|生成|创建|定制|开发|写)|不要了|不用了|取消)(?:了|吧|啦|了吧)?\s*$/;
  const sentences = text.split(/[。；;.!！\n]/).map(sentence =>
    sentence.split(/[，,]/).map(value => {
      const kind = reportKind(value.match(reportTitle)?.[0]);
      return { value, kind, refused: false };
    }));
  let last: string | undefined;
  const cancelled = new Set<string>();
  for (const part of sentences.flat()) {
    const { kind, value } = part;
    if (last && refusal.test(value)) {
      cancelled.add(last);
      part.refused = true;
      last = undefined;
    } else if (kind) {
      part.refused = refusal.test(value.replace(reportTitle, '')) || refusal.test(value.split(reportTitle).at(-1)!);
      if (part.refused) cancelled.add(kind);
      else last = kind;
    }
  }
  if (!cancelled.size) return text;
  const retained: string[] = [];
  const standalone = (value: string) => connect.test(value)
    || lookup.test(value) && Object.values(accounts).some(pattern => pattern.test(value));
  const hasAccountRequest = sentences.flat().some(p => !p.kind && !negative.test(p.value) && standalone(p.value));
  // Bind the refusal to scheduling itself, not to an earlier predicate
  // such as “别推送” in “别推送但要定时生成这份报告”.
  const declinesSchedule = (clause: string) => {
    const value = clause.replace(reportReference,'').replace(pausedDelivery,'');
    const at = value.indexOf('定时');
    if (at < 0) return false;
    const prefix = value.slice(0,at).trim();
    const action = prefix.split(/但(?:是)?|不过|却|而是|仍(?:然)?要|还要|也要/).at(-1)!;
    // “暂停这份报告的定时” and “把这份报告的定时关掉” target the same schedule.
    const stop = /(?:关掉|关闭|暂停|停用|停止|禁用|撤销|移除|删除)$/;
    const after = value.slice(at + '定时'.length).trim().replace(/[了吧啦]+$/, '');
    if (stop.test(action.replace(/的?(?:(?:所有|全部)的?)?$/, '')) || stop.exec(after)?.index === 0) return true;
    const predicates = action.split(negative);
    const target = predicates.at(-1)!;
    return predicates.length > 1 && !sending.test(target) && !lookup.test(target);
  };
  let previous: string | undefined;
  let listing = false;
  for (const sentence of sentences) {
    // A report owns its sources and delivery instructions, even when they
    // are in separate clauses. A connection or an account lookup stands alone.
    const reports = sentence.filter(p => p.kind && !p.refused);
    let owner = reports[0]?.kind;
    const shared = reports.some(p => !cancelled.has(p.kind!));
    const firstReport = sentence.findIndex(p => p.kind && !p.refused);
    for (const [i, { value, kind, refused }] of sentence.entries()) {
      // Track the list in the original text. Removing a report must not
      // turn a later recipient into another account to connect.
      listing = !kind && !negative.test(value) && inConnectionList(value, listing);
      if (refused) previous = undefined;
      else if (kind) previous = owner = kind;
      if (refused || !value.trim() || kind && cancelled.has(kind)) continue;
      // Only a schedule prefix can start the following report. A title
      // with its own frequency is already a complete scheduling request.
      const timing = reportFrequency(value.trim());
      const refersBack = reportReference.test(value) || /^(?:仅|只)?这(?:一)?份(?:的|不|别|禁止|请勿)/.test(value.trim());
      if (!kind && !refersBack && (dateOrTime.test(value) || timing.prefix)) {
        const following = sentence.slice(i+1);
        const next = following.find(p => p.kind);
        const dailyBrief = owner === '晨报' && timing.repeat === 'daily' && next?.kind === '周报';
        // Repeating a weekday can add a restriction. A new clock time
        // before “另做晨报” starts a separate schedule even on the same day.
        const time = suggestedTime(value);
        const supplements = next ? following.slice(0,following.indexOf(next)).filter(p => reportReference.test(p.value)) : [];
        const sameSchedule = timing.weekly && owner && !cancelled.has(owner) && next?.value.trim().startsWith('另')
          && sentence.slice(0,i).some(p => {
            if (p.kind !== owner || p.refused || reportFrequency(p.value).weekly?.[0] !== timing.weekly?.[0]) return false;
            const earlier = suggestedTime(p.value);
            return !time || earlier === time || !earlier && supplements.length > 0;
          });
        if (next?.kind && !dailyBrief && !reportFrequency(next.value).repeat) {
          if (sameSchedule && time && dateOrTime.test(value) && supplements.some(p => declinesSchedule(p.value))) continue;
          if (next.refused && (!shared || next === sentence[i + 1]) && dateOrTime.test(value)
            && !following.some(p => reportReference.test(p.value))) {
            // “这份报告，每周五下午五点” can fill in a missing day or
            // time for the weekly report, but cannot replace an existing one.
            const before = sentence.slice(0,i);
            if (previous !== '周报' || !before.some(p => reportReference.test(p.value))
              || before.some(p => declinesSchedule(p.value))) continue;
            const prior = retained.join('，');
            const day = reportFrequency(prior).weekly?.[0];
            const clock = suggestedTime(prior);
            if (timing.repeat && (!timing.weekly || day && day !== timing.weekly[0])
              || time && clock && clock !== time) continue;
          }
          if (!next.refused && !sameSchedule) owner = next.kind;
        }
      }
      const independent = hasAccountRequest && (standalone(value) || listing || negative.test(value));
      const scoped = refersBack || (i < firstReport && /第[一1]份/.test(value) && !/第[二2]份/.test(value));
      const common = shared && negative.test(value) && !scoped && (i < firstReport || /另外|此外|两份|所有|任何报告|全部|都不/.test(value));
      if (owner && cancelled.has(owner) && !independent && !common) continue;
      if (!owner && previous && cancelled.has(previous) && sending.test(value) && !negative.test(value) && !independent) continue;
      retained.push(value);
    }
  }
  return retained.join('，');
}

// Separate coordinated restrictions before identifying the object of each
// verb. A delivery opt-out neither grants nor revokes permission to read.
export function separateRestrictions(text: string) {
  // In “待办也不要读” the particle belongs to a single restriction. Only
  // split at 也/又/还 when there are two predicates, as in “待办不看也不发”.
  const join = /(?:并且|而且|以及|也|又|还|且|、|和|并|或|\b(?:and|or)\s+)(?=不|别|请勿|无需|禁止|排除|no\b|not\b|never\b|without\b|don['’]t\b|skip\b)/gi;
  return text.replace(/[^，。；,;.!！\n]+/g, clause => clause.replace(join, (word, index) => {
    const left = clause.slice(0, index);
    if (/^[也又还]$/.test(word) && scopeObjects.some(pattern => pattern.test(left))
      && !negative.test(left) && !/查|读|看|用|接入|连接|绑定/.test(left) && !sending.test(left)) return word;
    return '，';
  }));
}

export const channels = {
  wecom: /企微|企业微信|\bwecom\b|\bwechat work\b/i,
  feishu: /飞书|\bfeishu\b|\blark\b/i,
  weixin: /(?<!企业)微信|\bwechat\b(?! work)|\bweixin\b/i,
};
export const accounts = {
  ...channels,
  minutes: /听记|录音卡|\b(?:qwen\s*note|meeting notes)\b/i,
  docs: /腾讯文档|\btencent docs?\b/i,
};
export const isAppList = (text: string) => /^(?:[、和与及都选要先把好啦的，,。!！.\s]|选择|两个|这两[个项]|\b(?:and|both|please|of them)\b)*$/i
  .test(Object.values(accounts).reduce((s, pattern) => s.replace(pattern, ''), text));
export const inConnectionList = (text: string, listing: boolean) => connect.test(text) || listing && isAppList(text);
export const sourceNames = {
  calendar: /日程|安排|日历|会议|\b(?:calendars?|meetings?|schedules?)\b/i,
  todo: /待办|任务|\b(?:tasks?|to[ -]?dos?)\b/i,
};
// Only a standalone refusal of document access is independent of the
// account and inbox. A list can also contain an explicit channel refusal.
// Exempt only a document-specific refusal. “不要读取企微任何资料或文档”
// must keep the entire account out of both the preview and identity probe.
export const documentAccess = new RegExp('^' + actionPrefix + '(?:不(?:要|用|必)?|别|拒绝|无需|勿)(?:再)?'
  + '(?:授权|查(?:看)?|读(?:取)?|阅读|看)(?:(?:' + channel + '|腾讯)的?)?文档(?:权限)?[了吧啦！!\\s]*$');
const dataRequest = (text: string) => lookup.test(text) || /资料/.test(text) || documentAccess.test(text)
  || Object.values(sourceNames).some(pattern => pattern.test(text));
// Only a named data source belongs to the read scope. A bare channel
// ("跳过企微") and a delivery ("跳过企微通知") remain delivery options.
const skippedSource = new RegExp('(?:^|并且?|[，。；,;.！!\\n])\\s*' + skip + '(?:(' + channel
  + ')的?)?(' + Object.values(sourceNames).map(pattern => pattern.source).join('|') + ')(?:事项)?(?:查询|读取)?(?=\\s*(?:$|[，。；,;.！!\\n]))', 'gi');
export const readRestrictions = (text: string) => text.replace(skippedSource, '，不读$1$2');
const scopeObjects = Object.values({ ...accounts, ...sourceNames })
  .map(pattern => new RegExp('(?:' + pattern.source + ')\\s*$', 'i'));
type Channel = keyof typeof channels;
const names = Object.keys(channels) as Channel[];
// A refusal applies to the delivery verb whatever the payload is. Words
// inside a data description (“产品发布”, “推广数据”) are not instructions.
// Modifiers before “发布” are open-ended. A data exclusion has its own
// object (“不包括产品发布会相关的待办”), unlike “别把待办发布出去”.
const declinedSend = /(?:不|别|请勿|无需|禁止)(?:(?!包括|涉及|待办|任务|日程|日历|产品发布)[^读查含看把将，。；,;.!！\n])*?(?:[把将][^，。；,;.!！\n]*?)?(?:发布|推(?!广|进|动|销|迟|后|理|荐))/;
const deliveryVerb = /(?<!开)发(?!布|票|货|展|现|生|行)|推(?=送|给|到|至|向|我|飞书|企微|企业微信|微信|消息|通知|晨报|周报|这|那|任何|过来|出去|了|吧|[！!。？?]|\s*$)|送达|接收|投递|通知|\b(?:send|deliver|push|post|notify)\b/i;
export const sending = new RegExp(declinedSend.source + '|' + deliveryVerb.source, 'i');
export const local = /(?:仅|只)(?:在|限于|留在)?(?:本地|工作区)|(?:仅|只)(?:在|限于)(?:当前|我的|本)?工作区|(?:仅|只)(?:保留|保存|存|留)|(?:保存|留|存)(?:在|到|于)?(?:当前|我的|本)?工作区|工作区(?:内)?(?:保存|留存)|本地保存|save locally|(?:workspace|local|save)[ -]only|save (?:it )?(?:to|in) (?:my |the )?workspace/i;

export function deliveryScope(input: string[]) {
  const clauses: string[] = [];
  for (const clause of input) {
    const previous = clauses.at(-1);
    if (previous && skippedChannel.test(previous) && !onlyInbox.test(previous)
        && clause.startsWith('停发') && onlyInbox.test(previous + '、' + clause)) {
      clauses[clauses.length - 1] += '、' + clause;
    } else clauses.push(clause);
  }
  // “发到飞书并停止定时推送到企微” has two independent predicates.
  // Use the same split for the destination and the exclusions, in either order.
  const paused = (c: string) => pausedDelivery.test(c.replace(reportReference,'')) || pausedNotice(c);
  const splitActions = (part: string) => {
    if (negative.test(part) || !paused(part)) return [part];
    // Keep the entire object of a trailing pause, including its internal “再”.
    const action = part.trim().replace(polite,'');
    const list = action.match(pauseList)?.[0];
    if (!list) return part.split(nextDelivery);
    return [list, ...action.slice(list.length).split(nextDelivery)];
  };
  const splitObjects = (action: string) => {
    if (pauseList.test(action.trim().replace(polite,'')) || pausedNotice(action)) return [action];
    const pieces = action.split(leadingPause);
    // A second named object can contain modifiers. Keep it with the pause
    // until the next action instead of inferring a new positive instruction.
    for (let i = 2; i < pieces.length; i += 2) {
      const tail = pieces[i]!;
      const object = tail.match(nextObject);
      // A negative prefix (“请不要把…”) must stay with its instruction.
      if (!object || negative.test(object[0])) continue;
      // Check only this object's predicate. “通知统一改发到飞书” changes the
      // destination, while “通知和发到个人微信的提醒” continues the list.
      const rest = tail.slice(object[0].length);
      const predicate = rest.split(listBoundary, 1)[0]!.split(afterCancellation, 1)[0]!;
      // Only the new instruction supplies a destination. A channel inside
      // “原来发到个人微信的通知” describes the old delivery.
      if (sending.test(predicate) && names.some(name => channels[name].test(predicate))) {
        pieces[i] = rest;
        continue;
      }
      // “发到飞书的通知照常发” retains the named destination.
      if (keepSending.test(predicate.trim())) continue;
      // “把/将” starts its own instruction unless it also asks to pause.
      if (object[1] && !pauseVerb.test(predicate)) continue;
      // “通知取消、改发到飞书” starts a new action. A further named
      // notification stays paused unless explicitly kept running.
      const following = rest.slice(predicate.length);
      const next = following.match(nextObject)?.[0];
      const resume = negative.test(predicate) && !negative.test(following) && !pauseVerb.test(following)
        && !deliveryHold.test(following) && !/停|禁/.test(following)
        && (next ? keepSending.test(following.slice(next.length).trim()) : explicitDelivery(following));
      pieces[i-1] += resume ? object[0] + predicate : tail;
      pieces[i] = resume ? following : '';
    }
    return pieces.flatMap((part, index) => index % 2 ? [part] : part.split(deliveryBoundary));
  };
  const followingPauses: string[] = [];
  const parts = clauses.flatMap(c => {
    const retains = skippedChannel.test(c) && c.includes('但保留');
    const actions = c.split(actionBoundary).flatMap(part => {
      if (retains && !skippedChannel.test(part) && nextStop.test(part)) return part.split(nextStop);
      // Keep the affirmative request intact for destination selection. A
      // later stop in this action still applies to its own named recipient.
      if (skippedChannel.test(part)) part = part.replace(retainedItem, '');
      const change = changeAfterStop(part);
      // Only a pause on the changed route itself cancels that route.
      if (change) {
        const rest = part.slice(change.index + change[0].length);
        const [changed, ...others] = rest.split(independentPause);
        if (!pauseVerb.test(changed!) && !sharedNoticePause.test(rest)) {
          const result = [part.slice(0, change.index), changed!];
          for (const other of others) {
            // Scheduled delivery lists use the same split below, including
            // any explicit continuation after the paused notification.
            if (keepsDestination(instruction(other))) continue;
            const last = other.split(listBoundary).at(-1)!;
            const endsInPause = trailingPause.test(last);
            const otherChannels = otherChannelsOnly.test(last);
            if (endsInPause && !otherChannels && /^(?:所有|全部)/.test(last) && !names.some(name => channels[name].test(last))) {
              followingPauses.push(last);
              continue;
            }
            const stopsLast = heldDelivery(last) || endsInPause && !otherChannels;
            if (paused(other) && !stopsLast) result.push(other);
            else {
              // A final stop belongs to its own recipient when the preceding
              // instruction explicitly keeps another notification running.
              const prior = other.slice(0, other.length - last.length).replace(trailingJoin, '');
              if (paused(prior) && continuedDestination.test(prior)) {
                result.push(prior);
                followingPauses.push(last);
              } else followingPauses.push(other);
            }
          }
          return result;
        }
      }
      const at = part.indexOf('再');
      return at > 0 && pausedNotice(part.slice(0, at)) ? [part.slice(0, at), part.slice(at + 1)] : [part];
    });
    if (paused(c) || actions.some(pausedNotice)) return actions.flatMap(splitActions).flatMap(splitObjects);
    return actions.some(heldDelivery) ? actions : [c];
  }).filter(part => !duplicateReminder.test(part.trim().replace(polite, '')));
  const refused = (c: string) => rejectsDelivery(c) || heldDelivery(c);
  const allowed = parts.filter(c => !refused(c) && !paused(c)).join('，');
  if (clauses.some(c => local.test(c) && !negative.test(c))) return { allowed, excludedFor: () => [...names] };
  const excluded = new Set<Channel>();
  let stopOthers = false;
  let retainedInbox: string | undefined;
  for (const clause of clauses) {
    if (!skippedChannel.test(clause)) continue;
    const only = onlyInbox.exec(clause);
    if (!only) continue;
    retainedInbox = only[1]!;
    const additional = inboxItems(withoutDocumentNotices(only[2] ?? ''));
    for (const name of names) {
      const alsoStopped = additional.some(item => channels[name].test(item)
        && (stoppedInbox.test(item) || stopChannel.test(item)) && !continuedDestination.test(item));
      if (!channels[name].test(retainedInbox) || alsoStopped) excluded.add(name);
    }
  }
  for (const clause of [...parts.filter(c => refused(c) || paused(c)), ...followingPauses]) {
    if (stopOtherInboxes.test(instruction(clause))) {
      stopOthers = true;
      continue;
    }
    const delivery = sending.test(clause);
    if (!delivery && dataRequest(clause)) continue;
    const named = recipientNames(clause);
    const mentioned = names.filter(name => channels[name].test(named));
    for (const name of !mentioned.length && delivery ? names : mentioned) excluded.add(name);
  }
  // “其他渠道” is relative to the explicitly requested recipient. Resolve
  // it after both the desktop and Skill editors have selected a candidate.
  const excludedFor = (destination?: Channel | null) => stopOthers
    ? names.filter(name => name !== destination || excluded.has(name)) : Array.from(excluded);
  return { allowed, excludedFor, retainedInbox };
}
