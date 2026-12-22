import { useState } from 'react'
import { describeError } from '../../api/client'
import type { Page } from '../../api/types'
import { ORIGIN_LABEL, formatMoney, formatUnitCost, type MaterialOrigin, type Supplier } from '../../lib/commerce'
import { EMPTY_CATALOG, type CatalogValue } from '../../lib/forms'
import { todayIso } from '../../lib/format'
import { chinaTaxIncluded, priceWithTaxPesos, publicPriceWithoutTax, purchaseDecimal, purchaseLineCost } from '../../lib/purchaseCost'
import { queryString, useLoad } from '../../lib/useLoad'
import { uuid } from '../../lib/uuid'
import { useUnsavedWork } from '../../pwa/workGuard'
import { useSession } from '../../session/session-context'
import { CatalogSelectors } from '../CatalogSelectors'
import { Field, FilterPanel, Notice } from '../ui'
import { PurchaseImport } from './PurchaseImport'

interface PurchaseRow {
  id: string
  documentNumber: string
  documentDate: string
  currency: string
  status: 'DRAFT' | 'CONFIRMED'
  documentTotal: string
  supplier: { name: string }
}

export interface PurchaseLineDetail {
  id: string
  lineNo: number
  referenceId: string
  finishId: string
  origin: MaterialOrigin
  // Current rule: gross WITHOUT VAT -> discount -> VAT on the discounted base.
  taxOnNet: boolean
  // Gross WITH VAT -> discount (VAT not separated): China container lines,
  // and national lines recorded with the previous rule.
  grossIncludesTax: boolean
  grossAmount: string
  lineDiscountValue: string
  lineDiscountAmount: string
  netAmount: string
  taxRatePercent: string | null
  taxAmount: string
  costAmountCop: string
  // Container purchase: public price with VAT (whole pesos) and the sale
  // prices created from the line when it was confirmed.
  publicPrice: string | null
  salePrices: { id: string; unitPrice: string; enabled: boolean }[]
  profiles: number
  unitCostCop: string | null
  reference: { code: string; description: string | null }
  finish: { code: string; description: string | null }
  lots: { id: string; code: string }[]
}

export interface PurchaseDetail extends PurchaseRow {
  supplierId: string
  grossTotal: string
  lineDiscountTotal: string
  netTotal: string
  taxTotal: string
  issues: string[]
  lines: PurchaseLineDetail[]
  // Container purchase (docs/bitacora.md#compra-de-contenedor).
  packingListId: string | null
  containerFortnights: string[]
  packingList: { id: string; name: string } | null
  container: ContainerSummary | null
  // Prices of the stock without chip (docs/bitacora.md#inventario-sin-chip): the cost
  // Excel without a packing list; same summary, of the lots without chip.
  chiplessPricing: boolean
  chipless: ContainerSummary | null
}

interface Tally {
  bundles: number
  profiles: number
}

interface ContainerSummary {
  fortnights: { code: string; label: string }[]
  lines: {
    lineId: string
    inContainer: Tally
    toTake: Tally
    otherCost: Tally
    otherProvenance: Tally
    enabledPrice: { unitPrice: string; fromThisLine: boolean } | null
  }[]
}

interface LineDraft {
  key: string
  catalog: CatalogValue
  origin: MaterialOrigin
  quantity: string
  grossAmount: string
  discountPercent: string
  taxRatePercent: string
  lotIds: string
  // The quantity was filled from the selected lots (not typed): it follows
  // the selection until the user edits it.
  quantityFromLots: boolean
  // Container purchase: public price with VAT, whole pesos.
  publicPrice: string
}

interface LotOption {
  id: string
  code: string
  origin: MaterialOrigin
  unitCost: string | null
  supplier: { name: string } | null
  reference: { code: string }
  finish: { code: string; description: string | null }
  totals: { bundles: number; profiles: number; inStock: number; pendingBundles: number; pendingProfiles: number }
}

const plural = (count: number, one: string, many: string) => `${count.toLocaleString('es-CO')} ${count === 1 ? one : many}`

// What a lot holds: bundles and profiles that came in (an exit does not
// change what the purchase documents) plus, for China, what is still announced.
function lotContents(totals: LotOption['totals']) {
  const parts = [`${plural(totals.bundles, 'paquete', 'paquetes')} · ${plural(totals.profiles, 'perfil', 'perfiles')}`]
  if (totals.pendingBundles > 0) parts.push(`por recibir ${plural(totals.pendingBundles, 'paquete', 'paquetes')} · ${plural(totals.pendingProfiles, 'perfil', 'perfiles')}`)
  return parts.join(' + ')
}

