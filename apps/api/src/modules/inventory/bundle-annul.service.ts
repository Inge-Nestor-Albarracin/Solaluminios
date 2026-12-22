import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { InventoryMovementType } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { RetryableException } from '../../infrastructure/http/retryable.js';
import { audit } from '../../shared/db.js';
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
@Injectable()
export class BundleAnnulService {
  constructor(private readonly prisma: PrismaService) {}

  async annul(dto: BundleAnnulDto, user: SafeUser) {
    try {
      return await this.prisma.$transaction(
        async (tx) => {
          await tx.$executeRawUnsafe(`SET LOCAL lock_timeout = '${LOCK_TIMEOUT}'`);
          const ids = [...dto.bundleIds].sort();
          await tx.$queryRaw`SELECT id FROM "bundles" WHERE id = ANY(${ids}::text[]) ORDER BY id FOR UPDATE`;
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
            .map((bundle) => ({ bundleId: bundle.id, epc: bundle.epc, message: notAnnullable(bundle) }))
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
            await audit(tx, { entity: 'Bundle', entityId: bundle.id, action: BUNDLE_ANNULLED, userId: user.id, reason: dto.reason, data: snapshot });
            annulled.push({ id: bundle.id, ...snapshot });
          }
          return { annulled: annulled.length, alreadyAnnulled: before.length, bundles: annulled };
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
