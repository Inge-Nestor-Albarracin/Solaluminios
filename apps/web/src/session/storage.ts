import type { SessionUser } from '../api/types'

// The signed-in session of THIS browser tab, kept in sessionStorage so a
// reload (F5, an app update) does not sign the person out. Closing the tab
// or the installed app ends it, as before; logout and a rejected token
// (401) remove it. The API still checks the token, the user's state and the
// password change on every request: what is stored here is only a cache.

export interface StoredSession {
  token: string
  user: SessionUser
  // Epoch ms when the token expires (the API's 1 h).
  expiresAt: number
}

// Minimal Storage surface (sessionStorage, or a stand-in in tests).
export type SessionStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

export const SESSION_KEY = 'solaluminios.session.v1'
// A token about to expire is not restored: it would fail right away.
const MIN_LEFT_MS = 15_000

export type Restored = { session: StoredSession; expired: false } | { session: null; expired: boolean }

function isUser(value: unknown): value is SessionUser {
  const user = value as Partial<SessionUser> | null
  return (
    typeof user === 'object' &&
    user !== null &&
    typeof user.id === 'string' &&
    typeof user.name === 'string' &&
    typeof user.username === 'string' &&
    typeof user.role === 'string' &&
    typeof user.mustChangePassword === 'boolean'
  )
}

// The stored session, if it is well formed and still valid. A damaged or
// expired entry is removed; `expired` says whether to tell the person.
export function readSession(store: SessionStore | null, now = Date.now()): Restored {
  if (!store) return { session: null, expired: false }
  let raw: string | null
  try {
    raw = store.getItem(SESSION_KEY)
  } catch {
    return { session: null, expired: false }
  }
  if (!raw) return { session: null, expired: false }
  let data: Partial<StoredSession> | null = null
  try {
    data = JSON.parse(raw) as Partial<StoredSession>
  } catch {
    data = null
  }
  const valid = data !== null && typeof data === 'object' && typeof data.token === 'string' && data.token.length > 0 && typeof data.expiresAt === 'number' && isUser(data.user)
  if (!valid) {
    clearSession(store)
    return { session: null, expired: false }
  }
  if (data!.expiresAt! - now < MIN_LEFT_MS) {
    clearSession(store)
    return { session: null, expired: true }
  }
  return { session: { token: data!.token!, user: data!.user!, expiresAt: data!.expiresAt! }, expired: false }
}

// Never throws: without storage (private mode, blocked) the session simply
// lives in memory and a reload asks to sign in again.
export function saveSession(store: SessionStore | null, session: StoredSession): boolean {
  if (!store) return false
  try {
    store.setItem(SESSION_KEY, JSON.stringify(session))
    return true
  } catch {
    return false
  }
}

export function clearSession(store: SessionStore | null): void {
  try {
    store?.removeItem(SESSION_KEY)
  } catch {
    // Nothing else to do: the entry could not be read either.
  }
}

// The browser's sessionStorage, or null where it is not available.
export function browserSessionStore(): SessionStore | null {
  try {
    return typeof window !== 'undefined' ? window.sessionStorage : null
  } catch {
    return null
  }
}
