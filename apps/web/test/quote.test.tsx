import { act, screen, waitFor, within } from '@testing-library/react'
import type { UserEvent } from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { Quote, QuoteLine } from '../src/lib/commerce'
import { QuoteView } from '../src/views/QuoteView'
import { chooseReference, LOST, Refusal, catalogRoutes, fakeApi, inOrder, person, show, textOf } from './support'

const seller = person('SALES')
const line: QuoteLine = {
  id: 'line-1', lineNo: 1, referenceId: 'ref-1', finishId: 'fin-1', origin: null, supplierId: null, supplierName: null,
  quantity: 2, lengthMeters: null, manualPrice: false, priceReason: null, estimatedUnitCost: null, manualApprovedAt: null,
  manualApprovedBy: null, unitPrice: '10000.00', discountPercent: '0', discountApprovedAt: null, discountApprovedBy: null,
  taxRatePercent: '19', lineSubtotal: '20000.00', discountAmount: '0.00', globalDiscountAmount: '0.00', taxAmount: '3800.00',
  lineTotal: '23800.00', referenceCode: 'S100', referenceDescription: 'Jamba', finishCode: 'BL', finishDescription: 'Blanco',
}
const quote = (extra: Partial<Quote> = {}): Quote => ({
  id: 'q-1', number: 'COT-1', customerId: 'cus-1', customerName: 'Cliente de prueba', customer: { taxId: null, email: null },
  status: 'DRAFT', validUntil: null, notes: null, subtotal: '20000.00', discountTotal: '0.00', globalDiscountPercent: '0',
  globalDiscountAmount: '0.00', saleType: 'RETAIL', assemblyAmount: '0', installationAmount: '0', globalDiscountLimit: '3',
  globalDiscountApprovedPercent: null, globalDiscountApprovedBase: null, globalDiscountApprovedAt: null, globalDiscountApprovedBy: null,
  discountRequests: [], taxTotal: '3800.00', total: '23800.00', createdAt: '2026-12-22T15:00:00.000Z', updatedAt: '2026-12-22T15:00:00.000Z', lines: [line], order: null,
  paymentMethod: null, paymentTerms: null, ...extra,
})
const routes = {
  ...catalogRoutes,
  'GET /suppliers': [],
  'GET /customers': [{ id: 'cus-1', name: 'Cliente de prueba', taxId: null, phone: null, email: null }],
  'GET /sales/price': { available: true, stockTracked: true, soldByLength: true, unitPrice: '10000.00' },
  'GET /sales/availability': [
    {
      origin: 'CHINA', supplier: null, bundles: 1, physical: 50, reserved: 0, available: 50,
      locations: [{ id: 'loc-1', name: 'Bodega', type: 'WAREHOUSE', branch: { id: 'b-1', name: 'Principal' }, bundles: 1, physical: 50, reserved: 0, available: 50 }],
    },
  ],
  'GET /sales/discount-approvers': [{ id: 'adm-1', name: 'Admin Uno' }],
  'GET /sales/price-approvers': [{ id: 'adm-1', name: 'Admin Uno' }],
  'POST /quotes': quote(),
}

const saveButton = () => screen.getByRole('button', { name: /^Guardar (cotización|cambios|y solicitar)/ })
const blocker = () => textOf(document.querySelector('.save-blocker'))
const line1 = () => within(screen.getByRole('group', { name: 'Renglón 1' }))
const totals = () => textOf(document.querySelector('.quote-totals'))
const retype = async (user: UserEvent, field: HTMLElement, value: string) => {
  await user.clear(field)
  await user.type(field, value)
}

// New quote with customer, reference, colour and 2 profiles.
async function filled(extra: Record<string, unknown> = {}, who = seller) {
  const api = fakeApi({ ...routes, ...extra })
  const navigate = vi.fn()
  const user = show(<QuoteView navigate={navigate} />, who)
  await user.click(await screen.findByRole('option', { name: 'Cliente de prueba' }))
  await chooseReference(user, 'S100', line1())
  await user.selectOptions(line1().getByLabelText(/^Acabado/), 'fin-1')
  await user.type(line1().getByLabelText(/^Perfiles/), '2')
  return { api, navigate, user }
}

