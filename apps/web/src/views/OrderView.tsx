import { useRef, useState } from 'react'
import { ApiError, describeError } from '../api/client'
import { LocationSelectors } from '../components/LocationSelectors'
import { DownloadPdfButton } from '../components/DownloadPdfButton'
import { OrderPaymentsPanel } from '../components/OrderPaymentsPanel'
import { Field, Loading, Notice, PageHeader } from '../components/ui'
import {
  DISPATCH_STATUS_LABEL,
  ORDER_STATUS_LABEL,
  ORIGIN_LABEL,
  leavesFrom,
  piecesText,
  restrictionText,
  PAYMENT_STATUS_LABEL,
  formatMoney,
  methodsText,
  paymentLabel,
  totalsParts,
  SALE_TYPE_LABEL,
  hasLabour,
  paidByHand,
  type SalesOrder,
  type Shortage,
} from '../lib/commerce'
import { EMPTY_LOCATION, type LocationValue } from '../lib/forms'
import { formatDateTime, lineMaterial, todayIso } from '../lib/format'
import { RETURN_STATUS_BADGE, RETURN_STATUS_LABEL } from '../lib/returns'
import { useMyBranch } from '../lib/myBranch'
import { useLoad } from '../lib/useLoad'
import { uuid } from '../lib/uuid'
import { useUnsavedWork } from '../pwa/workGuard'
import { useSession } from '../session/session-context'
import type { Navigate } from './navigation'

