import { screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import type { Bundle } from '../src/api/types'
import { BulkExitPanel } from '../src/components/BulkExitPanel'
import { fakeApi, inOrder, LOST, person, Refusal, show, textOf } from './support'

const EXIT = 'POST /inventory/bundles/exit'
const bundle = (id: string, quantity: number) => ({ id, epc: `CHIP-${id}`, quantity }) as Bundle
const open = async (answers: unknown) => {
  const api = fakeApi({ [EXIT]: answers })
  const onExited = vi.fn()
  const user = show(<BulkExitPanel bundles={[bundle('a', 6), bundle('b', 10), bundle('c', 0)]} onExited={onExited} />, person('ADMIN'))
  await user.click(screen.getByRole('button', { name: 'Dar salida' }))
  const review = screen.getByRole<HTMLButtonElement>('button', { name: 'Revisar salida' })
  expect(review.disabled).toBe(true)
  await user.type(screen.getByLabelText(/^Motivo de la salida/), 'Vendido antes, factura 1234')
  await user.click(review)
  return { api, onExited, user }
}

it('pide motivo y confirmación, y avisa que no es una venta; los agotados no van', async () => {
  const { api, onExited, user } = await open({ replayed: false, count: 2, profiles: 16, bundles: [] })
  expect(textOf(screen.getByRole('alertdialog'))).toMatch(/2 paquetes completos \(16 perfiles\).*No cuenta como venta/)
  expect(api.sent(EXIT)).toHaveLength(0)
  await user.click(screen.getByRole('button', { name: 'Confirmar salida' }))
  await waitFor(() => expect(textOf(document.body)).toContain('Salida registrada: 2 paquetes, 16 perfiles.'))
  expect(api.sent(EXIT)[0]).toMatchObject({ bundleIds: ['a', 'b'], profiles: 16, reason: 'Vendido antes, factura 1234' })
  expect(onExited).toHaveBeenCalled()
})

it('si se pierde la respuesta, repite exactamente la misma y no deja cambiarla', async () => {
  const { api, user } = await open(inOrder(LOST, { replayed: true, count: 2, profiles: 16, bundles: [] }))
  await user.click(screen.getByRole('button', { name: 'Confirmar salida' }))
  await screen.findByText(/pudo haberse registrado/)
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Volver' }).disabled).toBe(true)
  await user.click(screen.getByRole('button', { name: 'Confirmar salida' }))
  await waitFor(() => expect(textOf(document.body)).toContain('Salida registrada'))
  const [first, second] = api.sent(EXIT)
  expect(second).toEqual(first)
})

it('si uno está reservado no sale ninguno y dice cuál', async () => {
  const { user, onExited } = await open(new Refusal(409, 'No salió ningún paquete. CHIP-a: Está reservado'))
  await user.click(screen.getByRole('button', { name: 'Confirmar salida' }))
  await screen.findByText(/No salió ningún paquete/)
  expect(onExited).not.toHaveBeenCalled()
})
