import { digest } from './desktop-intent.js';
import type { DesktopItem } from './desktop-journal.js';
import { accounts, channels, primaryReport, readPlatforms, reportChannel, type Requirement } from './requirement.js';
import { applicationSchedule } from './skill-app-draft.js';

// Preparation of a source is distinct from a request to query it now.
export function asksForWecomRead(request: Requirement, service: string) {
  return request.intent === 'prepare' && request.queries.some(query => query === service);
}

/** Calendar and todo retain their historical WeCom-only meaning in SQLite.
 * A report's inputs and its delivery channel never grant connector access. */
export function desktopGoal(request: Requirement, quote: string, id: string, zone: string): DesktopItem[] {
  if (request.intent !== 'prepare') return [];
  const sourceId = 'goal-' + digest(id).slice(0, 32);
  const step = (title: string): DesktopItem => ({ id: sourceId + '-' + title, sourceId, kind: 'goal', title, quote });
  const items = request.reads.map(step);
  for (const app of accounts) {
    if (!request.accounts.includes(app) || request.reads.some(s => readPlatforms[s] === app)) continue;
    items.push({ ...step(app), ...(request.deferred.includes(app) && { paused:true }) });
  }

  const report = primaryReport(request);
  if (!report) return items;
  const { format, repeat, time, timeZone, weekdays } = report;
  const channel = reportChannel(report);
  const excludedChannels = report.delivery === 'none' ? [...channels] : report.excludedChannels;
  const target = channel === 'feishu' || channel === 'wecom' ? channel : undefined;
  // Weekly, WeChat and explicit time zones require the full schedule form.
  // Do not manufacture missing choices to fill that form.
  const full = repeat === 'weekly' || channel === 'weixin' || timeZone && timeZone !== zone;
  if (full && (!time || !repeat || report.delivery === 'unspecified' && !excludedChannels.length))
    throw new Error('请补充晨报时间、频率和本人接收渠道中缺少的部分。');
  if (format !== 'text') items.push({ ...step('voice'), ...(format === 'listen' && { listenOnly:true }) });
  items.push({ ...step('brief'), kind:'brief', title:'工作晨报', ...(time && { time }),
    ...(repeat && repeat !== 'weekly' && { repeat }), ...(target && { target }),
    ...(excludedChannels.length && { excludedChannels }),
    ...(full && { briefSchedule:applicationSchedule({ repeat, weekdays, time, timeZone, channel, voice:format === 'voice' }, zone) }) });
  return items;
}
