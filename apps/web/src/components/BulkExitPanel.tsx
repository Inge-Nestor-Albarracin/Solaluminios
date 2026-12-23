import { useRef, useState, type FormEvent } from 'react'
import { ApiError, describeError } from '../api/client'
import type { Bundle } from '../api/types'
import { uuid } from '../lib/uuid'
import { useUnsavedWork } from '../pwa/workGuard'
import { useSession } from '../session/session-context'
import { Field, Notice } from './ui'

const MAX_EXIT = 1000

interface Problem {
  epc: string
  message: string
}

// «Salida masiva» (administrator): the closed bundles read are gone for good,
// e.g. sold before the system was in use. All or none, with one reason; each
// keeps its history. It is not a sale.
export function BulkExitPanel({ bundles, onExited }: { bundles: Bundle[]; onExited: (bundles: Bundle[]) => void }) {
  const { request } = useSession()
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [confirming, setConfirming] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [problems, setProblems] = useState<Problem[]>([])
  const [done, setDone] = useState<string | null>(null)
  // What was sent and is still unanswered: the retry repeats exactly it.
  const sent = useRef<{ operationKey: string; bundleIds: string[]; profiles: number; reason: string } | null>(null)
  const [uncertain, setUncertain] = useState(false)
  const inFlight = useRef(false)
  useUnsavedWork(open && (reason.trim() || confirming) ? 'Salida de paquetes sin confirmar' : null)

  const selected = bundles.filter((bundle) => bundle.quantity > 0)
  const profiles = selected.reduce((total, bundle) => total + bundle.quantity, 0)
  const empty = bundles.length - selected.length
  const n = (value: number) => value.toLocaleString('es-CO')
  const count = `${n(selected.length)} ${selected.length === 1 ? 'paquete completo' : 'paquetes completos'}`

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (selected.length === 0 || selected.length > MAX_EXIT || !reason.trim()) return
    if (!confirming) return setConfirming(true)
    if (inFlight.current) return
    inFlight.current = true
    sent.current ??= { operationKey: uuid(), bundleIds: selected.map((bundle) => bundle.id), profiles, reason: reason.trim() }
    setPending(true)
    setError(null)
    setProblems([])
    try {
      const { data } = await request<{ count: number; profiles: number; bundles: Bundle[] }>('/inventory/bundles/exit', { method: 'POST', body: sent.current })
      sent.current = null
      setUncertain(false)
      setDone(`Salida registrada: ${n(data.count)} ${data.count === 1 ? 'paquete' : 'paquetes'}, ${n(data.profiles)} perfiles.`)
      setConfirming(false)
      setReason('')
      setOpen(false)
      onExited(data.bundles)
    } catch (err) {
      const status = err instanceof ApiError ? err.status : 0
      const retryable = err instanceof ApiError && (err.data as { retryable?: boolean } | null)?.retryable === true
      if (!retryable && (status === 0 || status >= 500)) {
        setUncertain(true)
        setError('No llegó una respuesta clara: la salida pudo haberse registrado. Vuelve a pulsar «Confirmar salida»; no se descuenta dos veces.')
      } else {
        sent.current = null
        setUncertain(false)
        const listed = (err instanceof ApiError ? (err.data as { problems?: Problem[] } | null)?.problems : undefined) ?? []
        setProblems(listed)
        setError(listed.length > 0 ? 'No salió ningún paquete. Quita de la lista los que tienen problema y vuelve a intentarlo:' : describeError(err))
        if (!retryable) setConfirming(false)
      }
    } finally {
      inFlight.current = false
      setPending(false)
    }
  }

  return (
    <section className="card bulk-transfer" aria-label="Salida masiva">
      <div className="bulk-transfer-head">
        <div>
          <h2 className="subtitle">Salida masiva</h2>
          <p className="muted">Para paquetes que ya no están, por ejemplo vendidos antes de usar el sistema. Descuenta el inventario; no crea una venta.</p>
        </div>
        {open ? (
          <button type="button" className="text-button" disabled={pending || uncertain} onClick={() => { setOpen(false); setConfirming(false); setError(null); setProblems([]) }}>
            Cerrar
          </button>
        ) : (
          <button type="button" className="button button-secondary" onClick={() => { setOpen(true); setDone(null) }}>
            Dar salida
          </button>
        )}
      </div>
      {done ? <Notice kind="success">{done}</Notice> : null}
      {open ? (
        <form className="form-grid" onSubmit={submit}>
          <Field label="Motivo de la salida" hint="Obligatorio. Queda en la historia de cada paquete.">
            <input
              type="text"
              maxLength={500}
              required
              disabled={pending || confirming}
              value={reason}
              placeholder="Ej. Vendido antes de usar el sistema, factura 1234"
              onChange={(e) => setReason(e.target.value)}
            />
          </Field>
          <div className="field-wide bulk-transfer-count">
            <strong>{n(selected.length)}</strong> {selected.length === 1 ? 'paquete' : 'paquetes'} · <strong>{n(profiles)}</strong> perfiles
            {empty > 0 ? <small> · {empty} agotado(s) no se incluyen</small> : null}
          </div>
          {selected.length > MAX_EXIT ? (
            <div className="field-wide">
              <Notice kind="warning">Máximo {n(MAX_EXIT)} paquetes por salida. Quita algunos de la lista o hazlo en dos veces.</Notice>
            </div>
          ) : null}
          {error ? (
            <div className="field-wide">
              <Notice kind="error">
                {error}
                {problems.length > 0 ? (
                  <ul className="bulk-transfer-problems">
                    {problems.map((problem) => (
                      <li key={problem.epc}>
                        <span className="mono">{problem.epc}</span>: {problem.message}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </Notice>
            </div>
          ) : null}
          <div className="field-wide">
            {confirming ? (
              <div className="confirm" role="alertdialog" aria-label="Confirmar salida">
                <div>
                  Saldrán del inventario <strong>{count}</strong> ({n(profiles)} perfiles). Motivo: {reason.trim()}. No cuenta como venta ni comisión. Si alguno ya está en una orden o un
                  despacho del sistema, no lo saques aquí: se descontaría dos veces.
                </div>
                <div className="actions">
                  <button type="submit" className="button button-danger" disabled={pending}>
                    {pending ? 'Registrando…' : 'Confirmar salida'}
                  </button>
                  <button type="button" className="button button-secondary" disabled={pending || uncertain} onClick={() => setConfirming(false)}>
                    Volver
                  </button>
                </div>
              </div>
            ) : (
              <button type="submit" className="button" disabled={selected.length === 0 || selected.length > MAX_EXIT || !reason.trim()}>
                Revisar salida
              </button>
            )}
          </div>
        </form>
      ) : null}
    </section>
  )
}
