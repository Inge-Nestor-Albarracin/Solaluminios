import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { audit, businessToday, setLockTimeout, type Tx } from '../../shared/db.js';
import type { SafeUser } from '../auth/auth.types.js';
import { notAnnullable } from '../inventory/bundle-annul.service.js';
import { looseText } from './chipless-accessories.js';

export const LOAD_ENTITY = 'ChiplessAccessories';
export const LOAD_ACTION = 'CHIPLESS_ACCESSORIES_LOADED';
export const LOAD_UNDONE = 'CHIPLESS_ACCESSORIES_UNDONE';
export const LOAD_ENTRY = 'chipless-acc:';
// Suppliers and accessories an undone load had created: inactive until an
// Excel names them again.
const DEACTIVATED = 'DEACTIVATED_BY_UNDO';

type Client = Pick<Tx, 'auditEvent' | 'bundle' | 'salePrice' | 'supplier' | 'reference' | 'purchase' | 'quote' | 'salesOrder' | '$queryRaw'>;

// What the load saved (see ChiplessAccessoriesService.saveIn).
interface LoadData {
  accessories: number;
  bundles: number;
  units: number;
  purchases: { id: string; supplier: string }[];
  suppliersCreated?: string[];
  accessoriesCreated?: { code: string; description: string }[];
}

// Which of these inactive records an undone load left inactive.
export async function deactivatedByUndo(client: Pick<Tx, 'auditEvent'>, entity: 'Supplier' | 'Reference', ids: string[]) {
  if (ids.length === 0) return new Set<string>();
  const events = await client.auditEvent.findMany({ where: { entity, entityId: { in: ids }, action: DEACTIVATED }, select: { entityId: true } });
  return new Set(events.map((event) => event.entityId));
}

const bundleInclude = {
  reference: { select: { code: true, description: true } },
  finish: { select: { code: true } },
  movements: true,
  preRegistration: { select: { id: true } },
  packingList: { select: { packingList: { select: { name: true } } } },
  reservations: { select: { status: true } },
  _count: { select: { reservations: true, picks: true, materialPicks: true, incompleteReports: true } },
} satisfies Prisma.BundleInclude;
type LoadBundle = Prisma.BundleGetPayload<{ include: typeof bundleInclude }>;

// How the units of a bundle leave: deleted when nothing but the load touched
// it; emptied with an adjustment when only orders already cancelled reserved
// it (they point to it); otherwise the load cannot be undone.
function wayOut(bundle: LoadBundle): { way: 'DELETE' | 'EMPTY' } | { problem: string } {
  if (bundle._count.incompleteReports > 0) return { problem: 'Tiene un reporte de paquete incompleto' };
  const problem = notAnnullable(bundle);
  if (!problem) return { way: 'DELETE' };
  const onlyPast = bundle.reservations.length > 0 && bundle.reservations.every((r) => r.status === 'RELEASED');
  if (onlyPast && !notAnnullable({ ...bundle, _count: { ...bundle._count, reservations: 0 } })) return { way: 'EMPTY' };
  return { problem };
}

// «Deshacer este cargue» (user, 22/12/2026; docs/bitacora.md#accesorios-sin-chip):
// a wrong Excel of accessories without chip is removed whole, so the right
// one can be loaded without doubling the units. All or nothing: its units,
// its prices (the ones they replaced return) and its purchases; suppliers and
// accessories it created and nobody else uses become inactive.
@Injectable()
export class ChiplessAccessoriesUndoService {
  constructor(private readonly prisma: PrismaService) {}

