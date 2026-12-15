import type { Understand } from './requirement.js';
import type { Repos } from './repo.js';
import type { PaConfig } from './config.js';
import type { SkillRuns } from './skill-runs.js';
import type { SkillPackages } from './skill-packages.js';
import type { SkillManagement } from './skill-management.js';
import type { SourceCalendar } from './source-calendar.js';
import type { SourceTodo } from './source-todo.js';
import type { SourceRegistry, SourceTarget } from './source-registry.js';
import type { TaskPlanService } from './task-plan-service.js';
import { jsonFingerprint } from './util.js';
import { captureRunSkill } from './skill-selection.js';
import { readSkillFile, parseSkillMarkdown } from './skill-package.js';
import { applicationDraft, applicationMarkdown, applicationSchedule, applicationText, composeRequest, MORNING_APPLICATION, type AppDraft, type AppSchedule } from './skill-app-draft.js';
import { applicationPlanForm, applicationPlanMatch, enableApplicationPlan } from './skill-app-plan.js';
import { trialReport } from './skill-app-trial.js';
import { sourceDisplayLabel, targetDisplayLabel } from './source-config.js';

type Input = Record<string, unknown>;
type Gap = { code: 'unpublished'|'otherApps'|'grant'|'connection'|'scope'; text: string };
type TrialGap = { domain: AppDraft['sources'][number]; text: string } &
  ({ code: 'disabled' } | { code: 'unchecked'; name: string; nameEn: string });
type Context = { repos: Repos<'skillRuns' | 'skills' | 'taskPlans' | 'workPlanning'>; binding: string; config: PaConfig; permission: string };
interface Dependencies {
  understand: Understand;
  context(): Context | null;
  lease<T>(work: () => Promise<T>): Promise<T>;
  gate<T>(key: string, work: () => Promise<T>): Promise<T>;
  packages: SkillPackages; management: SkillManagement; plans: TaskPlanService; runs: SkillRuns;
  registry: SourceRegistry; calendar: SourceCalendar; todo: SourceTodo;
  refresh(): Promise<void>;
}

const labels = { calendar: '日程', todo: '待办' };
const worker = { calendar: 'calendar', todo: 'tasks' };
function trialGap(item: TrialGap) {
  if (item.code === 'disabled') return { ...item,
    textEn: `${item.domain === 'todo' ? 'Tasks' : 'Calendars'} are not connected or enabled. This preview skips them.` };
  return { ...item, textEn: `Read access to ${item.nameEn} has not been verified. This source was skipped.` };
}
const changed = () => new Error('应用内容、身份或安排已改变，请重新预览。');
const builtinDraft = (): AppDraft => ({
  title: '工作晨报', goal: '根据当天日程、待办和前一天的进展准备工作晨报。', period: 'day', sources: ['calendar', 'todo'],
  steps: '核对日程、截止时间与冲突，列出当天重点和可执行的第一步。', output: '按轻重缓急列出建议，注明依据、缺口和需本人取舍的事项。',
});

/** Application editing, testing and activation all use the same managed
 * package. No new application catalog, scheduler or delivery ledger. */
export class SkillApplications {
  constructor(private readonly deps: Dependencies) {}

  private context(input: Input) {
    const ctx = this.deps.context();
    if (!ctx || ctx.binding !== input.workspaceBinding) throw new Error('应用所属工作区已切换，请刷新。');
    if (ctx.repos.workPlanning.storage !== 'sqlite') throw new Error('应用向导仅在 SQLite 工作区可用。');
    return ctx;
  }

