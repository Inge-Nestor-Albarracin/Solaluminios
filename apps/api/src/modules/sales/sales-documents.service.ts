import { ConflictException, Injectable } from '@nestjs/common';
import type { PaymentMethod } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import type { SafeUser } from '../auth/auth.types.js';
import { renderSalesPdf } from './sales-pdf.js';
import { QuotesService } from './quotes.service.js';
import { OrdersService } from './orders.service.js';
import { methodsText } from './order-payments.js';
import { PAYMENT_METHOD_LABEL, ORDER_STATUS } from './sales-shared.js';

const QUOTE_STATUS = { DRAFT: 'Vigente', CONVERTED: 'Convertida en orden', CANCELLED: 'Cancelada' } as const;

// «Vidrios Peña - 22-12 - OV-000012.pdf»: the customer first, so it is easy to
// find; then day and month of the document (Bogotá); the number keeps two documents of one customer apart. Without the characters
// Windows does not accept in a file name.
const dayMonth = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Bogota', day: '2-digit', month: '2-digit' });

export function pdfFileName(customerName: string, number: string, issuedAt: Date) {
  const customer = customerName
    .normalize('NFC')
    .replace(/[\p{Cc}\\/:*?"<>|]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80)
    .replace(/[. ]+$/, '');
  return `${customer ? `${customer} - ` : ''}${dayMonth.format(issuedAt).replace('/', '-')} - ${number}.pdf`;
}

// Printable quote and order.
@Injectable()
export class SalesDocumentsService {
  constructor(
    private readonly quotes: QuotesService,
    private readonly orders: OrdersService,
    private readonly prisma: PrismaService,
  ) {}

  // Same access as reading the document (SALES: own documents only; others
  // get 404). Prints customer-facing values only, never costs.
  async quotePdf(id: string, user: SafeUser) {
    const quote = await this.quotes.loadQuote(id, user);
    // The customer never sees a price nobody authorised (ADMIN may preview).
    if (user.role !== 'ADMIN' && quote.lines.some((line) => line.manualPrice && !line.manualApprovedById)) {
      throw new ConflictException('La cotización tiene precios manuales sin autorizar: el PDF se habilita cuando un administrador los apruebe');
    }
    const pdf = await renderSalesPdf({
      title: 'COTIZACIÓN',
      number: quote.number,
      issuedAt: quote.createdAt,
      validUntil: quote.validUntil,
      status: QUOTE_STATUS[quote.status],
      related: quote.order ? `Orden de venta ${quote.order.number}` : null,
      seller: quote.createdBy.name,
      payment: this.paymentLabel(quote),
      customer: { ...this.customerContact(quote.customer), name: quote.customerName },
      lines: quote.lines,
      subtotal: quote.subtotal,
      discountTotal: quote.discountTotal,
      globalDiscountPercent: quote.globalDiscountPercent,
      globalDiscountAmount: quote.globalDiscountAmount,
      taxTotal: quote.taxTotal,
      services: { assembly: quote.assemblyAmount, installation: quote.installationAmount },
      total: quote.total,
      notes: quote.notes,
    });
    return { filename: pdfFileName(quote.customerName, quote.number, quote.createdAt), pdf };
  }

  async orderPdf(id: string, user: SafeUser) {
    const order = await this.orders.loadOrder(id, user);
    const customer = await this.prisma.customer.findUnique({ where: { id: order.customerId } });
    const payments = await this.prisma.salesOrderPayment.findMany({
      where: { salesOrderId: order.id },
      orderBy: [{ paidOn: 'asc' }, { createdAt: 'asc' }],
      select: { medium: true, transferEntity: { select: { name: true } } },
    });
    const pdf = await renderSalesPdf({
      title: 'ORDEN DE VENTA',
      number: order.number,
      issuedAt: order.createdAt,
      status: ORDER_STATUS[order.status],
      related: order.quote ? `Cotización ${order.quote.number}` : null,
      seller: order.createdBy.name,
      payment: this.paymentLabel(order, methodsText(payments, order.paymentMethod)),
      customer: { ...this.customerContact(customer), name: order.customerName },
      lines: order.lines,
      subtotal: order.subtotal,
      discountTotal: order.discountTotal,
      globalDiscountPercent: order.globalDiscountPercent,
      globalDiscountAmount: order.globalDiscountAmount,
      taxTotal: order.taxTotal,
      services: { assembly: order.assemblyAmount, installation: order.installationAmount },
      total: order.total,
      notes: order.notes,
    });
    return { filename: pdfFileName(order.customerName, order.number, order.createdAt), pdf };
  }

  private paymentLabel(document: { paymentMethod: PaymentMethod | null; paymentTerms: string | null }, methods = '') {
    if (!document.paymentMethod) return null;
    return `${PAYMENT_METHOD_LABEL[document.paymentMethod]}${methods ? ` (${methods})` : ''}${document.paymentTerms ? ` · ${document.paymentTerms}` : ''}`;
  }

  private customerContact(customer: { taxId: string | null; address: string | null; phone: string | null; email: string | null } | null) {
    return { taxId: customer?.taxId ?? null, address: customer?.address ?? null, phone: customer?.phone ?? null, email: customer?.email ?? null };
  }
}
