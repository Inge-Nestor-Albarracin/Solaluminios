import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma, QuoteLine, QuoteStatus, SaleType } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { audit, nextNumber, type Tx } from '../../shared/db.js';
import { Decimal, ZERO, dec } from '../../shared/money.js';
import type { SafeUser } from '../auth/auth.types.js';
import { hideProvenance } from '../auth/provenance.js';
import { hasCostAccess } from '../auth/cost-access.js';
import { DEFAULT_PAGE_SIZE } from '../inventory/dto/inventory-query.dto.js';
import { ACCESSORY_COLOR_ONLY, accessoryReferenceIds, isAccessory, withFamilyKind } from '../catalog/catalog-kind.js';
import type { ListQueryDto, QuoteLineDto, SaveQuoteDto } from './dto/sales.dto.js';
import {
  GLOBAL_DISCOUNT_MIN,
  MIN_PIECE_LENGTH_M,
  NO_SERVICES,
  PROFILE_LENGTH_M,
  MAX_QUOTE_AMOUNT,
  SALE_TYPE_NAME,
  SALE_VAT_PERCENT,
  SELLER_GLOBAL_DISCOUNT_LIMIT,
  SELLER_LINE_DISCOUNT_LIMIT,
  documentTotals,
  lineAmounts,
  withGlobalDiscount,
  type LineAmounts,
} from './pricing.js';
import {
  LineDiscountPool,
  globalApprovalCovers,
  globalNeedsApproval,
  lineNeedsApproval,
  sellerGlobalLimit,
  type GlobalApproval,
  type LineDiscountApproval,
} from './discount-authorization.js';
import { originLabel } from './origin-label.js';
import { PricesService } from './prices.service.js';
import { closeRequest } from './quote-request-close.js';
import {
  forViewer,
  authorSelect,
  bothDiscounts,
  manualKey,
  manualSignature,
  type ManualPriceDetails,
  describeManual,
  describeDiscount,
  globalBase,
  percentText,
  moneyText,
} from './sales-shared.js';

const SUPPLIER_NAME = new Set(['supplier', 'supplierName']);

// A manual price must be explained (who, why, supplier, expected margin…).
const PRICE_REASON_MIN = 10;

// Length of each piece of a line (docs/bitacora.md#venta-por-medida): absent or 6 =
// whole profiles (null). Shorter pieces: profiles only, of a reference sold
// by metres, at least 3 m in Detal and 1 m in Ventanería, to the centimetre.
// Retal sells pieces only: the length is required and below 6 m.
function pieceLength(
  value: string | undefined,
  context: { lineNo: number; accessory: boolean; reference: { code: string; soldByLength: boolean }; saleType: SaleType },
): Decimal | null {
  const prefix = `Renglón ${context.lineNo}`;
  if (context.saleType === 'OFFCUT' && (value == null || new Decimal(value).greaterThanOrEqualTo(PROFILE_LENGTH_M))) {
    throw new BadRequestException(`${prefix}: en Retal escribe la medida del pedazo, menos de 6 m`);
  }
  if (value == null) return null;
  const length = new Decimal(value);
  if (length.decimalPlaces() > 2) throw new BadRequestException(`${prefix}: escribe la medida en metros con máximo 2 decimales (centímetros), p. ej. 3,5`);
  if (length.greaterThan(PROFILE_LENGTH_M)) throw new BadRequestException(`${prefix}: la medida máxima es 6 m (un perfil completo)`);
  if (length.equals(PROFILE_LENGTH_M)) return null;
  if (context.accessory) throw new BadRequestException(`${prefix}: los accesorios se venden por unidades, sin medida`);
  if (!context.reference.soldByLength) {
    throw new BadRequestException(`${prefix}: la referencia ${context.reference.code} se vende solo en perfiles completos de 6 m`);
  }
  const minimum = MIN_PIECE_LENGTH_M[context.saleType];
  if (length.lessThan(minimum)) {
    throw new BadRequestException(`${prefix}: en ${SALE_TYPE_NAME[context.saleType]} la medida mínima es ${minimum.toString()} m`);
  }
  if (!length.greaterThan(0)) throw new BadRequestException(`${prefix}: la medida debe ser mayor que cero`);
  return length;
}

