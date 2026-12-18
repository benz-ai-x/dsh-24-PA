import { readFile } from 'node:fs/promises';
import type { PaConfig } from './config.js';
import type { AgentRegistry, ContentBlock, ContinuableStartSpec, DshAgent, DshContext, SessionTitleService } from './host.js';
import type { Repos, WorkItemRow } from './repo.js';
import { WORKER_CONTRACTS, type RoleRegistry } from './roles.js';
import { assertDirectChild, directChild } from './subagent-access.js';
import type { DispatchBasis } from './dispatch-basis.js';
import { workOwnerInputPrompt } from './work-owner-input.js';
import { workExecutionContent, recoverInputMarker } from './host-turn.js';
import { WORKER_PROMPTS, workerPersonaFor, workerStartPrompt, dispatchedWorkerStartPrompt, WORKER_RUN_GUIDANCE } from './prompts.js';
import { assertToolDeclaration } from './skills.js';
import { nowIso } from './util.js';
import { hasCalendarReturn } from './work-visibility.js';
import { isPlanReadWork } from './accepted-plan-result.js';

/** Owns native sessions for the same execution across start, continuation and retirement. */
export class WorkerLaunch {
  private readonly parents = new Set<string>();
  private readonly woken = new Set<string>();

  constructor(private readonly deps: {
    host(): DshContext;
    repos(): Repos | null;
    config(): PaConfig | null;
    sqlite(): boolean;
    signal(): AbortSignal;
    detached<T>(task: () => T): T;
    roles: RoleRegistry;
    dispatchBasis(repos: Repos, item: WorkItemRow): Promise<DispatchBasis | null>;
    persona(role: string, simple: boolean): Promise<string | null>;
    tools(item: WorkItemRow): Promise<string[]>;
    wentOn(id: string): void;
    authorize(item: WorkItemRow): Promise<unknown>;
  }) {}

  clearWakes(): void { this.woken.clear(); }

  private executionPrompt(item: WorkItemRow, content: ContentBlock[], hasOwnerWords = false): ContentBlock[] {
    const includeOwner = !hasOwnerWords && ['calendar', 'reminders'].includes(item.role);
    return [...content, ...(includeOwner ? [{ type: 'text', text: workOwnerInputPrompt(item.execution_scope?.ownerInput) }] : []), workExecutionContent(item.execution_id)];
  }

  async selectedSkill(item: WorkItemRow): Promise<{ name: string; content: string } | null> {
    if (item.role !== 'skill') return null;
    const config = this.deps.config();
    if (!item.skill || !config?.extraBusinessSkills.includes(item.skill)) throw new Error('事项选定的任务 skill 缺失或已撤销放行；请核对后重新委派。');
    if (!config.enabledWorkers.includes('skill')) throw new Error('任务 skill Worker 已撤销启用。');
    const definition = item.skill_definition;
    if (!definition || definition.name !== item.skill || definition.track !== 'agent' || !definition.content?.trim()) throw new Error('事项缺少已校验的任务 skill 定义，请重新委派。');
    assertToolDeclaration(definition.metadata, ['pa24_work', 'pa24_memory', ...(item.execution_mode === 'skill' ? ['pa24_run'] : [])], item.skill);
    return definition;
  }

