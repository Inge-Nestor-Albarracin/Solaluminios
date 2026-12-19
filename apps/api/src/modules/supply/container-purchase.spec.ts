import { describe, expect, it } from 'vitest';
import { dec } from '../../shared/money.js';
import { CHIP_FORTNIGHT, chipFortnight, enablesNewPrice, fortnightLabel, markupOf, priceProblem, priceWithoutTax } from './container-purchase.js';

describe('container purchase', () => {
  it('reads the fortnight of a serialized chip (0 + month + fortnight + year)', () => {
    expect(chipFortnight('00E351C1B10080112600003')).toBeNull();
    expect(chipFortnight('00E351C1B1008011226' + '00003')).toBe('011226');
    expect(chipFortnight('00E351C1B1008012126' + '00001')).toBe('012126');
    expect(chipFortnight('E2801170000002')).toBeNull();
    expect(fortnightLabel('011226')).toBe('2.ª quincena de noviembre de 2026');
    expect(fortnightLabel('012126')).toBe('1.ª quincena de diciembre de 2026');
    expect(CHIP_FORTNIGHT.test('011226')).toBe(true);
    expect(CHIP_FORTNIGHT.test('011326')).toBe(false);
  });

  it('keeps the public price (with VAT, whole pesos) without VAT, and its profit over the cost', () => {
    // Contenedor #9, 3771 Negro: público 135.224 con IVA; costo 75.544,37.
    expect(priceWithoutTax(dec(135224)).toFixed(2)).toBe('113633.61');
    expect(priceWithoutTax(dec(23800)).toFixed(2)).toBe('20000.00');
    expect(markupOf(dec('20000'), dec('10000')).toString()).toBe('100');
    expect(markupOf(dec('113633.61'), dec('75544.366592')).toFixed(4)).toBe('50.4197');
  });

  it('refuses a cost of 0 or too low for its price (the profit would not fit)', () => {
    expect(priceProblem(dec(23800), dec(10000))).toBeNull();
    expect(priceProblem(dec(23800), dec(0))).toMatch(/mayor que 0/);
    expect(priceProblem(dec(11900), dec(10000))).toMatch(/no supera el costo/);
    // 20.000 with VAT = 16.806,72 without it; with cost 5 the profit is 336.034 %.
    expect(priceProblem(dec(20000), dec(5))).toMatch(/ganancia sería de 336034 %/);
    expect(priceProblem(dec(20000), dec(17))).toBeNull();
  });

  it('enables a new price only when it is the most expensive (never goes down)', () => {
    expect(enablesNewPrice(dec(15000), null)).toBe(true);
    expect(enablesNewPrice(dec(31000), dec(30000))).toBe(true);
    expect(enablesNewPrice(dec(30000), dec(30000))).toBe(false);
    expect(enablesNewPrice(dec(20000), dec(30000))).toBe(false);
  });
});
