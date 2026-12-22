import { BadRequestException } from '@nestjs/common';
import type { MaterialOrigin, Prisma } from '../../generated/prisma/client.js';
import { nextNumber, type Tx } from '../../shared/db.js';
import { Decimal, HUNDRED, money } from '../../shared/money.js';
import { parseSerialEpc } from '../inventory/epc-serial.js';

// Container purchase from its cost Excel (docs/bitacora.md#compra-de-contenedor).
//
// - The purchase is tied to the packing list of the container and to the
//   chip fortnights of its bundles (e.g. 2.ª de noviembre y 1.ª de diciembre).
// - Confirming it moves those bundles (its references and colors) to one lot
//   per reference and color of the container (kind CONTAINER) with the cost
//   of the line; bundles registered later join it on their own.
// - Each line brings the public price WITH sales VAT, rounded to the peso;
//   the sale price is kept without VAT and the most expensive price stays
//   enabled: it never goes down by itself.

// Sales VAT the public price of the cost Excel includes.
export const SALE_VAT_PERCENT = new Decimal(19);

// How the arrival is printed on the chip: 0 + month + fortnight + year (011126).
export const CHIP_FORTNIGHT = /^0(0[1-9]|1[0-2])[12]\d{2}$/;

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
// «2.ª quincena de noviembre de 2026» for 011226.
export const fortnightLabel = (code: string) => `${code[3] === '1' ? '1.ª' : '2.ª'} quincena de ${MONTHS[Number(code.slice(1, 3)) - 1]} de ${2000 + Number(code.slice(4, 6))}`;

// The fortnight a serialized chip carries; null for any other EPC.
export function chipFortnight(epc: string): string | null {
  const chip = parseSerialEpc(epc);
  if (!chip) return null;
  const { month, half, year } = chip.arrival;
  return `0${String(month).padStart(2, '0')}${half}${String(year % 100).padStart(2, '0')}`;
}

// Public price (with VAT, whole pesos) → sale price without VAT, 2 decimals.
export const priceWithoutTax = (publicPrice: Decimal) => money(publicPrice.dividedBy(HUNDRED.plus(SALE_VAT_PERCENT).dividedBy(HUNDRED)));

// Profit of the price without VAT over the cost per profile (VAT included).
export const markupOf = (price: Decimal, cost: Decimal) => price.dividedBy(cost).minus(1).times(HUNDRED).toDecimalPlaces(4);

// Largest profit a sale price can store (markupPercent is DECIMAL(9,4)): a
// cost far too low for its price (e.g. 5 for 20.000) cannot be saved.
export const MAX_MARKUP_PERCENT = new Decimal('99999.9999');

// Why a cost and a public price (with VAT) cannot become a sale price, or
// null (docs/bitacora.md#accesorios-sin-chip).
export function priceProblem(publicPrice: Decimal, cost: Decimal): string | null {
  const price = priceWithoutTax(publicPrice);
  if (!cost.greaterThan(0)) return 'El valor bruto (costo) debe ser mayor que 0';
  if (!price.greaterThan(cost)) return `El precio sin IVA (${price.toFixed(0)}) no supera el costo (${cost.toString()})`;
  const markup = markupOf(price, cost);
  if (markup.greaterThan(MAX_MARKUP_PERCENT)) {
    return `El costo (${cost.toString()}) es muy bajo para el precio (${publicPrice.toFixed(0)}): la ganancia sería de ${markup.toFixed(0)} %. Revisa el valor bruto`;
  }
  return null;
}

// The most expensive price stays enabled: a new price is enabled only when
// there is none or it is higher than the enabled one.
export const enablesNewPrice = (price: Decimal, enabled: Decimal | null) => enabled === null || price.greaterThan(enabled);

export type CandidateStatus =
  // Moves to the container lot.
  | 'TAKE'
  // Already in this container's lot.
  | 'IN_CONTAINER'
  // Its lot has a cost confirmed by another purchase: never overwritten.
  | 'OTHER_COST'
  // Its lot is of another supplier or origin.
  | 'OTHER_PROVENANCE';

export interface ContainerCandidate {
  bundleId: string;
  epc: string;
  quantity: number;
  referenceId: string;
  finishId: string;
  fromLotId: string | null;
  status: CandidateStatus;
}

interface ContainerPurchase {
  id: string;
  supplierId: string;
  packingListId: string;
  containerFortnights: string[];
  lines: { referenceId: string; finishId: string }[];
}

const candidateLot = { select: { id: true, origin: true, supplierId: true, unitCost: true, packingListId: true } } as const;
type CandidateLot = Prisma.StockLotGetPayload<typeof candidateLot> | null;

