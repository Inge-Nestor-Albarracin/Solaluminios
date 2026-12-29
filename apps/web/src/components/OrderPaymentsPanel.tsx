import { checkParts, newPart, payloadParts, wholeParts, type Part } from '../lib/paymentParts'
import { PaymentMethodSelect } from './PaymentMethodSelect'
import { PaymentParts } from './PaymentParts'
import { useRef, useState } from 'react'
import { ApiError, describeError } from '../api/client'
import {
  CONTADO_METHODS,
  ENTITY_UNKNOWN,
  PAYMENT_MEDIUM_LABEL,
  formatMoney,
  paidByHand,
  type OrderPayment,
  type PaymentMedium,
  type SalesOrder,
  type TransferEntity,
} from '../lib/commerce'
import { formatDateTime } from '../lib/format'
import { parseMoney } from '../lib/numbers'
import { useLoad } from '../lib/useLoad'
import { uuid } from '../lib/uuid'
import { useSession } from '../session/session-context'
import { Field, Kpi, Notice } from './ui'

// Payments of an order in one place: total, paid, balance and history. The
// user only types what was just received; the API adds it up and computes the
// balance. «Agregar abono» records a new payment (abono / cartera orders);
// «Editar» corrects one already recorded (never adds another payment).

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date())
const cents = (value: string) => {
  const text = parseMoney(value)
  return /^\d{1,12}(\.\d{1,2})?$/.test(text) ? Math.round(Number(text) * 100) : null
}
const asCents = (value: string) => Math.round(Number(value) * 100)
const dayLabel = (value: string) => {
  const [y, m, d] = value.split('-')
  return `${d}/${m}/${y}`
}
const FIELD_LABEL: Record<string, string> = { amount: 'Valor', medium: 'Método', transferEntityId: 'Cuenta', paidOn: 'Fecha', note: 'Observación' }
const describeValue = (field: string, value: string | null, entityNames: Map<string, string>) =>
  field === 'transferEntityId'
    ? value === null
      ? '(sin entidad)'
      : entityNames.get(value) ?? value
    : value === null || value === ''
    ? '(vacío)'
    : field === 'amount'
      ? formatMoney(value)
      : field === 'medium'
        ? PAYMENT_MEDIUM_LABEL[value as PaymentMedium] ?? value
        : field === 'paidOn'
          ? dayLabel(value)
          : `«${value}»`

interface Draft {
  amount: string
  paidOn: string
  medium: PaymentMedium
  // Transfer: id of the entity where it was received ('' = not chosen yet).
  entity: string
  note: string
}

