import { Injectable } from '@nestjs/common';
import type { InventoryLocationType, MaterialOrigin, Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import type { Tx } from '../../shared/db.js';

// What an order line requires from a bundle. The origin and the supplier are
// restrictions only when the line names them: since 16/12/2026 sales lines
// have no origin (any origin serves); older lines keep theirs.
export interface MaterialRequirement {
  referenceId: string;
  finishId: string;
  origin: MaterialOrigin | null;
  supplierId: string | null;
}

export interface Allocation {
  bundleId: string;
  quantity: number;
}

interface StockTotals {
  bundles: number;
  physical: number;
  reserved: number;
  available: number;
}

// Stock of one provenance (origin + supplier), in total and per location.
export interface AvailabilityGroup extends StockTotals {
  origin: MaterialOrigin | 'UNKNOWN';
  supplier: { id: string; code: string; name: string } | null;
  // Each location with its branch: a profile order takes stock from the
  // whole branch (docs/ventas-por-sucursal.md).
  locations: (StockTotals & { id: string; name: string; type: InventoryLocationType; branch: { id: string; name: string } })[];
}

// Eligible stock: same reference and finish, with a lot (of the required
// origin and supplier, when the line requires them), in the given locations
// (the branch scope of a profile order, locations/branch-scope.ts), with
// profiles. Bundles without a lot (origin unknown) are never eligible.
export function eligibleWhere(requirement: MaterialRequirement, locationIds: string[]): Prisma.BundleWhereInput {
  return {
    referenceId: requirement.referenceId,
    finishId: requirement.finishId,
    inventoryLocationId: { in: locationIds },
    quantity: { gt: 0 },
    lotId: { not: null },
    ...(requirement.origin || requirement.supplierId
      ? {
          lot: {
            ...(requirement.origin ? { origin: requirement.origin } : {}),
            ...(requirement.supplierId ? { supplierId: requirement.supplierId } : {}),
          },
        }
      : {}),
  };
}

// Order in which eligible stock is used: LOOSE profiles first (opened
// bundles, oldest opening first), then closed bundles FIFO. Using the loose
// profiles that already exist avoids opening another bundle. Stock WITHOUT a
// chip goes last (user, 16/12/2026: sell first what has a chip).
export const USE_ORDER: Prisma.BundleOrderByWithRelationInput[] = [
  { chipless: 'asc' },
  { openedAt: { sort: 'asc', nulls: 'last' } },
  { createdAt: 'asc' },
  { id: 'asc' },
];

// Reservations of bundles for sales order lines.
//
// Physical stock and commitments are kept apart: a reservation never changes
// the bundle quantity. available(bundle) = quantity − ACTIVE reservations.
// Callers lock the bundle rows (lockBundles) in id order inside their
// transaction before reading availability, so two orders can never commit
// the same profiles; a deferred trigger re-checks it at commit time.
@Injectable()
export class ReservationsService {
  constructor(private readonly prisma: PrismaService) {}

  async lockBundles(tx: Tx, ids: string[]) {
    const sorted = [...new Set(ids)].sort();
    if (sorted.length === 0) return;
    await tx.$queryRaw`SELECT id FROM "bundles" WHERE id = ANY(${sorted}::text[]) ORDER BY id FOR UPDATE`;
  }

  async candidateIds(tx: Tx, requirement: MaterialRequirement, locationIds: string[]): Promise<string[]> {
    const rows = await tx.bundle.findMany({ where: eligibleWhere(requirement, locationIds), select: { id: true } });
    return rows.map((row) => row.id);
  }

  // Active reservations per bundle (call after locking).
  async reservedByBundle(tx: Tx, bundleIds: string[]): Promise<Map<string, number>> {
    if (bundleIds.length === 0) return new Map();
    const groups = await tx.stockReservation.groupBy({
      by: ['bundleId'],
      where: { bundleId: { in: bundleIds }, status: 'ACTIVE' },
      _sum: { quantity: true },
    });
    return new Map(groups.map((group) => [group.bundleId, group._sum.quantity ?? 0]));
  }

  // Plan over locked candidates in USE_ORDER (loose first). `taken` holds
  // quantities planned in the same transaction for other lines. `locked`
  // limits the plan to the bundles the caller locked: one that became
  // eligible after the lock (new entry, transfer, classification) is not
  // locked, so it is left for the next confirmation instead of being used.
  async plan(
    tx: Tx,
    requirement: MaterialRequirement,
    locationIds: string[],
    quantity: number,
    taken: Map<string, number> = new Map(),
    locked?: ReadonlySet<string>,
  ): Promise<{ allocations: Allocation[]; shortage: number; available: number }> {
    const bundles = await tx.bundle.findMany({
      where: { ...eligibleWhere(requirement, locationIds), ...(locked ? { id: { in: [...locked] } } : {}) },
      select: { id: true, quantity: true },
      orderBy: USE_ORDER,
    });
    const reserved = await this.reservedByBundle(tx, bundles.map((bundle) => bundle.id));
    const allocations: Allocation[] = [];
    let remaining = quantity;
    let available = 0;
    for (const bundle of bundles) {
      const free = bundle.quantity - (reserved.get(bundle.id) ?? 0) - (taken.get(bundle.id) ?? 0);
      if (free <= 0) continue;
      available += free;
      if (remaining === 0) continue;
      const use = Math.min(free, remaining);
      allocations.push({ bundleId: bundle.id, quantity: use });
      remaining -= use;
    }
    return { allocations, shortage: remaining, available };
  }

  // Availability summary by provenance for quoting and order screens
  // (no costs). Unknown-origin stock is shown separately and never counts
  // as China or National. Each group is also broken down by location (with
  // its branch): a profile order reserves in ONE branch, so a seller must see
  // where the profiles are (e.g. 18 in another branch are not available).
  async availability(referenceId: string, finishId: string, inventoryLocationId?: string) {
    const bundles = await this.prisma.bundle.findMany({
      where: { referenceId, finishId, quantity: { gt: 0 }, ...(inventoryLocationId ? { inventoryLocationId } : {}) },
      select: {
        id: true,
        quantity: true,
        inventoryLocation: { select: { id: true, name: true, type: true, branch: { select: { id: true, name: true } } } },
        lot: { select: { origin: true, supplier: { select: { id: true, code: true, name: true } } } },
      },
    });
    const reserved = await this.reservedByBundle(this.prisma, bundles.map((bundle) => bundle.id));
    const groups = new Map<string, AvailabilityGroup>();
    for (const bundle of bundles) {
      const origin = bundle.lot?.origin ?? 'UNKNOWN';
      const supplier = bundle.lot?.supplier ?? null;
      const key = `${origin}|${supplier?.id ?? ''}`;
      const group = groups.get(key) ?? { origin, supplier, bundles: 0, physical: 0, reserved: 0, available: 0, locations: [] };
      const held = reserved.get(bundle.id) ?? 0;
      let place = group.locations.find((location) => location.id === bundle.inventoryLocation.id);
      if (!place) {
        place = { ...bundle.inventoryLocation, bundles: 0, physical: 0, reserved: 0, available: 0 };
        group.locations.push(place);
      }
      for (const totals of [group, place]) {
        totals.bundles += 1;
        totals.physical += bundle.quantity;
        totals.reserved += held;
        totals.available += bundle.quantity - held;
      }
      groups.set(key, group);
    }
    for (const group of groups.values()) group.locations.sort((a, b) => b.available - a.available || a.name.localeCompare(b.name));
    return [...groups.values()].sort((a, b) => a.origin.localeCompare(b.origin) || (a.supplier?.name ?? '').localeCompare(b.supplier?.name ?? ''));
  }
}
