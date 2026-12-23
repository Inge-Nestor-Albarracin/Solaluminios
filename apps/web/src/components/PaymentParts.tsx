import { formatMoney, type TransferEntity } from '../lib/commerce'
import { checkParts, newPart, wholeParts, type Part } from '../lib/paymentParts'
import { PaymentMethodSelect } from './PaymentMethodSelect'
import { Field } from './ui'

export function PaymentParts({ parts, onChange, due, exact, entities, busy, credit = 0 }: {
  parts: Part[]
  onChange: (parts: Part[]) => void
  due: number
  exact: boolean
  entities: TransferEntity[] | null
  busy: boolean
  credit?: number
}) {
  const single = exact && parts.length === 1
  const { amounts, total, remaining, problem } = checkParts(wholeParts(parts, due, exact), due, exact, credit)
  return (
    <div className="payment-split">
      {parts.map((part, i) => {
        const update = (next: Part) => onChange(parts.map((p, j) => j === i ? next : p))
        const fill = remaining + amounts[i]
        return (
          <div key={i} className="form-grid payment-part">
            <Field label={parts.length > 1 ? `Método de pago ${i + 1}` : 'Método de pago'}>
              <PaymentMethodSelect medium={part.medium} entity={part.transferEntityId ?? ''} entities={entities} credit={credit > 0} disabled={busy}
                onChange={(medium, entity) => update({ amount: part.amount, medium, ...(entity ? { transferEntityId: entity } : {}) })} />
            </Field>
            {single ? null : <Field label="Valor recibido">
              <input inputMode="decimal" placeholder="0" disabled={busy} value={part.amount} onChange={(e) => update({ ...part, amount: e.target.value })} />
              {fill > 0 && remaining !== 0 && <button type="button" className="text-button" disabled={busy} onClick={() => update({ ...part, amount: (fill / 100).toFixed(2).replace('.', ',') })}>
                Completar con {formatMoney(fill / 100)}
              </button>}
            </Field>}
            {parts.length > 1 && <button type="button" disabled={busy} className="text-button danger" onClick={() => onChange(parts.filter((_, j) => j !== i))}>Quitar método</button>}
          </div>
        )
      })}
      {parts.length < 10 && <button className="text-button" type="button" disabled={busy} onClick={() => onChange([...(single ? [{ ...parts[0], amount: '' }] : parts), newPart()])}>+ Agregar otro método de pago</button>}
      <p aria-live="polite" className={`split-status${!problem && !remaining ? ' done' : ''}`}>
        Recibido: <strong>{formatMoney(total / 100)}</strong> · {remaining < 0 ? 'Exceso' : exact ? 'Falta distribuir' : 'Saldo pendiente'}: <strong>{formatMoney(Math.abs(remaining) / 100)}</strong>
      </p>
    </div>
  )
}
