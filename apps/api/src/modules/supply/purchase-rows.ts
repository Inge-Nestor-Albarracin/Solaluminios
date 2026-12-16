import { BadRequestException } from '@nestjs/common';
import type { MaterialOrigin } from '../../generated/prisma/client.js';
import { ZERO, dec, sum, unitCost } from '../../shared/money.js';
import { computeTaxIncludedLine, computeTaxOnNetLine } from './costing.js';

// A purchase line as typed from the invoice: total gross value WITHOUT VAT,
// line discount % and purchase VAT %, for whole units (profiles or
// accessory units).
export interface PurchaseLineInput {
  referenceId: string;
  finishId: string;
  origin: MaterialOrigin;
  quantity: number;
  grossAmount: string;
  discountPercent: string;
  taxRatePercent: string;
  // Container purchase: public price with sales VAT, whole pesos.
  publicPrice?: string;
}

// China container purchase of profiles: the value already carries the VAT
// (never separated) and has no discount. Stored with the VAT-included rule
// (grossIncludesTax): cost per profile = value ÷ profiles.
export const chinaTaxIncluded = (line: Pick<PurchaseLineInput, 'origin'>, unitName: 'perfil' | 'unidad') => unitName === 'perfil' && line.origin === 'CHINA';

// The values of a purchase with the current rule (gross without VAT →
// discount → VAT on the discounted base; VAT is part of the cost), or, for
// China profiles, the value with VAT included. Shared by the administrator's
// purchases and the accessory purchases (always the current rule).
export function purchaseRows(lines: PurchaseLineInput[], unitName: 'perfil' | 'unidad') {
  lines.forEach((line, index) => {
    if (chinaTaxIncluded(line, unitName)) {
      if (!dec(line.discountPercent).isZero()) throw new BadRequestException(`Renglón ${index + 1}: la compra China (contenedor) no lleva descuento`);
      return;
    }
    if (dec(line.discountPercent).greaterThan(100)) throw new BadRequestException(`Renglón ${index + 1}: el descuento no puede superar 100 %`);
    if (dec(line.taxRatePercent).greaterThan(100)) throw new BadRequestException(`Renglón ${index + 1}: el IVA no puede superar 100 %`);
  });
  const costing = lines.map((line) => {
    if (!chinaTaxIncluded(line, unitName)) return computeTaxOnNetLine(dec(line.grossAmount), dec(line.discountPercent), dec(line.taxRatePercent), line.quantity);
    const included = computeTaxIncludedLine(dec(line.grossAmount), ZERO, line.quantity);
    return { discountAmount: ZERO, netAmount: included.costAmount, taxAmount: ZERO, costAmount: included.costAmount, unitCost: included.unitCost };
  });
  const grossTotal = sum(lines.map((line) => dec(line.grossAmount)));
  const discountTotal = sum(costing.map((line) => line.discountAmount));
  const netTotal = sum(costing.map((line) => line.netAmount));
  const taxTotal = sum(costing.map((line) => line.taxAmount));
  const totals = {
    currency: 'COP',
    exchangeRate: null,
    exchangeRateDate: null,
    exchangeRateSource: null,
    globalDiscountType: 'NONE' as const,
    globalDiscountValue: ZERO,
    conditionalDiscountNote: null,
    grossTotal,
    lineDiscountTotal: discountTotal,
    globalDiscountTotal: ZERO,
    // Without VAT, after the discount (China lines: their value with VAT).
    netTotal,
    taxTotal,
    chargesTotal: ZERO,
    documentTotal: netTotal.plus(taxTotal),
  };
  const rows = lines.map((line, index) => {
    const computed = costing[index];
    const included = chinaTaxIncluded(line, unitName);
    const discountPercent = included ? ZERO : dec(line.discountPercent);
    return {
      lineNo: index + 1,
      referenceId: line.referenceId,
      finishId: line.finishId,
      origin: line.origin,
      unitName,
      profilesPerUnit: dec(1),
      quantity: dec(line.quantity),
      // Gross value per unit, without VAT — with VAT for China (informative).
      unitPrice: unitCost(dec(line.grossAmount).dividedBy(line.quantity)),
      lineDiscountType: discountPercent.isZero() ? ('NONE' as const) : ('PERCENT' as const),
      lineDiscountValue: discountPercent,
      // China: the VAT is inside the value, not separated (no rate).
      taxRatePercent: included ? null : dec(line.taxRatePercent),
      // VAT is part of the cost (not treated as recoverable).
      taxRecoverable: included ? null : false,
      grossIncludesTax: included,
      taxOnNet: !included,
      grossAmount: dec(line.grossAmount),
      lineDiscountAmount: computed.discountAmount,
      globalDiscountAmount: ZERO,
      netAmount: computed.netAmount,
      taxAmount: computed.taxAmount,
      chargesAmount: ZERO,
      costAmount: computed.costAmount,
      costAmountCop: computed.costAmount,
      profiles: line.quantity,
      unitCostCop: computed.unitCost,
      publicPrice: line.publicPrice ? dec(line.publicPrice) : null,
    };
  });
  return { totals, rows };
}
