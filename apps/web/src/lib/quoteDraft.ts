import { formatPercent, SALE_TYPE_LABEL, type MaterialOrigin, type QuoteLine, type SaleType } from './commerce'
import { EMPTY_CATALOG, type CatalogValue } from './forms'
import { parseMoney, percentOfCents } from './numbers'
import { uuid } from './uuid'

// Rules and amounts of a quote while it is typed (the API checks them again).

// GET /sales/price. chips: packages with chip of a profile «Sin inventario».
export type SalePrice = {
  available: boolean
  stockTracked?: boolean
  accessory?: boolean
  // false: the reference is sold in whole 6 m profiles only (S369, S351).
  soldByLength?: boolean
  message?: string
  unitPrice?: string
  chips?: { bundles: number; quantity: number }
}

export interface LineDraft {
  key: string
  catalog: CatalogValue
  // null: any origin (sales choose only reference and colour, 16/12/2026).
  // Kept from a saved quote that required one, until the seller removes it.
  origin: MaterialOrigin | null
  supplierId: string
  quantity: string
  // Length of each piece in metres; '' = whole 6 m profiles (the default:
  // sellers type nothing; docs/bitacora.md#venta-por-medida).
  lengthMeters: string
  discountPercent: string
  taxRatePercent: string
  // Manual price (always possible; authorised by an administrator).
  manual: boolean
  manualPrice: string
  priceReason: string
  estimatedCost: string
}

// No origin: any origin serves and the price is the most expensive enabled.
// IVA preloaded at 19 % and editable.
export const newLine = (): LineDraft => ({
  key: uuid(),
  catalog: EMPTY_CATALOG,
  origin: null,
  supplierId: '',
  quantity: '',
  lengthMeters: '',
  discountPercent: '0',
  taxRatePercent: '19',
  manual: false,
  manualPrice: '',
  priceReason: '',
  estimatedCost: '',
})

// Nothing typed in it yet (a family alone only narrows the list).
export const isBlankLine = (line: LineDraft) =>
  !line.catalog.referenceId && !line.catalog.finishId && !line.quantity.trim() && !line.lengthMeters.trim() && !line.manual

// A free line always waits at the end (user, 22/12/2026): filling it brings
// the next one, and it is ignored when saving.
export const withFreeLine = (lines: LineDraft[]): LineDraft[] => (lines.length > 0 && isBlankLine(lines[lines.length - 1]) ? lines : [...lines, newLine()])

export const decimal = (value: string) => value.trim().replace(',', '.')
// Cents as people type them here: «3453» or «3453,11» (read back by parseMoney).
const typedPesos = (cents: number) => (cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2).replace('.', ','))
export const DECIMAL = /^\d{1,12}(\.\d{1,6})?$/

// Pieces shorter than the 6 m profile (docs/bitacora.md#venta-por-medida): '' or 6 =
// whole profiles (null); undefined = not a valid length (0,01 to 6 m, up to
// centimetres). Same rules as the API.
const LENGTH = /^\d(\.\d{1,2})?$/
export const MIN_LENGTH: Record<SaleType, number> = { RETAIL: 3, WINDOWS: 1, OFFCUT: 0.01 }
export function pieceLength(line: LineDraft): number | null | undefined {
  const value = decimal(line.lengthMeters)
  if (!value) return null
  if (!LENGTH.test(value)) return undefined
  const length = Number(value)
  if (length <= 0 || length > 6) return undefined
  return length === 6 ? null : length
}
// What the customer pays for each profile, piece or unit, with sales VAT.
export const unitWithTax = (unitPrice: string, taxRatePercent: string, length: number | null) =>
  Math.round((length ? pieceCents(unitPrice, length) : Math.round(Number(unitPrice) * 100)) * (1 + Number(decimal(taxRatePercent)) / 100)) / 100