// Sales order: confirmation reserves everything or nothing (shortages are
// shown and the order waits for supply); deliveries are dispatches assigned
// to a warehouse worker of the order's location. The billing role only reads
// it, downloads the PDF and records the invoice.
export function OrderView({ id, navigate, onChanged }: { id: string; navigate: Navigate; onChanged?: () => void }) {
  const { request, user } = useSession()
  const isAdmin = user?.role === 'ADMIN'
  const billingRole = user?.role === 'BILLING'
  const enc = encodeURIComponent
  const order = useLoad<SalesOrder>(`/sales-orders/${enc(id)}`)
  const [location, setLocation] = useState<LocationValue>(EMPTY_LOCATION)
  const [shortages, setShortages] = useState<Shortage[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [deliveredAccessories, setDeliveredAccessories] = useState<'RESTOCK' | 'ADJUSTED' | ''>('')
  const [cancelReason, setCancelReason] = useState<string | null>(null)
  // `accessories`: a dispatch of the accessory lines (accessories warehouse,
  // executed by Accesorios); otherwise the profiles (warehouse staff).
  const [dispatchForm, setDispatchForm] = useState<{ assigneeId: string; date: string; time: string; partial: boolean; accessories: boolean; quantities: Record<string, string> } | null>(null)
  const dispatchKey = useRef<string | null>(null)
  const data = order.data
  // Profiles (and lines sold without inventory) need the location they leave
  // from; accessories always leave the accessories warehouse.
  const needsLocation = (data?.lines ?? []).some((line) => !line.accessory)
  const pendingAccessoriesAny = (data?.lines ?? []).some((line) => line.accessory)
  // Sales choose only the branch (docs/bitacora.md#ordenes-y-reservas): the seller's
  // own by default.
  const myBranch = useMyBranch()
  const branch: LocationValue = location.branchId ? location : { ...EMPTY_LOCATION, branchId: myBranch?.id ?? '' }
  // Dispatches leave from the branch where the order was reserved (or the
  // one chosen for a partial delivery of an unreserved order).
  const dispatchLocation = dispatchForm?.accessories ? (data?.accessoryLocationId ?? '') : (data?.inventoryLocation?.id ?? '')
  const assignees = useLoad<{ id: string; name: string }[]>(
    dispatchForm && dispatchLocation
      ? `/dispatches/eligible-assignees?inventoryLocationId=${enc(dispatchLocation)}`
      : dispatchForm && !dispatchForm.accessories && branch.branchId
        ? `/dispatches/eligible-assignees?branchId=${enc(branch.branchId)}`
        : null,
  )

  useUnsavedWork(dispatchForm ? 'Despacho de una orden sin crear' : cancelReason ? 'Cancelación de orden sin confirmar' : null)

  const run = async (action: () => Promise<void>) => {
    setBusy(true)
    setError(null)
    try {
      await action()
    } catch (err) {
      setError(describeError(err))
    } finally {
      setBusy(false)
    }
  }

  // An order marked paid by hand in a previous version goes back to pending to
  // record its real payments. Paid is never set by hand: the payments say it.
  const backToPending = () =>
    run(async () => {
      await request(`/sales-orders/${enc(id)}/payment-status`, { method: 'PATCH', body: { status: 'PENDING' } })
      order.reload()
    })

  const confirm = () =>
    run(async () => {
      const { data: result } = await request<{ confirmed: boolean; shortages: Shortage[] }>(`/sales-orders/${enc(id)}/confirm`, {
        method: 'POST',
        // Accessories go from the accessories warehouse: an order of
        // accessories only does not choose a location.
        body: needsLocation ? { branchId: branch.branchId } : {},
      })
      setShortages(result.confirmed ? null : result.shortages)
      order.reload()
    })

  const openDispatchForm = (partial: boolean, accessories: boolean) => {
    if (!data) return
    dispatchKey.current = null
    const quantities: Record<string, string> = {}
    for (const line of data.lines) {
      if (line.unauthorisedQuantity > 0 && Boolean(line.accessory) === accessories) quantities[line.id] = partial ? '' : String(line.unauthorisedQuantity)
    }
    // Accesorios dispatches its own counter sales.
    setDispatchForm({ assigneeId: user?.role === 'ACCESSORIES' ? user.id : '', date: todayIso(), time: '17:00', partial, accessories, quantities })
  }

  const createDispatch = () =>
    run(async () => {
      if (!dispatchForm || !data) return
      const lines = Object.entries(dispatchForm.quantities)
        .filter(([, q]) => Number(q) > 0)
        .map(([salesOrderLineId, q]) => ({ salesOrderLineId, quantity: Number(q) }))
      dispatchKey.current ??= uuid()
      try {
        const { data: created } = await request<{ id: string }>(`/sales-orders/${enc(id)}/dispatches`, {
          method: 'POST',
          body: {
            operationKey: dispatchKey.current,
            assigneeId: dispatchForm.assigneeId,
            dueAt: `${dispatchForm.date}T${dispatchForm.time}:00-05:00`,
            lines,
            ...(dispatchForm.partial
              ? { partial: true, ...(dispatchForm.accessories || data.inventoryLocation ? {} : { branchId: branch.branchId }) }
              : {}),
          },
        })
        dispatchKey.current = null
        setDispatchForm(null)
        navigate({ name: 'dispatch', id: created.id })
      } catch (err) {
        if (!(err instanceof ApiError && (err.status === 0 || err.status >= 500))) dispatchKey.current = null
        throw err
      }
    })

  // Accessories already with the customer: they have no return, so only the
  // administrator cancels, saying how they came back.
  const accessoriesOut = Boolean(data?.lines.some((line) => line.accessory && line.dispatchedQuantity > 0))
  const cancel = () =>
    run(async () => {
      await request(`/sales-orders/${enc(id)}/cancel`, { method: 'POST', body: { reason: cancelReason?.trim(), ...(isAdmin && accessoriesOut && deliveredAccessories ? { deliveredAccessories } : {}) } })
      setCancelReason(null)
      order.reload()
    })

  if (order.loading && !data) return <Loading />
  if (order.error && !data) return <Notice kind="error">{order.error}</Notice>
  if (!data) return null

  const canConfirm = data.status === 'DRAFT' || data.status === 'PENDING_SUPPLY'
  // Profiles and accessories are dispatched apart (each from its place).
  const pendingProfiles = data.lines.some((line) => line.unauthorisedQuantity > 0 && !line.accessory)
  const pendingAccessories = data.lines.some((line) => line.unauthorisedQuantity > 0 && line.accessory)
  const confirmed = data.status === 'CONFIRMED'
  const unreserved = data.status === 'DRAFT' || data.status === 'PENDING_SUPPLY'
  const dispatchOptions = [
    ...(confirmed && pendingProfiles ? [{ partial: false, accessories: false, label: pendingAccessories ? 'Crear despacho de perfiles' : 'Crear despacho' }] : []),
    ...(confirmed && pendingAccessories ? [{ partial: false, accessories: true, label: pendingProfiles ? 'Crear despacho de accesorios' : 'Crear despacho' }] : []),
    ...(unreserved && pendingProfiles ? [{ partial: true, accessories: false, label: pendingAccessories ? 'Entrega parcial de perfiles' : 'Autorizar entrega parcial' }] : []),
    // A partial delivery of accessories needs their warehouse (set on the first confirmation).
    ...(unreserved && pendingAccessories && data.accessoryLocationId
      ? [{ partial: true, accessories: true, label: pendingProfiles ? 'Entrega parcial de accesorios' : 'Autorizar entrega parcial' }]
      : []),
  ]

  return (
    <>
      <PageHeader
        eyebrow="Ventas · Orden"
        title={data.number}
        description={`${data.customerName} · ${data.saleType === 'OFFCUT' && data.status === 'CONFIRMED' ? 'Confirmada (por entregar)' : ORDER_STATUS_LABEL[data.status]}${data.inventoryLocation ? ` · sale de la ${leavesFrom(data.inventoryLocation)}` : ''}`}
        actions={
          <>
            <DownloadPdfButton path={`/sales-orders/${encodeURIComponent(data.id)}/pdf`} fallbackName={data.number} />
            <button
              type="button"
              className="button button-secondary"
              onClick={() => navigate(billingRole ? { name: 'billing' } : { name: 'sales', tab: 'orders' })}
            >
              {billingRole ? 'Volver a facturación' : 'Volver a ventas'}
            </button>
          </>
        }
      />
      <p className="doc-facts">
        <span>Modalidad: <strong>{SALE_TYPE_LABEL[data.saleType ?? 'RETAIL']}{hasLabour(data) ? ' · con mano de obra (no se despacha)' : ''}</strong></span>
        <span>Forma de pago: <strong>{paymentLabel(data)}</strong></span>
        {data.payments?.length ? <span>Métodos de pago: <strong>{methodsText(data.payments)}</strong></span> : null}
        {data.paymentStatus ? (
          <span className="payment-state">
            <span className={`badge ${data.paymentStatus === 'PAID' ? 'badge-paid' : 'badge-warning'}`}>{PAYMENT_STATUS_LABEL[data.paymentStatus]}</span>
            {data.paymentStatusAt ? (
              <small>
                {data.paymentStatus === 'PAID' ? 'registrada' : 'marcada'} {formatDateTime(data.paymentStatusAt)}
                {isAdmin && data.paymentStatusBy ? ` por ${data.paymentStatusBy.name}` : ''}
              </small>
            ) : null}
            {/* The payments decide the state (see Pagos). */}
            {paidByHand(data) && data.status !== 'CANCELLED' ? (
              <button type="button" className="text-button" disabled={busy} onClick={() => void backToPending()}>
                Volver a pendiente
              </button>
            ) : null}
          </span>
        ) : null}
        {(isAdmin || billingRole) && data.createdBy ? (
          <span>
            Vendedor <strong>{data.createdBy.name}</strong> · {formatDateTime(data.createdAt)}
            {data.convertedBy && data.convertedBy.id !== data.createdBy.id ? <> · convertida por {data.convertedBy.name}</> : null}
          </span>
        ) : null}
      </p>
      {error ? <Notice kind="error">{error}</Notice> : null}
      {data.status === 'CANCELLED' ? <Notice kind="warning">Orden cancelada: {data.cancelReason}</Notice> : null}

      {/* Total, paid, balance and abonos (ADMIN and the seller; billing reads the order without them). */}
      <OrderPaymentsPanel order={data} canRecord={user?.role === 'ADMIN' || user?.role === 'SALES' || user?.role === 'ACCESSORIES'} onChanged={() => order.reload()} />

      <section className="card">
        <h2 className="subtitle">Renglones</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>#</th><th>Material</th><th className="num">Pedido</th><th className="num">Reservado</th><th className="num">En despachos</th><th className="num">Entregado</th><th className="num">Total</th>
              </tr>
            </thead>
            <tbody>
              {data.lines.map((line) => (
                <tr key={line.id}>
                  <td data-label="#">{line.lineNo}</td>
                  <td data-label="Material">
                    {lineMaterial(line)} · {line.finishDescription ?? line.finishCode}
                    {isAdmin && restrictionText(line.origin, line.supplierName) ? <span className="cell-sub"> {restrictionText(line.origin, line.supplierName)}</span> : null}
                    {line.accessory ? <span className="cell-sub"> Accesorio (unidades)</span> : null}
                    {line.manualPrice ? (
                      <span className="cell-sub" title={line.priceReason ?? undefined}>
                        {' '}Precio manual{line.manualApprovedBy ? ` autorizado por ${line.manualApprovedBy.name}` : ''}
                      </span>
                    ) : null}
                    {line.stockTracked ? null : (
                      <span className="cell-sub">
                        {' '}
                        <span className="badge badge-muted">{data.saleType === 'OFFCUT' ? 'Retal' : 'Sin inventario'}</span>{' '}
                        {line.deliveredBy
                          ? `Entregado por ${line.deliveredBy.name}${line.deliveredAt ? ` · ${formatDateTime(line.deliveredAt)}` : ''}`
                          : data.status === 'CANCELLED'
                            ? 'No se entregó: la orden se canceló'
                            : data.status === 'DRAFT'
                              ? 'Al confirmar la orden, bodega recibe la tarea de entregarlo (no se reserva ni se despacha con chip)'
                              : 'Bodega marca la entrega (no se reserva ni se despacha con chip)'}
                      </span>
                    )}
                  </td>
                  <td className="num" data-label="Pedido">{piecesText(line.quantity, line.lengthMeters)}</td>
                  <td className="num" data-label="Reservado">{line.reservedQuantity}</td>
                  <td className="num" data-label="En despachos">{line.authorisedQuantity}</td>
                  <td className="num" data-label="Entregado">
                    {line.dispatchedQuantity}
                    {line.deliveredOffcuts != null ? (
                      <small className="field-hint"> · {line.dispatchedQuantity - line.deliveredOffcuts} de tira · {line.deliveredOffcuts} de retal</small>
                    ) : null}
                  </td>
                  <td className="num" data-label="Total">{formatMoney(line.lineTotal)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="quote-totals">
          {totalsParts(data)} · <strong>Total {formatMoney(data.total)}</strong>
        </p>
      </section>

      <BillingCard
        order={data}
        onChanged={() => {
          order.reload()
          // The billing task may have been completed (menu badge).
          onChanged?.()
        }}
      />

      <ReturnsCard order={data} navigate={navigate} canRequest={user?.role === 'ADMIN' || user?.role === 'SALES'} />

      {billingRole ? null : (
      <>
      {canConfirm ? (
        <section className="card">
          <h2 className="subtitle">Confirmar y reservar</h2>
          <p className="field-hint">
            {data.saleType === 'OFFCUT'
              ? 'Venta de retal: elige la sucursal. No se reserva ni descuenta inventario; a bodega de esa sucursal le llega la tarea de entregar los pedazos.'
              : data.lines.every((line) => !line.stockTracked)
              ? 'Todos los renglones se venden sin inventario: no se reserva nada y a bodega de la sucursal elegida le llega la tarea de entregarlos.'
              : `Elige la sucursal: se reserva la cantidad completa de cada renglón en sus bodegas y almacenes, o nada, y el sistema indica de dónde sacar cada paquete. Si falta material, la orden queda pendiente de abastecimiento.${
                  data.lines.some((line) => !line.stockTracked)
                    ? ' Los renglones sin inventario no se reservan: a bodega de esa sucursal le llega la tarea de entregarlos.'
                    : ''
                }`}
          </p>
          {pendingAccessoriesAny ? <p className="field-hint">Los accesorios se reservan en la bodega de accesorios.</p> : null}
          {needsLocation ? (
            <div className="form-grid">
              <LocationSelectors value={branch} onChange={setLocation} mode="form" depth="branch" />
            </div>
          ) : null}
          {shortages ? (
            <Notice kind="warning">
              No hay material suficiente; no se reservó nada:
              <ul>
                {shortages.map((s) => (
                  <li key={s.lineNo}>
                    Renglón {s.lineNo} ({s.referenceCode} {s.finishCode}{isAdmin && s.origin ? `, ${ORIGIN_LABEL[s.origin]}` : ''}): requiere {s.required}, disponibles {s.available}, faltan <strong>{s.missing}</strong>
                  </li>
                ))}
              </ul>
              {data.lines.some((line) => !line.stockTracked && !line.deliveredAt)
                ? 'Los renglones sin inventario no esperan: bodega ya recibió la tarea de entregarlos.'
                : null}
            </Notice>
          ) : null}
          <div className="actions">
            <button type="button" className="button" disabled={busy || (needsLocation && !branch.branchId)} onClick={() => void confirm()}>
              Confirmar orden
            </button>
          </div>
        </section>
      ) : null}

      <section className="card">
        <h2 className="subtitle">Despachos</h2>
        {data.dispatches.length === 0 ? <p className="field-hint">Aún no hay despachos.</p> : null}
        <ul className="doc-list">
          {data.dispatches.map((dispatch) => (
            <li key={dispatch.id}>
              <button type="button" className="doc-row" onClick={() => navigate({ name: 'dispatch', id: dispatch.id })}>
                <span className="doc-main">
                  <strong>{dispatch.number}{dispatch.partial ? ' · parcial' : ''}</strong>
                  <small>{dispatch.assignee.name} · plazo {formatDateTime(dispatch.dueAt)}</small>
                </span>
                <span className="doc-side">
                  {dispatch._count.incidents > 0 ? <span className="badge badge-warning">{dispatch._count.incidents} incidencias</span> : null}
                  <span className="badge">{DISPATCH_STATUS_LABEL[dispatch.status]}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
        {!dispatchForm && dispatchOptions.length > 0 ? (
          <div className="actions">
            {dispatchOptions.map((option) => (
              <button
                key={`${option.partial}-${option.accessories}`}
                type="button"
                className={option.partial ? 'button button-secondary' : 'button'}
                onClick={() => openDispatchForm(option.partial, option.accessories)}
              >
                {option.label}
              </button>
            ))}
          </div>
        ) : null}
        {dispatchForm ? (
          <div className="dispatch-form">
            {dispatchForm.partial ? (
              <Notice kind="info">Entrega parcial: se reserva solo lo que autorices aquí; el resto de la orden queda pendiente.</Notice>
            ) : null}
            {dispatchForm.partial && !dispatchForm.accessories && !data.inventoryLocation ? (
              <div className="form-grid">
                <LocationSelectors value={branch} onChange={setLocation} mode="form" depth="branch" />
              </div>
            ) : null}
            <div className="form-grid">
              {data.lines.filter((line) => line.unauthorisedQuantity > 0 && Boolean(line.accessory) === dispatchForm.accessories).map((line) => (
                <Field
                  key={line.id}
                  label={`Renglón ${line.lineNo}: ${lineMaterial(line)}${isAdmin && line.origin ? ` ${ORIGIN_LABEL[line.origin]}` : ''}`}
                  hint={`Hasta ${line.unauthorisedQuantity} ${line.accessory ? 'unidades' : 'perfiles'}`}
                >
                  <input
                    type="number"
                    min={0}
                    max={line.unauthorisedQuantity}
                    value={dispatchForm.quantities[line.id] ?? ''}
                    onChange={(e) => setDispatchForm({ ...dispatchForm, quantities: { ...dispatchForm.quantities, [line.id]: e.target.value } })}
                  />
                </Field>
              ))}
              <Field
                label={dispatchForm.accessories ? 'Responsable de accesorios' : 'Responsable de bodega'}
                hint={dispatchForm.accessories ? 'Usuarios de Accesorios (o de Ventas y accesorios).' : 'Usuarios de bodega asignados a la ubicación de salida.'}
              >
                <select value={dispatchForm.assigneeId} onChange={(e) => setDispatchForm({ ...dispatchForm, assigneeId: e.target.value })}>
                  <option value="">Elige…</option>
                  {(assignees.data ?? []).map((user) => (
                    <option key={user.id} value={user.id}>{user.name}</option>
                  ))}
                </select>
                {assignees.data && assignees.data.length === 0 ? (
                  <span className="field-error">
                    {dispatchForm.accessories ? 'No hay usuarios de Accesorios activos (Administración → Usuarios).' : 'No hay usuarios de bodega con esa ubicación (Administración → Usuarios).'}
                  </span>
                ) : null}
              </Field>
              <Field label="Fecha límite">
                <input type="date" value={dispatchForm.date} onChange={(e) => setDispatchForm({ ...dispatchForm, date: e.target.value })} />
              </Field>
              <Field label="Hora (Colombia)">
                <input type="time" value={dispatchForm.time} onChange={(e) => setDispatchForm({ ...dispatchForm, time: e.target.value })} />
              </Field>
            </div>
            <div className="actions">
              <button type="button" className="button" disabled={busy || !dispatchForm.assigneeId} onClick={() => void createDispatch()}>
                {busy ? 'Creando…' : 'Crear despacho y tarea'}
              </button>
              <button type="button" className="text-button" onClick={() => setDispatchForm(null)}>Cancelar</button>
            </div>
          </div>
        ) : null}
      </section>

      {data.status !== 'CANCELLED' && data.status !== 'COMPLETED' ? (
        <section className="card">
          {cancelReason === null ? (
            <button type="button" className="text-button danger" onClick={() => setCancelReason('')}>Cancelar orden…</button>
          ) : (
            <>
              <Field label="Motivo de la cancelación" hint="Libera las reservas y los despachos abiertos. Si el cliente ya tiene material, registra primero la devolución.">
                <input value={cancelReason} maxLength={500} onChange={(e) => setCancelReason(e.target.value)} />
              </Field>
              {accessoriesOut && isAdmin ? (
                <Field label="Accesorios ya entregados" hint="Cancela solo si el cliente los devolvió. Si ya sumaste esas unidades con un ajuste, no las sumes otra vez.">
                  <select value={deliveredAccessories} onChange={(e) => setDeliveredAccessories(e.target.value as typeof deliveredAccessories)}>
                    <option value="">Elige…</option>
                    <option value="RESTOCK">Volvieron: sumarlos ahora a su canasta</option>
                    <option value="ADJUSTED">Volvieron y ya se ajustó el inventario</option>
                  </select>
                </Field>
              ) : accessoriesOut ? (
                <Notice kind="warning">Los accesorios de esta orden ya se entregaron. Si el cliente los devolvió, pide a un administrador que la cancele.</Notice>
              ) : null}
              <div className="actions">
                <button type="button" className="button button-danger" disabled={busy || !cancelReason.trim() || (accessoriesOut && !(isAdmin && deliveredAccessories))} onClick={() => void cancel()}>Cancelar orden</button>
                <button type="button" className="text-button" onClick={() => setCancelReason(null)}>Volver</button>
              </div>
            </>
          )}
        </section>
      ) : null}
      </>
      )}
    </>
  )
}

// Sales returns (documento DV) of the order. The seller (own orders) or
// ADMIN registers one for delivered material; billing reads them (credit
// notes of invoiced orders).
function ReturnsCard({ order, navigate, canRequest }: { order: SalesOrder; navigate: Navigate; canRequest: boolean }) {
  const returns = order.returns ?? []
  const delivered = order.lines.some((line) => line.dispatchedQuantity > 0)
  const possible = canRequest && delivered && order.status !== 'CANCELLED'
  if (returns.length === 0 && !possible) return null
  const returned = Number(order.returnSummary?.returned ?? 0)
  return (
    <section className="card">
      <div className="payments-head">
        <h2 className="subtitle">Devoluciones</h2>
        {possible ? (
          <button type="button" className="button button-secondary" onClick={() => navigate({ name: 'returnNew', orderId: order.id })}>
            Registrar devolución
          </button>
        ) : null}
      </div>
      {returns.length === 0 ? (
        <p className="field-hint">Si el cliente devuelve material entregado (por ejemplo, se llevó otra referencia o color), regístralo aquí: bodega lo recibe y el valor descuenta del saldo o queda a favor del cliente.</p>
      ) : (
        <ul className="doc-list">
          {returns.map((item) => (
            <li key={item.id}>
              <button type="button" className="doc-row" onClick={() => navigate({ name: 'return', id: item.id })}>
                <span className="doc-main">
                  <strong>{item.number}</strong>
                  <small>
                    {item.reasonLabel} · {formatDateTime(item.createdAt)}
                    {item.amount ? ` · ${formatMoney(item.amount)}` : ''}
                    {item.creditNoteNumber ? ` · nota crédito ${item.creditNoteNumber}` : ''}
                  </small>
                </span>
                <span className="doc-side">
                  {item.refundPending ? <span className="badge badge-warning">Reintegro pendiente</span> : null}
                  <span className={RETURN_STATUS_BADGE[item.status]}>{RETURN_STATUS_LABEL[item.status]}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {returned > 0 ? (
        <p className="quote-totals">
          Devuelto {formatMoney(returned)} · <strong>Total neto {formatMoney(order.returnSummary?.net ?? order.total)}</strong>
        </p>
      ) : null}
    </section>
  )
}

// Electronic invoice of the order (made in another software). The seller
// (own orders) or ADMIN marks whether it is needed; the billing user (or
// ADMIN) records the invoice number. The customer needs NIT / ID and e-mail.
function BillingCard({ order, onChanged }: { order: SalesOrder; onChanged: () => void }) {
  const { request, user } = useSession()
  const enc = encodeURIComponent
  const canMark = user?.role === 'ADMIN' || user?.role === 'SALES'
  const canInvoice = user?.role === 'ADMIN' || user?.role === 'BILLING'
  const [invoice, setInvoice] = useState('')
  const [customerData, setCustomerData] = useState<{ taxId: string; email: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const lock = useRef(false)
  useUnsavedWork(invoice.trim() ? 'Número de factura sin registrar' : null)

  const run = async (action: () => Promise<void>) => {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError(null)
    try {
      await action()
      onChanged()
    } catch (err) {
      setError(describeError(err))
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  const cancelled = order.status === 'CANCELLED'
  const customer = order.customer
  const missingData = !customer?.taxId?.trim() || !customer?.email?.trim()

  const setRequired = (required: boolean) =>
    run(async () => {
      if (required && customerData && customer) {
        await request(`/customers/${enc(customer.id)}/billing-data`, { method: 'PATCH', body: { taxId: customerData.taxId.trim(), email: customerData.email.trim() } })
      }
      await request(`/sales-orders/${enc(order.id)}/billing`, { method: 'PATCH', body: { required } })
      setCustomerData(null)
    })

  const recordInvoice = () =>
    run(async () => {
      await request(`/sales-orders/${enc(order.id)}/invoice`, { method: 'POST', body: { invoiceNumber: invoice.trim() } })
      setInvoice('')
    })

  // Nothing to show to whom cannot act on an order that does not need it.
  if (!order.requiresBilling && (!canMark || cancelled)) return null

  return (
    <section className="card billing-card">
      <h2 className="subtitle">Facturación electrónica</h2>
      {error ? <Notice kind="error">{error}</Notice> : null}
      {order.billedAt ? (
        <Notice kind={cancelled ? 'warning' : 'success'}>
          Facturada con la factura <strong>{order.invoiceNumber}</strong>
          {order.billedBy ? ` por ${order.billedBy.name}` : ''} ({formatDateTime(order.billedAt)}).
          {cancelled ? ' La orden se canceló después: facturación recibió una tarea para anular la factura.' : ''}
        </Notice>
      ) : order.requiresBilling ? (
        cancelled ? (
          <p className="field-hint">La orden se canceló antes de facturarse: ya no se factura.</p>
        ) : (
          <p className="field-hint">
            Pendiente de facturar{order.billingRequestedAt ? ` (enviada a facturación el ${formatDateTime(order.billingRequestedAt)})` : ''}. La factura se genera en el
            software de facturación con el PDF de esta orden.
          </p>
        )
      ) : (
        <p className="field-hint">Márcala si el cliente necesita factura electrónica: le llega a facturación como tarea, con el PDF de la orden.</p>
      )}

      {canMark && !order.billedAt && !cancelled ? (
        <label className="check billing-check">
          <input
            type="checkbox"
            checked={Boolean(order.requiresBilling) || customerData !== null}
            disabled={busy}
            onChange={(e) => {
              if (!e.target.checked) {
                if (customerData) setCustomerData(null)
                else void setRequired(false)
              } else if (missingData) {
                setCustomerData({ taxId: customer?.taxId ?? '', email: customer?.email ?? '' })
              } else {
                void setRequired(true)
              }
            }}
          />
          <span>Requiere facturación</span>
        </label>
      ) : null}

      {customerData ? (
        <div className="billing-customer">
          <Notice kind="info">Para facturar, el cliente {customer?.name ?? ''} necesita NIT o cédula y correo electrónico. Se guardan en el cliente.</Notice>
          <div className="form-grid">
            <Field label="NIT o cédula">
              <input value={customerData.taxId} maxLength={30} disabled={busy} onChange={(e) => setCustomerData({ ...customerData, taxId: e.target.value })} />
            </Field>
            <Field label="Correo para la factura">
              <input type="email" value={customerData.email} maxLength={150} disabled={busy} onChange={(e) => setCustomerData({ ...customerData, email: e.target.value })} />
            </Field>
          </div>
          <div className="actions">
            <button type="button" className="button" disabled={busy || !customerData.taxId.trim() || !customerData.email.trim()} onClick={() => void setRequired(true)}>
              {busy ? 'Enviando…' : 'Guardar datos y enviar a facturación'}
            </button>
            <button type="button" className="text-button" disabled={busy} onClick={() => setCustomerData(null)}>Cancelar</button>
          </div>
        </div>
      ) : null}

      {canInvoice && order.requiresBilling && !order.billedAt && !cancelled ? (
        <div className="billing-invoice">
          <Field label="Número de la factura" hint="El de la factura generada en el software de facturación (p. ej. FE-1234).">
            <input value={invoice} maxLength={40} disabled={busy} onChange={(e) => setInvoice(e.target.value)} />
          </Field>
          <div className="actions">
            <button type="button" className="button" disabled={busy || !invoice.trim()} onClick={() => void recordInvoice()}>
              {busy ? 'Guardando…' : 'Marcar como facturada'}
            </button>
          </div>
        </div>
      ) : null}
    </section>
  )
}
