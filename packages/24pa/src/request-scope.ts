// Interpret restrictions before inferring steps or applying a saved notification
// preference. A prohibition can follow the noun ("日程不要读") or precede it.
export const negative = /不(?!仅|论|同|少)|(?<!分|特|区)别|无需|拒绝|取消|禁止|排除|除外|而非|请勿|\b(?:no|not|never|without|don['’]t|exclude|excluding|except|skip|avoid)\b/i;
export const oneOff = /提醒我|一次性|临时|明天|\b(?:remind me|tomorrow|one[ -](?:off|time))\b/i;

// Separate coordinated restrictions before identifying the object of each
// verb. A delivery opt-out neither grants nor revokes permission to read.
export function separateRestrictions(text: string) {
  return text.replace(/(?:并且|而且|以及|也|又|还|且|、|和|并|或|\b(?:and|or)\s+)(?=不|别|请勿|无需|禁止|排除|no\b|not\b|never\b|without\b|don['’]t\b|skip\b)/gi, '，');
}

export const channels = {
  wecom: /企微|企业微信|\bwecom\b|\bwechat work\b/i,
  feishu: /飞书|\bfeishu\b|\blark\b/i,
  weixin: /(?<!企业)微信|\bwechat\b(?! work)|\bweixin\b/i,
};
type Channel = keyof typeof channels;
const names = Object.keys(channels) as Channel[];
export const sending = /(?<!开)发|推(?!迟|后|理|荐)|送达|接收|投递|通知|\b(?:send|deliver|push|post|notify)\b/i;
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