export function OrderPaymentsPanel({ order, canRecord, onChanged }: { order: SalesOrder; canRecord: boolean; onChanged: () => void }) {
  const summary = order.paymentSummary
  const payments = order.payments ?? []
  const [adding, setAdding] = useState<Draft | null>(null)
  const [splitting, setSplitting] = useState(false)
  const [editing, setEditing] = useState<{ id: string; draft: Draft } | null>(null)
  const entities = useLoad<TransferEntity[]>(canRecord && summary ? '/transfer-entities' : null)
  if (!summary) return null
  // Names of the entities: the list plus the ones already saved on payments.
  const entityNames = new Map<string, string>([
    ...payments.flatMap((p) => (p.transferEntity ? [[p.transferEntity.id, p.transferEntity.name] as [string, string]] : [])),
    ...(entities.data ?? []).map((e) => [e.id, e.name] as [string, string]),
  ])

  const contado = order.paymentMethod !== null && CONTADO_METHODS.includes(order.paymentMethod)
  const collectedLater = order.paymentMethod === 'PARTIAL' || order.paymentMethod === 'CREDIT'
  const cancelled = order.status === 'CANCELLED'
  const balanceCents = asCents(summary.balance)
  // Its abonos are recorded only after putting it back to pending.
  const byHand = paidByHand(order)
  const canAdd = canRecord && collectedLater && !cancelled && balanceCents > 0 && !byHand
  // Returns: the net total is what the order is worth now; what was given
  // back to the customer (saldo a favor / reintegro) no longer counts as paid.
  const returnedCents = asCents(summary.returned ?? '0')
  const settledCents = asCents(summary.settled ?? '0')
  const creditCents = asCents(order.customerCredit ?? '0')
  // A contado payment: its split between methods may be corrected.
  const atSale = payments.filter((p) => p.atSale)
  const canSplit = canRecord && !cancelled && atSale.length > 0

  return (
    <section className="card order-payments">
      <div className="payments-head">
        <h2 className="subtitle">Pagos</h2>
        {canAdd && !adding ? (
          <button
            type="button"
            className="button"
            onClick={() => {
              setEditing(null)
              setSplitting(false)
              setAdding({ amount: '', paidOn: today(), medium: 'CASH', entity: '', note: '' })
            }}
          >
            Agregar abono
          </button>
        ) : null}
        {canSplit && !splitting ? (
          <button
            type="button"
            className="button button-secondary"
            onClick={() => {
              setEditing(null)
              setSplitting(true)
            }}
          >
            Corregir reparto
          </button>
        ) : null}
      </div>

      {contado && !summary.recorded ? (
        <Notice kind="info">
          Orden de pago total anterior al registro de pagos: se toma como pagada al vender, sin detalle de efectivo o transferencia.
        </Notice>
      ) : null}
      {byHand ? (
        <Notice kind="warning">
          La orden se marcó como pagada a mano y no tiene pagos registrados: no se sabe cuánto pagó el cliente y no recibe devoluciones.
          {canRecord && !cancelled ? ' Pulsa «Volver a pendiente» y registra lo recibido en «Agregar abono».' : ''}
        </Notice>
      ) : null}

      {contado && !summary.recorded ? null : (
        <div className="kpis kpis-money">
          <Kpi label="Total de la orden" value={formatMoney(summary.total)} hint={returnedCents > 0 ? `Devuelto ${formatMoney(returnedCents / 100)}` : undefined} />
          {returnedCents > 0 ? <Kpi label="Total neto" value={formatMoney(summary.net)} hint="Después de devoluciones" /> : null}
          <Kpi
            label={contado ? 'Pagado' : 'Total abonado'}
            value={formatMoney(summary.paid)}
            hint={`${payments.length} ${payments.length === 1 ? 'pago' : 'pagos'}${settledCents > 0 ? ` · ${formatMoney(settledCents / 100)} devueltos al cliente` : ''}`}
          />
          <Kpi
            label="Saldo pendiente"
            value={formatMoney(summary.balance)}
            hint={summary.complete ? 'Pago completo' : byHand ? 'Marcada pagada a mano' : 'Por pagar'}
            dark={!summary.complete && !byHand}
          />
        </div>
      )}
      {summary.complete ? <p className="payment-complete"><span className="badge badge-paid">Pago completo</span></p> : null}
      {canRecord && creditCents > 0 ? (
        <p className="cell-sub">
          El cliente tiene <strong>{formatMoney(creditCents / 100)}</strong> de saldo a favor (de devoluciones)
          {canAdd ? ': puedes usarlo en «Agregar abono» con el método «Saldo a favor».' : '.'}
        </p>
      ) : null}

      {adding ? (
        <PaymentForm
          key="new"
          title="Agregar abono"
          order={order}
          initial={adding}
          entities={entities.data ?? (entities.error ? [] : null)}
          room={balanceCents}
          credit={creditCents}
          lockAmount={false}
          onCancel={() => setAdding(null)}
          onSaved={() => {
            setAdding(null)
            onChanged()
          }}
        />
      ) : null}

      {splitting ? (
        <SplitForm
          order={order}
          atSale={atSale}
          entities={entities.data ?? (entities.error ? [] : null)}
          credit={creditCents + atSale.reduce((t, p) => t + (p.medium === 'CREDIT_BALANCE' ? asCents(p.amount) : 0), 0)}
          onCancel={() => setSplitting(false)}
          onSaved={() => {
            setSplitting(false)
            onChanged()
          }}
        />
      ) : null}

      {payments.length > 0 ? (
        <div className="table-wrap">
          <table className="payments-table">
            <thead>
              <tr>
                <th>Fecha</th>
                <th>Método</th>
                <th className="num">Valor</th>
                <th>Observación</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {payments.map((payment) =>
                editing?.id === payment.id ? (
                  <tr key={payment.id}>
                    <td colSpan={5}>
                      <PaymentForm
                        key={payment.id}
                        title={`Editar ${payment.atSale ? 'pago total' : 'abono'} del ${dayLabel(payment.paidOn)}`}
                        order={order}
                        payment={payment}
                        initial={editing.draft}
                        entities={entities.data ?? (entities.error ? [] : null)}
                        room={balanceCents + asCents(payment.amount)}
                        credit={creditCents + (payment.medium === 'CREDIT_BALANCE' ? asCents(payment.amount) : 0)}
                        lockAmount={payment.atSale}
                        onCancel={() => setEditing(null)}
                        onSaved={() => {
                          setEditing(null)
                          onChanged()
                        }}
                      />
                    </td>
                  </tr>
                ) : (
                  <tr key={payment.id}>
                    <td data-label="Fecha">
                      {dayLabel(payment.paidOn)}
                      {payment.atSale ? <small className="cell-sub">Pago total, al vender</small> : null}
                      {payment.medium === 'CREDIT_BALANCE' ? <small className="cell-sub">De devoluciones anteriores</small> : null}
                    </td>
                    <td data-label="Método">
                      {payment.medium === 'TRANSFER' ? payment.transferEntity?.name ?? ENTITY_UNKNOWN : PAYMENT_MEDIUM_LABEL[payment.medium]}
                      {payment.medium === 'TRANSFER' ? <small className="cell-sub">{PAYMENT_MEDIUM_LABEL.TRANSFER}</small> : null}
                    </td>
                    <td className="num" data-label="Valor">{formatMoney(payment.amount)}</td>
                    <td data-label="Observación">
                      {payment.note ?? <span className="cell-sub">—</span>}
                      {payment.createdBy ? <small className="cell-sub">Registró {payment.createdBy.name} · {formatDateTime(payment.createdAt)}</small> : null}
                      {payment.changes.map((change, index) => (
                        <small key={index} className="cell-sub payment-change">
                          Corregido {formatDateTime(change.at)}
                          {change.by ? ` por ${change.by.name}` : ''}:{' '}
                          {Object.entries(change.changed)
                            .map(([field, values]) => `${FIELD_LABEL[field] ?? field} ${describeValue(field, values.from, entityNames)} → ${describeValue(field, values.to, entityNames)}`)
                            .join(' · ')}
                        </small>
                      ))}
                    </td>
                    <td className="num">
                      {canRecord && !cancelled ? (
                        <button
                          type="button"
                          className="text-button"
                          onClick={() => {
                            setAdding(null)
                            setSplitting(false)
                            setEditing({
                              id: payment.id,
                              draft: {
                                amount: String(Number(payment.amount)),
                                paidOn: payment.paidOn,
                                medium: payment.medium,
                                entity: payment.transferEntity?.id ?? '',
                                note: payment.note ?? '',
                              },
                            })
                          }}
                        >
                          Editar
                        </button>
                      ) : null}
                    </td>
                  </tr>
                ),
              )}
            </tbody>
          </table>
        </div>
      ) : collectedLater && !byHand ? (
        <p className="cell-sub">Todavía no hay abonos registrados.</p>
      ) : null}
    </section>
  )
}

