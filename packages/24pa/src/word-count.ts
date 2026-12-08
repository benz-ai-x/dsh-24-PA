const segmenter = new Intl.Segmenter('zh', { granularity: 'word' });

/** Word-like segments across Chinese, English and mixed text; punctuation does not count. */
export function wordCount(text: string): number {
  let count = 0;
  for (const segment of segmenter.segment(text)) if (segment.isWordLike) count += 1;
  return count;
}
