// Temporary manual walkthroughs keep their launch URL in a private file until the driver exits.
import { mkdir, mkdtemp, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { bootHost } from '../tests/helpers/host.mjs';

export async function serveUiSession(label, prepare, customPath) {
  process.env.PA24_E2E_STORAGE = 'sqlite';
  await using cleanup = new AsyncDisposableStack();
  const stop = Promise.withResolvers();
  const finish = () => stop.resolve();
  for (const signal of ['SIGTERM', 'SIGINT']) {
    process.once(signal, finish);
    cleanup.defer(() => process.off(signal, finish));
  }
  const root = await mkdtemp(join(tmpdir(), label + '-'));
  cleanup.defer(() => rm(root, { recursive: true, force: true }));
  const workspace = join(root, 'workspace');
  await mkdir(workspace);
  const start = async env => {
    const host = cleanup.adopt(await bootHost({ env: { PA24_WORKSPACE: workspace, ...env } }), host => host.stop());
    host.child.once('exit', () => stop.resolve(new Error('Isolated walkthrough host exited unexpectedly')));
    return host;
  };
  const state = await prepare({ root, workspace, start, cleanup });
  const path = customPath ? resolve(customPath) : join(root, 'session.json');
  await writeFile(path, JSON.stringify({ workspace, ...state }), { mode: 0o600, flag: 'wx' });
  if (customPath) cleanup.defer(() => unlink(path));
  console.log(JSON.stringify({ session: path }));
  const error = await stop.promise;
  if (error) throw error;
}
