// A DeepSeek-Messages-compatible SSE endpoint for tests. The real dsh
// llm-deepseek adapter points at it via DEEPSEEK_BASE_URL, so sessions, tool
// dispatch and the agent loop all run for real; only the model is scripted.
//
// Two script modes, re-read from the script file before every request:
//  - steps: [{tool?, text?}] in one or independently keyed sequences;
//  - dispatch: behavior derived from the request itself, so Lead and Worker
//    sessions interleave deterministically:
//      delegate tools present + no tool_result -> tool_use pa24_delegate
//      delegate tools + tool_result            -> leadReply text
//      pa24_work tools + no tool_result        -> workerAction tool_use
//      pa24_work tools + tool_result           -> workerReply text
//      a managed Skill run's request           -> skillReply text
//      a Worker whose inputs hold `workerScripts[i].includes` -> that script's
//        `steps`, one call per turn, each after the result of the last call
//        made since the input that names it (a step is a pa24_work input, or
//        `{ tool, input }`); then its `reply`
//      the Lead, asked about a message holding `leadReplyWhen.includes` ->
//        `leadReplyWhen.text` (a message handed back to it, not a new request)
import { once } from 'node:events';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { requirementResponse } from './requirement-fixtures.mjs';

const readJson = async (path, fallback) => {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch {
    return fallback;
  }
};
const writeJson = async (path, value) => {
  const temporary = path + '.' + randomUUID() + '.tmp';
  await writeFile(temporary, JSON.stringify(value, null, 2));
  await rename(temporary, path);
};

/** The work id a routing call of the conversation answered with (#352). Its answer comes as text blocks, each a
 *  JSON text; the id is in their `results`, however deep the quotes are escaped. */
function workIdOf(results) {
  const parse = text => { try { return JSON.parse(text); } catch { return null; } };
  for (const result of results) {
    const blocks = parse(result);
    if (!Array.isArray(blocks)) continue;
    for (const block of blocks) {
      const found = [].concat(parse(block?.text ?? '')?.results ?? []).map(row => row?.workId).find(id => typeof id === 'string' && id);
      if (found) return found;
    }
  }
  return '';
}

// An explicit request can delegate one item or several, just as an
// unbatched turn can. Keep the choice of tool independent of the batch.
function leadStep({ leadTool, delegate }) {
  return leadTool ? { tool: leadTool }
    : { tools: [].concat(delegate ?? []).map(input => ({ name: 'pa24_delegate', input })) };
}

