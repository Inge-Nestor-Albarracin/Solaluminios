import type { SafeUser } from './auth.types.js';

export const COST_ACCESS_MESSAGE = 'Solo la administración con acceso a costos y precios puede hacer esto';

// The owner: an administrator who sees purchase values and the enabled sale
// prices with their margins, authorises manual prices and manages the
// administrator accounts. An ADMIN without it is a limited administrator.
export function hasCostAccess(user: Pick<SafeUser, 'role' | 'costAccess'>) {
  return user.role === 'ADMIN' && user.costAccess;
}
