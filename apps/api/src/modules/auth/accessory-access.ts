import type { SafeUser } from './auth.types.js';

// Who operates the accessories warehouse (baskets, entries, accessory
// purchases and dispatches): the ACCESSORIES role and the «Ventas y
// accesorios» sellers (SALES with accessoryAccess). Routes naming
// ACCESSORIES admit both (RolesGuard).
export function operatesAccessories(user: Pick<SafeUser, 'role' | 'accessoryAccess'>) {
  return user.role === 'ACCESSORIES' || (user.role === 'SALES' && user.accessoryAccess);
}
