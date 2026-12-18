import { formatLocalWallTime } from './calendar-time.js';
import { feishuCalendarAccess, feishuListAccess } from './feishu-resources.js';
import { CliUnavailableError } from './cli-source.js';
import { LarkCliError, verifiedLarkUser } from './lark.js';
import type { PaConfig } from './config.js';
import { SourceError, type SourceRegistration } from './source-config.js';
import { failedSourceEvidence, unknownCapabilities, type SourceEvidence, type SourceIdentity } from './source-registry.js';
import { WecomCliError, wecomActor, wecomFailure, wecomTodoListArgs } from './wecom.js';

interface SourceAccessDeps {
  config(): PaConfig;
  locate?(platform: SourceRegistration['platform']): unknown;
  lark(args: string[]): Promise<{ data: any }>;
  wecom(args: string[]): Promise<{ data: any; raw: unknown }>;
  feishuBindingMatches?(appId: string, tenantKey: string): Promise<boolean>;
  observeWecomIdentity?(identity: SourceIdentity): Promise<void>;
  /** 惰性刷新竞态重读前的等待毫秒数；生产默认 1.5s，测试注入 0。 */
  identityRetryDelayMs?: number;
}

/** 飞书用户令牌惰性刷新：`auth status --verify` 自己触发刷新并逐一验证成功
 * 后，首个回执仍可能带着刷新前的一致性结论（#261 生产实测：刷新与
 * user_info 均 200，身份仍被判为未核验一致）。绑定匹配而结论未过时重读一
 * 次再判死；绑定不符不重试。证据与取舍见
 * docs/research/2026-11-05-晨报定时触发-飞书令牌惰性刷新竞态.md */
const FEISHU_IDENTITY_MISMATCH = '固定飞书 profile 的应用、有效用户令牌与主人身份尚未核验一致。';
const FEISHU_IDENTITY_REREAD_DELAY_MS = 1500;

// Persist only local diagnostics. Platform strings may contain OAuth URLs or
// private command output and this evidence is also visible to the assistant.
function probeFailure(error: unknown): unknown {
  if (error instanceof CliUnavailableError) return new SourceError(error.message);
  if (error instanceof WecomCliError) {
    const state = wecomFailure(error);
    if (state === 'expired') return new SourceError('权限已过期');
    if (state === 'unauthorized') return new SourceError('请在企微授权该服务后重新检查。');
    if (state === 'unavailable') return new SourceError('企业未开放该服务，请联系企业管理员。');
  }
  if ((error instanceof LarkCliError || error instanceof WecomCliError) && error.outcome === 'unknown') return new SourceError('检查超时，请核实后重试。');
  return error;
}

