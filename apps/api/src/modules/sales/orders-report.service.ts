import { BadRequestException, Injectable } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { Decimal, ZERO, dec } from '../../shared/money.js';
import type { SafeUser } from '../auth/auth.types.js';
import type { OrderListQueryDto } from './dto/sales.dto.js';
import { SALE_TYPE_NAME } from './pricing.js';
import { originLabel } from './origin-label.js';
import { renderSalesExport } from './sales-export.js';
import { REASON_LABEL, SETTLEMENT_LABEL } from '../returns/returns.js';
import { orderFilters } from './order-filters.js';
import { methodsText } from './order-payments.js';
import { PAYMENT_METHOD_LABEL, authorSelect, ORDER_STATUS } from './sales-shared.js';

// Excel export of orders: above this, the admin narrows the dates.
export const MAX_EXPORT_ORDERS = 10_000;

const EXPORT_PAYMENT_FILTER = { PAID: 'Pagadas', PENDING: 'Pago pendiente', NONE: 'Pago total' } as const;

// Day in Bogotá (UTC-05:00, no daylight saving time) as AAAA-MM-DD.
const bogotaDay = (date: Date) => new Date(date.getTime() - 5 * 3_600_000).toISOString().slice(0, 10);

// ASCII file-name fragment: «José Pérez» → «jose_perez».
const slug = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40) || 'vendedor';

// Totals by seller and the Excel for commissions (ADMIN).
@Injectable()
export class OrdersReportService {
  constructor(
    private readonly prisma: PrismaService,
  ) {}

  // Per seller (owner of the order): orders and amounts, split by payment
  // state, for commissions. Cancelled orders are left out. Base = value
  // before VAT after line and global discounts.
  async ordersSummary(query: OrderListQueryDto) {
    // Without a status filter, cancelled orders are not sales.
    const where: Prisma.SalesOrderWhereInput = { ...orderFilters(query), ...(query.status ? {} : { status: { not: 'CANCELLED' } }) };
    const groups = await this.prisma.salesOrder.groupBy({
      by: ['createdById', 'paymentStatus'],
      where,
      _count: { _all: true },
      _sum: { subtotal: true, discountTotal: true, globalDiscountAmount: true, total: true },
    });
    const sellers = await this.prisma.user.findMany({ where: { id: { in: [...new Set(groups.map((g) => g.createdById))] } }, select: { id: true, name: true } });
    const empty = () => ({ orders: 0, base: ZERO, total: ZERO });
    const rows = new Map<string, { seller: { id: string; name: string }; all: ReturnType<typeof empty>; paid: ReturnType<typeof empty>; pending: ReturnType<typeof empty>; cash: ReturnType<typeof empty> }>();
    for (const group of groups) {
      const seller = sellers.find((s) => s.id === group.createdById) ?? { id: group.createdById, name: 'Usuario eliminado' };
      const row = rows.get(seller.id) ?? { seller, all: empty(), paid: empty(), pending: empty(), cash: empty() };
      const base = dec(group._sum.subtotal).minus(dec(group._sum.discountTotal)).minus(dec(group._sum.globalDiscountAmount));
      const total = dec(group._sum.total);
      const bucket = group.paymentStatus === 'PAID' ? row.paid : group.paymentStatus === 'PENDING' ? row.pending : row.cash;
      for (const target of [row.all, bucket]) {
        target.orders += group._count._all;
        target.base = target.base.plus(base);
        target.total = target.total.plus(total);
      }
      rows.set(seller.id, row);
    }
    // Received returns of those orders, by their seller: sold and came back.
    const returns = await this.prisma.salesReturn.findMany({
      where: { status: 'RECEIVED', salesOrder: where },
      select: { amount: true, baseAmount: true, salesOrder: { select: { createdById: true } } },
    });
    const back = new Map<string, { returns: number; base: Decimal; total: Decimal }>();
    for (const item of returns) {
      const row = back.get(item.salesOrder.createdById) ?? { returns: 0, base: ZERO, total: ZERO };
      row.returns += 1;
      row.base = row.base.plus(dec(item.baseAmount));
      row.total = row.total.plus(dec(item.amount));
      back.set(item.salesOrder.createdById, row);
    }
    const returned = (sellerId: string) => {
      const row = back.get(sellerId) ?? { returns: 0, base: ZERO, total: ZERO };
      return { returns: row.returns, base: row.base.toFixed(2), total: row.total.toFixed(2) };
    };
    const text = (bucket: ReturnType<typeof empty>) => ({ orders: bucket.orders, base: bucket.base.toFixed(2), total: bucket.total.toFixed(2) });
    return [...rows.values()]
      .sort((a, b) => b.all.total.comparedTo(a.all.total) || a.seller.name.localeCompare(b.seller.name))
      .map((row) => ({
        seller: row.seller,
        all: text(row.all),
        paid: text(row.paid),
        pending: text(row.pending),
        cash: text(row.cash),
        returned: returned(row.seller.id),
      }));
  }