// `origin`: the supplier's, when it sells a single one (a China-only
// supplier never gets a «Nacional» line by default).
const emptyLine = (origin: MaterialOrigin = 'NATIONAL'): LineDraft => ({
  key: uuid(),
  catalog: EMPTY_CATALOG,
  origin,
  quantity: '',
  grossAmount: '',
  discountPercent: '0',
  // Usual rate, editable (0 if the purchase has no VAT).
  taxRatePercent: '19',
  lotIds: '',
  quantityFromLots: false,
  publicPrice: '',
})

const dec = purchaseDecimal

// Profiles a lot documents: what came in plus, for China, what is still announced.
const lotProfiles = (lot: LotOption) => lot.totals.profiles + lot.totals.pendingProfiles

// `onChange` receives the selected lots and their profiles, so the line can
// take its quantity from them.
// `onOrigin`: offered when this material has lots pending only in the other origin.
function LotPicker({
  line,
  onChange,
  onOrigin,
}: {
  line: LineDraft
  onChange: (lotIds: string, profiles: number) => void
  onOrigin?: (origin: MaterialOrigin) => void
}) {
  const enc = encodeURIComponent
  const material = line.catalog.referenceId && line.catalog.finishId ? `/lots?referenceId=${enc(line.catalog.referenceId)}&finishId=${enc(line.catalog.finishId)}` : null
  const lots = useLoad<Page<LotOption>>(material ? `${material}&origin=${line.origin}&costPending=true&pageSize=50` : null)
  // None in this origin: are there in the other one? (the usual mistake)
  const other: MaterialOrigin = line.origin === 'CHINA' ? 'NATIONAL' : 'CHINA'
  const elsewhere = useLoad<Page<LotOption>>(material && lots.data && lots.data.items.length === 0 ? `${material}&origin=${other}&costPending=true&pageSize=1` : null)
  const elsewhereCount = elsewhere.data?.total ?? 0
  const chosen = line.lotIds ? line.lotIds.split(',') : []
  const items = lots.data?.items ?? []
  const selected = items.filter((lot) => chosen.includes(lot.id))
  const sum = (key: keyof LotOption['totals']) => selected.reduce((total, lot) => total + lot.totals[key], 0)
  const lineProfiles = Number(line.quantity)
  const selectedProfiles = sum('profiles') + sum('pendingProfiles')
  const hint =
    selected.length === 0
      ? 'Lotes de ese material y origen con costo pendiente.'
      : `Seleccionado: ${lotContents({ bundles: sum('bundles'), profiles: sum('profiles'), inStock: sum('inStock'), pendingBundles: sum('pendingBundles'), pendingProfiles: sum('pendingProfiles') })}` +
        (Number.isInteger(lineProfiles) && lineProfiles > 0 && lineProfiles !== selectedProfiles
          ? `. El renglón dice ${plural(lineProfiles, 'perfil', 'perfiles')}: revisa que correspondan.`
          : '.')
  // Checkboxes, not a multiple select: the text wraps, so the contents of
  // each lot stay readable on a phone.
  return (
    <div className="field field-wide">
      <span className="field-label">Lotes que documenta (opcional)</span>
      {items.length === 0 ? (
        <span className="field-hint">
          {lots.loading ? (
            'Cargando lotes…'
          ) : elsewhereCount > 0 ? (
            <>
              No hay lotes de origen {ORIGIN_LABEL[line.origin]} con costo pendiente, pero hay {plural(elsewhereCount, 'lote', 'lotes')} de origen{' '}
              {ORIGIN_LABEL[other]}.{' '}
              {onOrigin ? (
                <button type="button" className="link" onClick={() => onOrigin(other)}>
                  Cambiar el renglón a {ORIGIN_LABEL[other]}
                </button>
              ) : null}
            </>
          ) : (
            'No hay lotes de ese material y origen con costo pendiente.'
          )}
        </span>
      ) : (
        <ul className="check-list lot-check-list">
          {items.map((lot) => (
            <li key={lot.id}>
              <label className="check">
                <input
                  type="checkbox"
                  checked={chosen.includes(lot.id)}
                  onChange={(e) => {
                    const next = e.target.checked ? [...chosen, lot.id] : chosen.filter((id) => id !== lot.id)
                    onChange(next.join(','), items.filter((option) => next.includes(option.id)).reduce((total, option) => total + lotProfiles(option), 0))
                  }}
                />
                <span>
                  <strong>{lot.code}</strong> · {lot.reference.code} {lot.finish.description ?? lot.finish.code} · {lot.supplier?.name ?? 'sin proveedor'}
                  <span className="cell-sub">{lotContents(lot.totals)}</span>
                </span>
              </label>
            </li>
          ))}
        </ul>
      )}
      {items.length > 0 ? <span className="field-hint">{hint}</span> : null}
    </div>
  )
}

