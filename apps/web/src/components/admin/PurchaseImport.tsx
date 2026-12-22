import { useMemo, useState, type FormEvent } from 'react'
import { ApiError, describeError } from '../../api/client'
import { ORIGIN_LABEL, formatMoney, formatUnitCost, type MaterialOrigin, type Supplier } from '../../lib/commerce'
import { todayIso } from '../../lib/format'
import { PURCHASE_DECIMAL, chinaTaxIncluded, priceWithTaxPesos, publicPriceWithoutTax, purchaseDecimal, purchaseLineCost } from '../../lib/purchaseCost'
import { useLoad } from '../../lib/useLoad'
import { useUnsavedWork } from '../../pwa/workGuard'
import { useSession } from '../../session/session-context'
import { DownloadButton } from '../DownloadPdfButton'
import { SearchPicker } from '../SearchPicker'
import { Field, Notice } from '../ui'

// Purchase from Excel (docs/bitacora.md#compras-y-precios-de-venta): download the template, fill
// it, upload it. The server reads it (saving nothing) and says what it
// recognised and what not, with suggested fixes; here they are applied at
// once or row by row, and the draft is saved with the usual endpoint.
//
// The cost Excel of a container (docs/bitacora.md#compra-de-contenedor: PCS, PRECIO
// CHINA X TIRA, SOLUALUMINIOS PUBLICO) is a container purchase: it is tied to
// the packing list and the chip fortnights of the container, and each line
// brings its public price with VAT (rounded to the peso).

type ImportField = 'reference' | 'finish' | 'origin' | 'quantity' | 'gross' | 'discount' | 'tax' | 'publicPrice'

interface Issue {
  field: ImportField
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
  referenceText: string
  colorText: string
  originText: string
  origin: MaterialOrigin | null
  quantity: number | null
  grossAmount: string | null
  discountPercent: string | null
  taxRatePercent: string | null
  publicPrice: string | null
  currentPrice: string | null
  reference: Option | null
  finish: Option | null
  issues: Issue[]
}

interface Unknown {
  text: string
  rows: number[]
  reason: 'missing' | 'accessory'
  suggestions: Option[]
  suggested: string | null
}

interface Preview {
  rows: PreviewRow[]
  unknownReferences: Unknown[]
  unknownColors: Unknown[]
  catalog: { references: Option[]; finishes: Option[] }
  notices: string[]
  // The cost Excel of a container.
  container: boolean
  sheetName: string | null
  // Enabled China sale prices (without VAT) today.
  enabledPrices: { referenceId: string; finishId: string; unitPrice: string }[]
}

interface PackingListOption {
  id: string
  name: string
  arrivalYear: number
  arrivalMonth: number
  arrivalHalf: number
  closedAt: string | null
}

interface PackingListDetail {
  id: string
  chipDate: string
  otherFortnights: { chipDate: string; label: string; bundles: number }[]
  groups: { key: string; expected: { pieces: number }; found: { pieces: number } }[]
}

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
// «2.ª quincena de noviembre de 2026» for the chip date 011226.
const fortnightLabel = (code: string) => `${code[3] === '1' ? '1.ª' : '2.ª'} quincena de ${MONTHS[Number(code.slice(1, 3)) - 1]} de ${2000 + Number(code.slice(4, 6))}`

interface Row {
  rowNumber: number
  referenceText: string
  colorText: string
  referenceId: string
  finishId: string
  // '' = the default origin chosen above.
  origin: MaterialOrigin | ''
  quantity: string
  grossAmount: string
  discountPercent: string
  // '' = the default VAT chosen above.
  taxRatePercent: string
  // Container: public price with VAT (whole pesos) and the current one.
  publicPrice: string
  currentPrice: string | null
  // What the server said; an issue leaves when its field is edited or its
  // suggestion applied.
  issues: Issue[]
}

const optionLabel = (option: Option) => `${option.code}${option.description ? ` · ${option.description}` : ''}`

const toRow = (row: PreviewRow): Row => ({
  rowNumber: row.rowNumber,
  referenceText: row.referenceText,
  colorText: row.colorText,
  referenceId: row.reference?.id ?? '',
  finishId: row.finish?.id ?? '',
  origin: row.origin ?? '',
  quantity: row.quantity === null ? '' : String(row.quantity),
  grossAmount: row.grossAmount ?? '',
  discountPercent: row.discountPercent ?? '0',
  taxRatePercent: row.taxRatePercent ?? '',
  publicPrice: row.publicPrice ?? '',
  currentPrice: row.currentPrice,
  issues: row.issues,
})