  async list() {
    const events = await this.prisma.auditEvent.findMany({
      where: { entity: LOAD_ENTITY, action: { in: [LOAD_ACTION, LOAD_UNDONE] } },
      select: { entityId: true, action: true, at: true, reason: true, data: true, user: { select: { name: true } } },
      orderBy: { at: 'desc' },
    });
    return events
      .filter((event) => event.action === LOAD_ACTION)
      .map((event) => {
        const data = event.data as unknown as LoadData;
        const undone = events.find((other) => other.action === LOAD_UNDONE && other.entityId === event.entityId);
        return {
          key: event.entityId,
          at: event.at,
          by: event.user?.name ?? null,
          accessories: data.accessories,
          units: data.units,
          bundles: data.bundles,
          purchases: data.purchases.length,
          undone: undone ? { at: undone.at, by: undone.user?.name ?? null, reason: undone.reason } : null,
        };
      });
  }

  // What undoing would do, and what prevents it.
  async preview(key: string) {
    if (await this.undone(this.prisma, key)) throw new ConflictException('Ese cargue ya se deshizo');
    const plan = await this.plan(this.prisma, key);
    return {
      key,
      bundles: plan.bundles.length,
      units: plan.bundles.reduce((sum, { bundle }) => sum + bundle.quantity, 0),
      purchases: plan.purchaseIds.length,
      pricesDisabled: plan.enabled.length,
      pricesRestored: plan.restore.length,
      suppliers: plan.suppliers.map((s) => s.name),
      accessories: plan.accessories.map((a) => `${a.description ?? a.code} (${a.code})`),
      documents: plan.documents,
      problems: plan.problems,
    };
  }

