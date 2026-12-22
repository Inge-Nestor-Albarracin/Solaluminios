import { useState } from 'react'
import { describeError } from '../../api/client'
import { formatDateTime } from '../../lib/format'
import { useLoad } from '../../lib/useLoad'
import { useSession } from '../../session/session-context'
import { Field, Notice } from '../ui'

// Loose profiles without inventory (docs/bitacora.md#sueltos-sin-inventariar, user,
// 17/12/2026): the store's loose profiles from before the system were never
// counted. Dispatches ask the warehouse how many it took before taking
// stock; they never add to or subtract from the inventory. Here the
// administrator audits what left that way and can stop asking once those
// loose profiles are counted (e.g. loaded as stock without chip).

interface Row {
  dispatchId: string
  dispatchNumber: string
  confirmedAt: string | null
  confirmedBy: string | null
  assignee: string
  branch: string
  orderNumber: string
  customerName: string
  lineNo: number
  referenceCode: string
  referenceDescription: string | null
  finishCode: string
  finishDescription: string | null
  authorised: number
  untracked: number
}

export function UntrackedLooseAdmin() {
  const { request } = useSession()
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const query = new URLSearchParams({ ...(from ? { from } : {}), ...(to ? { to } : {}) }).toString()
  const report = useLoad<{ total: number; lines: number; truncated: boolean; rows: Row[] }>(`/dispatches/untracked-loose${query ? `?${query}` : ''}`)
  const settings = useLoad<{ askUntrackedLoose: boolean }>('/supply/settings')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const asking = settings.data?.askUntrackedLoose ?? true

  const toggle = async () => {
    setSaving(true)
    setError(null)
    try {
      await request('/supply/settings', { method: 'PATCH', body: { askUntrackedLoose: !asking } })
      settings.reload()
    } catch (err) {
      setError(describeError(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="card">
      <h2 className="subtitle">Sueltos sin inventariar</h2>
      <p className="field-hint">
        Perfiles sueltos del almacén de antes del sistema. En cada despacho de una sucursal con almacén, bodega dice primero cuántos tomó;
        se entregan al cliente pero <strong>no suman ni descuentan inventario</strong>, y lo que vuelve en una devolución tampoco entra al
        inventario. Aquí se audita lo que salió así.
      </p>
      <div className="actions">
        <span>
          Los despachos <strong>{asking ? 'sí preguntan' : 'no preguntan'}</strong> por sueltos sin inventariar.
        </span>
        <button type="button" className="button button-secondary" disabled={saving || settings.loading} onClick={() => void toggle()}>
          {asking ? 'Dejar de preguntar' : 'Volver a preguntar'}
        </button>
      </div>
      {asking ? null : <p className="field-hint">Apágalo solo cuando los sueltos del almacén ya estén contados y cargados (por ejemplo, como inventario sin chip).</p>}
      {error ? <Notice kind="error">{error}</Notice> : null}

      <div className="form-grid">
        <Field label="Desde">
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        <Field label="Hasta">
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </Field>
      </div>
      {report.error ? <Notice kind="error">{report.error}</Notice> : null}
      {report.data ? (
        <>
          <p>
            <strong>{report.data.total.toLocaleString('es-CO')}</strong> perfiles sueltos sin inventariar entregados en {report.data.lines.toLocaleString('es-CO')}{' '}
            {report.data.lines === 1 ? 'renglón' : 'renglones'}.
          </p>
          {report.data.truncated ? (
            <Notice kind="warning">Se muestran los {report.data.rows.length.toLocaleString('es-CO')} más recientes; el total es de todo el periodo. Acota las fechas para ver el resto.</Notice>
          ) : null}
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Salida</th><th>Despacho</th><th>Orden</th><th>Material</th><th className="num">Autorizado</th>
                  <th className="num">Sin inventariar</th><th>Bodeguero</th><th>Sucursal</th>
                </tr>
              </thead>
              <tbody>
                {report.data.rows.map((row) => (
                  <tr key={`${row.dispatchId}:${row.lineNo}`}>
                    <td data-label="Salida">{row.confirmedAt ? formatDateTime(row.confirmedAt) : '—'}</td>
                    <td data-label="Despacho">{row.dispatchNumber}</td>
                    <td data-label="Orden">{row.orderNumber} · {row.customerName}</td>
                    <td data-label="Material">
                      {row.referenceCode} · {row.finishDescription ?? row.finishCode}
                      {row.referenceDescription ? <div className="cell-sub">{row.referenceDescription}</div> : null}
                    </td>
                    <td className="num" data-label="Autorizado">{row.authorised}</td>
                    <td className="num" data-label="Sin inventariar"><strong>{row.untracked}</strong></td>
                    <td data-label="Bodeguero">{row.confirmedBy ?? row.assignee}</td>
                    <td data-label="Sucursal">{row.branch}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {report.data.rows.length === 0 ? <p className="field-hint">No hay salidas de sueltos sin inventariar en ese periodo.</p> : null}
        </>
      ) : null}
    </section>
  )
}
