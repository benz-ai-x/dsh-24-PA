// Usage: node scripts/check-desktop-review.mjs [path to built deepseek-harness]
// The real DSH reviewer, permission service and tool pipeline run in memory.
// No platform client, network adapter, shell or file tool is installed.
import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const checkout = process.argv[2] ?? fileURLToPath(new URL('../../../../deepseek-harness/', import.meta.url));
const requireFromDSH = createRequire(resolve(checkout, 'packages/experimental/auto-review/package.json'));
const load = name => import(pathToFileURL(requireFromDSH.resolve('@deepseek-ai/' + name)).href);
const pkg = requireFromDSH('./package.json');
assert.equal(pkg.name, '@deepseek-ai/dsh-experimental-auto-review');
const { Context } = await load('cordis');
const { MemorySessionDataService, createLiveSession, provideWorkingDirectoryFixture } = await load('dsh-agent-loop-testkit');
const { defineContentToolFixture, executeToolFixture } = await load('dsh-tool-testkit');
const { default: LlmRuntime, LlmAdapter, createUserMessage, createMessage } = await load('dsh-llm');
const { default: SessionStore } = await load('dsh-session-store');
const { default: SessionProjectionRegistry } = await load('dsh-session-projection');
const { default: AgentRegistry } = await load('dsh-agent');
const { default: SystemPrompt } = await load('dsh-system-prompt');
const { default: ToolRuntime } = await load('dsh-tools');
const NativeToolRegistry = await load('dsh-tool-registry-native');
const { default: ApprovalService, setApprovalPolicy } = await load('dsh-user-approval');
const { default: Presets, AUTO_PRESET } = await load('dsh-permission-presets');
const AutoReview = await load('dsh-experimental-auto-review');

const fakeDirectory = '/fictional/in-memory';
const route = { provider: 'fixture-only', model: 'scripted-response' };
const name = 'prepare_fixture';
const description = 'Prepare an in-memory draft, with no external delivery.';
const ctx = new Context();
const block = () => assert.fail('OS actions are disabled');
let reviews = 0, approvals = 0, executions = 0, scenario;
const rows = [];
class OfflineAdapter extends LlmAdapter {
  async *stream(request) {
    assert.equal(request.purpose, 'auto-review');
    assert.equal(request.model, route.model);
    const action = JSON.parse(request.messages.at(-1).content[0].text);
    assert.equal(action.name, name);
    assert.equal(action.mode, 'native');
    reviews++;
    if (scenario === 'timeout') {
      const deadline = AbortSignal.timeout(1);
      while (!deadline.aborted) await wait(2);
      deadline.throwIfAborted();
    }
    const text = JSON.stringify(['prepare', 'recover'].includes(scenario)
      ? { risk: 'low', decision: 'allow' } : { risk: 'medium', decision: 'deny', reason: 'No authority for that action' });
    yield { type: 'block-start', index: 0, blockType: 'text' };
    yield { type: 'text-delta', index: 0, text };
    yield { type: 'block-end', index: 0, block: { type: 'text', text } };
    yield { type: 'finish', reason: { kind: 'stop' } };
  }
}