// Kind of sale and services of a quote being saved. «Detal» never carries
// labour: amounts sent with it are refused, not silently dropped, so nothing
// is charged that the screen does not show.
function saleOf(dto: SaveQuoteDto) {
  const saleType = dto.saleType ?? 'RETAIL';
  const assemblyAmount = new Decimal(dto.assemblyAmount ?? '0');
  const installationAmount = new Decimal(dto.installationAmount ?? '0');
  if (saleType !== 'WINDOWS' && (assemblyAmount.greaterThan(0) || installationAmount.greaterThan(0))) {
    throw new BadRequestException(`En ${SALE_TYPE_NAME[saleType]} no se cobran ensamble ni instalación: cambia la modalidad a Ventanería o deja esos valores en 0`);
  }
  return { saleType, assemblyAmount, installationAmount };
}

// Quotes: amounts, discounts and manual prices of their lines. They never
// reserve stock.
@Injectable()
export class QuotesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly prices: PricesService,
  ) {}

  private quoteScope(user: SafeUser): Prisma.QuoteWhereInput {
    return user.role === 'ADMIN' ? {} : { createdById: user.id };
  }

  async listQuotes(query: ListQueryDto, user: SafeUser) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? DEFAULT_PAGE_SIZE;
    const where: Prisma.QuoteWhereInput = {
      ...this.quoteScope(user),
      ...(query.status ? { status: query.status as Prisma.EnumQuoteStatusFilter['equals'] } : {}),
    };
    const [total, items] = await this.prisma.$transaction([
      this.prisma.quote.count({ where }),
      this.prisma.quote.findMany({
        where,
        include: { order: { select: { id: true, number: true } }, ...(user.role === 'ADMIN' ? { createdBy: authorSelect } : {}), _count: { select: { lines: true } } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    return { items, page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) };
  }

  async getQuote(id: string, user: SafeUser) {
    // The origin and supplier a line requires (older quotes) go back as they
    // came when the seller saves it: only the name is hidden.
    return hideProvenance(forViewer(await this.loadQuote(id, user), user), user, SUPPLIER_NAME);
  }

  // Full quote (with its author) for internal use, e.g. the printable copy.
  async loadQuote(id: string, user: SafeUser) {
    const quote = await this.prisma.quote.findFirst({
      where: { id, ...this.quoteScope(user) },
      include: {
        lines: { orderBy: { lineNo: 'asc' }, include: { manualApprovedBy: authorSelect, discountApprovedBy: authorSelect } },
        customer: true,
        order: { select: { id: true, number: true } },
        createdBy: { select: { id: true, name: true } },
        globalDiscountApprovedBy: authorSelect,
        discountRequests: {
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: 10,
          include: { requestedBy: authorSelect, approver: authorSelect },
        },
      },
    });
    // Same answer for "does not exist" and "not yours".
    if (!quote) throw new NotFoundException('La cotización no existe');
    const limit = user.role === 'ADMIN' ? new Decimal(100) : sellerGlobalLimit(quote, globalBase(quote));
    // The open request shows what the quote would become if approved.
    const discountRequests = quote.discountRequests.map((request) => ({
      ...request,
      projected:
        request.status === 'PENDING' && request.requestedPercent ? documentTotals(withGlobalDiscount(quote.lines, request.requestedPercent), quote) : null,
    }));
    // Manual lines (and whether their price is authorised) for every role.
    const accessories = await accessoryReferenceIds(this.prisma, quote.lines.map((line) => line.referenceId));
    const lines = quote.lines.map((line) => ({ ...line, manualPrice: line.pricingMethod === 'MANUAL', accessory: accessories.has(line.referenceId), supplierCode: accessories.get(line.referenceId) ?? null }));
    const withRequests = { ...quote, lines, discountRequests, globalDiscountLimit: limit.toString() };
    if (hasCostAccess(user)) return withRequests;
    // SALES and the limited administrator: no pricing rule nor cost (the
    // seller's manual reason and estimate stay).
    return {
      ...withRequests,
      lines: lines.map(({ pricingMethod: _method, pricingPercent: _percent, costBasis: _cost, costLotId: _lot, ...line }) => line),
    };
  }

  // Validates the global discount of a save: 0, or 0.1–100 %. Whether this
  // user may apply it is decided with the lines (it depends on their base).
  private globalDiscount(value: string | undefined) {
    const percent = dec(value ?? '0');
    if (percent.isZero()) return percent;
    if (percent.lessThan(GLOBAL_DISCOUNT_MIN) || percent.greaterThan(100)) {
      throw new BadRequestException('El descuento global va de 0,1 % a 100 % (0 = sin descuento global)');
    }
    return percent;
  }

  // A global discount above the seller's 3 % at this base. ADMIN authorises
  // it by saving it (returns the authorisation to record); SALES keeps one an
  // administrator authorised while neither the percentage nor the base grows.
  private async authoriseGlobal(tx: Tx, percent: Decimal, base: Decimal, approval: (GlobalApproval & { globalDiscountApprovedById: string | null }) | null, user: SafeUser) {
    if (!globalNeedsApproval(percent) || globalApprovalCovers(approval, percent, base)) return null;
    if (user.role === 'ADMIN') {
      return { globalDiscountApprovedPercent: percent, globalDiscountApprovedBase: base, globalDiscountApprovedById: user.id, globalDiscountApprovedAt: new Date() };
    }
    const approved = approval?.globalDiscountApprovedPercent;
    if (approved && approval.globalDiscountApprovedBase && approval.globalDiscountApprovedById && !percent.greaterThan(approved)) {
      const approver = await tx.user.findUnique({ where: { id: approval.globalDiscountApprovedById }, select: { name: true } });
      throw new ForbiddenException(
        `${approver?.name ?? 'Un administrador'} autorizó ${percentText(approved)} % de descuento global para un valor de materiales de hasta ${moneyText(approval.globalDiscountApprovedBase)} (sin IVA ni descuentos por renglón). Con estos cambios es ${moneyText(base)}: aplica hasta ${percentText(SELLER_GLOBAL_DISCOUNT_LIMIT)} % o envía una nueva solicitud de autorización a un administrador.`,
      );
    }
    const limit = sellerGlobalLimit(approval, base);
    throw new ForbiddenException(
      `Puedes aplicar hasta ${percentText(limit)} % de descuento global. Para ${percentText(percent)} % envía una solicitud de autorización a un administrador.`,
    );
  }

  // Locks the quote row; SALES only reaches its own quotes (404 otherwise).
  async lockQuote(tx: Tx, id: string, user: SafeUser) {
    const rows = await tx.$queryRaw<{ status: QuoteStatus; createdById: string }[]>`
      SELECT status, "createdById" FROM "quotes" WHERE id = ${id} FOR UPDATE`;
    if (rows.length === 0 || (user.role !== 'ADMIN' && rows[0].createdById !== user.id)) {
      throw new NotFoundException('La cotización no existe');
    }
    return rows[0];
  }

  async createQuote(dto: SaveQuoteDto, user: SafeUser) {
    const id = await this.prisma.$transaction(async (tx) => {
      const customer = await this.requireCustomer(tx, dto.customerId);
      const quote = await tx.quote.create({
        data: {
          number: await nextNumber(tx, 'quote_number_seq', 'COT'),
          customerId: customer.id,
          customerName: customer.name,
          validUntil: dto.validUntil ? new Date(`${dto.validUntil}T00:00:00.000Z`) : null,
          notes: dto.notes || null,
          paymentMethod: dto.paymentMethod ?? null,
          paymentTerms: dto.paymentTerms || null,
          ...saleOf(dto),
          createdById: user.id,
        },
      });
      await this.writeQuoteLines(tx, quote.id, dto.lines, this.globalDiscount(dto.globalDiscountPercent), user, [], null, saleOf(dto).saleType);
      return quote.id;
    });
    return this.getQuote(id, user);
  }

  // Replaces the lines of a DRAFT quote. Prices are recomputed now; saved
  // quotes are never recalculated silently afterwards.
  async updateQuote(id: string, dto: SaveQuoteDto, user: SafeUser) {
    await this.prisma.$transaction(async (tx) => {
      const locked = await this.lockQuote(tx, id, user);
      if (locked.status !== 'DRAFT') throw new ConflictException('Solo se puede modificar una cotización en borrador');
      const globalDiscount = this.globalDiscount(dto.globalDiscountPercent);
      const customer = await this.requireCustomer(tx, dto.customerId);
      // Authorised manual prices and discounts survive only on lines that did not change.
      const previous = await tx.quoteLine.findMany({ where: { quoteId: id }, orderBy: { lineNo: 'asc' } });
      const approval = await tx.quote.findUniqueOrThrow({
        where: { id },
        select: { globalDiscountApprovedPercent: true, globalDiscountApprovedBase: true, globalDiscountApprovedById: true },
      });
      await tx.quoteLine.deleteMany({ where: { quoteId: id } });
      await tx.quote.update({
        where: { id },
        data: {
          customerId: customer.id,
          customerName: customer.name,
          validUntil: dto.validUntil ? new Date(`${dto.validUntil}T00:00:00.000Z`) : null,
          notes: dto.notes || null,
          paymentMethod: dto.paymentMethod ?? null,
          paymentTerms: dto.paymentTerms || null,
          ...saleOf(dto),
        },
      });
      const lost = await this.writeQuoteLines(tx, id, dto.lines, globalDiscount, user, previous, approval, saleOf(dto).saleType);
      if (lost.length > 0) {
        await audit(tx, {
          entity: 'Quote',
          entityId: id,
          action: 'MANUAL_PRICE_APPROVAL_LOST',
          userId: user.id,
          reason: 'Se editaron renglones con precio manual autorizado',
          data: { before: lost.map(describeManual), after: (await this.unauthorisedManual(tx, id)).map(describeManual) },
        });
      }
      // An open manual-price request no longer describes what is waiting:
      // cancelled only with the user's explicit consent.
      const pending = await tx.quoteDiscountRequest.findFirst({ where: { quoteId: id, kind: 'MANUAL_PRICE', status: 'PENDING' } });
      if (pending && (pending.details as unknown as ManualPriceDetails).signature !== manualSignature(await this.unauthorisedManual(tx, id))) {
        if (!dto.replacePendingPriceRequest) {
          throw new ConflictException(
            'La cotización tiene una solicitud de precio manual en curso. Si guardas estos cambios, la solicitud se cancela y se pierde su avance; confirma para continuar.',
          );
        }
        await closeRequest(tx, pending, 'CANCELLED', null, user, 'Se editó la cotización y la solicitud quedó desactualizada');
      }
    });
    return this.getQuote(id, user);
  }

  // Also withdraws its open requests (and their administrators' tasks).
  async cancelQuote(id: string, user: SafeUser) {
    await this.prisma.$transaction(async (tx) => {
      const locked = await this.lockQuote(tx, id, user);
      if (locked.status !== 'DRAFT') throw new ConflictException('La cotización no existe o ya no está en borrador');
      await tx.quote.update({ where: { id }, data: { status: 'CANCELLED' } });
      for (const pending of await tx.quoteDiscountRequest.findMany({ where: { quoteId: id, status: 'PENDING' } })) {
        await closeRequest(tx, pending, 'CANCELLED', null, user, 'Se canceló la cotización');
      }
    });
    return this.getQuote(id, user);
  }

  private async requireCustomer(tx: Tx, id: string) {
    const customer = await tx.customer.findUnique({ where: { id } });
    if (!customer) throw new NotFoundException('El cliente no existe');
    if (!customer.active) throw new BadRequestException('El cliente está inactivo');
    return customer;
  }

  // Writes the lines with their amounts. A manual price is authorised when
  // ADMIN saves it, or when it is unchanged from an authorised line of
  // `previous`; returns the authorised manual lines that lost it. Discounts
  // above the seller's 3 % (per line on the enabled price, and global) are
  // authorised the same way, bound to what was authorised (`approval`: the
  // quote's global authorisation).
  private async writeQuoteLines(
    tx: Tx,
    quoteId: string,
    lines: QuoteLineDto[],
    globalDiscountPercent: Decimal,
    user: SafeUser,
    previous: QuoteLine[],
    approval: (GlobalApproval & { globalDiscountApprovedById: string | null }) | null,
    saleType: SaleType,
  ) {
    const rows: Omit<Prisma.QuoteLineUncheckedCreateInput, keyof LineAmounts>[] = [];
    const bases: (LineAmounts & { taxRatePercent: Decimal })[] = [];
    // Authorised manual lines that may be kept, by what was authorised.
    const authorised = new Map<string, QuoteLine[]>();
    for (const line of previous) {
      if (line.pricingMethod !== 'MANUAL' || !line.manualApprovedById) continue;
      const key = manualKey(line);
      authorised.set(key, [...(authorised.get(key) ?? []), line]);
    }
    const appliedByAdmin: number[] = [];
    // Discounts an administrator authorised on lines with the enabled price.
    const discountPool = new LineDiscountPool(previous);
    const discountsByAdmin: number[] = [];
    const now = new Date();
    for (const [index, line] of lines.entries()) {
      const reference = await tx.reference.findUnique({ where: { id: line.referenceId }, include: withFamilyKind });
      if (!reference?.active) throw new BadRequestException(`Renglón ${index + 1}: la referencia no existe o está inactiva`);
      // Accessories are sold from their baskets (always with inventory), which
      // have no supplier; Accesorios sells accessories only.
      const accessory = isAccessory(reference);
      if (accessory && line.supplierId) {
        throw new BadRequestException(`Renglón ${index + 1}: los accesorios se venden de sus canastas, sin elegir proveedor`);
      }
      if (!accessory && user.role === 'ACCESSORIES') throw new BadRequestException(`Renglón ${index + 1}: desde Accesorios solo se venden accesorios`);
      const finish = await tx.finish.findUnique({ where: { id: line.finishId } });
      if (!finish?.active) throw new BadRequestException(`Renglón ${index + 1}: el color no existe o está inactivo`);
      if (finish.accessoriesOnly && !accessory) throw new BadRequestException(`Renglón ${index + 1}: el color ${finish.code} ${ACCESSORY_COLOR_ONLY}`);
      const lengthMeters = pieceLength(line.lengthMeters, { lineNo: index + 1, accessory, reference, saleType });
      let supplierName: string | null = null;
      if (line.supplierId) {
        const supplier = await tx.supplier.findUnique({ where: { id: line.supplierId } });
        if (!supplier?.active || (line.origin && !supplier.origins.includes(line.origin))) {
          throw new BadRequestException(`Renglón ${index + 1}: el proveedor no está activo o no suministra ese origen`);
        }
        supplierName = supplier.name;
      }
      const discountPercent = dec(line.discountPercent);
      // Sales VAT is fixed at 19 %: never taken from the client.
      if (line.taxRatePercent !== undefined && !dec(line.taxRatePercent).equals(SALE_VAT_PERCENT)) {
        throw new BadRequestException(`Renglón ${index + 1}: el IVA de venta es fijo, 19 %`);
      }
      const taxRatePercent = SALE_VAT_PERCENT;
      if (discountPercent.greaterThan(100)) {
        throw new BadRequestException(`Renglón ${index + 1}: los porcentajes no pueden superar 100`);
      }
      // A seller gives up to 3 % per line. More only on a manual-price line
      // (the administrator authorises the price with its discount) or with a
      // discount an administrator authorised on the enabled price: saving it
      // as ADMIN authorises it, and a seller keeps it for the same material
      // and discount with no more profiles. A discount saved without that
      // authorisation (a manual price not authorised, a rejected request,
      // older data) never counts as authorised.
      let discountApproval: LineDiscountApproval | null = null;
      if (line.manualUnitPrice === undefined && lineNeedsApproval(discountPercent)) {
        const material = { referenceId: line.referenceId, finishId: line.finishId, origin: line.origin ?? null, supplierId: line.supplierId ?? null };
        discountApproval = discountPool.take({ ...material, quantity: line.quantity }, discountPercent);
        if (!discountApproval && user.role === 'ADMIN') {
          discountApproval = { discountApprovedById: user.id, discountApprovedAt: now };
          discountsByAdmin.push(index + 1);
        }
        if (!discountApproval) {
          const upTo = discountPool.largest(material, discountPercent);
          throw new BadRequestException(
            upTo === null
              ? `Renglón ${index + 1}: puedes dar hasta ${SELLER_LINE_DISCOUNT_LIMIT.toString()} % de descuento por renglón. Para más, usa precio manual (lo autoriza un administrador) o pide un descuento global.`
              : `Renglón ${index + 1}: un administrador autorizó ${percentText(discountPercent)} % de descuento para hasta ${upTo} perfiles de este material. Para ${line.quantity} perfiles deja máximo ${SELLER_LINE_DISCOUNT_LIMIT.toString()} %, usa precio manual (lo autoriza un administrador) o pide un descuento global.`,
          );
        }
      }
      const identity = {
        quoteId,
        lineNo: index + 1,
        referenceId: line.referenceId,
        finishId: line.finishId,
        origin: line.origin ?? null,
        supplierId: line.supplierId ?? null,
        quantity: line.quantity,
        lengthMeters,
      };
      let pricing: Pick<
        Prisma.QuoteLineUncheckedCreateInput,
        | 'pricingMethod'
        | 'pricingPercent'
        | 'costBasis'
        | 'salePriceId'
        | 'listPriceId'
        | 'unitPrice'
        | 'priceReason'
        | 'estimatedUnitCost'
        | 'manualApprovedById'
        | 'manualApprovedAt'
      >;
      let unitPrice: Decimal;
      if (line.manualUnitPrice !== undefined) {
        // Manual price: always possible, explained, and authorised by an
        // administrator with access to costs (a limited one asks, like SALES).
        unitPrice = dec(line.manualUnitPrice);
        if (!unitPrice.greaterThan(0) || unitPrice.decimalPlaces() > 2) {
          throw new BadRequestException(`Renglón ${index + 1}: el precio manual debe ser mayor que cero y tener máximo 2 decimales`);
        }
        const priceReason = line.priceReason ?? '';
        if (priceReason.length < PRICE_REASON_MIN) {
          throw new BadRequestException(
            `Renglón ${index + 1}: explica por qué el precio es manual (mínimo ${PRICE_REASON_MIN} caracteres), p. ej. proveedor, costo y ganancia esperada`,
          );
        }
        const estimatedUnitCost = line.estimatedUnitCost === undefined ? null : dec(line.estimatedUnitCost);
        if (estimatedUnitCost && !estimatedUnitCost.greaterThan(0)) {
          throw new BadRequestException(`Renglón ${index + 1}: el costo estimado debe ser mayor que cero`);
        }
        const key = manualKey({ ...identity, unitPrice, discountPercent, priceReason, estimatedUnitCost });
        const kept = authorised.get(key)?.shift();
        if (!kept && hasCostAccess(user)) appliedByAdmin.push(index + 1);
        pricing = {
          pricingMethod: 'MANUAL',
          pricingPercent: null,
          costBasis: null,
          salePriceId: null,
          listPriceId: null,
          unitPrice,
          priceReason,
          estimatedUnitCost,
          ...(kept
            ? { manualApprovedById: kept.manualApprovedById, manualApprovedAt: kept.manualApprovedAt }
            : hasCostAccess(user)
              ? { manualApprovedById: user.id, manualApprovedAt: new Date() }
              : { manualApprovedById: null, manualApprovedAt: null }),
        };
      } else {
        if (line.priceReason || line.estimatedUnitCost !== undefined) {
          throw new BadRequestException(`Renglón ${index + 1}: la justificación y el costo estimado solo aplican con precio manual`);
        }
        const material = `${reference.code} ${finish.code}${line.origin ? ` (${originLabel(line.origin)})` : ''}${supplierName ? ` de ${supplierName}` : ''}`;
        {
          // Values copied from the enabled price: later changes never touch it.
          const price = await this.prices.enabledPrice(tx, identity);
          if (!price) {
            throw new BadRequestException(
              `Renglón ${index + 1}: no hay precio de venta habilitado para ${material}. Usa precio manual o pide a administración que lo habilite.`,
            );
          }
          unitPrice = price.unitPrice;
          pricing = {
            pricingMethod: 'MARKUP_ON_COST',
            pricingPercent: price.markupPercent,
            costBasis: price.unitCost,
            salePriceId: price.id,
            listPriceId: null,
            unitPrice,
            priceReason: null,
            estimatedUnitCost: null,
            manualApprovedById: null,
            manualApprovedAt: null,
          };
        }
      }
      bases.push({ ...lineAmounts(line.quantity, unitPrice, discountPercent, taxRatePercent, lengthMeters), taxRatePercent });
      rows.push({
        ...identity,
        ...pricing,
        discountPercent,
        discountApprovedById: discountApproval?.discountApprovedById ?? null,
        discountApprovedAt: discountApproval?.discountApprovedAt ?? null,
        taxRatePercent,
        referenceCode: reference.code,
        referenceDescription: reference.description,
        finishCode: finish.code,
        finishDescription: finish.description,
        supplierName,
      });
    }
    // A quote takes discounts per line or one global, never both (user, 23/12/2026).
    const discounted = rows.findIndex((row) => dec(row.discountPercent as Decimal).greaterThan(0));
    if (discounted >= 0 && globalDiscountPercent.greaterThan(0)) throw new BadRequestException(bothDiscounts(discounted + 1));
    // The global discount needs every line: it is split over them by base.
    const base = bases.reduce((total, line) => total.plus(line.lineSubtotal).minus(line.discountAmount), ZERO);
    // Money columns are Decimal(18,2): an absurd amount is a typing mistake
    // and gets a clear 400 instead of a database overflow.
    const tooBig = bases.findIndex((line) => line.lineSubtotal.greaterThan(MAX_QUOTE_AMOUNT));
    if (tooBig >= 0) throw new BadRequestException(`Renglón ${tooBig + 1}: el valor es demasiado grande; revisa la cantidad y el precio`);
    if (base.greaterThan(MAX_QUOTE_AMOUNT)) throw new BadRequestException('El valor de la cotización es demasiado grande; revisa las cantidades y los precios');
    const globalApproval = await this.authoriseGlobal(tx, globalDiscountPercent, base, approval, user);
    const amounts = withGlobalDiscount(bases, globalDiscountPercent);
    for (const [index, row] of rows.entries()) await tx.quoteLine.create({ data: { ...row, ...amounts[index] } });
    await tx.quote.update({
      where: { id: quoteId },
      data: { ...documentTotals(amounts, await this.servicesOf(tx, quoteId)), globalDiscountPercent, ...globalApproval },
    });
    if (appliedByAdmin.length > 0) {
      const applied = await tx.quoteLine.findMany({ where: { quoteId, lineNo: { in: appliedByAdmin } }, orderBy: { lineNo: 'asc' } });
      await audit(tx, { entity: 'Quote', entityId: quoteId, action: 'MANUAL_PRICE_APPLIED', userId: user.id, data: { lines: applied.map(describeManual) } });
    }
    if (discountsByAdmin.length > 0) {
      const applied = await tx.quoteLine.findMany({ where: { quoteId, lineNo: { in: discountsByAdmin } }, orderBy: { lineNo: 'asc' } });
      await audit(tx, { entity: 'Quote', entityId: quoteId, action: 'LINE_DISCOUNT_AUTHORISED', userId: user.id, data: { lines: applied.map(describeDiscount) } });
    }
    if (globalApproval) {
      await audit(tx, {
        entity: 'Quote',
        entityId: quoteId,
        action: 'GLOBAL_DISCOUNT_AUTHORISED',
        userId: user.id,
        data: { percent: globalDiscountPercent.toString(), base: base.toFixed(2) },
      });
    }
    return [...authorised.values()].flat();
  }

  // Manual lines whose price is not authorised (what a request covers).
  unauthorisedManual(tx: Tx, quoteId: string) {
    return tx.quoteLine.findMany({ where: { quoteId, pricingMethod: 'MANUAL', manualApprovedById: null }, orderBy: { lineNo: 'asc' } });
  }

  // Recomputes every line and the totals from the stored prices (after an
  // administrator corrects manual prices).
  async recomputeQuote(tx: Tx, quoteId: string) {
    const quote = await tx.quote.findUniqueOrThrow({ where: { id: quoteId }, select: { globalDiscountPercent: true } });
    const lines = await tx.quoteLine.findMany({ where: { quoteId }, orderBy: { lineNo: 'asc' } });
    const amounts = withGlobalDiscount(
      lines.map((line) => ({ ...lineAmounts(line.quantity, line.unitPrice, line.discountPercent, line.taxRatePercent, line.lengthMeters), taxRatePercent: line.taxRatePercent })),
      quote.globalDiscountPercent,
    );
    for (const [index, line] of lines.entries()) await tx.quoteLine.update({ where: { id: line.id }, data: amounts[index] });
    await tx.quote.update({ where: { id: quoteId }, data: documentTotals(amounts, await this.servicesOf(tx, quoteId)) });
  }

  // Applies a global discount to the saved lines (prices and line discounts
  // stay as saved; only the global share, VAT and totals change).
  async reapplyGlobalDiscount(tx: Tx, quoteId: string, globalDiscountPercent: Decimal) {
    const lines = await tx.quoteLine.findMany({ where: { quoteId }, orderBy: { lineNo: 'asc' } });
    const amounts = withGlobalDiscount(lines, globalDiscountPercent);
    for (const [index, line] of lines.entries()) {
      const { globalDiscountAmount, taxAmount, lineTotal } = amounts[index];
      await tx.quoteLine.update({ where: { id: line.id }, data: { globalDiscountAmount, taxAmount, lineTotal } });
    }
    await tx.quote.update({ where: { id: quoteId }, data: { ...documentTotals(amounts, await this.servicesOf(tx, quoteId)), globalDiscountPercent } });
  }

  // After an administrator sets the final manual prices (the base may grow
  // with a corrected price), an authorised global discount still applied
  // follows the new base: that administrator authorises it, in the audit trail.
  // Percentage and base are one decision (QA SEC-02): the new base is
  // authorised only with the percentage applied, which the administrator saw;
  // a higher percentage approved before for a smaller base is not carried.
  async followGlobalApproval(tx: Tx, quoteId: string, user: SafeUser) {
    const quote = await tx.quote.findUniqueOrThrow({
      where: { id: quoteId },
      select: { subtotal: true, discountTotal: true, globalDiscountPercent: true, globalDiscountApprovedPercent: true, globalDiscountApprovedBase: true },
    });
    const base = globalBase(quote);
    const approved = quote.globalDiscountApprovedPercent;
    if (!globalNeedsApproval(quote.globalDiscountPercent) || !approved || !quote.globalDiscountApprovedBase) return;
    if (quote.globalDiscountPercent.greaterThan(approved) || !base.greaterThan(quote.globalDiscountApprovedBase)) return;
    await tx.quote.update({
      where: { id: quoteId },
      data: {
        globalDiscountApprovedPercent: quote.globalDiscountPercent,
        globalDiscountApprovedBase: base,
        globalDiscountApprovedById: user.id,
        globalDiscountApprovedAt: new Date(),
      },
    });
    await audit(tx, {
      entity: 'Quote',
      entityId: quoteId,
      action: 'GLOBAL_DISCOUNT_AUTHORISED',
      userId: user.id,
      reason: 'El administrador autorizó los precios manuales con este descuento global',
      data: {
        percent: quote.globalDiscountPercent.toString(),
        base: base.toFixed(2),
        previousPercent: approved.toString(),
        previousBase: quote.globalDiscountApprovedBase.toFixed(2),
      },
    });
  }

  // Assembly and installation saved in the quote (added to its total).
  private async servicesOf(tx: Tx, quoteId: string) {
    return (await tx.quote.findUnique({ where: { id: quoteId }, select: { assemblyAmount: true, installationAmount: true } })) ?? NO_SERVICES;
  }
}
