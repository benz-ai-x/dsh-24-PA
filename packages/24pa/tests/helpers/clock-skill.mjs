import { randomUUID } from 'node:crypto';
import { makeSkillPackage, parseSkillMarkdown } from '../../lib/skill-package.js';

export async function admitClockSkill(repos, workspace, tools = []) {
  const markdown = '---\nname: clock\ndescription: clock\nmetadata:\n  track: agent\n  tools: ' + JSON.stringify(tools) + '\n---\nReturn a result.';
  let entry = await repos.skills.change({ requestId: randomUUID(), requestHash: 'create', op: 'save', displayName: '计时验证', version: {
    package_data: makeSkillPackage([{ path: 'SKILL.md', bytes: Buffer.from(markdown) }]), definition: parseSkillMarkdown(markdown), validation_error: null } });
  entry = await repos.skills.change({ requestId: randomUUID(), requestHash: 'publish', op: 'publish', id: entry.id, expectedRevision: entry.revision, versionId: entry.draft_version });
  const version = await repos.skills.version(entry.active_version);
  return repos.skillRuns.admit({ request_id: randomUUID(), request_hash: 'run', skill_id: entry.id, version_id: version.id, source_session_id: 'source', workspace_path: workspace, mode: 'local', trial: false, expectedRevision: entry.revision,
    snapshot: { name: '计时验证', definition: version.definition, package: version.package_data, contract: null, parameters: {}, tools, permissionHash: 'allowed' } });
}
