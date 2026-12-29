import { useRef, useState, type FormEvent } from 'react'
import { ApiError, describeError } from '../api/client'
import { IconScan } from '../components/icons'
import { SearchPicker } from '../components/SearchPicker'
import { Empty, Field, Kpi, Notice, PageHeader } from '../components/ui'
import { EXIT_TYPES, basketLabel, units, type Basket, type ExitType, type Voucher, type VoucherKind } from '../lib/accessories'
import { formatMoney } from '../lib/commerce'
import { parseMoney } from '../lib/numbers'
import { useLoad } from '../lib/useLoad'
import { uuid } from '../lib/uuid'
import { useSession } from '../session/session-context'
import type { Navigate } from './navigation'

interface Line {
  basket: Basket
  quantity: string
  // Entry (purchase): invoice values of the line.
  grossAmount: string
  discountPercent: string
  taxRatePercent: string
}

interface Supplier {
  id: string
  code: string
  name: string
  origins: ('CHINA' | 'NATIONAL')[]
}

const DECIMAL = /^\d{1,12}(\.\d{1,6})?$/
const percent = (value: string) => value.trim().replace(',', '.')

// Preview of the server's rule (it recomputes with decimals on save): gross
// without VAT → discount → VAT on the discounted base; cost per unit =
// total ÷ units.
function preview(line: Line) {
  const quantity = Number(line.quantity)
  const gross = parseMoney(line.grossAmount)
  const discount = percent(line.discountPercent || '0')
  const tax = percent(line.taxRatePercent)
  if (!Number.isInteger(quantity) || quantity < 1 || !DECIMAL.test(gross) || !DECIMAL.test(discount) || !DECIMAL.test(tax)) return null
  if (Number(discount) > 100 || Number(tax) > 100 || Number(gross) <= 0) return null
  const grossCents = Math.round(Number(gross) * 100)
  const netCents = grossCents - Math.round((grossCents * Number(discount)) / 100)
  const totalCents = netCents + Math.round((netCents * Number(tax)) / 100)
  return { gross, discount, tax, total: totalCents / 100, unitCost: totalCents / 100 / quantity }
}

const todayBogota = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date())

