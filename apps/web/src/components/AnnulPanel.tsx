import { useRef, useState, type FormEvent } from 'react'
import { ApiError, describeError } from '../api/client'
import type { Bundle } from '../api/types'
import { useUnsavedWork } from '../pwa/workGuard'
import { useSession } from '../session/session-context'
import { MAX_TRANSFER } from './BulkTransferPanel'
import { Field, Notice } from './ui'

interface AnnulResult {
  annulled: number
  alreadyAnnulled: number
  returnedToChipless?: number
  bundles: { id: string; epc: string }[]
}

interface Problem {
  epc: string
  message: string
}

// «Anular registro» (docs/bitacora.md#anular-registro), administrator only: bundles
// registered by mistake (chips read from a pocket) are deleted with their
// registration, all or none, and their chips are free again. Only a bundle
// with nothing but its registration is annulled; the API says why not.
// `embedded`: inside the tab of one bundle (always open, no card).
export function AnnulPanel({
  bundles,
  onAnnulled,
  embedded = false,
}: {
  bundles: Pick<Bundle, 'id' | 'epc' | 'quantity'>[]
  onAnnulled: (ids: string[], message: string) => void
  embedded?: boolean
}) {
  const { request } = useSession()
  const [open, setOpen] = useState(embedded)
  const [reason, setReason] = useState('')
  const [confirming, setConfirming] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [problems, setProblems] = useState<Problem[]>([])
  const [done, setDone] = useState<string | null>(null)
  const inFlight = useRef(false)
  useUnsavedWork(open && (reason.trim() || confirming) ? 'Anulación de registro sin confirmar' : null)

  const tooMany = bundles.length > MAX_TRANSFER
  const valid = bundles.length > 0 && !tooMany && reason.trim() !== ''
  const profiles = bundles.reduce((total, bundle) => total + bundle.quantity, 0)
  const many = bundles.length !== 1

  const edit = (apply: () => void) => {
    apply()
    setConfirming(false)
    setDone(null)
    setError(null)
    setProblems([])
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!valid) return
    if (!confirming) return setConfirming(true)
    if (inFlight.current) return
    inFlight.current = true
    setPending(true)
    setError(null)
    setProblems([])
    try {
      const ids = bundles.map((bundle) => bundle.id)
      const { data } = await request<AnnulResult>('/inventory/bundles/annul', { method: 'POST', body: { bundleIds: ids, reason: reason.trim() } })
      const message =
        data.annulled === 0
          ? 'Ese registro ya estaba anulado; no se cambió nada.'
          : `Anulado el registro de ${data.annulled} ${data.annulled === 1 ? 'paquete' : 'paquetes'}. ${data.annulled === 1 ? 'Su chip quedó libre' : 'Sus chips quedaron libres'} para registrarse bien.` +
            (data.returnedToChipless ? ` ${data.returnedToChipless} ${data.returnedToChipless === 1 ? 'perfil volvió' : 'perfiles volvieron'} al inventario sin chip.` : '') +
            (data.alreadyAnnulled > 0 ? ` ${data.alreadyAnnulled} ya estaban anulados.` : '')
      setDone(message)
      setConfirming(false)
      setReason('')
      onAnnulled(ids, message)
    } catch (err) {
      const status = err instanceof ApiError ? err.status : 0
      const listed = (err instanceof ApiError ? (err.data as { problems?: Problem[] } | null)?.problems : undefined) ?? []
      setProblems(listed)
      setError(
        status === 0 || status >= 500
          ? 'No se recibió una respuesta clara del servidor: la anulación pudo haberse hecho. Vuelve a pulsar «Confirmar anulación»; si ya se hizo, te lo dirá.'
          : listed.length > 0
            ? 'No se anuló ningún paquete. Quita de la lista los que tienen problema y vuelve a intentarlo:'
            : describeError(err),
      )
      if (status !== 0 && status < 500) setConfirming(false)
    } finally {
      inFlight.current = false
      setPending(false)
    }
  }

  if (!open) {
    return (
      <section className="card bulk-transfer" aria-label="Anular registro de los paquetes leídos">
        <div className="bulk-transfer-head">
          <div>
            <h2 className="subtitle">Anular registro de los paquetes leídos</h2>
            <p className="muted">Solo si se registraron por error, por ejemplo chips que estaban en un bolsillo. Se borran y sus chips quedan libres.</p>
          </div>
          <button type="button" className="button button-secondary" onClick={() => setOpen(true)}>
            Anular registro
          </button>
        </div>
        {done ? <Notice kind="success">{done}</Notice> : null}
      </section>
    )
  }

  const form = (
    <form className="form-grid" onSubmit={submit}>
      <div className="field-wide">
        <Notice kind="warning">
          Anular borra {many ? 'los paquetes' : 'el paquete'} del inventario como si nunca se {many ? 'hubieran' : 'hubiera'} registrado. Úsalo solo para
          registros hechos por error. Solo se anula un paquete al que no le ha pasado nada más desde su registro; queda constancia en la
          auditoría con el motivo. Los perfiles que venían del inventario sin chip vuelven a él.
        </Notice>
      </div>
      <Field label="Motivo de la anulación">
        <input type="text" maxLength={500} required disabled={pending} value={reason} placeholder="Ej.: chips leídos por error, estaban en el bolsillo" onChange={(e) => edit(() => setReason(e.target.value))} />
      </Field>
      <div className="field-wide bulk-transfer-count">
        <strong>{bundles.length}</strong> {many ? 'paquetes' : 'paquete'} · <strong>{profiles.toLocaleString('es-CO')}</strong> perfiles
      </div>
      {tooMany ? (
        <div className="field-wide">
          <Notice kind="warning">Máximo {MAX_TRANSFER} paquetes por anulación. Quita algunos de la lista o hazlo en dos veces.</Notice>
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
      {done && !embedded ? (
        <div className="field-wide">
          <Notice kind="success">{done}</Notice>
        </div>
      ) : null}
      <div className="field-wide">
        {confirming ? (
          <div className="confirm" role="alertdialog" aria-label="Confirmar anulación">
            <div>
              Se {many ? 'borrarán' : 'borrará'} <strong>{bundles.length}</strong> {many ? 'paquetes' : 'paquete'} ({profiles.toLocaleString('es-CO')} perfiles) y{' '}
              {many ? 'sus registros' : 'su registro'}. Motivo: {reason.trim()}. No se puede deshacer: para volver a tenerlos hay que registrarlos de nuevo.
            </div>
            <div className="actions">
              <button type="submit" className="button button-danger" disabled={pending}>
                {pending ? 'Anulando…' : 'Confirmar anulación'}
              </button>
              <button type="button" className="button button-secondary" disabled={pending} onClick={() => edit(() => undefined)}>
                Volver
              </button>
            </div>
          </div>
        ) : (
          <button type="submit" className="button button-secondary" disabled={!valid}>
            Revisar anulación
          </button>
        )}
      </div>
    </form>
  )

  if (embedded) return <div className="bulk-transfer embedded">{form}</div>

  return (
    <section className="card bulk-transfer" aria-label="Anular registro de los paquetes leídos">
      <div className="bulk-transfer-head">
        <div>
          <h2 className="subtitle">Anular registro de los paquetes leídos</h2>
          <p className="muted">Todos o ninguno. Si leíste un paquete que sí está bien registrado, quítalo de la lista con «Quitar».</p>
        </div>
        <button type="button" className="text-button" disabled={pending} onClick={() => edit(() => setOpen(false))}>
          Cerrar
        </button>
      </div>
      {form}
    </section>
  )
}
