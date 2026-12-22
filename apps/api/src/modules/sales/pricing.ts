import { Decimal, HUNDRED, ZERO, allocate, money, sum } from '../../shared/money.js';

// Sale price before SALES VAT from the unit cost of a purchase line (purchase
// VAT included), with a profit percentage ON COST (pure, unit-tested):
//   gain  = cost × p / 100
//   price = cost + gain            (30 % → cost × 1.30), rounded to cents
// Sales VAT is added afterwards, on the quote/order line.
export function markupOnCost(cost: Decimal, percent: Decimal): { gain: Decimal; price: Decimal } {
  if (!cost.greaterThan(0)) throw new RangeError('El costo debe ser mayor que cero');
  if (percent.lessThan(0)) throw new RangeError('El porcentaje de ganancia no puede ser negativo');
  const gain = cost.times(percent).dividedBy(HUNDRED);
  return { gain: money(gain), price: money(cost.plus(gain)) };
}

// Global discount of a quote: 0 (none) or from 0.1 % to 100 %. SALES applies
// up to SELLER_GLOBAL_DISCOUNT_LIMIT by itself; more needs an administrator's
// approval (QuoteDiscountRequest). ADMIN applies any valid value.
export const GLOBAL_DISCOUNT_MIN = new Decimal('0.1');
export const SELLER_GLOBAL_DISCOUNT_LIMIT = new Decimal(3);
// Line discount a seller gives by itself (the same 3 %). More goes through a
// manual price, which an administrator authorises together with its discount.
export const SELLER_LINE_DISCOUNT_LIMIT = new Decimal(3);

// Every profile is 6 m long (docs/bitacora.md#venta-por-medida). A line may sell
// shorter pieces: each piece costs the whole profile's price in proportion
// to its length, rounded to cents. null/undefined = the whole profile.
export const PROFILE_LENGTH_M = new Decimal(6);
// Sales VAT: fixed at 19 % (user, 17/12/2026); the seller cannot change it.
export const SALE_VAT_PERCENT = new Decimal(19);
// Upper bound for a line or a quote before VAT (money columns are
// Decimal(18,2)); far above any real sale.
export const MAX_QUOTE_AMOUNT = new Decimal('1000000000000');
// Minimum length of a piece by kind of sale: 3 m in Detal, 1 m in
// Ventanería; Retal (pieces found loose) takes any length.
export const MIN_PIECE_LENGTH_M = { RETAIL: new Decimal(3), WINDOWS: new Decimal(1), OFFCUT: new Decimal('0.01') } as const;
export const SALE_TYPE_NAME = { RETAIL: 'Detal', WINDOWS: 'Ventanería', OFFCUT: 'Retal' } as const;

export function piecePrice(unitPrice: Decimal, lengthMeters?: Decimal | null): Decimal {
  if (!lengthMeters) return unitPrice;
  return money(unitPrice.times(lengthMeters).dividedBy(PROFILE_LENGTH_M));
}

export interface LineAmounts {
  lineSubtotal: Decimal;
  discountAmount: Decimal;
  globalDiscountAmount: Decimal;
  taxAmount: Decimal;
  lineTotal: Decimal;
}

// Quote/order line without global discount: subtotal = qty × price of each
// piece (the profile's price, or its proportion for a shorter piece);
// discount on the subtotal; tax on the discounted base; all rounded to 2
// decimals.
export function lineAmounts(
  quantity: number,
  unitPrice: Decimal,
  discountPercent: Decimal,
  taxRatePercent: Decimal,
  lengthMeters?: Decimal | null,
): LineAmounts {
  const lineSubtotal = money(piecePrice(unitPrice, lengthMeters).times(quantity));
  const discountAmount = money(lineSubtotal.times(discountPercent).dividedBy(HUNDRED));
  return withGlobalDiscount([{ lineSubtotal, discountAmount, taxRatePercent }], ZERO)[0];
}

// Applies the global discount to lines that already carry their own discount:
//   base     = Σ (subtotal − line discount)
//   global   = base × g / 100, rounded to cents (the amount the customer sees)
//   shares   = global split over the lines in proportion to their base, to
//              the cent and adding up exactly (VAT rates may differ per line)
//   VAT      = (line base − share) × rate, per line
//   total    = line base − share + VAT
// Recomputed from stored line values, so approving a discount later never
// re-reads prices.
export function withGlobalDiscount(
  lines: { lineSubtotal: Decimal; discountAmount: Decimal; taxRatePercent: Decimal }[],
  globalDiscountPercent: Decimal,
): LineAmounts[] {
  const bases = lines.map((line) => line.lineSubtotal.minus(line.discountAmount));
  const global = money(sum(bases).times(globalDiscountPercent).dividedBy(HUNDRED));
  const shares = allocate(global, bases);
  return lines.map((line, index) => {
    const taxable = bases[index].minus(shares[index]);
    const taxAmount = money(taxable.times(line.taxRatePercent).dividedBy(HUNDRED));
    return {
      lineSubtotal: line.lineSubtotal,
      discountAmount: line.discountAmount,
      globalDiscountAmount: shares[index],
      taxAmount,
      lineTotal: taxable.plus(taxAmount),
    };
  });
}

// Document totals: total = subtotal − line discounts − global discount + VAT
// = Σ line totals, plus the services of a «Ventanería» sale (assembly and
// installation: no VAT and no discount, so they are simply added).
export function documentTotals(lines: LineAmounts[], services: Services) {
  return {
    subtotal: sum(lines.map((line) => line.lineSubtotal)),
    discountTotal: sum(lines.map((line) => line.discountAmount)),
    globalDiscountAmount: sum(lines.map((line) => line.globalDiscountAmount)),
    taxTotal: sum(lines.map((line) => line.taxAmount)),
    total: sum([...lines.map((line) => line.lineTotal), servicesTotal(services)]),
  };
}

// Assembly and installation of a «Ventanería» sale (0 in «Detal»).
export interface Services {
  assemblyAmount: string | number | Decimal;
  installationAmount: string | number | Decimal;
}

export const NO_SERVICES: Services = { assemblyAmount: ZERO, installationAmount: ZERO };

export function servicesTotal(services: Services): Decimal {
  return money(new Decimal(services.assemblyAmount).plus(services.installationAmount));
}