// An entry is an accessory purchase: the supplier's invoice with its values,
// whose units go into the baskets; the owner gets a task to set the sale
// prices (docs/bitacora.md#venta-de-accesorios). An exit leaves without a sale. Every
// basket changes or none does.
export function AccessoryVoucherFormView({ kind, navigate }: { kind: VoucherKind; navigate: Navigate }) {
  const { request } = useSession()
  const entry = kind === 'ENTRY'
  const baskets = useLoad<{ items: Basket[] }>('/accessories/baskets')
  const catalog = useLoad<{ suppliers: Supplier[] }>(entry ? '/accessories/catalog' : null)
  const [supplierId, setSupplierId] = useState('')
  const [documentDate, setDocumentDate] = useState(todayBogota())
  const [lines, setLines] = useState<Line[]>([])
  const [chip, setChip] = useState('')
  const [reading, setReading] = useState(false)
  const [pick, setPick] = useState('')
  const [documentNumber, setDocumentNumber] = useState('')
  const [arrivalDate, setArrivalDate] = useState(todayBogota())
  const [exitType, setExitType] = useState<ExitType>('INTERNAL_USE')
  const [detail, setDetail] = useState('')
  const [receivedBy, setReceivedBy] = useState('')
  const [notes, setNotes] = useState('')
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const key = useRef<string | null>(null)
  const inFlight = useRef(false)

  // Any change makes it a new voucher (new key); a retry keeps the key.
  const touch = () => {
    key.current = null
    setError(null)
  }

  const add = (basket: Basket) => {
    touch()
    if (lines.some((line) => line.basket.id === basket.id)) {
      setNotice(`${basketLabel(basket)} ya está en la lista: cambia su cantidad.`)
      return
    }
    setNotice(null)
    setLines((current) => [...current, { basket, quantity: '', grossAmount: '', discountPercent: '0', taxRatePercent: '19' }])
  }

  const readChip = async (event: FormEvent) => {
    event.preventDefault()
    const value = chip.trim().toUpperCase()
    if (!value || reading) return
    setChip('')
    const known = baskets.data?.items.find((b) => b.epc === value)
    if (known) {
      add(known)
      return
    }
    setReading(true)
    try {
      const { data } = await request<Basket>(`/accessories/baskets/epc/${encodeURIComponent(value)}`)
      add(data)
    } catch (err) {
      setNotice(err instanceof ApiError && err.status === 404 ? `El chip ${value} no es de ninguna canasta registrada.` : describeError(err))
    } finally {
      setReading(false)
    }
  }

  const parsed = lines.map((line) => ({ ...line, n: Number(line.quantity), values: entry ? preview(line) : null }))
  const supplier = (catalog.data?.suppliers ?? []).find((s) => s.id === supplierId) ?? null
  const purchaseTotal = parsed.reduce((sum, line) => sum + (line.values?.total ?? 0), 0)
  const total = parsed.reduce((sum, line) => sum + (Number.isInteger(line.n) && line.n > 0 ? line.n : 0), 0)
  const short = entry ? [] : parsed.filter((line) => Number.isInteger(line.n) && line.n > line.basket.available)
  const blocker =
    lines.length === 0
      ? 'agrega al menos una canasta'
      : parsed.some((line) => !Number.isInteger(line.n) || line.n < 1)
        ? 'escribe la cantidad de cada canasta (entera y mayor que cero)'
        : short.length > 0
          ? `${basketLabel(short[0].basket)} solo tiene ${short[0].basket.available}`
          : entry && !supplier
            ? 'elige el proveedor'
            : entry && !documentNumber.trim()
              ? 'escribe el número de la factura'
              : entry && !documentDate
                ? 'escribe la fecha de la factura'
                : entry && parsed.some((line) => !line.values)
                  ? 'escribe el valor bruto sin IVA, el descuento y el IVA de cada canasta'
                  : entry && supplier && parsed.some((line) => line.basket.origin && !supplier.origins.includes(line.basket.origin))
                    ? `${supplier.name} no vende material de ese origen (${basketLabel(parsed.find((line) => line.basket.origin && !supplier.origins.includes(line.basket.origin))!.basket)})`
                    : !entry && !detail.trim()
                      ? 'describe la salida'
                      : null

  const save = async () => {
    if (inFlight.current || blocker) return
    inFlight.current = true
    key.current ??= uuid()
    setBusy(true)
    setError(null)
    try {
      const common = {
        operationKey: key.current,
        lines: parsed.map((line) => ({ basketId: line.basket.id, quantity: line.n })),
        ...(notes.trim() ? { notes: notes.trim() } : {}),
      }
      const body = entry
        ? {
            ...common,
            lines: parsed.map((line) => ({
              basketId: line.basket.id,
              quantity: line.n,
              grossAmount: line.values!.gross,
              discountPercent: line.values!.discount,
              taxRatePercent: line.values!.tax,
            })),
            supplierId,
            documentNumber: documentNumber.trim(),
            documentDate,
            ...(arrivalDate ? { arrivalDate } : {}),
          }
        : { ...common, exitType, detail: detail.trim(), ...(receivedBy.trim() ? { receivedBy: receivedBy.trim() } : {}) }
      const { data } = await request<Voucher>(entry ? '/accessories/purchases' : '/accessories/vouchers/exits', { method: 'POST', body })
      navigate({ name: 'voucher', id: data.id })
    } catch (err) {
      setError(describeError(err))
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  const available = (baskets.data?.items ?? []).filter((b) => !lines.some((line) => line.basket.id === b.id) && (entry || b.available > 0))

  return (
    <>
      <PageHeader
        eyebrow="Accesorios"
        title={entry ? 'Compra de accesorios' : 'Salida sin venta'}
        description={
          entry
            ? 'Registra la factura del proveedor: lee el chip de cada canasta y escribe las unidades y los valores de la factura. Al guardar, las unidades entran a las canastas y administración recibe la tarea de fijar el precio de venta.'
            : 'Para lo que sale sin una venta del sistema: lee el chip de cada canasta y escribe cuántas unidades salen. Al guardar, el administrador recibe un aviso.'
        }
        actions={
          <button type="button" className="button button-secondary" onClick={() => navigate({ name: 'accessories' })}>
            Volver a canastas
          </button>
        }
      />

      <section className="card">
        <div className="form-grid">
          {entry ? (
            <>
              <Field label="Proveedor">
                <select value={supplierId} onChange={(e) => { setSupplierId(e.target.value); touch() }}>
                  <option value="">Elige…</option>
                  {(catalog.data?.suppliers ?? []).map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Número de la factura">
                <input value={documentNumber} maxLength={60} onChange={(e) => { setDocumentNumber(e.target.value); touch() }} />
              </Field>
              <Field label="Fecha de la factura">
                <input type="date" value={documentDate} max={todayBogota()} onChange={(e) => { setDocumentDate(e.target.value); touch() }} />
              </Field>
              <Field label="Fecha de llegada">
                <input type="date" value={arrivalDate} max={todayBogota()} onChange={(e) => { setArrivalDate(e.target.value); touch() }} />
              </Field>
            </>
          ) : (
            <>
              <Field label="Tipo de salida" hint={EXIT_TYPES.find((t) => t.id === exitType)?.hint}>
                <select value={exitType} onChange={(e) => { setExitType(e.target.value as ExitType); touch() }}>
                  {EXIT_TYPES.map((type) => (
                    <option key={type.id} value={type.id}>
                      {type.label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Detalle" hint="Obligatorio: para qué o a quién salió.">
                <input value={detail} maxLength={500} onChange={(e) => { setDetail(e.target.value); touch() }} />
              </Field>
              <Field label="Quién recibe (opcional)">
                <input value={receivedBy} maxLength={150} onChange={(e) => { setReceivedBy(e.target.value); touch() }} />
              </Field>
            </>
          )}
          <Field label="Notas (opcional)">
            <input value={notes} maxLength={500} onChange={(e) => { setNotes(e.target.value); touch() }} />
          </Field>
        </div>
      </section>

      <section className="card">
        <form className="lookup-form" onSubmit={readChip}>
          <Field label="Leer chip de la canasta" hint="Con el campo activo, el lector escribe el código y lo agrega a la lista.">
            <span className="input-wrap">
              <IconScan />
              <input className="mono" autoFocus autoComplete="off" spellCheck={false} value={chip} onChange={(e) => setChip(e.target.value.toUpperCase())} />
            </span>
          </Field>
          <button type="submit" className="button button-secondary" disabled={reading || !chip.trim()}>
            {reading ? 'Buscando…' : 'Agregar'}
          </button>
        </form>
        <div className="lookup-form">
          <Field label="O elige la canasta">
            <SearchPicker
              label="O elige la canasta"
              placeholder="Escribe el accesorio o el color"
              value={pick}
              onChange={setPick}
              options={available.map((b) => ({
                id: b.id,
                label: `${basketLabel(b)} · ${entry ? `hay ${b.quantity}` : `disponibles ${b.available}`}`,
                search: `${b.reference.code} ${b.reference.brand ?? ''} ${b.finish.description ?? ''}`,
              }))}
            />
          </Field>
          <button
            type="button"
            className="button button-secondary"
            disabled={!pick}
            onClick={() => {
              const basket = available.find((b) => b.id === pick)
              if (basket) add(basket)
              setPick('')
            }}
          >
            Agregar
          </button>
        </div>
        {notice ? <Notice kind="info">{notice}</Notice> : null}
        {baskets.error ? <Notice kind="error">{baskets.error}</Notice> : null}
      </section>

      {lines.length === 0 ? <Empty title="Sin canastas">Lee el chip de cada canasta o elígela de la lista.</Empty> : null}
      <ul className="doc-list">
        {parsed.map((line, index) => {
          const after = Number.isInteger(line.n) && line.n > 0 ? (entry ? line.basket.quantity + line.n : line.basket.quantity - line.n) : null
          return (
            <li key={line.basket.id}>
              <div className="doc-row">
                <span className="doc-main">
                  <strong>{basketLabel(line.basket)}</strong>
                  {entry ? (
                    <span className="purchase-line-values">
                      <label>
                        <small>Valor bruto sin IVA</small>
                        <input
                          inputMode="decimal"
                          aria-label={`Valor bruto sin IVA de ${basketLabel(line.basket)}`}
                          style={{ width: '9rem' }}
                          value={line.grossAmount}
                          onChange={(e) => {
                            const value = e.target.value
                            touch()
                            setLines((current) => current.map((l, i) => (i === index ? { ...l, grossAmount: value } : l)))
                          }}
                        />
                      </label>
                      <label>
                        <small>Descuento %</small>
                        <input
                          inputMode="decimal"
                          aria-label={`Descuento de ${basketLabel(line.basket)}`}
                          style={{ width: '5rem' }}
                          value={line.discountPercent}
                          onChange={(e) => {
                            const value = e.target.value
                            touch()
                            setLines((current) => current.map((l, i) => (i === index ? { ...l, discountPercent: value } : l)))
                          }}
                        />
                      </label>
                      <label>
                        <small>IVA %</small>
                        <input
                          inputMode="decimal"
                          aria-label={`IVA de ${basketLabel(line.basket)}`}
                          style={{ width: '5rem' }}
                          value={line.taxRatePercent}
                          onChange={(e) => {
                            const value = e.target.value
                            touch()
                            setLines((current) => current.map((l, i) => (i === index ? { ...l, taxRatePercent: value } : l)))
                          }}
                        />
                      </label>
                      {line.values ? (
                        <small>
                          Total {formatMoney(line.values.total)} · costo por unidad {formatMoney(line.values.unitCost)}
                        </small>
                      ) : null}
                    </span>
                  ) : null}
                  <small>
                    <span className="mono">{line.basket.epc}</span> · hay {units(line.basket.quantity)}
                    {!entry && line.basket.reserved > 0 ? ` (${line.basket.reserved} reservadas)` : ''}
                    {after !== null && after >= 0 ? ` · quedará en ${after.toLocaleString('es-CO')}` : ''}
                  </small>
                </span>
                <span className="doc-side">
                  <input
                    type="number"
                    inputMode="numeric"
                    min={1}
                    step={1}
                    aria-label={`Unidades de ${basketLabel(line.basket)}`}
                    style={{ width: '7rem' }}
                    value={line.quantity}
                    onChange={(e) => {
                      const value = e.target.value
                      touch()
                      setLines((current) => current.map((l, i) => (i === index ? { ...l, quantity: value } : l)))
                    }}
                  />
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => {
                      touch()
                      setLines((current) => current.filter((_, i) => i !== index))
                    }}
                  >
                    Quitar
                  </button>
                </span>
              </div>
            </li>
          )
        })}
      </ul>

      {lines.length > 0 ? (
        <div className="kpis kpis-money">
          <Kpi label="Canastas" value={lines.length} />
          <Kpi label={entry ? 'Unidades que entran' : 'Unidades que salen'} value={total.toLocaleString('es-CO')} dark />
          {entry ? <Kpi label="Total de la factura" value={formatMoney(purchaseTotal)} /> : null}
        </div>
      ) : null}

      {error ? <Notice kind="error">{error}</Notice> : null}
      <div className="actions">
        <button type="button" className="button" disabled={busy || blocker !== null} onClick={() => void save()}>
          {busy ? 'Guardando…' : entry ? 'Guardar compra' : 'Guardar salida'}
        </button>
        {blocker && !busy ? <span className="cell-sub save-blocker">Para guardar: {blocker}</span> : null}
      </div>
    </>
  )
}
