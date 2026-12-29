import type { MaterialOrigin, PaymentMethod, QuoteLine } from '../../generated/prisma/client.js';
import { ConflictException } from '@nestjs/common';
import { Decimal, dec } from '../../shared/money.js';
import type { SafeUser } from '../auth/auth.types.js';

// Small pieces shared by the services of sales.

// How it is agreed (user, 23/12/2026): «Pago total», «Abono» or «Cartera».
// With what it was paid are the methods of its payments (methodsText).
export const PAYMENT_METHOD_LABEL: Record<PaymentMethod, string> = {
  CASH: 'Pago total',
  TRANSFER: 'Pago total',
  PARTIAL: 'Abono',
  CREDIT: 'Cartera (crédito)',
  MIXED: 'Pago total',
  CASH_TRANSFER: 'Pago total',
};

// Who created a quote or an order (and who changed its payment state) is
// shown to ADMIN only: other roles get the documents without `createdBy`,
// `convertedBy` and `paymentStatusBy` (SALES only sees its own documents
// anyway). Printable documents keep the seller's name.
export function forViewer<T extends object>(document: T, user: SafeUser): T {
  // Billing sees who sold the orders it invoices.
  if (user.role === 'ADMIN' || user.role === 'BILLING') return document;
  const { createdBy: _createdBy, convertedBy: _convertedBy, paymentStatusBy: _paymentStatusBy, ...rest } = document as T & {
    createdBy?: unknown;
    convertedBy?: unknown;
    paymentStatusBy?: unknown;
  };
  return rest as T;
}

// The quote is locked by the caller. `seen`: its updatedAt on the screen.
export function requireSeenQuote(quote: { updatedAt: Date }, seen: string | undefined) {
  if (seen !== undefined && new Date(seen).getTime() !== quote.updatedAt.getTime()) {
    throw new ConflictException('La cotización cambió después de que la abriste. Revisa cómo quedó y vuelve a intentarlo; no se hizo nada.');
  }
}

export const authorSelect = { select: { id: true, name: true } } as const;

// What an administrator authorises on a manual line: if any of it changes,
// the authorisation is lost and must be requested again.
export function manualKey(line: {
  referenceId: string;
  finishId: string;
  origin: MaterialOrigin | null;
  supplierId: string | null;
  quantity: number;
  lengthMeters: Decimal | null;
  unitPrice: Decimal;
  discountPercent: Decimal;
  priceReason: string | null;
  estimatedUnitCost: Decimal | null;
}) {
  return JSON.stringify([
    line.referenceId,
    line.finishId,
    line.origin,
    line.supplierId ?? null,
    line.quantity,
    line.lengthMeters ? dec(line.lengthMeters).toFixed(2) : '6',
    dec(line.unitPrice).toFixed(2),
    dec(line.discountPercent).toFixed(4),
    line.priceReason ?? '',
    line.estimatedUnitCost ? dec(line.estimatedUnitCost).toFixed(6) : '',
  ]);
}

// Identity of a set of manual lines waiting for authorisation (by line number).
export const manualSignature = (lines: QuoteLine[]) => lines.map((line) => `${line.lineNo}:${manualKey(line)}`).join('|');

// Snapshot kept in a MANUAL_PRICE request (and its audit events).
export type ManualPriceItem = {
  lineNo: number;
  referenceCode: string;
  referenceDescription: string | null;
  finishCode: string;
  finishDescription: string | null;
  origin: MaterialOrigin | null;
  supplierName: string | null;
  quantity: number;
  // Length of each piece (null = whole 6 m profiles).
  lengthMeters?: string | null;
  discountPercent: string;
  proposedUnitPrice: string;
  enabledUnitPrice: string | null;
  estimatedUnitCost: string | null;
  priceReason: string;
  approvedUnitPrice?: string;
};

export interface ManualPriceDetails {
  signature: string;
  lines: ManualPriceItem[];
}

export const describeManual = (line: QuoteLine) => ({
  lineNo: line.lineNo,
  referenceCode: line.referenceCode,
  finishCode: line.finishCode,
  quantity: line.quantity,
  unitPrice: line.unitPrice.toFixed(2),
  priceReason: line.priceReason,
  approvedById: line.manualApprovedById,
});

// A line discount an administrator authorised (audit trail).
// A quote takes discounts per line or one global, never both (user, 23/12/2026).
export const bothDiscounts = (lineNo: number) => `El renglón ${lineNo} ya tiene descuento: no se combina con el descuento global. Deja uno de los dos`;

export const describeDiscount = (line: Pick<QuoteLine, 'lineNo' | 'referenceCode' | 'finishCode' | 'quantity' | 'discountPercent'>) => ({
  lineNo: line.lineNo,
  referenceCode: line.referenceCode,
  finishCode: line.finishCode,
  quantity: line.quantity,
  discountPercent: line.discountPercent.toString(),
});

// Base of the global discount: subtotal − line discounts (no VAT, no services).
export const globalBase = (quote: { subtotal: Decimal; discountTotal: Decimal }) => quote.subtotal.minus(quote.discountTotal);

// «2,5» for messages and task titles.
export const percentText = (value: Decimal) => Number(value.toString()).toLocaleString('es-CO', { maximumFractionDigits: 2 });

export const moneyText = (value: Decimal) =>
  new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 2 }).format(Number(value.toString()));

export const ORDER_STATUS = {
  DRAFT: 'Por confirmar',
  PENDING_SUPPLY: 'Pendiente de abastecimiento',
  CONFIRMED: 'Reservada',
  COMPLETED: 'Entregada',
  CANCELLED: 'Cancelada',
} as const;
