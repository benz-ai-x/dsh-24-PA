import type { PaDb } from './db.js';
import type { ActionOperationRow } from './repo/work.js';

export const RESULT_KEY = '_externalResult';
export const hasExternalResult = (row: Pick<ActionOperationRow, 'receipt'>): boolean =>
  Object.hasOwn(row.receipt ?? {}, RESULT_KEY);

/** An answer, even null, rules out blind retries. It does not prove success. */
export const isUnsettled = (row: Pick<ActionOperationRow, 'status' | 'receipt'>): boolean =>
  row.status === 'running' || row.status === 'unknown' || (row.status === 'failed' && hasExternalResult(row));

const inProgressSql = "o.status in ('running', 'unknown')";

// On SQLite -> preserves JSON null, while ->> conflates it with a missing
// key. PostgreSQL keeps its historical text extraction.
export function unsettledOperationSql(kind: PaDb['kind']): string {
  const extract = kind === 'sqlite' ? '->' : '->>';
  return `(${inProgressSql}
    or (o.status = 'failed' and o.receipt${extract}'${RESULT_KEY}' is not null))`;
}

// PostgreSQL's Worker and installation checks historically only considered
// running and unknown outcomes. SQLite uses the same test as recovery.
export function unconfirmedWriteSql(kind: PaDb['kind']): string {
  return kind === 'sqlite' ? unsettledOperationSql(kind) : inProgressSql;
}
