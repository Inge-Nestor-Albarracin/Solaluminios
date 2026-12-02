import { BadRequestException } from '@nestjs/common';
import type { MaterialOrigin } from '../../generated/prisma/client.js';
import { ZERO, dec, sum, unitCost } from '../../shared/money.js';
import { computeTaxOnNetLine } from './costing.js';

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
}

// The values of a purchase with the current rule (gross without VAT →
// discount → VAT on the discounted base; VAT is part of the cost). Shared by
// the administrator's purchases and the accessory purchases.
export function purchaseRows(lines: PurchaseLineInput[], unitName: 'perfil' | 'unidad') {
  lines.forEach((line, index) => {
    if (dec(line.discountPercent).greaterThan(100)) throw new BadRequestException(`Renglón ${index + 1}: el descuento no puede superar 100 %`);
    if (dec(line.taxRatePercent).greaterThan(100)) throw new BadRequestException(`Renglón ${index + 1}: el IVA no puede superar 100 %`);
  });
  const costing = lines.map((line) => computeTaxOnNetLine(dec(line.grossAmount), dec(line.discountPercent), dec(line.taxRatePercent), line.quantity));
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
    // Without VAT, after the discount.
    netTotal,
    taxTotal,
    chargesTotal: ZERO,
    documentTotal: netTotal.plus(taxTotal),
  };
  const rows = lines.map((line, index) => {
    const computed = costing[index];
    const discountPercent = dec(line.discountPercent);
    return {
      lineNo: index + 1,
      referenceId: line.referenceId,
      finishId: line.finishId,
      origin: line.origin,
      unitName,
      profilesPerUnit: dec(1),
      quantity: dec(line.quantity),
      // Gross value per unit, without VAT (informative).
      unitPrice: unitCost(dec(line.grossAmount).dividedBy(line.quantity)),
      lineDiscountType: discountPercent.isZero() ? ('NONE' as const) : ('PERCENT' as const),
      lineDiscountValue: discountPercent,
      taxRatePercent: dec(line.taxRatePercent),
      // VAT is part of the cost (not treated as recoverable).
      taxRecoverable: false,
      grossIncludesTax: false,
      taxOnNet: true,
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
    };
  });
  return { totals, rows };
}
