/** A question, withdrawal or deferred decision cannot authorize an immediate write. */
export function assertWriteConsent(words: string, scope: 'whole' | 'start' = 'whole'): string {
  const compact = words.normalize('NFKC').replace(/\s+/gu, '');
  const unclear = /[?不没别勿或吗么呢哪谁几怎啥]|有无|何时|何人|多少|请问|禁止|无需|未确认|暂缓|取消授权|撤回|撤销|作废|取消了|失效|搁置|算了|暂停|放弃|如果|假如|假设|的话|视情况|能否|是否|可否|还是|也许|可能|考虑|如何/u;
  const match = unclear.exec(compact);
  if (match && (scope === 'whole' || match.index === 0)) throw new Error('本次写入的意图不明确，请主人直接确认要办理的动作。');
  return compact;
}
