const normalize = (text: string) => text.normalize('NFKC').replace(/\s+/gu, '');

/** A question, withdrawal or deferred decision anywhere in the command
 * precludes a write. Only a single character inside a verified modifier
 * can belong to the object of an action. Never stop at the first match. */
export function assertWriteConsent(words: string, modifier?: { start: number; end: number }): string {
  const compact = normalize(words);
  const start = modifier && normalize(words.slice(0, modifier.start)).length;
  const end = modifier && normalize(words.slice(0, modifier.end)).length;
  const unclear = /[?不没别勿或吗么呢哪谁几怎啥]|有无|何时|何人|多少|请问|禁止|无需|未确认|暂缓|取消授权|撤回|撤销|作废|取消了|失效|搁置|算了|暂停|放弃|如果|假如|假设|的话|视情况|能否|是否|可否|还是|也许|可能|考虑|如何/gu;
  for (const match of compact.matchAll(unclear)) {
    if (start !== undefined && end !== undefined && match[0].length === 1 && match.index >= start && match.index < end) continue;
    throw new Error('本次写入的意图不明确，请主人直接确认要办理的动作。');
  }
  return compact;
}
