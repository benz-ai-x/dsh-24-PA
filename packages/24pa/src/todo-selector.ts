import type { SourcePlatform } from './source-config.js';

export function todoPlatform(selector: string): SourcePlatform | null {
  if (selector === '飞书') return 'feishu';
  if (selector === '企微' || selector === '企业微信') return 'wecom';
  return null;
}
