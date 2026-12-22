import { useState } from 'react'
import { ApiError, describeError } from '../../api/client'
import { formatDateTime } from '../../lib/format'
import { useLoad } from '../../lib/useLoad'
import { useSession } from '../../session/session-context'
import { Field, Notice } from '../ui'

interface Load {
  key: string
  at: string
  by: string | null
  accessories: number
  units: number
  bundles: number
  purchases: number
  undone: { at: string; by: string | null; reason: string | null } | null
}
interface Problem {
  epc: string
  accessory: string
  message: string
}
interface UndoPreview {
  key: string
  bundles: number
  units: number
  purchases: number
  pricesDisabled: number
  pricesRestored: number
  suppliers: string[]
  accessories: string[]
  documents: string[]
  problems: Problem[]
}
interface Undone {
  replayed: boolean
  units: number
  pricesDisabled: number
  pricesRestored: number
  purchases: number
}

const n = (value: number) => value.toLocaleString('es-CO')

// Lists of accessories without chip already loaded: a wrong one is removed
// whole before loading the right one (loading only adds, never replaces).
export function ChiplessLoads() {
  const { request } = useSession()
  const loads = useLoad<Load[]>('/accessories/chipless/loads')
  const [preview, setPreview] = useState<UndoPreview | null>(null)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)

  const review = async (key: string) => {
    setBusy(true)
    setError(null)
    setDone(null)
    setPreview(null)
    setReason('')
    try {
      setPreview((await request<UndoPreview>(`/accessories/chipless/loads/${encodeURIComponent(key)}`)).data)
    } catch (err) {
      setError(describeError(err))
      loads.reload()
    } finally {
      setBusy(false)
    }
  }

  const undo = async () => {
    if (!preview) return
    setBusy(true)
    setError(null)
    try {
      const { data } = await request<Undone>(`/accessories/chipless/loads/${encodeURIComponent(preview.key)}/undo`, { method: 'POST', body: { reason: reason.trim() } })
      setDone(
        `Cargue deshecho: salieron ${n(data.units)} unidades, ${n(data.pricesDisabled)} precios y ${n(data.purchases)} compras.` +
          `${data.pricesRestored > 0 ? ` Volvieron ${n(data.pricesRestored)} precios anteriores.` : ''} Ya puedes subir el archivo corregido.`,
      )
      setPreview(null)
      loads.reload()
    } catch (err) {
      const status = err instanceof ApiError ? err.status : 0
      const problems = err instanceof ApiError ? (err.data as { problems?: Problem[] } | null)?.problems : undefined
      if (problems?.length) setPreview({ ...preview, problems })
      setError(
        status === 0 || status >= 500
          ? 'No llegó una respuesta clara: pudo haberse deshecho. Vuelve a pulsar «Deshacer»; si ya se hizo, no lo repite.'
          : describeError(err),
      )
    } finally {
      setBusy(false)
    }
  }

  if (!loads.data?.length && !loads.error) return null
  return (
    <section aria-label="Cargues hechos" className="admin-section">
      <h3 className="subtitle">Cargues hechos</h3>
      <p className="field-hint">
        Subir otro archivo <strong>suma</strong>, no reemplaza. Si uno quedó mal, deshazlo completo y después sube el corregido.
      </p>
      {done ? <Notice kind="success">{done}</Notice> : null}
      {error ? <Notice kind="error">{error}</Notice> : null}
      {loads.error ? <Notice kind="error">{loads.error}</Notice> : null}
      <ul className="doc-list">
        {(loads.data ?? []).map((load) => (
          <li key={load.key} className="card">
            <strong>{formatDateTime(load.at)}</strong>
            {load.by ? ` · ${load.by}` : ''} · {n(load.accessories)} accesorios · {n(load.units)} unidades · {n(load.purchases)} proveedores
            {load.undone ? (
              <p className="field-hint">
                Deshecho el {formatDateTime(load.undone.at)}
                {load.undone.by ? ` por ${load.undone.by}` : ''}
                {load.undone.reason ? `: ${load.undone.reason}` : ''}
              </p>
            ) : preview?.key === load.key ? (
              <div className="confirm" role="alertdialog" aria-label="Deshacer este cargue">
                <div>
                  {preview.problems.length > 0 ? (
                    <Notice kind="error">
                      Este cargue no se puede deshacer completo, porque ya se usó. Corrige las cantidades con un ajuste en cada registro.
                      <ul>
                        {preview.problems.slice(0, 20).map((problem) => (
                          <li key={problem.epc}>{problem.epc} · {problem.accessory}: {problem.message}</li>
                        ))}
                      </ul>
                      {preview.problems.length > 20 ? `Y ${n(preview.problems.length - 20)} más.` : ''}
                    </Notice>
                  ) : (
                    <>
                      <p>Se quitará, todo o nada:</p>
                      <ul>
                        <li><strong>{n(preview.units)} unidades</strong> en {n(preview.bundles)} registros.</li>
                        <li>
                          {n(preview.pricesDisabled)} precios
                          {preview.pricesRestored > 0 ? `; vuelven ${n(preview.pricesRestored)} que había antes` : '; esos accesorios quedan sin precio hasta el nuevo cargue'}.
                        </li>
                        <li>{n(preview.purchases)} compras, que quedan como anuladas.</li>
                        {preview.suppliers.length > 0 ? <li>Proveedores que se desactivan ({preview.suppliers.length}): {preview.suppliers.join(', ')}.</li> : null}
                        {preview.accessories.length > 0 ? <li>Accesorios que se desactivan ({preview.accessories.length}): {preview.accessories.join(', ')}.</li> : null}
                      </ul>
                      {preview.documents.length > 0 ? (
                        <Notice kind="warning">Estos documentos abiertos usan esos precios y los conservan; revísalos: {preview.documents.join(', ')}.</Notice>
                      ) : null}
                      <Field label="¿Por qué se deshace?">
                        <input value={reason} maxLength={300} disabled={busy} onChange={(e) => setReason(e.target.value)} placeholder="Ej. proveedores y colores mal escritos" />
                      </Field>
                    </>
                  )}
                </div>
                <div className="actions">
                  {preview.problems.length === 0 ? (
                    <button type="button" className="button button-danger" disabled={busy || !reason.trim()} onClick={() => void undo()}>
                      {busy ? 'Deshaciendo…' : `Deshacer: quitar ${n(preview.units)} unidades`}
                    </button>
                  ) : null}
                  <button type="button" className="button button-secondary" disabled={busy} onClick={() => setPreview(null)}>
                    No deshacer
                  </button>
                </div>
              </div>
            ) : (
              <div className="actions">
                <button type="button" className="text-button" disabled={busy} onClick={() => void review(load.key)}>
                  Deshacer este cargue
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}
