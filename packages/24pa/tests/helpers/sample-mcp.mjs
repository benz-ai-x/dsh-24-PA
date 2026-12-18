// Two named local readers and an unsafe editor. The test inspects every call.
import { createInterface } from 'node:readline';
import { appendFileSync } from 'node:fs';
const [, , server, log, sample] = process.argv;
const fixture = sample ? JSON.parse(sample) : null;
const docs = server === 'tencent-docs';
const key = docs ? 'file_id' : 'minutes_id';
const reader = docs ? 'get_content' : fixture?.reader ?? 'get_minutes_ai_summary';
const inputSchema = { type: 'object', properties: { [key]: { type: 'string' } }, required: [key] };
for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) continue;
  let result = {};
  if (method === 'initialize') result = { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: server, version: '1.0.0' } };
  if (method === 'tools/list') result = { tools: [reader, 'update_minutes_summary'].map(name => ({ name, inputSchema, description: 'Fixture only' })) };
  if (method === 'tools/call') {
    const ref = params.arguments[key];
    appendFileSync(log, JSON.stringify([server, params.name, params.arguments]) + '\n');
    const payload = docs ? { content: ref === 'empty' ? '' : '# 周报\n本周进度', error: '', trace_id: 'private' }
      : { minutes_id: ref, account_id: 'account-private', ...(fixture?.body ?? { title: '周会', summary: '会议纪要正文' }) };
    result = { isError: params.name !== reader, content: [{ type: 'text', text: JSON.stringify(payload) }] };
  }
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n');
}
