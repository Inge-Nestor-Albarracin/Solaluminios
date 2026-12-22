import { screen, waitFor } from '@testing-library/react'
import { expect, it } from 'vitest'
import { ChiplessLoads } from '../src/components/admin/ChiplessLoads'
import { fakeApi, inOrder, LOST, person, Refusal, show, textOf } from './support'

const loads = [
  { key: 'k-1', at: '2026-12-19T16:27:00Z', by: 'Gabriela', accessories: 110, units: 13132, bundles: 100, purchases: 36, undone: null },
  { key: 'k-0', at: '2026-12-18T16:27:00Z', by: 'Gabriela', accessories: 2, units: 5, bundles: 1, purchases: 1, undone: { at: '2026-12-18T17:00:00Z', by: 'Dueña', reason: 'Prueba' } },
]
const preview = { key: 'k-1', bundles: 100, units: 13132, purchases: 36, pricesDisabled: 660, pricesRestored: 0, suppliers: ['COMPONENTES - 0226'], accessories: [], documents: ['COT-000080'], problems: [] }
const UNDO = 'POST /accessories/chipless/loads/k-1/undo'
const base = { 'GET /accessories/chipless/loads': loads, 'GET /accessories/chipless/loads/k-1': preview }
const owner = person('ADMIN', { costAccess: true })

it('muestra lo que va a quitar, pide el motivo y no deshace hasta confirmarlo', async () => {
  const api = fakeApi({ ...base, [UNDO]: { replayed: false, units: 13132, pricesDisabled: 660, pricesRestored: 0, purchases: 36 } })
  const user = show(<ChiplessLoads />, owner)
  // The one already undone has no button.
  expect(await screen.findAllByRole('button', { name: 'Deshacer este cargue' })).toHaveLength(1)
  await user.click(screen.getByRole('button', { name: 'Deshacer este cargue' }))
  const box = await screen.findByRole('alertdialog')
  expect(textOf(box)).toContain('13.132 unidades en 100 registros')
  expect(textOf(box)).toContain('COMPONENTES - 0226')
  expect(textOf(box)).toContain('COT-000080')
  const button = screen.getByRole<HTMLButtonElement>('button', { name: 'Deshacer: quitar 13.132 unidades' })
  expect(button.disabled).toBe(true)
  await user.type(screen.getByLabelText(/^¿Por qué/), 'Colores mal')
  expect(api.sent(UNDO)).toHaveLength(0)
  await user.click(button)
  await waitFor(() => expect(textOf(document.body)).toContain('Cargue deshecho: salieron 13.132 unidades'))
  expect(api.sent(UNDO)).toEqual([{ reason: 'Colores mal' }])
})

it('si ya se vendió algo no ofrece deshacer y dice qué es', async () => {
  fakeApi({ ...base, 'GET /accessories/chipless/loads/k-1': { ...preview, problems: [{ epc: 'SC-000533', accessory: 'GUIAS · CR', message: 'Está en un despacho' }] } })
  const user = show(<ChiplessLoads />, owner)
  await user.click(await screen.findByRole('button', { name: 'Deshacer este cargue' }))
  expect(textOf(await screen.findByRole('alertdialog'))).toContain('SC-000533 · GUIAS · CR: Está en un despacho')
  expect(screen.queryByRole('button', { name: /^Deshacer: quitar/ })).toBeNull()
})

it('si se vende mientras se revisa, no deshace; y sin respuesta no afirma que falló', async () => {
  fakeApi({ ...base, [UNDO]: inOrder(LOST, new Refusal(409, 'No se deshizo nada: 1 registro del cargue ya se usó.')) })
  const user = show(<ChiplessLoads />, owner)
  await user.click(await screen.findByRole('button', { name: 'Deshacer este cargue' }))
  await user.type(await screen.findByLabelText(/^¿Por qué/), 'Mal')
  await user.click(screen.getByRole('button', { name: /^Deshacer: quitar/ }))
  await waitFor(() => expect(textOf(document.body)).toContain('pudo haberse deshecho'))
  await user.click(screen.getByRole('button', { name: /^Deshacer: quitar/ }))
  await waitFor(() => expect(textOf(document.body)).toContain('No se deshizo nada'))
  expect(textOf(document.body)).not.toContain('Cargue deshecho')
})