function statusOf(lot: CandidateLot, purchase: Pick<ContainerPurchase, 'supplierId' | 'packingListId'>, chinaChip: boolean): CandidateStatus {
  if (lot?.packingListId === purchase.packingListId) return 'IN_CONTAINER';
  if (lot === null) return chinaChip ? 'TAKE' : 'OTHER_PROVENANCE';
  if (lot.origin !== 'CHINA' || (lot.supplierId !== null && lot.supplierId !== purchase.supplierId)) return 'OTHER_PROVENANCE';
  if (lot.unitCost !== null) return 'OTHER_COST';
  return 'TAKE';
}

// Origin codes of the chips (B1 = China).
async function chinaChipCodes(tx: Tx): Promise<Set<string>> {
  const codes = await tx.epcOriginCode.findMany({ where: { origin: 'CHINA' }, select: { code: true } });
  return new Set(codes.map((c) => c.code));
}

// The bundles of a container: its references and colors, with a serialized
// chip of one of its fortnights, not kept by another (closed) packing list.
export async function containerCandidates(tx: Tx, purchase: ContainerPurchase): Promise<ContainerCandidate[]> {
  if (purchase.lines.length === 0) return [];
  const pairs = [...new Map(purchase.lines.map((l) => [`${l.referenceId}|${l.finishId}`, { referenceId: l.referenceId, finishId: l.finishId }])).values()];
  const bundles = await tx.bundle.findMany({
    where: {
      basket: false,
      OR: pairs,
      AND: [{ OR: [{ packingList: null }, { packingList: { packingListId: purchase.packingListId } }] }],
    },
    select: { id: true, epc: true, quantity: true, referenceId: true, finishId: true, lotId: true, lot: candidateLot },
    orderBy: { id: 'asc' },
  });
  const fortnights = new Set(purchase.containerFortnights);
  const china = await chinaChipCodes(tx);
  const result: ContainerCandidate[] = [];
  for (const bundle of bundles) {
    const fortnight = chipFortnight(bundle.epc);
    if (!fortnight || !fortnights.has(fortnight)) continue;
    const chinaChip = china.has(parseSerialEpc(bundle.epc)!.originCode);
    result.push({
      bundleId: bundle.id,
      epc: bundle.epc,
      quantity: bundle.quantity,
      referenceId: bundle.referenceId,
      finishId: bundle.finishId,
      fromLotId: bundle.lotId,
      status: statusOf(bundle.lot, purchase, chinaChip),
    });
  }
  return result;
}

interface ContainerLine {
  id: string;
  lineNo: number;
  referenceId: string;
  finishId: string;
  unitCostCop: Decimal | null;
}

