import { createHash } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import type { Tx } from './db.js';

// Idempotent operations: the same operationKey with the same data returns
// what was saved; with other data it is refused (409). Answering «saved»
// would drop the change without anyone noticing (testers, 23/12/2026).
type Scope = 'convert' | 'dispatch' | 'return' | 'return-reception' | 'material-request' | 'chipless' | 'chipless-accessories';

// The same data always gives the same text: sorted keys, nothing undefined.
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([key, item]) => [key, canonical(item)]),
  );
}

export const fingerprint = (data: object) => createHash('sha256').update(JSON.stringify(canonical(data))).digest('hex');

// In the same transaction that saves the operation.
export async function rememberOperation(tx: Tx, scope: Scope, operationKey: string, data: object) {
  await tx.operationFingerprint.create({ data: { scope, operationKey, hash: fingerprint(data) } });
}

// Before answering a repeated operation. `saved` says what was saved, e.g.
// «la orden OV-000012».
export async function requireSameOperation(client: Pick<Tx, 'operationFingerprint'>, scope: Scope, operationKey: string, data: object, saved: string) {
  const row = await client.operationFingerprint.findUnique({ where: { scope_operationKey: { scope, operationKey } } });
  if (row && row.hash !== fingerprint(data)) {
    throw new ConflictException(`El primer envío sí se guardó, con otros datos: ${saved}. Revísalo antes de repetir; este cambio no se aplicó.`);
  }
}
