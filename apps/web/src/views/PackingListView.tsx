import { useState, type FormEvent } from 'react'
import { ApiError, describeError } from '../api/client'
import { Empty, Field, Kpi, Loading, Notice, PageHeader } from '../components/ui'
import { formatDateTime } from '../lib/format'
import { useLoad } from '../lib/useLoad'
import { useSession } from '../session/session-context'
import type { Navigate } from './navigation'

// Packing list of a container (docs/bitacora.md#packing-list): the Excel is uploaded
// with the arrival fortnight printed on its chips; after reading the chips,
// the comparison says what is missing and what came that is not in the list.

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
const number = new Intl.NumberFormat('es-CO')

interface Arrival {
  arrivalYear: number
  arrivalMonth: number
  arrivalHalf: number
}
interface Totals {
  bundles: number
  pieces: number
}
interface Tally extends Totals {
  sizes: { pieces: number; bundles: number }[]
}
interface PackingListRow extends Arrival {
  id: string
  name: string
  fileName: string | null
  updatedAt: string
  uploadedBy: { id: string; name: string }
  closedAt: string | null
  closedBy: { id: string; name: string } | null
  lineCount: number
  expected: Totals
  found: Totals
}
type Status = 'COMPLETE' | 'PENDING' | 'MISSING' | 'EXTRA' | 'DIFFERENT' | 'NOT_IN_LIST'
interface Item {
  id: string
  code: string
  description: string | null
}
interface Group {
  key: string
  reference: Item
  finish: Item
  rows: number[]
  expected: Tally
  found: Tally
  missing: Tally
  extra: Tally
  missingConsecutives: number[] | null
  status: Status
}
interface Detail extends Arrival {
  id: string
  name: string
  fileName: string | null
  updatedAt: string
  uploadedBy: { id: string; name: string }
  closedAt: string | null
  closedBy: { id: string; name: string } | null
  // Other packing lists of the same fortnight (other containers).
  sameArrival: { id: string; name: string; closedAt: string | null }[]
  chipDate: string
  // Counted chips of other fortnights (one container remarked with mixed dates).
  otherFortnights: { chipDate: string; label: string; bundles: number }[]
  lineCount: number
  totals: { expected: Totals; found: Totals; missing: Totals; extra: Totals }
  groups: Group[]
  unresolved: { rowNumber: number; referenceText: string; colorText: string; expected: Tally; reason: string }[]
}

const STATUS: Record<Status, { label: string; className: string }> = {
  COMPLETE: { label: 'Completo', className: 'badge pl-ok' },
  PENDING: { label: 'Sin leer', className: 'badge pl-pending' },
  MISSING: { label: 'Faltan', className: 'badge pl-missing' },
  EXTRA: { label: 'Sobran', className: 'badge pl-extra' },
  DIFFERENT: { label: 'Otros tamaños', className: 'badge pl-extra' },
  NOT_IN_LIST: { label: 'No está en el packing', className: 'badge pl-extra' },
}

const fortnightText = ({ arrivalYear, arrivalMonth, arrivalHalf }: Arrival) =>
  `${arrivalHalf === 1 ? '1.ª' : '2.ª'} quincena de ${MONTHS[arrivalMonth - 1]} de ${arrivalYear}`
// As printed on the chip: 0 + month + fortnight + year (011226).
const chipDate = ({ arrivalYear, arrivalMonth, arrivalHalf }: Arrival) =>
  `0${String(arrivalMonth).padStart(2, '0')}${arrivalHalf}${String(arrivalYear % 100).padStart(2, '0')}`
// «16×6 + 1×5»: 16 bundles of 6 profiles and one of 5.
const sizesText = (tally: Tally) => (tally.sizes.length ? tally.sizes.map((s) => `${s.bundles}×${s.pieces}`).join(' + ') : '—')
const bundlesText = (n: number) => `${number.format(n)} ${n === 1 ? 'paquete' : 'paquetes'}`

