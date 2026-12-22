import { audit, type Tx } from '../../shared/db.js';
import type { Decimal } from '../../shared/money.js';

// Prices of the stock without chip (docs/bitacora.md#inventario-sin-chip, user,
// 17/12/2026). The stock loaded without chip does not say which container it
// came from, so it has no cost and, without a purchase, no sale price. A
// purchase with chiplessPricing is the container cost Excel loaded WITHOUT a
// packing list:
// - confirming it gives the cost of each line to the China lots without chip
//   of its reference and colour that still have no cost;
// - and creates its sale prices with the rule of the container: the most
//   expensive enabled price stays (createContainerSalePrice).
// Stock without chip loaded afterwards takes the cost of the latest confirmed
// line of its reference and colour (assignChiplessCostOnLoad).

// Lots created by the stock-without-chip upload (chipless.service.ts).
const CHIPLESS_ENTRY = 'chipless:';

type PricingLine = { id: string; lineNo: number; referenceId: string; finishId: string; unitCostCop: Decimal | null };

// China lots without chip of the line's material: the ones still without
// cost and of the purchase supplier (or without supplier) take its cost; the
// others are only counted.
export async function chiplessLotsFor(client: Pick<Tx, 'stockLot'>, supplierId: string, line: Pick<PricingLine, 'id' | 'referenceId' | 'finishId'>) {
  const lots = await client.stockLot.findMany({
    where: { entryKey: { startsWith: CHIPLESS_ENTRY }, origin: 'CHINA', referenceId: line.referenceId, finishId: line.finishId },
    select: { id: true, supplierId: true, unitCost: true, purchaseLineId: true, bundles: { select: { quantity: true } } },
    orderBy: { createdAt: 'asc' },
  });
  // Same shape as the container summary: bundles and profiles.
  const tally = (list: typeof lots) => ({
    bundles: list.reduce((sum, lot) => sum + lot.bundles.length, 0),
    profiles: list.reduce((sum, lot) => sum + lot.bundles.reduce((n, bundle) => n + bundle.quantity, 0), 0),
  });
  const own = lots.filter((lot) => lot.purchaseLineId === line.id);
  const take = lots.filter((lot) => lot.unitCost === null && lot.purchaseLineId === null && (lot.supplierId === null || lot.supplierId === supplierId));
  const otherProvenance = lots.filter((lot) => lot.unitCost === null && lot.purchaseLineId === null && lot.supplierId !== null && lot.supplierId !== supplierId);
  const otherCost = lots.filter((lot) => !own.includes(lot) && !take.includes(lot) && !otherProvenance.includes(lot));
  return { take: take.map((lot) => lot.id), summary: { inContainer: tally(own), toTake: tally(take), otherCost: tally(otherCost), otherProvenance: tally(otherProvenance) } };
}

// Gives the line's cost to lots without chip; audited per lot.
export async function assignChiplessCost(tx: Tx, lotIds: string[], line: PricingLine & { purchaseId: string }, userId: string, source: 'CHIPLESS_PRICING' | 'CHIPLESS_PRICING_ON_LOAD', now = new Date()) {
  if (!line.unitCostCop || lotIds.length === 0) return 0;
  // Same lock as the sale price of the material (createContainerSalePrice).
  const key = `sale-price:${line.referenceId}:${line.finishId}:CHINA`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
  // Never overwrites a cost: only lots still without one.
  const free = await tx.stockLot.findMany({ where: { id: { in: lotIds }, unitCost: null, purchaseLineId: null }, select: { id: true } });
  const ids = free.map((lot) => lot.id);
  const { count } = await tx.stockLot.updateMany({
    where: { id: { in: ids }, unitCost: null, purchaseLineId: null },
    data: { purchaseLineId: line.id, unitCost: line.unitCostCop, costConfirmedAt: now },
  });
  for (const lotId of ids) {
    await audit(tx, {
      entity: 'StockLot',
      entityId: lotId,
      action: 'COST_CONFIRMED',
      userId,
      data: { source, purchaseId: line.purchaseId, lineNo: line.lineNo, unitCostCop: line.unitCostCop.toString() },
    });
  }
  return count;
}

// A lot without chip loaded after its prices: the latest confirmed pricing
// line of its material and supplier gives it its cost.
export async function assignChiplessCostOnLoad(tx: Tx, lotId: string, userId: string) {
  const lot = await tx.stockLot.findUnique({ where: { id: lotId }, select: { id: true, origin: true, supplierId: true, referenceId: true, finishId: true, unitCost: true, purchaseLineId: true, entryKey: true } });
  if (!lot || lot.origin !== 'CHINA' || lot.unitCost !== null || lot.purchaseLineId !== null || !lot.entryKey?.startsWith(CHIPLESS_ENTRY)) return;
  const line = await tx.purchaseLine.findFirst({
    where: {
      referenceId: lot.referenceId,
      finishId: lot.finishId,
      origin: 'CHINA',
      unitCostCop: { not: null },
      purchase: { chiplessPricing: true, status: 'CONFIRMED', ...(lot.supplierId ? { supplierId: lot.supplierId } : {}) },
    },
    orderBy: [{ purchase: { confirmedAt: 'desc' } }, { lineNo: 'asc' }],
    select: { id: true, lineNo: true, referenceId: true, finishId: true, unitCostCop: true, purchaseId: true },
  });
  if (line) await assignChiplessCost(tx, [lot.id], line, userId, 'CHIPLESS_PRICING_ON_LOAD');
}
