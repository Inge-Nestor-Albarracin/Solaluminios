import { act, renderHook, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { TaskCard } from '../src/components/TaskCard'
import { SalePricesAdmin } from '../src/components/admin/SalePricesAdmin'
import { buildCommand, CMD_DEVICE_INFO, CMD_GET_ALL_PARAMS, CMD_SET_ALL_PARAMS } from '../src/lib/chafon'
import { accessoryText, lineMaterial, referenceParts } from '../src/lib/format'
import type { Task } from '../src/lib/tasks'
import { SHORT_RANGE, useChafonReader } from '../src/lib/useChafonReader'
import { catalogRoutes, chooseReference, fakeApi, person, show, textOf } from './support'

const task: Task = {
  id: 't-1', title: 'Despacho DES-000043 · orden OV-000048', description: 'Preparar y confirmar la salida: 10 perfiles 744 NP.', dueAt: '2027-01-01T00:00:00Z', completedAt: null,
  createdAt: '2026-12-22T00:00:00Z', assigneeId: 'w-1', createdById: 'w-1', status: 'pending', assignee: { id: 'w-1', name: 'Uno', role: 'WAREHOUSE' }, createdBy: { id: 'w-1', name: 'Uno', role: 'WAREHOUSE' },
  kind: 'DISPATCH', dispatchId: 'd-1', dispatch: { id: 'd-1', number: 'DES-000043', status: 'OPEN', salesOrder: { number: 'OV-000048', customerName: 'CARLOS RAMIREZ' } },
}
const card = (extra: Partial<Task> = {}) => show(<TaskCard task={{ ...task, ...extra }} now={0} showAssignee={false} onCompleted={vi.fn()} />, person('WAREHOUSE'))

it('la tarea de despacho lleva de título al cliente y debajo los números; las demás no cambian', () => {
  card()
  expect(screen.getByRole('heading').textContent).toBe('CARLOS RAMIREZ')
  expect(textOf(document.querySelector('.task-main'))).toContain('Despacho DES-000043 · orden OV-000048')
})
it('una tarea común conserva su título', () => {
  card({ kind: 'GENERAL', dispatch: null, title: 'Barrer' })
  expect(screen.getByRole('heading').textContent).toBe('Barrer')
})

it('un accesorio se lee por su nombre, luego el código del proveedor y el interno; un perfil, por su referencia', () => {
  expect(accessoryText({ code: 'ACC-077', description: 'MANIJAS DE LUJO', supplierCode: '2009' })).toBe('MANIJAS DE LUJO · 2009 · ACC-077')
  expect(accessoryText({ code: 'ACC-080', description: 'PUNTO ROJO', supplierCode: null })).toBe('PUNTO ROJO · ACC-080')
  expect(accessoryText({ code: 'ACC-080', description: null })).toBe('ACC-080')
  expect(lineMaterial({ referenceCode: '744', referenceDescription: 'Jamba' })).toBe('744')
  expect(referenceParts({ code: 'ACC-077', description: 'MANIJAS DE LUJO', supplierCode: '2009', family: { kind: 'ACCESSORY' } })).toEqual({ main: 'MANIJAS DE LUJO', sub: '2009 · ACC-077' })
  expect(referenceParts({ code: '744', description: 'Jamba', family: { kind: 'PROFILE' } })).toEqual({ main: '744', sub: 'Jamba' })
})

// A simulated H103 over Bluetooth: it stores its power and answers commands.
function fakeGun(power: number) {
  const params = new Uint8Array(25)
  params[15] = power
  params[3] = 7
  const written: number[] = []
  const notify = Object.assign(new EventTarget(), { value: null as DataView | null, startNotifications: async () => undefined })
  const answer = (cmd: number, data: number[]) =>
    setTimeout(() => {
      const frame = buildCommand(cmd, [0, ...data])
      notify.value = new DataView(frame.buffer)
      notify.dispatchEvent(new Event('characteristicvaluechanged'))
    })
  const write = {
    properties: { writeWithoutResponse: false },
    writeValue: async (bytes: Uint8Array) => {
      // Commands have no STATUS: rebuild from the raw frame.
      const cmd = (bytes[2] << 8) | bytes[3]
      if (cmd === CMD_DEVICE_INFO) answer(cmd, [...new TextEncoder().encode('H103'), ...new Array(72).fill(0)])
      if (cmd === CMD_GET_ALL_PARAMS) answer(cmd, [...params])
      if (cmd === CMD_SET_ALL_PARAMS) {
        params.set(bytes.slice(5, 30))
        written.push(params[15])
        answer(cmd, [])
      }
    },
  }
  const device = Object.assign(new EventTarget(), {
    name: 'H103',
    gatt: { connected: true, disconnect: vi.fn(), connect: async () => ({ getPrimaryService: async () => ({ getCharacteristic: async (id: string) => (id.startsWith('0000ffe3') ? write : notify) }) }) },
  })
  vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { bluetooth: { requestDevice: async () => device } }))
  return { params, written }
}

describe('Alcance de la pistola al conectarla', () => {
  it('en despacho y solicitudes queda en corto, sin tocar los demás ajustes, y se puede cambiar', async () => {
    const gun = fakeGun(33)
    const { result } = renderHook(() => useChafonReader(vi.fn(), SHORT_RANGE))
    await act(() => result.current.connect())
    await waitFor(() => expect(result.current.power).toMatchObject({ value: 12, model: 'H103', busy: false }))
    expect(gun.written).toEqual([12])
    expect(gun.params[3]).toBe(7)
    await act(() => result.current.setPower(33))
    expect(result.current.power.value).toBe(33)
  })
  it('en las otras pantallas conserva el que tenía', async () => {
    const gun = fakeGun(33)
    const { result } = renderHook(() => useChafonReader(vi.fn()))
    await act(() => result.current.connect())
    await waitFor(() => expect(result.current.power).toMatchObject({ value: 33, busy: false }))
    expect(gun.written).toEqual([])
  })
})

it('Precios de venta se filtra por familia, referencia y color', async () => {
  const asked: string[] = []
  fakeApi({ ...catalogRoutes, 'GET /purchases': [], 'GET /sale-prices': ({ query }: { query: URLSearchParams }) => { asked.push(query.toString()); return [] } })
  const user = show(<SalePricesAdmin />, person('ADMIN', { costAccess: true }))
  const toggle = await screen.findByRole('button', { name: /^Filtros/ })
  if (toggle.getAttribute('aria-expanded') !== 'true') await user.click(toggle)
  await chooseReference(user)
  await user.selectOptions(screen.getByLabelText(/^Acabado/), 'fin-1')
  await waitFor(() => expect(asked.at(-1)).toBe('referenceId=ref-1&finishId=fin-1'))
  expect(await screen.findByText('No hay precios con estos filtros.')).toBeTruthy()
})