// The lot of the container for one line, with its cost (created once).
async function containerLot(tx: Tx, purchase: Pick<ContainerPurchase, 'id' | 'supplierId' | 'packingListId'>, line: ContainerLine, userId: string, now: Date) {
  // A registration and the confirmation may create it at once: the second
  // one waits here and then finds it.
  const key = `container-lot:${purchase.packingListId}:${line.referenceId}:${line.finishId}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
  const existing = await tx.stockLot.findUnique({
    where: { packingListId_referenceId_finishId: { packingListId: purchase.packingListId, referenceId: line.referenceId, finishId: line.finishId } },
  });
  if (existing) return existing;
  return tx.stockLot.create({
    data: {
      code: await nextNumber(tx, 'stock_lot_code_seq', 'LOT'),
      kind: 'CONTAINER',
      referenceId: line.referenceId,
      finishId: line.finishId,
      origin: 'CHINA',
      supplierId: purchase.supplierId,
      packingListId: purchase.packingListId,
      purchaseLineId: line.id,
      unitCost: line.unitCostCop,
      costConfirmedAt: now,
      createdById: userId,
    },
  });
}

// Moves bundles to the container lot of their line, one audit record each.
export async function moveToContainer(
  tx: Tx,
  purchase: Pick<ContainerPurchase, 'id' | 'supplierId' | 'packingListId'>,
  line: ContainerLine,
  bundles: Pick<ContainerCandidate, 'bundleId' | 'fromLotId'>[],
  userId: string,
  action: 'CONTAINER_COST_ASSIGNED' | 'CONTAINER_COST_ON_REGISTRATION',
  now = new Date(),
) {
  if (bundles.length === 0) return null;
  const lot = await containerLot(tx, purchase, line, userId, now);
  await tx.bundle.updateMany({ where: { id: { in: bundles.map((b) => b.bundleId) } }, data: { lotId: lot.id } });
  await tx.auditEvent.createMany({
    data: bundles.map((b) => ({
      entity: 'Bundle',
      entityId: b.bundleId,
      action,
      userId,
      data: { fromLotId: b.fromLotId, toLotId: lot.id, purchaseId: purchase.id, lineNo: line.lineNo, unitCost: lot.unitCost?.toString() ?? null },
    })),
  });
  return lot;
}

// A bundle registered after its container purchase was confirmed: it joins
// the container lot when exactly one confirmed container purchase has its
// reference, color and chip fortnight. Several (or none): left as it is.
export async function assignContainerOnRegistration(tx: Tx, bundleId: string, userId: string) {
  const bundle = await tx.bundle.findUnique({
    where: { id: bundleId },
    select: { id: true, epc: true, referenceId: true, finishId: true, basket: true, lotId: true, lot: candidateLot, packingList: { select: { packingListId: true } } },
  });
  if (!bundle || bundle.basket) return null;
  const fortnight = chipFortnight(bundle.epc);
  if (!fortnight) return null;
  const lines = await tx.purchaseLine.findMany({
    where: {
      referenceId: bundle.referenceId,
      finishId: bundle.finishId,
      origin: 'CHINA',
      purchase: { status: 'CONFIRMED', packingListId: { not: null }, containerFortnights: { has: fortnight } },
    },
    select: { id: true, lineNo: true, referenceId: true, finishId: true, unitCostCop: true, purchase: { select: { id: true, supplierId: true, packingListId: true } } },
  });
  if (lines.length !== 1) return null;
  const [line] = lines;
  const purchase = { id: line.purchase.id, supplierId: line.purchase.supplierId, packingListId: line.purchase.packingListId! };
  if (bundle.packingList && bundle.packingList.packingListId !== purchase.packingListId) return null;
  const china = await chinaChipCodes(tx);
  if (statusOf(bundle.lot, purchase, china.has(parseSerialEpc(bundle.epc)!.originCode)) !== 'TAKE') return null;
  return moveToContainer(tx, purchase, line, [{ bundleId: bundle.id, fromLotId: bundle.lotId }], userId, 'CONTAINER_COST_ON_REGISTRATION');
}

// Sale price of a container line: created from its public price; enabled
// only when it is the most expensive one (the price never goes down).
export async function createContainerSalePrice(
  tx: Tx,
  line: { id: string; lineNo: number; referenceId: string; finishId: string; unitCostCop: Decimal | null; publicPrice: Decimal | null },
  userId: string,
  now = new Date(),
  // Accessories without chip (docs/bitacora.md#accesorios-sin-chip) use the same rule
  // with the origin of their supplier.
  options: { origin?: MaterialOrigin; source?: string } = {},
) {
  if (!line.publicPrice || !line.unitCostCop) return null;
  // Drafts saved before the price was checked: a clear answer instead of a
  // numeric overflow (500). Nothing of the confirmation is kept.
  const problem = priceProblem(line.publicPrice, line.unitCostCop);
  if (problem) throw new BadRequestException(`Renglón ${line.lineNo}: ${problem}`);
  const origin = options.origin ?? 'CHINA';
  const unitPrice = priceWithoutTax(line.publicPrice);
  // Same lock as SalePricesService: one enabled price per material.
  const key = `sale-price:${line.referenceId}:${line.finishId}:${origin}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
  const enabled = await tx.salePrice.findFirst({
    where: { referenceId: line.referenceId, finishId: line.finishId, origin, enabled: true },
    select: { id: true, unitPrice: true },
  });
  const enable = enablesNewPrice(unitPrice, enabled?.unitPrice ?? null);
  if (enable && enabled) {
    await tx.salePrice.update({ where: { id: enabled.id }, data: { enabled: false, disabledAt: now } });
  }
  const created = await tx.salePrice.create({
    data: {
      purchaseLineId: line.id,
      referenceId: line.referenceId,
      finishId: line.finishId,
      origin,
      unitCost: line.unitCostCop,
      markupPercent: markupOf(unitPrice, line.unitCostCop),
      unitPrice,
      enabled: enable,
      enabledAt: enable ? now : null,
      createdById: userId,
    },
    select: { id: true },
  });
  await tx.auditEvent.create({
    data: {
      entity: 'SalePrice',
      entityId: created.id,
      action: enable ? 'CREATED_ENABLED' : 'CREATED',
      userId,
      data: {
        source: options.source ?? 'CONTAINER_PURCHASE',
        purchaseLineId: line.id,
        publicPrice: line.publicPrice.toFixed(0),
        unitPrice: unitPrice.toFixed(2),
        unitCost: line.unitCostCop.toString(),
        // Kept enabled because it is more expensive.
        keptEnabled: enable ? null : (enabled?.id ?? null),
        replaced: enable ? (enabled?.id ?? null) : null,
      },
    },
  });
  return { id: created.id, enabled: enable, unitPrice, keptPrice: enable ? null : (enabled?.unitPrice ?? null) };
}
