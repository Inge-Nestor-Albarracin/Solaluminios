import { createContext, useContext } from 'react'
import type { RequestOptions } from '../api/client'
import type { SessionUser, UserRole } from '../api/types'

export interface SessionValue {
  user: SessionUser | null
  notice: string | null
  // By user name («pedro.alvarez»); an e-mail is still accepted.
  login: (username: string, password: string) => Promise<void>
  // Own password; the new session replaces the current one.
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>
  logout: (notice?: string) => void
  request: <T>(path: string, options?: RequestOptions) => Promise<{ status: number; data: T }>
  download: (path: string) => Promise<{ blob: Blob; filename: string | null }>
}

export const SessionContext = createContext<SessionValue | null>(null)

export function useSession(): SessionValue {
  const value = useContext(SessionContext)
  if (!value) throw new Error('useSession debe usarse dentro de SessionProvider')
  return value
}

// UI hints only: the API remains the authority on permissions.
export const canOperate = (role: UserRole | undefined) => role === 'ADMIN' || role === 'WAREHOUSE'
export const canAdjust = (role: UserRole | undefined) => role === 'ADMIN'
// Accesorios sells too: its counter sales (accessories only).
export const canSell = (role: UserRole | undefined) => role === 'ADMIN' || role === 'SALES' || role === 'ACCESSORIES'
export const canDispatch = (role: UserRole | undefined) => role === 'ADMIN' || role === 'SALES' || role === 'WAREHOUSE' || role === 'ACCESSORIES'
// Accessories warehouse: the ACCESSORIES role and «Ventas y accesorios».
export const operatesAccessories = (user: Pick<SessionUser, 'role' | 'accessoryAccess'> | null | undefined) =>
  user?.role === 'ACCESSORIES' || (user?.role === 'SALES' && user.accessoryAccess === true)
// The owner: an administrator with access to costs and margins.
export const hasCostAccess = (user: Pick<SessionUser, 'role' | 'costAccess'> | null | undefined) => user?.role === 'ADMIN' && user.costAccess === true

export const ROLE_LABELS: Record<UserRole, string> = {
  ADMIN: 'Administrador',
  WAREHOUSE: 'Bodega',
  SALES: 'Ventas',
  READ_ONLY: 'Solo consulta',
  CHINA_OPERATOR: 'Operador China',
  BILLING: 'Facturación',
  ACCESSORIES: 'Accesorios',
}

// The role as people name it: a seller with access to accessories is
// «Ventas y accesorios».
export const roleLabel = (user: Pick<SessionUser, 'role' | 'accessoryAccess'>) =>
  user.role === 'SALES' && user.accessoryAccess ? 'Ventas y accesorios' : ROLE_LABELS[user.role]
