// Preview of the server's purchase rule, in the order of the invoice (the
// server recomputes with decimals on save): discount = gross × % / 100; base =
// gross − discount; VAT = base × VAT % / 100; total = base + VAT; cost per
// profile = total ÷ profiles. Shared by the purchase form and the purchase
// loaded from Excel.

export const purchaseDecimal = (value: string) => value.trim().replace(',', '.')
export const PURCHASE_DECIMAL = /^\d{1,12}(\.\d{1,6})?$/

export interface PurchaseLineValues {
  quantity: string
  grossAmount: string
  discountPercent: string
  taxRatePercent: string
}

export function purchaseLineCost(line: PurchaseLineValues) {
  const quantity = Number(line.quantity)
  const gross = purchaseDecimal(line.grossAmount)
  const discount = purchaseDecimal(line.discountPercent || '0')
  const tax = purchaseDecimal(line.taxRatePercent)
  if (!Number.isInteger(quantity) || quantity < 1 || !PURCHASE_DECIMAL.test(gross) || !PURCHASE_DECIMAL.test(discount) || !PURCHASE_DECIMAL.test(tax)) return null
  const grossCents = Math.round(Number(gross) * 100)
  const discountCents = Math.round((grossCents * Number(discount)) / 100)
  const netCents = grossCents - discountCents
  const taxCents = Math.round((netCents * Number(tax)) / 100)
  const totalCents = netCents + taxCents
  return { gross: grossCents / 100, discount: discountCents / 100, net: netCents / 100, tax: taxCents / 100, total: totalCents / 100, unitCost: totalCents / 100 / quantity }
}
