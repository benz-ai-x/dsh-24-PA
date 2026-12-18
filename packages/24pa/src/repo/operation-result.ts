import type { PaDb } from '../db.js';

export const RESULT_KEY = '_externalResult';
export const IN_FLIGHT_OPERATION = new Set(['running', 'unknown']);

const inProgressSql = `o.status in (${[...IN_FLIGHT_OPERATION].map(status => `'${status}'`).join(', ')})`;

// SQLite preserves an explicit JSON null in the receipt. PostgreSQL keeps its historical text extraction.
export function unsettledOperationSql(kind: PaDb['kind']): string {
  const extract = kind === 'sqlite' ? '->' : '->>';
  return `(${inProgressSql}
    or (o.status = 'failed' and o.receipt${extract}'${RESULT_KEY}' is not null))`;
}

/** Historical PostgreSQL Worker and installation checks counted only in-flight states. */
export function unconfirmedWriteSql(kind: PaDb['kind']): string {
  return kind === 'sqlite' ? unsettledOperationSql(kind) : inProgressSql;
}
