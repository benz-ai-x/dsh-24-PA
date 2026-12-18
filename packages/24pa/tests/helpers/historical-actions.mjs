// Exercise the original processors against persisted pre-upgrade contracts.
// Only isolated fixtures use these to seed or reconcile historical operations.
// Current user and Worker permissions are tested separately through the public
// entry points. No old processor is exposed as a new runtime command.
export async function historicalAction(runtime, args, child) {
  if (runtime.db.kind !== 'sqlite') return runtime.workerActions.run(args, child);
  const item = await runtime.repos.workItems.byWorkerSession(child.id);
  if (args.action === 'minutes_adopt_actions') return runtime.minutesActions.adopt(item, args);
  if (args.action === 'note_adopt_actions') return runtime.materialActions.adopt(item, args);
  throw new Error('预期历史资料行动。');
}