  private async open(ctx: Context, id: unknown, requested?: unknown) {
    const builtin = id === MORNING_APPLICATION;
    if (!builtin && (typeof id !== 'string' || !id.startsWith('managed:'))) throw new Error('请在应用中选择工作晨报或已保存的个人应用。');
    const entry = builtin ? null : await ctx.repos.skills.get(String(id).slice(8));
    const selection = await captureRunSkill({ id, original: false, versionId: requested ?? entry?.draft_version,
      repos: ctx.repos, binding: ctx.binding, packages: this.deps.packages, management: this.deps.management });
    if (requested !== undefined && selection.versionId !== requested) throw changed();
    const markdown = readSkillFile(selection.pkg, 'SKILL.md').toString('utf8');
    const app = selection.definition.metadata?.application as { version?: number; draft?: AppDraft; schedule?: AppSchedule; copyFrom?: string } | undefined;
    if (!builtin && app?.version !== 1) throw new Error('该应用使用原始 Skill 包，请在 Skill 管理中查看和编辑。');
    const draft = builtin ? builtinDraft() : applicationDraft(app?.draft);
    const schedule = builtin ? applicationSchedule({ repeat: 'weekdays', time: '08:00', channel: ctx.config.preferences?.notify ?? 'none' }, ctx.config.timeZone)
      : app?.schedule ? applicationSchedule(app.schedule, ctx.config.timeZone) : null;
    // Earlier versions may have different wording. The action and tool contract
    // must still match the selected sources exactly before this editor can use it.
    if (!builtin && (selection.pkg.files.length !== 1 ||
      jsonFingerprint(selection.definition.metadata) !== jsonFingerprint(parseSkillMarkdown(applicationMarkdown(draft, schedule, app?.copyFrom)).metadata)))
      throw new Error('该 Skill 已在其他编辑器中修改，请从原技能管理核对，不会替换其权限或内容。');
    const trialCount = (await ctx.repos.skills.verification(selection.runSkillId, selection.versionId)).trials;
    const fingerprint = jsonFingerprint([selection.id, selection.versionId, selection.revision, selection.pkg.hash]);
    return { selection, view: { workspaceBinding: ctx.binding, oneOff: false, builtin, draft, schedule, markdown,
      id: selection.id, versionId: selection.versionId, revision: selection.revision, activeVersion: entry?.active_version ?? (builtin ? selection.versionId : null),
      copyFrom: app?.copyFrom, fingerprint, trialCount } };
  }

  private async fromRequest(ctx: Context, value: unknown) {
    const request = await this.deps.understand(applicationText(value), { entry: 'application', timeZone: ctx.config.timeZone });
    return composeRequest(request, ctx.config.timeZone, ctx.config.preferences?.notify ?? 'none');
  }

  compose(input: Input) {
    return this.deps.lease(async () => {
      const ctx = this.context(input);
      if (input.id && !input.draft) return (await this.open(ctx, input.id, input.versionId)).view;
      const origin = input.copyFrom ? await this.open(ctx, input.copyFrom) : null;
      const proposal = input.draft ? { draft: applicationDraft(input.draft), schedule: input.schedule ? applicationSchedule(input.schedule, ctx.config.timeZone) : null }
        : origin ? { draft: { ...origin.view.draft, title: origin.view.draft.title.slice(0, 114) + ' · 个人版' }, schedule: origin.view.schedule }
        : await this.fromRequest(ctx, input.text);
      if ('oneOff' in proposal && proposal.oneOff) return { ...proposal, workspaceBinding: ctx.binding };
      const { draft, schedule } = proposal, copyFrom = origin?.view.id;
      const markdown = applicationMarkdown(draft, schedule, copyFrom);
      return { workspaceBinding: ctx.binding, builtin: false, oneOff: false, draft, schedule, markdown, copyFrom, fingerprint: jsonFingerprint(markdown), trialCount: 0 };
    });
  }

  private async save(ctx: Context, input: Input, requestId: string, receipt: string) {
    const repeated = await ctx.repos.skills.repeated(requestId, receipt);
    if (repeated) return { ...(await this.open(ctx, 'managed:' + repeated.id)).view, repeated: true };
    if (input.id === MORNING_APPLICATION) throw new Error('内置工作晨报只读，请定制个人副本。');
    const original = input.id ? await this.open(ctx, input.id) : undefined;
    const base = { id: input.id, op: input.op, expectedRevision: input.expectedRevision, workspaceBinding: ctx.binding, requestId };
    let command: Input;
    if (input.op === 'publish') {
      if (!original || input.confirm !== true || input.fingerprint !== original.view.fingerprint
        || input.versionId !== original.view.versionId) throw changed();
      command = { ...base, confirm: true, versionId: original.view.versionId };
    } else {
      const draft = applicationDraft(input.draft), schedule = input.schedule ? applicationSchedule(input.schedule, ctx.config.timeZone) : null;
      const copyFrom = original ? original.view.copyFrom : input.copyFrom ? (await this.open(ctx, input.copyFrom)).view.id : undefined;
      command = { ...base, displayName: draft.title, markdown: applicationMarkdown(draft, schedule, copyFrom) };
    }
    const result = await this.deps.packages.change(command, undefined, receipt);
    await this.deps.refresh();
    return { ...(await this.open(ctx, 'managed:' + result.entry.id)).view, repeated: result.repeated, warnings: result.warnings };
  }

