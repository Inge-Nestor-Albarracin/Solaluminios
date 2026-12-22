import { useMemo, useRef, useState, type FormEvent } from 'react'
import { ApiError, describeError } from '../../api/client'
import { ORIGIN_LABEL, type MaterialOrigin, type Supplier } from '../../lib/commerce'
import { EMPTY_LOCATION, type LocationValue } from '../../lib/forms'
import { useLoad } from '../../lib/useLoad'
import { uuid } from '../../lib/uuid'
import { useUnsavedWork } from '../../pwa/workGuard'
import { useSession } from '../../session/session-context'
import { DownloadButton } from '../DownloadPdfButton'
import { LocationSelectors } from '../LocationSelectors'
import { SearchPicker } from '../SearchPicker'
import { Field, Notice } from '../ui'

// Stock without a chip (docs/bitacora.md#inventario-sin-chip): what there is in a
// warehouse and has no chip yet, loaded from an Excel. It is sold with
// inventory, AFTER what has a chip, and prepared by quantity. «Venta sin
// inventario» was retired for this (16/12/2026).

type ChiplessField = 'reference' | 'finish' | 'origin' | 'quantity' | 'aisle' | 'rack'

interface Issue {
  field: ChiplessField
  message: string
  blocking: boolean
  suggestion?: string
  suggestionLabel?: string
}

interface Option {
  id: string
  code: string
  description: string | null
}

interface PreviewRow {
  rowNumber: number
  sheetName?: string
  originalCode?: string
  referenceText: string
  colorText: string
  origin: MaterialOrigin | null
  quantity: number | null
  rackNumber?: number | null
  aisleId: string | null
  reference: Option | null
  finish: Option | null
  issues: Issue[]
}

interface Preview {
  location: { id: string; name: string; retail: boolean }
  rows: PreviewRow[]
  catalog: { references: Option[]; finishes: Option[] }
  aisles: { id: string; number: number; label: string; racks: number[] }[]
  // Profiles already without chip here, by «referenceId|finishId|origin».
  existing: Record<string, number>
  notices: string[]
}

interface Row {
  rowNumber: number
  sheetName?: string
  originalCode?: string
  referenceText: string
  colorText: string
  referenceId: string
  finishId: string
  origin: MaterialOrigin | ''
  quantity: string
  // '' = the aisle chosen above.
  aisleId: string
  rack: string
  issues: Issue[]
}

const optionLabel = (option: Option) => `${option.code}${option.description ? ` · ${option.description}` : ''}`

const FIELD_KEY: Record<ChiplessField, keyof Row> = { reference: 'referenceId', finish: 'finishId', origin: 'origin', quantity: 'quantity', aisle: 'aisleId', rack: 'rack' }

const withValue = (row: Row, field: ChiplessField, value: string): Row => ({ ...row, ...(field === 'aisle' ? { rack: '' } : {}), [FIELD_KEY[field]]: value, issues: row.issues.filter((issue) => issue.field !== field) })

