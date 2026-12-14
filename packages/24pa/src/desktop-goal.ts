import { digest, requireInstruction } from './desktop-intent.js';
import type { DesktopItem } from './desktop-journal.js';

// Recognize a narrow read request. Everything else stays with the normal
// conversation. This produces local items only, never a capability or grant.
function morningTime(text: string) {
  const match = /(?:早上|上午|早晨|早)?([01]?\d|2[0-3]|[一二三四五六七八九十])(?:[:：]([0-5]\d)|[点时](半|[0-5]?\d分?)?|\s*am\b)/i.exec(text);
  if (!match) return;
  const hour = Number(match[1]) || '零一二三四五六七八九十'.indexOf(match[1]!);
  if (hour < 0) return;
  const minute = match[2] || (match[3] === '半' ? '30' : match[3]?.replace('分', '') || '00');
  return String(hour).padStart(2, '0') + ':' + minute.padStart(2, '0');
}

export function desktopGoal(raw: unknown, request: string): DesktopItem[] {
  if (typeof raw !== 'string') return [];
  const text = raw.trim();
  const read = text.split(/以后|随后|之后|将来|然后|[，,。;；\n]|and then/i)[0] || '';
  if (!/企微|企业微信|wecom/i.test(read) || !/查|看|读|列出|show|check|read|list/i.test(read)
    || /不查|别查|不要|不用|不看|不读|不接企微|明天|昨天|周[一二三四五六日]|下周|本周|明日|昨天|创建|添加|取消|写入|删除|修改|tomorrow|yesterday|week\b|do not|don't|create|update|delete/i.test(read)) return [];
  const services = [/日历|日程|安排|calendar|schedule/i.test(read) && 'calendar', /待办|任务|todos?|tasks?/i.test(read) && 'todo'].filter(Boolean);
  if (!services.length) return [];
  requireInstruction({ id: request, text });
  const sourceId = 'goal-' + digest(request).slice(0, 32);
  const step = (title: string): DesktopItem => ({ id: sourceId + '-' + title, sourceId, kind: 'goal', title, quote: text });
  const items = services.map(service => step(String(service)));
  if (/个人微信|微信私聊|wechat/i.test(text) && !/不接(?:入)?个人微信|不用个人微信|without wechat/i.test(text)) items.push(step('weixin'));
  if (/晨报|早报|morning brief/i.test(text) && !/不(?:要|用|设|开|发).{0,4}(?:晨报|早报)|no morning brief/i.test(text)) {
    const when = text.slice(read.length);
    const time = morningTime(when);
    const repeat = /工作日|weekday/i.test(when) ? 'weekdays' : /每天|每日|daily|every day/i.test(when) ? 'daily' : undefined;
    const target = /飞书|feishu|lark/i.test(when) && !/不接飞书|不发飞书|without feishu/i.test(when) ? 'feishu'
      : /企微|企业微信|wecom/i.test(when) ? 'wecom' : undefined;
    items.push({ ...step('brief'), kind: 'brief', title: '工作晨报', ...(time && { time }), ...(repeat && { repeat }), ...(target && { target }) });
  }
  return items;
}