  private async trial(ctx: Context, opened: Awaited<ReturnType<SkillApplications['open']>>) {
    const { view } = opened;
    const targets: SourceTarget[] = [], missing: TrialGap[] = [];
    const { entries } = await this.deps.registry.list();
    for (const domain of view.draft.sources) {
      const selected = entries.filter(s => s.domain === domain && s.enabled && !!s.resourceId);
      if (ctx.config.mode === 'demo' || !ctx.config.enabledWorkers.includes(worker[domain]) || !selected.length) {
        missing.push({ code:'disabled', domain, text:labels[domain] + '尚未接入或未启用，本次不读取。' });
        continue;
      }
      for (const source of selected) {
        const target = await this.deps.registry.storedReadTarget(source.id);
        if (target) targets.push(target);
        else missing.push({ code:'unchecked', domain, ...sourceDisplayLabel(source),
          text:source.name + '尚未核对读取权限，本次不读取。' });
      }
    }
    const permissions = targets.map(target => ({ domain:target.domain, ...targetDisplayLabel(entries, target) }));
    const timeZone = view.schedule?.timeZone ?? view.draft.scheduleDefaults?.timeZone ?? ctx.config.timeZone;
    const fingerprint = jsonFingerprint(['trial', view.fingerprint, ctx.permission, timeZone, missing, targets.map(({ checkedAt, ...target }) => target)]);
    return { id: view.id, purpose: 'trial' as const, versionId: view.versionId, trialCount: view.trialCount, permissions, missing: missing.map(trialGap),
      targets, timeZone, workspaceBinding: ctx.binding, fingerprint, usesModel: true,
      message: '仅用本次可读资料生成试运行结果，可能产生模型费用。不会写入日程、待办或工作建议，不启用定时或外发。' };
  }

  private async activation(ctx: Context, input: Input, opened: Awaited<ReturnType<SkillApplications['open']>>) {
    const { view, selection } = opened;
    const schedule = applicationSchedule(input.schedule ?? view.schedule, ctx.config.timeZone);
    const title = input.title ? String(input.title) : view.draft.title;
    const form = applicationPlanForm(view.id, title, schedule, ctx.binding);
    const draft = await this.deps.plans.draft(form);
    const { entries } = await this.deps.registry.list();
    const roles = view.draft.sources.filter(domain => !view.builtin || entries.some(s => s.enabled && s.resourceId && s.domain === domain))
      .map(domain => worker[domain]);
    if (view.builtin && !roles.includes('calendar') && !ctx.config.enabledWorkers.includes('calendar')) roles.push('digest');
    const required = [...new Set(['skill', ...roles])];
    const missing: Gap[] = [];
    if (!view.builtin && view.activeVersion !== selection.versionId) missing.push({code:'unpublished', text:'请先确认保存为应用，再安排定时任务。'});
    const enable = required.filter(role => !ctx.config.enabledWorkers.includes(role));
    const add = !ctx.config.extraBusinessSkills.includes(selection.name);
    const unrelated = enable.includes('skill') && ctx.config.extraBusinessSkills.some(name => name !== selection.name);
    if (unrelated) missing.push({code:'otherApps', text:'开启业务 Skill 还会恢复其他已登记应用。请先到能力与维护核对原放行名单。'});
    const grant = !unrelated && (enable.length || add) ? { enabledWorkers: [...ctx.config.enabledWorkers, ...enable],
      extraBusinessSkills: [...ctx.config.extraBusinessSkills, ...(add ? [selection.name] : [])] } : undefined;
    if (grant) missing.push({code:'grant', text:'请先核对并允许本应用所需的业务能力。'});
    const permissions = view.draft.sources.map(domain => ({domain}));
    const common = { ...draft, id: view.id, versionId: selection.versionId, purpose: 'enable' as const, workspaceBinding: ctx.binding,
      usesModel: true, timeZone: schedule.timeZone, schedule, firstAt: draft.nextTimes[0], permissions, missing, grant, trialCount: view.trialCount };
    let proposal: Awaited<ReturnType<TaskPlanService['creationPreview']>> | undefined;
    if (!missing.length) {
      try { proposal = await this.deps.plans.creationPreview(form); }
      catch (error) { missing.push({code:'connection', text:(error as Error).message}); }
    }
    if (!proposal) return { view: { ...common, fingerprint: '', existingPlanId: undefined, authorization: undefined, sourceLabels: undefined } };
    if (proposal.authorization.skill.versionId !== selection.versionId) throw changed();
    const match = await applicationPlanMatch(ctx.repos, proposal, input);
    const fingerprint = jsonFingerprint(['enable', ctx.permission, view.fingerprint, proposal.fingerprint, common.firstAt, input.planId, input.expectedRevision]);
    const sourceLabels = (proposal.authorization.readTargets ?? []).map(target => targetDisplayLabel(entries, target));
    return { proposal, match, view: { ...proposal, ...common, sourceLabels, existingPlanId: match.plan?.id, fingerprint } };
  }

