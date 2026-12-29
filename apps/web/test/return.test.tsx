import { screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { UserRole } from '../src/api/types'
import type { Returnable, ReturnableLine, SalesReturn, SalesReturnLine } from '../src/lib/returns'
import { ReturnFormView } from '../src/views/ReturnFormView'
import { ReturnView } from '../src/views/ReturnView'
import { LOST, Refusal, fakeApi, inOrder, person, show, textOf } from './support'

const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>('button', { name })
const noButton = (name: string | RegExp) => expect(screen.queryByRole('button', { name })).toBeNull()
const blocker = () => textOf(document.querySelector('.save-blocker'))
const material = { lengthMeters: null, lineNo: 1, referenceCode: 'S100', referenceDescription: null, finishCode: 'BL', finishDescription: 'Blanco', origin: 'CHINA' as const }

describe('Registrar una devolución', () => {
  const line = (extra: Partial<ReturnableLine> = {}): ReturnableLine => ({
    ...material, accessory: false, locations: ['Bodega'], id: 'ol-1', quantity: 3, delivered: 3, returned: 0, inProcess: 0, returnable: 3, unitValue: '33333.33', lineTotal: '100000', returnedAmount: '0', ...extra,
  })
  const returnable = (extra: Partial<Returnable> = {}): Returnable => ({
    order: { id: 'so-1', number: 'OV-1', status: 'CONFIRMED', customer: { id: 'cus-1', name: 'Vidrios Prueba', counter: false }, billed: false, invoiceNumber: null },
    location: { id: 'bod-1', code: 'BOD', name: 'Bodega' }, problem: null, lines: [line()], customerCredit: '0', ...extra,
  })
  async function opened(detail: Returnable, extra: Record<string, unknown> = {}, role: UserRole = 'SALES') {
    const api = fakeApi({ 'GET /sales-orders/so-1/returnable': detail, 'GET /sales/discount-approvers': [{ id: 'adm-1', name: 'Gabi' }], ...extra })
    const navigate = vi.fn()
    const user = show(<ReturnFormView orderId="so-1" navigate={navigate} />, person(role))
    await screen.findByRole('heading', { name: 'Registrar devolución' })
    return { api, navigate, user }
  }
  const quantity = () => screen.getByLabelText(/^Perfiles que devuelve/)

  it('el vendedor escoge cantidad, motivo y quién autoriza; reintenta con la misma clave', async () => {
    const { api, navigate, user } = await opened(returnable(), { 'POST /sales-orders/so-1/returns': inOrder(LOST, { id: 'dv-1' }) })
    expect(blocker()).toContain('escribe cuántos perfiles')
    await user.type(quantity(), '1')
    expect(textOf(document.body)).toMatch(/1 perfil · valor aproximado \$ ?33\.333,33/)
    expect(blocker()).toContain('elige el motivo')
    await user.selectOptions(screen.getByLabelText(/^Motivo/), 'WAREHOUSE_ERROR')
    expect(blocker()).toContain('elige el administrador')
    await screen.findByRole('option', { name: 'Gabi' })
    await user.selectOptions(screen.getByLabelText(/^Administrador que autoriza/), 'adm-1')
    await user.selectOptions(screen.getByLabelText(/^Dinero ya pagado/), 'REFUND')
    await user.click(button('Enviar para autorizar'))
    await screen.findByRole('alert')
    await user.click(button('Enviar para autorizar'))
    await waitFor(() => expect(navigate).toHaveBeenCalledWith({ name: 'return', id: 'dv-1' }))
    const [first, second] = api.sent('POST /sales-orders/so-1/returns')
    expect(first).toMatchObject({ reason: 'WAREHOUSE_ERROR', settlement: 'REFUND', approverId: 'adm-1', lines: [{ salesOrderLineId: 'ol-1', quantity: 1 }] })
    expect(second.operationKey).toBe(first.operationKey)
  })

  it('sin respuesta, cambiar los datos conserva la clave: la primera pudo guardarse y no se duplica', async () => {
    const { api, user } = await opened(returnable(), { 'POST /sales-orders/so-1/returns': inOrder(LOST, new Refusal(409, 'El primer envío sí se guardó.')) }, 'ADMIN')
    await user.type(quantity(), '1')
    await user.selectOptions(screen.getByLabelText(/^Motivo/), 'DEFECTIVE')
    await user.click(button('Registrar y autorizar'))
    await screen.findByRole('alert')
    await user.clear(quantity())
    await user.type(quantity(), '2')
    await user.click(button('Registrar y autorizar'))
    await waitFor(() => expect(api.sent('POST /sales-orders/so-1/returns')).toHaveLength(2))
    const [first, second] = api.sent('POST /sales-orders/so-1/returns')
    expect(second.operationKey).toBe(first.operationKey)
    expect(await screen.findByText('El primer envío sí se guardó.')).toBeTruthy()
    // It shows again what is still returnable.
    await waitFor(() => expect(api.sent('GET /sales-orders/so-1/returnable').length).toBeGreaterThan(1))
    expect(first).not.toHaveProperty('approverId') // The administrator authorises it.
  })

  it('a «Mostrador» solo se le reintegra', async () => {
    const order = { id: 'so-1', number: 'OV-1', status: 'CONFIRMED', customer: { id: 'cus-0', name: 'Mostrador', counter: true }, billed: false, invoiceNumber: null }
    const { api, navigate, user } = await opened(returnable({ order }), { 'POST /sales-orders/so-1/returns': { id: 'dv-1' } }, 'ADMIN')
    const money = screen.getByLabelText<HTMLSelectElement>(/^Dinero ya pagado/)
    expect([money.value, money.disabled]).toEqual(['REFUND', true])
    await user.type(quantity(), '1')
    await user.selectOptions(screen.getByLabelText(/^Motivo/), 'DEFECTIVE')
    await user.click(button('Registrar y autorizar'))
    await waitFor(() => expect(navigate).toHaveBeenCalled())
    expect(api.sent('POST /sales-orders/so-1/returns')[0]).toMatchObject({ settlement: 'REFUND' })
  })

  it('en una orden mixta devuelve los perfiles; los accesorios dicen quién los devuelve', async () => {
    await opened(returnable({ lines: [line(), line({ id: 'ol-2', lineNo: 2, accessory: true, returnable: 0, locations: [] })] }), {}, 'ADMIN')
    expect(screen.getAllByLabelText(/^Perfiles que devuelve/)).toHaveLength(1)
    expect(screen.getByText('Accesorio: lo devuelve administración con un ajuste')).toBeTruthy()
  })

  it('no mezcla en una devolución renglones de lugares distintos', async () => {
    const { user } = await opened(returnable({ location: null, lines: [line(), line({ id: 'ol-2', lineNo: 2, locations: ['Otra bodega'] })] }), {}, 'ADMIN')
    const [first, second] = screen.getAllByLabelText(/^Perfiles que devuelve/)
    await user.type(first, '1')
    expect(blocker()).toContain('elige el motivo')
    await user.type(second, '1')
    expect(blocker()).toContain('Bodega y Otra bodega')
  })

  it('no deja devolver más de lo que queda ni medio perfil', async () => {
    const { user } = await opened(returnable({ lines: [line({ returned: 1, returnable: 2 })] }), {}, 'ADMIN')
    await user.type(quantity(), '3')
    expect(blocker()).toContain('renglón 1: escribe un número entero entre 0 y 2')
    await user.clear(quantity())
    await user.type(quantity(), '1.5')
    expect(blocker()).toContain('número entero')
    expect(button('Registrar y autorizar').disabled).toBe(true)
  })

  it('al devolver lo último, el valor completa el renglón sin perder centavos', async () => {
    const { user } = await opened(returnable({ lines: [line({ returned: 2, returnable: 1, returnedAmount: '66666.66' })] }), {}, 'ADMIN')
    await user.type(quantity(), '1')
    expect(textOf(document.body)).toMatch(/valor aproximado \$ ?33\.333,34/)
  })

  it('si no queda nada o la orden no admite devolución, lo dice y no guarda', async () => {
    await opened(returnable({ problem: 'La orden está cancelada.', lines: [line({ returnable: 0 })] }), {}, 'ADMIN')
    expect(screen.getByText('La orden está cancelada.')).toBeTruthy()
    expect(screen.queryByLabelText(/^Perfiles que devuelve/)).toBeNull()
    expect(button('Registrar y autorizar').disabled).toBe(true)
  })
})

const line = (extra: Partial<SalesReturnLine> = {}): SalesReturnLine => ({
  ...material, id: 'dl-1', salesOrderLineId: 'ol-1', orderedQuantity: 10, quantity: 6, goodQuantity: null, damagedQuantity: null, movements: [], ...extra,
})
const salesReturn = (extra: Partial<SalesReturn> = {}): SalesReturn => ({
  id: 'dv-1', number: 'DV-1', status: 'APPROVED', reason: 'WAREHOUSE_ERROR', reasonLabel: 'Error de bodega', settlement: 'REFUND', settlementLabel: 'Reintegro', notes: null,
  createdAt: '2026-12-02T15:00:00.000Z', order: { id: 'so-1', number: 'OV-1', status: 'CONFIRMED', customerName: 'Vidrios Prueba', customerId: 'cus-1', billed: false, invoiceNumber: null },
  location: { id: 'bod-1', code: 'BOD', name: 'Bodega' }, requestedBy: { id: 'user-SALES', name: 'Vendedor' }, approver: null, decidedBy: null, decidedAt: null, decisionNote: null,
  receiver: null, receivedBy: null, receivedAt: null, receptionNote: null, cancelledBy: null, cancelledAt: null, cancelReason: null, creditNote: null, creditNotePending: false,
  lines: [line()], ...extra,
})
async function opened(detail: unknown, role: UserRole, extra: Record<string, unknown> = {}) {
  const api = fakeApi({ 'GET /sales-returns/dv-1': detail, 'GET /transfer-entities': [{ id: 'NEQUI', name: 'Nequi' }], ...extra })
  const onChanged = vi.fn()
  const user = show(<ReturnView id="dv-1" navigate={vi.fn()} onChanged={onChanged} />, person(role))
  await screen.findByRole('heading', { name: 'DV-1' })
  return { api, onChanged, user }
}

describe('Autorizar una devolución', () => {
  const asked = salesReturn({ status: 'REQUESTED', approver: { id: 'adm-1', name: 'Gabi' } })

  it('solo el administrador autoriza', async () => {
    await opened(asked, 'SALES')
    expect(screen.getByText(/Espera la autorización de Gabi/)).toBeTruthy()
    noButton('Autorizar…')
    expect(button('Cancelar devolución…')).toBeTruthy()
  })

  it('bodega no la recibe ni la cancela mientras no esté autorizada', async () => {
    await opened(asked, 'WAREHOUSE')
    noButton(/^Confirmar recepción/)
    noButton('Cancelar devolución…')
  })

  it('rechazar exige motivo; autorizar no', async () => {
    const { api, onChanged, user } = await opened(asked, 'ADMIN', { 'POST /sales-returns/dv-1/approve': {} })
    await user.click(button('Rechazar…'))
    expect(button('Rechazar devolución').disabled).toBe(true)
    await user.type(screen.getByLabelText('Motivo del rechazo'), 'Muy tarde')
    expect(button('Rechazar devolución').disabled).toBe(false)
    await user.click(button('Volver'))
    await user.click(button('Autorizar…'))
    await user.click(button('Autorizar devolución'))
    await waitFor(() => expect(onChanged).toHaveBeenCalled())
    expect(api.sent('POST /sales-returns/dv-1/approve')).toEqual([{}])
  })
})

describe('Recibir la devolución en bodega', () => {
  const withBundles = salesReturn({
    lines: [line({ sources: [
      { bundleId: 'b-1', epc: 'CERRADO', picked: 4, returned: 0, closed: true },
      { bundleId: 'b-2', epc: 'ABIERTO', picked: 2, returned: 0, closed: false },
    ] })],
  })
  const good = () => screen.getByLabelText(/^En buen estado/)
  const damaged = () => screen.getByLabelText(/^Dañados/)

  it('cuenta buenos y dañados sin pasar de lo pedido', async () => {
    const { api, user } = await opened(inOrder(withBundles, salesReturn({ status: 'RECEIVED', lines: [line({ goodQuantity: 4, damagedQuantity: 2 })] })), 'WAREHOUSE', {
      'POST /sales-returns/dv-1/receive': inOrder(LOST, {}),
    })
    await user.clear(damaged())
    await user.type(damaged(), '1')
    expect(blocker()).toContain('buen estado + dañados, enteros, hasta 6')
    await user.clear(good())
    await user.type(good(), '4')
    await user.clear(damaged())
    await user.type(damaged(), '2')
    await user.click(button('Confirmar recepción (6 perfiles)'))
    await screen.findByRole('alert')
    await user.click(button('Confirmar recepción (6 perfiles)'))
    await waitFor(() => noButton(/^Confirmar recepción/))
    const [first, second] = api.sent('POST /sales-returns/dv-1/receive')
    expect(first).toMatchObject({ lines: [{ lineId: 'dl-1', good: 4, damaged: 2 }] })
    expect(first).not.toHaveProperty('sealedEpcs')
    expect(second.operationKey).toBe(first.operationKey)
  })

  it('solo vuelve cerrado un paquete que salió cerrado en esta orden', async () => {
    const { api, user } = await opened(withBundles, 'WAREHOUSE', { 'POST /sales-returns/dv-1/receive': {} })
    const chip = screen.getByLabelText(/^Paquetes que vuelven cerrados/)
    await user.type(chip, 'ajeno{Enter}')
    expect(screen.getByText(/AJENO no salió en esta orden/)).toBeTruthy()
    await user.type(chip, 'abierto{Enter}')
    expect(screen.getByText(/ABIERTO salió abierto/)).toBeTruthy()
    await user.type(chip, 'cerrado{Enter}')
    expect(screen.getByText(/4 perfiles, vuelve cerrado/)).toBeTruthy()
    await user.type(chip, 'cerrado{Enter}')
    expect(screen.getByText(/CERRADO ya está en la lista/)).toBeTruthy()

    await user.clear(good())
    await user.type(good(), '3')
    expect(blocker()).toContain('suman 4, más que los 3 en buen estado')
    await user.clear(good())
    await user.type(good(), '6')
    await user.click(button(/^Confirmar recepción/))
    await waitFor(() => expect(api.sent('POST /sales-returns/dv-1/receive')[0]).toMatchObject({ sealedEpcs: ['CERRADO'], lines: [{ good: 6, damaged: 0 }] }))
  })

  it('si no llegó nada, no se recibe: se cancela', async () => {
    const { user } = await opened(withBundles, 'WAREHOUSE')
    await user.clear(good())
    await user.type(good(), '0')
    expect(blocker()).toContain('no llegó nada')
  })

  it('bodega no ve dinero', async () => {
    await opened(salesReturn({ status: 'RECEIVED', lines: [line({ goodQuantity: 6, damagedQuantity: 0 })] }), 'WAREHOUSE')
    expect(textOf(document.body)).not.toContain('$')
    expect(screen.queryByText(/Dinero pagado de más/)).toBeNull()
  })
})

describe('Dinero de la devolución', () => {
  const received = salesReturn({ status: 'RECEIVED', amount: '30000', baseAmount: '25210.08', settledAmount: '10000', refundPending: true, lines: [line({ goodQuantity: 6, damagedQuantity: 0, amount: '30000' })] })

  it('muestra cuánto bajó la deuda y cuánto se reintegra; la transferencia pide cuenta', async () => {
    const { api, user } = await opened(received, 'SALES', { 'POST /sales-returns/dv-1/refund': {} })
    const text = textOf(document.body)
    expect(text).toMatch(/Reintegro al cliente ?\$ ?10\.000/)
    expect(text).toMatch(/Descontado del saldo de la orden ?\$ ?20\.000/)
    await user.selectOptions(screen.getByLabelText(/^Medio/), 'TRANSFER')
    expect(blocker()).toContain('elige desde qué entidad')
    await screen.findByRole('option', { name: 'Nequi' })
    await user.selectOptions(screen.getByLabelText(/^¿Desde dónde salió/), 'NEQUI')
    await user.click(button('Registrar reintegro'))
    await waitFor(() => expect(api.sent('POST /sales-returns/dv-1/refund')[0]).toMatchObject({ medium: 'TRANSFER', transferEntityId: 'NEQUI' }))
  })

  it('de una orden facturada, Facturación registra la nota crédito y no el reintegro', async () => {
    const billed = { ...received, order: { ...received.order, billed: true, invoiceNumber: 'FE-1' }, creditNotePending: true }
    const { api, user } = await opened(billed, 'BILLING', { 'POST /sales-returns/dv-1/credit-note': new Refusal(409, 'Ese número ya existe.') })
    noButton('Registrar reintegro')
    expect(button('Registrar nota crédito').disabled).toBe(true)
    await user.type(screen.getByLabelText(/^Número de la nota crédito/), 'NC-1')
    await user.click(button('Registrar nota crédito'))
    expect(await screen.findByText('Ese número ya existe.')).toBeTruthy()
    expect(api.sent('POST /sales-returns/dv-1/credit-note')).toEqual([{ number: 'NC-1' }])
  })
})