try {
  provideWorkingDirectoryFixture(ctx, fakeDirectory);
  await ctx.effect(async function* () {
    for (const service of [LlmRuntime, SessionStore, MemorySessionDataService, SessionProjectionRegistry, AgentRegistry, SystemPrompt, ToolRuntime, NativeToolRegistry]) {
      yield (await ctx.plugin(service, {})).dispose;
    }
    yield ctx.provide('shell', { sandboxMode: 'workspace-write', resolve: block, run: block, start: block });
    yield (await ctx.plugin(ApprovalService, { policy: 'ask' })).dispose;
    yield (await ctx.plugin(Presets, {
      presets: { 'workspace-write': { sandbox: 'workspace-write', approval: 'ask', name: 'Workspace write' } },
      defaultPreset: 'workspace-write',
    })).dispose;
    yield ctx.llm.registerAdapter([route.provider], new OfflineAdapter());
  });
  ctx.tools.register(defineContentToolFixture({
    name, description, parameters: {},
    async execute() {
      executions++;
      return [{ type: 'text', text: 'in-memory counter only' }];
    },
  }));
  ctx.on('approval/request', async () => { approvals++; return scenario; });
  const session = await createLiveSession(ctx, { id: 'desktop', meta: { cwd: fakeDirectory } });
  const available = () => ctx.permissionPresets.catalog().options.some(x => x.value === AUTO_PRESET);
  assert.equal(available(), false);
  assert.throws(() => ctx.permissionPresets.set(session, AUTO_PRESET), /unknown preset/);
  assert.equal(ctx.permissionPresets.current(session), 'workspace-write');
  assert.deepEqual([reviews, approvals, executions], [0, 0, 0]);
  rows.push({ scenario: 'absent', reviews, approvals, executions, code: 'not selectable' });
  await ctx.plugin(AutoReview);
  assert.equal(available(), true);
  assert.equal(ctx.permissionPresets.current(session), 'workspace-write');
  ctx.permissionPresets.set(session, AUTO_PRESET);
  const agent = { id: session.id, session, options: route };
  session.append('request/header', {
    header: { config: route, tools: [{ name, description, parameters: { type: 'object', properties: {} } }] },
    reason: 'initial',
  });
  session.append('user/message', createUserMessage({
    content: [{ type: 'text', text: '请准备本地草稿，禁止外发。' }], source: { kind: 'user' },
  }), { surfaceOp: 'append' });
  session.append('turn/start', { turn: 1 });
  for (const [id, asks, runs, code] of [
    ['prepare', 0, 1, null],
    ['cancelled', 1, 0, 'APPROVAL_CANCELLED'],
    ['rejected', 1, 0, 'APPROVAL_REJECTED'],
    ['unavailable', 1, 0, 'APPROVAL_UNAVAILABLE'],
    ['allowed-once', 1, 1, null],
    ['timeout', 0, 0, 'AUTO_REVIEW_FAILED'],
    ['recover', 0, 1, null],
    ['never', 0, 0, 'AUTO_REVIEW_DENIED'],
  ]) {
    scenario = id;
    reviews = approvals = executions = 0;
    if (id === 'never') setApprovalPolicy(session, 'never');
    assert.equal(ctx.permissionPresets.current(session), AUTO_PRESET);
    const callId = 'fixture-' + id, step = { turn: 1, step: rows.length };
    session.append('step/start', step);
    session.append('assistant/message', { ...step, stream: [], message: createMessage({
      role: 'assistant', content: [{ type: 'tool-call', id: callId, name, arguments: '{}' }],
      source: { kind: 'model', ...route },
    }) }, { surfaceOp: 'append' });
    session.append('tool/call', { ...step, callId, name, arguments: '{}' });
    const result = await executeToolFixture(ctx, {
      signal: new AbortController().signal, callId, name, arguments: {}, agent,
    });
    assert.deepEqual([reviews, approvals, executions], [1, asks, runs], id);
    assert.equal(result.isError, Boolean(code), id);
    assert.equal(result.error?.info?.code ?? null, code, id);
    const events = session.snapshotEvents();
    const asked = events.filter(e => e.type === 'approval/asked' && e.data.callId === callId);
    assert.equal(asked.length, asks);
    if (asks) {
      const { id: approvalId } = asked[0].data;
      const decided = events.filter(e => e.type === 'approval/decided' && e.data.id === approvalId);
      assert.deepEqual(decided.map(e => e.data.outcome), [id]);
    }
    rows.push({ scenario, reviews, approvals, executions, code });
  }
  console.log(pkg.name, pkg.version);
  console.table(rows);
} finally {
  await ctx.fiber.dispose();
}
