import { describe, it } from 'vitest';

// Keep both sets of case names in Vitest reports, even on a machine without PG.
// No explicit selection preserves the historical two-backend unit run.
export const sqliteOnly = process.env.PA24_E2E_STORAGE === 'sqlite';
export const postgresTest = it.skipIf(sqliteOnly);

function matrix(test) {
  return (title, run) => {
    for (const storage of ['sqlite', 'postgres']) {
      test.skipIf(sqliteOnly && storage === 'postgres')(title.replace('%s', storage), () => run(storage));
    }
  };
}

export const describeStorage = matrix(describe);
export const testStorage = matrix(it);
