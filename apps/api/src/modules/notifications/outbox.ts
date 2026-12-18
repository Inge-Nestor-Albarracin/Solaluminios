import type { Tx } from '../../shared/db.js';

// Business notification kinds delivered by Web Push. The text shown on the
// device is decided by the service worker from the kind (discreet, no
// commercial data on a locked screen).
export type NotificationKind =
  | 'dispatch-assigned'
  | 'dispatch-reassigned'
  | 'dispatch-cancelled'
  | 'dispatch-incident'
  | 'dispatch-confirmed'
  | 'dispatch-overdue'
  // Global discount of a quote: to the chosen administrator / to the seller
  // (approved or rejected; «resolved» only for notices queued before).
  | 'discount-requested'
  | 'discount-approved'
  | 'discount-rejected'
  | 'discount-resolved'
  // Manual prices of a quote: to the chosen administrator / to the seller.
  | 'price-requested'
  | 'price-approved'
  | 'price-rejected'
  | 'price-resolved'
  // Material requests: to the worker who prepares it / the store and the
  // requester when it leaves / the requester when it arrives / the worker.
  | 'material-request-assigned'
  | 'material-request-shipped'
  | 'material-request-received'
  | 'material-request-cancelled'
  // To the reviewer of incomplete bundles (setting).
  | 'material-request-incomplete'
  | 'material-request-line-removed'
  // Billing: to the billing user (order to invoice / no longer to invoice /
  // invoiced order cancelled: void it) and to the seller (invoiced).
  | 'billing-requested'
  | 'billing-cancelled'
  | 'billing-void-needed'
  | 'order-billed'
  // Accessories: to the administrator, an entry or an exit without a sale.
  | 'accessory-entry'
  | 'accessory-exit'
  // Sales returns: to the chosen administrator (to authorise), the warehouse
  // (to receive), the requester (approved / rejected / received), whoever
  // had a task of a cancelled one, and billing (credit note).
  | 'return-requested'
  | 'return-approved'
  | 'return-rejected'
  | 'return-to-receive'
  | 'return-received'
  | 'return-cancelled'
  | 'credit-note-needed'
  // Accessory purchase: to the owner, to set its sale prices.
  | 'sale-price-pending'
  // Sales without inventory: to the warehouse user who delivers them.
  | 'untracked-delivery'
  // ...and to the seller once it is delivered.
  | 'untracked-delivered';

export interface OutboxItem {
  userId: string;
  kind: NotificationKind;
  // Logical identity of the notice: the same key is never queued twice
  // (retries of the business operation, repeated reads of a chip…).
  dedupeKey: string;
  dispatchId?: string | null;
}

// Written in the SAME transaction as the business change: if the change
// commits the notice exists; if it rolls back, there is no notice. Delivery
// happens later in OutboxService (at least once, never exactly once).
export async function enqueue(tx: Tx, items: OutboxItem[]) {
  const unique = new Map<string, OutboxItem>();
  for (const item of items) unique.set(`${item.dedupeKey}|${item.userId}`, item);
  if (unique.size === 0) return;
  await tx.notificationOutbox.createMany({
    data: [...unique.values()].map((item) => ({
      userId: item.userId,
      kind: item.kind,
      dedupeKey: `${item.dedupeKey}:${item.userId}`,
      dispatchId: item.dispatchId ?? null,
    })),
    skipDuplicates: true,
  });
}
