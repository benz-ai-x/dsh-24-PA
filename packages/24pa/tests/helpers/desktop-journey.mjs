// A scripted model chooses tools and identifies the owner's spans. IDs, clock,
// permission checks, choices, actual mutations and undo history are never mocked.
const prepare = {
  action: 'desktop_prepare', drafts: [
    { kind: 'event', title: '产品讨论', day: 'tomorrow', time: '14:00', end: '14:30', quote: '明天 14:00 到 14:30 安排产品讨论' },
    { kind: 'event', title: '选题会', time: '16:00', end: '16:30', quote: '16:00 到 16:30 安排选题会' },
    { kind: 'todo', title: '准备讨论提纲', time: '12:00', quote: '中午十二点前记一条待办，准备讨论提纲' },
  ],
};

export const journey = {
  prepare: ['帮我接入飞书和企微，工作日早上八点把晨报发到飞书，明天 14:00 到 14:30 安排产品讨论，16:00 到 16:30 安排选题会，中午十二点前记一条待办，准备讨论提纲', prepare],
  sync: ['把产品讨论和准备讨论提纲同步到飞书', { action: 'desktop_adjust', target: 'feishu' }],
  pause: ['企微先跳过', { action: 'desktop_adjust', kind: 'access', target: 'wecom', paused: true }],
  postpone: ['会议推迟半小时', { action: 'desktop_adjust', kind: 'event', shiftMinutes: 30 }],
  invalid: ['第三场', { action: 'desktop_choose' }],
  second: ['第二场', { action: 'desktop_choose' }],
  undo: ['撤销', { action: 'desktop_reverse' }],
  redo: ['重做', { action: 'desktop_reverse' }],
  another: ['再记一条待办，明天下午五点前提醒我整理反馈', { action: 'desktop_prepare', drafts: [
    { kind: 'todo', title: '整理反馈', day: 'tomorrow', time: '17:00', quote: '明天下午五点前提醒我整理反馈' },
  ] }],
  review: ['明天 14:00 到 15:00 安排评审会', { action:'desktop_prepare' }],
  delay: ['把评审会推迟半小时', { action:'desktop_adjust' }],
  later: ['评审会晚半小时开始', { action:'desktop_adjust' }],
  move: ['评审会后移三十分钟', { action:'desktop_adjust' }],
  negative: ['评审会不要后移三十分钟', { action:'desktop_adjust' }],
  chat: ['我喜欢评审会的节奏', { action:'desktop_adjust' }],
  delegate: ['让小王整理反馈', { action:'desktop_prepare' }],
  bothTodos: ['待办推迟半小时', { action: 'desktop_adjust', kind: 'todo', shiftMinutes: 30 }],
  secondTodo: ['第二条', { action: 'desktop_choose' }],
};

export const modelSteps = id => [
  { tool: { name: 'pa24_workspace', input: { action: journey[id][1].action } } },
  { text: JSON.stringify({ risk: 'low', decision: 'allow' }) },
  { text: '请核对工作区中的本次结果。' },
];