export function ChiplessAdmin() {
  const { request } = useSession()
  const [location, setLocation] = useState<LocationValue>(EMPTY_LOCATION)
  const [file, setFile] = useState<File | null>(null)
  const [page, setPage] = useState(0)
  const [onlyProblems, setOnlyProblems] = useState(false)
  const [reading, setReading] = useState(false)
  const [readError, setReadError] = useState<string | null>(null)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [rows, setRows] = useState<Row[]>([])
  const [nationalSupplierId, setNationalSupplierId] = useState('')
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [saved, setSaved] = useState<string | null>(null)
  // One key per reviewed list: a retry after a lost answer saves nothing twice.
  const operationKey = useRef(uuid())
  const suppliers = useLoad<Supplier[]>(preview ? '/suppliers' : null)
  const nationalSuppliers = (suppliers.data ?? []).filter((s) => s.active && s.origins.includes('NATIONAL'))

  useUnsavedWork(preview ? 'Inventario sin chip sin guardar' : null)

  const read = async (event: FormEvent) => {
    event.preventDefault()
    if (!file || !location.inventoryLocationId) return
    setReading(true)
    setReadError(null)
    setSaved(null)
    const form = new FormData()
    form.append('inventoryLocationId', location.inventoryLocationId)
    form.append('file', file)
    try {
      const { data } = await request<Preview>('/inventory/chipless/preview', { method: 'POST', body: form })
      setPreview(data)
      setPage(0)
      setOnlyProblems(false)
      setRows(
        data.rows.map((row) => ({
          rowNumber: row.rowNumber,
          sheetName: row.sheetName,
          originalCode: row.originalCode,
          rack: row.rackNumber?.toString() ?? '',
          referenceText: row.referenceText,
          colorText: row.colorText,
          referenceId: row.issues.some((i) => i.field === 'reference' && i.blocking) ? '' : row.reference?.id ?? '',
          finishId: row.finish?.id ?? '',
          origin: row.origin ?? '',
          quantity: row.quantity === null ? '' : String(row.quantity),
          aisleId: row.aisleId ?? '',
          issues: row.issues,
        })),
      )
      operationKey.current = uuid()
    } catch (err) {
      const issues = err instanceof ApiError ? (err.data as { issues?: unknown } | null)?.issues : undefined
      setReadError([describeError(err), ...(Array.isArray(issues) ? issues.filter((i): i is string => typeof i === 'string').slice(1) : [])].join(' '))
    } finally {
      setReading(false)
    }
  }

  const setRow = (index: number, field: ChiplessField, value: string) => setRows((current) => current.map((row, i) => (i === index ? withValue(row, field, value) : row)))
  const referenceOptions = useMemo(() => (preview?.catalog.references ?? []).map((option) => ({ id: option.id, code: option.code, label: optionLabel(option) })), [preview])
  const suggestions = useMemo(() => rows.reduce((count, row) => count + row.issues.filter((issue) => issue.suggestion !== undefined).length, 0), [rows])
  const applyAll = () =>
    setRows((current) =>
      current.map((row) => {
        let next = row
        for (const issue of row.issues) if (issue.suggestion !== undefined) next = withValue(next, issue.field, issue.suggestion)
        return next
      }),
    )

  const retail = preview?.location.retail ?? false
  const report = Boolean(preview?.rows[0]?.sheetName)
  const racksOf = (row: Row) => preview?.aisles.find((a) => a.id === (row.aisleId || location.aisleId))?.racks ?? []
  const problemsOf = (row: Row) => {
    const problems = row.issues.filter((issue) => issue.blocking).map((issue) => issue.message)
    const pending = (field: ChiplessField) => row.issues.some((issue) => issue.blocking && issue.field === field)
    if (!row.referenceId && !pending('reference')) problems.push('Elige la referencia')
    if (!row.finishId && !pending('finish')) problems.push('Elige el color')
    if (!row.origin && !pending('origin')) problems.push('Elige el origen')
    const quantity = Number(row.quantity)
    if (!pending('quantity') && (!Number.isInteger(quantity) || quantity < 1 || quantity > 1_000_000)) problems.push('Perfiles: un entero de 1 a 1.000.000')
    if (!retail && !row.aisleId && !location.aisleId && !pending('aisle')) problems.push('Elige el pasillo (o el pasillo para filas sin pasillo)')
    if (report && !retail && !pending('rack') && (!row.rack || !racksOf(row).includes(Number(row.rack)))) problems.push('Elige el burro del pasillo')
    return problems
  }
  const problems = rows.map(problemsOf)
  const withProblems = problems.filter((list) => list.length > 0).length
  const indexes = rows.map((_, index) => index).filter((index) => !onlyProblems || problems[index].length > 0)
  const pages = Math.max(1, Math.ceil(indexes.length / 25))
  const currentPage = Math.min(page, pages - 1)
  const needsNational = rows.some((row) => row.origin === 'NATIONAL')
  const profiles = rows.reduce((sum, row) => sum + (Number(row.quantity) || 0), 0)
  const missing = [needsNational && !nationalSupplierId && 'el proveedor del material nacional', withProblems > 0 && `corregir o quitar ${withProblems} ${withProblems === 1 ? 'fila' : 'filas'}`].filter(Boolean)

  const save = async () => {
    if (!preview) return
    setSaving(true)
    setSaveError(null)
    try {
      const { data } = await request<{ count: number; replayed: boolean }>('/inventory/chipless', {
        method: 'POST',
        body: {
          operationKey: operationKey.current,
          inventoryLocationId: preview.location.id,
          ...(needsNational ? { nationalSupplierId } : {}),
          rows: rows.map((row) => ({
            referenceId: row.referenceId,
            finishId: row.finishId,
            origin: row.origin,
            quantity: Number(row.quantity),
            ...(report && !retail ? { rackNumber: Number(row.rack) } : {}),
            ...(retail ? {} : { aisleId: row.aisleId || location.aisleId }),
          })),
        },
      })
      setSaved(`Se cargaron ${data.count} ${data.count === 1 ? 'paquete' : 'paquetes'} sin chip (${profiles.toLocaleString('es-CO')} perfiles) en ${preview.location.name}.`)
      setPreview(null)
      setRows([])
      setFile(null)
    } catch (err) {
      setSaveError(describeError(err))
    } finally {
      setSaving(false)
    }
  }

  if (!preview) {
    return (
      <section className="card import-start">
        <h2 className="subtitle">Inventario sin chip</h2>
        <p className="field-hint">
          Lo que hay en una bodega y todavía no tiene chip. Se vende con inventario: primero se usa lo que tiene chip y después esto,
          que bodega prepara por cantidad, sin leer chip. Cuando a ese material le pongan chip, se registra marcando «viene del
          inventario sin chip» y sus perfiles pasan al paquete con chip, sin contarse dos veces.
        </p>
        {saved ? <Notice kind="success">{saved}</Notice> : null}
        <ol className="import-steps">
          <li>
            <strong>Usa el Excel de inventario</strong> con REFERENCIA (B) y STOCK (G). En bodega se lee BODEGA PRINCIPAL;
            en almacén se juntan ALMACEN IMPORTADO y ALMACEN VITRAL. Carga cada destino por separado.
            El origen es China. Los saldos negativos y en cero no suman. Guarda el Excel con las fórmulas actualizadas.
            También puedes usar la plantilla anterior con origen por fila.
            <div className="actions">
              <DownloadButton path="/inventory/chipless/template" fallbackName="plantilla-inventario-sin-chip.xlsx" label="Descargar plantilla" busyLabel="Preparando plantilla…" />
            </div>
          </li>
          <li>
            <strong>Elige la bodega</strong> y, si quieres, el pasillo para las filas sin pasillo (por ejemplo «Almacén», el pasillo 0).
            <LocationSelectors mode="form" depth="aisle" value={location} onChange={setLocation} labels={{ location: 'Bodega o almacén', aisle: 'Pasillo para filas sin pasillo' }} />
          </li>
          <li>
            <strong>Sube el archivo.</strong> Verás lo que se reconoció y las correcciones antes de guardar.
            <form className="import-upload" onSubmit={read}>
              <input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
              <button type="submit" className="button" disabled={!file || !location.inventoryLocationId || reading}>
                {reading ? 'Leyendo…' : 'Revisar archivo'}
              </button>
            </form>
          </li>
        </ol>
        {readError ? <Notice kind="error">{readError}</Notice> : null}
      </section>
    )
  }

  return (
    <section className="card">
      <h2 className="subtitle">Inventario sin chip · {preview.location.name} · {file?.name}</h2>
      {preview.notices.map((notice) => (
        <Notice key={notice} kind="warning">{notice}</Notice>
      ))}
      {needsNational ? (
        <div className="form-grid">
          <Field label="Proveedor del material nacional">
            <select value={nationalSupplierId} onChange={(e) => setNationalSupplierId(e.target.value)}>
              <option value="">Elige…</option>
              {nationalSuppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </Field>
        </div>
      ) : null}
      <div className="import-summary">
        <span><strong>{rows.length}</strong> {rows.length === 1 ? 'renglón' : 'renglones'}</span>
        <span><strong>{profiles.toLocaleString('es-CO')}</strong> perfiles</span>
        <span className={withProblems > 0 ? 'stock-warning' : undefined}><strong>{withProblems}</strong> con problemas</span>
        {suggestions > 0 ? (
          <button type="button" className="button" onClick={applyAll}>
            Aplicar las {suggestions} {suggestions === 1 ? 'sugerencia' : 'sugerencias'}
          </button>
        ) : null}
      </div>
      <div className="actions">
        <button type="button" className="text-button" onClick={() => { setPage(0); setOnlyProblems(!onlyProblems) }}>
          {onlyProblems ? 'Mostrar todas' : 'Solo filas con problemas'}
        </button>
        <button type="button" className="text-button" disabled={!currentPage} onClick={() => setPage(currentPage - 1)}>Anterior</button>
        <span>Página {currentPage + 1} de {pages}</span>
        <button type="button" className="text-button" disabled={currentPage + 1 >= pages} onClick={() => setPage(currentPage + 1)}>Siguiente</button>
      </div>
      <div className="table-wrap">
        <table className="import-table">
          <thead>
            <tr>
              <th>Fila</th><th>Referencia</th><th>Color</th><th>Origen</th><th className="num">Perfiles</th>
              {retail ? null : <th>Pasillo</th>}
              <th className="num">Ya sin chip aquí</th><th>Revisión</th><th />
            </tr>
          </thead>
          <tbody>
            {indexes.slice(currentPage * 25, currentPage * 25 + 25).map((index) => {
              const row = rows[index]
              const rowProblems = problems[index]
              const warnings = row.issues.filter((issue) => !issue.blocking)
              const fixes = row.issues.filter((issue) => issue.suggestion !== undefined)
              const already = preview.existing[`${row.referenceId}|${row.finishId}|${row.origin}`] ?? 0
              return (
                <tr key={`${row.sheetName}:${row.rowNumber}`} className={rowProblems.length > 0 ? 'import-bad' : undefined}>
                  <td data-label="Fila">{row.sheetName} {row.rowNumber}{row.originalCode && <div>{row.originalCode}</div>}</td>
                  <td data-label="Referencia">
                    <SearchPicker
                      label={`Referencia de la fila ${row.rowNumber}`}
                      value={row.referenceId}
                      onChange={(id) => setRow(index, 'reference', id)}
                      placeholder={`«${row.referenceText || 'sin REF'}» — escribe…`}
                      options={referenceOptions}
                    />
                  </td>
                  <td data-label="Color">
                    <select value={row.finishId} onChange={(e) => setRow(index, 'finish', e.target.value)} aria-label={`Color de la fila ${row.rowNumber}`}>
                      <option value="">«{row.colorText || 'sin color'}» — elige…</option>
                      {preview.catalog.finishes.map((option) => <option key={option.id} value={option.id}>{optionLabel(option)}</option>)}
                    </select>
                  </td>
                  <td data-label="Origen">
                    {report ? ORIGIN_LABEL.CHINA : <select value={row.origin} onChange={(e) => setRow(index, 'origin', e.target.value)} aria-label={`Origen de la fila ${row.rowNumber}`}>
                      <option value="">Elige…</option>
                      <option value="CHINA">{ORIGIN_LABEL.CHINA}</option>
                      <option value="NATIONAL">{ORIGIN_LABEL.NATIONAL}</option>
                    </select>}
                  </td>
                  <td className="num" data-label="Perfiles">
                    <input inputMode="numeric" value={row.quantity} onChange={(e) => setRow(index, 'quantity', e.target.value)} aria-label={`Perfiles de la fila ${row.rowNumber}`} />
                  </td>
                  {retail ? null : (
                    <td data-label="Pasillo">
                      <select value={row.aisleId} onChange={(e) => setRow(index, 'aisle', e.target.value)} aria-label={`Pasillo de la fila ${row.rowNumber}`}>
                        <option value="">{location.aisleId ? `${preview.aisles.find((a) => a.id === location.aisleId)?.label ?? 'El elegido'} (general)` : 'Elige…'}</option>
                        {preview.aisles.map((aisle) => <option key={aisle.id} value={aisle.id}>{aisle.label}</option>)}
                      </select>
                      {report && (
                        <select value={row.rack} aria-label={`Burro de la fila ${row.rowNumber}`} onChange={(e) => setRow(index, 'rack', e.target.value)}>
                          <option value="">Elige burro…</option>
                          {racksOf(row).map((n) => <option key={n} value={n}>{n === 0 ? 'Almacén' : `Burro ${n}`}</option>)}
                        </select>
                      )}
                    </td>
                  )}
                  <td className="num" data-label="Ya sin chip aquí">
                    {already > 0 ? <span className="import-warning">{already.toLocaleString('es-CO')} perfiles</span> : '—'}
                  </td>
                  <td data-label="Revisión" className="import-notes">
                    {rowProblems.length === 0 && warnings.length === 0 ? <span className="badge">Lista</span> : null}
                    {rowProblems.map((problem) => <span key={problem} className="import-problem">{problem}</span>)}
                    {warnings.map((issue) => <span key={issue.message} className="import-warning">{issue.message}</span>)}
                    {fixes.map((issue) => (
                      <button key={`${issue.field}|${issue.suggestion}`} type="button" className="text-button" onClick={() => setRow(index, issue.field, issue.suggestion!)}>
                        {issue.suggestionLabel ?? 'Aplicar sugerencia'}
                      </button>
                    ))}
                  </td>
                  <td>
                    <button type="button" className="text-button danger" onClick={() => setRows((current) => current.filter((_, i) => i !== index))} aria-label={`Quitar la fila ${row.rowNumber}`}>
                      Quitar
                    </button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {Object.keys(preview.existing).length > 0 ? (
        <p className="field-hint">«Ya sin chip aquí»: lo que esta bodega ya tiene cargado sin chip de ese material. Guardar lo suma; no subas dos veces el mismo archivo.</p>
      ) : null}
      {saveError ? <Notice kind="error">{saveError}</Notice> : null}
      <div className="actions">
        <button type="button" className="button" disabled={saving || rows.length === 0 || missing.length > 0} onClick={() => void save()}>
          {saving ? 'Guardando…' : `Cargar ${profiles.toLocaleString('es-CO')} perfiles sin chip`}
        </button>
        <button type="button" className="text-button" onClick={() => { setPreview(null); setRows([]) }}>Descartar</button>
      </div>
      {missing.length > 0 ? <p className="field-hint">Para guardar falta: {missing.join(', ')}.</p> : null}
    </section>
  )
}