export function lengthError(line: LineDraft, saleType: SaleType): string | null {
  const length = pieceLength(line)
  if (length === undefined) return 'Escribe la medida en metros, hasta 6 y con máximo 2 decimales (p. ej. 3,5).'
  // Retal sells pieces only: the length is required (less than 6 m).
  if (saleType === 'OFFCUT' && length === null) return 'En Retal escribe la medida del pedazo (menos de 6 m).'
  if (length !== null && length < MIN_LENGTH[saleType]) return `En ${SALE_TYPE_LABEL[saleType]} la medida mínima es ${MIN_LENGTH[saleType]} m.`
  return null
}
// Cents of one piece: the profile's price in proportion to its length.
export const pieceCents = (unitPrice: string, length: number | null) => Math.round((Number(unitPrice) * 100 * (length ?? 6)) / 6)
export const metres = (length: number) => length.toLocaleString('es-CO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
// Manual price: pesos with up to 2 decimals (the API's rule).
const MANUAL_PRICE = /^\d{1,12}(\.\d{1,2})?$/
// The manual price is typed and shown WITH the line's sale VAT included; the
// quote keeps it without VAT (the API's unit price, 2 decimals). Converting
// back and forth gives the same price without VAT, so a saved authorisation
// is kept when the quote is opened again.
const rateOf = (rate: string) => {
  const value = decimal(rate)
  return DECIMAL.test(value) && Number(value) <= 100 ? Number(value) : null
}
export function priceWithoutTax(withTax: string, rate: string): string | null {
  const percent = rateOf(rate)
  const price = parseMoney(withTax)
  if (percent === null || !MANUAL_PRICE.test(price) || Number(price) <= 0) return null
  const cents = Math.round(Math.round(Number(price) * 100) / (1 + percent / 100))
  return cents > 0 ? (cents / 100).toFixed(2) : null
}
// A whole-peso price that gives back the same price without VAT is shown as
// whole pesos (what the seller typed), not «12.000,99».
export function priceWithTax(withoutTax: string | number, rate: string): string {
  const factor = 1 + (rateOf(rate) ?? 0) / 100
  const cents = Math.round(Number(withoutTax) * 100)
  const exact = Math.round(cents * factor)
  const whole = Math.round(exact / 100) * 100
  return typedPesos(Math.round(whole / factor) === cents ? whole : exact)
}
// Minimum explanation of a manual price (the API's rule).
export const PRICE_REASON_MIN = 10
// Line discount a seller gives alone (the API's rule); more needs a manual
// price, which an administrator authorises with its discount.
const SELLER_LINE_DISCOUNT_LIMIT = 3
export const MONEY_HINT = 'Escribe el precio en pesos, mayor que cero, p. ej. 12.000 o 12000,50.'
// A labour amount from this value on is confirmed once (typing errors).
export const LARGE_SERVICE = 1_000_000
// Labour field: empty (not charged) or pesos with up to 2 decimals.
export const serviceValue = (text: string): string | null => {
  if (!text.trim()) return '0'
  const value = parseMoney(text)
  return MANUAL_PRICE.test(value) ? value : null
}

// Authorisation of a draft line's discount above the seller's 3 % on the
// enabled price: who gave it, or (refused) up to how many profiles it was
// given for this material and discount.
export type DiscountAuthorisation = { by: string } | { upTo: number } | null

const discountKey = (referenceId: string, finishId: string, origin: string | null, supplierId: string | null, percent: string) =>
  JSON.stringify([referenceId, finishId, origin, supplierId || null, Number(percent).toFixed(4)])

// Same rule as the API: an administrator's discount (saved by an
// administrator) covers one line with the same material and discount and
// no more profiles, smallest fit first. A discount nobody authorised (a
// manual price not authorised, a rejected request, older data) never counts.
export function discountAuthorisations(saved: QuoteLine[], drafts: LineDraft[]): Record<string, DiscountAuthorisation> {
  const pool = new Map<string, { quantity: number; by: string }[]>()
  for (const line of saved) {
    if (line.manualPrice || !line.discountApprovedBy || Number(line.discountPercent) <= SELLER_LINE_DISCOUNT_LIMIT) continue
    const key = discountKey(line.referenceId, line.finishId, line.origin, line.supplierId, line.discountPercent)
    pool.set(key, [...(pool.get(key) ?? []), { quantity: line.quantity, by: line.discountApprovedBy.name }].sort((a, b) => a.quantity - b.quantity))
  }
  const result: Record<string, DiscountAuthorisation> = {}
  for (const line of drafts) {
    const value = decimal(line.discountPercent || '0')
    result[line.key] = null
    if (line.manual || !DECIMAL.test(value) || Number(value) <= SELLER_LINE_DISCOUNT_LIMIT) continue
    const list = pool.get(discountKey(line.catalog.referenceId, line.catalog.finishId, line.origin, line.supplierId, value)) ?? []
    const index = list.findIndex((item) => item.quantity >= Number(line.quantity))
    if (index >= 0) result[line.key] = { by: list.splice(index, 1)[0].by }
    else if (list.length > 0) result[line.key] = { upTo: list[list.length - 1].quantity }
  }
  return result
}

// Why the line discount cannot be saved (null when it can).
export function lineDiscountError(line: LineDraft, isAdmin: boolean, authorisation: DiscountAuthorisation): string | null {
  const value = decimal(line.discountPercent || '0')
  if (!DECIMAL.test(value) || Number(value) > 100) return 'Escribe un porcentaje entre 0 y 100, p. ej. 2 o 2,5.'
  if (!isAdmin && !line.manual && Number(value) > SELLER_LINE_DISCOUNT_LIMIT && !(authorisation && 'by' in authorisation)) {
    if (authorisation && 'upTo' in authorisation) {
      return `Un administrador autorizó este descuento para hasta ${authorisation.upTo} perfiles de este material. Para más perfiles deja máximo ${SELLER_LINE_DISCOUNT_LIMIT} %, usa precio manual (lo autoriza un administrador) o pide un descuento global.`
    }
    return `Puedes dar hasta ${SELLER_LINE_DISCOUNT_LIMIT} % por renglón. Para más, usa precio manual (lo autoriza un administrador) o pide un descuento global.`
  }
  return null
}

// Price without VAT used by the line: the manual one (typed with VAT) or the
// enabled one.
export function linePrice(line: LineDraft, enabled: string | null): string | null {
  if (!line.manual) return enabled
  return priceWithoutTax(line.manualPrice, line.taxRatePercent)
}

// What an administrator authorised on a manual line (same fields as the
// API): if any changes, the authorisation is lost.
function manualKey(line: { referenceId: string; finishId: string; origin: string | null; supplierId: string | null; quantity: number; lengthMeters: string; unitPrice: string; discountPercent: string; priceReason: string; estimatedCost: string }) {
  return JSON.stringify([
    line.referenceId,
    line.finishId,
    line.origin,
    line.supplierId || null,
    line.quantity,
    line.lengthMeters,
    Number(line.unitPrice).toFixed(2),
    Number(line.discountPercent || '0').toFixed(4),
    line.priceReason.trim(),
    line.estimatedCost ? Number(line.estimatedCost).toFixed(6) : '',
  ])
}
export const draftKey = (line: LineDraft) =>
  manualKey({
    referenceId: line.catalog.referenceId,
    finishId: line.catalog.finishId,
    origin: line.origin,
    supplierId: line.supplierId,
    quantity: Number(line.quantity),
    lengthMeters: pieceLength(line)?.toFixed(2) ?? '6',
    unitPrice: linePrice(line, null) ?? '',
    discountPercent: decimal(line.discountPercent || '0'),
    priceReason: line.priceReason,
    estimatedCost: parseMoney(line.estimatedCost),
  })
export const savedKey = (line: QuoteLine) =>
  manualKey({
    referenceId: line.referenceId,
    finishId: line.finishId,
    origin: line.origin,
    supplierId: line.supplierId,
    quantity: line.quantity,
    lengthMeters: line.lengthMeters ? Number(line.lengthMeters).toFixed(2) : '6',
    unitPrice: line.unitPrice,
    discountPercent: line.discountPercent,
    priceReason: line.priceReason ?? '',
    estimatedCost: line.estimatedUnitCost ?? '',
  })

// Margin over the estimated cost, e.g. «25 %».
export function marginText(price: string | null, cost: string | null) {
  if (!price || !cost || !(Number(price) > 0) || !(Number(cost) > 0)) return null
  return formatPercent(Math.round(((Number(price) - Number(cost)) / Number(price)) * 10000) / 100)
}

export interface Amounts {
  subtotal: number
  discount: number
  tax: number
  total: number
  // IVA rate of the line, to recompute its VAT after the global discount.
  taxRate: number
}

// Preview with the server's rule (subtotal = qty × price; discount on the
// subtotal; IVA on the discounted base; cents rounded half up). The server
// recomputes on save; this only keeps the screen in step while typing.
export function lineAmounts(line: LineDraft, unitPrice: string | null): Amounts | null {
  const quantity = Number(line.quantity)
  const discount = decimal(line.discountPercent || '0')
  const tax = decimal(line.taxRatePercent)
  const length = pieceLength(line)
  if (!unitPrice || length === undefined || !Number.isInteger(quantity) || quantity < 1 || !DECIMAL.test(discount) || !DECIMAL.test(tax)) return null
  const cents = pieceCents(unitPrice, length) * quantity
  const discountCents = percentOfCents(cents, discount)
  const taxCents = percentOfCents(cents - discountCents, tax)
  return { subtotal: cents / 100, discount: discountCents / 100, tax: taxCents / 100, total: (cents - discountCents + taxCents) / 100, taxRate: Number(tax) }
}

// 0, or 0.1–100 with up to 2 decimals (the API's rule).
const GLOBAL_DISCOUNT = /^\d{1,3}(\.\d{1,2})?$/
export function validGlobalDiscount(value: string) {
  if (!GLOBAL_DISCOUNT.test(value)) return false
  const number = Number(value)
  return number === 0 || (number >= 0.1 && number <= 100)
}

// Document preview with the global discount, as the server applies it: base
// (after line discounts) × % rounded to cents, split over the lines by base
// (largest remainders), and the IVA of each line on what is left.
export function documentPreview(lines: Amounts[], globalPercent: number) {
  const bases = lines.map((line) => Math.round((line.subtotal - line.discount) * 100))
  const baseTotal = bases.reduce((total, base) => total + base, 0)
  const globalCents = percentOfCents(baseTotal, globalPercent)
  const shares = bases.map(() => 0)
  if (baseTotal > 0 && globalCents > 0) {
    // Exact proportions (integers): the remainders decide the extra cents.
    const raw = bases.map((base) => BigInt(globalCents) * BigInt(base))
    const total = BigInt(baseTotal)
    raw.forEach((value, index) => (shares[index] = Number(value / total)))
    let remaining = globalCents - shares.reduce((sum, share) => sum + share, 0)
    const order = raw
      .map((value, index) => ({ index, remainder: value % total }))
      .sort((a, b) => (b.remainder > a.remainder ? 1 : b.remainder < a.remainder ? -1 : a.index - b.index))
    for (const { index } of order) {
      if (remaining <= 0) break
      shares[index] += 1
      remaining -= 1
    }
  }
  const taxCents = lines.reduce((total, line, index) => total + percentOfCents(bases[index] - shares[index], line.taxRate), 0)
  const cents = (value: number) => (value / 100).toFixed(2)
  return {
    subtotal: cents(lines.reduce((total, line) => total + Math.round(line.subtotal * 100), 0)),
    discountTotal: cents(lines.reduce((total, line) => total + Math.round(line.discount * 100), 0)),
    globalDiscountPercent: String(globalPercent),
    globalDiscountAmount: cents(globalCents),
    taxTotal: cents(taxCents),
    total: cents(baseTotal - globalCents + taxCents),
  }
}
