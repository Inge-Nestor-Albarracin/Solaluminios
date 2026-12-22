import { screen, waitFor } from '@testing-library/react'
import { expect, it } from 'vitest'
import { UsersAdmin } from '../src/components/admin/UsersAdmin'
import type { UserRole } from '../src/api/types'
import { fakeApi, person, show } from './support'

const account = (id: string, name: string, role: UserRole) => ({
  id, name, username: id, email: null, role, active: true, defaultInventoryLocationId: null, mustChangePassword: false, costAccess: false, accessoryAccess: false,
  passwordChangedAt: null, lastLoginAt: null, createdAt: '2026-12-01T15:00:00.000Z',
})

it('el rol retirado se muestra a quien lo tiene y no se ofrece a nadie más', async () => {
  fakeApi({ 'GET /users': [account('u-1', 'Li', 'CHINA_OPERATOR'), account('u-2', 'Ana', 'SALES')], 'GET /locations/inventory-locations': [], 'GET /users/login-events': { items: [], page: 1, pageSize: 20, total: 0, totalPages: 1 } })
  show(<UsersAdmin />, person('ADMIN', { costAccess: true }))
  const retired = await screen.findByLabelText<HTMLSelectElement>('Rol de Li')
  await waitFor(() => expect(retired.selectedOptions[0].text).toBe('Operador China'))
  const names = [...screen.getByLabelText<HTMLSelectElement>('Rol de Ana').options].map((option) => option.text)
  expect(names).toContain('Bodega')
  expect(names).not.toContain('Operador China')
})
