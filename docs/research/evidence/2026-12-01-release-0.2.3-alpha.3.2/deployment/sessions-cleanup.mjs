// Archives the sessions the host minted before the #297 fix (session-<uuid>) through the host's own Remote
// (workspace/archiveSession), which hides a session from the workspace's grouping surfaces; the session's files
// stay in the store, and workspace/unarchiveSession brings it back. Read-only unless invoked with "apply".
// usage: node sessions-cleanup.mjs show|apply    (token from the journal; nothing secret is printed)
import { execFileSync } from 'node:child_process';
import { readdirSync, writeFileSync } from 'node:fs';

const step = process.argv[2], W = '/root/pa24-upgrade-20261201b', base = 'http://127.0.0.1:8010';
if (!['show', 'apply'].includes(step)) throw new Error('usage: sessions-cleanup.mjs show|apply');
const token = execFileSync('sh', ['-c', 'journalctl -u pa24 -b --since "-24hours" | grep -o "token=[A-Za-z0-9_-]*" | tail -1'], { encoding: 'utf8' }).trim().slice(6);
const cookie = (await fetch(`${base}/?token=${token}`, { redirect: 'manual' })).headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
const remote = async (method, args) => {
  const response = await fetch(`${base}/api/${method}`, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify({ type: 'client-request', rpcId: `rpc-${Math.random().toString(36).slice(2)}`, method, payload: { args } }) });
  if (!response.ok) throw new Error(`${method} HTTP ${response.status}`);
  const envelope = await response.json(); const result = envelope.result ?? envelope;
  if (result && result.ok === false) throw new Error(`${method}: ${result.error?.message ?? 'failed'}`);
  return result?.value ?? result;
};
// Only the 24私助 workspace's own store: the other two stores under home/sessions belong to the owner's other dsh
// workspaces, where session-<uuid> are conversations the owner started on the page — not leftovers of #297.
const STORE = '/DSH/24-PA/home/sessions/--DSH-24-PA-workspace--';
const store = readdirSync(STORE).filter(name => /^session-[0-9a-f-]{36}$/.test(name));
const ids = [...new Set(store)];
const { items } = await remote('session/list', { _request: {} });
const cut = id => id.slice(0, 15) + '…';
const before = ids.map(id => ({ id: cut(id), listed: items.some(item => item.sessionId === id), running: items.find(item => item.sessionId === id)?.running ?? null, blank: items.find(item => item.sessionId === id)?.blank ?? null }));
console.log(JSON.stringify({ step, found: ids.length, before }));
if (step === 'apply') {
  const results = [];
  for (const id of ids) {
    try { const value = await remote('workspace/archiveSession', { request: { sessionId: id } }); results.push({ id: cut(id), archived: true, archiveSetSize: value?.archivedSessionIds?.length ?? null }); }
    catch (error) { results.push({ id: cut(id), archived: false, error: String(error.message).slice(0, 160) }); }
  }
  const after = (await remote('session/list', { _request: {} })).items;
  const summary = { results, stillListed: ids.filter(id => after.some(item => item.sessionId === id)).length, listedTotal: after.length };
  console.log(JSON.stringify(summary));
  writeFileSync(`${W}/sessions-cleanup.json`, JSON.stringify({ at: new Date().toISOString(), found: ids.length, before, ...summary }, null, 1), { mode: 0o600 });
}