  /** Starts a Worker's native child session and answers with the message id of its first input, when the host gave one. */
  async start(item: WorkItemRow, runPrompt?: ContentBlock[], delivery: 'parent' | 'caller' = 'parent'): Promise<string | void> {
    const repos = this.deps.repos(), config = this.deps.config();
    if (!repos || !config) throw new Error('工作区尚未就绪。');
    const selected = await this.selectedSkill(item);
    const parent = await this.deps.host().sessionController.resolveAgent(item.parent_session_id);
    if ('error' in parent) throw parent.error;
    const roleDef = this.deps.roles.get(item.role);
    if (!roleDef) throw new Error(`Worker 类型未注册：${item.role}`);
    const modelRoute = config.workerModels[item.role];
    // The skill catalog supplies optional simplified personas; dynamic roles
    // retain their own persona as a fallback.
    const persona = (await this.deps.persona(item.role, modelRoute?.simplePersona === true))
      ?? workerPersonaFor(item.role, modelRoute, roleDef.persona);
    const instruction = selected ? `${item.instruction}\n\n任务 skill ${selected.name}：\n${selected.content}` : item.instruction;
    const displayBrief = WORKER_PROMPTS[item.role]?.brief ?? roleDef.brief;
    const doneCriteria = item.completion_criteria ?? WORKER_CONTRACTS[item.role]?.doneCriteria;
    // Work the isolated entry accepted starts from the owner's own words (#350); the direct path starts from
    // the delegation text.
    const basis = item.decision_id && !runPrompt ? await this.deps.dispatchBasis(repos, item) : null;
    let prompt: ContentBlock[] = [{
      type: 'text',
      text: basis
        ? dispatchedWorkerStartPrompt({ title: item.title, ownerMessages: basis.ownerMessages, quote: basis.quote, instruction, nowIso: nowIso(),
          timeZone: config.timeZone, brief: displayBrief, doneCriteria, routeNote: basis.routeNote })
        : workerStartPrompt({ title: item.title, instruction, nowIso: nowIso(), timeZone: config.timeZone, brief: displayBrief, doneCriteria }),
    }];
    // DSH's startActivation needs the original image blocks admitted before launch.
    const note = item.role === 'handwriting' ? await repos.notes.noteByWorkItem(item.id) : null;
    if (note) {
      const savedPages = (await repos.notes.pagesOf(note.id)).filter(page => page.status === 'saved');
      const imageBlocks: ContentBlock[] = [];
      for (const page of savedPages) {
        const bytes = await readFile(page.storage_path);
        imageBlocks.push({ type: 'image', mediaType: page.media_type, data: bytes.toString('base64') });
      }
      if (imageBlocks.length > 0) {
        const attachments = this.deps.host().get('attachments');
        if (!attachments || typeof attachments.admitPromptContent !== 'function') {
          throw new Error('手写识别需要宿主附件服务（attachments）；当前 Host 未提供。');
        }
        const head = prompt[0] as { text: string };
        prompt = [
          ...imageBlocks,
          { type: 'text', text: `${head.text}\n以上是笔记 ${note.id} 的原稿图片（按页序）。完成后调用 pa24_work action=note_submit 提交结构化结果。` },
        ];
        prompt = (await attachments.admitPromptContent(prompt)) as ContentBlock[];
      }
    }
    if (runPrompt) prompt = runPrompt;
    else prompt.push({ type: 'text', text: WORKER_RUN_GUIDANCE });
    // A dispatched item's words are already at the head of its prompt.
    prompt = this.executionPrompt(item, prompt, !!basis);
    if (item.active_worker_run_id) await repos.workerRuns.freeze(item.active_worker_run_id, { persona, prompt, modelRoute: modelRoute ?? null,
      tools: await this.deps.tools(item), completionCriteria: item.completion_criteria ?? null });
    const startSpec: ContinuableStartSpec = {
      provider: 'spawn',
      label: `${roleDef.name} · ${item.title}`,
      childId: item.child_session_id ?? item.id,
      signal: this.deps.signal(),
      delivery,
      parent: parent.agent,
      prompt,
      maxDepth: 1,
      ...(modelRoute ? { agentOptions: { provider: modelRoute.provider, model: modelRoute.model } } : {}),
    };
    this.parents.add(item.parent_session_id);
    const activation: any = await this.deps.detached(() => this.deps.host().subagents.startActivation(startSpec))
      .catch(error => { throw Object.assign(error, { outcome: error.outcome ?? 'unknown' }); });
    void activation?.result?.catch(() => { });
    // dsh 0.2.3 derives no fallback title for a child whose first task is an
    // agent message, so the worker session is named as its catalog label. The
    // session controller refuses subagent-owned sessions; the title service
    // takes the live session itself.
    const child = (this.deps.host().get('agents') as AgentRegistry | null)?.get?.(startSpec.childId);
    const titles = this.deps.host().get('sessionTitle') as SessionTitleService | undefined;
    if (child && titles) { try { titles.rename(child.session, startSpec.label); } catch { } }
    return activation?.messageId;
  }

