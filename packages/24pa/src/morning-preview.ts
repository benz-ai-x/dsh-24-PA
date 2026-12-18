import { runMorningBrief, type MorningAction, type MorningServices } from './morning-brief.js';
import type { DesktopScope } from './desktop-journal.js';

const morningActions = {
  morning_read: 'read',
  morning_preview: 'preview',
  morning_listen: 'listen',
  morning_save: 'save',
  morning_enable: 'enable',
  morning_send: 'send',
  morning_send_preview: 'previewSend',
} satisfies Record<string, MorningAction>;

export async function morningPreview(services: MorningServices, scope: DesktopScope,
  input: Record<string, unknown>, binding = typeof input.workspaceBinding === 'string' ? input.workspaceBinding : null) {
  const { op, itemId, planId, goalId, schedule, draftVersion, expectedRevision, requestId, fingerprint, confirm } = input;
  if (typeof op !== 'string' || !Object.hasOwn(morningActions, op)) {
    throw new Error('工作区、晨报或本人授权已变化，请重新核对原记录。');
  }
  const result = await runMorningBrief(services, scope, binding, {
    action: morningActions[op as keyof typeof morningActions],
    itemId, planId, goalId, schedule, draftVersion, expectedRevision, requestId, fingerprint, confirm,
  });
  return 'revision' in result ? { workspaceBinding: binding, ...result } : result;
}
