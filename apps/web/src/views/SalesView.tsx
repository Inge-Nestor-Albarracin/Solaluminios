import type { Page } from '../api/types'
import { DownloadButton } from '../components/DownloadPdfButton'
import { Empty, Field, Loading, Notice, PageHeader, Pagination } from '../components/ui'
import type { AdminUser } from '../lib/admin'
import { ORDER_STATUS_LABEL, PAYMENT_STATUS_LABEL, formatMoney, hasLabour, type OrderStatus, type PaymentStatus } from '../lib/commerce'
import { formatDateTime } from '../lib/format'
import { RequestUpdatesNotice } from '../components/RequestUpdatesNotice'
import { useRequestUpdates } from '../lib/requestUpdates'
import { RETURN_STATUS_BADGE, RETURN_STATUS_LABEL, RETURN_REASONS, type ReturnRow } from '../lib/returns'
import { useLoad } from '../lib/useLoad'
import { useSession } from '../session/session-context'
import type { Navigate } from './navigation'
import { useKept } from '../lib/viewHistory'

interface QuoteRow {
  id: string
  number: string
  customerName: string
  status: 'DRAFT' | 'CONVERTED' | 'CANCELLED'
  total: string
  saleType?: 'RETAIL' | 'WINDOWS' | 'OFFCUT'
  assemblyAmount?: string
  installationAmount?: string
  createdAt: string
  order: { id: string; number: string } | null
  // ADMIN only (the API omits it for other roles).
  createdBy?: { name: string }
  _count: { lines: number }
}

interface OrderRow {
  id: string
  number: string
  customerName: string
  status: OrderStatus
  total: string
  createdAt: string
  paymentStatus: PaymentStatus | null
  // ADMIN only (the API omits them for other roles): the seller (owner of
  // the order) and who converted the quote.
  createdBy?: { id: string; name: string }
  convertedBy?: { id: string; name: string } | null
  // Electronic invoice (made in another software).
  requiresBilling?: boolean
  invoiceNumber?: string | null
  _count: { lines: number; dispatches: number }
}

// Sales of one seller for commissions; base = before VAT, after discounts.
interface SummaryBucket {
  orders: number
  base: string
  total: string
}
interface SellerSummary {
  seller: { id: string; name: string }
  all: SummaryBucket
  paid: SummaryBucket
  pending: SummaryBucket
  cash: SummaryBucket
  // Received returns of the seller's orders (with these filters).
  returned: { returns: number; base: string; total: string }
}

interface OrderFilters {
  sellerId: string
  dateFrom: string
  dateTo: string
  payment: '' | 'PAID' | 'PENDING' | 'NONE'
  status: '' | OrderStatus
}

const NO_FILTERS: OrderFilters = { sellerId: '', dateFrom: '', dateTo: '', payment: '', status: '' }

const filterQuery = (filters: OrderFilters) =>
  Object.entries(filters)
    .filter(([, value]) => value)
    .map(([key, value]) => `&${key}=${encodeURIComponent(value)}`)
    .join('')

// Money of a summary cell: base before VAT (commission base) and total.
function Amount({ bucket, unit }: { bucket: SummaryBucket; unit?: 'devoluciones' }) {
  if (bucket.orders === 0) return <span className="cell-sub">—</span>
  const count = unit ? `${bucket.orders} ${bucket.orders === 1 ? 'devolución' : 'devoluciones'}` : `${bucket.orders} ${bucket.orders === 1 ? 'orden' : 'órdenes'}`
  return (
    <>
      <strong>{formatMoney(bucket.base)}</strong>
      <span className="cell-sub">
        {' '}con IVA {formatMoney(bucket.total)} · {count}
      </span>
    </>
  )
}

const QUOTE_STATUS = { DRAFT: 'Borrador', CONVERTED: 'Convertida en orden', CANCELLED: 'Cancelada' } as const

