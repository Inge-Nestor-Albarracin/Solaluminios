import { ENTITY_PLACEHOLDER, PAYMENT_MEDIUM_LABEL, formatMoney, type PaymentMedium, type TransferEntity } from '../lib/commerce'
import { checkParts, newPart, type Part } from '../lib/paymentParts'
import { Field } from './ui'

export function PaymentParts({ parts, onChange, due, exact, entities, busy, credit = 0 }: {
  parts: Part[]
  onChange: (parts: Part[]) => void
  due: number
  exact: boolean
  entities: TransferEntity[]
  busy: boolean
  credit?: number
}) {
  const { amounts, total, remaining, problem } = checkParts(parts, due, exact, credit)
  return (
    <div className="payment-split">
      {parts.map((part, i) => {
        const update = (next: Part) => onChange(parts.map((p, j) => j === i ? next : p))
        const fill = remaining + amounts[i]
        return (
          <div key={i} className="form-grid payment-part">
            <Field label={`Medio ${i + 1}`}>
              <select disabled={busy} value={part.medium} onChange={(e) => update({ amount: part.amount, medium: e.target.value as PaymentMedium })}>
                {(Object.keys(PAYMENT_MEDIUM_LABEL) as PaymentMedium[]).filter((m) => m !== 'CREDIT_BALANCE' || credit > 0).map((m) =>
                  <option key={m} value={m}>{PAYMENT_MEDIUM_LABEL[m]}</option>)}
              </select>
            </Field>
            {part.medium === 'TRANSFER' ? (
              <Field label="Cuenta que recibió el dinero">
                <select disabled={busy} value={part.transferEntityId ?? ''} onChange={(e) => update({ ...part, transferEntityId: e.target.value })}>
                  <option value="">{ENTITY_PLACEHOLDER}</option>
                  {entities.map((entity) => <option key={entity.id} value={entity.id}>{entity.name}</option>)}
                </select>
              </Field>
            ) : null}
            <Field label="Valor recibido">
              <input inputMode="decimal" placeholder="0" disabled={busy} value={part.amount} onChange={(e) => update({ ...part, amount: e.target.value })} />
              {fill > 0 && remaining !== 0 && <button type="button" className="text-button" disabled={busy} onClick={() => update({ ...part, amount: (fill / 100).toFixed(2).replace('.', ',') })}>
                Completar con {formatMoney(fill / 100)}
              </button>}
            </Field>
            {parts.length > 1 && <button type="button" disabled={busy} className="text-button danger" onClick={() => onChange(parts.filter((_, j) => j !== i))}>Quitar medio</button>}
          </div>
        )
      })}
      {parts.length < 10 && <button className="text-button" type="button" disabled={busy} onClick={() => onChange([...parts, newPart()])}>+ Agregar medio de pago</button>}
      <p aria-live="polite" className={`split-status${!problem && !remaining ? ' done' : ''}`}>
        Recibido: <strong>{formatMoney(total / 100)}</strong> · {remaining < 0 ? 'Exceso' : exact ? 'Falta distribuir' : 'Saldo pendiente'}: <strong>{formatMoney(Math.abs(remaining) / 100)}</strong>
      </p>
    </div>
  )
}
