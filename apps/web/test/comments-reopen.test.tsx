import { screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { DispatchComments } from '../src/components/DispatchComments'
import { TaskCard } from '../src/components/TaskCard'
import { durationText, type Task } from '../src/lib/tasks'
import { BundlesView } from '../src/views/BundlesView'
import { catalogRoutes, fakeApi, inOrder, LOST, person, Refusal, show, textOf } from './support'

const COMMENTS = 'POST /dispatches/d-1/comments'
const first = { id: 'c-1', text: 'Entregar en la obra', createdAt: '2026-12-22T15:00:00Z', author: { id: 's-1', name: 'Vendedora' } }

it('los comentarios se ven y se agregan; si se pierde la respuesta, reintenta el mismo', async () => {
  const mine = { ...first, id: 'c-2', text: 'Listo', author: { id: 'user-WAREHOUSE', name: 'Bodeguero' } }
  const api = fakeApi({ [COMMENTS]: inOrder(LOST, [first, mine]) })
  const user = show(<DispatchComments dispatchId="d-1" comments={[first]} />, person('WAREHOUSE'))
  expect(textOf(document.body)).toContain('Vendedora')
  await user.type(screen.getByLabelText('Escribe un comentario'), 'Listo')
  await user.click(screen.getByRole('button', { name: 'Comentar' }))
  await screen.findByRole('alert')
  expect(screen.getByLabelText<HTMLTextAreaElement>('Escribe un comentario').value).toBe('Listo')
  await user.click(screen.getByRole('button', { name: 'Comentar' }))
  await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(2))
  const [a, b] = api.sent(COMMENTS)
  expect(b).toEqual(a)
  expect(screen.getByLabelText<HTMLTextAreaElement>('Escribe un comentario').value).toBe('')
})

const task: Task = {
  id: 't-1', title: 'Contar burro 9', description: null, dueAt: '2026-12-20T20:00:00Z', completedAt: null, createdAt: '2026-12-20T15:00:00Z', assigneeId: 'w-1', createdById: 'a-1',
  status: 'incomplete', assignee: { id: 'w-1', name: 'Cristian', role: 'WAREHOUSE' }, createdBy: { id: 'a-1', name: 'Admin', role: 'ADMIN' }, kind: 'GENERAL',
}
const card = (extra: Partial<Task>, role: 'ADMIN' | 'WAREHOUSE') => {
  const done = vi.fn()
  return { done, user: show(<TaskCard task={{ ...task, ...extra }} now={Date.parse('2026-12-23T15:00:00Z')} showAssignee={false} onCompleted={done} />, person(role)) }
}

it('solo el administrador reanuda una vencida, con nueva fecha; un rechazo se muestra', async () => {
  const api = fakeApi({ 'PATCH /tasks/t-1/reopen': inOrder(new Refusal(409, 'Cristian está inactivo'), {}) })
  const { done, user } = card({}, 'ADMIN')
  await user.click(screen.getByRole('button', { name: 'Reanudar' }))
  await user.click(screen.getByRole('button', { name: 'Reanudar para Cristian' }))
  await screen.findByText(/está inactivo/)
  expect(done).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: 'Reanudar para Cristian' }))
  await waitFor(() => expect(done).toHaveBeenCalled())
  expect(api.sent('PATCH /tasks/t-1/reopen')[0].dueAt).toMatch(/^\d{4}-\d\d-\d\dT18:00:00-05:00$/)
})
it('un empleado no la reanuda, y una completada tampoco se reabre', () => {
  card({}, 'WAREHOUSE')
  expect(screen.queryByRole('button', { name: 'Reanudar' })).toBeNull()
})
it('una completada dice cuánto tardó y no se reanuda', () => {
  card({ status: 'completed', completedAt: '2026-12-20T17:15:00Z' }, 'ADMIN')
  expect(textOf(document.body)).toContain('tardó 2 h 15 min')
  expect(screen.queryByRole('button', { name: 'Reanudar' })).toBeNull()
})
it('el tiempo se lee en minutos, horas o días', () => {
  const after = (minutes: number) => durationText('2026-12-20T00:00:00Z', new Date(Date.parse('2026-12-20T00:00:00Z') + minutes * 60_000).toISOString())
  expect([0.5, 45, 60, 135, 1440, 4560].map(after)).toEqual(['menos de 1 min', '45 min', '1 h', '2 h 15 min', '1 d', '3 d 4 h'])
})

it('solo el administrador ve la procedencia y el proveedor en Paquetes', async () => {
  const bundle = {
    id: 'b-1', epc: 'CHIP1', quantity: 10, openedAt: null, createdAt: '2026-12-22T15:00:00Z', reference: { id: 'r', code: 'S100', description: 'Jamba', family: null }, finish: { id: 'f', code: 'BL', description: 'Blanco' },
    lot: { origin: 'CHINA', supplier: { name: 'Proveedor Uno' } }, inventoryLocation: { name: 'Bodega', branch: { name: 'Principal' } }, rack: null,
  }
  const routes = { ...catalogRoutes, 'GET /locations/branches': [], 'GET /suppliers': [], 'GET /inventory/bundles': { items: [bundle], page: 1, pageSize: 25, total: 1, totalPages: 1 } }
  fakeApi(routes)
  show(<BundlesView navigate={vi.fn()} />, person('SALES'))
  await screen.findByText('CHIP1')
  expect(textOf(document.body)).not.toMatch(/China|Procedencia|Proveedor/)
  document.body.innerHTML = ''
  show(<BundlesView navigate={vi.fn()} />, person('ADMIN'))
  await screen.findByText('CHIP1')
  expect(textOf(document.body)).toMatch(/Procedencia/)
  expect(textOf(document.body)).toContain('Proveedor Uno')
})
