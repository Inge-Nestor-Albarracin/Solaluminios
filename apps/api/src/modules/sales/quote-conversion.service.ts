import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { Quote, QuoteLine } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { audit, businessToday, isUniqueViolation, nextNumber, type Tx } from '../../shared/db.js';
import { rememberOperation, requireSameOperation } from '../../shared/fingerprint.js';
import { ZERO } from '../../shared/money.js';
import type { SafeUser } from '../auth/auth.types.js';
import type { ConvertQuoteDto } from './dto/sales.dto.js';
import { SELLER_GLOBAL_DISCOUNT_LIMIT, SELLER_LINE_DISCOUNT_LIMIT } from './pricing.js';
import { globalApprovalCovers, globalNeedsApproval, lineNeedsApproval } from './discount-authorization.js';
import { COLLECTED_LATER, CONTADO, contadoSplit, customerCredit, lockCustomer, pesos, requireTransferEntity } from './order-payments.js';
import { OrdersService } from './orders.service.js';
import { requireBillingData, openBillingTask } from './order-billing.js';
import { describeManual, describeDiscount, globalBase, percentText, requireSeenQuote } from './sales-shared.js';

// A quote becomes a sales order (once).
@Injectable()
export class QuoteConversionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly orders: OrdersService,
  ) {}

  // Before issuing the order, the discounts above the seller's 3 % are
  // checked again against their authorisation (per line on the enabled
  // price, and global at the current base). SALES cannot convert without it;
  // an administrator converting authorises them (recorded and audited).
  // Returns the lines and the global authorisation the order copies.
  private async authorisedDiscounts(tx: Tx, quote: Quote & { lines: QuoteLine[] }, user: SafeUser) {
    const base = globalBase(quote);
    const missing = quote.lines.filter((line) => line.pricingMethod !== 'MANUAL' && lineNeedsApproval(line.discountPercent) && !line.discountApprovedById);
    const globalMissing = globalNeedsApproval(quote.globalDiscountPercent) && !globalApprovalCovers(quote, quote.globalDiscountPercent, base);
    if (user.role !== 'ADMIN') {
      if (missing.length > 0) {
        const which = missing.length === 1 ? `El renglón ${missing[0].lineNo} tiene` : `Los renglones ${missing.map((line) => line.lineNo).join(', ')} tienen`;
        throw new ConflictException(
          `${which} más de ${SELLER_LINE_DISCOUNT_LIMIT.toString()} % de descuento sin autorización de un administrador: déjalo en máximo ${SELLER_LINE_DISCOUNT_LIMIT.toString()} % o usa precio manual y pide la autorización antes de convertir`,
        );
      }
      if (globalMissing) {
        throw new ConflictException(
          `El descuento global de ${percentText(quote.globalDiscountPercent)} % no está autorizado para el valor actual de la cotización: déjalo en máximo ${percentText(SELLER_GLOBAL_DISCOUNT_LIMIT)} % o pide la autorización a un administrador antes de convertir`,
        );
      }
    }
    const now = new Date();
    let lines = quote.lines;
    if (missing.length > 0) {
      const ids = missing.map((line) => line.id);
      await tx.quoteLine.updateMany({ where: { id: { in: ids } }, data: { discountApprovedById: user.id, discountApprovedAt: now } });
      lines = lines.map((line) => (ids.includes(line.id) ? { ...line, discountApprovedById: user.id, discountApprovedAt: now } : line));
      await audit(tx, {
        entity: 'Quote',
        entityId: quote.id,
        action: 'LINE_DISCOUNT_AUTHORISED',
        userId: user.id,
        reason: 'Autorizado al convertir la cotización en orden',
        data: { lines: missing.map(describeDiscount) },
      });
    }
    let approval = { globalDiscountApprovedById: quote.globalDiscountApprovedById, globalDiscountApprovedAt: quote.globalDiscountApprovedAt };
    if (globalMissing) {
      approval = { globalDiscountApprovedById: user.id, globalDiscountApprovedAt: now };
      await tx.quote.update({
        where: { id: quote.id },
        data: { globalDiscountApprovedPercent: quote.globalDiscountPercent, globalDiscountApprovedBase: base, ...approval },
      });
      await audit(tx, {
        entity: 'Quote',
        entityId: quote.id,
        action: 'GLOBAL_DISCOUNT_AUTHORISED',
        userId: user.id,
        reason: 'Autorizado al convertir la cotización en orden',
        data: { percent: quote.globalDiscountPercent.toString(), base: base.toFixed(2) },
      });
    }
    // The order records the authorisation only of a discount that needs it.
    const globalApproval = globalNeedsApproval(quote.globalDiscountPercent) ? approval : { globalDiscountApprovedById: null, globalDiscountApprovedAt: null };
    return { lines, globalApproval };
  }

  // One quote → one order. Idempotent: the same operationKey (double click,
  // lost response) returns the same order; the quote's unique link refuses a
  // second order with another key.
  async convertQuote(id: string, dto: ConvertQuoteDto, user: SafeUser) {
    // Its version is not part of the data: a retry may carry a newer one.
    const { quoteUpdatedAt, ...sent } = dto;
    try {
      const orderId = await this.prisma.$transaction(async (tx) => {
        const rows = await tx.$queryRaw<{ status: string; createdById: string }[]>`
          SELECT status, "createdById" FROM "quotes" WHERE id = ${id} FOR UPDATE`;
        if (rows.length === 0 || (user.role !== 'ADMIN' && rows[0].createdById !== user.id)) {
          throw new NotFoundException('La cotización no existe');
        }
        // Checked after the lock: a simultaneous request with the same key
        // that committed meanwhile is returned, not reported as a conflict.
        const replay = await tx.salesOrder.findUnique({ where: { convertOperationKey: dto.operationKey } });
        if (replay) {
          if (replay.quoteId !== id) throw new ConflictException('La clave de operación ya se usó con otra cotización');
          await requireSameOperation(tx, 'convert', dto.operationKey, sent, `la orden ${replay.number}`);
          return replay.id;
        }
        const existing = await tx.salesOrder.findUnique({ where: { quoteId: id }, select: { number: true } });
        if (existing) throw new ConflictException(`La cotización ya se convirtió en la orden ${existing.number}`);
        if (rows[0].status !== 'DRAFT') throw new ConflictException('Solo se convierte una cotización vigente (borrador)');
        // The order must carry what the administrator decides on.
        const pending = await tx.quoteDiscountRequest.findFirst({ where: { quoteId: id, status: 'PENDING' }, select: { kind: true } });
        if (pending) {
          throw new ConflictException(
            pending.kind === 'GLOBAL_DISCOUNT'
              ? 'Hay una solicitud de descuento global pendiente: espera la respuesta del administrador o cancélala antes de convertir'
              : 'El precio manual está en solicitud: espera la autorización del administrador antes de convertir',
          );
        }
        const quote = await tx.quote.findUniqueOrThrow({ where: { id }, include: { lines: { orderBy: { lineNo: 'asc' } } } });
        requireSeenQuote(quote, quoteUpdatedAt);
        if (quote.lines.some((line) => line.pricingMethod === 'MANUAL' && !line.manualApprovedById)) {
          throw new ConflictException('La cotización tiene precios manuales sin autorizar: envía la solicitud a un administrador antes de convertir');
        }
        const { lines, globalApproval } = await this.authorisedDiscounts(tx, quote, user);
        // Every line is sold with inventory now: a quote saved with a list
        // price («venta sin inventario», retired) is saved again (purchase
        // price or manual) before it becomes an order.
        const stale = lines.filter((line) => line.pricingMethod === 'PRICE_LIST');
        if (stale.length > 0) {
          const which = stale.length === 1 ? `El renglón ${stale[0].lineNo} se cotizó` : `Los renglones ${stale.map((line) => line.lineNo).join(', ')} se cotizaron`;
          throw new ConflictException(
            `${which} con precio de lista de venta sin inventario, que ya no se usa. Vuelve a guardar la cotización para tomar el precio de venta y luego conviértela`,
          );
        }
        // The payment method is agreed when the customer buys: sent with the
        // conversion, or the one saved in the quote. It stays in the quote too.
        const paymentMethod = dto.paymentMethod ?? quote.paymentMethod;
        if (!paymentMethod) {
          throw new BadRequestException('Elige la forma de pago para convertir la cotización en orden de venta');
        }
        const paymentTerms = dto.paymentTerms !== undefined ? dto.paymentTerms || null : quote.paymentTerms;
        if (dto.requiresBilling) await requireBillingData(tx, quote.customerId);
        // Contado: the money received at the sale, in one or two media, adding
        // up exactly to the total (abono / cartera: recorded later, per abono).
        const contado = contadoSplit(paymentMethod, quote.total, dto);
        for (const part of contado) if (part.transferEntityId) await requireTransferEntity(tx, part.transferEntityId);
        // Saldo a favor (from the customer's returns): the customer must have it.
        const credit = contado.find((part) => part.medium === 'CREDIT_BALANCE');
        if (credit) {
          await lockCustomer(tx, quote.customerId);
          const available = await customerCredit(tx, quote.customerId);
          if (credit.amount.gt(available)) {
            throw new BadRequestException(
              available.gt(ZERO) ? `El cliente tiene ${pesos(available)} de saldo a favor: no alcanza para ${pesos(credit.amount)}` : 'El cliente no tiene saldo a favor',
            );
          }
        }
        const prepaid = contado.reduce((total, part) => total.plus(part.amount), ZERO);
        if (paymentMethod !== quote.paymentMethod || paymentTerms !== quote.paymentTerms) {
          await tx.quote.update({ where: { id }, data: { paymentMethod, paymentTerms } });
        }
        const order = await tx.salesOrder.create({
          data: {
            number: await nextNumber(tx, 'sales_order_number_seq', 'OV'),
            quoteId: quote.id,
            customerId: quote.customerId,
            customerName: quote.customerName,
            currency: quote.currency,
            subtotal: quote.subtotal,
            discountTotal: quote.discountTotal,
            globalDiscountPercent: quote.globalDiscountPercent,
            globalDiscountAmount: quote.globalDiscountAmount,
            ...globalApproval,
            taxTotal: quote.taxTotal,
            // Services travel with the order; they are not lines, so they
            // are never reserved nor dispatched.
            saleType: quote.saleType,
            assemblyAmount: quote.assemblyAmount,
            installationAmount: quote.installationAmount,
            total: quote.total,
            notes: quote.notes,
            paymentMethod,
            paymentTerms,
            // Abono / credit: pending until someone records the payment.
            paymentStatus: COLLECTED_LATER.includes(paymentMethod) ? (prepaid.gte(quote.total) && quote.total.gt(ZERO) ? 'PAID' : 'PENDING') : null,
            convertOperationKey: dto.operationKey,
            ...(dto.requiresBilling ? { requiresBilling: true, billingRequestedAt: new Date() } : {}),
            // The seller of the quote keeps owning the order; who converted it is recorded.
            createdById: quote.createdById,
            convertedById: user.id,
            lines: {
              create: lines.map((line) => ({
                lineNo: line.lineNo,
                referenceId: line.referenceId,
                finishId: line.finishId,
                origin: line.origin,
                supplierId: line.supplierId,
                quantity: line.quantity,
                lengthMeters: line.lengthMeters,
                unitPrice: line.unitPrice,
                discountPercent: line.discountPercent,
                taxRatePercent: line.taxRatePercent,
                lineSubtotal: line.lineSubtotal,
                discountAmount: line.discountAmount,
                globalDiscountAmount: line.globalDiscountAmount,
                taxAmount: line.taxAmount,
                lineTotal: line.lineTotal,
                referenceCode: line.referenceCode,
                referenceDescription: line.referenceDescription,
                finishCode: line.finishCode,
                finishDescription: line.finishDescription,
                supplierName: line.supplierName,
                salePriceId: line.salePriceId,
                manualPrice: line.pricingMethod === 'MANUAL',
                priceReason: line.pricingMethod === 'MANUAL' ? line.priceReason : null,
                manualApprovedById: line.pricingMethod === 'MANUAL' ? line.manualApprovedById : null,
                discountApprovedById: line.discountApprovedById,
                discountApprovedAt: line.discountApprovedAt,
                // Retal: pieces found loose, never reserved nor taken from
                // the stock; the warehouse marks their delivery.
                stockTracked: quote.saleType !== 'OFFCUT',
                listPriceId: line.listPriceId,
              })),
            },
          },
        });
        await rememberOperation(tx, 'convert', dto.operationKey, sent);
        await tx.quote.update({ where: { id }, data: { status: 'CONVERTED' } });
        const paidOn = new Date(`${businessToday()}T00:00:00.000Z`);
        for (const [index, part] of contado.entries()) {
          const payment = await tx.salesOrderPayment.create({
            data: {
              salesOrderId: order.id,
              medium: part.medium,
              transferEntityId: part.transferEntityId,
              amount: part.amount,
              paidOn,
              // Contado is fixed at the sale; saldo a favor of an abono /
              // cartera order is an abono like the others.
              atSale: CONTADO.includes(paymentMethod),
              operationKey: `${dto.operationKey}:contado:${index}:${part.medium}`,
              createdById: user.id,
            },
          });
          await audit(tx, {
            entity: 'SalesOrderPayment',
            entityId: payment.id,
            action: 'PAYMENT_RECORDED',
            userId: user.id,
            data: {
              orderId: order.id,
              amount: part.amount.toFixed(2),
              medium: part.medium,
              transferEntityId: part.transferEntityId,
              paidOn: businessToday(),
              note: null,
              atSale: CONTADO.includes(paymentMethod),
            },
          });
        }
        if (dto.requiresBilling) await openBillingTask(tx, order, user);
        const manual = quote.lines.filter((line) => line.pricingMethod === 'MANUAL');
        await audit(tx, {
          entity: 'Quote',
          entityId: id,
          action: 'CONVERTED',
          userId: user.id,
          data: {
            orderId: order.id,
            orderNumber: order.number,
            paymentMethod,
            requiresBilling: Boolean(dto.requiresBilling),
            ...(manual.length > 0 ? { manualPrices: manual.map(describeManual) } : {}),
          },
        });
        return order.id;
      });
      return this.orders.getOrder(orderId, user);
    } catch (error) {
      if (isUniqueViolation(error)) {
        const replay = await this.prisma.salesOrder.findUnique({ where: { convertOperationKey: dto.operationKey } });
        if (replay?.quoteId === id) {
          await requireSameOperation(this.prisma, 'convert', dto.operationKey, sent, `la orden ${replay.number}`);
          return this.orders.getOrder(replay.id, user);
        }
        const existing = await this.prisma.salesOrder.findUnique({ where: { quoteId: id }, select: { number: true } });
        throw new ConflictException(existing ? `La cotización ya se convirtió en la orden ${existing.number}` : 'La cotización ya se convirtió');
      }
      throw error;
    }
  }
}
