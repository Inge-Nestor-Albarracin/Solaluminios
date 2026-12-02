import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../../infrastructure/database/prisma.service.js';
import type { Tx } from '../../shared/db.js';

// Racks (burros) are no longer chosen nor shown (docs/pasillos-sin-burros.md):
// people choose the aisle and the bundle goes to the aisle's hidden rack, its
// first active one (rack 1, created if the aisle has none). Movements and
// bundles keep their rack, so history and dispatches need no change.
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

// Fills `rackId` from `aisleId` (the screens send the aisle only). A request
// with its rack (older screens, scripts) is kept as it is.
export async function withAisleRack<T extends { aisleId?: string; rackId?: string }>(client: Tx | PrismaService, dto: T): Promise<T> {
  if (dto.aisleId && !dto.rackId) dto.rackId = await aisleRack(client, dto.aisleId);
  return dto;
}