/** Read-only, versioned adapter evidence. Resource roles never replace object-level checks. */
export class SourceAccess {
  constructor(private readonly deps: SourceAccessDeps) {}
  async identity(platform: 'feishu' | 'wecom'): Promise<SourceIdentity> {
    if (platform === 'feishu') {
      const ownerOpenId = this.deps.config().ownerOpenId;
      const read = async () => (await this.deps.lark(['auth', 'status', '--verify'])).data;
      const boundToOwner = (auth: any) => typeof auth?.appId === 'string' && !!auth.appId
        && auth?.identities?.user?.openId === ownerOpenId;
      const verifiedUser = (auth: any) => {
        const user = auth?.identities?.user;
        return boundToOwner(auth) && verifiedLarkUser(auth)
          && typeof user?.openId === 'string' && !!user.openId ? user : null;
      };
      let auth = await read();
      let user = verifiedUser(auth);
      if (!user) {
        // 绑定已匹配而一致性结论未过（verified/tokenStatus 可能仍是刷新前的
        // 旧态）：隔刷新完成所需的时间重读一次。绑定不符是配置问题，重读只
        // 会掩盖真实不一致。
        if (!boundToOwner(auth)) throw new SourceError(FEISHU_IDENTITY_MISMATCH);
        await new Promise(resolve => setTimeout(resolve, this.deps.identityRetryDelayMs ?? FEISHU_IDENTITY_REREAD_DELAY_MS));
        auth = await read();
        user = verifiedUser(auth);
        if (!user) throw new SourceError(FEISHU_IDENTITY_MISMATCH);
      }
      if ((auth.tenantKey && user.tenantKey && auth.tenantKey !== user.tenantKey) ||
        this.deps.feishuBindingMatches && !await this.deps.feishuBindingMatches(auth.appId, auth.tenantKey || user.tenantKey || '')) {
        throw new SourceError('飞书应用或企业与已确认的主人归属不符，未读取来源。');
      }
      return { platform, ownerId: user.openId, authority: `app:${auth.appId}` };
    }
    const response = await this.deps.wecom(['identity', 'whoami']);
    const actor = wecomActor(response.raw) ?? wecomActor(response.data);
    if (!actor) throw new SourceError('企微机器人和授权真人身份未核验一致，请重新检查接入。');
    const identity = { platform, ownerId: actor.ownerId, authority: actor.authority };
    await this.deps.observeWecomIdentity?.(identity);
    return identity;
  }
  async probe(source: SourceRegistration): Promise<SourceEvidence> {
    try {
      if (this.deps.config().mode !== 'feishu') return failedSourceEvidence();
      this.deps.locate?.(source.platform);
      return await this.check(source);
    } catch (error) {
      return failedSourceEvidence(probeFailure(error));
    }
  }

  async check(source: SourceRegistration): Promise<SourceEvidence> {
    const result: SourceEvidence = { checkedAt: new Date().toISOString(), state: 'pending', identity: null, resource: null, capabilities: unknownCapabilities(), message: '尚未核验' };
    if (!source.resourceId) return { ...result, message: '请先补齐资源标识。' };
    const evidence = await (source.platform === 'feishu' ? this.feishu(source, result) : this.wecom(source, result));
    return { ...evidence, checkedAt: new Date().toISOString() };
  }

  private async feishu(source: SourceRegistration, result: SourceEvidence): Promise<SourceEvidence> {
    const identity = await this.identity('feishu');
    if (source.ownerId && source.ownerId !== identity.ownerId) throw new SourceError('固定飞书 profile 与来源的主人身份尚未核验一致。');
    if (source.resourceKind === 'calendar') {
      let resourceId = source.resourceId;
      if (resourceId === 'primary') {
        const { data } = await this.deps.lark(['calendar', 'calendars', 'primary', '--as', 'user', '--user-id-type', 'open_id']);
        const matches = Array.isArray(data?.calendars) ? data.calendars.filter((row: any) => row.user_id === identity.ownerId && typeof row.calendar?.calendar_id === 'string' && row.calendar.calendar_id) : [];
        if (matches.length !== 1) throw new SourceError('主日历未解析为唯一的本人日历，请核对实际日历 ID。');
        resourceId = matches[0].calendar.calendar_id;
      }
      const { data } = await this.deps.lark(['calendar', 'calendars', 'get', '--as', 'user', '--calendar-id', resourceId]);
      if (data?.calendar_id !== resourceId || data?.is_deleted === true) throw new SourceError('日历标识不符或该身份已删除此日历。');
      const { role, readable, writable } = feishuCalendarAccess(data);
      return { ...result, state: 'verified', identity, resource: { kind: 'calendar', id: resourceId }, role,
        capabilities: { ...result.capabilities, read: readable ? 'allowed' : 'denied', create: writable ? 'allowed' : 'denied',
          update: writable ? 'allowed' : 'denied', cancel: writable ? 'allowed' : 'denied', reminders: writable ? 'allowed' : 'unknown', series: writable ? 'allowed' : 'unknown' },
        message: `${readable ? '日历详情可读' : role === 'free_busy_reader' ? '仅可查看忙闲，不能读取完整日程' : '日历访问权限待确认'}；${writable ? '当前资源角色允许写入，具体日程仍须核验影响范围及实际回执' : '未取得日历写入权限'}。` };
    }
    if (source.resourceKind === 'tasklist') {
      const { data } = await this.deps.lark(['task', 'tasklists', 'get', '--as', 'user', '--tasklist-guid', source.resourceId, '--user-id-type', 'open_id']);
      const list = data?.tasklist;
      if (list?.guid !== source.resourceId) throw new SourceError('任务清单回执缺少匹配的真实 GUID。');
      const { role, archived, writable } = feishuListAccess(list, identity.ownerId);
      if (archived) throw new SourceError('任务清单已删除或归档，请重新选择清单。');
      return { ...result, state: 'verified', identity, resource: { kind: 'tasklist', id: list.guid }, role,
        capabilities: { ...result.capabilities, read: 'allowed', create: writable ? 'allowed' : 'unknown' },
        message: '清单详情可读；清单协作权限与每项待办的负责人、完成和删除权限分别核验。' };
    }
    if (source.domain === 'todo' && source.resourceKind === 'authorized_scope' && source.resourceId === 'authorized') {
      await this.deps.lark(['task', '+get-related-tasks', '--as', 'user', '--include-complete', '--page-limit', '1']);
      return { ...result, state: 'verified', identity, resource: { kind: 'authorized_scope', id: 'authorized' }, role: 'related_tasks',
        capabilities: { ...result.capabilities, read: 'allowed', create: 'attemptable' },
        message: '本人相关待办接口可读；创建权限尚未核验，仅可按明确授权尝试，平台拒绝须如实报告；以实际返回的创建、负责和关注关系为准，不等同于企业全部待办。' };
    }
    return { ...result, identity, capabilities: { ...result.capabilities, read: 'adapter_unavailable' }, message: '当前飞书适配器尚未接通该授权范围类型，请登记具体日历或清单。' };
  }