describe('Cotización nueva', () => {
  it('muestra el precio con IVA y guarda exactamente lo escogido, una sola vez', async () => {
    const { api, navigate } = await filled({
      // Slow enough for the second click to arrive while it is saving.
      'POST /quotes': () => new Promise((resolve) => setTimeout(() => resolve(quote()), 100)),
    })
    await waitFor(() => expect(totals()).toContain('Total $ 23.800'))
    expect(textOf(document.querySelector('.quote-line-info'))).toContain('Disponible: 50 perfiles')

    // Both clicks before the screen can disable the button.
    const button = saveButton()
    act(() => [1, 2].forEach(() => button.click()))
    await waitFor(() => expect(navigate).toHaveBeenCalledWith({ name: 'quote', id: 'q-1' }))
    expect(api.sent('POST /quotes')).toEqual([
      {
        customerId: 'cus-1',
        saleType: 'RETAIL',
        globalDiscountPercent: '0',
        lines: [{ referenceId: 'ref-1', finishId: 'fin-1', quantity: 2, discountPercent: '0', taxRatePercent: '19' }],
      },
    ])
  })

  it('al llenar un renglón aparece otro libre, que no estorba para guardar y no se envía', async () => {
    const { api, navigate, user } = await filled()
    expect(screen.getByRole('group', { name: 'Renglón 2' })).toBeTruthy()
    expect(screen.queryByRole('group', { name: 'Renglón 3' })).toBeNull()
    await waitFor(() => expect(blocker()).toBe(''))
    // Filling the free one brings the next; the one removed is not sent.
    const line2 = within(screen.getByRole('group', { name: 'Renglón 2' }))
    await user.type(line2.getByLabelText(/^Perfiles/), '7')
    expect(screen.getByRole('group', { name: 'Renglón 3' })).toBeTruthy()
    expect(within(screen.getByRole('group', { name: 'Renglón 3' })).queryByRole('button', { name: 'Quitar renglón' })).toBeNull()
    expect(saveButton()).toHaveProperty('disabled', true)
    await user.click(line2.getByRole('button', { name: 'Quitar renglón' }))
    expect(screen.queryByRole('group', { name: 'Renglón 3' })).toBeNull()
    await user.click(saveButton())
    await waitFor(() => expect(navigate).toHaveBeenCalled())
    expect(api.sent('POST /quotes')[0].lines).toHaveLength(1)
  })

  it('con medida la casilla se llama Cantidad', async () => {
    const { user } = await filled()
    await user.type(line1().getByLabelText(/^Medida por pieza/), '3,5')
    expect(line1().getByLabelText<HTMLInputElement>(/^Cantidad/).value).toBe('2')
  })

  it('por renglón solo muestra valor unitario y total, con IVA; el desglose queda al final', async () => {
    const { user } = await filled()
    const value = (label: RegExp) => line1().getByLabelText<HTMLInputElement>(label).value.replace(/\s/g, ' ')
    await waitFor(() => expect(value(/^Valor unitario/)).toBe('$ 11.900'))
    expect(value(/^Valor total/)).toBe('$ 23.800')
    expect(textOf(document.querySelector('.quote-line'))).not.toMatch(/sin IVA|Subtotal|IVA de venta/)
    expect(totals()).toMatch(/Subtotal.*IVA.*Total \$ 23\.800/)
    await user.type(line1().getByLabelText(/^Medida por pieza/), '3')
    expect(value(/^Valor unitario/)).toBe('$ 5.950')
    expect(value(/^Valor total/)).toBe('$ 11.900')
    await retype(user, line1().getByLabelText(/^Descuento \(%\)/), '2')
    expect(value(/^Valor total/)).toBe('$ 11.662')
  })

  it('descuento por renglón y global no se combinan, tampoco el administrador', async () => {
    const { user } = await filled({}, person('ADMIN'))
    const global = screen.getByLabelText<HTMLInputElement>(/^Descuento global/)
    await retype(user, global, '2')
    await waitFor(() => expect(blocker()).toBe(''))
    await retype(user, line1().getByLabelText(/^Descuento \(%\)/), '1')
    expect(blocker()).toContain('El renglón 1 ya tiene descuento: no se combina con el global')
    expect(saveButton()).toHaveProperty('disabled', true)
    await retype(user, global, '0')
    expect(blocker()).toBe('')
    expect(global.disabled).toBe(true)
  })

  it('avisa en rojo si no hay material o no alcanza', async () => {
    const { user } = await filled()
    const warning = () => textOf(document.querySelector('.stock-warning'))
    await waitFor(() => expect(textOf(document.querySelector('.quote-line-info'))).toContain('Disponible: 50'))
    expect(document.querySelector('.stock-warning')).toBeNull()
    await retype(user, line1().getByLabelText(/^Perfiles/), '51')
    expect(warning()).toContain('No alcanza: hay 50 y pides 51.')
  })
  it('sin existencias lo dice de una vez', async () => {
    await filled({ 'GET /sales/availability': [] })
    await waitFor(() => expect(textOf(document.querySelector('.stock-warning'))).toContain('No hay material disponible.'))
  })

  it('Mostrador no tiene botón propio; un NIT sin registrar abre el cliente nuevo con ese NIT', async () => {
    const api = fakeApi({ ...routes, 'GET /customers': ({ query }: { query: URLSearchParams }) => (query.get('search') ? [] : routes['GET /customers']), 'POST /customers': { id: 'cus-9', name: 'Vidrios Uno', taxId: '900123456-7' } })
    const user = show(<QuoteView navigate={vi.fn()} />, person('ADMIN'))
    await screen.findByRole('option', { name: 'Cliente de prueba' })
    expect(screen.queryByText(/mostrador/i)).toBeNull()
    await user.type(screen.getByLabelText('Buscar cliente por nombre o NIT'), '900123456-7')
    await user.click(await screen.findByRole('button', { name: 'Crear cliente con «900123456-7»' }))
    await user.type(screen.getByLabelText(/^Nombre del cliente nuevo/), 'Vidrios Uno')
    await user.click(screen.getByRole('button', { name: 'Crear cliente' }))
    await waitFor(() => expect(api.sent('POST /customers')).toEqual([{ name: 'Vidrios Uno', taxId: '900123456-7' }]))
  })

  it('dice qué falta: el cliente', async () => {
    fakeApi(routes)
    show(<QuoteView navigate={vi.fn()} />, seller)
    expect(blocker()).toBe('Para guardar: Elige el cliente.')
    expect(saveButton()).toHaveProperty('disabled', true)
    await screen.findByRole('option', { name: 'Cliente de prueba' })
  })

  it('no deja guardar un material sin precio', async () => {
    await filled({ 'GET /sales/price': { available: false, message: 'Sin precio habilitado.' } })
    await waitFor(() => expect(blocker()).toContain('El renglón 1 no tiene precio'))
    expect(saveButton()).toHaveProperty('disabled', true)
  })

  it('el vendedor da hasta 3 % por renglón', async () => {
    const { user } = await filled()
    const discount = line1().getByLabelText(/^Descuento \(%\)/)
    await retype(user, discount, '3,1')
    expect(blocker()).toContain('Revisa el descuento')
    expect(saveButton()).toHaveProperty('disabled', true)
    await retype(user, discount, '3')
    expect(blocker()).toBe('')
    expect(totals()).toContain('Total $ 23.086')
  })

  it('el administrador puede pasar del 3 %', async () => {
    const { user } = await filled({}, person('ADMIN'))
    await retype(user, line1().getByLabelText(/^Descuento \(%\)/), '10')
    await waitFor(() => expect(blocker()).toBe(''))
    expect(totals()).toContain('Total $ 21.420')
  })

  it('más de 3 % global: guarda sin él y lo pide al administrador escogido', async () => {
    const { api, navigate, user } = await filled({ 'POST /quotes/q-1/discount-requests': {} })
    await retype(user, screen.getByLabelText(/^Descuento global/), '5')
    await waitFor(() => expect(blocker()).toContain('Elige el administrador que autoriza'))
    await screen.findByRole('option', { name: 'Admin Uno' })
    await user.selectOptions(screen.getByLabelText(/^Administrador que autoriza/), 'adm-1')
    await user.click(saveButton())
    await waitFor(() => expect(navigate).toHaveBeenCalled())
    expect(api.sent('POST /quotes')[0].globalDiscountPercent).toBe('0')
    expect(api.sent('POST /quotes/q-1/discount-requests')).toEqual([{ percent: '5', approverId: 'adm-1' }])
  })

  it('precio manual: se escribe con IVA, se guarda sin IVA y se pide autorización', async () => {
    const manual = quote({ lines: [{ ...line, manualPrice: true, unitPrice: '8000.00', priceReason: 'Cliente especial' }] })
    const { api, navigate, user } = await filled({ 'POST /quotes': manual, 'POST /quotes/q-1/price-requests': {} })
    await user.click(line1().getByRole('checkbox'))
    await retype(user, line1().getByLabelText(/^Precio manual con IVA/), '9.520')
    expect(blocker()).toContain('Completa el precio manual y su justificación')
    await user.type(line1().getByLabelText(/^¿Por qué el precio es manual/), 'Cliente especial')
    await screen.findByRole('option', { name: 'Admin Uno' })
    await user.selectOptions(screen.getByLabelText(/^Administrador que autoriza/), 'adm-1')
    await user.click(saveButton())
    await waitFor(() => expect(navigate).toHaveBeenCalled())
    expect(api.sent('POST /quotes')[0].lines[0]).toMatchObject({ manualUnitPrice: '8000.00', priceReason: 'Cliente especial' })
    expect(api.sent('POST /quotes/q-1/price-requests')).toEqual([{ approverId: 'adm-1' }])
  })
})

