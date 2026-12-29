import { useState } from 'react'
import { ApiError, describeError } from '../api/client'
import { Field, Notice } from './ui'
import { DISCOUNT_REQUEST_STATUS_LABEL, formatMoney, formatPercent, formatUnitCost, type DiscountRequest, type Quote } from '../lib/commerce'
import { formatDateTime, lineMaterial } from '../lib/format'
import { useSession } from '../session/session-context'
import { metres, priceWithoutTax, priceWithTax, MONEY_HINT, marginText } from '../lib/quoteDraft'

const REQUEST_PATH = { GLOBAL_DISCOUNT: 'discount-requests', MANUAL_PRICE: 'price-requests' } as const

// Sale VAT of a saved line, and a price of that line (without VAT) shown with it.
const lineRate = (quote: Quote, lineNo: number) => quote.lines.find((line) => line.lineNo === lineNo)?.taxRatePercent ?? '0'
const moneyWithTax = (quote: Quote, lineNo: number, price: string) => formatMoney(priceWithTax(price, lineRate(quote, lineNo)).replace(',', '.'))

// Open or answered requests of the quote to an administrator: global discount
// above the seller's limit and manual prices. The administrator the seller
// chose answers here (and may correct manual prices); the seller (or any
// administrator) can withdraw an open one.
export function DiscountRequests({ quote, onChanged, onConflict }: { quote: Quote; onChanged: () => void; onConflict: (message: string) => void }) {
  const pending = quote.discountRequests.filter((r) => r.status === 'PENDING')
  const answered = quote.discountRequests.filter((r) => r.status !== 'PENDING').slice(0, 5)
  if (pending.length === 0 && answered.length === 0) return null
  return (
    <section className={`card discount-requests${pending.length > 0 ? ' has-pending' : ''}`}>
      {pending.map((r) =>
        r.kind === 'MANUAL_PRICE' ? <ManualPriceRequest key={r.id} quote={quote} pending={r} onChanged={onChanged} onConflict={onConflict} /> : <GlobalDiscountRequest key={r.id} quote={quote} pending={r} onChanged={onChanged} onConflict={onConflict} />,
      )}
      {answered.length > 0 ? (
        <>
          <h2 className="subtitle">Historial de solicitudes</h2>
          <ul className="discount-history">
            {answered.map((r) => (
              <li key={r.id}>
                {r.kind === 'MANUAL_PRICE' ? 'Precio manual' : `Descuento global ${formatPercent(r.requestedPercent ?? 0)}`} · <strong>{DISCOUNT_REQUEST_STATUS_LABEL[r.status]}</strong>
                {r.status === 'CANCELLED' ? (r.replacedById ? ' (reemplazada por otra)' : '') : ` por ${r.approver.name}`}
                {r.resolvedAt ? ` · ${formatDateTime(r.resolvedAt)}` : ''}
                {r.kind === 'MANUAL_PRICE' && r.status === 'APPROVED'
                  ? (r.details?.lines ?? [])
                      .filter((item) => item.approvedUnitPrice && Number(item.approvedUnitPrice) !== Number(item.proposedUnitPrice))
                      .map((item) => ` · renglón ${item.lineNo}: ${moneyWithTax(quote, item.lineNo, item.proposedUnitPrice)} → ${moneyWithTax(quote, item.lineNo, item.approvedUnitPrice!)} con IVA`)
                      .join('')
                  : ''}
                {r.resolution ? ` · «${r.resolution}»` : ''}
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </section>
  )
}

// Shared actions of an open request: answer (chosen administrator) or withdraw.
function useRequestActions(quote: Quote, target: DiscountRequest, onChanged: () => void, onConflict: (message: string) => void) {
  const { request } = useSession()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const act = async (action: 'approve' | 'reject' | 'cancel', body: object = {}) => {
    setBusy(true)
    setError(null)
    try {
      await request(`/quotes/${encodeURIComponent(quote.id)}/${REQUEST_PATH[target.kind]}/${encodeURIComponent(target.id)}/${action}`, { method: 'POST', body })
      onChanged()
    } catch (err) {
      // Edited or answered meanwhile: the quote is shown again as it is now,
      // with this message above.
      if (err instanceof ApiError && err.status === 409) onConflict(describeError(err))
      else setError(describeError(err))
    } finally {
      setBusy(false)
    }
  }
  return { busy, error, act }
}

function ManualPriceRequest({ quote, pending, onChanged, onConflict }: { quote: Quote; pending: DiscountRequest; onChanged: () => void; onConflict: (message: string) => void }) {
  const { user } = useSession()
  const { busy, error, act } = useRequestActions(quote, pending, onChanged, onConflict)
  const items = pending.details?.lines ?? []
  // Prices are shown and approved WITH the line's sale VAT; the API keeps them without VAT.
  const rate = (lineNo: number) => lineRate(quote, lineNo)
  const withTax = (lineNo: number, price: string) => moneyWithTax(quote, lineNo, price)
  // Prices the administrator approves (prefilled with the proposed ones).
  const [prices, setPrices] = useState<Record<number, string>>(() => Object.fromEntries(items.map((item) => [item.lineNo, priceWithTax(item.proposedUnitPrice, rate(item.lineNo))])))
  const [rejecting, setRejecting] = useState<string | null>(null)
  const approver = user?.id === pending.approver.id
  const approvedPrice = (lineNo: number) => priceWithoutTax(prices[lineNo] ?? '', rate(lineNo))
  const validPrice = (lineNo: number) => approvedPrice(lineNo) !== null
  const valid = items.every((item) => validPrice(item.lineNo))
  const approve = () =>
    void act('approve', {
      lines: items
        .filter((item) => Number(approvedPrice(item.lineNo)) !== Number(item.proposedUnitPrice))
        .map((item) => ({ lineNo: item.lineNo, unitPrice: approvedPrice(item.lineNo) })),
    })

  return (
    <div className="discount-request manual-request">
      <p className="manual-request-banner">PRECIO MANUAL EN SOLICITUD · pendiente de autorización de {pending.approver.name}</p>
      <p>
        Pedida por <strong>{pending.requestedBy.name}</strong> · {formatDateTime(pending.createdAt)}
      </p>
      <p className="cell-sub">
        Mientras tanto la cotización no se convierte en orden ni se descarga en PDF. Si se cambia un precio manual o se envía otra solicitud, esta se cancela y
        se pierde su avance.
      </p>
      {pending.reason ? <p className="cell-sub">Nota: {pending.reason}</p> : null}
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>#</th><th>Material</th><th className="num">Perfiles</th><th className="num">Propuesto (con IVA)</th><th className="num">Habilitado (con IVA)</th><th className="num">Costo est.</th><th className="num">Margen</th><th>Justificación</th>
              {approver ? <th className="num">Precio aprobado (con IVA)</th> : null}
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.lineNo}>
                <td data-label="#">{item.lineNo}</td>
                <td data-label="Material">
                  {lineMaterial(quote.lines.find((line) => line.lineNo === item.lineNo && line.referenceCode === item.referenceCode) ?? item)} · {item.finishDescription ?? item.finishCode}
                  {item.lengthMeters ? <span className="cell-sub"> Piezas de {metres(Number(item.lengthMeters))} m (precios por perfil de 6 m)</span> : null}
                </td>
                <td className="num" data-label="Perfiles">{item.quantity}</td>
                <td className="num" data-label="Propuesto (con IVA)">
                  {withTax(item.lineNo, item.proposedUnitPrice)}
                  <span className="cell-sub"> sin IVA {formatMoney(item.proposedUnitPrice)}</span>
                </td>
                <td className="num" data-label="Habilitado (con IVA)">
                  {item.enabledUnitPrice ? (
                    <>
                      {withTax(item.lineNo, item.enabledUnitPrice)}
                      <span className="cell-sub"> sin IVA {formatMoney(item.enabledUnitPrice)}</span>
                    </>
                  ) : (
                    'Sin precio'
                  )}
                </td>
                <td className="num" data-label="Costo est.">{item.estimatedUnitCost ? formatUnitCost(item.estimatedUnitCost) : '—'}</td>
                <td className="num" data-label="Margen">{marginText(approver ? approvedPrice(item.lineNo) : item.proposedUnitPrice, item.estimatedUnitCost) ?? '—'}</td>
                <td data-label="Justificación">{item.priceReason}</td>
                {approver ? (
                  <td className="num" data-label="Precio aprobado (con IVA)">
                    <input
                      inputMode="decimal"
                      aria-label={`Precio aprobado con IVA del renglón ${item.lineNo}`}
                      value={prices[item.lineNo] ?? ''}
                      onChange={(e) => setPrices({ ...prices, [item.lineNo]: e.target.value })}
                    />
                    {validPrice(item.lineNo) ? null : <span className="field-error">{MONEY_HINT}</span>}
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {approver ? (
        rejecting !== null ? (
          <div className="form-grid">
            <Field label="Motivo del rechazo (opcional)">
              <input value={rejecting} maxLength={500} onChange={(e) => setRejecting(e.target.value)} />
            </Field>
            <div className="actions">
              <button type="button" className="button button-danger" disabled={busy} onClick={() => void act('reject', rejecting.trim() ? { resolution: rejecting.trim() } : {})}>
                Rechazar solicitud
              </button>
              <button type="button" className="text-button" disabled={busy} onClick={() => setRejecting(null)}>Volver</button>
            </div>
          </div>
        ) : (
          <div className="actions">
            <button type="button" className="button" disabled={busy || !valid} onClick={approve}>
              Aprobar precios
            </button>
            <button type="button" className="button button-secondary" disabled={busy} onClick={() => setRejecting('')}>Rechazar</button>
            <span className="cell-sub">Puedes corregir el precio antes de aprobar; queda registrado.</span>
          </div>
        )
      ) : (
        <div className="actions">
          <span className="cell-sub">Solo {pending.approver.name} puede aprobarla, corregirla o rechazarla.</span>
          <button type="button" className="text-button danger" disabled={busy} onClick={() => void act('cancel')}>Cancelar solicitud</button>
        </div>
      )}
      {error ? <Notice kind="error">{error}</Notice> : null}
    </div>
  )
}

function GlobalDiscountRequest({ quote, pending, onChanged, onConflict }: { quote: Quote; pending: DiscountRequest; onChanged: () => void; onConflict: (message: string) => void }) {
  const { user } = useSession()
  const { busy, error, act } = useRequestActions(quote, pending, onChanged, onConflict)
  const [rejecting, setRejecting] = useState<string | null>(null)
  const percent = pending.requestedPercent ?? '0'
  return (
    <>
      <h2 className="subtitle">Descuento global por autorizar</h2>
      {pending ? (
        <div className="discount-request">
          <p>
            <strong>{pending.requestedBy.name}</strong> pidió a <strong>{pending.approver.name}</strong> un descuento global de{' '}
            <strong className="discount-percent">{formatPercent(percent)}</strong> · {formatDateTime(pending.createdAt)}
          </p>
          {pending.reason ? <p className="cell-sub">Motivo: {pending.reason}</p> : null}
          {pending.projected ? (
            <p>
              Si se aprueba: descuento global −{formatMoney(pending.projected.globalDiscountAmount)} · IVA {formatMoney(pending.projected.taxTotal)} ·{' '}
              <strong>Total {formatMoney(pending.projected.total)}</strong> (hoy {formatMoney(quote.total)})
            </p>
          ) : null}
          {user?.id === pending.approver.id ? (
            rejecting !== null ? (
              <div className="form-grid">
                <Field label="Motivo del rechazo (opcional)">
                  <input value={rejecting} maxLength={500} onChange={(e) => setRejecting(e.target.value)} />
                </Field>
                <div className="actions">
                  <button type="button" className="button button-danger" disabled={busy} onClick={() => void act('reject', rejecting.trim() ? { resolution: rejecting.trim() } : {})}>
                    Rechazar solicitud
                  </button>
                  <button type="button" className="text-button" disabled={busy} onClick={() => setRejecting(null)}>Volver</button>
                </div>
              </div>
            ) : (
              <div className="actions">
                <button type="button" className="button" disabled={busy} onClick={() => void act('approve', { quoteUpdatedAt: quote.updatedAt })}>
                  Aprobar {formatPercent(percent)}
                </button>
                <button type="button" className="button button-secondary" disabled={busy} onClick={() => setRejecting('')}>Rechazar</button>
              </div>
            )
          ) : (
            <div className="actions">
              <span className="cell-sub">Solo {pending.approver.name} puede aprobarla o rechazarla. Mientras tanto la cotización no se convierte en orden.</span>
              <button type="button" className="text-button danger" disabled={busy} onClick={() => void act('cancel')}>Cancelar solicitud</button>
            </div>
          )}
        </div>
      ) : null}
      {error ? <Notice kind="error">{error}</Notice> : null}
    </>
  )
}