function currentFortnight(): Arrival {
  const now = new Date()
  return { arrivalYear: now.getFullYear(), arrivalMonth: now.getMonth() + 1, arrivalHalf: now.getDate() <= 15 ? 1 : 2 }
}

export function PackingListsView({ navigate }: { navigate: Navigate }) {
  const { request } = useSession()
  const lists = useLoad<PackingListRow[]>('/packing-lists')
  const [file, setFile] = useState<File | null>(null)
  const [name, setName] = useState('')
  const [arrival, setArrival] = useState<Arrival>(currentFortnight)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [year] = useState(() => new Date().getFullYear())

  const send = async (replace: boolean): Promise<void> => {
    if (!file) return
    const form = new FormData()
    form.append('file', file)
    form.append('arrivalYear', String(arrival.arrivalYear))
    form.append('arrivalMonth', String(arrival.arrivalMonth))
    form.append('arrivalHalf', String(arrival.arrivalHalf))
    if (name.trim()) form.append('name', name.trim())
    if (replace) form.append('replace', 'true')
    try {
      const { data } = await request<{ id: string; warnings: string[] }>('/packing-lists', { method: 'POST', body: form })
      navigate({ name: 'packingList', id: data.id, warnings: data.warnings })
    } catch (err) {
      if (!replace && err instanceof ApiError && err.status === 409) {
        const question = `Ya hay un packing list abierto para la ${fortnightText(arrival)}.\n\n¿Este archivo lo corrige? Aceptar lo reemplaza (los paquetes registrados no cambian).\n\nSi es otro contenedor, cancela y cierra primero el anterior.`
        if (window.confirm(question)) return send(true)
        return
      }
      setError(describeError(err))
    }
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setError(null)
    setBusy(true)
    try {
      await send(false)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <PageHeader
        eyebrow="Inventario"
        title="Packing list"
        description="Sube el Excel del contenedor antes de leer los chips. Después de la lectura masiva, ábrelo para ver qué falta por registrar y qué llegó de más. Subirlo no suma inventario."
      />
      <section className="card">
        <form onSubmit={submit}>
          <div className="form-grid">
            <Field label="Excel del packing list" hint="Con las columnas REF, DESCRIPCIÓN, CANT TOTAL y PAQ*UNID." wide>
              <input
                type="file"
                accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                onChange={(e) => {
                  const chosen = e.target.files?.[0] ?? null
                  setFile(chosen)
                  setError(null)
                  if (chosen && !name) setName(chosen.name.replace(/\.xlsx$/i, ''))
                }}
              />
            </Field>
            <Field label="Nombre">
              <input value={name} maxLength={120} placeholder="Contenedor de noviembre" onChange={(e) => setName(e.target.value)} />
            </Field>
            <Field label="Mes de llegada">
              <select value={arrival.arrivalMonth} onChange={(e) => setArrival({ ...arrival, arrivalMonth: Number(e.target.value) })}>
                {MONTHS.map((month, i) => (
                  <option key={month} value={i + 1}>
                    {month.charAt(0).toUpperCase() + month.slice(1)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Quincena" hint={`En los chips: ${chipDate(arrival)}`}>
              <select value={arrival.arrivalHalf} onChange={(e) => setArrival({ ...arrival, arrivalHalf: Number(e.target.value) })}>
                <option value={1}>1.ª quincena (1 al 15)</option>
                <option value={2}>2.ª quincena (16 al fin de mes)</option>
              </select>
            </Field>
            <Field label="Año">
              <select value={arrival.arrivalYear} onChange={(e) => setArrival({ ...arrival, arrivalYear: Number(e.target.value) })}>
                {[year - 1, year, year + 1].map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <p className="muted pl-help">
            Elige la quincena que se grabó en los chips del contenedor (<span className="mono">{chipDate(arrival)}</span>). Mientras esté abierto, también
            cuenta los chips de sus referencias y colores que tengan otra quincena, salvo que esa quincena tenga su propio packing list abierto.
          </p>
          {error ? <Notice kind="error">{error}</Notice> : null}
          <div className="actions">
            <button type="submit" className="button" disabled={!file || busy}>
              {busy ? 'Subiendo…' : 'Subir packing list'}
            </button>
          </div>
        </form>
      </section>

      <h2 className="pl-heading">Packing lists subidos</h2>
      {lists.error ? <Notice kind="error">{lists.error}</Notice> : null}
      {lists.loading && !lists.data ? <Loading /> : null}
      {lists.data && lists.data.length === 0 ? <Empty title="Sin packing lists">Todavía no se ha subido ninguno.</Empty> : null}
      <ul className="doc-list">
        {(lists.data ?? []).map((item) => {
          const missing = Math.max(0, item.expected.bundles - item.found.bundles)
          return (
            <li key={item.id}>
              <button type="button" className="doc-row" onClick={() => navigate({ name: 'packingList', id: item.id })}>
                <span className="doc-main">
                  <strong>{item.name}</strong>
                  <small>
                    {fortnightText(item)} · chips <span className="mono">{chipDate(item)}</span> · {item.lineCount} filas · subió {item.uploadedBy.name}
                  </small>
                </span>
                <span className="doc-side">
                  <strong>
                    {number.format(item.found.bundles)} / {number.format(item.expected.bundles)} paq.
                  </strong>
                  <small>{formatDateTime(item.updatedAt)}</small>
                  {item.closedAt ? <span className="badge pl-closed">Cerrado</span> : null}
                  {item.found.bundles === 0 ? (
                    <span className="badge pl-pending">Sin leer</span>
                  ) : missing > 0 ? (
                    <span className="badge pl-missing">Faltan {number.format(missing)}</span>
                  ) : (
                    <span className="badge pl-ok">Completo</span>
                  )}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </>
  )
}

const FILTERS = [
  { id: 'missing', label: 'Faltan', test: (g: Group) => g.missing.bundles > 0 },
  { id: 'extra', label: 'Sobran', test: (g: Group) => g.extra.bundles > 0 },
  { id: 'complete', label: 'Completos', test: (g: Group) => g.status === 'COMPLETE' },
  { id: 'all', label: 'Todo', test: () => true },
] as const
type FilterId = (typeof FILTERS)[number]['id']

export function PackingListDetailView({ id, warnings, navigate }: { id: string; warnings?: string[]; navigate: Navigate }) {
  const { request, user } = useSession()
  const detail = useLoad<Detail>(`/packing-lists/${id}`)
  const [filter, setFilter] = useState<FilterId | null>(null)
  const [removing, setRemoving] = useState(false)
  const [closing, setClosing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const data = detail.data
  const active = filter ?? (data && data.groups.some((g) => g.missing.bundles > 0) ? 'missing' : 'all')
  const shown = data ? data.groups.filter(FILTERS.find((f) => f.id === active)!.test) : []

  const close = async () => {
    if (!data) return
    const missing = data.totals.missing.bundles
    const question =
      (missing > 0 ? `Todavía faltan ${number.format(missing)} paquetes.\n\n` : '') +
      `¿Cerrar «${data.name}»? Se queda con los ${number.format(data.totals.found.bundles)} paquetes registrados hasta ahora. Los chips que se registren después cuentan para el siguiente packing list abierto.`
    if (!window.confirm(question)) return
    setClosing(true)
    setError(null)
    try {
      await request(`/packing-lists/${id}/close`, { method: 'POST' })
      detail.reload()
    } catch (err) {
      setError(describeError(err))
    } finally {
      setClosing(false)
    }
  }

  const reopen = async () => {
    if (!data || !window.confirm(`¿Reabrir «${data.name}»? Suelta sus paquetes y vuelve a contar todos los chips de la quincena que no sean de otro packing list cerrado.`)) return
    setClosing(true)
    setError(null)
    try {
      await request(`/packing-lists/${id}/reopen`, { method: 'POST' })
      detail.reload()
    } catch (err) {
      setError(describeError(err))
    } finally {
      setClosing(false)
    }
  }

  const remove = async () => {
    if (!data || !window.confirm(`¿Quitar el packing list «${data.name}»? Solo se borra la lista de lo esperado; los paquetes registrados no cambian.${data.closedAt ? ' Sus paquetes vuelven a contar para el packing list abierto de la quincena.' : ''}`)) return
    setRemoving(true)
    setError(null)
    try {
      await request(`/packing-lists/${id}/remove`, { method: 'POST' })
      navigate({ name: 'packingLists' })
    } catch (err) {
      setError(describeError(err))
      setRemoving(false)
    }
  }

  return (
    <>
      <PageHeader
        eyebrow="Packing list"
        title={data?.name ?? 'Packing list'}
        description={
          data ? (
            <>
              {fortnightText(data)} · chips con fecha <span className="mono">{data.chipDate}</span> · {data.lineCount} filas · subió {data.uploadedBy.name},{' '}
              {formatDateTime(data.updatedAt)}
            </>
          ) : undefined
        }
        actions={
          <>
            {data && !data.closedAt ? (
              <button type="button" className="button" onClick={close} disabled={closing}>
                {closing ? 'Cerrando…' : 'Cerrar packing list'}
              </button>
            ) : null}
            {data?.closedAt && user?.role === 'ADMIN' ? (
              <button type="button" className="button button-secondary" onClick={reopen} disabled={closing}>
                {closing ? 'Reabriendo…' : 'Reabrir'}
              </button>
            ) : null}
            <button type="button" className="button button-secondary" onClick={detail.reload} disabled={detail.loading}>
              {detail.loading ? 'Actualizando…' : 'Actualizar'}
            </button>
            <button type="button" className="button button-secondary" onClick={() => navigate({ name: 'packingLists' })}>
              Volver
            </button>
          </>
        }
      />
      {warnings && warnings.length > 0 ? (
        <Notice kind="warning">
          <strong>Revisa el Excel:</strong>
          <ul className="pl-list">
            {warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </Notice>
      ) : null}
      {data?.closedAt ? (
        <Notice kind="info">
          <strong>Cerrado</strong> el {formatDateTime(data.closedAt)}
          {data.closedBy ? ` por ${data.closedBy.name}` : ''}. Cuenta solo los paquetes que tenía al cerrarse; los chips que se registren después van al
          siguiente packing list abierto.
        </Notice>
      ) : null}
      {data && !data.closedAt && data.sameArrival.some((s) => s.closedAt) ? (
        <Notice kind="info">
          Esta quincena tiene otro contenedor cerrado ({data.sameArrival.filter((s) => s.closedAt).map((s) => `«${s.name}»`).join(', ')}): sus paquetes no cuentan
          aquí. Este cuenta los chips de la quincena registrados desde ese cierre.
        </Notice>
      ) : null}
      {data && data.otherFortnights.length > 0 ? (
        <Notice kind="info">
          Incluye {number.format(data.otherFortnights.reduce((sum, o) => sum + o.bundles, 0))} paquetes con chip de otra quincena:{' '}
          {data.otherFortnights.map((o) => `${o.label} (${number.format(o.bundles)})`).join(', ')}. Cuentan porque son de las referencias y colores de este
          packing list{data.closedAt ? '' : ' y está abierto'}.
        </Notice>
      ) : null}
      {detail.error ? <Notice kind="error">{detail.error}</Notice> : null}
      {error ? <Notice kind="error">{error}</Notice> : null}
      {detail.loading && !data ? <Loading /> : null}
      {data ? (
        <>
          <div className="kpis">
            <Kpi label="En el packing list" value={bundlesText(data.totals.expected.bundles)} hint={`${number.format(data.totals.expected.pieces)} perfiles`} dark />
            <Kpi label="Registrados" value={bundlesText(data.totals.found.bundles)} hint={`${number.format(data.totals.found.pieces)} perfiles`} />
            <Kpi label="Faltan" value={bundlesText(data.totals.missing.bundles)} hint={`${number.format(data.totals.missing.pieces)} perfiles`} />
            <Kpi label="Sobran" value={bundlesText(data.totals.extra.bundles)} hint={`${number.format(data.totals.extra.pieces)} perfiles`} />
          </div>
          <p className="muted pl-help">
            Solo cuentan los paquetes registrados con chip serializado de esta quincena. Los chips de fábrica o mal grabados que se registraron a mano no aparecen
            aquí. Pulsa «Actualizar» después de cada lectura y «Cerrar packing list» cuando el contenedor esté terminado.
          </p>

          {data.unresolved.length > 0 ? (
            <Notice kind="warning">
              <strong>
                {data.unresolved.length} {data.unresolved.length === 1 ? 'fila no se puede comparar' : 'filas no se pueden comparar'}
              </strong>{' '}
              (cuentan como faltantes hasta que se corrija el catálogo o el Excel):
              <ul className="pl-list">
                {data.unresolved.map((u) => (
                  <li key={u.rowNumber}>
                    Fila {u.rowNumber}: {u.referenceText} {u.colorText} ({sizesText(u.expected)}): {u.reason}
                  </li>
                ))}
              </ul>
            </Notice>
          ) : null}

          <div className="tabs" role="tablist">
            {FILTERS.map((f) => (
              <button key={f.id} type="button" role="tab" aria-selected={active === f.id} className={active === f.id ? 'tab active' : 'tab'} onClick={() => setFilter(f.id)}>
                {f.label} <span className="tab-count">{data.groups.filter(f.test).length}</span>
              </button>
            ))}
          </div>
          {shown.length === 0 ? (
            <Empty title={active === 'missing' ? 'No falta nada' : 'Sin renglones'}>
              {active === 'missing' ? 'Todo lo del packing list está registrado.' : 'No hay referencias en este filtro.'}
            </Empty>
          ) : (
            <div className="table-wrap stack">
              <table>
                <thead>
                  <tr>
                    <th>Referencia</th>
                    <th>Color</th>
                    <th>Packing list</th>
                    <th>Registrado</th>
                    <th>Falta</th>
                    <th>Sobra</th>
                    <th>Estado</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((g) => (
                    <tr key={g.key}>
                      <td className="card-title" data-label="Referencia">
                        <span className="cell-main">{g.reference.code}</span>
                        {g.reference.description ? <span className="cell-sub">{g.reference.description}</span> : null}
                      </td>
                      <td data-label="Color">
                        <span className="cell-main">{g.finish.code}</span>
                        {g.finish.description ? <span className="cell-sub">{g.finish.description}</span> : null}
                      </td>
                      <td data-label="Packing list">
                        <span className="cell-main">{sizesText(g.expected)}</span>
                        <span className="cell-sub">
                          {bundlesText(g.expected.bundles)} · {number.format(g.expected.pieces)} perf.
                        </span>
                      </td>
                      <td data-label="Registrado">
                        <span className="cell-main">{sizesText(g.found)}</span>
                        <span className="cell-sub">
                          {bundlesText(g.found.bundles)} · {number.format(g.found.pieces)} perf.
                        </span>
                      </td>
                      <td data-label="Falta">
                        {g.missing.bundles > 0 ? (
                          <>
                            <strong className="pl-missing-text">{sizesText(g.missing)}</strong>
                            <span className="cell-sub">{number.format(g.missing.pieces)} perf.</span>
                            {g.missingConsecutives ? <span className="cell-sub">Chips n.º {g.missingConsecutives.join(', ')}</span> : null}
                          </>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td data-label="Sobra">
                        {g.extra.bundles > 0 ? (
                          <>
                            <strong>{sizesText(g.extra)}</strong>
                            <span className="cell-sub">{number.format(g.extra.pieces)} perf.</span>
                          </>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td data-label="Estado">
                        <span className={STATUS[g.status].className}>{STATUS[g.status].label}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {user?.role === 'ADMIN' ? (
            <div className="actions pl-remove">
              <button type="button" className="text-button" onClick={remove} disabled={removing}>
                {removing ? 'Quitando…' : 'Quitar este packing list'}
              </button>
            </div>
          ) : null}
        </>
      ) : null}
    </>
  )
}
