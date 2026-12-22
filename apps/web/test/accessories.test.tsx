import { screen, waitFor } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { fileNameOf } from '../src/api/client'
import { ChiplessAccessoriesAdmin } from '../src/components/admin/ChiplessAccessoriesAdmin'
import { fakeApi, person, show, textOf } from './support'

const row = (rowNumber: number, text: string, extra: object = {}) => ({
  rowNumber, referenceText: text, supplierText: 'Herrajes', colorText: '', quantity: 5, cost: '1000', publicPrice: '2380', reference: null,
  supplier: { id: 'sup-1', name: 'Herrajes' }, finish: null, issues: [{ field: 'reference', message: `«${text}» no está`, blocking: true, create: text, ...extra }],
})

describe('Accesorios sin chip', () => {
  it('crea de una vez los que faltan, cada lado aparte; si hay sugerencia, no lo da por nuevo', async () => {
    const api = fakeApi({
      'GET /accessories/chipless/loads': [],
      'POST /accessories/chipless/preview': {
        rows: [row(2, 'MANIJA DER'), row(3, 'MANIJA IZQ'), row(4, 'PUNTO ROJOO', { suggestion: 'ref-9', suggestionLabel: 'Usar PUNTO ROJO' })],
        catalog: { accessories: [{ id: 'ref-9', code: 'ACC-080', description: 'PUNTO ROJO' }], finishes: [{ id: 'fin-1', code: 'NP', description: 'Negro' }], suppliers: [{ id: 'sup-1', name: 'Herrajes' }] },
        warehouses: [{ id: 'acc-1', name: 'Bodega de accesorios' }], notices: [],
      },
      'POST /accessories/chipless': {
        replayed: false, accessories: 3, purchases: [], prices: { enabled: 3, kept: 0 }, bundles: 3, units: 15, suppliersCreated: [],
        accessoriesCreated: [{ code: 'ACC-129', description: 'MANIJA DER' }, { code: 'ACC-130', description: 'MANIJA IZQ' }],
      },
    })
    const user = show(<ChiplessAccessoriesAdmin />, person('ADMIN', { costAccess: true }))
    await user.upload(document.querySelector<HTMLInputElement>('input[type=file]')!, new File(['x'], 'accesorios.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }))
    await user.click(screen.getByRole('button', { name: 'Revisar archivo' }))
    await user.click(await screen.findByRole('button', { name: 'Crear los 2 accesorios que faltan' }))
    expect(textOf(document.body)).toContain('Se crearán en el catálogo: MANIJA DER, MANIJA IZQ.')
    await user.click(screen.getByRole('button', { name: 'Aplicar las 1 sugerencia' }))
    await user.selectOptions(screen.getByLabelText(/^Color para filas/), 'fin-1')
    await user.click(screen.getByRole('button', { name: /^Guardar 3 accesorios/ }))
    await waitFor(() => expect(textOf(document.body)).toContain('Accesorios creados: MANIJA DER (ACC-129), MANIJA IZQ (ACC-130).'))
    const rows = api.sent('POST /accessories/chipless')[0].rows
    expect(rows.map((r: { newReference?: string; referenceId?: string }) => r.newReference ?? r.referenceId)).toEqual(['MANIJA DER', 'MANIJA IZQ', 'ref-9'])
    expect(rows[0]).not.toHaveProperty('referenceId')
  })
})

it('el PDF se guarda con el nombre del cliente, con ñ y tildes', () => {
  expect(fileNameOf(`attachment; filename="Vidrios Pena - OV-1.pdf"; filename*=UTF-8''Vidrios%20Pe%C3%B1a%20-%20OV-1.pdf`)).toBe('Vidrios Peña - OV-1.pdf')
  expect(fileNameOf('attachment; filename="plantilla-compra.xlsx"')).toBe('plantilla-compra.xlsx')
  expect(fileNameOf(`attachment; filename="a.pdf"; filename*=UTF-8''%E0%A4%A`)).toBe('a.pdf')
  expect(fileNameOf('')).toBeNull()
})
