import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { audit, isUniqueViolation, setLockTimeout, type Tx } from '../../shared/db.js';
import { dec } from '../../shared/money.js';
import type { SafeUser } from '../auth/auth.types.js';
import { ACCESSORY_CATALOG_ONLY } from '../catalog/catalog-kind.js';
import {
  containerCandidates,
  createContainerSalePrice,
  fortnightLabel,
  moveToContainer,
  priceProblem,
  priceWithoutTax,
  type ContainerCandidate,
} from './container-purchase.js';
import { assignChiplessCost, chiplessLotsFor } from './chipless-pricing.js';
import { computePurchase } from './costing.js';
import type { LinkLotsDto, PurchaseLineDto, PurchaseQueryDto, SavePurchaseDto } from './dto/supply.dto.js';
import { purchaseRows } from './purchase-rows.js';

const purchaseInclude = {
  supplier: { select: { id: true, code: true, name: true } },
  lines: {
    orderBy: { lineNo: 'asc' },
    include: {
      reference: { select: { id: true, code: true, description: true } },
      finish: { select: { id: true, code: true, description: true } },
      lots: { select: { id: true, code: true, unitCost: true, _count: { select: { bundles: true } } } },
      salePrices: { select: { id: true, unitPrice: true, enabled: true }, orderBy: { createdAt: 'asc' } },
    },
  },
  packingList: { select: { id: true, name: true, arrivalYear: true, arrivalMonth: true, arrivalHalf: true, closedAt: true } },
  charges: { orderBy: { createdAt: 'asc' } },
  createdBy: { select: { id: true, name: true } },
  confirmedBy: { select: { id: true, name: true } },
} satisfies Prisma.PurchaseInclude;

// Purchase documents and acquisition cost (ADMIN only). Separate from sales
// quotes; connected to lots, whose cost they confirm, and to the sale prices
// built on each line. A confirmed document is frozen: later corrections are
// new documents or audited lot links.
//
// Lines are saved with the current rule (taxOnNet), in the order of the
// invoice: gross value WITHOUT purchase VAT, percentage discount, VAT on the
// discounted base, profiles → cost per profile (VAT included). China profile
// lines (container) are saved with the VAT-included rule (grossIncludesTax):
// value with VAT, no discount, cost = value ÷ profiles. Lines recorded
// with earlier rules (grossIncludesTax, or the first itemised definition)
// keep their stored amounts.
//
// A container purchase (packingListId, docs/bitacora.md#compra-de-contenedor) costs the
// bundles of its packing list instead of chosen lots, and creates its sale
// prices when confirmed.
@Injectable()
export class PurchasesService {
  constructor(private readonly prisma: PrismaService) {}

