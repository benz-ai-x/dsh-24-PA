import { it, expect } from 'vitest';
import { DEFAULT_CONFIG, validateConfig } from '../../lib/config.js';
import { draftDefaults, quietUntil, validatePreferences } from '../../lib/preferences.js';
import { prepareDrafts } from '../../lib/desktop-intent.js';
import { desktopArgs } from '../../lib/desktop-work.js';
import { effectiveSources } from '../../lib/source-config.js';
import { mergeWorkspaceConfiguration } from '../../lib/workspace-config.js';
import { volcengineTts } from '../../lib/tts.js';
import { budgetSummary } from '../../lib/model-budget.js';

it.each([{ name: 'x'.repeat(33) }, { quiet: true, quietEnd: '22:00' }, { quietStart: '24:00' },
  { reminderMinutes: -1 }, { reminderMinutes: 1.5 }, { notify: 'sms' }, { todoFilter: 'hidden' }, { calendar: 'weixin' }, { extra: true },
])('无效偏好不可发布 %j', preferences => {
  expect(() => validateConfig({ ...DEFAULT_CONFIG, preferences })).toThrow(/preferences/);
});

it('跨日、整点和夏令时均按工作区当地时钟，间隔左闭右开', () => {
  const prefs = validatePreferences({ quiet: true });
  const until = (at, zone = 'Asia/Shanghai') => quietUntil(prefs, zone, Date.parse(at))?.toISOString();
  expect(until('2026-03-01T13:59:59Z')).toBeUndefined();
  expect(until('2026-03-01T14:00:00Z')).toBe('2026-03-02T00:00:00.000Z');
  expect(until('2026-03-01T23:30:26Z')).toBe('2026-03-02T00:00:00.000Z');
  expect(until('2026-03-02T00:00:00Z')).toBeUndefined();
  expect(until('2026-03-08T04:00:00Z', 'America/New_York')).toBe('2026-03-08T12:00:00.000Z');
  expect(until('2026-11-01T03:00:00Z', 'America/New_York')).toBe('2026-11-01T13:00:00.000Z');
});

it('只为明示同步的新草稿建议默认来源，保留原文、明确平台和既有时间，提前提醒进入对应确认参数', () => {
  const prefs = validatePreferences({ reminderMinutes: 20, calendar: 'wecom' });
  const defaults = draftDefaults(prefs, effectiveSources(DEFAULT_CONFIG));
  const prepare = (quote, args = {}) => prepareDrafts([], { id: 'a', text: quote },
    [{ quote, kind: 'event', title: '面试', time: '14:00', ...args }], '2026-11-02', 45, defaults)[0];
  expect(prepare('面试').target).toBeUndefined();
  expect(prepare('同步面试', { syncQuote:'同步' })).toMatchObject({ reminderMinutes: 20, target: 'wecom', end: '14:45', defaultMinutes: 45 });
  expect(prepare('同步面试到飞书，14:00 至 15:00', { end: '15:00', endQuote:'15:00', target: 'feishu', syncQuote:'同步面试到飞书' })).toMatchObject({ end: '15:00', target: 'feishu' });
  const proof = { target: { domain: 'calendar' } };
  expect(desktopArgs(proof).reminderMinutes).toEqual([5]);
  expect(desktopArgs({ ...proof, reminderMinutes: 0 }).reminderMinutes).toEqual([0]);
});

it('只改一项保留其他偏好，上限留空与零不同', () => {
  const initial = { ...DEFAULT_CONFIG, preferences: { name: '林', notify: 'wecom' } };
  const merged = validateConfig(mergeWorkspaceConfiguration(initial, { preferences: { todoFilter: 'assigned' } }));
  expect(merged.preferences).toMatchObject({ name: '林', notify: 'wecom', todoFilter: 'assigned' });
  expect(merged.sources).toBeNull();
  expect(budgetSummary([], { ...merged.budget, maxRequests: null }).reasons).toHaveLength(0);
  expect(budgetSummary([], { ...merged.budget, maxRequests: 0 }).reasons).toHaveLength(1);
});

it('云合成按倍率传入语速，默认保持原请求；不实际联网', async () => {
  const tts = { ...DEFAULT_CONFIG.tts, engine: 'volcengine', voice: 'zh_female_cancan_uranus_bigtts' };
  expect(() => validateConfig({ ...DEFAULT_CONFIG, tts: { ...tts, speed: 1.51 } })).toThrow(/tts.speed/);
  for (const [speed, expected] of [[1, undefined], [1.3, 30], [0.7, -30]]) {
    let sent;
    const synth = volcengineTts({ ...tts, speed }, 'fixture', async (_, init) => {
      sent = JSON.parse(init.body).req_params.audio_params;
      return new Response(JSON.stringify({ code: 0, data: 'YWJj' }));
    });
    await synth('今日安排');
    expect(sent.speech_rate).toBe(expected);
  }
});
