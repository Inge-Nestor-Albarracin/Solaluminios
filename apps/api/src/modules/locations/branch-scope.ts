import type { Prisma } from '../../generated/prisma/client.js';
import type { PrismaService } from '../../infrastructure/database/prisma.service.js';
import type { Tx } from '../../shared/db.js';

// Profiles of a sale leave from a BRANCH (user, 16/12/2026,
// docs/bitacora.md#ordenes-y-reservas): every active warehouse and store of the
// branch, never its accessories warehouse. An order and its dispatches keep
// one «main» location of the branch (`inventoryLocationId`, as before); the
// stock, who prepares and who sees a dispatch are taken from the whole scope
// of that location. An accessories warehouse is its own scope.

type Client = Tx | PrismaService;

// Ids of the locations a profile order or dispatch of `locationId` may use.
export async function profileScope(client: Client, locationId: string): Promise<string[]> {
  const location = await client.inventoryLocation.findUnique({ where: { id: locationId }, select: { type: true, branchId: true } });
  if (!location) return [];
  if (location.type === 'ACCESSORY_WAREHOUSE') return [locationId];
  const rows = await client.inventoryLocation.findMany({
    where: { branchId: location.branchId, active: true, type: { not: 'ACCESSORY_WAREHOUSE' } },
    select: { id: true },
  });
  const ids = rows.map((row) => row.id);
  return ids.includes(locationId) ? ids : [locationId, ...ids];
}

// Filter for a location in the same scope as `locationId` (symmetric): the
// location itself or, for profiles, any non-accessories location of its
// branch.
export function sameScopeAs(locationId: string): Prisma.InventoryLocationWhereInput {
  return {
    OR: [
      { id: locationId },
      {
        type: { not: 'ACCESSORY_WAREHOUSE' },
        branch: { inventoryLocations: { some: { id: locationId, type: { not: 'ACCESSORY_WAREHOUSE' } } } },
      },
    ],
  };
}

export async function inSameScope(client: Client, a: string | null | undefined, b: string | null | undefined): Promise<boolean> {
  if (!a || !b) return false;
  if (a === b) return true;
  return (await client.inventoryLocation.count({ where: { AND: [{ id: a }, sameScopeAs(b)] } })) > 0;
}

// Main profile location of a branch: an active warehouse first, then an
// active store, by code. null when the branch has none.
export function mainProfileLocation(client: Client, branchId: string) {
  return client.inventoryLocation.findFirst({
    where: { branchId, active: true, type: { not: 'ACCESSORY_WAREHOUSE' } },
    orderBy: [{ type: 'asc' }, { code: 'asc' }, { id: 'asc' }],
    select: { id: true, name: true, branchId: true },
  });
}
