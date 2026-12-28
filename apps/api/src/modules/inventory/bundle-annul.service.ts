import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { InventoryMovementType } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { RetryableException } from '../../infrastructure/http/retryable.js';
import { audit, type Tx } from '../../shared/db.js';
import type { SafeUser } from '../auth/auth.types.js';
import type { BundleAnnulDto } from './dto/bundle-operation.dto.js';
import { isLockTimeout, LOCK_TIMEOUT } from './inventory-operations.service.js';

export const BUNDLE_ANNULLED = 'BUNDLE_REGISTRATION_ANNULLED';

const REGISTRATIONS: InventoryMovementType[] = ['INITIAL_STOCK', 'ENTRY'];

const MOVEMENT_LABEL: Record<InventoryMovementType, string> = {
  INITIAL_STOCK: 'inventario inicial',
  ENTRY: 'entrada',
  EXIT: 'salida',
  TRANSFER: 'traslado',
  ADJUSTMENT_IN: 'ajuste',
  ADJUSTMENT_OUT: 'ajuste',
  OPENING: 'apertura',
  RETURN: 'devolución',
};

const annulInclude = {
  reference: { select: { id: true, code: true } },
  finish: { select: { id: true, code: true } },
  inventoryLocation: { select: { id: true, code: true, name: true } },
  rack: { select: { id: true, number: true, aisle: { select: { id: true, number: true } } } },
  movements: { orderBy: { occurredAt: 'asc' }, include: { performedBy: { select: { id: true, name: true } } } },
  preRegistration: { select: { id: true } },
  packingList: { select: { packingList: { select: { name: true } } } },
  _count: { select: { reservations: true, picks: true, materialPicks: true } },
} as const;

// «Anular registro» (user, 14/12/2026; docs/bitacora.md#anular-registro): chips read
// by mistake (they were in someone's pocket) were registered as bundles. The
// administrator deletes those bundles and their registration movement, all
// or none, so the chips are free to be registered properly. Only a bundle
// with nothing but its registration is annulled; anything else is corrected
// with a transfer or an adjustment. Each one leaves an audit event with what
// it was. A retry of an annulment already made is answered as such.
//
// A chip registered «from the stock without chip» took its profiles from
// there: annulling it puts them back where they were, or they would vanish
// from the inventory (testers, 23/12/2026).
@Injectable()
export class BundleAnnulService {
  constructor(private readonly prisma: PrismaService) {}

  async annul(dto: BundleAnnulDto, user: SafeUser) {
    try {
      return await this.prisma.$transaction(
        async (tx) => {
          await tx.$executeRawUnsafe(`SET LOCAL lock_timeout = '${LOCK_TIMEOUT}'`);
          const ids = [...dto.bundleIds].sort();
          // With the bundles without chip their profiles came from, all in id
          // order (like every other flow). Those movements never change.
          const taken = await takenFromChipless(tx, ids);
          const locked = [...new Set([...ids, ...taken.map((row) => row.sourceId)])].sort();
          await tx.$queryRaw`SELECT id FROM "bundles" WHERE id = ANY(${locked}::text[]) ORDER BY id FOR UPDATE`;
          const bundles = await tx.bundle.findMany({ where: { id: { in: ids } }, include: annulInclude });

          const found = new Set(bundles.map((bundle) => bundle.id));
          const gone = ids.filter((id) => !found.has(id));
          const before = gone.length
            ? await tx.auditEvent.findMany({ where: { entity: 'Bundle', action: BUNDLE_ANNULLED, entityId: { in: gone } }, select: { entityId: true } })
            : [];
          const missing = gone.length - new Set(before.map((event) => event.entityId)).size;
          if (missing > 0) {
            throw new NotFoundException(
              missing === 1 ? 'Un paquete de la lista no existe; no se anuló ninguno' : `${missing} paquetes de la lista no existen; no se anuló ninguno`,
            );
          }

          const byId = new Map(bundles.map((bundle) => [bundle.id, bundle]));
          const ordered = dto.bundleIds.filter((id) => byId.has(id)).map((id) => byId.get(id)!);
          const problems = ordered
            .map((bundle) => ({
              bundleId: bundle.id,
              epc: bundle.epc,
              message: notAnnullable(bundle) ?? movedSource(taken.filter((row) => row.bundleId === bundle.id)),
            }))
            .filter((row): row is { bundleId: string; epc: string; message: string } => row.message !== null);
          if (problems.length > 0) {
            throw new ConflictException({
              statusCode: 409,
              error: 'Conflict',
              message: `No se anuló ningún paquete. ${problems.map((p) => `${p.epc}: ${p.message}`).join(' · ')}`,
              problems,
            });
          }

          const annulled = [];
          let returnedToChipless = 0;
          for (const bundle of ordered) {
            const registration = bundle.movements.find((m) => REGISTRATIONS.includes(m.type))!;
            const snapshot = {
              epc: bundle.epc,
              quantity: bundle.quantity,
              reference: bundle.reference,
              finish: bundle.finish,
              inventoryLocation: bundle.inventoryLocation,
              rack: bundle.rack ? { id: bundle.rack.id, number: bundle.rack.number, aisle: bundle.rack.aisle } : null,
              arrivalDate: bundle.arrivalDate?.toISOString().slice(0, 10) ?? null,
              arrivalYear: bundle.arrivalYear,
              arrivalMonth: bundle.arrivalMonth,
              arrivalDatePrecision: bundle.arrivalDatePrecision,
              notes: bundle.notes,
              lotId: bundle.lotId,
              openedAt: bundle.openedAt?.toISOString() ?? null,
              createdAt: bundle.createdAt.toISOString(),
              registration: {
                type: registration.type,
                occurredAt: registration.occurredAt.toISOString(),
                operationKey: registration.operationKey,
                performedBy: registration.performedBy,
              },
            };
            await tx.inventoryMovement.deleteMany({ where: { bundleId: bundle.id } });
            await tx.bundle.delete({ where: { id: bundle.id } });
            const back = taken.filter((row) => row.bundleId === bundle.id);
            for (const row of back) {
              const source = await tx.bundle.findUniqueOrThrow({ where: { id: row.sourceId }, select: { quantity: true, inventoryLocationId: true, rackId: true } });
              await tx.bundle.update({ where: { id: row.sourceId }, data: { quantity: source.quantity + row.quantity } });
              await tx.inventoryMovement.create({
                data: {
                  bundleId: row.sourceId,
                  type: 'ADJUSTMENT_IN',
                  quantity: row.quantity,
                  quantityBefore: source.quantity,
                  quantityAfter: source.quantity + row.quantity,
                  destinationLocationId: source.inventoryLocationId,
                  destinationRackId: source.rackId,
                  occurredAt: new Date(),
                  performedById: user.id,
                  reason: `Volvió al anular el registro del chip ${bundle.epc}`,
                  operationKey: `annul:${bundle.id}:chipless:${row.sourceId}`,
                },
              });
              returnedToChipless += row.quantity;
            }
            await audit(tx, {
              entity: 'Bundle',
              entityId: bundle.id,
              action: BUNDLE_ANNULLED,
              userId: user.id,
              reason: dto.reason,
              data: { ...snapshot, ...(back.length ? { returnedToChipless: back.map((row) => ({ bundleId: row.sourceId, epc: row.sourceEpc, quantity: row.quantity })) } : {}) },
            });
            annulled.push({ id: bundle.id, ...snapshot });
          }
          return { annulled: annulled.length, alreadyAnnulled: before.length, returnedToChipless, bundles: annulled };
        },
        { maxWait: 10000, timeout: 60000 },
      );
    } catch (error: unknown) {
      if (isLockTimeout(error)) {
        throw new RetryableException('Uno de los paquetes está siendo modificado por otra operación. Reintenta en unos segundos.');
      }
      throw error;
    }
  }
}