// How a contado payment was split between methods: every part at once, always
// adding up to what was paid at the sale.
function SplitForm({ order, atSale, entities, credit, onCancel, onSaved }: {
  order: SalesOrder
  atSale: OrderPayment[]
  entities: TransferEntity[] | null
  credit: number
  onCancel: () => void
  onSaved: () => void
}) {
  const { request } = useSession()
  const total = atSale.reduce((t, p) => t + asCents(p.amount), 0)
  const [parts, setParts] = useState<Part[]>(() =>
    atSale.map((p) => ({ medium: p.medium, amount: p.amount.replace('.', ','), ...(p.transferEntity ? { transferEntityId: p.transferEntity.id } : {}) })),
  )
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const whole = wholeParts(parts, total, true)
  const { problem } = checkParts(whole, total, true, credit)
  const save = async () => {
    if (busy || problem) return
    setBusy(true)
    setError(null)
    try {
      // The same split sent again changes nothing: a retry is safe.
      await request(`/sales-orders/${encodeURIComponent(order.id)}/payments/split`, { method: 'POST', body: { parts: payloadParts(whole) } })
      onSaved()
    } catch (err) {
      setError(describeError(err))
      setBusy(false)
    }
  }
  return (
    <div className="payment-form" role="group" aria-label="Corregir reparto">
      <p>
        <strong>Corregir reparto del pago total</strong>
      </p>
      <p className="field-hint">Escribe cómo pagó de verdad el cliente. Debe sumar {formatMoney(total / 100)}; queda registrado quién lo cambió.</p>
      <PaymentParts parts={parts} due={total} exact credit={credit} entities={entities} busy={busy} onChange={(next) => { setError(null); setParts(next) }} />
      {error ? <Notice kind="error">{error}</Notice> : null}
      <div className="actions">
        <button type="button" className="button" disabled={busy || problem !== null} onClick={() => void save()}>{busy ? 'Guardando…' : 'Guardar reparto'}</button>
        <button type="button" className="text-button" disabled={busy} onClick={onCancel}>Cancelar</button>
        {problem && !busy ? <span className="cell-sub save-blocker">Para guardar: {problem}</span> : null}
      </div>
    </div>
  )
}