describe('Venta por medida', () => {
  it('Detal desde 3 m, con precio proporcional', async () => {
    const { api, navigate, user } = await filled()
    const length = line1().getByLabelText(/^Medida por pieza/)
    await user.type(length, '2,99')
    expect(line1().getByText('En Detal la medida mínima es 3 m.')).toBeTruthy()
    expect(saveButton()).toHaveProperty('disabled', true)
    await retype(user, length, '3')
    await waitFor(() => expect(totals()).toContain('Total $ 11.900'))
    await user.click(saveButton())
    await waitFor(() => expect(navigate).toHaveBeenCalled())
    expect(api.sent('POST /quotes')[0].lines[0]).toMatchObject({ quantity: 2, lengthMeters: '3' })
  })

  it('Ventanería desde 1 m', async () => {
    const { user } = await filled()
    await user.click(screen.getByRole('radio', { name: /^Ventanería/ }))
    const length = line1().getByLabelText(/^Medida por pieza/)
    await user.type(length, '0,99')
    expect(line1().getByText('En Ventanería la medida mínima es 1 m.')).toBeTruthy()
    await retype(user, length, '1')
    expect(blocker()).toBe('')
  })

  it('no ofrece medida en una referencia que solo se vende entera', async () => {
    await filled({ 'GET /sales/price': { available: true, stockTracked: true, soldByLength: false, unitPrice: '10000.00' } })
    await waitFor(() => expect(line1().queryByLabelText(/^Medida por pieza/)).toBeNull())
  })

  it('Retal exige la medida y avisa que no descuenta inventario', async () => {
    const { user } = await filled()
    await user.click(screen.getByRole('radio', { name: /^Retal/ }))
    expect(blocker()).toContain('Revisa la medida')
    expect(textOf(document.querySelector('.quote-line-info'))).toContain('No se reserva ni descuenta inventario')
    expect(textOf(document.querySelector('.quote-line-info'))).not.toContain('Disponible')
    await user.type(line1().getByLabelText(/^Medida por pieza/), '1,5')
    expect(blocker()).toBe('')
  })
})