  preview(input: Input) {
    return this.deps.lease(async () => {
      const ctx = this.context(input), opened = await this.open(ctx, input.id, input.versionId);
      if (input.purpose === 'trial') return this.trial(ctx, opened);
      if (input.purpose !== 'enable') throw new Error('请选择试运行或启用定时。');
      return (await this.activation(ctx, input, opened)).view;
    });
  }

  change(input: Input) {
    return this.deps.lease(async () => {
      const ctx = this.context(input), { op, requestId, workspaceBinding, ...payload } = input;
      if (typeof requestId !== 'string' || !/^[a-zA-Z0-9-]{16,100}$/.test(requestId)) throw new Error('缺少有效的应用操作标识。');
      const receipt = jsonFingerprint(['application', op, payload]);
      if (op === 'save' || op === 'publish') return this.save(ctx, input, requestId, receipt);
      if (!['trial','enable'].includes(String(op)) || input.confirm !== true || !input.fingerprint) throw new Error('请先预览并确认本次操作。');
      return this.deps.gate('application:' + (op === 'trial' ? requestId : input.id), async () => {
        if (op === 'trial') {
          const prior = await ctx.repos.skillRuns.repeated(requestId, receipt);
          if (prior) return { run: (await this.deps.runs.inspect({ workspaceBinding, runId: prior.id })).run, repeated: true, workspaceBinding };
          const opened = await this.open(ctx, input.id, input.versionId);
          const check = await this.trial(ctx, opened);
          if (check.fingerprint !== input.fingerprint) throw changed();
          await ctx.repos.skillRuns.checkNewWork(opened.selection.runSkillId);
          const report = await trialReport(opened.view.draft.period, check, this.deps);
          return this.deps.runs.applicationTrial({ workspaceBinding: ctx.binding, selection: opened.selection, report, requestId, hash: receipt });
        }
        const operation = { requestId: 'application:' + requestId, requestHash: receipt };
        const prior = await ctx.repos.taskPlans.repeated(operation);
        if (prior) return { plan: await ctx.repos.taskPlans.get(prior.id), repeated: true, workspaceBinding };
        const opened = await this.open(ctx, input.id, input.versionId);
        const check = await this.activation(ctx, input, opened);
        if (!check.proposal || !check.match || check.view.fingerprint !== input.fingerprint) throw changed();
        const result = await enableApplicationPlan(this.deps.plans, check.proposal, check.match, requestId, ctx.binding);
        await ctx.repos.taskPlans.remember(operation, result.plan);
        return { ...result, workspaceBinding };
      });
    });
  }
}
