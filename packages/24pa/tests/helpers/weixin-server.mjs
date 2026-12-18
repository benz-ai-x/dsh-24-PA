import { once } from 'node:events';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
export async function startWeixinServer() {
  const messages = [], sent = [], calls = [];
  const state = { bot: 'wx-test-bot', owner: 'wx-test-owner', sendMode: 'native', invalidToken: false };
  const server = createServer(async (req, res) => {
    let raw = ''; for await (const part of req) raw += part;
    const body = raw ? JSON.parse(raw) : null, endpoint = new URL(req.url, 'http://localhost').pathname;
    const call = { endpoint, body }; calls.push(call);
    res.setHeader('content-type', 'application/json');
    if (endpoint.endsWith('/get_bot_qrcode')) return res.end(JSON.stringify({ qrcode: 'isolated-code', qrcode_img_content: 'https://weixin.qq.com/test-only' }));
    if (endpoint.endsWith('/get_qrcode_status')) return res.end(JSON.stringify({ status: state.loginStatus ?? 'confirmed', bot_token: 'test-private-token', ilink_bot_id: state.bot, ilink_user_id: state.owner, baseurl: state.base ?? 'https://ilinkai.weixin.qq.com' }));
    if (state.invalidToken) return res.end(JSON.stringify({ ret: -14 }));
    if (endpoint.endsWith('/getupdates')) {
      await delay(150);
      if (state.dropNextPoll) { state.dropNextPoll = false; call.disconnected = true; res.destroy(); return; }
      return res.end(JSON.stringify({ msgs: messages.slice(Number(body.get_updates_buf || 0)), get_updates_buf: String(messages.length) }));
    }
    if (endpoint.endsWith('/sendmessage')) {
      sent.push(structuredClone(body.msg));
      const mode = state.modeFor?.(body.msg) ?? state.sendModes?.shift() ?? state.sendMode;
      if (mode === 'invalid-token') return res.end(JSON.stringify({ ret: -14 }));
      if (mode === 'rejected') return res.end(JSON.stringify({ ret: 1 }));
      if (mode === 'rate-limit' || mode === 'http-error') { res.statusCode = mode === 'rate-limit' ? 429 : 503; return res.end('{}'); }
      if (mode === 'network-error') { res.destroy(); return; }
      return res.end(JSON.stringify(mode === 'unknown' ? {} : mode === 'no-id' ? { ret: 0 } : { message_id: String(9876543210987654321n + BigInt(sent.length)) }));
    }
    res.statusCode = 404; res.end('{}');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { state, calls, sent, messages, url: `http://127.0.0.1:${server.address().port}`,
    input(text, extra = {}) {
      const row = { from_user_id: state.owner, to_user_id: state.bot, message_id: String(18446744073709550000n + BigInt(messages.length)),
        message_type: 1, message_state: 2, context_token: `test-private-context-${messages.length}`,
        item_list: [{ type: 1, text_item: { text } }], ...extra };
      messages.push(row); return row;
    },
    async close() { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); },
  };
}
