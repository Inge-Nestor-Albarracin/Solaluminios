import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../../infrastructure/database/prisma.service.js';
import type { Tx } from '../../shared/db.js';

// Every aisle has racks (burros) 1 to 12 (user, 11/12/2026). The mass
// registration of serialized chips and the transfers choose the rack
// (14/12/2026).
export const RACKS_PER_AISLE = 12;

// «Por ubicar» (user, 14/12/2026; docs/bitacora.md#pasillos-y-almacen): aisle 0 with
// its only rack 0 in every warehouse, for bundles whose place is not known
// yet (the 3rd floor is too high to read the chips). Later they are
// transferred to their real aisle and rack. Number 0 is reserved: the API
// creates aisles and racks from 1.
export const UNLOCATED = 0;

// «Pasillo 3» or «Por ubicar», for messages.
export const aisleLabel = (number: number) => (number === UNLOCATED ? 'Almacén' : `Pasillo ${number}`);

// The other screens choose only the aisle (docs/bitacora.md#pasillos-y-almacen): the
// bundle goes to the aisle's first active rack (rack 1, created if the aisle
// has none). Movements and bundles keep their rack, so history and dispatches
// need no change.
export async function aisleRack(client: Tx | PrismaService, aisleId: string) {
  const aisle = await client.aisle.findUnique({ where: { id: aisleId }, select: { active: true } });
  if (!aisle) throw new NotFoundException('El pasillo no existe');
  if (!aisle.active) throw new BadRequestException('El pasillo está inactivo');
  const rack = await client.rack.findFirst({ where: { aisleId, active: true }, orderBy: { number: 'asc' }, select: { id: true } });
  if (rack) return rack.id;
  const created = await client.rack.upsert({
    where: { aisleId_number: { aisleId, number: 1 } },
    update: { active: true },
    create: { aisleId, number: 1 },
    select: { id: true },
  });
  return created.id;
}

// The rack chosen in an aisle: it must be active and belong to that aisle.
export async function rackOfAisle(client: Tx | PrismaService, aisleId: string, rackId: string) {
  const rack = await client.rack.findUnique({ where: { id: rackId }, select: { id: true, active: true, aisleId: true } });
  if (!rack || rack.aisleId !== aisleId) throw new BadRequestException('El burro no es de ese pasillo');
  if (!rack.active) throw new BadRequestException('El burro está inactivo');
  return rack.id;
}

// Fills `rackId` from `aisleId` (the screens send the aisle only). A request
// with its rack (older screens, scripts) keeps it; with both, the rack must
// be of that aisle.
export async function withAisleRack<T extends { aisleId?: string; rackId?: string }>(client: Tx | PrismaService, dto: T): Promise<T> {
  if (dto.aisleId) dto.rackId = await (dto.rackId ? rackOfAisle(client, dto.aisleId, dto.rackId) : aisleRack(client, dto.aisleId));
  return dto;
}

// Transfers to a warehouse choose the rack too (user, 14/12/2026: inventory
// counts go by rack): the aisle alone is refused instead of silently going
// to rack 1. A request with the rack only (scripts) is kept.
export async function withTransferRack<T extends { aisleId?: string; rackId?: string }>(client: Tx | PrismaService, dto: T): Promise<T> {
  if (dto.aisleId && !dto.rackId) throw new BadRequestException('Elige el burro del pasillo destino');
  return withAisleRack(client, dto);
}
