import type { ActionOperationRow } from './repo/work.js';

export const RESULT_KEY = '_externalResult';
export const hasExternalResult = (row: Pick<ActionOperationRow, 'receipt'>): boolean =>
  Object.hasOwn(row.receipt ?? {}, RESULT_KEY);

/** An answer, even null, rules out blind retries. It does not prove success. */
export const isUnsettled = (row: Pick<ActionOperationRow, 'status' | 'receipt'>): boolean =>
  row.status === 'running' || row.status === 'unknown' || (row.status === 'failed' && hasExternalResult(row));

// SQL counterpart for action_operation o. The JSON operator -> preserves JSON
// null; ->> would collapse it into the SQL NULL returned for a missing key.
export const unsettledOperationSql = `(o.status in ('running', 'unknown')
  or (o.status = 'failed' and o.receipt->'${RESULT_KEY}' is not null))`;
