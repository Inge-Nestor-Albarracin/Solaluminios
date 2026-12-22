import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactElement } from 'react'
import { onTestFinished, expect, vi } from 'vitest'
import { apiRequest } from '../src/api/client'
import type { SessionUser, UserRole } from '../src/api/types'
import { SessionContext, type SessionValue } from '../src/session/session-context'

// Fake API behind the REAL client (src/api/client.ts), so the messages and the
// «no answer» cases are the ones people see. A path nobody declared fails the
// test: a screen never calls something the test does not know about.

interface Call {
  route: string
  query: URLSearchParams
  body: any
}
type Handler = (call: Call) => unknown

export class Refusal {
  readonly status: number
  readonly message: string
  constructor(status: number, message: string) {
    this.status = status
    this.message = message
  }
}
// The connection was lost: the server may or may not have done it.
export const LOST = Symbol('lost answer')

export function fakeApi(routes: Record<string, unknown>) {
  const table = new Map(Object.entries(routes))
  const calls: Call[] = []
  const unknown: string[] = []
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const { pathname, searchParams } = new URL(url)
    const route = `${init.method ?? 'GET'} ${pathname}`
    if (pathname === '/') return new Response('{}') // Connectivity probe.
    const call = { route, query: searchParams, body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined }
    calls.push(call)
    if (!table.has(route)) {
      unknown.push(route)
      return new Response(JSON.stringify({ message: `Ruta sin declarar: ${route}` }), { status: 404 })
    }
    const entry = table.get(route)
    const answer = typeof entry === 'function' ? await (entry as Handler)(call) : entry
    if (answer === LOST) throw new TypeError('Failed to fetch')
    if (answer instanceof Refusal) return new Response(JSON.stringify({ message: answer.message }), { status: answer.status })
    return new Response(JSON.stringify(answer ?? null))
  })
  onTestFinished(() => expect(unknown).toEqual([]))
  return {
    set: (route: string, answer: unknown) => void table.set(route, answer),
    // Bodies sent to a route, in order.
    sent: (route: string): any[] => calls.filter((call) => call.route === route).map((call) => call.body),
  }
}

// Answers in order; the last one repeats.
export const inOrder = (...answers: unknown[]): Handler => {
  let index = 0
  return (call) => {
    const answer = answers[Math.min(index++, answers.length - 1)]
    return typeof answer === 'function' ? (answer as Handler)(call) : answer
  }
}

export const person = (role: UserRole, extra: Partial<SessionUser> = {}): SessionUser => ({
  id: `user-${role}`,
  name: `Persona ${role}`,
  username: role.toLowerCase(),
  email: null,
  role,
  active: true,
  defaultInventoryLocationId: null,
  mustChangePassword: false,
  costAccess: false,
  accessoryAccess: false,
  ...extra,
})

export function show(view: ReactElement, user: SessionUser) {
  const session: SessionValue = {
    user,
    notice: null,
    login: vi.fn(),
    changePassword: vi.fn(),
    logout: vi.fn(),
    request: (path, options) => apiRequest(path, 'prueba', options),
    download: vi.fn(),
  }
  render(<SessionContext.Provider value={session}>{view}</SessionContext.Provider>)
  return userEvent.setup()
}

// Types in the reference box of a line and picks what the list shows.
export async function chooseReference(user: ReturnType<typeof userEvent.setup>, text = 'S100', inside: Pick<typeof screen, 'getByRole'> = screen) {
  const box = () => inside.getByRole('combobox', { name: 'Referencia' })
  await waitFor(() => expect((box() as HTMLInputElement).disabled).toBe(false))
  await user.type(box(), text)
  await user.click(within(inside.getByRole('listbox', { name: 'Referencia' })).getAllByRole('option')[0])
}

// Text as read on screen: money uses non-breaking spaces.
export const textOf = (element: Element | null) => (element?.textContent ?? '').replace(/\s+/g, ' ')

export const family = { id: 'fam-1', code: '744', name: 'Kimbaya', kind: 'PROFILE' as const, active: true }
export const reference = { id: 'ref-1', code: 'S100', description: 'Jamba', active: true, familyId: 'fam-1', familyHint: null }
export const finish = { id: 'fin-1', code: 'BL', description: 'Blanco', active: true }
export const catalogRoutes = {
  'GET /catalog/families': [family],
  'GET /catalog/references': [reference],
  'GET /catalog/finishes': [finish],
}
