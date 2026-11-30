import type { Tx } from '../../shared/db.js';

// An order is delivered (COMPLETED) when confirmed dispatches cover every
// line sold with inventory and the warehouse marked every line sold without
// it as delivered. The only place that completes an order: called after a
// dispatch is confirmed and after a delivery without inventory.
export async function completeOrderIfDelivered(tx: Tx, orderId: string, now = new Date()) {
  const lines = await tx.salesOrderLine.findMany({
    where: { salesOrderId: orderId },
    select: { quantity: true, stockTracked: true, deliveredAt: true, dispatchLines: { select: { dispatchedQuantity: true } } },
  });
  const complete = lines.every((line) =>
    line.stockTracked ? line.dispatchLines.reduce((total, dl) => total + dl.dispatchedQuantity, 0) >= line.quantity : line.deliveredAt !== null,
  );
  if (complete) await tx.salesOrder.update({ where: { id: orderId }, data: { status: 'COMPLETED', completedAt: now } });
  return complete;
}
