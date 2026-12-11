import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ApiError, apiDownload, apiRequest, type RequestOptions } from '../api/client'
import type { LoginResponse, SessionUser } from '../api/types'
import { SessionContext, type SessionValue } from './session-context'
import { browserSessionStore, clearSession, readSession, saveSession, type StoredSession } from './storage'

type ActiveSession = StoredSession

const EXPIRED = 'Tu sesión venció o ya no está habilitada. Inicia sesión de nuevo.'
const TIMED_OUT = 'Tu sesión venció. Inicia sesión de nuevo.'
// How often the token of an open session is renewed.
const RENEW_EVERY_MS = 60 * 60 * 1000

// The access token is kept in this tab's sessionStorage (session/storage.ts):
// a reload keeps the person signed in; closing the tab or the app, logging
// out or a rejected token (deactivated user, changed password) ends the
// session. There is no logout by time (user, 11/12/2026): while the app is
// open the token is renewed (POST /auth/refresh) every hour and when the app
// comes back to the screen, so it never reaches its 30 days.
export function SessionProvider({ children }: { children: ReactNode }) {
  const store = useMemo(() => browserSessionStore(), [])
  // Read once, before the first render: no flash of the login screen.
  const [restored] = useState(() => readSession(store))
  const [session, setSession] = useState<ActiveSession | null>(restored.session)
  const [notice, setNotice] = useState<string | null>(restored.expired ? TIMED_OUT : null)

  const logout = useCallback(
    (message?: string) => {
      clearSession(store)
      setSession(null)
      setNotice(message ?? null)
    },
    [store],
  )

  const start = useCallback(
    (data: LoginResponse) => {
      const next = { token: data.access_token, user: data.user, expiresAt: Date.now() + data.expires_in * 1000 }
      saveSession(store, next)
      setSession(next)
      setNotice(null)
    },
    [store],
  )

  // The session in use when an answer arrives (it may have been replaced by
  // a logout or a new login meanwhile: then the answer is ignored).
  // Updated before the screens' own effects run (layout effect), so their
  // first requests already use the current token.
  const live = useRef(session)
  useLayoutEffect(() => {
    live.current = session
  }, [session])

  // Renewal: a new token for the session in use. Without a connection it is
  // tried again later; a rejected token (401) ends the session.
  const signedIn = session !== null
  const renewedAt = useRef(0)
  useEffect(() => {
    if (!signedIn) return
    const renew = () => {
      const token = live.current?.token
      if (!token) return
      renewedAt.current = Date.now()
      void apiRequest<LoginResponse>('/auth/refresh', token, { method: 'POST' })
        .then(({ data }) => {
          if (live.current?.token !== token) return
          const next = { token: data.access_token, user: data.user, expiresAt: Date.now() + data.expires_in * 1000 }
          saveSession(store, next)
          setSession(next)
        })
        .catch((error: unknown) => {
          if (error instanceof ApiError && error.status === 401 && live.current?.token === token) logout(EXPIRED)
        })
    }
    // A session restored after a reload is renewed at once; a new login
    // brings a fresh token.
    if (renewedAt.current === 0 && restored.session?.token === live.current?.token) renew()
    else renewedAt.current = Date.now()
    const timer = window.setInterval(renew, RENEW_EVERY_MS)
    const onVisible = () => {
      if (document.visibilityState === 'visible' && Date.now() - renewedAt.current >= RENEW_EVERY_MS) renew()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [signedIn, restored, store, logout])

  // A restored session carries the user as it was at login: ask the API who
  // it is now (role, cost access, location or a pending password change may
  // have changed; a deactivated user or a changed password gets 401). Without
  // a connection the stored session stays; the next requests decide.
  const checked = useRef(false)
  useEffect(() => {
    if (checked.current || !restored.session) return
    checked.current = true
    const { token } = restored.session
    void apiRequest<SessionUser>('/auth/me', token)
      .then(({ data }) => {
        const current = live.current
        if (current?.token !== token) return
        const next = { ...current, user: data }
        saveSession(store, next)
        setSession(next)
      })
      .catch((error: unknown) => {
        if (error instanceof ApiError && error.status === 401 && live.current?.token === token) logout(EXPIRED)
      })
  }, [restored, store, logout])

  const login = useCallback(
    async (username: string, password: string) => {
      const { data } = await apiRequest<LoginResponse>('/auth/login', null, {
        method: 'POST',
        body: { username, password },
      })
      start(data)
    },
    [start],
  )

  // The API ends the sessions issued before the change and returns a new one.
  const changePassword = useCallback(
    async (currentPassword: string, newPassword: string) => {
      const token = live.current?.token
      if (!token) throw new ApiError(401, 'Debes iniciar sesión.')
      const { data } = await apiRequest<LoginResponse>('/auth/change-password', token, {
        method: 'POST',
        body: { currentPassword, newPassword },
      })
      start(data)
    },
    [start],
  )
  // The token is read when each request is made: renewing it does not change
  // these functions, so the screens do not load again every hour.
  const request = useCallback(
    async <T,>(path: string, options?: RequestOptions) => {
      const token = live.current?.token
      if (!token) throw new ApiError(401, 'Debes iniciar sesión.')
      try {
        return await apiRequest<T>(path, token, options)
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) logout(EXPIRED)
        throw error
      }
    },
    [signedIn, logout], // eslint-disable-line react-hooks/exhaustive-deps
  )

  const download = useCallback(
    async (path: string) => {
      const token = live.current?.token
      if (!token) throw new ApiError(401, 'Debes iniciar sesión.')
      try {
        return await apiDownload(path, token)
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) logout(EXPIRED)
        throw error
      }
    },
    [signedIn, logout], // eslint-disable-line react-hooks/exhaustive-deps
  )

  const value = useMemo<SessionValue>(
    () => ({ user: session?.user ?? null, notice, login, changePassword, logout, request, download }),
    [session, notice, login, changePassword, logout, request, download],
  )

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>
}
