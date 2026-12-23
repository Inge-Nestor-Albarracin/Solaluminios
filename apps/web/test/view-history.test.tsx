import { act, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { useKept, useViewHistory } from '../src/lib/viewHistory'
import type { View } from '../src/views/navigation'
import { person, show } from './support'

// Going back finds the page as it was left (user, 23/12/2026).
afterEach(() => window.history.replaceState(null, ''))

function Search() {
  const [text, setText] = useKept('test.text', '')
  const [page, setPage] = useKept('test.page', 1)
  return (
    <>
      <input aria-label="Buscar" value={text} onChange={(e) => setText(e.target.value)} />
      <button type="button" onClick={() => setPage((p) => p + 1)}>Página {page}</button>
    </>
  )
}
function Screens({ userId }: { userId: string }) {
  const [view, setView] = useState<View>({ name: 'requests' })
  const { visit, back } = useViewHistory(userId, view, setView)
  return (
    <>
      {view.name === 'requests' ? <Search /> : <p>Otra pantalla</p>}
      <button type="button" onClick={() => visit({ name: 'lookup' })}>Ir a otra</button>
      <button type="button" onClick={() => visit({ name: 'requests' })}>Abrir del menú</button>
      <button type="button" onClick={back}>Atrás</button>
    </>
  )
}
const who = person('WAREHOUSE')
const button = (name: string) => screen.getByRole('button', { name })
const search = () => screen.getByLabelText<HTMLInputElement>('Buscar')

describe('Volver con «Atrás»', () => {
  const start = async () => {
    const user = show(<Screens userId={who.id} />, who)
    await user.type(search(), 'T101')
    await user.click(button('Página 1'))
    await user.click(button('Ir a otra'))
    expect(screen.queryByLabelText('Buscar')).toBeNull()
    return user
  }

  it('conserva lo buscado y la página', async () => {
    const user = await start()
    await user.click(button('Atrás'))
    await waitFor(() => expect(search().value).toBe('T101'))
    expect(button('Página 2')).toBeTruthy()
  })

  it('abierta de nuevo desde el menú empieza limpia, y la anterior sigue como estaba', async () => {
    const user = await start()
    await user.click(button('Abrir del menú'))
    expect(search().value).toBe('')
    await user.click(button('Atrás'))
    await screen.findByText('Otra pantalla')
    await user.click(button('Atrás'))
    await waitFor(() => expect(search().value).toBe('T101'))
  })

  it('otra persona en la misma pestaña no hereda lo buscado', async () => {
    const user = await start()
    await user.click(button('Atrás'))
    await waitFor(() => expect(search().value).toBe('T101'))
    act(() => document.body.replaceChildren())
    show(<Screens userId="otra" />, { ...who, id: 'otra' })
    expect(search().value).toBe('')
  })
})
