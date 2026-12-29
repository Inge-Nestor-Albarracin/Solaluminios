import { screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { useState } from 'react'
import { CatalogSelectors } from '../src/components/CatalogSelectors'
import { SearchPicker } from '../src/components/SearchPicker'
import { EMPTY_CATALOG, type CatalogValue } from '../src/lib/forms'
import { BundlesView } from '../src/views/BundlesView'
import { SummaryView } from '../src/views/SummaryView'
import { catalogRoutes, chooseReference, fakeApi, family, finish, person, reference, show } from './support'

const options = [
  { id: 'a', code: '3809', label: '3809 — Jamba' },
  { id: 'b', code: '744', label: '744 — Cabezal 38 mm' },
  { id: 'c', code: '386', label: '386 — Sillar básico' },
  { id: 'd', code: '38', label: '38 — Ángulo', search: 'YALE' },
]
const shown = () => within(screen.getByRole('listbox')).queryAllByRole('option').map((option) => option.textContent)

function picker(initial = '') {
  const picked = vi.fn()
  const sent = vi.fn((e: { preventDefault: () => void }) => e.preventDefault())
  function Box() {
    const [value, setValue] = useState(initial)
    return (
      <form onSubmit={sent}>
        <label><span>Referencia</span><SearchPicker label="Referencia" options={options} value={value} onChange={(id) => { picked(id); setValue(id) }} /></label>
        <button>Enviar</button>
      </form>
    )
  }
  fakeApi({})
  return { user: show(<Box />, person('ADMIN')), picked, sent, box: screen.getByRole('combobox') as HTMLInputElement }
}

describe('Buscador de referencias', () => {
  it('abajo quedan solo las que coinciden: el código exacto primero, luego los que empiezan así', async () => {
    const { user, box } = picker()
    await user.click(box)
    expect(shown()).toHaveLength(4)
    await user.type(box, '38')
    expect(shown()).toEqual(['38 — Ángulo', '3809 — Jamba', '386 — Sillar básico', '744 — Cabezal 38 mm'])
    await user.type(box, '6')
    expect(shown()).toEqual(['386 — Sillar básico'])
    await user.clear(box)
    await user.type(box, 'basico')
    expect(shown()).toEqual(['386 — Sillar básico'])
    await user.clear(box)
    await user.type(box, 'yale')
    expect(shown()).toEqual(['38 — Ángulo'])
    await user.clear(box)
    await user.type(box, 'zzz')
    expect(shown()).toEqual([])
    screen.getByText('Nada coincide con «zzz».')
  })

  it('al tocar una queda elegida y se cierra la lista; Enter elige la primera sin enviar el formulario', async () => {
    const { user, box, picked, sent } = picker()
    await user.type(box, 'jamba')
    await user.click(screen.getByRole('option'))
    expect(picked).toHaveBeenLastCalledWith('a')
    expect(box.value).toBe('3809 — Jamba')
    expect(screen.queryByRole('listbox')).toBeNull()
    await user.clear(box)
    await user.type(box, '744{Enter}')
    expect(picked).toHaveBeenLastCalledWith('b')
    expect(sent).not.toHaveBeenCalled()
  })

  it('un texto a medias no cambia lo elegido; borrarlo lo quita; el código completo cuenta sin tocar la lista', async () => {
    const { user, box, picked } = picker('c')
    await user.clear(box)
    await user.type(box, 'jam')
    await user.tab()
    expect(box.value).toBe('386 — Sillar básico')
    expect(picked).not.toHaveBeenCalled()
    await user.clear(box)
    await user.type(box, '744')
    await user.tab()
    expect(picked).toHaveBeenLastCalledWith('b')
    await user.clear(box)
    await user.tab()
    expect(picked).toHaveBeenLastCalledWith('')
    expect(box.value).toBe('')
  })
})

describe('Colores solo de accesorios', () => {
  const routes = {
    ...catalogRoutes,
    'GET /catalog/families': [family, { id: 'fam-2', code: 'ACC', name: 'Accesorios', kind: 'ACCESSORY', active: true }],
    'GET /catalog/references': [reference, { ...reference, id: 'ref-2', code: 'ACC-001', description: 'Manija', familyId: 'fam-2' }],
    'GET /catalog/finishes': [finish, { id: 'fin-2', code: 'ANOLOK', description: 'Anolok', active: true, accessoriesOnly: true }],
  }
  const selectors = (accessories: 'include' | 'exclude' | 'only') => {
    fakeApi(routes)
    const changed = vi.fn()
    function Line() {
      const [value, setValue] = useState<CatalogValue>(EMPTY_CATALOG)
      return <CatalogSelectors mode="form" accessories={accessories} value={value} onChange={(next) => { changed(next); setValue(next) }} />
    }
    return { user: show(<Line />, person('SALES')), changed }
  }
  const color = () => screen.getByLabelText(/^Acabado/)

  it('en una venta aparecen al elegir un accesorio, y no quedan puestos si se cambia a un perfil', async () => {
    const { user, changed } = selectors('include')
    await within(color()).findByRole('option', { name: /^BL/ })
    expect(within(color()).queryByRole('option', { name: /ANOLOK/ })).toBeNull()
    await chooseReference(user, 'manija')
    await user.selectOptions(color(), 'fin-2')
    await user.clear(screen.getByRole('combobox', { name: 'Referencia' }))
    await chooseReference(user, 'S100')
    expect(changed).toHaveBeenLastCalledWith({ familyId: '', referenceId: 'ref-1', finishId: '' })
    expect(within(color()).queryByRole('option', { name: /ANOLOK/ })).toBeNull()
  })

  it('en las pantallas de perfiles no aparecen nunca', async () => {
    selectors('exclude')
    await within(color()).findByRole('option', { name: /^BL/ })
    expect(within(color()).queryByRole('option', { name: /ANOLOK/ })).toBeNull()
  })
  it('en la venta de solo accesorios aparecen de una vez', async () => {
    selectors('only')
    await within(color()).findByRole('option', { name: /ANOLOK/ })
  })
})

it('el Resumen de inventario filtra por referencia y color, y «Limpiar» los quita', async () => {
  const asked: string[] = []
  fakeApi({
    ...catalogRoutes,
    'GET /locations/branches': [],
    'GET /inventory/summary': ({ query }: { query: URLSearchParams }) => {
      asked.push(`${query.get('referenceId') ?? ''}|${query.get('finishId') ?? ''}`)
      return { items: [], page: 1, pageSize: 25, total: 0, totalPages: 1, totals: { profiles: 0, bundles: 0, looseProfiles: 0 } }
    },
  })
  const user = show(<SummaryView navigate={vi.fn()} />, person('ADMIN'))
  const toggle = screen.queryByRole('button', { name: /^Filtros/ })
  if (toggle && toggle.getAttribute('aria-expanded') !== 'true') await user.click(toggle)
  await chooseReference(user)
  await user.selectOptions(screen.getByLabelText(/^Acabado/), 'fin-1')
  await waitFor(() => expect(asked.at(-1)).toBe('ref-1|fin-1'))
  await user.click(screen.getByRole('button', { name: /^Limpiar/ }))
  await waitFor(() => expect(asked.at(-1)).toBe('|'))
})

describe('Filtro «Chip»', () => {
  const openFilters = async (user: ReturnType<typeof show>) => {
    const toggle = screen.queryByRole('button', { name: /^Filtros/ })
    if (toggle && toggle.getAttribute('aria-expanded') !== 'true') await user.click(toggle)
  }

  it('en Inventario separa lo que falta por marcar, y «Ver paquetes» lo conserva', async () => {
    const asked: (string | null)[] = []
    const group = { reference: { ...reference, family }, finish, profiles: 300, bundles: 7, looseProfiles: 90, chiplessProfiles: 90, locations: [] }
    fakeApi({
      ...catalogRoutes,
      'GET /locations/branches': [],
      'GET /inventory/summary': ({ query }: { query: URLSearchParams }) => {
        asked.push(query.get('chipless'))
        return { items: [group], page: 1, pageSize: 25, total: 1, totalPages: 1, totals: { profiles: 300, bundles: 7, looseProfiles: 90 } }
      },
    })
    const navigate = vi.fn()
    const user = show(<SummaryView navigate={navigate} />, person('WAREHOUSE'))
    const cell = await screen.findByRole('cell', { name: '90' })
    expect(cell.getAttribute('data-label')).toBe('Sin chip')
    expect(asked).toEqual([null])
    await openFilters(user)
    await user.selectOptions(screen.getByLabelText('Chip'), 'Sin chip')
    await waitFor(() => expect(asked.at(-1)).toBe('true'))
    await user.click(screen.getByRole('button', { name: 'Ver paquetes' }))
    expect(navigate).toHaveBeenCalledWith({ name: 'bundles', catalog: { referenceId: 'ref-1', finishId: 'fin-1' }, chipless: 'true' })
    await user.click(screen.getByRole('button', { name: /^Limpiar/ }))
    await waitFor(() => expect(asked.at(-1)).toBeNull())
  })

  it('Paquetes abre con el filtro recibido y se puede cambiar', async () => {
    const asked: (string | null)[] = []
    fakeApi({
      ...catalogRoutes,
      'GET /locations/branches': [],
      'GET /inventory/bundles': ({ query }: { query: URLSearchParams }) => {
        asked.push(query.get('chipless'))
        return { items: [], page: 1, pageSize: 25, total: 0, totalPages: 1 }
      },
    })
    const user = show(<BundlesView navigate={vi.fn()} initialChipless="true" />, person('SALES'))
    await waitFor(() => expect(asked).toEqual(['true']))
    await openFilters(user)
    await user.selectOptions(screen.getByLabelText('Chip'), 'Con chip')
    await waitFor(() => expect(asked.at(-1)).toBe('false'))
  })
})
