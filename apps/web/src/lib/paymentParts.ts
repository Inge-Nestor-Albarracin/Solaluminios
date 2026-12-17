import type { PaymentMedium } from './commerce'
import { parseMoney } from './numbers'

export interface Part {
  medium: PaymentMedium
  amount: string
  transferEntityId?: string
}

export const newPart = (): Part => ({ medium: 'CASH', amount: '' })

export function checkParts(parts: Part[], due: number, exact: boolean, credit = 0) {
  const amounts = parts.map((p) => {
    const text = parseMoney(p.amount)
    return /^\d{1,12}(\.\d{1,2})?$/.test(text) ? Math.round(Number(text) * 100) : 0
  })
  const total = amounts.reduce((sum, n) => sum + n, 0)
  const used = parts.reduce((sum, p, i) => sum + (p.medium === 'CREDIT_BALANCE' ? amounts[i] : 0), 0)
  const remaining = due - total
  const problem = amounts.includes(0) ? 'escribe un valor mayor que cero en cada medio'
    : parts.some((p) => p.medium === 'TRANSFER' && !p.transferEntityId) ? 'elige una cuenta por transferencia'
    : used > credit ? 'el saldo a favor disponible no alcanza'
    : remaining < 0 ? 'los pagos superan el saldo'
    : exact && remaining > 0 ? 'completa el total de contado' : null
  return { amounts, total, remaining, problem }
}

export const payloadParts = (parts: Part[]) => parts.map((p) => ({ ...p, amount: parseMoney(p.amount) }))
