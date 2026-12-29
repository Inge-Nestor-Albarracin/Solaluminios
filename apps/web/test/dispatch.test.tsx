import { act, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DispatchDetail, DispatchLine } from '../src/lib/commerce'
import { DispatchView } from '../src/views/DispatchView'
import { LOST, Refusal, fakeApi, inOrder, person, show, textOf } from './support'
import { gun } from './gun'

vi.mock('../src/lib/useChafonReader', () => import('./gun'))
beforeEach(() => gun.reset())

const line = (extra: Partial<DispatchLine> = {}): DispatchLine => ({
  untracked: { asked: false, quantity: null }, id: 'dl-1', lineNo: 1, referenceCode: 'S100', referenceDescription: null, finishCode: 'BL',
  finishDescription: 'Blanco', origin: null, supplierRequired: null, authorised: 10, prepared: 0, pending: 10, dispatched: 0,
  loose: { assigned: 0, prepared: 0, toTake: 0, missing: 0, places: [], items: [] }, more: [], suggested: [], picks: [], ...extra,
})
const bundle = { bundleId: 'bun-1', epc: 'CHIP1', quantity: 10, bundleQuantity: 10, needsOpening: false, location: 'Bodega', aisle: 3, rack: 7 }
const dispatch = (lines: DispatchLine[], extra: Partial<DispatchDetail> = {}, ready = false): DispatchDetail => ({
  id: 'd-1', number: 'DES-1', status: 'OPEN', dueAt: '2026-12-22T22:00:00.000Z', partial: false, confirmedAt: null, cancelReason: null,
  salesOrder: { id: 'ov-1', number: 'OV-1', customerName: 'Cliente de prueba', status: 'CONFIRMED' },
  inventoryLocation: { id: 'loc-1', code: 'BOD', name: 'Bodega', type: 'WAREHOUSE', branch: { id: 'b-1', name: 'Principal' } },
  assignee: { id: 'user-WAREHOUSE', name: 'Bodeguero' }, createdBy: { id: 'user-SALES', name: 'Vendedor' }, confirmedBy: null, lines, incidents: [], comments: [], exitSignature: 'firma-1',
  progress: {
    authorised: lines.reduce((sum, l) => sum + l.authorised, 0), prepared: lines.reduce((sum, l) => sum + l.prepared, 0), dispatched: 0,
    openIncidents: 0, overdue: false, readyToConfirm: ready,
  },
  ...extra,
})
const ready = () => dispatch([line({ prepared: 10, pending: 0 })], {}, true)

async function opened(detail: unknown, extra: Record<string, unknown> = {}, who = person('WAREHOUSE')) {
  const api = fakeApi({
    'GET /dispatches/d-1': detail,
    'POST /dispatches/d-1/loose/refresh': {},
    'GET /dispatches/d-1/readers': { captureEnabled: false, readers: [] },
    ...extra,
  })
  const onChanged = vi.fn()
  const user = show(<DispatchView id="d-1" navigate={vi.fn()} onChanged={onChanged} />, who)
  await screen.findByRole('heading', { name: 'Cliente de prueba' })
  return { api, user, onChanged }
}
const summary = () => textOf(document.querySelector('.guide-summary'))
const card = () => within(screen.getByRole('region', { name: 'Renglón 1' }))
const review = () => screen.getByRole('button', { name: 'Revisar y confirmar salida' })

