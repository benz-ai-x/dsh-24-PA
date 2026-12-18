/** Convert a typed repository patch to assignments after the row ID at $1. */
export function updateAssignments(id: string, patch: Record<string, unknown>, options: { touch?: boolean; jsonColumn?: string } = {}) {
  const sets = options.touch === false ? [] : ['updated_at = now()'];
  const values: unknown[] = [id];
  for (const [key, value] of Object.entries(patch)) {
    sets.push(`${key} = $${values.length + 1}`);
    values.push(key === options.jsonColumn ? JSON.stringify(value) : value ?? null);
  }
  return { sets, values };
}
