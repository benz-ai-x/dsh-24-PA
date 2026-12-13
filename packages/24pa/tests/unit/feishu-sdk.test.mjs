import { expect, it, vi } from 'vitest';
import { EventDispatcher } from '@larksuiteoapi/node-sdk';
import { sdkReceiver } from '../helpers/feishu-sdk.mjs';

const header = { app_id: 'cli_test_app', tenant_key: 'team', event_id: 'evt', event_type: 'im.message.receive_v1' };
const message = {
  sender: { sender_id: { open_id: 'owner' }, tenant_key: 'sender-tenant' },
  message: { message_id: 'msg', parent_id: 'receipt', chat_id: 'chat', chat_type: 'p2p',
    message_type: 'text', content: JSON.stringify({ text: '改到明天下午' }) },
};

it('飞书 SDK 私聊保留事件、应用、企业、消息和引用身份，不能用发送者企业或本地应用补齐缺失身份', async () => {
  const events = [];
  const receive = await sdkReceiver(async event => { events.push(event); });
  await receive(header, message);
  await receive({ ...header, app_id: 'other', tenant_key: 'foreign' }, message);
  await receive({ event_type: header.event_type }, message);
  expect(events).toMatchObject([
    { eventId: 'evt', appId: 'cli_test_app', tenantKey: 'team', senderOpenId: 'owner', kind: 'message',
      messageId: 'msg', parentMessageId: 'receipt', chatId: 'chat', text: '改到明天下午' },
    { appId: 'other', tenantKey: 'foreign' },
    { eventId: 'msg', appId: '', tenantKey: '' },
  ]);
});

it('飞书 SDK 同一审核卡回调重投保留原事件号，下一次点击有独立事件号', async () => {
  const events = [];
  const receive = await sdkReceiver(async event => { events.push(event); });
  const card = { operator: { open_id: 'owner' }, context: { open_message_id: 'card', open_chat_id: 'chat' },
    action: { value: { op: 'approve', version: 2 } } };
  for (const event_id of ['first', 'first', 'next']) {
    await receive({ ...header, event_id, event_type: 'card.action.trigger' }, card);
  }
  expect(events.map(event => event.eventId)).toEqual(['first', 'first', 'next']);
  for (const event of events) expect(event).toMatchObject({ appId: 'cli_test_app', tenantKey: 'team', senderOpenId: 'owner',
    kind: 'card', messageId: 'card', chatId: 'chat', cardAction: { value: card.action.value, message: 'card' } });
});

it('兼容原始事件信封，嵌套事件头优先于外层同名字段', async () => {
  const events = [];
  const registration = vi.spyOn(EventDispatcher.prototype, 'register');
  try {
    await sdkReceiver(async event => { events.push(event); });
    const [handlers] = registration.mock.calls.find(([group]) => group[header.event_type]);
    await handlers[header.event_type]({ event_id: 'outer', app_id: 'outer', tenant_key: 'outer', header, event: message });
    await handlers['card.action.trigger']({ app_id: 'outer', header: { ...header, event_type: 'card.action.trigger', app_id: undefined },
      event: { operator: { open_id: 'owner' }, context: { open_message_id: 'card' } } });
    expect(events).toMatchObject([
      { eventId: 'evt', appId: 'cli_test_app', tenantKey: 'team', kind: 'message', parentMessageId: 'receipt' },
      { eventId: 'evt', appId: '', tenantKey: 'team', kind: 'card', messageId: 'card' },
    ]);
  } finally {
    registration.mockRestore();
  }
});
