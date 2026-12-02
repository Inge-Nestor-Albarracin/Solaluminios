import { BadRequestException } from '@nestjs/common';
import type { PrismaService } from '../../infrastructure/database/prisma.service.js';
import type { Tx } from '../../shared/db.js';
import { operatesAccessories } from '../auth/accessory-access.js';
import type { SafeUser } from '../auth/auth.types.js';

type Client = Tx | PrismaService;

export function noWarehouse() {
  return new BadRequestException('No tienes asignada una bodega de accesorios activa: pídele al administrador que te la asigne en Usuarios');
}

async function isActiveAccessoryWarehouse(client: Client, id: string) {
  const location = await client.inventoryLocation.findUnique({
    where: { id },
    select: { type: true, active: true, branch: { select: { active: true } } },
  });
  return !!location && location.type === 'ACCESSORY_WAREHOUSE' && location.active && location.branch.active;
}

// The only active accessories warehouse (today there is one, at the 139).
export async function soleAccessoryWarehouse(client: Client) {
  const all = await client.inventoryLocation.findMany({
    where: { type: 'ACCESSORY_WAREHOUSE', active: true, branch: { active: true } },
    select: { id: true },
    take: 2,
  });
  if (all.length === 1) return all[0].id;
  throw new BadRequestException(
    all.length === 0 ? 'No hay ninguna bodega de accesorios activa' : 'Hay varias bodegas de accesorios activas: asigna la que corresponde en Usuarios',
  );
}

// The accessories warehouse a non-ADMIN operator works in: the one assigned
// to them. A «Ventas y accesorios» seller usually has a sales location
// assigned, so without an accessories warehouse of their own they use the
// only active one.
export async function accessoryWarehouseOf(client: Client, user: SafeUser) {
  if (user.defaultInventoryLocationId && (await isActiveAccessoryWarehouse(client, user.defaultInventoryLocationId))) {
    return user.defaultInventoryLocationId;
  }
  if (user.role === 'ACCESSORIES') throw noWarehouse();
  return soleAccessoryWarehouse(client);
}

// Where the accessories of a sale are reserved and leave: the warehouse of an
// accessories operator (counter sale), otherwise the only active one.
export async function saleAccessoryWarehouse(client: Client, user: SafeUser) {
  return operatesAccessories(user) ? accessoryWarehouseOf(client, user) : soleAccessoryWarehouse(client);
}
