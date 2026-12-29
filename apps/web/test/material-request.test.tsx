import { act, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { MaterialRequest, MaterialRequestBundle, MaterialRequestLine } from '../src/lib/materialRequests'
import { MaterialRequestView } from '../src/views/MaterialRequestView'
import { chooseReference, LOST, Refusal, catalogRoutes, fakeApi, inOrder, person, show, textOf } from './support'
import { gun } from './gun'

vi.mock('../src/lib/useChafonReader', () => import('./gun'))
beforeEach(() => gun.reset())

const bundle = (n: number, read = false): MaterialRequestBundle => ({ bundleId: `bun-${n}`, epc: `CHIP${n}`, quantity: 50, aisle: n === 1 ? 3 : 0, rack: n === 1 ? 7 : 0, read })
const line = (bundles: MaterialRequestBundle[], extra: Partial<MaterialRequestLine> = {}): MaterialRequestLine => ({
  id: 'ml-1', lineNo: 1, referenceCode: 'S100', referenceDescription: null, finishCode: 'BL', finishDescription: 'Blanco', origin: 'CHINA', supplierName: null,
  requested: 100, prepared: 0, shipped: 0, pending: 100, bundles, assigned: bundles.length * 50, unassigned: 0, removedLine: null, removed: [], ...extra,
})
const materialRequest = (lines: MaterialRequestLine[], extra: Partial<MaterialRequest> = {}): MaterialRequest => {
  const read = lines.flatMap((l) => l.bundles.filter((b) => b.read).map((b) => ({ l, b })))
  return {
    id: 'mr-1', number: 'SM-1', status: 'PREPARING', dueAt: '2026-12-22T22:00:00.000Z', notes: null, createdAt: '2026-12-22T15:00:00.000Z',
    source: { id: 'bod-1', code: 'BOD', name: 'Bodega', branch: { name: 'Principal' } },
    destination: { id: 'alm-1', code: 'ALM', name: 'Almacén 7', branch: { name: '7 de agosto' } },
    assignee: { id: 'user-WAREHOUSE', name: 'Bodeguero' }, createdBy: { id: 'user-SALES', name: 'Vendedor' }, shippedAt: null, shippedBy: null,
    receivedAt: null, receivedBy: null, receptionNote: null, cancelledAt: null, cancelledBy: null, cancelReason: null, lines,
    picks: read.map(({ l, b }) => ({ id: `pick-${b.bundleId}`, lineId: l.id, quantity: b.quantity, bundle: { id: b.bundleId, epc: b.epc, loose: false, aisle: b.aisle, rack: b.rack, lot: null, origin: 'CHINA', supplier: null } })),
    totals: { requested: 100, prepared: read.length * 50, shipped: 0, bundles: read.length }, reception: null,
    can: { prepare: true, ship: false, receive: false, addNote: false, reassign: false, cancel: false }, ...extra,
  }
}
const canShip = { prepare: true, ship: true, receive: false, addNote: false, reassign: false, cancel: false }

async function opened(detail: unknown, extra: Record<string, unknown> = {}) {
  const api = fakeApi({ 'GET /material-requests/mr-1': detail, ...extra })
  const user = show(<MaterialRequestView id="mr-1" navigate={vi.fn()} />, person('WAREHOUSE'))
  await screen.findByRole('heading', { name: 'SM-1' })
  return { api, user }
}
const card = () => within(screen.getByRole('region', { name: 'Renglón 1' }))
const status = () => textOf(document.querySelector('.guide-status'))

describe('Nueva solicitud a bodega', () => {
  const branch = { id: 'b-1', name: 'Principal' }
  const routes = {
    ...catalogRoutes,
    'GET /locations/inventory-locations': [
      { id: 'bod-1', code: 'BOD', name: 'Bodega', type: 'WAREHOUSE', branch },
      { id: 'alm-1', code: 'ALM', name: 'Almacén 7', type: 'RETAIL_STORE', branch },
      { id: 'acc-1', code: 'ACC', name: 'Accesorios', type: 'ACCESSORY_WAREHOUSE', branch },
    ],
    'GET /suppliers': [],
    'GET /material-requests/workers': { workers: [{ id: 'w-1', name: 'Uno' }, { id: 'w-2', name: 'Dos' }], next: { id: 'w-1', name: 'Uno' } },
    'GET /material-requests/closed-stock': { bundles: 2, profiles: 100 },
  }
  const filled = async (extra: Record<string, unknown>) => {
    const api = fakeApi({ ...routes, ...extra })
    const navigate = vi.fn()
    const user = show(<MaterialRequestView navigate={navigate} />, person('SALES'))
    await screen.findByRole('option', { name: 'Uno (turno)' })
    await chooseReference(user)
    await user.selectOptions(screen.getByLabelText(/^Acabado/), 'fin-1')
    await user.type(screen.getByLabelText(/^Perfiles/), '100')
    return { api, navigate, user, send: screen.getByRole('button', { name: 'Enviar a bodega' }) }
  }

  it('avisa que enviarla reserva los paquetes', async () => {
    fakeApi(routes)
    show(<MaterialRequestView navigate={vi.fn()} />, person('SALES'))
    const description = textOf(document.querySelector('.page-description'))
    expect(description).toContain('reserva paquetes cerrados completos')
    expect(description).not.toContain('ni reserva')
    await screen.findByRole('option', { name: 'Uno (turno)' })
  })

  it('envía lo escogido; si se pierde la respuesta reintenta con la misma clave', async () => {
    const { api, navigate, user, send } = await filled({ 'POST /material-requests': inOrder(LOST, { id: 'mr-1' }) })
    await user.click(send)
    await screen.findByRole('alert')
    await user.click(send)
    await waitFor(() => expect(navigate).toHaveBeenCalledWith({ name: 'request', id: 'mr-1' }))
    const [first, second] = api.sent('POST /material-requests')
    expect(first).toMatchObject({
      sourceLocationId: 'bod-1',
      destinationLocationId: 'alm-1',
      lines: [{ referenceId: 'ref-1', finishId: 'fin-1', quantity: 100 }],
    })
    expect(first.lines[0]).not.toHaveProperty('origin')
    expect(first.dueAt).toMatch(/^\d{4}-\d\d-\d\dT17:00:00-05:00$/)
    expect(first).not.toHaveProperty('assigneeId') // The turn decides.
    expect(second.operationKey).toBe(first.operationKey)
  })

  it('avisa cuando no alcanza y muestra el rechazo del servidor', async () => {
    const { navigate, user, send } = await filled({ 'POST /material-requests': new Refusal(409, 'No hay paquetes cerrados suficientes.') })
    await user.type(screen.getByLabelText(/^Perfiles/), '0')
    expect(await screen.findByText(/no alcanza: pide como máximo 100/)).toBeTruthy()
    await user.click(send)
    expect(await screen.findByText('No hay paquetes cerrados suficientes.')).toBeTruthy()
    expect(navigate).not.toHaveBeenCalled()
  })
})

describe('Preparar una solicitud', () => {
  it('muestra cada paquete con su lugar y no ofrece «Paquete incompleto»', async () => {
    await opened(materialRequest([line([bundle(1), bundle(2)])]))
    expect(status()).toContain('FALTAN 2 PAQUETES')
    expect(card().getByText('S100 · Blanco · Pasillo 3 · Burro 7')).toBeTruthy()
    expect(card().getByText('S100 · Blanco · Almacén')).toBeTruthy()
    expect(screen.queryByText(/paquete incompleto/i)).toBeNull()
    expect(card().queryByRole('button', { name: 'Quitar renglón' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Revisar y confirmar salida' })).toBeNull()
  })

  it('otro paquete de la misma referencia y color reemplaza al sugerido', async () => {
    const after = materialRequest([line([bundle(7, true), bundle(2)])])
    const { user } = await opened(materialRequest([line([bundle(1), bundle(2)])]), {
      'POST /material-requests/mr-1/picks': { message: 'Coincide. Reemplaza a CHIP1, que queda libre.', request: after },
    })
    expect(card().getAllByText(/Paquete sugerido: 50 perfiles/)).toHaveLength(2)
    expect(card().getByText('Puedes leer otro paquete cerrado de S100 · Blanco que esté libre.')).toBeTruthy()
    await user.type(card().getByLabelText(/^Leer chip/), 'chip7{Enter}')
    expect(await card().findByText(/Reemplaza a CHIP1/)).toBeTruthy()
    expect(status()).toContain('FALTAN 1 PAQUETE')
    expect(card().queryByText('CHIP1')).toBeNull()
  })

  it('lee un paquete asignado; otro chip solo da alerta', async () => {
    const after = materialRequest([line([bundle(1, true), bundle(2)])])
    const { api, user } = await opened(materialRequest([line([bundle(1), bundle(2)])]), {
      'POST /material-requests/mr-1/picks': inOrder(new Refusal(409, 'Ese paquete no es de esta solicitud.'), { message: 'Paquete leído.', request: after }),
    })
    const field = () => card().getByLabelText(/^Leer chip/)
    await user.type(field(), 'ajeno{Enter}')
    expect(textOf(await card().findByRole('alert'))).toBe('Ese paquete no es de esta solicitud.')
    expect(status()).toContain('FALTAN 2 PAQUETES')
    expect(field()).toHaveProperty('value', '')

    await user.type(field(), 'chip1{Enter}')
    expect(await card().findByText('Paquete leído.')).toBeTruthy()
    expect(status()).toContain('FALTAN 1 PAQUETE')
    expect(api.sent('POST /material-requests/mr-1/picks')).toEqual([
      { epc: 'AJENO', lineId: 'ml-1' },
      { epc: 'CHIP1', lineId: 'ml-1' },
    ])
  })

  it('la pistola no repite un chip ajeno ni manda uno ya leído', async () => {
    const { api } = await opened(materialRequest([line([bundle(1, true), bundle(2)])]), {
      'POST /material-requests/mr-1/picks': new Refusal(409, 'Ese paquete no es de esta solicitud.'),
    })
    await gun.ready()
    act(() => ['CHIP1', 'AJENO', 'AJENO'].forEach(gun.read))
    await screen.findByText('Ese paquete no es de esta solicitud.')
    act(() => gun.read('AJENO'))
    expect(api.sent('POST /material-requests/mr-1/picks')).toEqual([{ epc: 'AJENO' }])
  })

  it('quita una lectura', async () => {
    const { api, user } = await opened(materialRequest([line([bundle(1, true)])]), {
      'POST /material-requests/mr-1/picks/pick-bun-1/remove': materialRequest([line([bundle(1)])]),
    })
    expect(status()).toContain('LISTO')
    await user.click(card().getByRole('button', { name: 'Quitar lectura' }))
    await waitFor(() => expect(status()).toContain('FALTAN 1 PAQUETE'))
    expect(api.sent('POST /material-requests/mr-1/picks/pick-bun-1/remove')).toHaveLength(1)
  })

  it('un renglón sin paquetes cerrados se puede quitar, y sin renglones se cancela', async () => {
    const empty = line([], { unassigned: 100 })
    const cancelled = materialRequest([line([], { removedLine: { at: '2026-12-22T15:00:00.000Z', by: 'Bodeguero', note: null } })], {
      status: 'CANCELLED', can: { prepare: false, ship: false, receive: false, addNote: false, reassign: false, cancel: false },
    })
    const { api, user } = await opened(materialRequest([empty]), {
      'POST /material-requests/mr-1/assign': materialRequest([empty]),
      'POST /material-requests/mr-1/lines/ml-1/remove': { message: 'Sin renglones: solicitud cancelada.', request: cancelled },
    })
    await user.click(card().getByRole('button', { name: 'Quitar renglón' }))
    expect(api.sent('POST /material-requests/mr-1/lines/ml-1/remove')).toEqual([])
    await user.type(card().getByLabelText(/^Nota/), 'Sin chip')
    await user.click(card().getByRole('button', { name: 'Quitar renglón y avisar' }))
    expect(await screen.findByText('Sin renglones: solicitud cancelada.')).toBeTruthy()
    expect(api.sent('POST /material-requests/mr-1/lines/ml-1/remove')).toEqual([{ note: 'Sin chip' }])
    // The older-request assignment is asked once, not on every render.
    expect(api.sent('POST /material-requests/mr-1/assign')).toHaveLength(1)
  })

  it('confirma la salida en dos pasos; el reintento lleva la misma clave', async () => {
    const shipped = materialRequest([line([bundle(1, true)])], { status: 'SHIPPED', can: { ...canShip, prepare: false, ship: false } })
    const { api, user } = await opened(materialRequest([line([bundle(1, true)])], { can: canShip }), {
      'POST /material-requests/mr-1/ship': inOrder(LOST, shipped),
    })
    await user.click(screen.getByRole('button', { name: 'Revisar y confirmar salida' }))
    expect(api.sent('POST /material-requests/mr-1/ship')).toEqual([])
    const confirm = () => screen.getByRole('button', { name: 'Confirmar salida física' })
    await user.click(confirm())
    await screen.findByRole('alert')
    await user.click(confirm())
    expect(await screen.findByText(/^Salida confirmada/)).toBeTruthy()
    const [first, second] = api.sent('POST /material-requests/mr-1/ship')
    expect(first.operationKey).toBeTruthy()
    expect(second.operationKey).toBe(first.operationKey)
  })

  it('una novedad encontrada después de recibir se agrega a la nota', async () => {
    const received = (receptionNote: string | null) => materialRequest([line([bundle(1, true)])], { status: 'RECEIVED', receptionNote, can: { ...canShip, prepare: false, ship: false, addNote: true } })
    const { api, user } = await opened(received(null), { 'POST /material-requests/mr-1/receive': received('Faltan 2') })
    const add = screen.getByRole<HTMLButtonElement>('button', { name: 'Agregar novedad' })
    expect(add.disabled).toBe(true)
    await user.type(screen.getByLabelText(/^¿Qué encontraste/), 'Faltan 2')
    await user.click(add)
    expect(await screen.findByText('Novedad agregada.')).toBeTruthy()
    expect(api.sent('POST /material-requests/mr-1/receive')).toEqual([{ note: 'Faltan 2' }])
  })
})