const FIELD_KEY: Record<ImportField, keyof Row> = {
  reference: 'referenceId',
  finish: 'finishId',
  origin: 'origin',
  quantity: 'quantity',
  gross: 'grossAmount',
  discount: 'discountPercent',
  tax: 'taxRatePercent',
  publicPrice: 'publicPrice',
}

// A field changed: its value, and the server's notes about it are done.
const withValue = (row: Row, field: ImportField, value: string): Row => ({
  ...row,
  [FIELD_KEY[field]]: value,
  issues: row.issues.filter((issue) => issue.field !== field),
})

interface Defaults {
  origin: MaterialOrigin | ''
  tax: string
}

// What still prevents saving a row, with the current values. The server's
// own message is kept while its field has not been touched (it says what
// the cell had, e.g. «mil» is not a number).
function problemsOf(row: Row, defaults: Defaults, supplier: Supplier | undefined, container: boolean): string[] {
  const problems = row.issues.filter((issue) => issue.blocking).map((issue) => issue.message)
  const pending = (field: ImportField) => row.issues.some((issue) => issue.blocking && issue.field === field)
  const origin = row.origin || defaults.origin
  const tax = row.taxRatePercent || defaults.tax
  if (!row.referenceId && !pending('reference')) problems.push('Elige la referencia')
  if (!row.finishId && !pending('finish')) problems.push('Elige el color')
  if (!origin && !pending('origin')) problems.push('Elige el origen (o el origen para filas sin origen)')
  else if (origin && supplier && !supplier.origins.includes(origin)) problems.push(`El proveedor no está habilitado para material de origen ${ORIGIN_LABEL[origin]}`)
  const quantity = Number(row.quantity)
  if (!pending('quantity') && (!Number.isInteger(quantity) || quantity < 1)) problems.push('Perfiles: escribe un número entero mayor que 0')
  const gross = purchaseDecimal(row.grossAmount)
  if (!pending('gross') && (!PURCHASE_DECIMAL.test(gross) || Number(gross) <= 0)) problems.push('Valor bruto: escribe un valor mayor que 0')
  const discount = purchaseDecimal(row.discountPercent || '0')
  // Container: Chinese, and a public price (with VAT) above the cost.
  if (container) {
    if (origin && origin !== 'CHINA') problems.push('Una compra de contenedor es de origen China')
    if (!pending('publicPrice')) {
      const cost = purchaseLineCost({ ...row, taxRatePercent: '0' }, true)
      if (!/^[1-9]\d{0,11}$/.test(row.publicPrice.trim())) problems.push('Precio público: escribe pesos enteros, mayor que 0')
      else if (cost && publicPriceWithoutTax(Number(row.publicPrice)) <= cost.unitCost) problems.push('El precio público sin IVA no supera el costo por tira')
    }
  }
  // China (container): the value carries the VAT; no discount nor VAT rate.
  if (chinaTaxIncluded(origin)) {
    if (!pending('discount') && Number(discount) !== 0) problems.push('China (contenedor): sin descuento; el valor va con el IVA incluido')
    return problems
  }
  if (!pending('discount') && (!PURCHASE_DECIMAL.test(discount) || Number(discount) > 100)) problems.push('Descuento: entre 0 y 100')
  const taxValue = purchaseDecimal(tax)
  if (!pending('tax') && (!PURCHASE_DECIMAL.test(taxValue) || Number(taxValue) > 100)) problems.push('IVA: entre 0 y 100 (o el IVA para filas sin IVA)')
  return problems
}

