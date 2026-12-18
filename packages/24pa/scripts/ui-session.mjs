// Owns the fixture directory, the hosts and the stop signal for an isolated walkthrough.
import { link, mkdir, mkdtemp, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { bootHost } from '../tests/helpers/host.mjs';

export async function withUiSession(label, prepare, publish) {
  process.env.PA24_E2E_STORAGE = 'sqlite';
  await using cleanup = new AsyncDisposableStack();
  const stop = Promise.withResolvers();
  const controller = new AbortController();
  const { signal } = controller;
  const requestedStop = new Error('Walkthrough stopped by signal');
  const finish = reason => {
    controller.abort(reason);
    stop.resolve();
  };
  const interrupt = () => finish(requestedStop);
  for (const name of ['SIGTERM', 'SIGINT']) {
    process.on(name, interrupt);
    cleanup.defer(() => process.off(name, interrupt));
  }

  try {
    const root = await mkdtemp(join(tmpdir(), label + '-'));
    cleanup.defer(() => rm(root, { recursive: true, force: true }));
    signal.throwIfAborted();
    const workspace = join(root, 'workspace');
    await mkdir(workspace);
    const start = async (env, { root: reuseRoot } = {}) => {
      signal.throwIfAborted();
      const hostRoot = reuseRoot ?? await mkdtemp(join(root, 'host-'));
      const host = await bootHost({ root: hostRoot, env: { PA24_WORKSPACE: workspace, ...env }, signal });
      const onExit = () => finish(new Error('Isolated walkthrough host exited unexpectedly'));
      const stopHost = options => {
        host.child.off('exit', onExit);
        return host.stop(options);
      };
      cleanup.defer(() => stopHost({ keepRoot: true }));
      host.child.once('exit', onExit);
      if (host.child.exitCode !== null || host.child.signalCode !== null) onExit();
      signal.throwIfAborted();
      return { ...host, stop: stopHost };
    };
    const state = await prepare({ root, workspace, start, cleanup });
    signal.throwIfAborted();
    await publish(state, { root, workspace, cleanup });
    await stop.promise;
    signal.throwIfAborted();
  } catch (error) {
    if (!signal.aborted) throw error;
    if (signal.reason !== requestedStop) throw signal.reason;
  }
}

// Newer drivers read the launch URL from a private file. Older fixtures publish their own JSON.
export async function serveUiSession(label, prepare, customPath) {
  await withUiSession(label, prepare, async (state, { root, workspace, cleanup }) => {
    const path = customPath ? resolve(customPath) : join(root, 'session.json');
    const pending = await mkdtemp(join(dirname(path), '.pa24-session-'));
    try {
      const complete = join(pending, 'session.json');
      await writeFile(complete, JSON.stringify({ workspace, ...state }), { flag: 'wx', mode: 0o600 });
      await link(complete, path);
      cleanup.defer(() => unlink(path));
    } finally {
      await rm(pending, { recursive: true, force: true });
    }
    console.log(JSON.stringify({ session: path }));
  });
}