describe('Preparar un despacho', () => {
  it('primero pregunta por los sueltos sin inventariar y no muestra los paquetes hasta responder', async () => {
    const asked = { suggested: [bundle], untracked: { asked: true, quantity: null as number | null } }
    let detail = dispatch([line(asked)])
    const { api, user } = await opened(() => detail, {
      'POST /dispatches/d-1/lines/dl-1/untracked': () => {
        detail = dispatch([line({ ...asked, untracked: { asked: true, quantity: 0 } })])
        return {}
      },
    })
    expect(summary()).toContain('REVISA PRIMERO EL ALMACÉN')
    expect(card().queryByText(/Paquete sugerido/)).toBeNull()
    await user.click(card().getByRole('button', { name: 'No hay sueltos (0)' }))
    expect(await card().findByText('Paquete sugerido: 10 perfiles')).toBeTruthy()
    expect(card().getByText('Bodega · Pasillo 3 · Burro 7')).toBeTruthy()
    expect(api.sent('POST /dispatches/d-1/lines/dl-1/untracked')).toEqual([{ quantity: 0 }])
  })

  it('no acepta más sueltos que lo pedido', async () => {
    const { api, user } = await opened(dispatch([line({ untracked: { asked: true, quantity: null } })]), { 'POST /dispatches/d-1/lines/dl-1/untracked': {} })
    const field = card().getByLabelText(/^Sueltos sin inventariar/)
    await user.type(field, '11')
    expect(card().getByRole('button', { name: 'Guardar' })).toHaveProperty('disabled', true)
    await user.clear(field)
    await user.type(field, '4')
    expect(card().getByText('Del inventario: 6')).toBeTruthy()
    await user.click(card().getByRole('button', { name: 'Guardar' }))
    await waitFor(() => expect(api.sent('POST /dispatches/d-1/lines/dl-1/untracked')).toEqual([{ quantity: 4 }]))
  })

  it('reparte las piezas entre retal y tira', async () => {
    const pieces = { lengthMeters: '3.00', total: 10, offcut: null, decided: false }
    const { api, user } = await opened(dispatch([line({ pieces })]), { 'POST /dispatches/d-1/lines/dl-1/pieces': {} })
    expect(summary()).toContain('FALTA DECIDIR')
    await user.type(card().getByLabelText(/^De retal/), '3')
    expect(card().getByText('De tira: 7')).toBeTruthy()
    await user.click(card().getByRole('button', { name: 'Guardar distribución' }))
    await waitFor(() => expect(api.sent('POST /dispatches/d-1/lines/dl-1/pieces')).toEqual([{ offcut: 3 }]))
  })

  it('abre el paquete solo después de confirmar; el reintento lleva la misma clave', async () => {
    const { api, user } = await opened(dispatch([line({ authorised: 4, pending: 4, suggested: [{ ...bundle, quantity: 4, needsOpening: true }] })]), {
      'POST /inventory/bundles/bun-1/open': inOrder(LOST, {}),
    })
    expect(card().getByText('Sugerido: abre el paquete de 10 y saca 4')).toBeTruthy()
    await user.click(card().getByRole('button', { name: 'Abrir paquete' }))
    expect(api.sent('POST /inventory/bundles/bun-1/open')).toEqual([])
    const confirm = () => card().getByRole('button', { name: 'Confirmar: abrir paquete de 10' })
    await user.click(confirm())
    await card().findByRole('alert')
    await user.click(confirm())
    await waitFor(() => expect(api.sent('POST /inventory/bundles/bun-1/open')).toHaveLength(2))
    const [first, second] = api.sent('POST /inventory/bundles/bun-1/open')
    expect(first.operationKey).toBeTruthy()
    expect(second.operationKey).toBe(first.operationKey)
  })

  it('«Ya los retiré» prepara exactamente los sueltos que mostró', async () => {
    const items = [{ bundleId: 'bun-2', code: 'CHIP2', chipless: false, assigned: 10, toTake: 10, location: 'Bodega', aisle: 0, rack: 0 }]
    const { api, user } = await opened(dispatch([line({ loose: { assigned: 10, prepared: 0, toTake: 10, missing: 0, places: [], items } })]), {
      'POST /dispatches/d-1/loose/prepare': {},
    })
    expect(textOf(document.querySelector('.task-loose'))).toContain('Bodega · Almacén')
    await user.click(card().getByRole('button', { name: 'Ya los retiré (10 perfiles)' }))
    await waitFor(() => expect(api.sent('POST /dispatches/d-1/loose/prepare')).toEqual([{ lines: [{ dispatchLineId: 'dl-1', quantity: 10 }] }]))
  })
})