  async undo(key: string, reason: string, user: SafeUser) {
    return this.prisma.$transaction(
      async (tx) => {
        await setLockTimeout(tx);
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${LOAD_ENTRY + key}, 0))`;
        const done = await this.undone(tx, key);
        if (done) return { replayed: true, ...(done.data as Record<string, unknown>) };
        // Sales reserve with these rows locked: none can take a unit meanwhile.
        await tx.$queryRaw`SELECT b.id FROM "bundles" b WHERE b.id IN (SELECT m."bundleId" FROM "inventory_movements" m WHERE starts_with(m."operationKey", ${`${LOAD_ENTRY}${key}:`})) ORDER BY b.id FOR UPDATE`;
        await this.lockPrices(tx, key);
        const plan = await this.plan(tx, key);
        if (plan.problems.length > 0) {
          throw new ConflictException({
            statusCode: 409,
            error: 'Conflict',
            message: `No se deshizo nada: ${plan.problems.length} ${plan.problems.length === 1 ? 'registro del cargue ya se usó' : 'registros del cargue ya se usaron'}. Corrígelo con ajustes.`,
            problems: plan.problems,
          });
        }
        const now = new Date();

        const gone = plan.bundles.filter((b) => b.way === 'DELETE').map((b) => b.bundle);
        const emptied = plan.bundles.filter((b) => b.way === 'EMPTY').map((b) => b.bundle);
        await tx.inventoryMovement.deleteMany({ where: { bundleId: { in: gone.map((b) => b.id) } } });
        await tx.bundle.deleteMany({ where: { id: { in: gone.map((b) => b.id) } } });
        await tx.stockLot.deleteMany({ where: { id: { in: gone.flatMap((b) => b.lotId ?? []) }, entryKey: { startsWith: `${LOAD_ENTRY}${key}:` }, bundles: { none: {} }, preRegistrations: { none: {} } } });
        for (const bundle of emptied) {
          await tx.bundle.update({ where: { id: bundle.id }, data: { quantity: 0 } });
          await tx.inventoryMovement.create({
            data: {
              bundleId: bundle.id, type: 'ADJUSTMENT_OUT', quantity: bundle.quantity, quantityBefore: bundle.quantity, quantityAfter: 0,
              sourceLocationId: bundle.inventoryLocationId, occurredAt: now, performedById: user.id, reason: `Se deshizo el cargue de accesorios: ${reason}`,
              operationKey: `${LOAD_ENTRY}${key}:undo:${bundle.id}`,
            },
          });
        }

        await tx.salePrice.updateMany({ where: { id: { in: plan.enabled } }, data: { enabled: false, disabledAt: now } });
        await tx.salePrice.updateMany({ where: { id: { in: plan.restore } }, data: { enabled: true, enabledAt: now, disabledAt: null } });
        const note = `ANULADA el ${businessToday(now)}: se deshizo el cargue. ${reason}`;
        await tx.purchase.updateMany({ where: { id: { in: plan.purchaseIds } }, data: { status: 'VOIDED', notes: note } });
        await tx.supplier.updateMany({ where: { id: { in: plan.suppliers.map((s) => s.id) } }, data: { active: false } });
        await tx.reference.updateMany({ where: { id: { in: plan.accessories.map((a) => a.id) } }, data: { active: false } });

        const event = (entity: string, entityId: string, action: string, data: Prisma.InputJsonValue) => ({ entity, entityId, action, userId: user.id, reason, data });
        const source = { load: key };
        await tx.auditEvent.createMany({
          data: [
            ...gone.map((b) => event('Bundle', b.id, 'BUNDLE_ANNULLED', { ...source, epc: b.epc, quantity: b.quantity, reference: b.reference.code, finish: b.finish.code, inventoryLocationId: b.inventoryLocationId, createdAt: b.createdAt.toISOString() })),
            ...plan.enabled.map((id) => event('SalePrice', id, 'DISABLED', source)),
            ...plan.restore.map((id) => event('SalePrice', id, 'ENABLED', source)),
            ...plan.purchaseIds.map((id) => event('Purchase', id, 'VOIDED', source)),
            ...plan.suppliers.map((s) => event('Supplier', s.id, DEACTIVATED, source)),
            ...plan.accessories.map((a) => event('Reference', a.id, DEACTIVATED, source)),
          ],
        });
        const result = {
          bundles: plan.bundles.length,
          units: plan.bundles.reduce((sum, { bundle }) => sum + bundle.quantity, 0),
          purchases: plan.purchaseIds.length,
          pricesDisabled: plan.enabled.length,
          pricesRestored: plan.restore.length,
          suppliers: plan.suppliers.length,
          accessories: plan.accessories.length,
        };
        await audit(tx, { entity: LOAD_ENTITY, entityId: key, action: LOAD_UNDONE, userId: user.id, reason, data: result });
        return { replayed: false, ...result };
      },
      { maxWait: 10000, timeout: 120000 },
    );
  }

  private undone(client: Pick<Tx, 'auditEvent'>, key: string) {
    return client.auditEvent.findFirst({ where: { entity: LOAD_ENTITY, entityId: key, action: LOAD_UNDONE }, select: { data: true } });
  }

  private async load(client: Pick<Tx, 'auditEvent'>, key: string) {
    const event = await client.auditEvent.findFirst({ where: { entity: LOAD_ENTITY, entityId: key, action: LOAD_ACTION }, select: { data: true } });
    if (!event) throw new NotFoundException('Ese cargue no existe');
    return event.data as unknown as LoadData;
  }

  // The lock every change of a price takes (createContainerSalePrice).
  private async lockPrices(tx: Tx, key: string) {
    const ids = (await this.load(tx, key)).purchases.map((p) => p.id);
    const lines = await tx.purchaseLine.findMany({ where: { purchaseId: { in: ids } }, select: { referenceId: true, finishId: true, origin: true } });
    const keys = [...new Set(lines.map((l) => `sale-price:${l.referenceId}:${l.finishId}:${l.origin}`))].sort();
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(k, 0)) FROM unnest(${keys}::text[]) WITH ORDINALITY AS t(k, n) ORDER BY n`;
  }

