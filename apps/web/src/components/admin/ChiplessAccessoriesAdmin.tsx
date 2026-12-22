import { useMemo, useRef, useState, type FormEvent } from 'react'
import { ApiError, describeError } from '../../api/client'
import { formatMoney } from '../../lib/commerce'
import { parseMoney } from '../../lib/numbers'
import { uuid } from '../../lib/uuid'
import { useUnsavedWork } from '../../pwa/workGuard'
import { useSession } from '../../session/session-context'
import { DownloadButton } from '../DownloadPdfButton'
import { ChiplessLoads } from './ChiplessLoads'
import { SearchPicker } from '../SearchPicker'
import { Field, Notice } from '../ui'

// Accessories without chip (docs/bitacora.md#accesorios-sin-chip), temporary: until
// the baskets exist, one Excel gives each accessory its cost and its sale
// price (in the chosen colours; the most expensive stays enabled) and loads
// the units as stock without chip in the accessories warehouse.

type AccessoryField = 'reference' | 'supplier' | 'quantity' | 'finish' | 'cost' | 'price'

interface Issue {
  field: AccessoryField
  message: string
  blocking: boolean
  suggestion?: string
  suggestionLabel?: string
  // Not in the catalog: the description to create it with.
  create?: string
}

interface Option {
  id: string
  code: string
  description: string | null
}

interface PreviewRow {
  rowNumber: number
  referenceText: string
  supplierText: string
  colorText: string
  quantity: number
  cost: string | null
  publicPrice: string | null
  reference: Option | null
  supplier: { id: string; name: string } | null
  finish: Option | null
  issues: Issue[]
}

interface Preview {
  rows: PreviewRow[]
  catalog: { accessories: Option[]; finishes: Option[]; suppliers: { id: string; name: string }[] }
  warehouses: { id: string; name: string }[]
  notices: string[]
}

interface Row {
  rowNumber: number
  referenceText: string
  supplierText: string
  colorText: string
  // An existing accessory id, or `new:` + the description to create.
  referenceId: string
  // An existing supplier id, or `new:` + the name to create as national.
  supplier: string
  quantity: string
  finishId: string
  cost: string
  publicPrice: string
  issues: Issue[]
}

interface Saved {
  replayed: boolean
  accessories: number
  purchases: { supplier: string }[]
  prices: { enabled: number; kept: number }
  bundles: number
  units: number
  suppliersCreated: string[]
  accessoriesCreated?: { code: string; description: string }[]
}

const optionLabel = (option: Option) => `${option.description ?? ''} (${option.code})`
const FIELD_KEY: Record<AccessoryField, keyof Row> = { reference: 'referenceId', supplier: 'supplier', quantity: 'quantity', finish: 'finishId', cost: 'cost', price: 'publicPrice' }
const withValue = (row: Row, field: AccessoryField, value: string): Row => ({
  ...row,
  [FIELD_KEY[field]]: value,
  // The price check depends on both values.
  issues: row.issues.filter((issue) => issue.field !== field && !(field === 'cost' && issue.field === 'price')),
})
const amount = (text: string) => {
  const value = Number(parseMoney(text))
  return Number.isFinite(value) && value > 0 && /^\d{1,12}(\.\d{1,2})?$/.test(parseMoney(text)) ? value : null
}
// The price without the 19 % sales VAT, to the cent (as the server).
const withoutVat = (publicPrice: number) => Math.round((publicPrice / 1.19) * 100) / 100