describe('Mano de obra', () => {
  it('confirma una vez un valor alto y la quita, avisando, al pasar a Detal', async () => {
    const { api, navigate, user } = await filled()
    await user.click(screen.getByRole('radio', { name: /^Ventanería/ }))
    await user.type(screen.getByLabelText(/^Ensamble/), '1.500.000')
    await user.click(saveButton())
    expect(await screen.findByText(/es un valor alto/)).toBeTruthy()
    expect(api.sent('POST /quotes')).toEqual([])

    await user.click(screen.getByRole('radio', { name: /^Detal/ }))
    expect(screen.getByText(/Se quitó ensamble/)).toBeTruthy()
    await user.click(saveButton())
    await waitFor(() => expect(navigate).toHaveBeenCalled())
    expect(api.sent('POST /quotes')[0]).not.toHaveProperty('assemblyAmount')
  })
})

describe('Convertir en orden de venta', () => {
  const convertRoutes = { ...routes, 'GET /transfer-entities': [], 'GET /quotes/q-1': quote(), 'GET /customers/cus-1/credit': { available: '0' } }
  const openDialog = async (extra: Record<string, unknown> = {}) => {
    const api = fakeApi({ ...convertRoutes, ...extra })
    const navigate = vi.fn()
    const user = show(<QuoteView id="q-1" navigate={navigate} />, seller)
    await user.click(await screen.findByRole('button', { name: 'Convertir en orden de venta' }))
    const dialog = within(screen.getByRole('dialog'))
    return { api, navigate, user, dialog, convert: () => dialog.getByRole('button', { name: 'Convertir en orden de venta' }) }
  }

  it('exige la forma de pago; si se pierde la respuesta reintenta con la misma clave', async () => {
    const { api, navigate, user, dialog, convert } = await openDialog({ 'POST /quotes/q-1/convert': inOrder(LOST, { id: 'ov-1' }) })
    expect(convert()).toHaveProperty('disabled', true)
    await user.selectOptions(dialog.getByLabelText(/^Forma de pago/), 'MIXED')
    await user.click(convert())
    expect(await screen.findByText(/No se pudo conectar con el servidor/)).toBeTruthy()
    await user.click(convert())
    await waitFor(() => expect(navigate).toHaveBeenCalledWith({ name: 'order', id: 'ov-1' }))
    const [first, second] = api.sent('POST /quotes/q-1/convert')
    // One method: the whole amount goes with it, nothing to type.
    expect(first).toMatchObject({ paymentMethod: 'MIXED', paymentParts: [{ medium: 'CASH', amount: '23800.00' }] })
    expect(first.operationKey).toBeTruthy()
    expect(second.operationKey).toBe(first.operationKey)
  })

  it('un rechazo del servidor muestra su mensaje y el siguiente intento es nuevo', async () => {
    const { api, navigate, user, dialog, convert } = await openDialog({
      'POST /quotes/q-1/convert': inOrder(new Refusal(409, 'El precio cambió.'), { id: 'ov-1' }),
    })
    await user.selectOptions(dialog.getByLabelText(/^Forma de pago/), 'MIXED')
    await user.click(convert())
    expect(await screen.findByText('El precio cambió.')).toBeTruthy()
    await user.click(convert())
    await waitFor(() => expect(navigate).toHaveBeenCalled())
    const [first, second] = api.sent('POST /quotes/q-1/convert')
    expect(second.operationKey).not.toBe(first.operationKey)
  })

  it('una forma de pago puede llevar varios métodos, que deben sumar el total', async () => {
    const { api, navigate, user, dialog, convert } = await openDialog({
      'GET /transfer-entities': [{ id: 'ent-1', name: 'Banco de prueba' }],
      'POST /quotes/q-1/convert': { id: 'ov-1' },
    })
    // Only the three ways; the accounts are methods, by their name.
    const form = dialog.getByLabelText<HTMLSelectElement>(/^Forma de pago/)
    expect([...form.options].map((o) => o.text)).toEqual(['Elige…', 'Pago total', 'Abono', 'Cartera (crédito)'])
    await user.selectOptions(form, 'MIXED')
    await dialog.findByRole('option', { name: 'Banco de prueba' })
    await user.selectOptions(dialog.getByLabelText(/^Método de pago/), 'Banco de prueba')
    expect(convert()).toHaveProperty('disabled', false)
    await user.click(dialog.getByRole('button', { name: '+ Agregar otro método de pago' }))
    expect(convert()).toHaveProperty('disabled', true)
    const [first, second] = dialog.getAllByLabelText(/^Valor recibido/)
    await user.type(first, '20.000')
    await user.type(second, '1.000')
    expect(dialog.getByText(/completa el pago total/)).toBeTruthy()
    await user.clear(second)
    await user.type(second, '3.800')
    await user.click(convert())
    await waitFor(() => expect(navigate).toHaveBeenCalled())
    expect(api.sent('POST /quotes/q-1/convert')[0]).toMatchObject({
      paymentMethod: 'MIXED',
      paymentParts: [{ medium: 'TRANSFER', transferEntityId: 'ent-1', amount: '20000' }, { medium: 'CASH', amount: '3800' }],
    })
  })

  it('el abono de hoy es opcional; cartera no pide método ni usa saldo a favor', async () => {
    const { api, navigate, user, dialog, convert } = await openDialog({ 'GET /customers/cus-1/credit': { available: '5000' }, 'POST /quotes/q-1/convert': { id: 'ov-1' } })
    const form = dialog.getByLabelText(/^Forma de pago/)
    await user.selectOptions(form, 'PARTIAL')
    expect(convert()).toHaveProperty('disabled', false)
    await user.click(dialog.getByRole('button', { name: '+ Registrar abono de hoy' }))
    expect(convert()).toHaveProperty('disabled', true)
    expect(await dialog.findByLabelText(/^Usar saldo a favor/)).toBeTruthy()
    await user.selectOptions(form, 'CREDIT')
    expect(dialog.queryByLabelText(/^Método de pago/)).toBeNull()
    expect(dialog.queryByLabelText(/^Usar saldo a favor/)).toBeNull()
    expect(dialog.getByText(/Queda debiendo el total/)).toBeTruthy()
    await user.click(convert())
    await waitFor(() => expect(navigate).toHaveBeenCalled())
    const [sent] = api.sent('POST /quotes/q-1/convert')
    expect(sent).toMatchObject({ paymentMethod: 'CREDIT' })
    expect(sent).not.toHaveProperty('paymentParts')
  })

  it('envía la versión que se ve; si otra persona la cambió, avisa y muestra cómo quedó', async () => {
    const edited = quote({ updatedAt: '2026-12-22T16:00:00.000Z', total: '11900.00', lines: [{ ...line, quantity: 1, lineTotal: '11900.00' }] })
    const { api, user, dialog, convert } = await openDialog({
      'GET /quotes/q-1': inOrder(quote(), edited),
      'POST /quotes/q-1/convert': new Refusal(409, 'La cotización cambió después de que la abriste.'),
    })
    await user.selectOptions(dialog.getByLabelText(/^Forma de pago/), 'CREDIT')
    await user.click(convert())
    await waitFor(() => expect(textOf(document.body)).toContain('Total $ 11.900'))
    expect(screen.getByText('La cotización cambió después de que la abriste.')).toBeTruthy()
    expect(screen.queryByRole('dialog')).toBeNull() // It is reviewed again.
    expect(line1().getByLabelText(/^Perfiles/)).toHaveProperty('value', '1')
    expect(api.sent('POST /quotes/q-1/convert')[0]).toMatchObject({ quoteUpdatedAt: '2026-12-22T15:00:00.000Z' })
  })

  it('si cambia algo con el panel abierto, tampoco se convierte', async () => {
    const { user, dialog, convert } = await openDialog()
    await user.selectOptions(dialog.getByLabelText(/^Forma de pago/), 'CREDIT')
    expect(convert()).toHaveProperty('disabled', false)
    await retype(user, line1().getByLabelText(/^Perfiles/), '9')
    expect(convert()).toHaveProperty('disabled', true)
    expect(dialog.getByText(/guarda primero los cambios/)).toBeTruthy()
  })

  it('el administrador aprueba el descuento de la cotización que ve', async () => {
    const request = {
      id: 'req-1', kind: 'GLOBAL_DISCOUNT' as const, requestedPercent: '10', details: null, replacedById: null, reason: null, status: 'PENDING' as const, resolution: null,
      createdAt: '2026-12-22T15:00:00.000Z', resolvedAt: null, requestedBy: { id: 'user-SALES', name: 'Vendedora' }, approver: { id: 'user-ADMIN', name: 'Admin' }, projected: null,
    }
    const api = fakeApi({
      ...convertRoutes,
      'GET /quotes/q-1': inOrder(quote({ discountRequests: [request] }), quote({ discountRequests: [request], updatedAt: '2026-12-22T16:00:00.000Z' })),
      'POST /quotes/q-1/discount-requests/req-1/approve': new Refusal(409, 'La cotización cambió después de que la abriste.'),
    })
    const user = show(<QuoteView id="q-1" navigate={vi.fn()} />, person('ADMIN'))
    await user.click(await screen.findByRole('button', { name: /^Aprobar 10/ }))
    expect(await screen.findByText('La cotización cambió después de que la abriste.')).toBeTruthy()
    await waitFor(() => expect(api.sent('GET /quotes/q-1')).toHaveLength(2))
    // Reviewed as it is now, the next answer is for that version.
    await waitFor(async () => {
      await user.click(screen.getByRole('button', { name: /^Aprobar 10/ }))
      expect(api.sent('POST /quotes/q-1/discount-requests/req-1/approve').at(-1)).toEqual({ quoteUpdatedAt: '2026-12-22T16:00:00.000Z' })
    })
    expect(api.sent('POST /quotes/q-1/discount-requests/req-1/approve')[0]).toEqual({ quoteUpdatedAt: '2026-12-22T15:00:00.000Z' })
    expect(screen.getByText('La cotización cambió después de que la abriste.')).toBeTruthy()
  })

  it('con cambios sin guardar no se convierte', async () => {
    fakeApi(convertRoutes)
    const user = show(<QuoteView id="q-1" navigate={vi.fn()} />, seller)
    const button = await screen.findByRole('button', { name: 'Convertir en orden de venta' })
    expect(button).toHaveProperty('disabled', false)
    await retype(user, line1().getByLabelText(/^Perfiles/), '3')
    expect(button).toHaveProperty('disabled', true)
  })

  it('con un precio manual sin autorizar no hay PDF ni orden', async () => {
    fakeApi({ ...convertRoutes, 'GET /quotes/q-1': quote({ lines: [{ ...line, manualPrice: true, priceReason: 'Cliente especial' }] }) })
    show(<QuoteView id="q-1" navigate={vi.fn()} />, seller)
    expect(await screen.findByText(/tiene precios manuales sin autorizar/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Convertir en orden de venta' })).toHaveProperty('disabled', true)
    expect(screen.queryByRole('button', { name: /PDF/ })).toBeNull()
  })
})