describe('Un paquete sugerido para varios renglones iguales', () => {
  const shared = { ...bundle, quantity: 5 }
  const pick = { bundleId: 'bun-1', epc: 'CHIP1', loose: false, chipless: false, quantity: 5, bundleQuantity: 10, lot: null, origin: null, supplier: null, location: 'Bodega', aisle: 3, rack: 7 }

  it('dice que el chip es una sugerencia y cuenta el paquete una sola vez', async () => {
    await opened(dispatch([line({ authorised: 5, pending: 5, suggested: [shared] }), line({ id: 'dl-2', lineNo: 2, authorised: 5, pending: 5, suggested: [shared] })]))
    expect(card().getByText('Paquete sugerido: 10 perfiles')).toBeTruthy()
    expect(textOf(document.querySelector('.task-any'))).toContain('Puedes leer otro paquete disponible de S100 · Blanco, en cualquier orden.')
    expect(summary()).toContain('Leer 1 paquete con la pistola')
  })

  it('corregir la cantidad cambia solo el renglón que se edita', async () => {
    const prepared = { authorised: 5, prepared: 5, pending: 0, picks: [pick] }
    const { api, user } = await opened(dispatch([line(prepared), line({ ...prepared, id: 'dl-2', lineNo: 2 })]), { 'PATCH /dispatches/d-1/picks/bun-1': {} })
    const second = within(screen.getByRole('region', { name: 'Renglón 2' }))
    for (const region of [card(), second]) await user.click(region.getByRole('button', { name: 'Corregir cantidades' }))
    await user.clear(second.getByLabelText('Perfiles de CHIP1'))
    await user.type(second.getByLabelText('Perfiles de CHIP1'), '3')
    expect(card().getByLabelText('Perfiles de CHIP1')).toHaveProperty('value', '5')
    await user.click(second.getByRole('button', { name: 'Aplicar' }))
    await waitFor(() => expect(api.sent('PATCH /dispatches/d-1/picks/bun-1')).toEqual([{ quantity: 3, dispatchLineId: 'dl-2' }]))
  })
})