  // Filters combine freely (AND); with none, the latest documents.
  async list(query: PurchaseQueryDto) {
    const day = (value: string, field: string) => {
      const date = new Date(`${value}T00:00:00.000Z`);
      if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw new BadRequestException(`${field}: la fecha no existe`);
      return date;
    };
    const from = query.dateFrom ? day(query.dateFrom, 'Desde') : undefined;
    const to = query.dateTo ? day(query.dateTo, 'Hasta') : undefined;
    if (from && to && from > to) throw new BadRequestException('La fecha «desde» es posterior a la fecha «hasta»');
    const lineFilter: Prisma.PurchaseLineWhereInput = {
      ...(query.referenceId ? { referenceId: query.referenceId } : {}),
      ...(query.familyId ? { reference: { familyId: query.familyId } } : {}),
    };
    return this.prisma.purchase.findMany({
      where: {
        ...(query.supplierId ? { supplierId: query.supplierId } : {}),
        ...(from || to ? { documentDate: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {}),
        ...(Object.keys(lineFilter).length > 0 ? { lines: { some: lineFilter } } : {}),
      },
      include: { supplier: { select: { id: true, code: true, name: true } }, _count: { select: { lines: true } } },
      orderBy: [{ documentDate: 'desc' }, { createdAt: 'desc' }],
      take: 200,
    });
  }

  async get(id: string) {
    const purchase = await this.prisma.purchase.findUnique({ where: { id }, include: purchaseInclude });
    if (!purchase) throw new NotFoundException('La compra no existe');
    return { ...purchase, issues: this.issuesOf(purchase), container: await this.containerSummary(purchase), chipless: await this.chiplessSummary(purchase) };
  }

  // Container purchase (docs/bitacora.md#compra-de-contenedor): for each line, its
  // bundles already in the container lot, the ones confirming would move and
  // the ones left out; and the enabled sale price today.
  private async containerSummary(purchase: Prisma.PurchaseGetPayload<{ include: typeof purchaseInclude }>) {
    if (!purchase.packingListId) return null;
    const candidates = await containerCandidates(this.prisma, {
      id: purchase.id,
      supplierId: purchase.supplierId,
      packingListId: purchase.packingListId,
      containerFortnights: purchase.containerFortnights,
      lines: purchase.lines,
    });
    const enabled = await this.prisma.salePrice.findMany({
      where: { enabled: true, origin: 'CHINA', OR: purchase.lines.map((l) => ({ referenceId: l.referenceId, finishId: l.finishId })) },
      select: { referenceId: true, finishId: true, unitPrice: true, purchaseLineId: true },
    });
    const tally = (list: ContainerCandidate[]) => ({ bundles: list.length, profiles: list.reduce((sum, c) => sum + c.quantity, 0) });
    return {
      fortnights: purchase.containerFortnights.map((code) => ({ code, label: fortnightLabel(code) })),
      lines: purchase.lines.map((line) => {
        const own = candidates.filter((c) => c.referenceId === line.referenceId && c.finishId === line.finishId);
        const price = enabled.find((p) => p.referenceId === line.referenceId && p.finishId === line.finishId) ?? null;
        return {
          lineId: line.id,
          inContainer: tally(own.filter((c) => c.status === 'IN_CONTAINER')),
          toTake: tally(own.filter((c) => c.status === 'TAKE')),
          otherCost: tally(own.filter((c) => c.status === 'OTHER_COST')),
          otherProvenance: tally(own.filter((c) => c.status === 'OTHER_PROVENANCE')),
          enabledPrice: price ? { unitPrice: price.unitPrice, fromThisLine: price.purchaseLineId === line.id } : null,
        };
      }),
    };
  }

  // Prices of the stock without chip (docs/bitacora.md#inventario-sin-chip): per line,
  // the lots without chip that already have its cost, the ones confirming
  // would cost and the ones left out; and the enabled sale price today.
  private async chiplessSummary(purchase: Prisma.PurchaseGetPayload<{ include: typeof purchaseInclude }>) {
    if (!purchase.chiplessPricing) return null;
    const enabled = await this.prisma.salePrice.findMany({
      where: { enabled: true, origin: 'CHINA', OR: purchase.lines.map((l) => ({ referenceId: l.referenceId, finishId: l.finishId })) },
      select: { referenceId: true, finishId: true, unitPrice: true, purchaseLineId: true },
    });
    const lines = [];
    for (const line of purchase.lines) {
      const { summary } = await chiplessLotsFor(this.prisma, purchase.supplierId, line);
      const price = enabled.find((p) => p.referenceId === line.referenceId && p.finishId === line.finishId) ?? null;
      lines.push({ lineId: line.id, ...summary, enabledPrice: price ? { unitPrice: price.unitPrice, fromThisLine: price.purchaseLineId === line.id } : null });
    }
    return { fortnights: [] as { code: string; label: string }[], lines };
  }

  // A container purchase: its packing list, chip fortnights and public
  // prices; every line Chinese, priced above its cost and a material once.
  // The prices of the stock without chip follow the same rules without a
  // packing list.
  private async containerData(tx: Tx, id: string | null, dto: SavePurchaseDto, rows: { unitCostCop: Prisma.Decimal | null }[]) {
    const fortnights = dto.containerFortnights ?? [];
    if (dto.chiplessPricing) {
      if (dto.packingListId || fortnights.length > 0) throw new BadRequestException('Los precios del inventario sin chip no llevan packing list ni quincenas');
      this.checkPricedLines(dto, rows, 'el inventario sin chip');
      return { packingListId: null, containerFortnights: [] as string[], chiplessPricing: true };
    }
    if (!dto.packingListId) {
      if (fortnights.length > 0) throw new BadRequestException('Las quincenas de los chips solo aplican a una compra de contenedor');
      const priced = dto.lines.findIndex((line: PurchaseLineDto) => line.publicPrice !== undefined);
      if (priced >= 0) throw new BadRequestException(`Renglón ${priced + 1}: el precio público solo aplica a una compra de contenedor`);
      return { packingListId: null, containerFortnights: [] as string[], chiplessPricing: false };
    }
    const list = await tx.packingList.findUnique({ where: { id: dto.packingListId }, select: { id: true, name: true, purchase: { select: { id: true } } } });
    if (!list) throw new NotFoundException('El packing list no existe');
    if (list.purchase && list.purchase.id !== id) throw new ConflictException(`El packing list «${list.name}» ya tiene su compra de contenedor`);
    if (fortnights.length === 0) throw new BadRequestException('Elige las quincenas de los chips del contenedor');
    this.checkPricedLines(dto, rows, 'una compra de contenedor');
    return { packingListId: list.id, containerFortnights: [...fortnights].sort(), chiplessPricing: false };
  }

  // Lines with a public price: China, no lots chosen by hand, one line per
  // material and a price above its cost.
  private checkPricedLines(dto: SavePurchaseDto, rows: { unitCostCop: Prisma.Decimal | null }[], what: string) {
    const seen = new Map<string, number>();
    dto.lines.forEach((line: PurchaseLineDto, index: number) => {
      const n = index + 1;
      if (line.origin !== 'CHINA') throw new BadRequestException(`Renglón ${n}: ${what} es de origen China`);
      if (!line.publicPrice) throw new BadRequestException(`Renglón ${n}: falta el precio público con IVA`);
      if (line.lotIds?.length) {
        throw new BadRequestException(
          dto.chiplessPricing
            ? `Renglón ${n}: los lotes sin chip se asignan solos al confirmar, no eligiéndolos`
            : `Renglón ${n}: en una compra de contenedor los paquetes se asignan por el packing list, no eligiendo lotes`,
        );
      }
      const key = `${line.referenceId}|${line.finishId}`;
      const first = seen.get(key);
      if (first !== undefined) throw new BadRequestException(`Renglón ${n}: repite la referencia y el color del renglón ${first}; van en un solo renglón`);
      seen.set(key, n);
      const cost = rows[index].unitCostCop;
      const price = priceWithoutTax(dec(line.publicPrice));
      if (cost && !price.greaterThan(cost)) {
        throw new BadRequestException(`Renglón ${n}: el precio público sin IVA (${price.toFixed(2)}) no supera el costo por perfil (${cost.toFixed(2)})`);
      }
      const problem = cost ? priceProblem(dec(line.publicPrice), cost) : null;
      if (problem) throw new BadRequestException(`Renglón ${n}: ${problem}`);
    });
  }

  create(dto: SavePurchaseDto, user: SafeUser) {
    return this.save(null, dto, user);
  }

  update(id: string, dto: SavePurchaseDto, user: SafeUser) {
    return this.save(id, dto, user);
  }

  // Replaces the whole draft (lines, charges, lot links) and recomputes it.
  private async save(id: string | null, dto: SavePurchaseDto, user: SafeUser) {
    try {
      const saved = await this.prisma.$transaction(async (tx) => {
        await setLockTimeout(tx);
        const supplier = await tx.supplier.findUnique({ where: { id: dto.supplierId } });
        if (!supplier) throw new NotFoundException('El proveedor no existe');
        if (id) {
          const rows = await tx.$queryRaw<{ status: string }[]>`SELECT status FROM "purchases" WHERE id = ${id} FOR UPDATE`;
          if (rows.length === 0) throw new NotFoundException('La compra no existe');
          if (rows[0].status !== 'DRAFT') throw new ConflictException('La compra está confirmada y no se puede modificar');
        }
        const accessories = await tx.reference.findMany({
          where: { id: { in: dto.lines.map((line) => line.referenceId) }, family: { kind: 'ACCESSORY' } },
          select: { id: true },
        });
        const accessoryLine = dto.lines.findIndex((line) => accessories.some((reference) => reference.id === line.referenceId));
        if (accessoryLine >= 0) throw new BadRequestException(`Renglón ${accessoryLine + 1}: la referencia ${ACCESSORY_CATALOG_ONLY}`);
        for (const line of dto.lines) {
          if (!supplier.origins.includes(line.origin)) {
            throw new BadRequestException(`El proveedor ${supplier.name} no está habilitado para material de origen ${line.origin === 'CHINA' ? 'China' : 'Nacional'}`);
          }
        }
        const { totals, rows } = purchaseRows(dto.lines, 'perfil');
        const header = {
          supplierId: dto.supplierId,
          documentNumber: dto.documentNumber,
          documentDate: new Date(`${dto.documentDate}T00:00:00.000Z`),
          notes: dto.notes || null,
          ...totals,
          ...(await this.containerData(tx, id, dto, rows)),
        };
        let purchaseId = id;
        if (purchaseId) {
          await tx.stockLot.updateMany({ where: { purchaseLine: { purchaseId } }, data: { purchaseLineId: null } });
          await tx.purchaseLine.deleteMany({ where: { purchaseId } });
          await tx.purchaseCharge.deleteMany({ where: { purchaseId } });
          await tx.purchase.update({ where: { id: purchaseId }, data: header });
        } else {
          purchaseId = (await tx.purchase.create({ data: { ...header, createdById: user.id }, select: { id: true } })).id;
        }
        for (const [index, line] of dto.lines.entries()) {
          const created = await tx.purchaseLine.create({ data: { purchaseId, ...rows[index] } });
          if (line.lotIds?.length) await this.linkLots(tx, created.id, line.lotIds, dto.supplierId);
        }
        return purchaseId;
      });
      return this.get(saved);
    } catch (error) {
      if (isUniqueViolation(error)) {
        const target = JSON.stringify((error as { meta?: unknown }).meta ?? '');
        if (target.includes('packingListId')) throw new ConflictException('Ese packing list ya tiene su compra de contenedor');
        throw new ConflictException('Ya existe una compra de ese proveedor con ese número de documento');
      }
      throw error;
    }
  }

  // A lot can document its cost with one purchase line only: same material,
  // origin and supplier; never a lot whose cost was confirmed elsewhere.
  private async linkLots(tx: Tx, lineId: string, lotIds: string[], supplierId: string) {
    const line = await tx.purchaseLine.findUniqueOrThrow({ where: { id: lineId } });
    const lots = await tx.stockLot.findMany({ where: { id: { in: lotIds } } });
    if (lots.length !== lotIds.length) throw new NotFoundException('Algún lote no existe');
    for (const lot of lots) {
      if (lot.referenceId !== line.referenceId || lot.finishId !== line.finishId || lot.origin !== line.origin) {
        throw new BadRequestException(`El lote ${lot.code} no es del material y origen del renglón ${line.lineNo}`);
      }
      // A basket lot only states its origin: its costs are in each purchase entry.
      if (lot.kind === 'ACCESSORY_BASKET') throw new BadRequestException(`El lote ${lot.code} es de una canasta de accesorios y no lleva costo`);
      if (lot.supplierId && lot.supplierId !== supplierId) {
        throw new BadRequestException(`El lote ${lot.code} es de otro proveedor`);
      }
      if (lot.unitCost !== null || (lot.purchaseLineId && lot.purchaseLineId !== line.id)) {
        throw new ConflictException(`El lote ${lot.code} ya tiene su costo documentado por otra compra`);
      }
    }
    await tx.stockLot.updateMany({ where: { id: { in: lotIds } }, data: { purchaseLineId: line.id } });
  }

  private issuesOf(purchase: Prisma.PurchaseGetPayload<{ include: typeof purchaseInclude }>): string[] {
    if (purchase.status !== 'DRAFT') return [];
    if (purchase.lines.every((line) => line.taxOnNet || line.grossIncludesTax)) {
      const issues = purchase.lines.length === 0 ? ['La compra no tiene renglones'] : [];
      for (const line of purchase.lines) {
        if (!line.unitCostCop) issues.push(`Renglón ${line.lineNo}: el costo resultante es cero`);
      }
      return issues;
    }
    // Draft recorded with the earlier definition: its own checks.
    return computePurchase({
      currency: purchase.currency,
      exchangeRate: purchase.exchangeRate,
      globalDiscountType: purchase.globalDiscountType,
      globalDiscountValue: purchase.globalDiscountValue,
      charges: purchase.charges.map((charge) => charge.amount),
      lines: purchase.lines.map((line) => ({
        lineNo: line.lineNo,
        quantity: line.quantity,
        profilesPerUnit: line.profilesPerUnit,
        unitPrice: line.unitPrice,
        lineDiscountType: line.lineDiscountType,
        lineDiscountValue: line.lineDiscountValue,
        taxRatePercent: line.taxRatePercent,
        taxRecoverable: line.taxRecoverable,
      })),
    }).issues.concat(
      purchase.currency !== 'COP' && (!purchase.exchangeRateDate || !purchase.exchangeRateSource)
        ? ['Moneda extranjera: indica la fecha y la fuente de la tasa aplicada']
        : [],
    );
  }

  // Freezes the document and confirms the cost of its linked lots.
  async confirm(id: string, user: SafeUser) {
    await this.prisma.$transaction(async (tx) => {
      await setLockTimeout(tx);
      const rows = await tx.$queryRaw<{ status: string }[]>`SELECT status FROM "purchases" WHERE id = ${id} FOR UPDATE`;
      if (rows.length === 0) throw new NotFoundException('La compra no existe');
      if (rows[0].status !== 'DRAFT') throw new ConflictException('La compra ya estaba confirmada');
      const purchase = await tx.purchase.findUniqueOrThrow({ where: { id }, include: purchaseInclude });
      const issues = this.issuesOf(purchase);
      if (issues.length > 0) {
        throw new BadRequestException({ statusCode: 400, message: 'La compra tiene datos pendientes y no se confirmó', issues });
      }
      const now = new Date();
      await tx.purchase.update({ where: { id }, data: { status: 'CONFIRMED', confirmedById: user.id, confirmedAt: now } });
      if (purchase.packingListId) {
        // Container: its bundles go to the container lots with their cost, and
        // its sale prices are created (the most expensive stays enabled).
        const container = { id: purchase.id, supplierId: purchase.supplierId, packingListId: purchase.packingListId };
        const candidates = await containerCandidates(tx, { ...container, containerFortnights: purchase.containerFortnights, lines: purchase.lines });
        for (const line of purchase.lines) {
          const take = candidates.filter((c) => c.status === 'TAKE' && c.referenceId === line.referenceId && c.finishId === line.finishId);
          await moveToContainer(tx, container, line, take, user.id, 'CONTAINER_COST_ASSIGNED', now);
          await createContainerSalePrice(tx, line, user.id, now);
        }
      }
      if (purchase.chiplessPricing) {
        // Prices of the stock without chip: the sale price (most expensive
        // stays enabled) and the cost of the China lots without chip.
        for (const line of purchase.lines) {
          await createContainerSalePrice(tx, line, user.id, now);
          const { take } = await chiplessLotsFor(tx, purchase.supplierId, line);
          await assignChiplessCost(tx, take, { ...line, purchaseId: purchase.id }, user.id, 'CHIPLESS_PRICING', now);
        }
      }
      for (const line of purchase.lines) {
        for (const lot of line.lots) {
          await tx.stockLot.update({ where: { id: lot.id }, data: { unitCost: line.unitCostCop, costConfirmedAt: now } });
          await audit(tx, {
            entity: 'StockLot',
            entityId: lot.id,
            action: 'COST_CONFIRMED',
            userId: user.id,
            data: { purchaseId: id, lineNo: line.lineNo, unitCostCop: line.unitCostCop?.toString() ?? null },
          });
        }
      }
    });
    return this.get(id);
  }

  // Links lots to a line of a CONFIRMED purchase (e.g. bundles received after
  // the invoice). Audited; never overwrites a cost already confirmed.
  async linkAfterConfirmation(id: string, dto: LinkLotsDto, user: SafeUser) {
    await this.prisma.$transaction(async (tx) => {
      await setLockTimeout(tx);
      const purchase = await tx.purchase.findUnique({ where: { id } });
      if (!purchase) throw new NotFoundException('La compra no existe');
      if (purchase.status !== 'CONFIRMED') throw new BadRequestException('Para un borrador, asocia los lotes al guardar la compra');
      const line = await tx.purchaseLine.findFirst({ where: { id: dto.lineId, purchaseId: id } });
      if (!line) throw new NotFoundException('El renglón no pertenece a esta compra');
      await tx.$queryRaw`SELECT id FROM "stock_lots" WHERE id = ANY(${[...dto.lotIds].sort()}::text[]) ORDER BY id FOR UPDATE`;
      await this.linkLots(tx, line.id, dto.lotIds, purchase.supplierId);
      const now = new Date();
      await tx.stockLot.updateMany({ where: { id: { in: dto.lotIds } }, data: { unitCost: line.unitCostCop, costConfirmedAt: now } });
      for (const lotId of dto.lotIds) {
        await audit(tx, {
          entity: 'StockLot',
          entityId: lotId,
          action: 'COST_LINKED_AFTER_CONFIRMATION',
          userId: user.id,
          reason: dto.reason,
          data: { purchaseId: id, lineNo: line.lineNo, unitCostCop: line.unitCostCop?.toString() ?? null },
        });
      }
    });
    return this.get(id);
  }
}
