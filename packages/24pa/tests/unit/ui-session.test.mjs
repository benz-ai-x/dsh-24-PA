import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { access, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { expect, it } from 'vitest';

const helper = new URL('../../scripts/ui-session.mjs', import.meta.url).href;

// The fake CLI exercises the lifecycle without relying on a plugin install or real platform.
const cli = `
  import { createServer } from 'node:http';
  import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
  import { join } from 'node:path';
  if (process.argv.includes('--dump-config')) {
    mkdirSync(join(process.env.DSH_HOME, 'profiles/pa24-test'), { recursive: true });
  } else if (!process.argv.includes('plugin')) {
    process.on('SIGTERM', () => {
      appendFileSync(process.env.PA24_FIXTURE_TRACE, 'host\\n');
      process.exit(0);
    });
    writeFileSync(process.env.PA24_FIXTURE_PID, String(process.pid));
    if (process.env.PA24_FIXTURE_CASE === 'interrupt') {
      setInterval(() => {}, 1000);
    } else {
      const server = createServer((request, response) => {
        response.writeHead(200, { 'Set-Cookie': 'sid=test' });
        response.end();
      });
      server.listen(0, '127.0.0.1', () => {
        console.log('dsh web: http://127.0.0.1:' + server.address().port + '/');
      });
    }
  }
`;
const fixture = `
  import { appendFileSync, writeFileSync } from 'node:fs';
  import { serveUiSession } from ${JSON.stringify(helper)};
  const testCase = process.env.PA24_FIXTURE_CASE;
  await serveUiSession('pa24-lifecycle-test', async ({ root, workspace, start, cleanup }) => {
    writeFileSync(workspace + '/AGENTS.md', '{"storage":"sqlite"}');
    for (const resource of ['model', 'weixin']) {
      cleanup.defer(() => appendFileSync(process.env.PA24_FIXTURE_TRACE, resource + '\\n'));
    }
    const host = await start();
    if (testCase === 'failure') throw new Error('fixture preparation failed');
    return { root, url: host.url };
  }, process.env.PA24_FIXTURE_SESSION);
`;

async function readWhenReady(path) {
  const deadline = Date.now() + 5_000;
  for (;;) {
    try { return await readFile(path, 'utf8'); }
    catch (error) {
      if (error.code !== 'ENOENT' || Date.now() >= deadline) throw error;
      await delay(25);
    }
  }
}

const skipSignals = process.platform === 'win32';
it.skipIf(skipSignals).each([
  ['normal', 0, ''],
  ['failure', 1, 'fixture preparation failed'],
  ['interrupt', 0, ''],
  ['host-exit', 1, 'walkthrough host exited unexpectedly'],
  ['occupied', 1, 'EEXIST'],
])('collects the host, stubs and directory in reverse order after %s', async (mode, code, message) => {
  await using cleanup = new AsyncDisposableStack();
  const root = await mkdtemp(join(tmpdir(), 'pa24-session-test-'));
  cleanup.defer(() => rm(root, { recursive: true, force: true }));
  const installBin = join(root, 'cli.mjs'), walk = join(root, 'walk.mjs'), trace = join(root, 'trace');
  const pid = join(root, 'host.pid'), sessionPath = join(root, 'session.json');
  await Promise.all([writeFile(installBin, cli), writeFile(walk, fixture)]);
  if (mode === 'occupied') await writeFile(sessionPath, 'previous walkthrough');
  const env = { ...process.env, DSH_BIN: installBin, TMPDIR: root, PA24_FIXTURE_CASE: mode,
    PA24_FIXTURE_TRACE: trace, PA24_FIXTURE_PID: pid, PA24_FIXTURE_SESSION: sessionPath, PA24_E2E_EXTRA_PLUGINS: '' };
  const child = spawn(process.execPath, [walk], { env, stdio: ['ignore', 'ignore', 'pipe'] });
  const closed = once(child, 'close');
  let stderr = '';
  child.stderr.on('data', data => { stderr += data; });
  cleanup.defer(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    await closed;
  });
  const hostPid = Number(await readWhenReady(pid));
  let hostReaped = false;
  cleanup.defer(() => {
    if (hostReaped) return;
    try { process.kill(hostPid, 'SIGKILL'); }
    catch (error) { if (error.code !== 'ESRCH') throw error; }
  });
  if (mode === 'normal' || mode === 'host-exit') {
    const session = JSON.parse(await readWhenReady(sessionPath));
    expect(session.url).toMatch(/^http:\/\/127\.0\.0\.1:/);
    expect(session.workspace).toBe(join(session.root, 'workspace'));
  }
  if (mode === 'host-exit') process.kill(hostPid, 'SIGTERM');
  if (mode === 'normal' || mode === 'interrupt') child.kill('SIGTERM');
  expect(await closed, stderr).toEqual([code, null]);
  if (message) expect(stderr).toContain(message);
  expect(await readFile(trace, 'utf8')).toBe('host\nweixin\nmodel\n');
  expect((await readdir(root)).some(name => name.startsWith('pa24-lifecycle-test-'))).toBe(false);
  if (mode === 'occupied') expect(await readFile(sessionPath, 'utf8')).toBe('previous walkthrough');
  else await expect(access(sessionPath)).rejects.toMatchObject({ code: 'ENOENT' });
  expect((await readdir(root)).some(name => name.startsWith('.pa24-session-'))).toBe(false);
  expect(() => process.kill(hostPid, 0)).toThrow(/ESRCH/);
  hostReaped = true;
}, 12_000);
