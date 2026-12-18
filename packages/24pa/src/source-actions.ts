import type { SourceDomain } from './source-config.js';
import type { SourceCapability } from './source-registry.js';

const calendar = { domain: 'calendar', role: 'calendar' } as const;
const todo = { domain: 'todo', role: 'tasks' } as const;
type SourceRole = typeof calendar | typeof todo;
type SourceWorkAction = SourceRole & (
  | { effect: 'read'; capability: 'read' | null }
  | { effect: 'write'; capability: Exclude<SourceCapability, 'read'> }
);

/** Stable facts about each action. Each entry point still decides what it may admit. */
export const sourceWorkActions = {
  task_list: { ...todo, effect: 'read', capability: 'read' },
  task_get: { ...todo, effect: 'read', capability: 'read' },
  task_create: { ...todo, effect: 'write', capability: 'create' },
  task_update: { ...todo, effect: 'write', capability: 'update' },
  task_complete: { ...todo, effect: 'write', capability: 'update' },
  task_cancel: { ...todo, effect: 'write', capability: 'cancel' },
  // Listing registrations reads workspace metadata and has no platform target.
  calendar_sources: { ...calendar, effect: 'read', capability: null },
  calendar_query: { ...calendar, effect: 'read', capability: 'read' },
  calendar_busy: { ...calendar, effect: 'read', capability: 'read' },
  calendar_create: { ...calendar, effect: 'write', capability: 'create' },
  calendar_update: { ...calendar, effect: 'write', capability: 'update' },
  calendar_cancel: { ...calendar, effect: 'write', capability: 'cancel' },
  calendar_reminders: { ...calendar, effect: 'write', capability: 'reminders' },
} as const satisfies Record<string, SourceWorkAction>;

export type SourceWorkActionName = keyof typeof sourceWorkActions;
export type SourceWorkActionsFor<Role extends string> = {
  [Name in SourceWorkActionName]: (typeof sourceWorkActions)[Name]['role'] extends Role ? Name : never;
}[SourceWorkActionName];

export function sourceWorkAction(action: string): SourceWorkAction | undefined {
  return Object.hasOwn(sourceWorkActions, action) ? sourceWorkActions[action as SourceWorkActionName] : undefined;
}

/** A null binding also covers actions outside these source domains. */
export function workActionTarget(action: string): { domain: SourceDomain; effect: 'read' | 'write'; capability: SourceCapability } | null {
  const contract = sourceWorkAction(action);
  if (!contract || !contract.capability) return null;
  const { domain, effect, capability } = contract;
  return effect === 'write' ? { domain, capability, effect } : { domain, effect, capability };
}