export function ChiplessAccessoriesAdmin() {
  const { request } = useSession()
  const [file, setFile] = useState<File | null>(null)
  const [page, setPage] = useState(0)
  const [onlyProblems, setOnlyProblems] = useState(false)
  const [reading, setReading] = useState(false)
  const [readError, setReadError] = useState<string | null>(null)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [rows, setRows] = useState<Row[]>([])
  const [warehouseId, setWarehouseId] = useState('')
  const [defaultFinishId, setDefaultFinishId] = useState('')
  const [finishIds, setFinishIds] = useState<string[]>([])
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [saved, setSaved] = useState<Saved | null>(null)
  // One key per reviewed list: a retry after a lost answer saves nothing twice.
  const operationKey = useRef(uuid())

  useUnsavedWork(preview ? 'Accesorios sin chip sin guardar' : null)

  const read = async (event: FormEvent) => {
    event.preventDefault()
    if (!file) return
    setReading(true)
    setReadError(null)
    setSaved(null)
    const form = new FormData()
    form.append('file', file)
    try {
      const { data } = await request<Preview>('/accessories/chipless/preview', { method: 'POST', body: form })
      setPreview(data)
      setPage(0)
      setOnlyProblems(false)
      setWarehouseId(data.warehouses.length === 1 ? data.warehouses[0].id : '')
      setDefaultFinishId('')
      setFinishIds(data.catalog.finishes.map((f) => f.id))
      setRows(
        data.rows.map((row) => ({
          rowNumber: row.rowNumber,
          referenceText: row.referenceText,
          supplierText: row.supplierText,
          colorText: row.colorText,
          referenceId: row.reference && !row.issues.some((i) => i.field === 'reference' && i.blocking) ? row.reference.id : '',
          supplier: row.supplier ? row.supplier.id : row.supplierText && !row.issues.some((i) => i.field === 'supplier') ? `new:${row.supplierText}` : '',
          quantity: String(row.quantity),
          finishId: row.finish?.id ?? '',
          cost: row.cost ?? '',
          publicPrice: row.publicPrice ?? '',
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

  const setRow = (index: number, field: AccessoryField, value: string) => setRows((current) => current.map((row, i) => (i === index ? withValue(row, field, value) : row)))
  const accessoryOptions = useMemo(() => (preview?.catalog.accessories ?? []).map((option) => ({ id: option.id, code: option.code, label: optionLabel(option) })), [preview])
  const suggestions = useMemo(() => rows.reduce((count, row) => count + row.issues.filter((issue) => issue.suggestion !== undefined).length, 0), [rows])
  const applyAll = () =>
    setRows((current) =>
      current.map((row) => {
        let next = row
        for (const issue of row.issues) if (issue.suggestion !== undefined) next = withValue(next, issue.field, issue.suggestion)
        return next
      }),
    )

  // Rows of accessories that are not in the catalog and have no suggestion.
  const creatable = (row: Row) => row.issues.find((issue) => issue.create && issue.suggestion === undefined)
  const missingAccessories = new Set(rows.flatMap((row) => creatable(row)?.create ?? [])).size
  const createAll = () =>
    setRows((current) =>
      current.map((row) => {
        const issue = creatable(row)
        return issue ? withValue(row, 'reference', `new:${issue.create}`) : row
      }),
    )

  const problemsOf = (row: Row) => {
    const problems = row.issues.filter((issue) => issue.blocking).map((issue) => issue.message)
    const pending = (field: AccessoryField) => row.issues.some((issue) => issue.blocking && issue.field === field)
    if (!row.referenceId && !pending('reference')) problems.push('Elige el accesorio')
    if (!row.supplier && !pending('supplier')) problems.push('Elige el proveedor')
    const quantity = Number(row.quantity || '0')
    if (!pending('quantity') && (!Number.isInteger(quantity) || quantity < 0 || quantity > 1_000_000)) problems.push('Cantidad: un entero de 0 a 1.000.000')
    if (quantity > 0 && !row.finishId && !defaultFinishId && !pending('finish')) problems.push('Elige el color de las unidades (o el color para filas sin color)')
    const cost = amount(row.cost)
    const price = amount(row.publicPrice)
    if (cost === null && !pending('cost')) problems.push('Valor bruto: un valor positivo')
    if (price === null && !pending('price')) problems.push('Valor neto: un valor positivo')
    if (cost !== null && price !== null && withoutVat(price) <= cost && !pending('price')) problems.push('El precio sin IVA no supera el costo')
    return problems
  }
  const problems = rows.map(problemsOf)
  const withProblems = problems.filter((list) => list.length > 0).length
  const indexes = rows.map((_, index) => index).filter((index) => !onlyProblems || problems[index].length > 0)
  const pages = Math.max(1, Math.ceil(indexes.length / 25))
  const currentPage = Math.min(page, pages - 1)
  const units = rows.reduce((sum, row) => sum + (Number(row.quantity) || 0), 0)
  const missing = [
    units > 0 && !warehouseId && 'la bodega de accesorios',
    finishIds.length === 0 && 'al menos un color para los precios',
    withProblems > 0 && `corregir o quitar ${withProblems} ${withProblems === 1 ? 'fila' : 'filas'}`,
  ].filter(Boolean)
  const newSuppliers = [...new Set(rows.filter((row) => row.supplier.startsWith('new:')).map((row) => row.supplier.slice(4)))]

  const newAccessories = [...new Set(rows.filter((row) => row.referenceId.startsWith('new:')).map((row) => row.referenceId.slice(4)))]

  const save = async () => {
    if (!preview) return
    setSaving(true)
    setSaveError(null)
    try {
      const { data } = await request<Saved>('/accessories/chipless', {
        method: 'POST',
        body: {
          operationKey: operationKey.current,
          ...(units > 0 ? { inventoryLocationId: warehouseId } : {}),
          ...(defaultFinishId ? { defaultFinishId } : {}),
          finishIds,
          rows: rows.map((row) => ({
            ...(row.referenceId.startsWith('new:') ? { newReference: row.referenceId.slice(4) } : { referenceId: row.referenceId }),
            ...(row.supplier.startsWith('new:') ? { supplierName: row.supplier.slice(4) } : { supplierId: row.supplier }),
            quantity: Number(row.quantity || '0'),
            ...(row.finishId ? { finishId: row.finishId } : {}),
            cost: parseMoney(row.cost),
            publicPrice: parseMoney(row.publicPrice),
          })),
        },
      })
      setSaved(data)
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
        <h2 className="subtitle">Accesorios sin chip (temporal)</h2>
        <p className="field-hint">
          Mientras no hay canastas: carga el costo y el precio de venta de cada accesorio y las unidades que hay en la bodega de
          accesorios. Se venden con inventario como cualquier accesorio; Accesorios los prepara contando, sin leer chip.
        </p>
        {saved ? (
          <Notice kind="success">
            {saved.replayed ? 'Esta lista ya se había guardado. ' : null}
            {saved.accessories} accesorios con costo y precio ({saved.prices.enabled} precios habilitados
            {saved.prices.kept > 0 ? `, ${saved.prices.kept} quedaron sin habilitar porque ya había uno más caro` : ''}).
            {saved.units > 0 ? ` ${saved.units.toLocaleString('es-CO')} unidades cargadas sin chip.` : ' Sin unidades.'}
            {saved.accessoriesCreated?.length ? ` Accesorios creados: ${saved.accessoriesCreated.map((a) => `${a.description} (${a.code})`).join(', ')}.` : ''}
            {saved.suppliersCreated.length > 0 ? ` Proveedores creados: ${saved.suppliersCreated.join(', ')}.` : ''}
          </Notice>
        ) : null}
        <ol className="import-steps">
          <li>
            <strong>Llena el Excel</strong> con REFERENCIA (la descripción del accesorio), PROVEEDOR, CANTIDAD, COLOR (opcional),
            VALOR BRUTO (costo por unidad sin IVA) y VALOR NETO (precio al público por unidad, con IVA). La plantilla trae la lista
            de accesorios, colores y proveedores. Si tiene lado, escribe DER o IZQ al final: cada lado es un accesorio aparte.
            <div className="actions">
              <DownloadButton path="/accessories/chipless/template" fallbackName="plantilla-accesorios-sin-chip.xlsx" label="Descargar plantilla" busyLabel="Preparando plantilla…" />
            </div>
          </li>
          <li>
            <strong>Sube el archivo.</strong> Verás lo que se reconoció y las correcciones antes de guardar.
            <form className="import-upload" onSubmit={read}>
              <input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
              <button type="submit" className="button" disabled={!file || reading}>
                {reading ? 'Leyendo…' : 'Revisar archivo'}
              </button>
            </form>
          </li>
        </ol>
        {readError ? <Notice kind="error">{readError}</Notice> : null}
        <ChiplessLoads />
      </section>
    )
  }

  return (
    <section className="card">
      <h2 className="subtitle">Accesorios sin chip · {file?.name}</h2>
      {preview.notices.map((notice) => (
        <Notice key={notice} kind="warning">{notice}</Notice>
      ))}
      <div className="form-grid">
        <Field label="Bodega de accesorios (para las unidades)">
          <select value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}>
            <option value="">Elige…</option>
            {preview.warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
        </Field>
        <Field label="Color para filas con unidades y sin color">
          <select value={defaultFinishId} onChange={(e) => setDefaultFinishId(e.target.value)}>
            <option value="">Elige…</option>
            {preview.catalog.finishes.map((f) => <option key={f.id} value={f.id}>{f.code}{f.description ? ` · ${f.description}` : ''}</option>)}
          </select>
        </Field>
      </div>
      <fieldset className="import-fortnights">
        <legend>Colores que reciben el costo y el precio</legend>
        {preview.catalog.finishes.map((f) => (
          <label key={f.id} className="check">
            <input
              type="checkbox"
              checked={finishIds.includes(f.id)}
              onChange={(e) => setFinishIds((current) => (e.target.checked ? [...current, f.id] : current.filter((id) => id !== f.id)))}
            />{' '}
            {f.code}
          </label>
        ))}
      </fieldset>
      <div className="import-summary">
        <span><strong>{rows.length}</strong> {rows.length === 1 ? 'renglón' : 'renglones'}</span>
        <span><strong>{units.toLocaleString('es-CO')}</strong> unidades</span>
        <span className={withProblems > 0 ? 'stock-warning' : undefined}><strong>{withProblems}</strong> con problemas</span>
        {suggestions > 0 ? (
          <button type="button" className="button" onClick={applyAll}>
            Aplicar las {suggestions} {suggestions === 1 ? 'sugerencia' : 'sugerencias'}
          </button>
        ) : null}
        {missingAccessories > 0 ? (
          <button type="button" className="button button-secondary" onClick={createAll}>
            {missingAccessories === 1 ? 'Crear el accesorio que falta' : `Crear los ${missingAccessories} accesorios que faltan`}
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
              <th>Fila</th><th>Accesorio</th><th>Proveedor</th><th className="num">Cantidad</th><th>Color</th>
              <th className="num">Valor bruto</th><th className="num">Valor neto</th><th className="num">Precio sin IVA</th><th>Revisión</th><th />
            </tr>
          </thead>
          <tbody>
            {indexes.slice(currentPage * 25, currentPage * 25 + 25).map((index) => {
              const row = rows[index]
              const rowProblems = problems[index]
              const warnings = row.issues.filter((issue) => !issue.blocking)
              const fixes = row.issues.filter((issue) => issue.suggestion !== undefined)
              const price = amount(row.publicPrice)
              return (
                <tr key={row.rowNumber} className={rowProblems.length > 0 ? 'import-bad' : undefined}>
                  <td data-label="Fila">{row.rowNumber}</td>
                  <td data-label="Accesorio">
                    <SearchPicker
                      label={`Accesorio de la fila ${row.rowNumber}`}
                      value={row.referenceId}
                      onChange={(id) => setRow(index, 'reference', id)}
                      placeholder={`«${row.referenceText || 'sin referencia'}» — escribe…`}
                      options={row.referenceId.startsWith('new:') ? [{ id: row.referenceId, label: `Crear «${row.referenceId.slice(4)}»` }, ...accessoryOptions] : accessoryOptions}
                    />
                  </td>
                  <td data-label="Proveedor">
                    <select value={row.supplier} onChange={(e) => setRow(index, 'supplier', e.target.value)} aria-label={`Proveedor de la fila ${row.rowNumber}`}>
                      <option value="">«{row.supplierText || 'sin proveedor'}» — elige…</option>
                      {row.supplierText && !preview.catalog.suppliers.some((s) => s.name === row.supplierText) ? (
                        <option value={`new:${row.supplierText}`}>Crear «{row.supplierText}» (nacional)</option>
                      ) : null}
                      {preview.catalog.suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                    </select>
                  </td>
                  <td className="num" data-label="Cantidad">
                    <input inputMode="numeric" value={row.quantity} onChange={(e) => setRow(index, 'quantity', e.target.value)} aria-label={`Cantidad de la fila ${row.rowNumber}`} />
                  </td>
                  <td data-label="Color">
                    <select value={row.finishId} onChange={(e) => setRow(index, 'finish', e.target.value)} aria-label={`Color de la fila ${row.rowNumber}`}>
                      <option value="">{row.colorText ? `«${row.colorText}» — elige…` : 'El general'}</option>
                      {preview.catalog.finishes.map((option) => <option key={option.id} value={option.id}>{option.code}</option>)}
                    </select>
                  </td>
                  <td className="num" data-label="Valor bruto">
                    <input inputMode="decimal" value={row.cost} onChange={(e) => setRow(index, 'cost', e.target.value)} aria-label={`Valor bruto de la fila ${row.rowNumber}`} />
                  </td>
                  <td className="num" data-label="Valor neto">
                    <input inputMode="decimal" value={row.publicPrice} onChange={(e) => setRow(index, 'price', e.target.value)} aria-label={`Valor neto de la fila ${row.rowNumber}`} />
                  </td>
                  <td className="num" data-label="Precio sin IVA">{price === null ? '—' : formatMoney(withoutVat(price))}</td>
                  <td data-label="Revisión" className="import-notes">
                    {rowProblems.length === 0 && warnings.length === 0 ? <span className="badge">Lista</span> : null}
                    {rowProblems.map((problem) => <span key={problem} className="import-problem">{problem}</span>)}
                    {warnings.map((issue) => <span key={issue.message} className="import-warning">{issue.message}</span>)}
                    {fixes.map((issue) => (
                      <button key={`${issue.field}|${issue.suggestion}`} type="button" className="text-button" onClick={() => setRow(index, issue.field, issue.suggestion!)}>
                        {issue.suggestionLabel ?? 'Aplicar sugerencia'}
                      </button>
                    ))}
                    {row.issues.filter((issue) => issue.create).map((issue) => (
                      <button key={`create|${issue.create}`} type="button" className="text-button" onClick={() => setRow(index, 'reference', `new:${issue.create}`)}>
                        Crear «{issue.create}» en el catálogo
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
      <p className="field-hint">
        El costo y el precio aplican a todos los colores marcados. Si un accesorio ya tiene un precio habilitado más caro, ese se
        mantiene. Las unidades se suman: no subas dos veces el mismo archivo.
        {newAccessories.length > 0 ? ` Se crearán en el catálogo: ${newAccessories.join(', ')}.` : ''}
        {newSuppliers.length > 0 ? ` Se crearán como proveedores nacionales: ${newSuppliers.join(', ')}.` : ''}
      </p>
      {saveError ? <Notice kind="error">{saveError}</Notice> : null}
      <div className="actions">
        <button type="button" className="button" disabled={saving || rows.length === 0 || missing.length > 0} onClick={() => void save()}>
          {saving ? 'Guardando…' : `Guardar ${rows.length} accesorios${units > 0 ? ` y ${units.toLocaleString('es-CO')} unidades` : ''}`}
        </button>
        <button type="button" className="text-button" onClick={() => { setPreview(null); setRows([]) }}>Descartar</button>
      </div>
      {missing.length > 0 ? <p className="field-hint">Para guardar falta: {missing.join(', ')}.</p> : null}
    </section>
  )
}