// New abono or correction of a payment. `room`: the most this payment may be
// (the balance, plus its own current amount when editing). `credit`: the
// customer's saldo a favor available to this payment.
function PaymentForm({
  title,
  order,
  payment,
  initial,
  entities,
  room,
  credit,
  lockAmount,
  onCancel,
  onSaved,
}: {
  title: string
  order: SalesOrder
  payment?: OrderPayment
  initial: Draft
  entities: TransferEntity[] | null
  room: number
  credit: number
  lockAmount: boolean
  onCancel: () => void
  onSaved: () => void
}) {
  const { request } = useSession()
  const [parts, setParts] = useState([newPart()])
  const [draft, setDraft] = useState<Draft>(initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const key = useRef<string | null>(null)
  const inFlight = useRef(false)

  // A transfer recorded before the entity was asked may stay «Sin
  // especificar» while it remains a transfer; any other transfer needs one.
  const unknownAllowed = payment?.medium === 'TRANSFER' && !payment.transferEntity
  const amountCents = cents(draft.amount)
  const after = amountCents === null ? null : room - amountCents
  const problem = !payment
    ? checkParts(parts, room, false, credit).problem ?? (!draft.paidOn || draft.paidOn > today() ? 'revisa la fecha del pago' : null)
    : amountCents === null
      ? 'escribe el valor recibido'
      : amountCents <= 0
        ? 'el valor debe ser mayor que cero'
        : amountCents > room
          ? `el valor supera el saldo (${formatMoney(room / 100)})`
          : draft.medium === 'CREDIT_BALANCE' && amountCents > credit
            ? credit > 0
              ? `el cliente tiene ${formatMoney(credit / 100)} de saldo a favor`
              : 'el cliente no tiene saldo a favor'
          : draft.medium === 'TRANSFER' && !draft.entity && !unknownAllowed
            ? 'elige la cuenta que recibió la transferencia'
          : !draft.paidOn
            ? 'elige la fecha del pago'
            : draft.paidOn > today()
              ? 'la fecha no puede ser posterior a hoy'
              : null

  const change = (patch: Partial<Draft>) => {
    // Different data is a different abono: new key. A retry keeps the key.
    key.current = null
    setError(null)
    setDraft((current) => ({ ...current, ...patch }))
  }

  const save = async () => {
    if (inFlight.current || problem) return
    inFlight.current = true
    setBusy(true)
    setError(null)
    const amount = parseMoney(draft.amount)
    try {
      if (payment) {
        const body: Record<string, string | null> = {}
        if (!lockAmount && cents(amount) !== Math.round(Number(payment.amount) * 100)) body.amount = amount
        if (draft.medium !== payment.medium) body.medium = draft.medium
        if (draft.medium === 'TRANSFER' && draft.entity && draft.entity !== (payment.transferEntity?.id ?? '')) body.transferEntityId = draft.entity
        if (draft.paidOn !== payment.paidOn) body.paidOn = draft.paidOn
        if (draft.note.trim() !== (payment.note ?? '')) body.note = draft.note.trim() || null
        if (Object.keys(body).length > 0) {
          await request(`/sales-orders/${encodeURIComponent(order.id)}/payments/${encodeURIComponent(payment.id)}`, { method: 'PATCH', body })
        }
      } else {
        const [first, ...additionalParts] = payloadParts(parts)
        key.current ??= uuid()
        await request(`/sales-orders/${encodeURIComponent(order.id)}/payments`, {
          method: 'POST',
          body: {
            operationKey: key.current,
            ...first,
            additionalParts,
            paidOn: draft.paidOn,
            ...(draft.note.trim() ? { note: draft.note.trim() } : {}),
          },
        })
      }
      onSaved()
    } catch (err) {
      // Lost answer: keep the key, the retry returns the same abono.
      if (!(err instanceof ApiError && (err.status === 0 || err.status >= 500))) key.current = null
      setError(describeError(err))
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  return (
    <div className="payment-form" role="group" aria-label={title}>
      <p>
        <strong>{title}</strong>
      </p>
      {!payment && (
        <PaymentParts parts={parts} due={room} exact={false} credit={credit} entities={entities} busy={busy}
          onChange={(next) => { key.current = null; setError(null); setParts(next) }} />
      )}
      <div className="form-grid">
        <Field label="Fecha del pago">
          <input type="date" value={draft.paidOn} max={today()} disabled={busy} onChange={(e) => change({ paidOn: e.target.value })} />
        </Field>
        {payment && <>
        <Field label="Valor correcto de este pago" hint={lockAmount
          ? 'El valor de un pago total no se cambia: suma el total de la orden. Si se repartió mal entre métodos, usa «Corregir reparto».'
          : `Reemplaza el valor anterior (no se suma como otro pago). Máximo: ${formatMoney(room / 100)}.`}>
          <input inputMode="decimal" autoFocus={!lockAmount} value={draft.amount} disabled={busy || lockAmount} onChange={(e) => change({ amount: e.target.value })} />
        </Field>
        <Field label="Método de pago">
          <PaymentMethodSelect medium={draft.medium} entity={draft.entity} entities={entities} saved={payment.transferEntity}
            credit={credit > 0 || draft.medium === 'CREDIT_BALANCE'} disabled={busy} onChange={(medium, entity) => change({ medium, entity })} />
        </Field>
        </>}
        <Field label="Observación (opcional)">
          <input value={draft.note} maxLength={300} disabled={busy} onChange={(e) => change({ note: e.target.value })} />
        </Field>
      </div>
      {payment && after !== null && after >= 0 && !lockAmount ? (
        <p className="cell-sub" aria-live="polite">
          Saldo pendiente después de guardar: <strong>{formatMoney(after / 100)}</strong>
          {after === 0 ? ' · la orden queda pagada' : ''}
        </p>
      ) : null}
      {error ? <Notice kind="error">{error}</Notice> : null}
      <div className="actions">
        <button type="button" className="button" disabled={busy || problem !== null} onClick={() => void save()}>
          {busy ? 'Guardando…' : payment ? 'Guardar corrección' : 'Guardar abono'}
        </button>
        <button type="button" className="text-button" disabled={busy} onClick={onCancel}>
          Cancelar
        </button>
        {problem && !busy ? <span className="cell-sub save-blocker">Para guardar: {problem}</span> : null}
      </div>
    </div>
  )
}
