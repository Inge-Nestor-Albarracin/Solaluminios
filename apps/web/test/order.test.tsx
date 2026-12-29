import { screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { UserRole } from '../src/api/types'
import type { OrderLine, OrderPayment, PaymentSummary, SalesOrder } from '../src/lib/commerce'
import { OrderView } from '../src/views/OrderView'
import { LOST, Refusal, fakeApi, inOrder, person, show, textOf } from './support'

const line = (extra: Partial<OrderLine> = {}): OrderLine => ({
  id: 'ol-1', lineNo: 1, referenceCode: 'S100', referenceDescription: 'Jamba', finishCode: 'BL', finishDescription: 'Blanco', origin: null, supplierName: null,
  quantity: 10, lengthMeters: null, lineTotal: '100000', manualPrice: false, reservedQuantity: 0, authorisedQuantity: 0, dispatchedQuantity: 0,
  pendingQuantity: 10, unauthorisedQuantity: 10, stockTracked: true, deliveredAt: null, deliveredBy: null, ...extra,
} as OrderLine)
const summary = (paid: number, extra: Partial<PaymentSummary> = {}): PaymentSummary => ({
  recorded: paid > 0, total: '100000', returned: '0', settled: '0', net: '100000', paid: String(paid), balance: String(100000 - paid), complete: paid === 100000, ...extra,
})
const payment = (extra: Partial<OrderPayment> = {}): OrderPayment => ({
  id: 'pay-1', medium: 'CASH', transferEntity: null, amount: '40000', paidOn: '2026-12-01', note: null, atSale: false,
  createdAt: '2026-12-01T15:00:00.000Z', updatedAt: '2026-12-01T15:00:00.000Z', edited: false, changes: [], ...extra,
})
const order = (extra: Partial<SalesOrder> = {}): SalesOrder => ({
  id: 'so-1', number: 'OV-1', status: 'DRAFT', customerName: 'Vidrios Prueba', paymentMethod: 'PARTIAL', paymentTerms: null, paymentStatus: 'PENDING', paymentStatusAt: null,
  payments: [], paymentSummary: summary(0), subtotal: '84033.61', discountTotal: '0', globalDiscountPercent: '0', globalDiscountAmount: '0', saleType: 'RETAIL',
  assemblyAmount: '0', installationAmount: '0', taxTotal: '15966.39', total: '100000', createdAt: '2026-12-01T15:00:00.000Z', inventoryLocation: null, accessoryLocationId: null,
  quote: null, lines: [line()], dispatches: [], cancelReason: null, customer: { id: 'cus-1', name: 'Vidrios Prueba', taxId: '900', email: 'a@b.co' },
  requiresBilling: false, returns: [], returnSummary: { returned: '0', net: '100000' }, customerCredit: '0', ...extra,
})
const branches = [{ id: 'b-1', code: 'PRI', name: 'Principal' }, { id: 'b-2', code: 'SIB', name: 'Siberia' }]
const base = {
  'GET /transfer-entities': [{ id: 'NEQUI', name: 'Nequi' }],
  'GET /locations/branches': branches,
  'GET /locations/inventory-locations': [{ id: 'bod-2', type: 'WAREHOUSE', branch: branches[1] }],
}
const reserved = {
  status: 'CONFIRMED' as const,
  inventoryLocation: { id: 'bod-1', code: 'BOD', name: 'Bodega', type: 'WAREHOUSE' as const, branch: { id: 'b-1', name: 'Principal' } },
}

async function opened(detail: unknown, extra: Record<string, unknown> = {}, role: UserRole = 'SALES') {
  const api = fakeApi({ ...base, 'GET /sales-orders/so-1': detail, ...extra })
  const navigate = vi.fn()
  const user = show(<OrderView id="so-1" navigate={navigate} />, person(role, { defaultInventoryLocationId: role === 'SALES' ? 'bod-2' : null }))
  await screen.findByRole('heading', { name: 'OV-1' })
  return { api, navigate, user }
}
const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>('button', { name })
const noButton = (name: string | RegExp) => expect(screen.queryByRole('button', { name })).toBeNull()
const card = (title: string) => screen.getByRole('heading', { name: title }).closest('section')!

describe('Confirmar la orden', () => {
  it('propone la sucursal del vendedor y reserva en la que escoja', async () => {
    const { api, user } = await opened(inOrder(order(), order(reserved)), { 'POST /sales-orders/so-1/confirm': { confirmed: true, shortages: [] } })
    const branch = screen.getByLabelText<HTMLSelectElement>(/^Sucursal/)
    await waitFor(() => expect(branch.value).toBe('b-2'))
    await user.selectOptions(branch, 'b-1')
    await user.click(button('Confirmar orden'))
    expect(await screen.findByText(/Reservada · sale de la/)).toBeTruthy()
    expect(api.sent('POST /sales-orders/so-1/confirm')).toEqual([{ branchId: 'b-1' }])
    noButton('Confirmar orden')
  })

  it('sin sucursal no se puede confirmar', async () => {
    await opened(order(), {}, 'ADMIN')
    await screen.findByRole('option', { name: 'Principal (PRI)' })
    expect(button('Confirmar orden').disabled).toBe(true)
  })

  it('si no alcanza dice cuánto falta y que no se reservó nada', async () => {
    const { user } = await opened(inOrder(order(), order({ status: 'PENDING_SUPPLY' })), {
      'POST /sales-orders/so-1/confirm': { confirmed: false, shortages: [{ lineNo: 1, referenceCode: 'S100', finishCode: 'BL', origin: null, required: 10, available: 4, missing: 6 }] },
    })
    await waitFor(() => expect(button('Confirmar orden').disabled).toBe(false))
    await user.click(button('Confirmar orden'))
    await screen.findByText(/Pendiente de abastecimiento/, { selector: '.page-description' })
    const text = textOf(card('Confirmar y reservar'))
    expect(text).toContain('no se reservó nada')
    expect(text).toContain('requiere 10, disponibles 4, faltan 6')
    expect(button('Confirmar orden')).toBeTruthy() // Can be tried again.
  })

  it('una orden solo de accesorios no pide sucursal', async () => {
    const { api, user } = await opened(order({ lines: [line({ accessory: true })] }), { 'POST /sales-orders/so-1/confirm': { confirmed: true, shortages: [] } }, 'ACCESSORIES')
    expect(screen.queryByLabelText(/^Sucursal/)).toBeNull()
    await user.click(button('Confirmar orden'))
    await waitFor(() => expect(api.sent('POST /sales-orders/so-1/confirm')).toEqual([{}]))
  })
})

describe('Crear el despacho', () => {
  const eligible = { 'GET /dispatches/eligible-assignees': [{ id: 'w-1', name: 'Bodeguero' }] }

  it('manda todo lo pendiente; si se pierde la respuesta reintenta con la misma clave', async () => {
    const { api, navigate, user } = await opened(order(reserved), { ...eligible, 'POST /sales-orders/so-1/dispatches': inOrder(LOST, { id: 'des-1' }) })
    await user.click(button('Crear despacho'))
    const create = button('Crear despacho y tarea')
    expect(create.disabled).toBe(true)
    await screen.findByRole('option', { name: 'Bodeguero' })
    await user.selectOptions(screen.getByLabelText(/^Responsable de bodega/), 'w-1')
    await user.click(create)
    await screen.findByRole('alert')
    await user.click(create)
    await waitFor(() => expect(navigate).toHaveBeenCalledWith({ name: 'dispatch', id: 'des-1' }))
    const [first, second] = api.sent('POST /sales-orders/so-1/dispatches')
    expect(first).toMatchObject({ assigneeId: 'w-1', lines: [{ salesOrderLineId: 'ol-1', quantity: 10 }] })
    expect(first.dueAt).toMatch(/T17:00:00-05:00$/)
    expect(first).not.toHaveProperty('partial')
    expect(second.operationKey).toBe(first.operationKey)
  })

  it('perfiles y accesorios salen en despachos aparte', async () => {
    const { api, user } = await opened(order({ ...reserved, accessoryLocationId: 'acc-1', lines: [line(), line({ id: 'ol-2', lineNo: 2, referenceCode: 'ACC', accessory: true, unauthorisedQuantity: 3 })] }), {
      ...eligible, 'POST /sales-orders/so-1/dispatches': { id: 'des-1' },
    })
    expect(button('Crear despacho de perfiles')).toBeTruthy()
    await user.click(button('Crear despacho de accesorios'))
    expect(screen.queryByLabelText(/^Renglón 1/)).toBeNull()
    await screen.findByRole('option', { name: 'Bodeguero' })
    await user.selectOptions(screen.getByLabelText(/^Responsable de accesorios/), 'w-1')
    await user.click(button('Crear despacho y tarea'))
    await waitFor(() => expect(api.sent('POST /sales-orders/so-1/dispatches')[0]?.lines).toEqual([{ salesOrderLineId: 'ol-2', quantity: 3 }]))
  })

  it('la entrega parcial empieza vacía y manda solo lo autorizado', async () => {
    const { api, user } = await opened(order({ status: 'PENDING_SUPPLY' }), { ...eligible, 'POST /sales-orders/so-1/dispatches': { id: 'des-1' } })
    noButton('Crear despacho')
    await user.click(button('Autorizar entrega parcial'))
    const quantity = screen.getByLabelText<HTMLInputElement>(/^Renglón 1/)
    expect(quantity.value).toBe('')
    await user.type(quantity, '4')
    await screen.findByRole('option', { name: 'Bodeguero' })
    await user.selectOptions(screen.getByLabelText(/^Responsable de bodega/), 'w-1')
    await user.click(button('Crear despacho y tarea'))
    await waitFor(() =>
      expect(api.sent('POST /sales-orders/so-1/dispatches')[0]).toMatchObject({ partial: true, branchId: 'b-2', lines: [{ salesOrderLineId: 'ol-1', quantity: 4 }] }),
    )
  })
})

describe('Pagos de la orden', () => {
  it('registra un abono y muestra el saldo que calcula el sistema', async () => {
    const { api, user } = await opened(inOrder(order(), order({ paymentSummary: summary(40000), payments: [payment()] })), { 'POST /sales-orders/so-1/payments': inOrder(LOST, {}) })
    await user.click(button('Agregar abono'))
    const save = button('Guardar abono')
    expect(save.disabled).toBe(true)
    await user.type(screen.getByLabelText(/^Valor recibido/), '40.000')
    await user.click(save)
    await screen.findByRole('alert')
    await user.click(save)
    await waitFor(() => expect(textOf(card('Pagos'))).toMatch(/Saldo pendiente ?\$ ?60\.000/))
    const [first, second] = api.sent('POST /sales-orders/so-1/payments')
    expect(first).toMatchObject({ medium: 'CASH', amount: '40000', additionalParts: [] })
    expect(second.operationKey).toBe(first.operationKey)
    noButton('Guardar abono')
  })

  it('una orden no se marca pagada a mano: solo con sus pagos', async () => {
    await opened(order())
    expect(button('Agregar abono')).toBeTruthy()
    noButton('Marcar como pagada')
    noButton('Volver a pendiente')
  })

  it('la que quedó pagada a mano sin pagos vuelve a pendiente para registrarlos', async () => {
    const { api, user } = await opened(inOrder(order({ paymentStatus: 'PAID' }), order()), { 'PATCH /sales-orders/so-1/payment-status': {} })
    expect(textOf(card('Pagos'))).toContain('no se sabe cuánto pagó el cliente')
    noButton('Agregar abono')
    await user.click(button('Volver a pendiente'))
    await waitFor(() => expect(button('Agregar abono')).toBeTruthy())
    expect(api.sent('PATCH /sales-orders/so-1/payment-status')).toEqual([{ status: 'PENDING' }])
  })

  it('una orden devuelta completa sin pagos no es «pagada a mano»', async () => {
    await opened(order({ paymentStatus: 'PAID', paymentSummary: summary(0, { returned: '100000', net: '0', balance: '0' }) }))
    expect(textOf(card('Pagos'))).not.toContain('a mano')
    noButton('Volver a pendiente')
  })

  it('no deja pasar del saldo; cada cuenta es un método', async () => {
    const { user } = await opened(order())
    await user.click(button('Agregar abono'))
    await user.type(screen.getByLabelText(/^Valor recibido/), '100001')
    expect(screen.getByText(/los pagos superan el saldo/)).toBeTruthy()
    expect(button('Guardar abono').disabled).toBe(true)
    await user.click(button(/^Completar con/))
    expect(button('Guardar abono').disabled).toBe(false)
    // Each account is a method: there is no transfer without one.
    expect(screen.queryByRole('option', { name: /^Transferencia/ })).toBeNull()
    await user.selectOptions(screen.getByLabelText(/^Método de pago/), 'TRANSFER:NEQUI')
    expect(button('Guardar abono').disabled).toBe(false)
  })

  it('ofrece el saldo a favor solo si el cliente tiene, y hasta lo que tiene', async () => {
    const { user } = await opened(order({ customerCredit: '5000' }))
    await user.click(button('Agregar abono'))
    await user.selectOptions(screen.getByLabelText(/^Método de pago/), 'CREDIT_BALANCE')
    await user.type(screen.getByLabelText(/^Valor recibido/), '5001')
    expect(screen.getByText(/saldo a favor disponible no alcanza/)).toBeTruthy()
    expect(button('Guardar abono').disabled).toBe(true)
  })

  it('corregir un abono manda solo lo que cambió', async () => {
    const { api, user } = await opened(order({ paymentSummary: summary(40000), payments: [payment()] }), { 'PATCH /sales-orders/so-1/payments/pay-1': {} })
    await user.click(button('Editar'))
    expect(screen.queryByRole('option', { name: 'Saldo a favor' })).toBeNull()
    const amount = screen.getByLabelText(/^Valor correcto/)
    await user.clear(amount)
    await user.type(amount, '100000') // Its own 40.000 is available again.
    expect(screen.getByText(/la orden queda pagada/)).toBeTruthy()
    await user.click(button('Guardar corrección'))
    await waitFor(() => expect(api.sent('PATCH /sales-orders/so-1/payments/pay-1')).toEqual([{ amount: '100000' }]))
  })

  it('el valor de un pago total no se cambia y no recibe abonos', async () => {
    const { user } = await opened(order({ paymentMethod: 'CASH', paymentStatus: null, paymentSummary: summary(100000), payments: [payment({ amount: '100000', atSale: true })] }))
    noButton('Agregar abono')
    await user.click(button('Editar'))
    expect(screen.getByLabelText<HTMLInputElement>(/^Valor correcto/).disabled).toBe(true)
  })

  it('corrige el reparto de un pago total sin cambiar lo que suma', async () => {
    const payments = [payment({ amount: '30000', atSale: true }), payment({ id: 'pay-2', medium: 'REDEBAN', amount: '70000', atSale: true })]
    const paid = order({ paymentMethod: 'MIXED', paymentStatus: null, paymentSummary: summary(100000), payments })
    const { api, user } = await opened(paid, { 'POST /sales-orders/so-1/payments/split': paid })
    await user.click(button('Corregir reparto'))
    const [cash, card2] = screen.getAllByLabelText<HTMLInputElement>(/^Valor recibido/)
    expect([cash.value, card2.value]).toEqual(['30000', '70000'])
    await user.clear(cash)
    await user.type(cash, '70000')
    expect(button('Guardar reparto').disabled).toBe(true)
    await user.clear(card2)
    await user.type(card2, '30000')
    await user.click(button('Guardar reparto'))
    await waitFor(() => expect(api.sent('POST /sales-orders/so-1/payments/split')).toEqual([{ parts: [{ medium: 'CASH', amount: '70000' }, { medium: 'REDEBAN', amount: '30000' }] }]))
    await waitFor(() => noButton('Guardar reparto'))
  })

  it('un abono no tiene reparto que corregir', async () => {
    await opened(order({ paymentSummary: summary(40000), payments: [payment()] }))
    noButton('Corregir reparto')
  })
})

describe('Facturación, devoluciones y cancelación', () => {
  it('pide NIT y correo antes de enviar a facturación', async () => {
    const { api, user } = await opened(order({ customer: { id: 'cus-1', name: 'Vidrios Prueba', taxId: null, email: 'a@b.co' } }), {
      'PATCH /customers/cus-1/billing-data': {}, 'PATCH /sales-orders/so-1/billing': {},
    })
    await user.click(screen.getByRole('checkbox', { name: 'Requiere facturación' }))
    const send = button('Guardar datos y enviar a facturación')
    expect(send.disabled).toBe(true)
    expect(api.sent('PATCH /sales-orders/so-1/billing')).toEqual([])
    await user.type(screen.getByLabelText(/^NIT o cédula/), '900123')
    await user.click(send)
    await waitFor(() => expect(api.sent('PATCH /sales-orders/so-1/billing')).toEqual([{ required: true }]))
    expect(api.sent('PATCH /customers/cus-1/billing-data')).toEqual([{ taxId: '900123', email: 'a@b.co' }])
  })

  it('Facturación solo registra el número: no confirma, despacha, cobra ni cancela', async () => {
    const { api, user } = await opened(order({ requiresBilling: true, payments: undefined, paymentSummary: undefined }), { 'POST /sales-orders/so-1/invoice': {} }, 'BILLING')
    for (const name of ['Confirmar orden', 'Autorizar entrega parcial', 'Agregar abono', 'Marcar como pagada', 'Cancelar orden…']) noButton(name)
    expect(button('Marcar como facturada').disabled).toBe(true)
    await user.type(screen.getByLabelText(/^Número de la factura/), ' FE-1 ')
    await user.click(button('Marcar como facturada'))
    await waitFor(() => expect(api.sent('POST /sales-orders/so-1/invoice')).toEqual([{ invoiceNumber: 'FE-1' }]))
  })

  it('ofrece devolución solo cuando hay material entregado', async () => {
    const { navigate, user } = await opened(order({ ...reserved, lines: [line({ dispatchedQuantity: 4 })] }))
    await user.click(button('Registrar devolución'))
    expect(navigate).toHaveBeenCalledWith({ name: 'returnNew', orderId: 'so-1' })
  })

  it('sin entregas no hay devolución', async () => {
    await opened(order(reserved))
    noButton('Registrar devolución')
  })

  it('muestra lo devuelto y el total neto', async () => {
    await opened(order({
      ...reserved, returnSummary: { returned: '30000', net: '70000' },
      returns: [{ id: 'dv-1', number: 'DV-1', status: 'RECEIVED', reasonLabel: 'Error de bodega', settlement: 'REFUND', settlementLabel: 'Reintegro', lines: 1, amount: '30000', settledAmount: '10000', createdAt: '2026-12-02T15:00:00.000Z', receivedAt: null, creditNoteNumber: null, refundPending: true }],
    }))
    const text = textOf(card('Devoluciones'))
    expect(text).toMatch(/Devuelto \$ ?30\.000/)
    expect(text).toMatch(/Total neto \$ ?70\.000/)
    expect(text).toContain('Reintegro pendiente')
  })

  it('cancelar exige motivo y explica el rechazo si el cliente tiene material', async () => {
    const { api, user } = await opened(order(reserved), { 'POST /sales-orders/so-1/cancel': new Refusal(409, 'Bodega ya entregó el renglón 1.') })
    await user.click(button('Cancelar orden…'))
    expect(textOf(document.body)).toContain('Si el cliente ya tiene material, registra primero la devolución')
    expect(button('Cancelar orden').disabled).toBe(true)
    await user.type(screen.getByLabelText(/^Motivo de la cancelación/), 'Se arrepintió')
    await user.click(button('Cancelar orden'))
    expect(await screen.findByText('Bodega ya entregó el renglón 1.')).toBeTruthy()
    expect(api.sent('POST /sales-orders/so-1/cancel')).toEqual([{ reason: 'Se arrepintió' }])
  })

  it('con accesorios entregados solo cancela el administrador, diciendo cómo volvieron', async () => {
    const detail = order({ ...reserved, lines: [line({ accessory: true, dispatchedQuantity: 10, pendingQuantity: 0 }), line({ id: 'ol-2', lineNo: 2 })] })
    const { api, user } = await opened(detail, { 'POST /sales-orders/so-1/cancel': detail }, 'ADMIN')
    await user.click(button('Cancelar orden…'))
    await user.type(screen.getByLabelText(/^Motivo de la cancelación/), 'Desiste')
    expect(button('Cancelar orden').disabled).toBe(true)
    await user.selectOptions(screen.getByLabelText(/^Accesorios ya entregados/), 'RESTOCK')
    await user.click(button('Cancelar orden'))
    await waitFor(() => expect(api.sent('POST /sales-orders/so-1/cancel')).toEqual([{ reason: 'Desiste', deliveredAccessories: 'RESTOCK' }]))
  })

  it('con accesorios entregados el vendedor sabe a quién pedirle la cancelación', async () => {
    const { user } = await opened(order({ ...reserved, lines: [line({ accessory: true, dispatchedQuantity: 10, pendingQuantity: 0 })] }))
    await user.click(button('Cancelar orden…'))
    await user.type(screen.getByLabelText(/^Motivo de la cancelación/), 'Desiste')
    expect(screen.getByText(/pide a un administrador que la cancele/)).toBeTruthy()
    expect(button('Cancelar orden').disabled).toBe(true)
  })

  it.each(['COMPLETED', 'CANCELLED'] as const)('una orden %s no se confirma, despacha ni cancela', async (status) => {
    await opened(order({ status, lines: [line({ unauthorisedQuantity: 0 })], cancelReason: 'Prueba' }))
    for (const name of ['Confirmar orden', /^Crear despacho/, /entrega parcial/i, 'Cancelar orden…']) noButton(name)
    if (status === 'CANCELLED') noButton('Agregar abono')
    expect(within(card('Despachos')).getByText('Aún no hay despachos.')).toBeTruthy()
  })
})
