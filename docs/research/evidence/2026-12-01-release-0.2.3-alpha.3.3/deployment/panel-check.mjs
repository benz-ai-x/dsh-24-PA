// Calls the production panel over its local port with the launch token from the journal, and prints only
// what an upgrade check needs. The token never reaches the output; identifiers and secret-shaped fields are cut.
// usage: node panel-check.mjs snapshot|plans.summary|backups|action <action-type>
import { execFileSync } from 'node:child_process';

const base = 'http://127.0.0.1:8010';
const [endpoint, action] = process.argv.slice(2);
const readActions = new Set(['connection.check', 'connection.wecom-check', 'health.check']);
if (endpoint !== 'action' && !['snapshot', 'plans.summary', 'backups'].includes(endpoint)) throw new Error('endpoint outside the read-only set');
if (endpoint === 'action' && !readActions.has(action)) throw new Error('action outside the read-only set');
// The launch token changes on every restart; the newest line of the current boot is the one in use.
const scope = process.env.PA24_JOURNAL_SCOPE ?? "-b --since '-30min'";
const token = execFileSync('sh', ['-c', `journalctl -u pa24 ${scope} | grep -o 'token=[A-Za-z0-9_-]*' | tail -1`], { encoding: 'utf8' }).trim().slice(6);
if (!token) throw new Error(`no launch token in the journal (${scope})`);
const cookie = (await fetch(`${base}/?token=${token}`, { redirect: 'manual' })).headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
const call = async (name, payload = {}) => {
  const response = await fetch(`${base}/api/24pa`, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify({ endpoint: name, payload }) });
  const body = await response.json();
  if (!response.ok || !body.ok) throw new Error(`${name} ${action ?? ''}: HTTP ${response.status}: ${body.error?.message ?? 'unknown error'}`);
  return body.value;
};
const SECRET = /secret|token|password|passwd|api.?key|credential|authorization|cookie|openid|open_id|owner_?id|account|user_?id|user_?name|union_?id|bot_?id|tenant|^target$|^key$/i;
const ID = /^(ou_|oc_|on_|cli_|aib|wou|wor)/;
const clean = (value, key = '') => {
  if (SECRET.test(key)) return '[cut]';
  if (Array.isArray(value)) return value.map(item => clean(item));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, clean(item, name)]));
  if (typeof value === 'string') {
    if (ID.test(value)) return '[id]';
    return value.replace(/(ou_|oc_|on_|cli_|wor|wou)[A-Za-z0-9]{6,}/g, '[id]').replace(/E[A-Za-z0-9]{20,}/g, '[token]').slice(0, 400);
  }
  return value;
};

if (endpoint === 'snapshot') {
  const snapshot = await call('snapshot');
  console.log(JSON.stringify(clean({
    readiness: (snapshot.readiness?.items ?? []).map(row => ({ id: row.id, state: row.state, message: row.message })),
    transport: snapshot.transport ? { connected: snapshot.transport.connected, name: snapshot.transport.name, lastReceivedAt: snapshot.transport.lastReceivedAt, lastSentAt: snapshot.transport.lastSentAt } : null,
    workspaceMode: snapshot.workspace?.mode ?? snapshot.config?.mode ?? null,
    weixin: snapshot.weixin ? { phase: snapshot.weixin.phase, bindingState: snapshot.weixin.binding?.state ?? null, enabled: snapshot.weixin.binding?.enabled ?? null } : null,
    wecom: snapshot.wecom ? { ready: snapshot.wecom.ready ?? null, state: snapshot.wecom.state ?? null } : null,
  }), null, 1));
} else if (endpoint === 'action') {
  console.log(JSON.stringify(clean(await call('action', { type: action })), null, 1));
} else {
  console.log(JSON.stringify(clean(await call(endpoint)), null, 1));
}
