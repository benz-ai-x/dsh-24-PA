// Boots an isolated 24私助 instance on this server for a few seconds and prints what its readiness says.
// It uses a profile prepared by preflight.sh, a demo workspace, and a dummy model address; nothing real is
// contacted and the production instance is not touched. The launch URL carries a token and is not printed.
// usage: node preflight-boot.mjs <dsh-bin> <dsh-home> <profile> <workspace> <plugin-package-dir>
import { spawn, execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const [bin, home, profileName, workspace, pkgDir] = process.argv.slice(2);
const { DEFAULT_CONFIG } = await import(pathToFileURL(join(pkgDir, 'lib/config.js')));
await mkdir(workspace, { recursive: true });
await writeFile(join(workspace, 'AGENTS.md'), '# 升级预检隔离工作区\n\n```json\n' + JSON.stringify({ ...DEFAULT_CONFIG, storage: 'sqlite' }) + '\n```\n');
const env = { ...process.env, DSH_HOME: home, DSH_TELEMETRY_DISABLED: '1', PA24_WORKSPACE: workspace, DEEPSEEK_API_KEY: 'preflight-dummy', DEEPSEEK_BASE_URL: 'http://127.0.0.1:9' };
delete env.PA24_TRANSPORT;
for (const key of Object.keys(env)) if (/^(PA24_|DSH_)/.test(key) && !['DSH_HOME', 'DSH_TELEMETRY_DISABLED', 'PA24_WORKSPACE'].includes(key)) delete env[key];
const child = spawn(process.execPath, [bin, '--profile', profileName, '--host', '127.0.0.1', '--port', '0', '--no-open'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
let stdout = '', stderr = '';
child.stdout.on('data', chunk => { stdout += chunk; }); child.stderr.on('data', chunk => { stderr += chunk; });
let exited = false; child.on('exit', () => { exited = true; });
const out = value => console.log(JSON.stringify(value));
try {
  let url = null;
  for (const end = Date.now() + 120_000; !url && Date.now() < end && !exited;) { url = stdout.match(/dsh web: (https?:\/\/\S+)/)?.[1] ?? null; if (!url) await new Promise(resolve => setTimeout(resolve, 250)); }
  if (!url) throw new Error(exited ? 'host exited early' : 'host did not print its address');
  const cookie = (await fetch(url, { redirect: 'manual' })).headers.get('set-cookie')?.split(';')[0];
  if (!cookie) throw new Error('no session cookie');
  const origin = new URL(url).origin;
  const api = async (endpoint, payload = {}) => {
    const response = await fetch(`${origin}/api/24pa`, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify({ endpoint, payload }) });
    if (!response.ok) throw new Error(`panel HTTP ${response.status}`);
    const result = await response.json(); if (!result.ok) throw new Error(result.error?.message ?? 'panel call failed'); return result.value;
  };
  let snapshot = null;
  for (const end = Date.now() + 90_000; !snapshot?.workspaceBinding && Date.now() < end;) { snapshot = await api('snapshot').catch(() => null); if (!snapshot?.workspaceBinding) await new Promise(resolve => setTimeout(resolve, 500)); }
  if (!snapshot?.workspaceBinding) throw new Error('workspace was not bound');
  const weixin = await api('weixin', { workspaceBinding: snapshot.workspaceBinding });
  out({ mode: DEFAULT_CONFIG.mode, transport: snapshot.transport?.name ?? null, readiness: (snapshot.readiness?.items ?? []).map(row => ({ id: row.id, state: row.state, message: row.message })) });
  out({ weixin: { phase: weixin.phase, binding: weixin.binding, hasRemovedSwitch: Object.keys(weixin).includes('notificationSupported') }, stderrBytes: Buffer.byteLength(stderr) });
  // Whether the managed CLIs behind the official connectors execute on this machine.
  const fs = await import('node:fs');
  const result = {};
  for (const [name, pkg] of [['lark-cli', '@larksuite/cli'], ['wecom-cli', '@wecom/cli']]) {
    const root = join(home, 'profiles', profileName, 'node_modules', pkg);
    let found = [];
    const walk = dir => { for (const entry of fs.readdirSync(dir, { withFileTypes: true })) { const path = join(dir, entry.name); if (entry.isDirectory()) { if (entry.name !== 'node_modules' || dir === root) walk(path); } else if (entry.name === name || entry.name === `${name}.js`) found.push(path); } };
    try { walk(root); } catch (error) { result[name] = { error: String(error.message) }; continue; }
    const versions = [];
    for (const file of found.slice(0, 3)) { try { versions.push(`${file.slice(root.length + 1)}: ${execFileSync(process.execPath, [file, '--version'], { encoding: 'utf8', timeout: 20000 }).trim().split('\n')[0]}`); } catch (error) { versions.push(`${file.slice(root.length + 1)}: FAILED ${String(error.stderr ?? error.message).slice(0, 120)}`); } }
    result[name] = { package: JSON.parse(fs.readFileSync(join(root, 'package.json'), 'utf8')).version, candidates: versions };
  }
  out({ managedClis: result });
} catch (error) { out({ failure: String(error?.message ?? error), stderrTail: stderr.slice(-600) }); process.exitCode = 1; }
finally { if (!exited) { child.kill('SIGTERM'); for (const end = Date.now() + 8000; !exited && Date.now() < end;) await new Promise(resolve => setTimeout(resolve, 200)); if (!exited) child.kill('SIGKILL'); } }
