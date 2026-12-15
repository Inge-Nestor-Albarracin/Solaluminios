import type { View } from '../views/navigation'

// Views that a URL (?view=…, manifest shortcuts, a reload) or a notification
// may open. Anything else is ignored; the role checks of each view and of the
// API still apply after login.
export type LaunchView = Exclude<
  View['name'],
  'bundle' | 'quote' | 'order' | 'dispatch' | 'request' | 'requests' | 'billing' | 'basket' | 'basketNew' | 'voucher' | 'voucherNew' | 'return' | 'returnNew' | 'password' | 'packingList'
>

const ALLOWED = new Set<LaunchView>(['home', 'register', 'lookup', 'bulk', 'find', 'packingLists', 'bundles', 'summary', 'tasks', 'admin', 'receive', 'sales', 'dispatches', 'accessories', 'vouchers'])

export function parseView(value: unknown): LaunchView | null {
  return typeof value === 'string' && ALLOWED.has(value as LaunchView) ? (value as LaunchView) : null
}

// Read once at start-up, then removed from the address bar (a later reload
// or logout must not jump to it again).
let pending: LaunchView | null = null
if (typeof window !== 'undefined') {
  const url = new URL(window.location.href)
  pending = parseView(url.searchParams.get('view'))
  if (url.searchParams.has('view')) {
    url.searchParams.delete('view')
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`)
  }
}

const listeners = new Set<(view: LaunchView) => void>()

// Notification clicked while the app is open (message from the worker).
if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('message', (event: MessageEvent) => {
    const data = event.data as { type?: unknown; view?: unknown } | null
    if (data?.type !== 'open-view') return
    const view = parseView(data.view)
    if (!view) return
    if (listeners.size === 0) pending = view // logged out: open it after login
    for (const listener of listeners) listener(view)
  })
}

export function takeLaunchView(): LaunchView | null {
  const view = pending
  pending = null
  return view
}

// Last section opened in this tab, per user (sessionStorage), so a reload
// stays where the person was instead of going back to Inicio. Details
// (a bundle, a quote…) are not launch views: the section that holds them is
// kept. Another user in the same tab never inherits it.
const LAST_VIEW_KEY = 'solaluminios.view.v1'

export function rememberView(userId: string, name: string) {
  const view = parseView(name)
  if (!view || !userId) return
  try {
    window.sessionStorage.setItem(LAST_VIEW_KEY, JSON.stringify({ userId, view }))
  } catch {
    // Without storage a reload simply opens Inicio.
  }
}

export function lastView(userId: string): LaunchView | null {
  try {
    const data = JSON.parse(window.sessionStorage.getItem(LAST_VIEW_KEY) ?? 'null') as { userId?: unknown; view?: unknown } | null
    return data?.userId === userId ? parseView(data.view) : null
  } catch {
    return null
  }
}

export function forgetView() {
  try {
    window.sessionStorage.removeItem(LAST_VIEW_KEY)
  } catch {
    // Nothing stored.
  }
}

export function onOpenView(listener: (view: LaunchView) => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
