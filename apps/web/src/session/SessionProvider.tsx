import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ApiError, apiDownload, apiRequest, type RequestOptions } from '../api/client'
import type { LoginResponse, SessionUser } from '../api/types'
import { SessionContext, type SessionValue } from './session-context'
import { browserSessionStore, clearSession, readSession, saveSession, type StoredSession } from './storage'

type ActiveSession = StoredSession

const EXPIRED = 'Tu sesión venció o ya no está habilitada. Inicia sesión de nuevo.'
const TIMED_OUT = 'Tu sesión venció. Inicia sesión de nuevo.'

// The access token is kept in this tab's sessionStorage (session/storage.ts):
// a reload keeps the person signed in; closing the tab or the app, logging
// out or a rejected token ends the session. There is no refresh token: the
// session lasts the token's hour.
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

  useEffect(() => {
    if (!session) return
    const timer = window.setTimeout(() => logout(TIMED_OUT), Math.max(0, session.expiresAt - Date.now()))
    return () => window.clearTimeout(timer)
  }, [session, logout])

  const start = useCallback(
    (data: LoginResponse) => {
      const next = { token: data.access_token, user: data.user, expiresAt: Date.now() + data.expires_in * 1000 }
      saveSession(store, next)
      setSession(next)
      setNotice(null)
    },
    [store],
  )

  // A restored session carries the user as it was at login: ask the API who
  // it is now (role, cost access, location or a pending password change may
  // have changed; a deactivated user or a changed password gets 401). Without
  // a connection the stored session stays; the next requests decide.
  // The session in use when the answer arrives (it may have been replaced by
  // a logout or a new login meanwhile: then the answer is ignored).
  const live = useRef(session)
  useEffect(() => {
    live.current = session
  }, [session])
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

  const token = session?.token ?? null

  // The API ends the sessions issued before the change and returns a new one.
  const changePassword = useCallback(
    async (currentPassword: string, newPassword: string) => {
      if (!token) throw new ApiError(401, 'Debes iniciar sesión.')
      const { data } = await apiRequest<LoginResponse>('/auth/change-password', token, {
        method: 'POST',
        body: { currentPassword, newPassword },
      })
      start(data)
    },
    [token, start],
  )
  const request = useCallback(
    async <T,>(path: string, options?: RequestOptions) => {
      if (!token) throw new ApiError(401, 'Debes iniciar sesión.')
      try {
        return await apiRequest<T>(path, token, options)
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) logout(EXPIRED)
        throw error
      }
    },
    [token, logout],
  )

  const download = useCallback(
    async (path: string) => {
      if (!token) throw new ApiError(401, 'Debes iniciar sesión.')
      try {
        return await apiDownload(path, token)
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) logout(EXPIRED)
        throw error
      }
    },
    [token, logout],
  )

  const value = useMemo<SessionValue>(
    () => ({ user: session?.user ?? null, notice, login, changePassword, logout, request, download }),
    [session, notice, login, changePassword, logout, request, download],
  )

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>
}