// Sales: quotes (no stock effect) and orders (reservations and dispatches).
// SALES sees only its own documents; ADMIN all (enforced by the API).
type Tab = 'quotes' | 'orders' | 'returns'
const TAB_LABEL: Record<Tab, string> = { quotes: 'Cotizaciones', orders: 'Órdenes de venta', returns: 'Devoluciones' }

export function SalesView({ navigate, initialTab = 'quotes' }: { navigate: Navigate; initialTab?: Tab }) {
  const { user } = useSession()
  const isAdmin = user?.role === 'ADMIN'
  const [tab, setTab] = useKept<Tab>('sales.tab', initialTab)
  const [page, setPage] = useKept('sales.page', 1)
  // ADMIN: who sold what and whether it is paid (commissions).
  const [filters, setFilters] = useKept<OrderFilters>('sales.filters', NO_FILTERS)
  const query = isAdmin ? filterQuery(filters) : ''
  const quotes = useLoad<Page<QuoteRow>>(tab === 'quotes' ? `/quotes?page=${page}&pageSize=20` : null)
  const orders = useLoad<Page<OrderRow>>(tab === 'orders' ? `/sales-orders?page=${page}&pageSize=20${query}` : null)
  const summary = useLoad<SellerSummary[]>(tab === 'orders' && isAdmin ? `/sales-orders/summary?${query.slice(1)}` : null)
  const users = useLoad<AdminUser[]>(tab === 'orders' && isAdmin ? '/users' : null)
  const returns = useLoad<Page<ReturnRow>>(tab === 'returns' ? `/sales-returns?page=${page}&pageSize=20` : null)
  const sellers = (users.data ?? []).filter((u) => u.role === 'SALES' || u.role === 'ADMIN').sort((a, b) => a.name.localeCompare(b.name))
  const current = tab === 'quotes' ? quotes : tab === 'orders' ? orders : returns
  const requestUpdates = useRequestUpdates(true)
  const setFilter = (patch: Partial<OrderFilters>) => {
    setFilters((value) => ({ ...value, ...patch }))
    setPage(1)
  }

  return (
    <>
      <PageHeader
        eyebrow="Ventas"
        title="Cotizaciones y órdenes"
        description="Una cotización no reserva inventario. Al confirmar una orden se reserva el material; las entregas se hacen con despachos."
        actions={
          <button type="button" className="button" onClick={() => navigate({ name: 'quote' })}>
            Nueva cotización
          </button>
        }
      />
      <RequestUpdatesNotice updates={requestUpdates.data} onOpen={(id) => navigate({ name: 'quote', id })} />
      <div className="tabs" role="tablist">
        {(['quotes', 'orders', 'returns'] as const).map((id) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className={tab === id ? 'tab active' : 'tab'}
            onClick={() => {
              setTab(id)
              setPage(1)
            }}
          >
            {TAB_LABEL[id]}
          </button>
        ))}
      </div>
      {tab === 'orders' && isAdmin ? (
        <section className="card">
          <h2 className="subtitle">Ventas por vendedor</h2>
          <div className="filters">
            <Field label="Vendedor">
              <select value={filters.sellerId} onChange={(e) => setFilter({ sellerId: e.target.value })}>
                <option value="">Todos</option>
                {sellers.map((seller) => (
                  <option key={seller.id} value={seller.id}>{seller.name}{seller.active ? '' : ' (inactivo)'}</option>
                ))}
              </select>
            </Field>
            <Field label="Desde">
              <input type="date" value={filters.dateFrom} onChange={(e) => setFilter({ dateFrom: e.target.value })} />
            </Field>
            <Field label="Hasta">
              <input type="date" value={filters.dateTo} onChange={(e) => setFilter({ dateTo: e.target.value })} />
            </Field>
            <Field label="Pago">
              <select value={filters.payment} onChange={(e) => setFilter({ payment: e.target.value as OrderFilters['payment'] })}>
                <option value="">Todos</option>
                <option value="PAID">Pagada</option>
                <option value="PENDING">Pago pendiente</option>
                <option value="NONE">Pago total (sin seguimiento)</option>
              </select>
            </Field>
            <Field label="Estado">
              <select value={filters.status} onChange={(e) => setFilter({ status: e.target.value as OrderFilters['status'] })}>
                <option value="">Todos (el resumen no cuenta canceladas)</option>
                {(Object.keys(ORDER_STATUS_LABEL) as OrderStatus[]).map((status) => (
                  <option key={status} value={status}>{ORDER_STATUS_LABEL[status]}</option>
                ))}
              </select>
            </Field>
          </div>
          {Object.values(filters).some(Boolean) ? (
            <button type="button" className="text-button" onClick={() => { setFilters(NO_FILTERS); setPage(1) }}>Quitar filtros</button>
          ) : null}
          <div className="export-row">
            <DownloadButton path={`/sales-orders/export?${query.slice(1)}`} fallbackName="ventas.xlsx" label="Exportar a Excel" busyLabel="Generando Excel…" />
            <small className="field-hint">
              Con los filtros de arriba: hoja de órdenes, hoja con el detalle de cada renglón y resumen por vendedor. Las canceladas salen en rojo.
            </small>
          </div>
          {summary.error ? <Notice kind="error">{summary.error}</Notice> : null}
          {summary.data ? (
            summary.data.length === 0 ? (
              <p className="field-hint">Sin ventas con estos filtros.</p>
            ) : (
              <div className="table-wrap">
                <table className="seller-summary">
                  <thead>
                    <tr>
                      <th>Vendedor</th><th className="num">Vendido</th><th className="num">Pagado</th><th className="num">Pago pendiente</th><th className="num">Pago total</th><th className="num">Devuelto</th>
                    </tr>
                  </thead>
                  <tbody>
                    {summary.data.map((row) => (
                      <tr key={row.seller.id}>
                        <td data-label="Vendedor">
                          <button type="button" className="link" onClick={() => setFilter({ sellerId: row.seller.id })}>{row.seller.name}</button>
                        </td>
                        <td className="num" data-label="Vendido"><Amount bucket={row.all} /></td>
                        <td className="num" data-label="Pagado"><Amount bucket={row.paid} /></td>
                        <td className="num" data-label="Pago pendiente"><Amount bucket={row.pending} /></td>
                        <td className="num" data-label="Pago total"><Amount bucket={row.cash} /></td>
                        <td className="num" data-label="Devuelto">
                          {row.returned.returns > 0 ? (
                            <Amount bucket={{ orders: row.returned.returns, base: row.returned.base, total: row.returned.total }} unit="devoluciones" />
                          ) : (
                            <span className="cell-sub">—</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          ) : null}
          <p className="field-hint">
            Valores sin IVA después de descuentos (base de comisión) y, debajo, con IVA. El vendedor es quien hizo la cotización. Pagada / pendiente aplica a
            abono y crédito; las ventas de pago total no llevan seguimiento de pago. Devuelto: devoluciones recibidas de esas órdenes (se restan de la base en el Excel).
          </p>
        </section>
      ) : null}
      {current.error ? <Notice kind="error">{current.error}</Notice> : null}
      {current.loading && !current.data ? <Loading /> : null}
      {tab === 'quotes' && quotes.data ? (
        quotes.data.items.length === 0 ? (
          <Empty title="Sin cotizaciones">Crea la primera con «Nueva cotización».</Empty>
        ) : (
          <ul className="doc-list">
            {quotes.data.items.map((quote) => (
              <li key={quote.id}>
                <button type="button" className="doc-row" onClick={() => navigate({ name: 'quote', id: quote.id })}>
                  <span className="doc-main">
                    <strong>
                      {quote.number}
                      {quote.saleType === 'WINDOWS' ? <span className="badge badge-windows">Ventanería{hasLabour(quote) ? ' · con mano de obra' : ''}</span> : null}
                      {quote.saleType === 'OFFCUT' ? <span className="badge badge-muted">Retal</span> : null}
                    </strong>
                    <small>
                      {quote.customerName} · {quote._count.lines} renglones · {formatDateTime(quote.createdAt)}
                      {quote.createdBy ? ` · creada por ${quote.createdBy.name}` : ''}
                    </small>
                  </span>
                  <span className="doc-side">
                    <strong>{formatMoney(quote.total)}</strong>
                    <span className={`badge ${quote.status === 'DRAFT' ? '' : 'badge-muted'}`}>{quote.order ? `Orden ${quote.order.number}` : QUOTE_STATUS[quote.status]}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )
      ) : null}
      {tab === 'orders' && orders.data ? (
        orders.data.items.length === 0 ? (
          <Empty title="Sin órdenes">{query ? 'Ninguna orden cumple estos filtros.' : 'Las órdenes se crean al convertir una cotización.'}</Empty>
        ) : (
          <ul className="doc-list">
            {orders.data.items.map((order) => (
              <li key={order.id}>
                <button type="button" className="doc-row" onClick={() => navigate({ name: 'order', id: order.id })}>
                  <span className="doc-main">
                    <strong>{order.number}</strong>
                    <small>
                      {order.customerName} · {order._count.dispatches} despachos · {formatDateTime(order.createdAt)}
                      {order.createdBy ? (
                        <>
                          {' · '}vendedor <strong>{order.createdBy.name}</strong>
                          {order.convertedBy && order.convertedBy.id !== order.createdBy.id ? ` · convertida por ${order.convertedBy.name}` : ''}
                        </>
                      ) : null}
                    </small>
                  </span>
                  <span className="doc-side">
                    <strong>{formatMoney(order.total)}</strong>
                    <span className={`badge status-${order.status.toLowerCase()}`}>{ORDER_STATUS_LABEL[order.status]}</span>
                    {order.invoiceNumber ? (
                      <span className="badge badge-paid">Factura {order.invoiceNumber}</span>
                    ) : order.requiresBilling && order.status !== 'CANCELLED' ? (
                      <span className="badge badge-warning">Por facturar</span>
                    ) : null}
                    {order.paymentStatus ? (
                      <span className={`badge ${order.paymentStatus === 'PAID' ? 'badge-paid' : 'badge-warning'}`}>{PAYMENT_STATUS_LABEL[order.paymentStatus]}</span>
                    ) : isAdmin ? (
                      <span className="badge badge-muted">Pago total</span>
                    ) : null}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )
      ) : null}
      {tab === 'returns' && returns.data ? (
        returns.data.items.length === 0 ? (
          <Empty title="Sin devoluciones">Se registran desde una orden con material entregado: «Registrar devolución».</Empty>
        ) : (
          <ul className="doc-list">
            {returns.data.items.map((item) => (
              <li key={item.id}>
                <button type="button" className="doc-row" onClick={() => navigate({ name: 'return', id: item.id })}>
                  <span className="doc-main">
                    <strong>{item.number}</strong>
                    <small>
                      {item.order.customerName} · orden {item.order.number} · {RETURN_REASONS.find((r) => r.id === item.reason)?.label ?? item.reason} ·{' '}
                      {formatDateTime(item.createdAt)}
                      {isAdmin ? ` · pidió ${item.requestedBy.name}` : ''}
                    </small>
                  </span>
                  <span className="doc-side">
                    {item.amount ? <strong>{formatMoney(item.amount)}</strong> : null}
                    {item.refundPending ? <span className="badge badge-warning">Reintegro pendiente</span> : null}
                    <span className={RETURN_STATUS_BADGE[item.status]}>{RETURN_STATUS_LABEL[item.status]}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )
      ) : null}
      {current.data && current.data.totalPages > 1 ? (
        <Pagination page={current.data.page} totalPages={current.data.totalPages} total={current.data.total} onChange={setPage} />
      ) : null}
    </>
  )
}
