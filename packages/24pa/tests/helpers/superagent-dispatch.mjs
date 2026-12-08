import { randomUUID } from 'node:crypto';
import { vi } from 'vitest';
import { createRepos } from '../../lib/repo.js';
import { makeSkillPackage, parseSkillMarkdown, skillContract } from '../../lib/skill-package.js';

// Support for the #348 dispatch tests: how message E of the #347 samples and its two items reach the
// router and the run admission. Every ledger the tests open is real SQLite at the current migration.

// The ledger identity the #347 samples are written against: the trigger ID of message E carries this workspace ID.
export const LEDGER = { workspaceId: '00000000-0000-4000-8000-000000000001', workspacePath: '/sample/workspace', ownerOpenId: 'ou_sample_owner' };

/** The entry's answer when an acceptance re-checks admission: the gate and the policy version it runs under. */
export const admitting = (policyVersion = 'policy-sample-1', patch = {}) => vi.fn(async () => ({ admitted: true, policyVersion, ...patch }));

/** Message E of the #347 main sample, as the source adapter hands it to the router. */
export function messageE(ownerMessage) {
  return {
    source: { kind: 'feishu', app: 'cli_sample_app', tenant: 'tenant_sample', owner: 'ou_sample_owner', originEventId: ownerMessage.id },
    sessionId: ownerMessage.entry.accessSessionId,
    replyTarget: ownerMessage.entry.deliveryTarget,
    text: ownerMessage.text,
  };
}

/** The Lead's first reading of message E, built from the #347 sample's two independent requests. */
export function evaluation(ownerMessage, items = ownerMessage.intents) {
  return {
    triggerId: ownerMessage.trigger.id, leadSessionId: ownerMessage.entry.accessSessionId, policyVersion: 'policy-sample-1',
    items: items.map(intent => ({ triggerId: ownerMessage.trigger.id, ownerIntentRef: intent.ownerIntentRef, role: intent.role, title: intent.expected.workItem.title })),
  };
}

/** Message E registered, its evaluation opened and the Lead's items pinned once through `router`; the stable
 * identity of each of its items. */
export async function dispatched(router, ownerMessage) {
  await router.receive(messageE(ownerMessage));
  const { eval: opened } = await router.openEvaluation({ triggerId: ownerMessage.trigger.id, leadSessionId: ownerMessage.entry.accessSessionId, policyVersion: 'policy-sample-1' });
  const items = await router.pinItems({ evalId: opened.id, items: evaluation(ownerMessage).items });
  return Object.fromEntries(items.map((item, index) => [ownerMessage.intents[index].item, item.id]));
}

/** What the routing code has fixed for one item when it accepts it: a professional role, what it may
 * touch (the sample's allowed actions) and how the work is judged. The entry session is the caller. */
export function roleAcceptance(ownerMessage, ids, letter, patch = {}) {
  const intent = ownerMessage.intents.find(entry => entry.item === letter);
  return {
    triggerId: ownerMessage.trigger.id, decisionItemId: ids[letter], caller: { sessionId: ownerMessage.entry.accessSessionId },
    execution: { kind: 'role', personaHash: `persona-${letter}-v1`, tools: letter === 'A' ? ['calendar_query', 'calendar_create'] : ['task_list'] },
    capabilities: intent.expected.actions.filter(action => action.expected === 'allowed')
      .map(action => ({ kind: 'pa24', name: action.action, effect: 'read', targets: action.targets.map(target => ({ calendarId: target })), recovery: 'ledger' })),
    completionCriteria: letter === 'A' ? '列出明天下午的日程并注明日历' : '列出今天到期的待办并注明清单',
    routeNote: letter === 'A' ? '只读日程，不改日程' : '只读待办，不改待办',
    ...patch,
  };
}

/** A managed business Skill, installed and published through the product's own Skill repository. */
export async function managedSkill(db) {
  const markdown = '---\n' + JSON.stringify({ name: 'todo-digest', description: '列出到期待办', metadata: { track: 'agent', tools: ['pa24_run'], pa24: {
    schemaVersion: 1, mode: 'business', parameters: {}, expectedResult: '到期待办清单', completionCriteria: '标注清单来源', actions: ['task_list'] } } }) + '\n---\n\n列出今天到期的待办。';
  const repos = createRepos(db);
  const change = input => repos.skills.change({ requestId: randomUUID(), requestHash: randomUUID(), ...input });
  let entry = await change({ op: 'save', displayName: '到期待办', version: {
    package_data: makeSkillPackage([{ path: 'SKILL.md', bytes: Buffer.from(markdown) }]), definition: parseSkillMarkdown(markdown), validation_error: null } });
  entry = await change({ op: 'publish', id: entry.id, expectedRevision: entry.revision, versionId: entry.draft_version });
  const version = await repos.skills.version(entry.active_version);
  return { entry, version };
}

/** The same item accepted for a managed business Skill: the Skill is pinned, and the admission is what
 * the Skill run module prepared from that pinned version. */
export function skillAcceptance(ownerMessage, ids, letter, skill, patch = {}) {
  return {
    triggerId: ownerMessage.trigger.id, decisionItemId: ids[letter], caller: { sessionId: ownerMessage.entry.accessSessionId },
    execution: {
      kind: 'skill', skill: { id: skill.entry.id, versionId: skill.version.id, packageHash: skill.version.package_data.hash, parameters: {} },
      admission: { skill_id: skill.entry.id, version_id: skill.version.id, expectedRevision: skill.entry.revision, source_session_id: ownerMessage.entry.accessSessionId,
        workspace_path: LEDGER.workspacePath, mode: 'business', trial: false,
        snapshot: { name: skill.entry.display_name, definition: skill.version.definition, package: skill.version.package_data, contract: skillContract(skill.version.definition),
          parameters: {}, tools: ['pa24_run'], permissionHash: 'policy-sample-1' } },
    },
    capabilities: [{ kind: 'pa24', name: 'task_list', effect: 'read', recovery: 'ledger' }],
    completionCriteria: '列出今天到期的待办并标注清单来源',
    routeNote: '受管业务 Skill：到期待办',
    ...patch,
  };
}
