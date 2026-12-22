import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react'
import type { View } from '../views/navigation'

// Pages visited, kept in the browser history (user, 22/12/2026): the «Atrás»
// button, the browser's one and the phone's back gesture all return to the
// previous page. `depth` 0 is the first page of the app in this tab.
interface Entry {
  app: 'solaluminios'
  userId: string
  depth: number
  view: View
}

function entryOf(state: unknown, userId: string): Entry | null {
  const entry = state as Partial<Entry> | null
  // Another user of the same tab never inherits the pages of the previous one.
  if (entry?.app !== 'solaluminios' || entry.userId !== userId || !entry.view || typeof entry.depth !== 'number') return null
  return entry as Entry
}

// A saved form gives way to what it created: going back must not reopen the
// empty form.
const CREATES: Partial<Record<View['name'], View['name']>> = {
  quote: 'quote',
  request: 'request',
  basketNew: 'basket',
  voucherNew: 'voucher',
  returnNew: 'return',
}
function replaces(from: View, to: View) {
  const isForm = !('id' in from && from.id)
  return isForm && CREATES[from.name] === to.name && 'id' in to && !!to.id
}

export function useViewHistory(userId: string, view: View, show: (view: View) => void) {
  const [depth, setDepth] = useState(() => entryOf(window.history.state, userId)?.depth ?? 0)
  const current = useRef({ view, depth })
  // A second click while the browser is going back would skip a page.
  const leaving = useRef(false)

  const store = useCallback(
    (next: View, nextDepth: number, how: 'push' | 'replace') => {
      const entry: Entry = { app: 'solaluminios', userId, depth: nextDepth, view: next }
      if (how === 'push') window.history.pushState(entry, '')
      else window.history.replaceState(entry, '')
      current.current = { view: next, depth: nextDepth }
      setDepth(nextDepth)
    },
    [userId],
  )

  // The page on screen at start-up (Inicio, a shortcut or, after a reload,
  // the last section) takes the place of the current entry.
  useEffect(() => store(current.current.view, current.current.depth, 'replace'), [store])

  const onPop = useEffectEvent((state: unknown) => {
    leaving.current = false
    const entry = entryOf(state, userId)
    if (!entry) {
      store({ name: 'home' }, 0, 'replace')
      show({ name: 'home' })
      return
    }
    current.current = { view: entry.view, depth: entry.depth }
    setDepth(entry.depth)
    show(entry.view)
  })
  useEffect(() => {
    const listener = (event: PopStateEvent) => onPop(event.state)
    window.addEventListener('popstate', listener)
    return () => window.removeEventListener('popstate', listener)
  }, [])

  // A page opened from the menu, a list or a notification.
  const visit = (next: View) => {
    leaving.current = false
    const { view: from, depth: at } = current.current
    const same = JSON.stringify(from) === JSON.stringify(next)
    if (same || replaces(from, next)) store(next, at, 'replace')
    else store(next, at + 1, 'push')
    show(next)
  }

  // Without a previous page (opened from a shortcut), back is Inicio.
  const back = () => {
    if (leaving.current) return
    if (depth > 0) {
      leaving.current = true
      window.history.back()
      return
    }
    store({ name: 'home' }, 0, 'replace')
    show({ name: 'home' })
  }

  return { visit, back }
}