  private async plan(client: Client, key: string) {
    const data = await this.load(client, key);
    const purchaseIds = data.purchases.map((p) => p.id);
    const found = await client.bundle.findMany({
      where: { movements: { some: { operationKey: { startsWith: `${LOAD_ENTRY}${key}:` } } } },
      include: bundleInclude,
      orderBy: { epc: 'asc' },
    });
    const bundles: { bundle: LoadBundle; way: 'DELETE' | 'EMPTY' }[] = [];
    const problems: { epc: string; accessory: string; message: string }[] = [];
    for (const bundle of found) {
      const out = wayOut(bundle);
      if ('way' in out) bundles.push({ bundle, way: out.way });
      else problems.push({ epc: bundle.epc, accessory: `${bundle.reference.description ?? bundle.reference.code} · ${bundle.finish.code}`, message: out.problem });
    }

    const mine = await client.salePrice.findMany({ where: { purchaseLine: { purchaseId: { in: purchaseIds } } }, select: { id: true, enabled: true } });
    const enabled = mine.filter((price) => price.enabled).map((price) => price.id);

    const [suppliers, accessories, documents] = await Promise.all([
      this.unusedSuppliers(client, purchaseIds, data.suppliersCreated ?? [], found.flatMap((b) => b.lotId ?? [])),
      client.reference.findMany({
        where: {
          code: { in: (data.accessoriesCreated ?? []).map((a) => a.code) },
          active: true,
          bundles: { every: { id: { in: found.map((b) => b.id) } } },
          purchaseLines: { every: { OR: [{ purchaseId: { in: purchaseIds } }, { purchase: { status: 'VOIDED' } }] } },
          quoteLines: { none: {} },
          orderLines: { none: {} },
        },
        select: { id: true, code: true, description: true },
      }),
      this.openDocuments(client, mine.map((price) => price.id)),
    ]);
    return { purchaseIds, bundles, problems, enabled, restore: await this.replacedBy(client, enabled, new Set(purchaseIds)), suppliers, accessories, documents };
  }

  // The price each one replaced when it was enabled; when that one was also
  // of a voided purchase, the one before it.
  private async replacedBy(client: Client, enabled: string[], voided: Set<string>) {
    const restore: string[] = [];
    let ids = enabled;
    for (let step = 0; ids.length > 0 && step < 20; step++) {
      const events = await client.auditEvent.findMany({ where: { entity: 'SalePrice', entityId: { in: ids }, action: 'CREATED_ENABLED' }, select: { data: true } });
      const replaced = events.map((event) => (event.data as { replaced?: string | null } | null)?.replaced).filter((id): id is string => !!id);
      const prices = await client.salePrice.findMany({ where: { id: { in: replaced }, enabled: false }, select: { id: true, purchaseLine: { select: { purchaseId: true, purchase: { select: { status: true } } } } } });
      const gone = (p: (typeof prices)[number]) => voided.has(p.purchaseLine.purchaseId) || p.purchaseLine.purchase.status === 'VOIDED';
      restore.push(...prices.filter((p) => !gone(p)).map((p) => p.id));
      ids = prices.filter(gone).map((p) => p.id);
    }
    return restore;
  }

  private async unusedSuppliers(client: Client, purchaseIds: string[], names: string[], lotIds: string[]) {
    const created = new Set(names.map(looseText));
    const suppliers = await client.supplier.findMany({
      where: {
        active: true,
        purchases: { some: { id: { in: purchaseIds } }, every: { OR: [{ id: { in: purchaseIds } }, { status: 'VOIDED' }] } },
        lots: { every: { id: { in: lotIds } } },
        shipments: { none: {} },
        quoteLines: { none: {} },
        orderLines: { none: {} },
        materialRequestLines: { none: {} },
      },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    });
    return suppliers.filter((supplier) => created.has(looseText(supplier.name)));
  }

  // Open quotes and orders that copied one of these prices: they keep it.
  private async openDocuments(client: Client, priceIds: string[]) {
    const lines = { some: { salePriceId: { in: priceIds } } };
    const [quotes, orders] = await Promise.all([
      client.quote.findMany({ where: { status: 'DRAFT', lines }, select: { number: true }, orderBy: { number: 'asc' } }),
      client.salesOrder.findMany({ where: { status: { in: ['DRAFT', 'PENDING_SUPPLY', 'CONFIRMED'] }, lines }, select: { number: true }, orderBy: { number: 'asc' } }),
    ]);
    return [...quotes, ...orders].map((document) => document.number);
  }
}
