import { IN_FLIGHT_OPERATION, RESULT_KEY } from './repo/operation-result.js';
import type { ActionOperationRow } from './repo/work.js';

export const hasExternalResult = (row: Pick<ActionOperationRow, 'receipt'>): boolean =>
  Object.hasOwn(row.receipt ?? {}, RESULT_KEY);

export const recordedExternalResult = <T>(row: Pick<ActionOperationRow, 'receipt'>): T => row.receipt![RESULT_KEY] as T;

export function externalAcceptance(row: Pick<ActionOperationRow, 'receipt'>, result: unknown) {
  return { ...row.receipt, [RESULT_KEY]: result ?? null, _externalAcceptedAt: new Date().toISOString() };
}

/** An answer, even null, rules out blind retries. It does not prove success. */
export const isUnsettled = (row: Pick<ActionOperationRow, 'status' | 'receipt'>): boolean =>
  IN_FLIGHT_OPERATION.has(row.status) || (row.status === 'failed' && hasExternalResult(row));