// Purchases and acquisition cost (ADMIN), entered as on the invoice: gross
// value without VAT, discount, VAT on the discounted base. Cost per profile =
// (base + VAT) ÷ profiles. China (container): value with VAT included, no
// discount; cost per profile = value ÷ profiles. Sale prices are built on
// these lines in «Precios de venta».
export function PurchasesAdmin() {
  const { request } = useSession()
  // List filters: any combination, or none.
  const [filters, setFilters] = useState({ supplierId: '', dateFrom: '', dateTo: '', catalog: EMPTY_CATALOG })
  const purchases = useLoad<PurchaseRow[]>(
    `/purchases${queryString({
      supplierId: filters.supplierId,
      dateFrom: filters.dateFrom,
      dateTo: filters.dateTo,
      familyId: filters.catalog.familyId,
      referenceId: filters.catalog.referenceId,
    })}`,
  )
  const activeFilters = [filters.supplierId, filters.dateFrom, filters.dateTo, filters.catalog.familyId, filters.catalog.referenceId].filter(Boolean).length
  // Inactive suppliers too, for the filter (older purchases); the form only offers active ones.
  const suppliers = useLoad<Supplier[]>('/suppliers')
  const activeSuppliers = (suppliers.data ?? []).filter((supplier) => supplier.active)
  const [editingId, setEditingId] = useState<string | null>(null)
  const detail = useLoad<PurchaseDetail>(editingId ? `/purchases/${encodeURIComponent(editingId)}` : null)
  const [form, setForm] = useState<{
    supplierId: string
    documentNumber: string
    documentDate: string
    lines: LineDraft[]
    // A container purchase keeps its packing list and fortnights when edited;
    // the prices of the stock without chip keep their mark.
    container: { packingListId: string; containerFortnights: string[] } | { chiplessPricing: true } | null
  } | null>(null)
  const [busy, setBusy] = useState(false)
  // «Compra desde Excel» open (template, upload, review).
  const [importing, setImporting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useUnsavedWork(form ? 'Compra con cambios sin guardar' : null)

  const start = () => {
    setEditingId(null)
    setError(null)
    setForm({ supplierId: '', documentNumber: '', documentDate: todayIso(), lines: [emptyLine(singleOrigin(''))], container: null })
  }

  const edit = (purchase: PurchaseDetail) => {
    setForm({
      supplierId: purchase.supplierId,
      documentNumber: purchase.documentNumber,
      documentDate: purchase.documentDate.slice(0, 10),
      lines: purchase.lines.map((line) => ({
        key: line.id,
        catalog: { familyId: '', referenceId: line.referenceId, finishId: line.finishId },
        origin: line.origin,
        quantity: String(line.profiles || ''),
        // China: its value with VAT (any discount already taken). National
        // drafts recorded with earlier rules must be re-entered without VAT.
        grossAmount: chinaTaxIncluded(line.origin) ? (line.taxOnNet || line.grossIncludesTax ? line.costAmountCop : '') : line.taxOnNet ? line.grossAmount : '',
        discountPercent: line.taxOnNet ? line.lineDiscountValue : '0',
        taxRatePercent: line.taxOnNet && line.taxRatePercent !== null ? String(Number(line.taxRatePercent)) : '19',
        lotIds: line.lots.map((lot) => lot.id).join(','),
        quantityFromLots: false,
        publicPrice: line.publicPrice ? String(Number(line.publicPrice)) : '',
      })),
      container: purchase.chiplessPricing
        ? { chiplessPricing: true }
        : purchase.packingListId
          ? { packingListId: purchase.packingListId, containerFortnights: purchase.containerFortnights }
          : null,
    })
  }

  const save = async () => {
    if (!form) return
    setBusy(true)
    setError(null)
    try {
      const body = {
        supplierId: form.supplierId,
        documentNumber: form.documentNumber.trim(),
        documentDate: form.documentDate,
        ...(form.container ?? {}),
        lines: form.lines.map((line) => ({
          referenceId: line.catalog.referenceId,
          finishId: line.catalog.finishId,
          origin: line.origin,
          quantity: Number(line.quantity),
          grossAmount: dec(line.grossAmount),
          // China: VAT inside the value and no discount.
          discountPercent: chinaTaxIncluded(line.origin) ? '0' : dec(line.discountPercent || '0'),
          taxRatePercent: chinaTaxIncluded(line.origin) ? '0' : dec(line.taxRatePercent),
          lotIds: !form.container && line.lotIds ? line.lotIds.split(',') : [],
          ...(form.container ? { publicPrice: line.publicPrice.trim() } : {}),
        })),
      }
      const { data } = await request<PurchaseDetail>(editingId ? `/purchases/${encodeURIComponent(editingId)}` : '/purchases', { method: editingId ? 'PATCH' : 'POST', body })
      setEditingId(data.id)
      setForm(null)
      purchases.reload()
      detail.reload()
    } catch (err) {
      setError(describeError(err))
    } finally {
      setBusy(false)
    }
  }

  const confirm = async () => {
    if (!editingId) return
    setBusy(true)
    setError(null)
    try {
      await request(`/purchases/${encodeURIComponent(editingId)}/confirm`, { method: 'POST' })
      detail.reload()
      purchases.reload()
    } catch (err) {
      setError(describeError(err))
    } finally {
      setBusy(false)
    }
  }

  // Another material or origin: its lots no longer apply, nor a quantity taken from them.
  const clearLots = (line: LineDraft): Partial<LineDraft> => ({ lotIds: '', ...(line.quantityFromLots ? { quantity: '', quantityFromLots: false } : {}) })

  // The origins a supplier sells (both while none is chosen); the line's own
  // origin stays listed so a draft recorded before is shown as it is.
  const originsOf = (supplierId: string, current?: MaterialOrigin): MaterialOrigin[] => {
    const supplier = (suppliers.data ?? []).find((s) => s.id === supplierId)
    const origins: MaterialOrigin[] = supplier ? supplier.origins : ['NATIONAL', 'CHINA']
    return current && !origins.includes(current) ? [...origins, current] : origins
  }
  const singleOrigin = (supplierId: string): MaterialOrigin => {
    const origins = originsOf(supplierId)
    return origins.length === 1 ? origins[0] : 'NATIONAL'
  }
  // Choosing the supplier: lines of an origin it does not sell take its
  // origin (when it sells one), dropping the lots chosen for the other one.
  const chooseSupplier = (supplierId: string) => {
    if (!form) return
    const origins = originsOf(supplierId)
    setForm({
      ...form,
      supplierId,
      lines: form.lines.map((line) => (origins.length === 1 && line.origin !== origins[0] ? { ...line, origin: origins[0], ...clearLots(line) } : line)),
    })
  }

  const setLine = (index: number, patch: Partial<LineDraft>) =>
    form && setForm({ ...form, lines: form.lines.map((line, i) => (i === index ? { ...line, ...patch } : line)) })

  const purchase = detail.data
  const legacy = purchase?.lines.some((line) => !line.taxOnNet && !line.grossIncludesTax) ?? false
  const taxIncluded = purchase?.lines.some((line) => line.grossIncludesTax) ?? false
  // Every line with VAT included (a China container): totals without a VAT breakdown.
  const allTaxIncluded = (purchase?.lines.length ?? 0) > 0 && (purchase?.lines.every((line) => line.grossIncludesTax) ?? false)

  return (
    <div className="admin-section">
      {error ? <Notice kind="error">{error}</Notice> : null}
      {importing ? (
        <PurchaseImport
          suppliers={activeSuppliers}
          onCancel={() => setImporting(false)}
          onSaved={(id) => {
            setImporting(false)
            setEditingId(id)
            purchases.reload()
          }}
        />
      ) : null}
      {!form && !importing ? (
        <section className="card">
          <div className="actions">
            <button type="button" className="button" onClick={start}>Nueva compra</button>
            <button type="button" className="button button-secondary" onClick={() => { setForm(null); setEditingId(null); setImporting(true) }}>Compra desde Excel</button>
          </div>
          <FilterPanel activeCount={activeFilters} onClear={() => setFilters({ supplierId: '', dateFrom: '', dateTo: '', catalog: EMPTY_CATALOG })}>
            <Field label="Proveedor">
              <select value={filters.supplierId} onChange={(e) => setFilters({ ...filters, supplierId: e.target.value })}>
                <option value="">Todos</option>
                {(suppliers.data ?? []).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                    {s.active ? '' : ' (inactivo)'}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Fecha desde">
              <input type="date" value={filters.dateFrom} max={filters.dateTo || undefined} onChange={(e) => setFilters({ ...filters, dateFrom: e.target.value })} />
            </Field>
            <Field label="Fecha hasta">
              <input type="date" value={filters.dateTo} min={filters.dateFrom || undefined} onChange={(e) => setFilters({ ...filters, dateTo: e.target.value })} />
            </Field>
            <CatalogSelectors mode="filter" showFinish={false} value={filters.catalog} onChange={(catalog) => setFilters({ ...filters, catalog })} />
          </FilterPanel>
          {purchases.error ? <Notice kind="error">{purchases.error}</Notice> : null}
          {purchases.data && purchases.data.length === 0 ? (
            <p className="field-hint">{activeFilters > 0 ? 'No hay compras con estos filtros.' : 'Todavía no hay compras registradas.'}</p>
          ) : null}
          <ul className="doc-list">
            {(purchases.data ?? []).map((row) => (
              <li key={row.id}>
                <button type="button" className="doc-row" onClick={() => { setForm(null); setEditingId(row.id) }}>
                  <span className="doc-main">
                    <strong>{row.documentNumber} · {row.supplier.name}</strong>
                    <small>{row.documentDate.slice(0, 10)} · {row.currency}</small>
                  </span>
                  <span className="doc-side">
                    <strong>{formatMoney(row.documentTotal, row.currency)}</strong>
                    <span className={`badge ${row.status === 'DRAFT' ? 'badge-warning' : ''}`}>{row.status === 'DRAFT' ? 'Borrador' : 'Confirmada'}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {purchase && !form && !importing ? (
        <section className="card">
          <h2 className="subtitle">{purchase.documentNumber} · {purchase.supplier.name}</h2>
          {legacy ? (
            <Notice kind="info">
              Compra registrada con la definición de costo anterior (neto, IVA descontable o no y gastos). Sus importes se
              conservan tal como se guardaron y no se usan para precios de venta.
            </Notice>
          ) : null}
          {taxIncluded ? (
            <Notice kind="info">
              Renglones con IVA incluido: el valor ya trae el IVA, sin separarlo. Así se registran las compras China
              (contenedor), sin descuento, y así quedaron los renglones nacionales de la regla anterior, con su descuento.
            </Notice>
          ) : null}
          {purchase.container ? <ContainerNotice purchase={purchase} summary={purchase.container} /> : null}
          {purchase.chipless ? <ChiplessNotice purchase={purchase} summary={purchase.chipless} /> : null}
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>#</th><th>Material</th><th>Origen</th><th className="num">Perfiles</th><th className="num">{taxIncluded ? 'Valor bruto' : 'Valor bruto sin IVA'}</th>
                  <th className="num">Descuento</th><th className="num">Base después del descuento</th><th className="num">IVA de compra</th>
                  <th className="num">Total con IVA</th><th className="num">Costo por perfil (IVA incluido)</th>
                  {purchase.container || purchase.chipless ? (
                    <>
                      <th className="num">Precio público con IVA</th><th>Precio habilitado</th>
                      <th className="num">{purchase.chipless ? 'Inventario sin chip' : 'Paquetes del contenedor'}</th>
                    </>
                  ) : (
                    <th>Lotes</th>
                  )}
                </tr>
              </thead>
              <tbody>
                {purchase.lines.map((line) => (
                  <tr key={line.id}>
                    <td data-label="#">{line.lineNo}</td>
                    <td data-label="Material">{line.reference.code} · {line.finish.description ?? line.finish.code}</td>
                    <td data-label="Origen">{ORIGIN_LABEL[line.origin]}</td>
                    <td className="num" data-label="Perfiles">{line.profiles}</td>
                    <td className="num" data-label={line.grossIncludesTax ? 'Valor bruto con IVA' : 'Valor bruto sin IVA'}>
                      {line.taxOnNet ? formatMoney(line.grossAmount) : line.grossIncludesTax ? `${formatMoney(line.grossAmount)} (con IVA)` : '—'}
                    </td>
                    <td className="num" data-label="Descuento">
                      {line.taxOnNet || line.grossIncludesTax ? `${Number(line.lineDiscountValue)} % · ${formatMoney(line.lineDiscountAmount)}` : '—'}
                    </td>
                    <td className="num" data-label="Base después del descuento">{line.taxOnNet ? formatMoney(line.netAmount) : '—'}</td>
                    <td className="num" data-label="IVA de compra">
                      {line.taxOnNet ? `${Number(line.taxRatePercent ?? 0)} % · ${formatMoney(line.taxAmount)}` : line.grossIncludesTax ? 'Incluido en el bruto' : '—'}
                    </td>
                    <td className="num" data-label="Total con IVA">{formatMoney(line.costAmountCop)}</td>
                    <td className="num" data-label="Costo por perfil">{line.unitCostCop ? formatUnitCost(line.unitCostCop) : '—'}</td>
                    {purchase.container || purchase.chipless ? (
                      <ContainerCells purchase={purchase} line={line} summary={(purchase.container ?? purchase.chipless)?.lines.find((l) => l.lineId === line.id)} />
                    ) : (
                      <td data-label="Lotes">{line.lots.map((lot) => lot.code).join(', ') || '—'}</td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {allTaxIncluded ? (
            // Every value with VAT included: no VAT breakdown.
            <p className="quote-totals">
              Valor bruto (IVA incluido) {formatMoney(purchase.grossTotal, purchase.currency)} · Descuentos {formatMoney(purchase.lineDiscountTotal, purchase.currency)} ·{' '}
              <strong>Costo total (IVA de compra incluido) {formatMoney(purchase.documentTotal, purchase.currency)}</strong>
            </p>
          ) : taxIncluded ? (
            // Mixed: China values carry their VAT; the VAT shown is the separated one.
            <p className="quote-totals">
              Valor bruto {formatMoney(purchase.grossTotal, purchase.currency)} (renglones con IVA incluido sumados con su IVA) · Descuentos{' '}
              {formatMoney(purchase.lineDiscountTotal, purchase.currency)} · IVA separado {formatMoney(purchase.taxTotal, purchase.currency)} ·{' '}
              <strong>Total con IVA {formatMoney(purchase.documentTotal, purchase.currency)}</strong>
            </p>
          ) : (
            <p className="quote-totals">
              Valor bruto sin IVA {formatMoney(purchase.grossTotal, purchase.currency)} · Descuentos {formatMoney(purchase.lineDiscountTotal, purchase.currency)} ·
              Base {formatMoney(purchase.netTotal, purchase.currency)} · IVA {formatMoney(purchase.taxTotal, purchase.currency)} ·{' '}
              <strong>Total con IVA {formatMoney(purchase.documentTotal, purchase.currency)}</strong>
            </p>
          )}
          {purchase.issues.length > 0 ? (
            <Notice kind="warning">
              Pendiente antes de confirmar:
              <ul>{purchase.issues.map((issue) => <li key={issue}>{issue}</li>)}</ul>
            </Notice>
          ) : null}
          {purchase.status === 'DRAFT' ? (
            <div className="actions">
              <button type="button" className="button" disabled={busy || purchase.issues.length > 0} onClick={() => void confirm()}>Confirmar compra y costos</button>
              <button type="button" className="button button-secondary" onClick={() => edit(purchase)}>Editar borrador</button>
            </div>
          ) : (
            <p className="field-hint">
              {purchase.container || purchase.chipless
                ? 'Compra confirmada: sus importes quedan fijos. Sus precios de venta ya se crearon; se revisan o cambian en «Precios de venta».'
                : 'Compra confirmada: sus importes quedan fijos. Crea sus precios en «Precios de venta».'}
            </p>
          )}
        </section>
      ) : null}

      {form ? (
        <section className="card">
          <h2 className="subtitle">{editingId ? 'Editar compra' : 'Nueva compra'}</h2>
          <p className="field-hint">
            Nacional, como en la factura: valor bruto sin IVA, el descuento sobre ese valor y el IVA sobre la base ya descontada.
            China (contenedor): el valor con el IVA ya incluido, sin descuento.
          </p>
          <div className="form-grid">
            <Field label="Proveedor">
              <select value={form.supplierId} onChange={(e) => chooseSupplier(e.target.value)}>
                <option value="">Elige…</option>
                {activeSuppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </Field>
            <Field label="Número de documento"><input value={form.documentNumber} onChange={(e) => setForm({ ...form, documentNumber: e.target.value })} /></Field>
            <Field label="Fecha"><input type="date" value={form.documentDate} onChange={(e) => setForm({ ...form, documentDate: e.target.value })} /></Field>
          </div>

          {form.lines.map((line, index) => {
            const china = chinaTaxIncluded(line.origin)
            const amounts = purchaseLineCost(line, china)
            return (
              <fieldset key={line.key} className="card quote-line">
                <legend className="quote-line-title">Renglón {index + 1}</legend>
                <div className="form-grid">
                  <CatalogSelectors mode="form" value={line.catalog} onChange={(catalog) => setLine(index, { catalog, ...clearLots(line) })} />
                  <Field label="Origen">
                    <select value={line.origin} onChange={(e) => setLine(index, { origin: e.target.value as MaterialOrigin, ...clearLots(line) })}>
                      {originsOf(form.supplierId, line.origin).map((origin) => (
                        <option key={origin} value={origin}>{ORIGIN_LABEL[origin]}</option>
                      ))}
                    </select>
                  </Field>
                  {form.container ? (
                    <Field
                      label="Precio público con IVA (por perfil)"
                      hint="Pesos enteros. Al confirmar se crea el precio de venta; se habilita solo si es más caro que el habilitado."
                    >
                      <input inputMode="numeric" value={line.publicPrice} onChange={(e) => setLine(index, { publicPrice: e.target.value })} />
                    </Field>
                  ) : (
                  <LotPicker
                    line={line}
                    onOrigin={originsOf(form.supplierId, line.origin).length > 1 ? (origin) => setLine(index, { origin, ...clearLots(line) }) : undefined}
                    onChange={(lotIds, profiles) =>
                      setLine(index, profiles > 0 ? { lotIds, quantity: String(profiles), quantityFromLots: true } : { lotIds, ...(line.quantityFromLots ? { quantity: '', quantityFromLots: false } : {}) })
                    }
                  />
                  )}
                  <Field
                    label="Cantidad de perfiles"
                    hint={line.quantityFromLots ? 'Tomada de los lotes seleccionados; corrígela si la factura dice otra cantidad.' : undefined}
                  >
                    <input type="number" inputMode="numeric" min={1} value={line.quantity} onChange={(e) => setLine(index, { quantity: e.target.value, quantityFromLots: false })} />
                  </Field>
                  {china ? (
                    <Field label="Valor de compra — IVA incluido" hint="Total del renglón con el IVA ya incluido. Contenedor China: sin descuento ni IVA aparte.">
                      <input inputMode="decimal" value={line.grossAmount} onChange={(e) => setLine(index, { grossAmount: e.target.value })} />
                    </Field>
                  ) : (
                    <>
                      <Field label="Valor bruto de compra — sin IVA" hint="Importe del renglón antes del descuento y sin el IVA.">
                        <input inputMode="decimal" value={line.grossAmount} onChange={(e) => setLine(index, { grossAmount: e.target.value })} />
                      </Field>
                      <Field label="Descuento (%)" hint="Sobre el valor bruto, antes del IVA.">
                        <input inputMode="decimal" value={line.discountPercent} onChange={(e) => setLine(index, { discountPercent: e.target.value })} />
                      </Field>
                      <Field label="IVA de compra (%)" hint="Sobre la base ya descontada. 0 si la compra no tiene IVA.">
                        <input inputMode="decimal" value={line.taxRatePercent} onChange={(e) => setLine(index, { taxRatePercent: e.target.value })} />
                      </Field>
                    </>
                  )}
                </div>
                <div className="quote-line-info">
                  {amounts && china ? (
                    <>
                      <span>Total con IVA incluido: <strong>{formatMoney(amounts.total)}</strong></span>
                      <span>Costo por perfil (IVA incluido): <strong>{formatUnitCost(amounts.unitCost.toFixed(6))}</strong></span>
                    </>
                  ) : amounts ? (
                    <>
                      <span>Descuento: <strong>{formatMoney(amounts.discount)}</strong></span>
                      <span>Base sin IVA: <strong>{formatMoney(amounts.net)}</strong></span>
                      <span>IVA: <strong>{formatMoney(amounts.tax)}</strong></span>
                      <span>Total con IVA: <strong>{formatMoney(amounts.total)}</strong></span>
                      <span>Costo por perfil (IVA incluido): <strong>{formatUnitCost(amounts.unitCost.toFixed(6))}</strong></span>
                    </>
                  ) : (
                    <span className="field-hint">
                      {china ? 'Escribe cantidad y valor con IVA incluido para ver el costo por perfil.' : 'Escribe cantidad, valor bruto, descuento e IVA para ver el costo por perfil.'}
                    </span>
                  )}
                  {form.lines.length > 1 ? (
                    <button type="button" className="text-button danger" onClick={() => setForm({ ...form, lines: form.lines.filter((_, i) => i !== index) })}>Quitar renglón</button>
                  ) : null}
                </div>
              </fieldset>
            )
          })}
          <button type="button" className="button button-secondary" onClick={() => setForm({ ...form, lines: [...form.lines, emptyLine(singleOrigin(form.supplierId))] })}>+ Renglón</button>

          <div className="actions">
            <button type="button" className="button" disabled={busy || !form.supplierId || !form.documentNumber.trim()} onClick={() => void save()}>
              {busy ? 'Guardando…' : 'Guardar borrador'}
            </button>
            <button type="button" className="text-button" onClick={() => setForm(null)}>Descartar cambios</button>
          </div>
        </section>
      ) : null}
    </div>
  )
}

const tallyText = (tally: Tally) =>
  `${tally.bundles.toLocaleString('es-CO')} ${tally.bundles === 1 ? 'paquete' : 'paquetes'} (${tally.profiles.toLocaleString('es-CO')} perfiles)`

// Container purchase (docs/bitacora.md#compra-de-contenedor): its packing list, chip
// fortnights and what confirming does (or did) with its bundles and prices.
function ContainerNotice({ purchase, summary }: { purchase: PurchaseDetail; summary: ContainerSummary }) {
  const sum = (pick: (line: ContainerSummary['lines'][number]) => Tally) =>
    summary.lines.reduce((total, line) => ({ bundles: total.bundles + pick(line).bundles, profiles: total.profiles + pick(line).profiles }), { bundles: 0, profiles: 0 })
  const inContainer = sum((line) => line.inContainer)
  const toTake = sum((line) => line.toTake)
  const otherCost = sum((line) => line.otherCost)
  const otherProvenance = sum((line) => line.otherProvenance)
  return (
    <Notice kind="info">
      Compra de contenedor · packing list <strong>{purchase.packingList?.name ?? '—'}</strong> · chips de {summary.fortnights.map((f) => f.label).join(' y ')}.
      {purchase.status === 'DRAFT'
        ? ` Al confirmar: ${tallyText(toTake)} con chip pasan al lote del contenedor con su costo, y los que se registren después lo toman solos. Se crean los precios de venta: se habilita el más caro.`
        : ` En el lote del contenedor: ${tallyText(inContainer)}.${toTake.bundles > 0 ? ` Sin pasar todavía: ${tallyText(toTake)}.` : ''}`}
      {otherCost.bundles > 0 ? ` No se tocan ${tallyText(otherCost)} cuyo costo ya confirmó otra compra.` : ''}
      {otherProvenance.bundles > 0 ? ` No se tocan ${tallyText(otherProvenance)} de otro proveedor u origen.` : ''}
    </Notice>
  )
}

// Prices of the stock without chip: what confirming costs.
function ChiplessNotice({ purchase, summary }: { purchase: PurchaseDetail; summary: ContainerSummary }) {
  const sum = (pick: (line: ContainerSummary['lines'][number]) => Tally) =>
    summary.lines.reduce((total, line) => ({ bundles: total.bundles + pick(line).bundles, profiles: total.profiles + pick(line).profiles }), { bundles: 0, profiles: 0 })
  const withCost = sum((line) => line.inContainer)
  const toTake = sum((line) => line.toTake)
  const otherCost = sum((line) => line.otherCost)
  const otherProvenance = sum((line) => line.otherProvenance)
  return (
    <Notice kind="info">
      Precios del inventario sin chip (sin packing list). No suma inventario: los perfiles del Excel solo quedan como documento.
      {purchase.status === 'DRAFT'
        ? ` Al confirmar: ${tallyText(toTake)} sin chip (China) reciben su costo, y el que se cargue después lo toma solo. Se crean los precios de venta: se habilita el más caro.`
        : ` Con el costo de esta compra: ${tallyText(withCost)} sin chip.${toTake.bundles > 0 ? ` Sin costo todavía: ${tallyText(toTake)}.` : ''}`}
      {otherCost.bundles > 0 ? ` No se tocan ${tallyText(otherCost)} cuyo costo ya confirmó otra compra.` : ''}
      {otherProvenance.bundles > 0 ? ` No se tocan ${tallyText(otherProvenance)} de otro proveedor.` : ''}
    </Notice>
  )
}

// Public price, the price that is (or will be) enabled, and its bundles.
function ContainerCells({ purchase, line, summary }: { purchase: PurchaseDetail; line: PurchaseLineDetail; summary: ContainerSummary['lines'][number] | undefined }) {
  let price = '—'
  if (purchase.status === 'CONFIRMED') {
    const created = line.salePrices.at(-1)
    if (created) price = created.enabled ? 'Habilitado' : 'No habilitado: hay uno más caro'
  } else if (line.publicPrice) {
    const own = publicPriceWithoutTax(Number(line.publicPrice))
    const enabled = summary?.enabledPrice ? Number(summary.enabledPrice.unitPrice) : null
    price =
      enabled === null
        ? 'Se habilitará'
        : own > enabled
          ? `Se habilitará (sube de ${formatMoney(priceWithTaxPesos(enabled))})`
          : `Se mantendrá ${formatMoney(priceWithTaxPesos(enabled))} (más caro)`
  }
  const bundles = purchase.status === 'DRAFT' ? summary?.toTake : summary?.inContainer
  return (
    <>
      <td className="num" data-label="Precio público con IVA">{line.publicPrice ? formatMoney(line.publicPrice) : '—'}</td>
      <td data-label="Precio habilitado">{price}</td>
      <td className="num" data-label="Paquetes del contenedor">{bundles ? tallyText(bundles) : '—'}</td>
    </>
  )
}
