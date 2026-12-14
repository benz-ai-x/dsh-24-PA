// Separate model-quality evaluations. Read actual recorded raw completions,
// never a default answer or the expected result of the test.
import { readFileSync } from 'node:fs';
import { parseRequirement } from '../../lib/requirement.js';

const path = process.env.PA24_REQUIREMENT_RESPONSES;
if (!path) throw Error('请指定 PA24_REQUIREMENT_RESPONSES，格式见 tests/eval/README.md');
const results = new Map();
for (const line of readFileSync(path, 'utf8').split('\n').filter(Boolean)) {
  const { entry, text, output } = JSON.parse(line);
  const key = JSON.stringify([entry, text]);
  if (results.has(key)) throw Error('重复的模型样本 ' + key);
  results.set(key, output);
}
export function replay(text, entry) {
  const key = JSON.stringify([entry, text]);
  if (!results.has(key)) throw Error('缺少模型输出 ' + key);
  return parseRequirement(results.get(key));
}