  async resume(item: WorkItemRow, input: string) {
    const repos = this.deps.repos(), config = this.deps.config();
    if (!repos) throw new Error('工作区尚未就绪。');
    if (!config?.enabledWorkers.includes(item.role)) throw new Error('原职责已撤销启用，不能继续执行。');
    if (this.deps.sqlite() && item.active_worker_run_id) {
      await assertDirectChild(this.deps.host(), item.parent_session_id, item.child_session_id!);
    }
    const selected = await this.selectedSkill(item);
    if (item.active_worker_run_id) {
      const run = await repos.workerRuns.current(item.id);
      if (run && !run.snapshot.execution) {
        const previous = run.snapshot.fromRunId ? await repos.workerRuns.get(run.snapshot.fromRunId) : null;
        await repos.workerRuns.freeze(run.id, { resumedInSession: item.child_session_id, fromRunId: previous?.id ?? null,
          original: previous?.snapshot.execution ?? null, selectedSkill: selected, instruction: input });
        // A plan check must read the pinned selection again. A previous turn
        // may contain a now-restricted item, even when another is still visible.
        if (previous && !await isPlanReadWork(repos, item) && !await hasCalendarReturn(repos, item)) input += '\n\n原执行和核对依据（仅续办未完成项）：\n' + JSON.stringify(await repos.workerRuns.continuation(item.id));
      }
    }
    input += '\n\n沿原交办完成剩余工作；核对原会话和已保存动作，已成功步骤不重做，未知结果先核对。使用 pa24_run progress 报告真实阶段、已完成内容和下一步；缺信息或外部结果时使用 wait。';
    if (selected) input += `\n\n任务 skill ${selected.name}：\n${selected.content}`;
    const parent = await this.deps.host().sessionController.resolveAgent(item.parent_session_id);
    if ('error' in parent) throw parent.error;
    if (this.deps.sqlite()) {
      const current = await repos.workItems.get(item.id);
      if (!current || current.execution_id !== item.execution_id || current.mandate_state === 'revoked') {
        throw new Error('原交办已变化或授权已撤回，不能继续执行。');
      }
      if (current.decision_id || current.origin === 'weixin') await this.deps.authorize(current);
    }
    this.parents.add(item.parent_session_id);
    const prompt = this.executionPrompt(item, [{ type: 'text', text: input }]);
    const messageId = await this.deps.detached(() =>
      this.deps.host().subagents.sendMessage(parent.agent, item.child_session_id!, prompt, { signal: this.deps.signal() }),
    ).catch(error => { throw Object.assign(error, { outcome: error.outcome ?? 'unknown' }); });
    return typeof messageId === 'string' ? messageId : undefined;
  }

  async quiesce(item: WorkItemRow) {
    const child = (this.deps.host().get('agents') as AgentRegistry | null)?.get?.(item.child_session_id ?? item.id);
    if (child?.whenIdle) await child.whenIdle();
    else if (child) throw new Error('宿主无法确认旧 Worker 已停止，请等待其结束后继续。');
  }

  async interrupt(item: WorkItemRow) {
    const childId = item.child_session_id ?? item.id;
    if (await directChild(this.deps.host(), item.parent_session_id, childId)) {
      this.deps.host().subagents.interrupt(childId, { kind: 'user' });
      return;
    }
    const live = (this.deps.host().get('agents') as AgentRegistry | null)?.get?.(childId);
    if (live || item.active_worker_run_id) throw new Error('原生父子会话关系不符，未执行该子会话操作。');
  }

  /** Transport only: a restart wake names a receipt already verified by admission. */
  async wake(item: WorkItemRow, runId: string, nativeMessageId: string) {
    if (this.woken.has(runId)) return true;
    const parent = await this.deps.host().sessionController.resolveAgent(item.parent_session_id);
    if ('error' in parent) return false;
    const child = item.child_session_id!;
    if (!await directChild(this.deps.host(), item.parent_session_id, child)) return 'missing-parent' as const;
    this.woken.add(runId);
    this.deps.wentOn(runId);
    try {
      await this.deps.detached(() => this.deps.host().subagents.sendMessage(parent.agent, child,
        [{ type: 'text', text: recoverInputMarker(nativeMessageId) }], { signal: this.deps.signal() }));
      return true;
    } catch (error) { this.woken.delete(runId); throw error; }
  }

  /** Native execution can outlive a stopped business row. Keep its parent
   * until the host confirms retirement, including uncertain start outcomes. */
  async retire(items: Iterable<WorkItemRow>): Promise<void> {
    const parents = new Set(this.parents);
    for (const item of items) parents.add(item.parent_session_id);
    const agents: DshAgent[] = [];
    for (const id of parents) {
      const resolved = await this.deps.host().sessionController.resolveAgent(id).catch(() => null);
      if (resolved && !('error' in resolved)) agents.push(resolved.agent);
    }
    if (agents.length) await this.deps.detached(() => this.deps.host().subagents.drainDescendants(agents));
    this.parents.clear();
  }
}