export async function startMockLlm({ scriptPath, logPath, recordInputs = false, recordSystem = false, sequenceKey, beforeReply }) {
  const requests = [];
  let scriptQueue = Promise.resolve(), logQueue = Promise.resolve();
  const updateScript = change => {
    const operation = scriptQueue.then(async () => {
      const script = await readJson(scriptPath, {});
      const { value, changed } = await change(script);
      if (changed) await writeJson(scriptPath, script);
      return value;
    });
    scriptQueue = operation.then(() => undefined, () => undefined);
    return operation;
  };
  const server = createServer(async (req, res) => {
    if (req.method !== 'POST' || !req.url.endsWith('/messages')) {
      res.writeHead(404);
      res.end();
      return;
    }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    const tools = (body.tools ?? []).map(t => t.name);
    const toolResults = (body.messages ?? [])
      .flatMap(m => (m.role === 'user' ? m.content ?? [] : []))
      .filter(b => b.type === 'tool_result')
      .map(b => (typeof b.content === 'string' ? b.content : JSON.stringify(b.content ?? '')));
    const images = (body.messages ?? [])
      .flatMap(m => (Array.isArray(m.content) ? m.content : []))
      .filter(b => b.type === 'image' && b.source?.type === 'base64')
      .length;
    const lastUserText = (body.messages ?? [])
      .filter(m => m.role === 'user')
      .flatMap(m => m.content ?? [])
      .filter(b => b.type === 'text')
      .map(b => b.text)
      .join('\n')
      .slice(-2000);
    // The system prompt reaches the model as a string or as content blocks; recorded verbatim either way.
    const system = typeof body.system === 'string' ? body.system : JSON.stringify(body.system ?? null);
    // Tool-free requirement extraction is independent of the lead/worker and
    // trial scripts, including when invoked inside a workspace tool call.
    const ownerDecision = system.includes('PA24_MINUTES_SAVE_V1') ? 'minutesSave'
      : system.includes('PA24_WEIXIN_NUMBERED_REPLY_V1') ? 'numberedReply' : null;
    const extraction = ownerDecision ?? (system.includes('PA24_TODO_ASSIGNMENTS_V1') ? 'todoAssignments'
      : system.includes('PA24_TODO_INTENT_V1') ? 'todoIntent'
      : system.includes('PA24_CALENDAR_INTENT_V1') ? 'calendarIntent'
      : system.includes('PA24_READ_INTENT_V1') ? 'readIntent'
      : system.includes('PA24_REQUIREMENT_V1') ? 'requirement'
      : system.includes('PA24_WORK_CHOICE_V1') ? 'workChoice' : null);
    // What the scripted model answered is added to this entry once it is chosen.
    const entry = { at: new Date().toISOString(), model: body.model, tools, toolResults, images, lastUserText,
      ...(extraction && { [extraction]: true }), ...(recordSystem ? { system } : {}),
      ...(recordInputs ? { inputs: (body.messages ?? []).filter(message => message.role === 'user') } : {}) };
    requests.push(entry);
    logQueue = logQueue.then(() => writeJson(logPath, requests)).catch(() => {});
    await logQueue;

    const step = await updateScript(script => {
      if (ownerDecision) {
        const { message } = JSON.parse(lastUserText);
        const matched = (script[ownerDecision] ?? []).find(entry => message.includes(entry.includes));
        return { value: { delayMs: matched?.delayMs, text: JSON.stringify({ quote: message,
          ...(ownerDecision === 'minutesSave' ? { save: matched?.save === true } : { kind: matched?.kind ?? 'ordinary' }),
        }) } };
      }
      if (extraction) {
        try {
          return { value: { text: requirementResponse(body, extraction) } };
        } catch (error) {
          return { value: { httpError: { status: 400, type: 'test_script_error', message: error.message } } };
        }
      }
      const sequence = sequenceKey?.(body);
      const selected = sequence ? script.sequences?.[sequence] : script;
      let step, changed = false;
      if (script.onlySkillRuns && !(body.messages ?? []).some(message => (message.content ?? []).some(part => part.type === 'text' && /^\[24PA skill run: [^\]]+\]$/.test(part.text)))) {
        // The real manager may notify a parent independently of the owned Run.
        // Parent acknowledgement must not consume that Run's scripted sequence.
        step = { text: '已收到原生运行通知。' };
      } else if (script.mode === 'native-run') {
        const last = (body.messages ?? []).at(-1);
        const continuation = last?.role === 'user' && (last.content ?? []).some(block => block.type === 'tool_result');
        const notice = /background (subagent|job)/i.test(lastUserText);
        const child = (body.messages ?? []).filter(message => message.role === 'user')
          .some(message => (message.content ?? []).some(block => block.type === 'text' && block.text.includes('[NATIVE_CHILD]')));
        step = child ? continuation ? { text: 'CHILD_RESULT：子任务实际结束。' } : script.childStep
          : notice ? { text: 'ROOT_RESULT：已汇总子任务及作业。' }
          : continuation ? { text: 'ROOT_WAIT：等待子任务结果。' } : script.rootStep;
      } else if (script.mode === 'dispatch') {
        // Classify by the LAST message only: a request whose last message
        // carries tool_result blocks continues an in-flight turn; native
        // settlement notices ("Background subagent ... finished") and the
        // host's item-return messages must be answered with a report, never
        // re-delegated. Earlier history must not leak into these decisions.
        // A system message the host appends after it (a note that tools were
        // added or removed) is not an input: the last user message is the one.
        const last = (body.messages ?? []).findLast(message => message.role === 'user');
        const isContinuation =
          last?.role === 'user' && (last.content ?? []).some(b => b.type === 'tool_result');
        const lastText = last?.role === 'user'
          ? (last.content ?? []).filter(b => b.type === 'text').map(b => b.text).join('\n')
          : '';
        const isNotice = text => text.includes('Background subagent') || text.includes('[事项回传]');
        if (script.leadRequestText && tools.includes('pa24_delegate')) {
          // Native input batching can combine a new owner request with an
          // older receipt or settlement notice. Act only on this exact input.
          // A message a run handed back comes as its own text block of the last input. It is not a new request,
          // whatever the conversation's earlier tool results repeat of the original message.
          const handedBack = last?.role === 'user' && !!script.leadReplyWhen
            && (last.content ?? []).some(block => block.type === 'text' && block.text.includes(script.leadReplyWhen.includes));
          // A later message of the owner's, named by words it holds, gets its own tool call (`leadTools`, first
          // match). `{{workId}}` in that call stands for the work id the conversation's tool results carry (#352).
          const scripted = [].concat(script.leadTools ?? []).find(entry => lastText.includes(entry.includes));
          const filled = JSON.parse(JSON.stringify(scripted?.tool ?? null).replaceAll('{{workId}}', workIdOf(toolResults)));
          const requested = last?.content?.some(block => block.type === 'text'
            && !isNotice(block.text) && block.text.includes(script.leadRequestText));
          step = handedBack ? { text: script.leadReplyWhen.text }
            : scripted ? { tool: filled }
            : requested ? leadStep(script)
            : { text: script.leadReply ?? '已收到既有回执。' };
        } else if (isNotice(lastText)) {
          step = { text: script.leadReport ?? '事项已有结果，已记录并汇报。' };
        } else if (tools.includes('pa24_delegate')) {
          step = isContinuation
            ? { text: script.leadReply ?? '已安排。' }
            : leadStep(script);
        } else if (script.skillReply && (body.messages ?? []).some(message => (message.content ?? []).some(block => block.type === 'text' && /^\[24PA skill run: [^\]]+\]$/.test(block.text)))) {
          step = { text: script.skillReply };
        } else if (tools.includes('pa24_work')) {
          const inputs = (body.messages ?? []).filter(message => message.role === 'user');
          const seen = text => inputs.some(message => (message.content ?? []).some(part => part.type === 'text' && part.text.includes(text)));
          // One Worker's own script, chosen by words its inputs hold. Two Workers of one role run at once in one
          // host and share this script file; what each was dispatched for is in its first input.
          const own = [].concat(script.workerScripts ?? []).find(entry => seen(entry.includes));
          // Its steps are counted from the input that names it, by the calls made since: a Worker continued in
          // its own session is shown, after the continuation, the result the host gave the call a lost turn
          // left. That answers an earlier call, and is not a result of the continuation's steps (#346).
          const all = body.messages ?? [];
          const since = own ? all.slice(all.findIndex(message => message.role === 'user' && (message.content ?? []).some(part => part.type === 'text' && part.text.includes(own.includes)))) : [];
          const callsSince = new Set(since.filter(message => message.role === 'assistant').flatMap(message => (message.content ?? []).filter(part => part.type === 'tool_use').map(part => part.id)));
          const ownResults = since.filter(message => message.role === 'user').flatMap(message => (message.content ?? []).filter(part => part.type === 'tool_result'))
            .filter(part => callsSince.has(part.tool_use_id)).length;
          // A Worker that was handed an owner's supplement (`workerReplyWhen.includes` seen in its inputs)
          // answers with `workerReplyWhen.text`: the scripted way to show the reply came after the supplement.
          const answered = script.workerReplyWhen && seen(script.workerReplyWhen.includes);
          const handoff = isContinuation && script.workerFollowupAction &&
            (last.content ?? []).some(block => block.type === 'tool_result' && JSON.stringify(block.content).includes('agentTrack'));
          // A waiting tool result reaches the model only after owner input.
          // Script the deliberate retry after that input, not an automatic retry.
          const sourceReady = isContinuation && script.workerAfterPreparation &&
            (last.content ?? []).some(block => block.type === 'tool_result' && JSON.stringify(block.content).includes('businessExecuted'));
          step = own
            ? (ownResults < own.steps.length
              ? { tool: own.steps[ownResults].tool ? { name: own.steps[ownResults].tool, input: own.steps[ownResults].input } : { name: 'pa24_work', input: own.steps[ownResults] } }
              : { text: own.reply })
            : answered
            ? { text: script.workerReplyWhen.text }
            : sourceReady
            ? { tool: { name: 'pa24_work', input: script.workerAfterPreparation } }
            : handoff
            ? { tool: { name: 'pa24_work', input: script.workerFollowupAction } }
            : isContinuation
            ? { text: script.workerReply ?? '已完成。' }
            : script.workerTool
              ? { tool: { name: script.workerTool.name, input: script.workerTool.input } }
              : { tool: { name: 'pa24_work', input: script.workerAction } };
        } else {
          step = { text: script.defaultReply ?? '（mock 默认回复）' };
        }
      } else if (sequenceKey && (!sequence || !selected)) {
        step = { httpError: { status: 500, type: 'test_script_error', message: '本次运行没有已登记的独立模型脚本。' } };
      } else {
        const index = selected.nextIndex ?? 0;
        step = (selected.steps ?? [])[index] ?? { text: '（mock 默认回复）' };
        selected.nextIndex = index + 1;
        if (sequence) (script.sequences ??= {})[sequence] = selected;
        changed = true;
      }
      return { value: step, changed };
    });
    entry.step = step;
    const turn = requests.length;
    // A test may derive the outgoing model text from the tool result in this exact request.
    if (!extraction) await beforeReply?.(body, step);
    if (step.delayMs) {
      await new Promise(resolveDelay => {
        const timer = setTimeout(resolveDelay, step.delayMs);
        res.once('close', () => { clearTimeout(timer); resolveDelay(); });
      });
      if (res.destroyed) return;
    }
    if (step.httpError) {
      res.writeHead(step.httpError.status, { 'content-type': 'application/json', 'retry-after': '0.01' });
      res.end(JSON.stringify({ error: { type: step.httpError.type, message: step.httpError.message ?? '隔离模型暂时拒绝请求' } }));
      return;
    }
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
    const send = payload => res.write(`event: ${payload.type}\ndata: ${JSON.stringify(payload)}\n\n`);
    send({ type: 'message_start', message: { id: `msg_mock_${turn}`, type: 'message', role: 'assistant', model: body.model ?? 'mock', content: [], stop_reason: null, usage: { input_tokens: 10, output_tokens: 1 } } });
    let blockIndex = 0;
    const toolCalls = step.tools ?? (step.tool ? [step.tool] : []);
    let toolIndex = 0;
    for (const call of toolCalls) {
      send({ type: 'content_block_start', index: blockIndex, content_block: { type: 'tool_use', id: `toolu_mock_${turn}_${toolIndex}`, name: call.name, input: {} } });
      send({ type: 'content_block_delta', index: blockIndex, delta: { type: 'input_json_delta', partial_json: JSON.stringify(call.input ?? {}) } });
      send({ type: 'content_block_stop', index: blockIndex });
      blockIndex += 1;
      toolIndex += 1;
    }
    const text = step.text ?? '';
    if (text) {
      send({ type: 'content_block_start', index: blockIndex, content_block: { type: 'text', text: '' } });
      send({ type: 'content_block_delta', index: blockIndex, delta: { type: 'text_delta', text } });
      send({ type: 'content_block_stop', index: blockIndex });
    }
    send({ type: 'message_delta', delta: { stop_reason: toolCalls.length > 0 ? 'tool_use' : 'end_turn' }, usage: { output_tokens: 5 } });
    send({ type: 'message_stop' });
    res.end();
  });
  server.listen({ host: '127.0.0.1', port: 0, exclusive: true });
  await once(server, 'listening');
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    get requirements() {
      return requests.filter(row => row.requirement);
    },
    async setSequence(key, steps) {
      await updateScript(script => {
        script.onlySkillRuns = true;
        (script.sequences ??= {})[key] = { steps };
        return { changed: true };
      });
    },
    get log() {
      return requests;
    },
    async close() {
      await new Promise(resolveClosed => server.close(resolveClosed));
    },
  };
}