describe('Leer chips en un despacho', () => {
  const reading = { result: 'INCIDENT', epc: 'AJENO', message: 'Este paquete no es de este despacho.' }

  it('el teclado manda el chip en mayúsculas y muestra la respuesta', async () => {
    const { api, user } = await opened(dispatch([line({ suggested: [bundle] })]), { 'POST /dispatches/d-1/scan': reading })
    await user.type(screen.getByLabelText(/^Chip \(modo teclado/), 'ajeno{Enter}')
    expect(await screen.findByText(reading.message)).toBeTruthy()
    expect(api.sent('POST /dispatches/d-1/scan')).toEqual([{ epc: 'AJENO' }])
    expect(screen.getByLabelText(/^Chip \(modo teclado/)).toHaveProperty('value', '')
  })

  it('la pistola repite el mismo chip y se manda una sola vez', async () => {
    const { api } = await opened(dispatch([line({ suggested: [bundle] })]), { 'POST /dispatches/d-1/scan': reading })
    await gun.ready()
    act(() => ['AJENO', 'AJENO', 'AJENO'].forEach(gun.read))
    await screen.findByText(reading.message)
    expect(api.sent('POST /dispatches/d-1/scan')).toHaveLength(1)
  })
})

describe('Confirmar la salida', () => {
  it('no se puede hasta tener todo preparado', async () => {
    await opened(dispatch([line({ suggested: [bundle] })]))
    expect(review()).toHaveProperty('disabled', true)
  })

  it('pide confirmar, y si se pierde la respuesta repite la misma clave', async () => {
    const { api, user, onChanged } = await opened(ready(), { 'POST /dispatches/d-1/confirm': inOrder(LOST, {}) })
    expect(summary()).toContain('TODO PREPARADO')
    await user.click(review())
    expect(api.sent('POST /dispatches/d-1/confirm')).toEqual([])
    const confirm = () => screen.getByRole('button', { name: 'Confirmar salida física' })
    await user.click(confirm())
    expect(await screen.findByText(/no se descontará dos veces/)).toBeTruthy()
    expect(onChanged).not.toHaveBeenCalled()
    await user.click(confirm())
    await waitFor(() => expect(onChanged).toHaveBeenCalledOnce())
    const [first, second] = api.sent('POST /dispatches/d-1/confirm')
    expect(first.operationKey).toBeTruthy()
    expect(second.operationKey).toBe(first.operationKey)
  })

  it('un rechazo muestra el mensaje del servidor', async () => {
    const { user, onChanged } = await opened(ready(), { 'POST /dispatches/d-1/confirm': new Refusal(409, 'Hay incidencias abiertas.') })
    await user.click(review())
    await user.click(screen.getByRole('button', { name: 'Confirmar salida física' }))
    expect(await screen.findByText('Hay incidencias abiertas.')).toBeTruthy()
    expect(onChanged).not.toHaveBeenCalled()
  })

  it('una incidencia se resuelve escribiendo cómo', async () => {
    const incident = {
      id: 'inc-1', kind: 'WRONG', epc: 'AJENO', message: 'Paquete ajeno', status: 'OPEN' as const, occurrences: 1, source: 'HANDHELD',
      lastSeenAt: '2026-12-22T15:00:00.000Z', resolution: null, resolvedBy: null,
    }
    const { api, user } = await opened(dispatch([line({ prepared: 10, pending: 0 })], { incidents: [incident] }), {
      'POST /dispatches/d-1/incidents/inc-1/resolve': {},
    })
    expect(review()).toHaveProperty('disabled', true)
    const resolve = screen.getByRole('button', { name: 'Resolver' })
    expect(resolve).toHaveProperty('disabled', true)
    await user.type(screen.getByLabelText(/^Resolución de la incidencia/), 'Retirado')
    await user.click(resolve)
    await waitFor(() => expect(api.sent('POST /dispatches/d-1/incidents/inc-1/resolve')).toEqual([{ resolution: 'Retirado' }]))
  })

  it('ventas lo ve pero no lee ni confirma', async () => {
    const { api } = await opened(ready(), {}, person('SALES'))
    expect(screen.queryByRole('button', { name: 'Revisar y confirmar salida' })).toBeNull()
    expect(screen.queryByText('Leer paquetes')).toBeNull()
    expect(api.sent('POST /dispatches/d-1/loose/refresh')).toEqual([])
  })

})

describe('Lo que falta y lo que cambia en un despacho', () => {
  const item = { bundleId: 'bun-9', code: 'CHIP9', chipless: false, assigned: 4, toTake: 4, location: 'Almacén', aisle: null, rack: null }
  const loose = { assigned: 4, prepared: 0, toTake: 4, missing: 0, places: [], items: [item] }

  it('si no están todos los sueltos, dice cuántos encontró y sigue con otro material', async () => {
    const { api, user } = await opened(dispatch([line({ authorised: 4, pending: 4, loose })]), { 'POST /dispatches/d-1/loose/missing': {} })
    await user.click(card().getByRole('button', { name: 'No están todos' }))
    const use = () => card().getByRole('button', { name: 'Usar otro material' })
    expect(use()).toHaveProperty('disabled', true)
    const field = card().getByLabelText(/^¿Cuántos encontraste/)
    await user.type(field, '4') // All of them: that is «Ya los retiré».
    expect(use()).toHaveProperty('disabled', true)
    await user.clear(field)
    await user.type(field, '1')
    await user.click(use())
    await waitFor(() => expect(api.sent('POST /dispatches/d-1/loose/missing')).toEqual([{ dispatchLineId: 'dl-1', bundleId: 'bun-9', expected: 4, found: 1 }]))
    await waitFor(() => expect(card().queryByLabelText(/^¿Cuántos encontraste/)).toBeNull())
  })

  it('pide lo que falta de un paquete ya leído, sin decir que no hay material', async () => {
    const more = [{ bundleId: 'bun-1', epc: 'CHIP1', prepared: 3, quantity: 2, location: 'Bodega', aisle: 3, rack: 7 }]
    const { api, user } = await opened(dispatch([line({ authorised: 5, prepared: 3, pending: 2, more })]), { 'PATCH /dispatches/d-1/picks/bun-1': {} })
    expect(summary()).toContain('Sacar 2 perfiles más de paquetes ya leídos')
    expect(summary()).not.toContain('sin material')
    expect(card().queryByText(/sin material asignado/)).toBeNull()
    expect(card().getByText('Saca 2 perfiles más del paquete que ya leíste')).toBeTruthy()
    await user.click(card().getByRole('button', { name: 'Ya saqué 2 más' }))
    await waitFor(() => expect(api.sent('PATCH /dispatches/d-1/picks/bun-1')).toEqual([{ quantity: 5, dispatchLineId: 'dl-1' }]))
  })

  it('confirma lo que se ve; si otra persona lo cambia, cierra la confirmación y avisa', async () => {
    let signature = 'firma-1'
    const { api, user } = await opened(() => ({ ...ready(), exitSignature: signature }), {
      'POST /dispatches/d-1/confirm': {},
      'POST /dispatches/d-1/scan': { result: 'ALREADY_PREPARED', epc: 'CHIP1', message: 'Paquete ya preparado' },
    })
    await user.click(review())
    signature = 'firma-2'
    act(() => gun.read('CHIP1')) // Anything that reloads the dispatch.
    expect(await screen.findByText(/Otra persona cambió lo preparado/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Confirmar salida física' })).toBeNull()
    await user.click(review())
    await user.click(screen.getByRole('button', { name: 'Confirmar salida física' }))
    await waitFor(() => expect(api.sent('POST /dispatches/d-1/confirm')).toHaveLength(1))
    expect(api.sent('POST /dispatches/d-1/confirm')[0]).toMatchObject({ exitSignature: 'firma-2' })
  })
})