interface TakenFromChipless {
  bundleId: string;
  sourceId: string;
  sourceEpc: string;
  quantity: number;
  // The bundle without chip is still in the warehouse the profiles left.
  inPlace: boolean;
}

// What each chip bundle took from the stock without chip when it was
// registered (consumeChipless: same instant, key «<registration>:chipless:n»).
async function takenFromChipless(tx: Tx, bundleIds: string[]): Promise<TakenFromChipless[]> {
  const registrations = await tx.inventoryMovement.findMany({
    where: { bundleId: { in: bundleIds }, type: { in: REGISTRATIONS } },
    select: { bundleId: true, operationKey: true, occurredAt: true },
  });
  if (registrations.length === 0) return [];
  const exits = await tx.inventoryMovement.findMany({
    where: { type: 'ADJUSTMENT_OUT', occurredAt: { in: registrations.map((r) => r.occurredAt) }, bundle: { chipless: true }, operationKey: { contains: ':chipless:' } },
    select: { bundleId: true, operationKey: true, quantity: true, sourceLocationId: true, bundle: { select: { epc: true, inventoryLocationId: true } } },
  });
  return exits.flatMap((exit) => {
    const registration = registrations.find((r) => exit.operationKey.startsWith(`${r.operationKey}:chipless:`));
    if (!registration) return [];
    return [{ bundleId: registration.bundleId, sourceId: exit.bundleId, sourceEpc: exit.bundle.epc, quantity: exit.quantity, inPlace: exit.bundle.inventoryLocationId === exit.sourceLocationId }];
  });
}

function movedSource(taken: TakenFromChipless[]): string | null {
  const moved = taken.find((row) => !row.inPlace);
  return moved
    ? `Sus perfiles venían de ${moved.sourceEpc} (inventario sin chip), que ya está en otra bodega: no se anula; corrígelo con un ajuste`
    : null;
}

type AnnulBundle = {
  basket: boolean;
  movements: { type: InventoryMovementType; operationKey: string }[];
  preRegistration: { id: string } | null;
  packingList: { packingList: { name: string } } | null;
  _count: { reservations: number; picks: number; materialPicks: number };
};

// Why a bundle cannot be annulled (null: it can). Only its registration, and
// the automatic opening of a registration in a retail store, may exist.
export function notAnnullable(bundle: AnnulBundle): string | null {
  if (bundle.basket) return 'Es una canasta de accesorios: no se anula desde aquí';
  if (bundle.preRegistration) return 'Llegó por la recepción de un preregistro: su registro no se anula';
  if (bundle.packingList) return `Lo guardó el packing list cerrado «${bundle.packingList.packingList.name}»: reábrelo antes de anularlo`;
  if (bundle._count.reservations > 0) return 'Tiene reservas de una orden de venta';
  if (bundle._count.picks > 0) return 'Está en un despacho';
  if (bundle._count.materialPicks > 0) return 'Está en una solicitud a bodega';
  const registration = bundle.movements.find((m) => REGISTRATIONS.includes(m.type));
  if (!registration) return 'No tiene movimiento de registro';
  const others = bundle.movements.filter(
    (m) => m !== registration && !(m.type === 'OPENING' && m.operationKey === `${registration.operationKey}:open`),
  );
  if (others.length > 0) {
    const kinds = [...new Set(others.map((m) => MOVEMENT_LABEL[m.type]))].join(', ');
    return `Ya tiene otros movimientos (${kinds}): no se anula; corrígelo con un traslado o un ajuste`;
  }
  return null;
}
