import { useRef, useState } from 'react'
import { describeError } from '../api/client'
import { formatDateTime } from '../lib/format'
import { bogotaTime, durationText, relative, type Task } from '../lib/tasks'
import { useSession } from '../session/session-context'
import { ReopenTask } from './ReopenTask'
import { IconCheck, IconClock, IconUser } from './icons'

const STATUS_LABEL = { pending: 'Pendiente', completed: 'Completada', incomplete: 'Incompleta' } as const

export function TaskCard({
  task,
  now,
  showAssignee,
  onCompleted,
  onOpenDispatch,
  onOpenQuote,
  onOpenRequest,
  onOpenOrder,
  onOpenVoucher,
  onOpenPricing,
  onOpenReturn,
}: {
  task: Task
  now: number
  showAssignee: boolean
  onCompleted: () => void
  onOpenDispatch?: (dispatchId: string) => void
  onOpenQuote?: (quoteId: string) => void
  onOpenRequest?: (requestId: string) => void
  onOpenOrder?: (orderId: string) => void
  onOpenVoucher?: (voucherId: string) => void
  // Owner only: Administración → Precios de venta with the purchase chosen.
  onOpenPricing?: (purchaseId: string) => void
  onOpenReturn?: (returnId: string) => void
}) {
  const { request, user } = useSession()
  const [confirming, setConfirming] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const lock = useRef(false)

  // The list refreshes every minute; meanwhile a task past its deadline is
  // shown as expired and can no longer be completed.
  // Dispatch and discount approval tasks are completed by their own flow and
  // never become "incomplete": they stay pending, overdue.
  const isDispatch = task.kind !== undefined && task.kind !== 'GENERAL'
  const expiredLocally = !isDispatch && task.status === 'pending' && new Date(task.dueAt).getTime() <= now
  const status = expiredLocally ? 'incomplete' : task.status
  const overdue = isDispatch && status === 'pending' && new Date(task.dueAt).getTime() <= now
  // An accessory notice is only information: its assignee marks it as seen,
  // even after its date.
  // A pending sale price (accessory purchase) closes the same way, to keep the
  // current prices; it also closes by itself when the prices are set.
  const pricing = task.kind === 'SALE_PRICE_PENDING'
  const incomplete = task.kind === 'INCOMPLETE_BUNDLE'
  const notice = task.kind === 'ACCESSORY_NOTICE' || pricing || incomplete
  const canComplete = (!isDispatch || notice) && status === 'pending' && task.assigneeId === user?.id
  const dueSoon = status === 'pending' && new Date(task.dueAt).getTime() - now < 3 * 3_600_000
  const customer = task.kind === 'DISPATCH' ? task.dispatch?.salesOrder?.customerName : task.kind === 'UNTRACKED_DELIVERY' ? task.salesOrder?.customerName : undefined
  const assignedByOther = task.createdById !== task.assigneeId

  // Sale without inventory: its assignee (or an administrator) marks the
  // material delivered; that completes the task and maybe the order.
  const delivery = task.kind === 'UNTRACKED_DELIVERY' && task.salesOrder
  const canDeliver = delivery && status === 'pending' && (task.assigneeId === user?.id || user?.role === 'ADMIN')
  const [confirmingDelivery, setConfirmingDelivery] = useState(false)
  const deliver = async () => {
    if (lock.current || !task.salesOrder) return
    lock.current = true
    setPending(true)
    setError(null)
    try {
      await request(`/sales-orders/${encodeURIComponent(task.salesOrder.id)}/untracked-delivery`, { method: 'POST', body: {} })
      onCompleted()
    } catch (err) {
      setError(describeError(err))
      setConfirmingDelivery(false)
    } finally {
      lock.current = false
      setPending(false)
    }
  }

  const complete = async () => {
    if (lock.current) return
    lock.current = true
    setPending(true)
    setError(null)
    try {
      await request(`/tasks/${encodeURIComponent(task.id)}/complete`, { method: 'PATCH' })
      onCompleted()
    } catch (err) {
      setError(describeError(err))
      setConfirming(false)
    } finally {
      lock.current = false
      setPending(false)
    }
  }

  return (
    <article className={`task-card ${status}${dueSoon ? ' due-soon' : ''}`}>
      <div className="task-main">
        <div className="task-title-row">
          {/* Whose material it is comes first: the numbers go below. */}
          <h3>{customer ?? task.title}</h3>
          <span className={`task-status ${status}${overdue ? ' overdue' : ''}`}>{expiredLocally ? 'Vencida' : overdue ? 'Atrasada' : STATUS_LABEL[status]}</span>
        </div>
        {customer ? <p className="task-subtitle">{task.title}</p> : null}
        {task.description ? <p className="task-description">{task.description}</p> : null}
        <p className="task-meta">
          <span>
            <IconClock />
            {status === 'completed' && task.completedAt
              ? `Completada ${formatDateTime(task.completedAt)} · tardó ${durationText(task.createdAt, task.completedAt)}`
              : status === 'incomplete'
                ? `Venció ${formatDateTime(task.dueAt)}`
                : `Vence ${relative(task.dueAt, now)} · ${bogotaTime(task.dueAt)}`}
          </span>
          {showAssignee ? (
            <span>
              <IconUser />
              {task.assignee.name}
            </span>
          ) : null}
          {task.dispatch?._count?.comments ? <span>💬 {task.dispatch._count.comments} {task.dispatch._count.comments === 1 ? 'comentario' : 'comentarios'}</span> : null}
          {assignedByOther ? <span className="task-assigned-by">Asignada por {task.createdBy.name}</span> : null}
        </p>
        {error ? <p className="field-error">{error}</p> : null}
      </div>

      {task.kind === 'DISCOUNT_APPROVAL' && task.discountRequest && onOpenQuote ? (
        <div className="task-actions">
          <button type="button" className="button" onClick={() => onOpenQuote(task.discountRequest!.quote.id)}>
            {status === 'pending' ? 'Revisar y responder' : `Ver ${task.discountRequest.quote.number}`}
          </button>
        </div>
      ) : null}

      {(task.kind === 'MATERIAL_REQUEST' || task.kind === 'MATERIAL_RECEPTION') && task.materialRequest && onOpenRequest ? (
        <div className="task-actions">
          <button type="button" className="button" onClick={() => onOpenRequest(task.materialRequest!.id)}>
            {status === 'pending' ? (task.kind === 'MATERIAL_REQUEST' ? 'Preparar solicitud' : 'Revisar y marcar recibido') : `Ver ${task.materialRequest.number}`}
          </button>
        </div>
      ) : null}

      {task.kind === 'BILLING' && task.salesOrder && onOpenOrder ? (
        <div className="task-actions">
          <button type="button" className="button" onClick={() => onOpenOrder(task.salesOrder!.id)}>
            {status === 'pending' ? 'Ver orden y facturar' : `Ver ${task.salesOrder.number}${task.salesOrder.invoiceNumber ? ` · factura ${task.salesOrder.invoiceNumber}` : ''}`}
          </button>
        </div>
      ) : null}

      {canDeliver ? (
        <div className="task-actions">
          {confirmingDelivery ? (
            <>
              <span className="cell-sub">¿Ya entregaste todo el material de {task.salesOrder!.number}?</span>
              <button type="button" className="button" disabled={pending} onClick={() => void deliver()}>
                {pending ? 'Guardando…' : 'Sí, marcar entregado'}
              </button>
              <button type="button" className="button button-secondary" disabled={pending} onClick={() => setConfirmingDelivery(false)}>
                No
              </button>
            </>
          ) : (
            <button type="button" className="button" onClick={() => setConfirmingDelivery(true)}>
              Marcar entregado
            </button>
          )}
        </div>
      ) : null}

      {task.kind === 'DISPATCH' && task.dispatchId && onOpenDispatch ? (
        <div className="task-actions">
          <button type="button" className="button" onClick={() => onOpenDispatch(task.dispatchId!)}>
            {status === 'pending' ? 'Abrir despacho' : 'Ver despacho'}
          </button>
        </div>
      ) : null}

      {(task.kind === 'RETURN_APPROVAL' || task.kind === 'RETURN_RECEPTION' || task.kind === 'CREDIT_NOTE') && task.salesReturn && onOpenReturn ? (
        <div className="task-actions">
          <button type="button" className="button" onClick={() => onOpenReturn(task.salesReturn!.id)}>
            {status !== 'pending'
              ? `Ver ${task.salesReturn.number}`
              : task.kind === 'RETURN_APPROVAL'
                ? 'Revisar y responder'
                : task.kind === 'RETURN_RECEPTION'
                  ? 'Recibir devolución'
                  : 'Registrar nota crédito'}
          </button>
        </div>
      ) : null}

      {pricing && task.purchaseId && onOpenPricing && status === 'pending' ? (
        <div className="task-actions">
          <button type="button" className="button" onClick={() => onOpenPricing(task.purchaseId!)}>
            Fijar precios de venta
          </button>
        </div>
      ) : null}

      {notice && task.accessoryVoucher && onOpenVoucher ? (
        <div className="task-actions">
          <button type="button" className="button button-secondary" onClick={() => onOpenVoucher(task.accessoryVoucher!.id)}>
            Ver {task.accessoryVoucher.number}
          </button>
        </div>
      ) : null}

      {status === 'incomplete' && user?.role === 'ADMIN' ? <ReopenTask task={task} onReopened={onCompleted} /> : null}

      {canComplete ? (
        <div className="task-actions">
          {confirming ? (
            <>
              <button type="button" className="button" disabled={pending} onClick={complete}>
                <IconCheck />
                {pending ? 'Guardando…' : 'Confirmar'}
              </button>
              <button type="button" className="text-button" disabled={pending} onClick={() => setConfirming(false)}>
                Cancelar
              </button>
            </>
          ) : (
            <button type="button" className="button button-secondary" onClick={() => (notice ? void complete() : setConfirming(true))} disabled={pending}>
              <IconCheck />
              {notice ? (pending ? 'Guardando…' : pricing ? 'Mantener precios actuales' : incomplete ? 'Marcar como revisado' : 'Marcar como visto') : 'Marcar completada'}
            </button>
          )}
        </div>
      ) : null}
    </article>
  )
}
