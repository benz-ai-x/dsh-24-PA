import { describe, expect, it } from 'vitest';
import { classifyLaunchRecovery } from '../../lib/launch-recovery.js';

// Breakpoint A of the phase-one plan: the ledger holds the intent, the first
// input was never submitted to DSH. Measured samples a0/a1.
describe('启动断点处置判定', () => {
  it('尚未领取提交的意图：即使冷读找不到子会话，也允许首次提交', () => {
    const recovery = classifyLaunchRecovery({ submitClaimed: false }, { found: false, matchesRun: false, executionInputs: [] });
    expect(recovery.disposition).toBe('first-submit');
  });

  // Breakpoint B, sample b4: DSH accepted the first input and the session was
  // flushed, but the plugin saved no receipt.
  it('已领取提交、冷读找到唯一带执行标识的原生输入：补记该原生消息 ID', () => {
    const recovery = classifyLaunchRecovery({ submitClaimed: true }, { found: true, matchesRun: true, executionInputs: ['ae77507b-75a9-4ec0-96e7-0b995869668f'] });
    expect(recovery).toMatchObject({ disposition: 'backfill', nativeMessageId: 'ae77507b-75a9-4ec0-96e7-0b995869668f' });
  });

  // Samples gap and b1–b3 leave the same ledger state; only the independent
  // observer knows whether DSH accepted the input.
  it('已领取提交、冷读找不到子会话：待核对，并列出所缺的子会话持久记录', () => {
    const recovery = classifyLaunchRecovery({ submitClaimed: true }, { found: false, matchesRun: false, executionInputs: [] });
    expect(recovery).toMatchObject({ disposition: 'verify', gaps: ['host.session'] });
  });

  // A persisted child session alone does not prove DSH accepted this run's input.
  it('已领取提交、找到子会话但没有带本执行标识的原生输入：待核对，并列出所缺的原生输入', () => {
    const recovery = classifyLaunchRecovery({ submitClaimed: true }, { found: true, matchesRun: true, executionInputs: [] });
    expect(recovery).toMatchObject({ disposition: 'verify', gaps: ['host.executionInput'] });
  });

  it('同一执行标识对应两条原生输入：待核对，不任选其一补记', () => {
    const recovery = classifyLaunchRecovery({ submitClaimed: true }, { found: true, matchesRun: true,
      executionInputs: ['1d315b76-3418-44d9-b4ac-d1bd39a36b9e', 'ae77507b-75a9-4ec0-96e7-0b995869668f'] });
    expect(recovery).toMatchObject({ disposition: 'verify', gaps: ['host.executionInput.ambiguous'] });
    expect(recovery.nativeMessageId).toBeUndefined();
  });

  // A native input inside a session whose workspace or parent differs is not this run's receipt.
  it('子会话的工作区、父子会话或代次与原运行不符：待核对，不补记', () => {
    const recovery = classifyLaunchRecovery({ submitClaimed: true }, { found: true, matchesRun: false, executionInputs: ['ae77507b-75a9-4ec0-96e7-0b995869668f'] });
    expect(recovery).toMatchObject({ disposition: 'verify', gaps: ['host.runIdentity'] });
    expect(recovery.nativeMessageId).toBeUndefined();
  });

  // The ledger says the input was never submitted, yet DSH holds it: the records conflict.
  it('尚未领取提交、宿主却已有带本执行标识的原生输入：两份记录冲突，待核对而不是再次提交', () => {
    const recovery = classifyLaunchRecovery({ submitClaimed: false }, { found: true, matchesRun: true, executionInputs: ['82b010d3-bd89-4a11-9723-911586323969'] });
    expect(recovery).toMatchObject({ disposition: 'verify', gaps: ['ledger.submitClaim'] });
    expect(recovery.nativeMessageId).toBeUndefined();
  });

  it('补记的决定列出它读过的原记录：提交领取、子会话、运行身份、原生输入', () => {
    const recovery = classifyLaunchRecovery({ submitClaimed: true }, { found: true, matchesRun: true, executionInputs: ['ae77507b-75a9-4ec0-96e7-0b995869668f'] });
    expect(recovery.read).toEqual(['ledger.submitClaim', 'host.session', 'host.runIdentity', 'host.executionInput']);
  });

  it('首次提交的决定列出它读过的原记录：提交领取与原生输入', () => {
    const recovery = classifyLaunchRecovery({ submitClaimed: false }, { found: false, matchesRun: false, executionInputs: [] });
    expect(recovery.read).toEqual(['ledger.submitClaim', 'host.executionInput']);
  });

  it.each([
    ['找不到子会话', { submitClaimed: true }, { found: false, matchesRun: false, executionInputs: [] }, ['ledger.submitClaim', 'host.session']],
    ['运行身份不符', { submitClaimed: true }, { found: true, matchesRun: false, executionInputs: ['82b010d3-bd89-4a11-9723-911586323969'] },
      ['ledger.submitClaim', 'host.session', 'host.runIdentity']],
    ['找不到原生输入', { submitClaimed: true }, { found: true, matchesRun: true, executionInputs: [] },
      ['ledger.submitClaim', 'host.session', 'host.runIdentity', 'host.executionInput']],
    ['原生输入不唯一', { submitClaimed: true }, { found: true, matchesRun: true, executionInputs: ['1d315b76-3418-44d9-b4ac-d1bd39a36b9e', 'ae77507b-75a9-4ec0-96e7-0b995869668f'] },
      ['ledger.submitClaim', 'host.session', 'host.runIdentity', 'host.executionInput']],
    ['未领取提交却有原生输入', { submitClaimed: false }, { found: true, matchesRun: true, executionInputs: ['82b010d3-bd89-4a11-9723-911586323969'] }, ['ledger.submitClaim', 'host.executionInput']],
  ])('待核对（%s）的决定列出它读过的原记录', (_case, intent, session, read) => {
    expect(classifyLaunchRecovery(intent, session).read).toEqual(read);
  });
});
