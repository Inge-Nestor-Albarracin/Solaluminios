import { describe, expect, it } from 'vitest';
import { purchaseRows, type PurchaseLineInput } from './purchase-rows.js';

const line = (origin: 'CHINA' | 'NATIONAL', grossAmount: string, discountPercent = '0', taxRatePercent = '19'): PurchaseLineInput => ({
  referenceId: 'r',
  finishId: 'f',
  origin,
  quantity: 100,
  grossAmount,
  discountPercent,
  taxRatePercent,
});

describe('purchase rows: China container with VAT included', () => {
  it('China profiles: the value already carries the VAT; no rate, no discount, cost = value ÷ profiles', () => {
    const { rows, totals } = purchaseRows([line('CHINA', '1190000', '0', '19')], 'perfil');
    expect(rows[0]).toMatchObject({ grossIncludesTax: true, taxOnNet: false, taxRatePercent: null, taxRecoverable: null, lineDiscountType: 'NONE' });
    expect(rows[0].taxAmount.toFixed(2)).toBe('0.00');
    expect(rows[0].costAmount.toFixed(2)).toBe('1190000.00');
    expect(rows[0].unitCostCop?.toString()).toBe('11900');
    expect(totals.documentTotal.toFixed(2)).toBe('1190000.00');
  });

  it('China profiles refuse a discount', () => {
    expect(() => purchaseRows([line('CHINA', '1190000', '3')], 'perfil')).toThrow('Renglón 1: la compra China (contenedor) no lleva descuento');
  });

  it('national profiles and accessory units keep the invoice order (without VAT → discount → VAT)', () => {
    const { rows, totals } = purchaseRows([line('NATIONAL', '1000000', '3'), line('CHINA', '1190000', '0', '0')], 'perfil');
    expect(rows[0]).toMatchObject({ taxOnNet: true, grossIncludesTax: false });
    expect(rows[0].unitCostCop?.toString()).toBe('11543');
    expect(totals.documentTotal.toFixed(2)).toBe('2344300.00');
    const accessory = purchaseRows([line('CHINA', '1000000', '3')], 'unidad').rows[0];
    expect(accessory).toMatchObject({ taxOnNet: true, grossIncludesTax: false });
    expect(accessory.unitCostCop?.toString()).toBe('11543');
  });
});
