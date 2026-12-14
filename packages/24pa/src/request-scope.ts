// Interpret restrictions before inferring steps or applying a saved notification
// preference. A prohibition can follow the noun ("日程不要读") or precede it.
export const negative = /不(?!仅|论|同|少)|(?<!分|特|区)别|无需|拒绝|取消|禁止|排除|除外|而非|请勿|\b(?:no|not|never|without|don['’]t|exclude|excluding|except|skip|avoid)\b/i;
export const oneOff = /提醒我|一次性|临时|明天|\b(?:remind me|tomorrow|one[ -](?:off|time))\b/i;

// Separate coordinated restrictions before identifying the object of each
// verb. A delivery opt-out neither grants nor revokes permission to read.
export function separateRestrictions(text: string) {
  // In “待办也不要读” the particle belongs to a single restriction. Only
  // split at 也/又/还 when there are two predicates, as in “待办不看也不发”.
  const join = /(?:并且|而且|以及|也|又|还|且|、|和|并|或|\b(?:and|or)\s+)(?=不|别|请勿|无需|禁止|排除|no\b|not\b|never\b|without\b|don['’]t\b|skip\b)/gi;
  return text.replace(/[^，。；,;.!！\n]+/g, clause => clause.replace(join, (word, index) => {
    const left = clause.slice(0, index);
    if (/^[也又还]$/.test(word) && /(?:日程|日历|安排|会议|待办|任务|飞书|企微|微信|听记|录音卡|文档)\s*$/.test(left)
      && !negative.test(left) && !/查|读|看|用|接入|连接|绑定/.test(left) && !sending.test(left)) return word;
    return '，';
  }));
}

export const channels = {
  wecom: /企微|企业微信|\bwecom\b|\bwechat work\b/i,
  feishu: /飞书|\bfeishu\b|\blark\b/i,
  weixin: /(?<!企业)微信|\bwechat\b(?! work)|\bweixin\b/i,
};
type Channel = keyof typeof channels;
const names = Object.keys(channels) as Channel[];
export const sending = /(?<!开)发|推(?=送|给|到|至|向|我|飞书|企微|企业微信|微信|消息|通知|晨报|周报|这|那|任何|过来|出去|了|吧|[！!。？?]|\s*$)|送达|接收|投递|通知|\b(?:send|deliver|push|post|notify)\b/i;
export const local = /(?:仅|只)(?:在|限于|留在)?(?:本地|工作区)|(?:仅|只)(?:在|限于)(?:当前|我的|本)?工作区|(?:仅|只)(?:保留|保存|存|留)|(?:保存|留|存)(?:在|到|于)?(?:当前|我的|本)?工作区|工作区(?:内)?(?:保存|留存)|本地保存|save locally|(?:workspace|local|save)[ -]only|save (?:it )?(?:to|in) (?:my |the )?workspace/i;

export function deliveryExclusions(clauses: string[]) {
  if (clauses.some(c => local.test(c) && !negative.test(c))) return [...names];
  const excluded = new Set<Channel>();
  for (const clause of clauses) {
    if (!negative.test(clause)) continue;
    const delivery = sending.test(clause);
    if (!delivery && /读|查|看|日历|日程|待办|\b(?:read|check|calendar|tasks?)\b/i.test(clause)) continue;
    const mentioned = names.filter(name => channels[name].test(clause));
    for (const name of !mentioned.length && delivery ? names : mentioned) excluded.add(name);
  }
  return Array.from(excluded);
}