  private async wecom(source: SourceRegistration, result: SourceEvidence): Promise<SourceEvidence> {
    if (source.resourceKind !== 'authorized_scope' || source.resourceId !== 'authorized') return { ...result,
      capabilities: Object.fromEntries(Object.keys(result.capabilities).map(key => [key, 'adapter_unavailable'])) as SourceEvidence['capabilities'],
      message: '当前固定版本企微 CLI 未暴露指定日历／清单容器的参数；需核验对应接口和授权，不能将此容器伪装为授权范围。' };
    const identity = await this.identity('wecom');
    if (source.ownerId && source.ownerId !== identity.ownerId) throw new SourceError('企微机器人和授权真人身份未核验一致，请重新检查接入。');
    const now = new Date(), end = new Date(now.getTime() + 60_000), zone = this.deps.config().timeZone;
    const receipt = await this.deps.wecom(source.domain === 'calendar'
      ? ['calendar', 'schedules', 'list', '--begin-time', formatLocalWallTime(now, zone), '--end-time', formatLocalWallTime(end, zone)]
      : wecomTodoListArgs(1));
    const actor = wecomActor(receipt.raw);
    if (actor && (actor.ownerId !== identity.ownerId || actor.authority !== identity.authority)) {
      await this.deps.observeWecomIdentity?.({ platform: 'wecom', ownerId: actor.ownerId, authority: actor.authority });
      throw new SourceError('服务回执的企微身份与原绑定不符。');
    }
    const after = await this.identity('wecom');
    if (after.ownerId !== identity.ownerId || after.authority !== identity.authority) throw new SourceError('企微身份已变化。');
    return { ...result, state: 'verified', identity, resource: { kind: 'authorized_scope', id: 'authorized' }, role: 'authorized_scope',
      capabilities: { ...result.capabilities, read: 'allowed', create: 'attemptable' },
      message: '当前真人授权范围可读；创建权限尚未核验，仅可按明确授权尝试，平台拒绝须如实报告，实际写入以回执为准。此范围不是可指定的公司／项目日历容器，既有对象覆盖和逐项角色须另行核验。' };
  }
}