export function PurchaseImport({
  suppliers,
  onSaved,
  onCancel,
}: {
  suppliers: Supplier[]
  onSaved: (purchaseId: string) => void
  onCancel: () => void
}) {
  const { request } = useSession()
  const [file, setFile] = useState<File | null>(null)
  const [reading, setReading] = useState(false)
  const [readError, setReadError] = useState<{ message: string; issues: string[] } | null>(null)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [rows, setRows] = useState<Row[]>([])
  const [header, setHeader] = useState({ supplierId: '', documentNumber: '', documentDate: todayIso() })
  const [defaults, setDefaults] = useState<Defaults>({ origin: '', tax: '19' })
  const [onlyProblems, setOnlyProblems] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  // Container: its packing list and the chip fortnights of its bundles (null =
  // the packing list's own fortnight).
  const [packingListId, setPackingListId] = useState('')
  const [chosenFortnights, setChosenFortnights] = useState<string[] | null>(null)
  // The cost Excel may price the stock without chip instead of a container
  // (docs/bitacora.md#inventario-sin-chip): no packing list nor fortnights.
  const [forChipless, setForChipless] = useState(false)

  useUnsavedWork(preview ? 'Compra desde Excel sin guardar' : null)

  const supplier = suppliers.find((s) => s.id === header.supplierId)
  const container = preview?.container === true
  const chipless = container && forChipless
  const packingLists = useLoad<PackingListOption[]>(container && !chipless ? '/packing-lists' : null)
  const packingDetail = useLoad<PackingListDetail>(container && !chipless && packingListId ? `/packing-lists/${encodeURIComponent(packingListId)}` : null)
  const detail = packingDetail.data?.id === packingListId ? packingDetail.data : null
  const fortnights = chosenFortnights ?? (detail ? [detail.chipDate] : [])
  const fortnightOptions = detail
    ? [{ chipDate: detail.chipDate, label: `${fortnightLabel(detail.chipDate)} (la del packing list)`, bundles: null as number | null }, ...detail.otherFortnights]
    : []
  const toggleFortnight = (code: string) => setChosenFortnights(fortnights.includes(code) ? fortnights.filter((c) => c !== code) : [...fortnights, code].sort())
  // Pieces of the packing list and registered with chip, per reference and color.
  const packingByKey = useMemo(() => new Map((detail?.groups ?? []).map((g) => [g.key, g])), [detail])
  // The enabled price today (without VAT), per reference and color.
  const enabledByKey = useMemo(() => new Map((preview?.enabledPrices ?? []).map((p) => [`${p.referenceId}|${p.finishId}`, Number(p.unitPrice)])), [preview])

  const read = async (event: FormEvent) => {
    event.preventDefault()
    if (!file) return
    setReading(true)
    setReadError(null)
    const form = new FormData()
    form.append('file', file)
    try {
      const { data } = await request<Preview>('/purchases/import', { method: 'POST', body: form })
      setPreview(data)
      setRows(data.rows.map(toRow))
      setOnlyProblems(false)
      if (data.container) {
        // China; the invoice number is the sheet's name («Invoice SLU-GY260425»).
        setDefaults((d) => ({ ...d, origin: 'CHINA' }))
        const china = suppliers.filter((s) => s.origins.includes('CHINA'))
        setHeader((h) => ({
          ...h,
          supplierId: h.supplierId || (china.length === 1 ? china[0].id : ''),
          documentNumber: h.documentNumber || (data.sheetName ?? '').replace(/^invoice\s*/i, '').trim(),
        }))
      }
    } catch (err) {
      const issues = err instanceof ApiError ? (err.data as { issues?: unknown } | null)?.issues : undefined
      setReadError({ message: describeError(err), issues: Array.isArray(issues) ? issues.filter((i): i is string => typeof i === 'string').slice(1) : [] })
    } finally {
      setReading(false)
    }
  }

  const chooseSupplier = (supplierId: string) => {
    setHeader({ ...header, supplierId })
    // A supplier of a single origin: that origin for the rows without one.
    const chosen = suppliers.find((s) => s.id === supplierId)
    if (chosen && chosen.origins.length === 1) setDefaults((d) => ({ ...d, origin: chosen.origins[0] }))
  }

  const setRow = (index: number, field: ImportField, value: string) => setRows((current) => current.map((row, i) => (i === index ? withValue(row, field, value) : row)))

  // One choice fixes every row that wrote the same unknown text.
  const fixGroup = (field: 'reference' | 'finish', text: string, id: string) =>
    setRows((current) => current.map((row) => ((field === 'reference' ? row.referenceText : row.colorText) === text ? withValue(row, field, id) : row)))

  const remove = (index: number) => setRows((current) => current.filter((_, i) => i !== index))

  // Every suggestion at once: the catalog entries proposed for the unknown
  // texts and the fixes proposed on each row.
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

  const problems = useMemo(() => rows.map((row) => problemsOf(row, defaults, supplier, container)), [rows, defaults, supplier, container])
  const withProblems = problems.filter((list) => list.length > 0).length
  const totals = useMemo(
    () =>
      rows.reduce(
        (sum, row) => {
          const cost = purchaseLineCost({ ...row, taxRatePercent: row.taxRatePercent || defaults.tax }, chinaTaxIncluded(row.origin || defaults.origin))
          return cost ? { gross: sum.gross + cost.gross, total: sum.total + cost.total, profiles: sum.profiles + Number(row.quantity) } : sum
        },
        { gross: 0, total: 0, profiles: 0 },
      ),
    [rows, defaults.tax, defaults.origin],
  )
  const headerMissing = [
    !header.supplierId && 'el proveedor',
    !header.documentNumber.trim() && 'el número de documento',
    !header.documentDate && 'la fecha',
    container && !chipless && !packingListId && 'el packing list del contenedor',
    container && !chipless && packingListId && fortnights.length === 0 && 'las quincenas de los chips',
  ].filter(Boolean)

  // Container: which price stays enabled (the most expensive one).
  const priceOutcome = (row: Row) => {
    if (!/^[1-9]\d{0,11}$/.test(row.publicPrice.trim())) return null
    const enabled = enabledByKey.get(`${row.referenceId}|${row.finishId}`)
    const price = publicPriceWithoutTax(Number(row.publicPrice))
    if (enabled === undefined) return { enables: true, text: 'Se habilita' }
    if (price > enabled) return { enables: true, text: `Se habilita (sube de ${formatMoney(priceWithTaxPesos(enabled))})` }
    return { enables: false, text: `Se mantiene ${formatMoney(priceWithTaxPesos(enabled))} (más caro)` }
  }

  const save = async () => {
    setSaving(true)
    setSaveError(null)
    try {
      const { data } = await request<{ id: string }>('/purchases', {
        method: 'POST',
        body: {
          supplierId: header.supplierId,
          documentNumber: header.documentNumber.trim(),
          documentDate: header.documentDate,
          ...(chipless ? { chiplessPricing: true } : container ? { packingListId, containerFortnights: fortnights } : {}),
          lines: rows.map((row) => {
            const origin = row.origin || defaults.origin
            const china = chinaTaxIncluded(origin)
            return {
              referenceId: row.referenceId,
              finishId: row.finishId,
              origin,
              quantity: Number(row.quantity),
              grossAmount: purchaseDecimal(row.grossAmount),
              // China: the value carries the VAT; no discount.
              discountPercent: china ? '0' : purchaseDecimal(row.discountPercent || '0'),
              taxRatePercent: china ? '0' : purchaseDecimal(row.taxRatePercent || defaults.tax),
              ...(container ? { publicPrice: row.publicPrice.trim() } : {}),
            }
          }),
        },
      })
      onSaved(data.id)
    } catch (err) {
      setSaveError(describeError(err))
    } finally {
      setSaving(false)
    }
  }

  if (!preview) {
    return (
      <section className="card import-start">
        <h2 className="subtitle">Compra desde Excel</h2>
        <ol className="import-steps">
          <li>
            <strong>Descarga la plantilla</strong> y llénala con una fila por referencia y color: perfiles y valor (o precio
            unitario). China (contenedor): el valor con el IVA ya incluido, sin descuento. Nacional, como en la factura: valor sin
            IVA, descuento e IVA. Trae las hojas «Referencias» y «Colores» para copiar los códigos. También se puede subir el
            <strong> Excel de costos del contenedor</strong> (REF, COLOR, PCS, PRECIO CHINA X TIRA, SOLUALUMINIOS PUBLICO): queda
            como compra del contenedor, ligada a su packing list, con su precio al público.
            <div className="actions">
              <DownloadButton path="/purchases/import/template" fallbackName="plantilla-compra.xlsx" label="Descargar plantilla" busyLabel="Preparando plantilla…" />
            </div>
          </li>
          <li>
            <strong>Sube el archivo lleno.</strong> Verás lo que se reconoció y las correcciones sugeridas antes de guardar. Nada
            se guarda hasta que pulses «Guardar borrador», y la compra queda en borrador hasta que la confirmes.
            <form className="import-upload" onSubmit={read}>
              <input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
              <button type="submit" className="button" disabled={!file || reading}>
                {reading ? 'Leyendo…' : 'Revisar archivo'}
              </button>
            </form>
          </li>
        </ol>
        {readError ? (
          <Notice kind="error">
            {readError.message}
            {readError.issues.length > 0 ? <ul>{readError.issues.map((issue) => <li key={issue}>{issue}</li>)}</ul> : null}
          </Notice>
        ) : null}
        <div className="actions">
          <button type="button" className="text-button" onClick={onCancel}>Volver a compras</button>
        </div>
      </section>
    )
  }

  const unknownReferences = preview.unknownReferences.filter((group) => rows.some((row) => row.referenceText === group.text && !row.referenceId))
  const unknownColors = preview.unknownColors.filter((group) => rows.some((row) => row.colorText === group.text && !row.finishId))
  const visible = rows.map((row, index) => ({ row, index })).filter(({ index }) => !onlyProblems || problems[index].length > 0)

  return (
    <section className="card">
      <h2 className="subtitle">{chipless ? 'Precios del inventario sin chip' : container ? 'Compra de contenedor' : 'Compra desde Excel'} · {file?.name}</h2>
      {container ? (
        <fieldset className="import-fortnights">
          <legend>¿Para qué es este Excel de costos?</legend>
          <label className="check">
            <input type="radio" name="cost-target" checked={!forChipless} onChange={() => setForChipless(false)} /> Compra de un contenedor (con su packing list)
          </label>
          <label className="check">
            <input type="radio" name="cost-target" checked={forChipless} onChange={() => setForChipless(true)} /> Precios y costo del inventario sin chip (temporal)
          </label>
        </fieldset>
      ) : null}
      {chipless ? (
        <p className="field-hint">
          Se toma el PRECIO CHINA X TIRA como costo con IVA incluido y el SOLUALUMINIOS PUBLICO (con IVA, redondeado al peso) como
          precio de venta. Al confirmar, el inventario sin chip (China) de cada referencia y color que aún no tiene costo recibe ese
          costo, y el precio se habilita si es más caro que el habilitado (nunca baja solo). No suma inventario: los perfiles del
          Excel solo quedan como documento. El inventario sin chip que se cargue después toma solo este costo.
        </p>
      ) : container ? (
        <p className="field-hint">
          Excel de costos del contenedor: se toma el PRECIO CHINA X TIRA como costo con IVA incluido y el SOLUALUMINIOS PUBLICO
          (con IVA, redondeado al peso) como precio de venta. Al confirmar la compra, los paquetes con chip del packing list en
          las quincenas elegidas reciben ese costo, y el precio se habilita si es más caro que el habilitado (nunca baja solo).
        </p>
      ) : null}
      {preview.notices.map((notice) => (
        <Notice key={notice} kind="warning">{notice}</Notice>
      ))}

      <div className="form-grid">
        <Field label="Proveedor">
          <select value={header.supplierId} onChange={(e) => chooseSupplier(e.target.value)}>
            <option value="">Elige…</option>
            {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </Field>
        <Field label="Número de documento"><input value={header.documentNumber} onChange={(e) => setHeader({ ...header, documentNumber: e.target.value })} /></Field>
        <Field label="Fecha"><input type="date" value={header.documentDate} onChange={(e) => setHeader({ ...header, documentDate: e.target.value })} /></Field>
        {chipless ? null : container ? (
          <Field label="Packing list del contenedor">
            <select
              value={packingListId}
              onChange={(e) => {
                setPackingListId(e.target.value)
                setChosenFortnights(null)
              }}
            >
              <option value="">Elige…</option>
              {(packingLists.data ?? []).map((list) => (
                <option key={list.id} value={list.id}>
                  {list.name} · {fortnightLabel(`0${String(list.arrivalMonth).padStart(2, '0')}${list.arrivalHalf}${String(list.arrivalYear % 100).padStart(2, '0')}`)}
                  {list.closedAt ? ' (cerrado)' : ''}
                </option>
              ))}
            </select>
          </Field>
        ) : (
          <>
            <Field label="Origen para filas sin origen">
              <select value={defaults.origin} onChange={(e) => setDefaults({ ...defaults, origin: e.target.value as MaterialOrigin | '' })}>
                <option value="">Elige…</option>
                <option value="NATIONAL">Nacional</option>
                <option value="CHINA">China</option>
              </select>
            </Field>
            <Field label="IVA para filas nacionales sin IVA (%)">
              <input inputMode="decimal" value={defaults.tax} onChange={(e) => setDefaults({ ...defaults, tax: e.target.value })} />
            </Field>
          </>
        )}
      </div>
      {container && !chipless && detail ? (
        <fieldset className="import-fortnights">
          <legend>Quincenas de los chips de este contenedor</legend>
          <p className="field-hint">
            Solo los paquetes con chip de estas quincenas (y de las referencias y colores de la compra) reciben el costo. Marca las que
            se grabaron en los chips de este contenedor.
          </p>
          {fortnightOptions.map((option) => (
            <label key={option.chipDate} className="check">
              <input type="checkbox" checked={fortnights.includes(option.chipDate)} onChange={() => toggleFortnight(option.chipDate)} />{' '}
              {option.label} <span className="mono">{option.chipDate}</span>
              {option.bundles !== null ? ` · ${option.bundles} paquetes en el packing list` : ''}
            </label>
          ))}
        </fieldset>
      ) : null}
      {container && !chipless && packingDetail.error ? <Notice kind="error">{packingDetail.error}</Notice> : null}

      {unknownReferences.length > 0 || unknownColors.length > 0 || suggestions > 0 ? (
        <section className="import-fixes" aria-label="Correcciones sugeridas">
          <div className="import-fixes-head">
            <h3>Correcciones</h3>
            {suggestions > 0 ? (
              <button type="button" className="button" onClick={applyAll}>
                Aplicar las {suggestions} {suggestions === 1 ? 'sugerencia' : 'sugerencias'}
              </button>
            ) : null}
          </div>
          <p className="field-hint">
            Lo que no está en el catálogo se corrige una vez para todas las filas que lo usan. Revisa las sugerencias antes de
            aplicarlas.
          </p>
          {[
            ...unknownReferences.map((group) => ({ group, field: 'reference' as const, options: preview.catalog.references, noun: 'Referencia' })),
            ...unknownColors.map((group) => ({ group, field: 'finish' as const, options: preview.catalog.finishes, noun: 'Color' })),
          ].map(({ group, field, options, noun }) => (
            <div key={`${field}|${group.text}`} className="import-fix">
              <span>
                <strong>{noun} «{group.text}»</strong>{' '}
                <small>
                  {group.reason === 'accessory' ? 'es un accesorio (no va en compras de perfiles)' : 'no está en el catálogo'} · {group.rows.length}{' '}
                  {group.rows.length === 1 ? 'fila' : 'filas'} ({group.rows.slice(0, 8).join(', ')}{group.rows.length > 8 ? '…' : ''})
                </small>
              </span>
              {field === 'reference' ? (
                <SearchPicker
                  label={`${noun} para «${group.text}»`}
                  value=""
                  onChange={(id) => id && fixGroup(field, group.text, id)}
                  placeholder={group.suggestions.length > 0 ? 'Escribe o elige: parecidas primero' : 'Escribe la referencia del catálogo'}
                  options={[
                    ...group.suggestions.map((option) => ({ id: option.id, code: option.code, label: `${optionLabel(option)}${option.id === group.suggested ? ' (sugerida)' : ' (parecida)'}` })),
                    ...referenceOptions.filter((option) => !group.suggestions.some((s) => s.id === option.id)),
                  ]}
                />
              ) : (
              <select aria-label={`${noun} para «${group.text}»`} value="" onChange={(e) => e.target.value && fixGroup(field, group.text, e.target.value)}>
                <option value="">{group.suggestions.length > 0 ? 'Elige: parecidas primero…' : 'Elige del catálogo…'}</option>
                {group.suggestions.length > 0 ? (
                  <optgroup label="Parecidas">
                    {group.suggestions.map((option) => (
                      <option key={option.id} value={option.id}>
                        {optionLabel(option)}
                        {option.id === group.suggested ? ' (sugerida)' : ''}
                      </option>
                    ))}
                  </optgroup>
                ) : null}
                <optgroup label="Todo el catálogo">
                  {options.map((option) => <option key={option.id} value={option.id}>{optionLabel(option)}</option>)}
                </optgroup>
              </select>
              )}
            </div>
          ))}
        </section>
      ) : null}

      <div className="import-summary">
        <span><strong>{rows.length}</strong> {rows.length === 1 ? 'renglón' : 'renglones'}</span>
        <span><strong>{totals.profiles.toLocaleString('es-CO')}</strong> perfiles</span>
        {container ? (
          <span>Costo total con IVA <strong>{formatMoney(totals.total)}</strong></span>
        ) : (
          <>
            <span>Valor bruto <strong>{formatMoney(totals.gross)}</strong> <small>(China con IVA, Nacional sin IVA)</small></span>
            <span>Total con IVA <strong>{formatMoney(totals.total)}</strong></span>
          </>
        )}
        <span className={withProblems > 0 ? 'stock-warning' : undefined}>
          <strong>{withProblems}</strong> con problemas
        </span>
        <label className="check">
          <input type="checkbox" checked={onlyProblems} onChange={(e) => setOnlyProblems(e.target.checked)} /> Ver solo filas con problemas
        </label>
      </div>

      <div className="table-wrap">
        <table className="import-table">
          <thead>
            {container ? (
              <tr>
                <th>Fila</th><th>Referencia</th><th>Color</th><th className="num">Perfiles</th><th className="num">Total con IVA</th>
                <th className="num">Costo por tira</th><th className="num">Precio público con IVA</th><th className="num">Actual</th>
                <th>Precio habilitado</th><th className="num">Packing list</th><th>Revisión</th><th />
              </tr>
            ) : (
              <tr>
                <th>Fila</th><th>Referencia</th><th>Color</th><th>Origen</th><th className="num">Perfiles</th><th className="num">Valor bruto (China con IVA)</th>
                <th className="num">Desc. %</th><th className="num">IVA %</th><th className="num">Costo por perfil</th><th>Revisión</th><th />
              </tr>
            )}
          </thead>
          <tbody>
            {visible.map(({ row, index }) => {
              if (container) {
                const cost = purchaseLineCost({ ...row, taxRatePercent: '0' }, true)
                const rowProblems = problems[index]
                const warnings = row.issues.filter((issue) => !issue.blocking)
                const fixes = row.issues.filter((issue) => issue.suggestion !== undefined)
                const outcome = priceOutcome(row)
                const current = row.currentPrice === null ? null : Number(row.currentPrice)
                const difference = current && /^\d+$/.test(row.publicPrice.trim()) ? (Number(row.publicPrice) - current) / current : null
                const packing = packingByKey.get(`${row.referenceId}|${row.finishId}`)
                return (
                  <tr key={row.rowNumber} className={rowProblems.length > 0 ? 'import-bad' : undefined}>
                    <td data-label="Fila">{row.rowNumber}</td>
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
                    <td className="num" data-label="Perfiles">
                      <input inputMode="numeric" value={row.quantity} onChange={(e) => setRow(index, 'quantity', e.target.value)} aria-label={`Perfiles de la fila ${row.rowNumber}`} />
                    </td>
                    <td className="num" data-label="Total con IVA">
                      <input inputMode="decimal" value={row.grossAmount} onChange={(e) => setRow(index, 'gross', e.target.value)} aria-label={`Total con IVA de la fila ${row.rowNumber}`} />
                    </td>
                    <td className="num" data-label="Costo por tira">{cost ? formatUnitCost(cost.unitCost.toFixed(6)) : '—'}</td>
                    <td className="num" data-label="Precio público con IVA">
                      <input inputMode="numeric" value={row.publicPrice} onChange={(e) => setRow(index, 'publicPrice', e.target.value)} aria-label={`Precio público con IVA de la fila ${row.rowNumber}`} />
                    </td>
                    <td className="num" data-label="Actual">
                      {current === null ? '—' : formatMoney(current)}
                      {difference !== null && Math.abs(difference) > 0.1 ? (
                        <span className="import-warning"> {difference > 0 ? '+' : ''}{Math.round(difference * 100)} %</span>
                      ) : null}
                    </td>
                    <td data-label="Precio habilitado">{outcome ? <span className={outcome.enables ? undefined : 'import-warning'}>{outcome.text}</span> : '—'}</td>
                    <td className="num" data-label="Packing list">
                      {packing ? `${packing.expected.pieces.toLocaleString('es-CO')} · con chip ${packing.found.pieces.toLocaleString('es-CO')}` : detail ? 'No está' : '—'}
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
                      <button type="button" className="text-button danger" onClick={() => remove(index)} aria-label={`Quitar la fila ${row.rowNumber}`}>
                        Quitar
                      </button>
                    </td>
                  </tr>
                )
              }
              const china = chinaTaxIncluded(row.origin || defaults.origin)
              const cost = purchaseLineCost({ ...row, taxRatePercent: row.taxRatePercent || defaults.tax }, china)
              const rowProblems = problems[index]
              const warnings = row.issues.filter((issue) => !issue.blocking)
              const fixes = row.issues.filter((issue) => issue.suggestion !== undefined)
              return (
                <tr key={row.rowNumber} className={rowProblems.length > 0 ? 'import-bad' : undefined}>
                  <td data-label="Fila">{row.rowNumber}</td>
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
                    <select value={row.origin} onChange={(e) => setRow(index, 'origin', e.target.value)} aria-label={`Origen de la fila ${row.rowNumber}`}>
                      <option value="">{defaults.origin ? `${ORIGIN_LABEL[defaults.origin]} (general)` : '—'}</option>
                      <option value="NATIONAL">Nacional</option>
                      <option value="CHINA">China</option>
                    </select>
                  </td>
                  <td className="num" data-label="Perfiles">
                    <input inputMode="numeric" value={row.quantity} onChange={(e) => setRow(index, 'quantity', e.target.value)} aria-label={`Perfiles de la fila ${row.rowNumber}`} />
                  </td>
                  <td className="num" data-label={china ? 'Valor con IVA incluido' : 'Valor bruto sin IVA'}>
                    <input inputMode="decimal" value={row.grossAmount} onChange={(e) => setRow(index, 'gross', e.target.value)} aria-label={`Valor bruto de la fila ${row.rowNumber}`} />
                  </td>
                  <td className="num" data-label="Desc. %">
                    {china && Number(purchaseDecimal(row.discountPercent || '0')) === 0 ? (
                      '—'
                    ) : (
                      <input inputMode="decimal" value={row.discountPercent} onChange={(e) => setRow(index, 'discount', e.target.value)} aria-label={`Descuento de la fila ${row.rowNumber}`} />
                    )}
                  </td>
                  <td className="num" data-label="IVA %">
                    {china ? 'Incluido' : <input
                      inputMode="decimal"
                      value={row.taxRatePercent}
                      placeholder={defaults.tax}
                      onChange={(e) => setRow(index, 'tax', e.target.value)}
                      aria-label={`IVA de la fila ${row.rowNumber}`}
                    />}
                  </td>
                  <td className="num" data-label="Costo por perfil">{cost ? formatUnitCost(cost.unitCost.toFixed(6)) : '—'}</td>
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
                    <button type="button" className="text-button danger" onClick={() => remove(index)} aria-label={`Quitar la fila ${row.rowNumber}`}>
                      Quitar
                    </button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      {saveError ? <Notice kind="error">{saveError}</Notice> : null}
      {rows.length === 0 ? <Notice kind="warning">Quitaste todas las filas: no hay nada que guardar.</Notice> : null}
      <div className="actions">
        <button type="button" className="button" disabled={saving || rows.length === 0 || withProblems > 0 || headerMissing.length > 0} onClick={() => void save()}>
          {saving ? 'Guardando…' : `Guardar borrador (${rows.length} ${rows.length === 1 ? 'renglón' : 'renglones'})`}
        </button>
        <button
          type="button"
          className="text-button"
          onClick={() => {
            setPreview(null)
            setRows([])
            setFile(null)
          }}
        >
          Subir otro archivo
        </button>
        <button type="button" className="text-button" onClick={onCancel}>Descartar</button>
      </div>
      {withProblems > 0 || headerMissing.length > 0 ? (
        <p className="field-hint">
          Para guardar falta:{' '}
          {[...headerMissing, withProblems > 0 ? `corregir o quitar ${withProblems} ${withProblems === 1 ? 'fila' : 'filas'} con problemas` : null].filter(Boolean).join(', ')}.
        </p>
      ) : null}
    </section>
  )
}