  // Excel of the filtered orders (same filters as the list), for commissions.
  // Cancelled orders are included and marked; the summary sheet is the same
  // as on screen (without cancelled orders unless filtered by them).
  async exportOrders(query: OrderListQueryDto, user: SafeUser) {
    const where = orderFilters(query);
    const count = await this.prisma.salesOrder.count({ where });
    if (count > MAX_EXPORT_ORDERS) {
      throw new BadRequestException(
        `Hay ${count.toLocaleString('es-CO')} órdenes con estos filtros; el máximo por archivo es ${MAX_EXPORT_ORDERS.toLocaleString('es-CO')}. Acota el rango de fechas.`,
      );
    }
    const [orders, summary, seller] = await Promise.all([
      this.prisma.salesOrder.findMany({
        where,
        include: {
          customer: { select: { taxId: true } },
          createdBy: authorSelect,
          convertedBy: authorSelect,
          quote: { select: { number: true } },
          payments: { orderBy: [{ paidOn: 'asc' }, { createdAt: 'asc' }], select: { medium: true, transferEntity: { select: { name: true } } } },
          lines: { orderBy: { lineNo: 'asc' } },
          returns: {
            where: { status: 'RECEIVED' },
            orderBy: [{ receivedAt: 'asc' }, { id: 'asc' }],
            include: { lines: { orderBy: { salesOrderLine: { lineNo: 'asc' } }, include: { salesOrderLine: true } } },
          },
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
      this.ordersSummary(query),
      query.sellerId ? this.prisma.user.findUnique({ where: { id: query.sellerId }, select: { name: true } }) : null,
    ]);
    const now = new Date();
    const filters: [string, string][] = [
      ['Vendedor', query.sellerId ? (seller?.name ?? 'Usuario no encontrado') : 'Todos'],
      ['Desde', query.dateFrom ?? 'Sin límite'],
      ['Hasta', query.dateTo ?? 'Sin límite'],
      ['Estado de la orden', query.status ? (ORDER_STATUS[query.status as keyof typeof ORDER_STATUS] ?? query.status) : 'Todos (canceladas en rojo)'],
      ['Estado de pago', query.payment ? EXPORT_PAYMENT_FILTER[query.payment] : 'Todos'],
      ['Órdenes', String(orders.length)],
    ];
    const file = await renderSalesExport({
      generatedAt: now,
      generatedBy: user.name,
      filters,
      summary,
      orders: orders.map((order) => ({
        number: order.number,
        createdAt: order.createdAt,
        seller: order.createdBy.name,
        convertedBy: order.convertedBy?.name ?? null,
        customerName: order.customerName,
        customerTaxId: order.customer.taxId,
        saleType: SALE_TYPE_NAME[order.saleType],
        paymentMethod: order.paymentMethod ? PAYMENT_METHOD_LABEL[order.paymentMethod] : null,
        paymentMethods: methodsText(order.payments, order.paymentMethod),
        paymentTerms: order.paymentTerms,
        status: ORDER_STATUS[order.status],
        cancelled: order.status === 'CANCELLED',
        paymentStatus: order.paymentStatus === 'PAID' ? 'Pagada' : order.paymentStatus === 'PENDING' ? 'Pago pendiente' : 'Pago total',
        quoteNumber: order.quote?.number ?? null,
        subtotal: order.subtotal,
        discountTotal: order.discountTotal,
        globalDiscountAmount: order.globalDiscountAmount,
        taxTotal: order.taxTotal,
        assemblyAmount: order.assemblyAmount,
        installationAmount: order.installationAmount,
        total: order.total,
        cancelReason: order.cancelReason,
        requiresBilling: order.requiresBilling,
        invoiceNumber: order.invoiceNumber,
        billedAt: order.billedAt,
        lines: order.lines.map((line) => ({ ...line, origin: originLabel(line.origin) })),
        returns: order.returns.map((item) => ({
          number: item.number,
          receivedAt: item.receivedAt!,
          reason: REASON_LABEL[item.reason],
          // What happened with the money beyond lowering the balance.
          settlement: dec(item.settledAmount).gt(ZERO) ? SETTLEMENT_LABEL[item.settlement] : 'Descontado del saldo',
          settledAmount: dec(item.settledAmount),
          creditNoteNumber: item.creditNoteNumber,
          lines: item.lines.map((line) => ({
            lineNo: line.salesOrderLine.lineNo,
            referenceCode: line.salesOrderLine.referenceCode,
            referenceDescription: line.salesOrderLine.referenceDescription,
            finishCode: line.salesOrderLine.finishCode,
            origin: originLabel(line.salesOrderLine.origin),
            good: line.goodQuantity ?? 0,
            damaged: line.damagedQuantity ?? 0,
            amount: dec(line.amount),
            baseAmount: dec(line.baseAmount),
          })),
        })),
      })),
    });
    const who = seller ? `_${slug(seller.name)}` : '';
    const range = `${query.dateFrom ?? 'inicio'}_a_${query.dateTo ?? bogotaDay(now)}`;
    return { filename: `ventas${who}_${range}.xlsx`, file };
  }
}
