import type { QuoteDiscountRequest, QuoteRequestKind } from '../../generated/prisma/client.js';
import { audit, type Tx } from '../../shared/db.js';
import type { SafeUser } from '../auth/auth.types.js';

// Audit action prefix of each request kind (DISCOUNT_APPROVED, MANUAL_PRICE_REJECTED…).
const REQUEST_AUDIT: Record<QuoteRequestKind, string> = { GLOBAL_DISCOUNT: 'DISCOUNT', MANUAL_PRICE: 'MANUAL_PRICE' };

// Closes a PENDING request (the quote is locked by the caller) and its task:
// answered → task completed; cancelled → task cancelled. `note` explains a
// cancellation in the audit trail; `data` adds to it.
export async function closeRequest(
  tx: Tx,
  request: Pick<QuoteDiscountRequest, 'id' | 'kind'>,
  status: 'APPROVED' | 'REJECTED' | 'CANCELLED',
  resolution: string | null,
  user: SafeUser,
  note?: string,
  data: Record<string, unknown> = {},
) {
  const now = new Date();
  const closed = await tx.quoteDiscountRequest.update({ where: { id: request.id }, data: { status, resolvedAt: now, resolution } });
  await tx.task.updateMany({
    where: { discountRequestId: request.id, completedAt: null, cancelledAt: null },
    data: status === 'CANCELLED' ? { cancelledAt: now } : { completedAt: now },
  });
  await audit(tx, {
    entity: 'Quote',
    entityId: closed.quoteId,
    action: `${REQUEST_AUDIT[closed.kind]}_${status}`,
    userId: user.id,
    reason: resolution ?? note,
    data: { requestId: closed.id, ...(closed.requestedPercent ? { percent: closed.requestedPercent.toString() } : {}), ...data },
  });
}
