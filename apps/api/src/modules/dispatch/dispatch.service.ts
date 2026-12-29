import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Dispatch, IncidentKind, Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { RetryableException } from '../../infrastructure/http/retryable.js';
import { audit, isLockTimeout, isUniqueViolation, nextNumber, setLockTimeout, type Tx } from '../../shared/db.js';
import { fingerprint, rememberOperation, requireSameOperation } from '../../shared/fingerprint.js';
import { saleAccessoryWarehouse } from '../accessories/accessory-warehouse.js';
import { operatesAccessories } from '../auth/accessory-access.js';
import type { SafeUser } from '../auth/auth.types.js';
import { hideProvenance } from '../auth/provenance.js';
import { accessoryReferenceIds } from '../catalog/catalog-kind.js';
import { DEFAULT_PAGE_SIZE } from '../inventory/dto/inventory-query.dto.js';
import { enqueue } from '../notifications/outbox.js';
import { inSameScope, mainProfileLocation, profileScope, sameScopeAs } from '../locations/branch-scope.js';
import { originLabel } from '../sales/origin-label.js';
import { ReservationsService, USE_ORDER, eligibleWhere } from '../sales/reservations.service.js';
import { OrdersService } from '../sales/orders.service.js';
import { SETTING_KEYS, SettingsService } from '../supply/settings.service.js';
import { completeOrderIfDelivered } from '../sales/order-completion.js';
import { aisleLabel } from '../locations/aisle-rack.js';
import { moveBundle, requirePlace } from '../inventory/inventory.shared.js';
import { cancelOpenDispatches } from './dispatch-cancel.js';
import type { CreateDispatchDto, DispatchCommentDto, DispatchQueryDto, MissingLooseDto, PrepareLooseDto, ReassignDispatchDto } from './dto/dispatch.dto.js';
import { matchBundle, shareBundle, type DispatchLineRequirement, type ScannedBundle } from './validation.js';

const MAX_DUE_DAYS = 366;

export type CaptureSource = 'HANDHELD' | 'FIXED_READER' | 'SIMULATOR';

export interface CaptureContext {
  source: CaptureSource;
  // Handheld: the user; reader: the device and its session.
  userId?: string;
  deviceId?: string;
  sessionId?: string;
  // Handheld reads prepare the bundle; fixed readers only monitor (phase 2
  // default: no autonomous picking or stock movement).
  prepare: boolean;
  observedAt?: Date;
  // Radio detections of this chip grouped in one call (fixed readers).
  detections?: number;
  antenna?: number | null;
  rssi?: number | null;
}

// Rows listed by the report of loose profiles without inventory.
const REPORT_LIMIT = 1000;

// A piece from an offcut and a loose profile without inventory count towards
// delivery, never towards stock.
const stockNeeded = (line: { quantity: number; offcutPieces: number | null; untrackedLoose: number | null }) =>
  line.quantity - (line.offcutPieces ?? 0) - (line.untrackedLoose ?? 0);

const finishLabel = (finish: { code: string; description: string | null }) =>
  (finish.description ?? finish.code).toLowerCase();

// Dispatches: authorised deliveries of a sales order from one location,
// executed by an assigned warehouse worker through a linked DISPATCH task.
//
// States: OPEN → CONFIRMED (physical exit confirmed) or CANCELLED. Progress
// (prepared/pending) is derived from picks and lines; the task completes
// only through confirm(). Prices and costs are never part of dispatch
// responses. Concurrency: every dispatch operation locks the dispatch row
// first and then the bundle rows in id order.
//
// Loose profiles (opened bundles) are used FIRST: the reservations of every
// line prefer them (rebalance), the detail reports how many loose profiles are
// assigned to each line and what is still missing, and they are prepared
// without reading a chip (prepareLoose). A closed bundle that leaves only in
// part is opened at the confirmation; its remainder stays loose.
const commentsInclude = {
  orderBy: [{ createdAt: 'asc' as const }, { id: 'asc' as const }],
  select: { id: true, text: true, createdAt: true, author: { select: { id: true, name: true } } },
};

// Everything that leaves when the dispatch is confirmed, as one short text:
// the screen sends back the one it showed.
const exitSignature = (lines: { id: string; offcutPieces: number | null; untrackedLoose: number | null; picks: { bundleId: string; quantity: number }[] }[]) =>
  fingerprint(
    lines
      .map((line) => [line.id, line.offcutPieces, line.untrackedLoose, line.picks.map((pick) => `${pick.bundleId}:${pick.quantity}`).sort().join()].join('|'))
      .sort(),
  );

@Injectable()
export class DispatchService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly orders: OrdersService,
    private readonly reservations: ReservationsService,
    private readonly settings: SettingsService,
  ) {}

  // --- Access ---------------------------------------------------------------

  private scope(user: SafeUser): Prisma.DispatchWhereInput {
    if (user.role === 'ADMIN') return {};
    // «Ventas y accesorios»: its orders' dispatches and the ones it executes.
    if (user.role === 'SALES' && operatesAccessories(user)) return { OR: [{ salesOrder: { createdById: user.id } }, { assigneeId: user.id }] };
    if (user.role === 'SALES') return { salesOrder: { createdById: user.id } };
    if (user.role === 'ACCESSORIES') {
      return {
        OR: [
          { assigneeId: user.id },
          { salesOrder: { createdById: user.id } },
          ...(user.defaultInventoryLocationId ? [{ inventoryLocation: sameScopeAs(user.defaultInventoryLocationId) }] : []),
        ],
      };
    }
    // Warehouse staff of any warehouse or store of the dispatch's branch
    // (docs/bitacora.md#ordenes-y-reservas).
    if (user.role === 'WAREHOUSE') {
      return {
        OR: [
          { assigneeId: user.id },
          ...(user.defaultInventoryLocationId ? [{ inventoryLocation: sameScopeAs(user.defaultInventoryLocationId) }] : []),
        ],
      };
    }
    return { id: '__none__' };
  }

  // Execution (scan, prepare, confirm): the assignee, warehouse staff of
  // the dispatch's branch (any of its warehouses and stores), or ADMIN.
  private async assertExecutor(client: Tx | PrismaService, dispatch: Dispatch, user: SafeUser) {
    const allowed =
      user.role === 'ADMIN' ||
      (user.role === 'WAREHOUSE' &&
        (dispatch.assigneeId === user.id || (await inSameScope(client, dispatch.inventoryLocationId, user.defaultInventoryLocationId)))) ||
      // Accessory dispatches: Accesorios (its warehouse) or the assigned
      // «Ventas y accesorios» seller.
      (operatesAccessories(user) && (dispatch.assigneeId === user.id || (user.role === 'ACCESSORIES' && dispatch.inventoryLocationId === user.defaultInventoryLocationId)));
    if (!allowed) throw new ForbiddenException('No puedes ejecutar este despacho');
  }

  // Locations a dispatch takes bundles from and how to name them: the whole
  // branch for profiles, the accessories warehouse for accessories.
  private async dispatchScope(client: Tx | PrismaService, inventoryLocationId: string) {
    const location = await client.inventoryLocation.findUniqueOrThrow({ where: { id: inventoryLocationId }, include: { branch: { select: { name: true } } } });
    const ids = await profileScope(client, inventoryLocationId);
    return { ids, label: location.type === 'ACCESSORY_WAREHOUSE' ? location.name : `la sucursal ${location.branch.name}` };
  }

  private async lockDispatch(tx: Tx, id: string, user: SafeUser) {
    await setLockTimeout(tx);
    const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "dispatches" WHERE id = ${id} FOR UPDATE`;
    const dispatch = rows.length ? await tx.dispatch.findFirst({ where: { id, ...this.scope(user) } }) : null;
    // Same answer for "does not exist" and "not yours".
    if (!dispatch) throw new NotFoundException('El despacho no existe');
    return dispatch;
  }

  // Locks the sales order of a dispatch (its salesOrderId never changes).
  // Access is checked afterwards by lockDispatch.
  private async lockOrderOf(tx: Tx, dispatchId: string) {
    await setLockTimeout(tx);
    await tx.$queryRaw`
      SELECT o.id FROM "sales_orders" o JOIN "dispatches" d ON d."salesOrderId" = o.id
      WHERE d.id = ${dispatchId} FOR UPDATE OF o`;
  }

  // Profiles: warehouse staff of any warehouse or store of the branch.
  // Accessories warehouse:
  // Accesorios of that warehouse and the «Ventas y accesorios» sellers; with
  // nobody, the oldest active administrator (docs/bitacora.md#venta-de-accesorios).
  // For the dispatch form: a location, or a branch (its profile staff).
  async eligibleAssigneesFor(query: { inventoryLocationId?: string; branchId?: string }) {
    if (query.inventoryLocationId) return this.eligibleAssignees(query.inventoryLocationId);
    if (!query.branchId) return [];
    const main = await mainProfileLocation(this.prisma, query.branchId);
    return main ? this.eligibleAssignees(main.id) : [];
  }

  async eligibleAssignees(inventoryLocationId: string, client: Tx | PrismaService = this.prisma) {
    const location = await client.inventoryLocation.findUnique({ where: { id: inventoryLocationId }, select: { type: true } });
    if (location?.type !== 'ACCESSORY_WAREHOUSE') {
      return client.user.findMany({
        where: { active: true, role: 'WAREHOUSE', defaultInventoryLocation: sameScopeAs(inventoryLocationId) },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      });
    }
    const operators = await client.user.findMany({
      where: {
        active: true,
        OR: [
          { role: 'ACCESSORIES', defaultInventoryLocationId: inventoryLocationId },
          { role: 'SALES', accessoryAccess: true },
        ],
      },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    });
    if (operators.length > 0) return operators;
    const admin = await client.user.findFirst({ where: { active: true, role: 'ADMIN' }, select: { id: true, name: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
    return admin ? [admin] : [];
  }

  private async requireAssignee(tx: Tx, assigneeId: string, inventoryLocationId: string) {
    const eligible = await this.eligibleAssignees(inventoryLocationId, tx);
    if (!eligible.some((person) => person.id === assigneeId)) {
      const location = await tx.inventoryLocation.findUnique({ where: { id: inventoryLocationId }, select: { type: true } });
      throw new BadRequestException(
        location?.type === 'ACCESSORY_WAREHOUSE'
          ? 'El responsable de un despacho de accesorios debe ser un usuario activo de Accesorios (o de Ventas y accesorios)'
          : 'El responsable debe ser un usuario activo de bodega asignado a una bodega o almacén de la sucursal del despacho (Administración → Usuarios → ubicación predeterminada)',
      );
    }
    return tx.user.findUniqueOrThrow({ where: { id: assigneeId } });
  }

  // --- Creation ---------------------------------------------------------------

  async create(orderId: string, dto: CreateDispatchDto, user: SafeUser) {
    const dueAt = new Date(dto.dueAt);
    const now = Date.now();
    if (dueAt.getTime() <= now + 60_000) throw new BadRequestException('El plazo debe ser al menos un minuto en el futuro');
    if (dueAt.getTime() > now + MAX_DUE_DAYS * 86_400_000) throw new BadRequestException(`El plazo no puede superar ${MAX_DUE_DAYS} días`);
    try {
      const id = await this.prisma.$transaction(
        async (tx) => {
          const replayed = async () => {
            const replay = await tx.dispatch.findUnique({ where: { createOperationKey: dto.operationKey } });
            if (replay && replay.salesOrderId !== orderId) throw new ConflictException('La clave de operación ya se usó con otra orden');
            if (replay) await requireSameOperation(tx, 'dispatch', dto.operationKey, dto, `el despacho ${replay.number}`);
            return replay?.id ?? null;
          };
          const earlier = await replayed();
          if (earlier) return earlier;
          const order = await this.orders.lockOrder(tx, orderId, user);
          // Again after the lock: the same request sent twice at once waited
          // here while the first one created the dispatch.
          const concurrent = await replayed();
          if (concurrent) return concurrent;
          if (order.status === 'CANCELLED' || order.status === 'COMPLETED') throw new ConflictException('La orden no admite nuevos despachos');
          const partial = order.status !== 'CONFIRMED';
          if (partial && !dto.partial) {
            throw new ConflictException('La orden no tiene todo su material reservado: confírmala o autoriza explícitamente un despacho parcial');
          }
          const lines = await tx.salesOrderLine.findMany({
            where: { salesOrderId: orderId },
            include: { dispatchLines: { include: { dispatch: { select: { status: true } } } } },
          });
          const byId = new Map(lines.map((line) => [line.id, line]));
          // A dispatch carries profiles or accessories: accessories leave the
          // accessories warehouse with Accesorios, profiles their location.
          const accessories = await accessoryReferenceIds(tx, lines.map((line) => line.referenceId));
          const kinds = new Set(dto.lines.map((input) => accessories.has(byId.get(input.salesOrderLineId)?.referenceId ?? '')));
          if (kinds.size > 1) throw new BadRequestException('Un despacho lleva perfiles o accesorios, no los dos: crea un despacho para cada uno');
          const accessoryDispatch = kinds.has(true);
          const reservedIn = accessoryDispatch ? order.accessoryLocationId : order.inventoryLocationId;
          // A partial dispatch of an order not reserved yet: the branch
          // chosen here (its main location), or a location (older clients).
          let chosen = dto.inventoryLocationId ?? null;
          if (!chosen && dto.branchId && !accessoryDispatch && !reservedIn) {
            const main = await mainProfileLocation(tx, dto.branchId);
            if (!main) throw new BadRequestException('La sucursal no tiene bodegas ni almacenes activos');
            chosen = main.id;
          }
          const locationId = reservedIn ?? chosen ?? (accessoryDispatch ? await saleAccessoryWarehouse(tx, user) : null);
          if (!locationId) throw new BadRequestException('Indica la sucursal de salida del despacho');
          if (dto.inventoryLocationId && reservedIn && dto.inventoryLocationId !== reservedIn) {
            throw new BadRequestException('El despacho sale de la ubicación en la que se reservó la orden');
          }
          const location = await tx.inventoryLocation.findUnique({ where: { id: locationId } });
          if (!location?.active) throw new BadRequestException('La ubicación no existe o está inactiva');
          if (accessoryDispatch !== (location.type === 'ACCESSORY_WAREHOUSE')) {
            throw new BadRequestException(
              accessoryDispatch ? 'Los accesorios salen de la bodega de accesorios' : 'Los perfiles no salen de la bodega de accesorios',
            );
          }
          await this.requireAssignee(tx, dto.assigneeId, locationId);
          const scopeIds = await profileScope(tx, locationId);
          const seen = new Set<string>();
          for (const input of dto.lines) {
            const line = byId.get(input.salesOrderLineId);
            if (!line) throw new BadRequestException('Un renglón no pertenece a la orden');
            if (seen.has(line.id)) throw new BadRequestException(`El renglón ${line.lineNo} está repetido`);
            seen.add(line.id);
            // Sold without inventory: the warehouse marks it delivered (task).
            if (!line.stockTracked) {
              throw new BadRequestException(`El renglón ${line.lineNo} es retal o se vendió sin inventario: no se despacha con chip; bodega lo marca como entregado en su tarea`);
            }
            const authorised = line.dispatchLines.filter((dl) => dl.dispatch.status !== 'CANCELLED').reduce((total, dl) => total + dl.quantity, 0);
            if (input.quantity > line.quantity - authorised) {
              throw new BadRequestException(`Renglón ${line.lineNo}: quedan ${line.quantity - authorised} ${accessoryDispatch ? 'unidades' : 'perfiles'} por autorizar`);
            }
          }

          // Material for each line: from the order's reservations (confirmed
          // order) or newly reserved for exactly the authorised quantities.
          const plans: { lineId: string; quantity: number; allocations: { bundleId: string; quantity: number }[] }[] = [];
          if (partial) {
            const candidates = new Set<string>();
            for (const input of dto.lines) {
              for (const bundleId of await this.reservations.candidateIds(tx, byId.get(input.salesOrderLineId)!, scopeIds)) candidates.add(bundleId);
            }
            await this.reservations.lockBundles(tx, [...candidates]);
            const taken = new Map<string, number>();
            const shortages: string[] = [];
            for (const input of dto.lines) {
              const line = byId.get(input.salesOrderLineId)!;
              const plan = await this.reservations.plan(tx, line, scopeIds, input.quantity, taken, candidates);
              if (plan.shortage > 0) shortages.push(`Renglón ${line.lineNo} (${line.referenceCode} ${line.finishCode}): faltan ${plan.shortage} perfiles`);
              for (const a of plan.allocations) taken.set(a.bundleId, (taken.get(a.bundleId) ?? 0) + a.quantity);
              plans.push({ lineId: line.id, quantity: input.quantity, allocations: plan.allocations });
            }
            if (shortages.length > 0) {
              throw new ConflictException({ statusCode: 409, message: `No hay existencias disponibles para el despacho parcial. ${shortages.join('; ')}`, shortages });
            }
          } else {
            for (const input of dto.lines) plans.push({ lineId: input.salesOrderLineId, quantity: input.quantity, allocations: [] });
          }

          const dispatch = await tx.dispatch.create({
            data: {
              number: await nextNumber(tx, 'dispatch_number_seq', 'DES'),
              salesOrderId: orderId,
              inventoryLocationId: locationId,
              assigneeId: dto.assigneeId,
              dueAt,
              partial,
              createOperationKey: dto.operationKey,
              createdById: user.id,
            },
          });
          await rememberOperation(tx, 'dispatch', dto.operationKey, dto);
          for (const plan of plans) {
            const dispatchLine = await tx.dispatchLine.create({ data: { dispatchId: dispatch.id, salesOrderLineId: plan.lineId, quantity: plan.quantity } });
            if (partial) {
              for (const a of plan.allocations) {
                await tx.stockReservation.create({
                  data: { bundleId: a.bundleId, salesOrderLineId: plan.lineId, dispatchLineId: dispatchLine.id, quantity: a.quantity, createdById: user.id },
                });
              }
            } else {
              await this.assignOrderReservations(tx, plan.lineId, dispatchLine.id, plan.quantity);
            }
            // Loose profiles first: closed-bundle reservations are swapped for
            // free loose ones of the location, in this same transaction.
            await this.rebalance(tx, dispatch, dispatchLine.id, user.id);
          }
          const summary = dto.lines
            .map((input) => {
              const line = byId.get(input.salesOrderLineId)!;
              return `${input.quantity} ${accessoryDispatch ? 'unid.' : 'perfiles'} ${accessoryDispatch ? (line.referenceDescription ?? line.referenceCode) : line.referenceCode} ${line.finishCode}${line.origin ? ` (${originLabel(line.origin)})` : ''}`;
            })
            .join('; ');
          await tx.task.create({
            data: {
              title: `Despacho ${dispatch.number} · orden ${order.number}`,
              description: `Preparar y confirmar la salida: ${summary}.`,
              dueAt,
              assigneeId: dto.assigneeId,
              createdById: user.id,
              kind: 'DISPATCH',
              dispatchId: dispatch.id,
            },
          });
          // Notice after the data exists, in the same transaction (outbox).
          await enqueue(tx, [{ userId: dto.assigneeId, kind: 'dispatch-assigned', dedupeKey: `dispatch-assigned:${dispatch.id}`, dispatchId: dispatch.id }]);
          await audit(tx, { entity: 'Dispatch', entityId: dispatch.id, action: partial ? 'CREATED_PARTIAL' : 'CREATED', userId: user.id, data: { orderId } });
          return dispatch.id;
        },
        { maxWait: 10000, timeout: 30000 },
      );
      return this.get(id, user);
    } catch (error) {
      if (isLockTimeout(error)) throw new RetryableException('Hay paquetes ocupados por otra operación; reintenta con la misma solicitud.');
      if (isUniqueViolation(error)) {
        const replay = await this.prisma.dispatch.findUnique({ where: { createOperationKey: dto.operationKey } });
        if (replay?.salesOrderId === orderId) {
          await requireSameOperation(this.prisma, 'dispatch', dto.operationKey, dto, `el despacho ${replay.number}`);
          return this.get(replay.id, user);
        }
      }
      throw error;
    }
  }

  // Moves `quantity` of the order line's unassigned reservations to the
  // dispatch line (splitting rows when needed).
  private async assignOrderReservations(tx: Tx, salesOrderLineId: string, dispatchLineId: string, quantity: number) {
    const rows = await tx.stockReservation.findMany({
      where: { salesOrderLineId, dispatchLineId: null, status: 'ACTIVE' },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    let need = quantity;
    for (const row of rows) {
      if (need === 0) break;
      if (row.quantity <= need) {
        await tx.stockReservation.update({ where: { id: row.id }, data: { dispatchLineId } });
        need -= row.quantity;
      } else {
        await tx.stockReservation.update({ where: { id: row.id }, data: { quantity: row.quantity - need } });
        await tx.stockReservation.create({
          data: { bundleId: row.bundleId, salesOrderLineId, dispatchLineId, quantity: need, createdById: row.createdById },
        });
        need = 0;
      }
    }
    if (need > 0) throw new ConflictException('La orden ya no tiene reservado el material de este renglón; revisa la orden');
  }

  // --- Queries ----------------------------------------------------------------

  async list(query: DispatchQueryDto, user: SafeUser) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? DEFAULT_PAGE_SIZE;
    const where: Prisma.DispatchWhereInput = { ...this.scope(user), ...(query.status ? { status: query.status } : {}) };
    const [total, items] = await this.prisma.$transaction([
      this.prisma.dispatch.count({ where }),
      this.prisma.dispatch.findMany({
        where,
        include: {
          salesOrder: { select: { id: true, number: true, customerName: true } },
          inventoryLocation: { select: { id: true, code: true, name: true, type: true, branch: { select: { id: true, name: true } } } },
          assignee: { select: { id: true, name: true } },
          _count: { select: { incidents: { where: { status: 'OPEN' } }, comments: true } },
        },
        orderBy: [{ status: 'asc' }, { dueAt: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    return { items, page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) };
  }

  // Requirements, progress, suggested bundles, picks and incidents. Built
  // from the order lines (never from free task text). No prices.
  async get(id: string, user: SafeUser) {
    const dispatch = await this.prisma.dispatch.findFirst({
      where: { id, ...this.scope(user) },
      include: {
        salesOrder: { select: { id: true, number: true, customerName: true, status: true, createdById: true } },
        inventoryLocation: { select: { id: true, code: true, name: true, type: true, branch: { select: { id: true, name: true } } } },
        assignee: { select: { id: true, name: true } },
        createdBy: { select: { id: true, name: true } },
        confirmedBy: { select: { id: true, name: true } },
        task: { select: { id: true, dueAt: true, completedAt: true, cancelledAt: true } },
        lines: {
          include: {
            salesOrderLine: {
              select: {
                id: true,
                lineNo: true,
                referenceId: true,
                referenceCode: true,
                referenceDescription: true,
                finishCode: true,
                finishDescription: true,
                origin: true,
                supplierName: true,
                lengthMeters: true,
                quantity: true,
              },
            },
            reservations: {
              where: { status: 'ACTIVE' },
              select: {
                quantity: true,
                bundle: {
                  select: {
                    id: true,
                    epc: true,
                    quantity: true,
                    openedAt: true,
                    basket: true,
                    chipless: true,
                    rack: { select: { number: true, aisle: { select: { number: true } } } },
                    inventoryLocation: { select: { name: true } },
                  },
                },
              },
            },
            picks: {
              select: {
                quantity: true,
                bundle: {
                  select: {
                    id: true,
                    epc: true,
                    quantity: true,
                    openedAt: true,
                    chipless: true,
                    lot: { select: { code: true, origin: true, supplier: { select: { name: true } } } },
                    rack: { select: { number: true, aisle: { select: { number: true } } } },
                    inventoryLocation: { select: { name: true } },
                  },
                },
              },
            },
          },
        },
        comments: commentsInclude,
        incidents: { orderBy: [{ status: 'asc' }, { lastSeenAt: 'desc' }], take: 50, include: { resolvedBy: { select: { id: true, name: true } } } },
        movements: { select: { id: true, quantity: true, quantityBefore: true, quantityAfter: true, occurredAt: true, bundle: { select: { epc: true, lot: { select: { code: true, origin: true, supplier: { select: { name: true } } } } } } } },
      },
    });
    if (!dispatch) throw new NotFoundException('El despacho no existe');
    const asked = await this.asksUntrackedLoose(this.prisma, dispatch.inventoryLocationId);
    const accessories = await accessoryReferenceIds(this.prisma, dispatch.lines.map((line) => line.salesOrderLine.referenceId));
    // What the whole dispatch takes from each bundle: one bundle may cover
    // several equal lines and leave complete.
    const takenFrom = new Map<string, number>();
    for (const row of dispatch.lines.flatMap((line) => line.reservations)) takenFrom.set(row.bundle.id, (takenFrom.get(row.bundle.id) ?? 0) + row.quantity);
    const lines = dispatch.lines
      .sort((a, b) => a.salesOrderLine.lineNo - b.salesOrderLine.lineNo)
      .map((line) => {
        const prepared = line.picks.reduce((total, pick) => total + pick.quantity, 0);
        // Loose profiles ASSIGNED to this line (its reservations on opened
        // bundles): material no other order can take, not a general balance.
        const looseReserved = line.reservations.filter((r) => r.bundle.openedAt);
        const looseAssigned = looseReserved.reduce((total, r) => total + r.quantity, 0);
        const loosePrepared = line.picks.filter((pick) => pick.bundle.openedAt).reduce((total, pick) => total + pick.quantity, 0);
        const closedPicked = line.picks.filter((pick) => !pick.bundle.openedAt).reduce((total, pick) => total + pick.quantity, 0);
        const places = [
          ...new Set(looseReserved.map((r) => (r.bundle.rack ? aisleLabel(r.bundle.rack.aisle.number) : null)).filter((p): p is string => p !== null)),
        ];
        return {
          id: line.id,
          lineNo: line.salesOrderLine.lineNo,
          referenceCode: line.salesOrderLine.referenceCode,
          referenceDescription: line.salesOrderLine.referenceDescription,
          accessory: accessories.has(line.salesOrderLine.referenceId),
          supplierCode: accessories.get(line.salesOrderLine.referenceId) ?? null,
          finishCode: line.salesOrderLine.finishCode,
          finishDescription: line.salesOrderLine.finishDescription,
          origin: line.salesOrderLine.origin,
          supplierRequired: line.salesOrderLine.supplierName,
          authorised: line.quantity,
          pieces: line.salesOrderLine.lengthMeters === null ? undefined : {
            lengthMeters: line.salesOrderLine.lengthMeters.toString(),
            total: line.quantity,
            offcut: line.offcutPieces,
            decided: line.offcutPieces !== null,
          },
          // Loose profiles without inventory (docs/bitacora.md#sueltos-sin-inventariar).
          untracked: { asked, quantity: line.untrackedLoose },
          prepared,
          pending: stockNeeded(line) - prepared,
          dispatched: line.dispatchedQuantity,
          loose: {
            assigned: looseAssigned,
            prepared: loosePrepared,
            toTake: looseAssigned - loosePrepared,
            // Still to obtain from closed bundles (read whole, or open one).
            missing: Math.max(0, stockNeeded(line) - looseAssigned - closedPicked),
            places,
            // Where each assigned loose profile is, and whether it never had a
            // chip (docs/bitacora.md#inventario-sin-chip): what the worker goes to take.
            items: [...new Set(looseReserved.map((r) => r.bundle.id))].map((bundleId) => {
              const bundle = looseReserved.find((r) => r.bundle.id === bundleId)!.bundle;
              const assigned = looseReserved.filter((r) => r.bundle.id === bundleId).reduce((total, r) => total + r.quantity, 0);
              const taken = line.picks.filter((pick) => pick.bundle.id === bundleId).reduce((total, pick) => total + pick.quantity, 0);
              return {
                bundleId,
                code: bundle.epc,
                chipless: bundle.chipless,
                assigned,
                toTake: Math.max(0, assigned - taken),
                // Warehouse or store of the branch where it is.
                location: bundle.inventoryLocation.name,
                aisle: bundle.rack?.aisle.number ?? null,
                rack: bundle.rack?.number ?? null,
              };
            }),
          },
          // Bundles already read of which the line needs more profiles (the
          // quantity was lowered, or less was needed when it was read).
          more: line.picks
            .filter((pick) => !pick.bundle.openedAt)
            .map((pick) => ({
              bundleId: pick.bundle.id,
              epc: pick.bundle.epc,
              prepared: pick.quantity,
              quantity: line.reservations.filter((r) => r.bundle.id === pick.bundle.id).reduce((total, r) => total + r.quantity, 0) - pick.quantity,
              location: pick.bundle.inventoryLocation.name,
              aisle: pick.bundle.rack?.aisle.number ?? null,
              rack: pick.bundle.rack?.number ?? null,
            }))
            .filter((item) => item.quantity > 0),
          // Closed bundles reserved for this line and not yet read.
          suggested: line.reservations
            .filter((r) => !r.bundle.openedAt && !line.picks.some((pick) => pick.bundle.id === r.bundle.id))
            .map((r) => ({
              bundleId: r.bundle.id,
              epc: r.bundle.epc,
              quantity: r.quantity,
              bundleQuantity: r.bundle.quantity,
              // Only part of it is needed: open it; the rest stays loose (a
              // basket of accessories never opens: it gives units).
              needsOpening: !r.bundle.basket && takenFrom.get(r.bundle.id)! < r.bundle.quantity,
              basket: r.bundle.basket,
              location: r.bundle.inventoryLocation.name,
              aisle: r.bundle.rack?.aisle.number ?? null,
              rack: r.bundle.rack?.number ?? null,
            })),
          picks: line.picks.map((pick) => ({
            bundleId: pick.bundle.id,
            epc: pick.bundle.epc,
            loose: pick.bundle.openedAt !== null,
            chipless: pick.bundle.chipless,
            quantity: pick.quantity,
            bundleQuantity: pick.bundle.quantity,
            lot: pick.bundle.lot?.code ?? null,
            origin: pick.bundle.lot?.origin ?? null,
            supplier: pick.bundle.lot?.supplier?.name ?? null,
            location: pick.bundle.inventoryLocation.name,
            aisle: pick.bundle.rack?.aisle.number ?? null,
            rack: pick.bundle.rack?.number ?? null,
          })),
        };
      });
    const { lines: _lines, salesOrder, ...rest } = dispatch;
    const openIncidents = dispatch.incidents.filter((incident) => incident.status === 'OPEN').length;
    const answer = {
      ...rest,
      salesOrder: { id: salesOrder.id, number: salesOrder.number, customerName: salesOrder.customerName, status: salesOrder.status },
      lines,
      exitSignature: exitSignature(dispatch.lines.map((line) => ({ ...line, picks: line.picks.map((pick) => ({ bundleId: pick.bundle.id, quantity: pick.quantity })) }))),
      progress: {
        authorised: lines.reduce((t, l) => t + l.authorised, 0),
        prepared: lines.reduce((t, l) => t + l.prepared, 0),
        dispatched: lines.reduce((t, l) => t + l.dispatched, 0),
        openIncidents,
        overdue: dispatch.status === 'OPEN' && dispatch.dueAt.getTime() < Date.now(),
        readyToConfirm: dispatch.status === 'OPEN' && openIncidents === 0 && lines.every((l) => l.pending === 0 && (!l.pieces || l.pieces.decided) && (!l.untracked.asked || l.untracked.quantity !== null)),
      },
    };
    // Origin and supplier of the bundles: only the administrator. What the
    // order requires (older ones) stays for who has to fetch it.
    const shown = hideProvenance(answer, user);
    if (user.role !== 'WAREHOUSE' && user.role !== 'ACCESSORIES') return shown;
    return { ...shown, lines: shown.lines.map((line, index) => ({ ...line, origin: lines[index].origin })) };
  }

  // --- Comments (user, 23/12/2026) ------------------------------------------------

  // Notice to the others concerned: the assignee, the seller of the order and
  // whoever already wrote. Answers the whole conversation.
  async comment(id: string, dto: DispatchCommentDto, user: SafeUser) {
    try {
      await this.prisma.$transaction(async (tx) => {
        const dispatch = await tx.dispatch.findFirst({
          where: { id, ...this.scope(user) },
          select: { assigneeId: true, salesOrder: { select: { createdById: true } }, comments: { select: { authorId: true } } },
        });
        if (!dispatch) throw new NotFoundException('El despacho no existe');
        const comment = await tx.dispatchComment.create({ data: { dispatchId: id, authorId: user.id, text: dto.text, operationKey: dto.operationKey } });
        const others = new Set([dispatch.assigneeId, dispatch.salesOrder.createdById, ...dispatch.comments.map((c) => c.authorId)]);
        others.delete(user.id);
        await enqueue(tx, [...others].map((userId) => ({ userId, kind: 'dispatch-comment' as const, dedupeKey: `dispatch-comment:${comment.id}`, dispatchId: id })));
      });
    } catch (error) {
      // The same comment sent again: it was already saved.
      const saved = isUniqueViolation(error) ? await this.prisma.dispatchComment.findUnique({ where: { operationKey: dto.operationKey } }) : null;
      if (!saved || saved.dispatchId !== id || saved.authorId !== user.id) throw error;
    }
    return this.prisma.dispatchComment.findMany({ where: { dispatchId: id }, ...commentsInclude });
  }

  // --- Scan / observe -----------------------------------------------------------

  // Validates one chip against the dispatch with the same rules for every
  // source. Records the observation (one row per chip and context, with a
  // counter) and, on mismatch, one OPEN incident per chip and kind (repeats
  // only increase its counter; one notification per incident). Handheld
  // reads prepare the bundle; fixed readers only monitor.
  async scan(id: string, epc: string, user: SafeUser | null, context: CaptureContext) {
    try {
      return await this.prisma.$transaction(
        async (tx) => {
          const dispatch = user
            ? await this.lockDispatch(tx, id, user)
            : await this.lockDispatchForDevice(tx, id);
          if (user) await this.assertExecutor(tx, dispatch, user);
          if (dispatch.status !== 'OPEN') throw new ConflictException('El despacho no está abierto');
          return this.scanLocked(tx, dispatch, epc, user, context);
        },
        { maxWait: 10000, timeout: 30000 },
      );
    } catch (error) {
      if (isLockTimeout(error)) throw new RetryableException('El despacho está ocupado por otra lectura; reintenta.');
      throw error;
    }
  }

  async lockDispatchForDevice(tx: Tx, id: string) {
    await setLockTimeout(tx);
    const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "dispatches" WHERE id = ${id} FOR UPDATE`;
    if (rows.length === 0) throw new NotFoundException('El despacho no existe');
    return tx.dispatch.findUniqueOrThrow({ where: { id } });
  }

  async scanLocked(tx: Tx, dispatch: Dispatch, epc: string, user: SafeUser | null, context: CaptureContext) {
    const now = context.observedAt ?? new Date();
    const detections = Math.max(1, context.detections ?? 1);
    const contextKey = context.sessionId ? `session:${context.sessionId}` : `user:${context.userId ?? user?.id ?? 'unknown'}`;
    const readBundle = () => tx.bundle.findUnique({
      where: { epc },
      include: {
        reference: { select: { code: true } },
        finish: { select: { code: true, description: true } },
        inventoryLocation: { select: { code: true, name: true } },
        lot: { select: { origin: true, supplierId: true, supplier: { select: { name: true } } } },
      },
    });
    let bundle = await readBundle();

    const record = async (result: string) => {
      const existing = await tx.readerObservation.findUnique({ where: { dispatchId_contextKey_epc: { dispatchId: dispatch.id, contextKey, epc } } });
      if (existing) {
        await tx.readerObservation.update({ where: { id: existing.id }, data: { count: { increment: detections }, lastSeenAt: now, result } });
      } else {
        await tx.readerObservation.create({
          data: {
            dispatchId: dispatch.id,
            contextKey,
            source: context.source,
            deviceId: context.deviceId ?? null,
            sessionId: context.sessionId ?? null,
            userId: context.userId ?? user?.id ?? null,
            epc,
            result,
            count: detections,
            firstSeenAt: now,
            lastSeenAt: now,
            antenna: context.antenna ?? null,
            rssi: context.rssi ?? null,
          },
        });
      }
    };

    const incident = async (kind: IncidentKind, message: string, bundleId: string | null) => {
      const open = await tx.dispatchIncident.findFirst({ where: { dispatchId: dispatch.id, epc, kind, status: 'OPEN' } });
      if (open) {
        await tx.dispatchIncident.update({ where: { id: open.id }, data: { occurrences: { increment: detections }, lastSeenAt: now } });
        return { ...open, occurrences: open.occurrences + detections, repeated: true };
      }
      const created = await tx.dispatchIncident.create({
        data: { dispatchId: dispatch.id, kind, epc, bundleId, message, source: context.source, occurrences: detections, firstSeenAt: now, lastSeenAt: now },
      });
      const supervisorId = await this.settings.get(SETTING_KEYS.dispatchSupervisorId, tx);
      await enqueue(tx, [
        { userId: dispatch.assigneeId, kind: 'dispatch-incident', dedupeKey: `dispatch-incident:${created.id}`, dispatchId: dispatch.id },
        ...(supervisorId ? [{ userId: supervisorId, kind: 'dispatch-incident' as const, dedupeKey: `dispatch-incident:${created.id}`, dispatchId: dispatch.id }] : []),
      ]);
      return { ...created, repeated: false };
    };

    if (!bundle) {
      await record('UNKNOWN_EPC');
      const created = await incident('UNKNOWN_EPC', `Chip desconocido (${epc}): no corresponde a ningún paquete registrado.`, null);
      return { result: 'INCIDENT' as const, epc, message: created.message, incident: created };
    }

    const confirmedExit = await tx.inventoryMovement.findFirst({ where: { bundleId: bundle.id, dispatchId: { not: null }, dispatch: { salesOrderId: dispatch.salesOrderId } } });
    if (confirmedExit && bundle.quantity === 0) {
      await record('ALREADY_DISPATCHED');
      const created = await incident('ALREADY_DISPATCHED', `El paquete ${epc} ya salió en un despacho confirmado de esta orden.`, bundle.id);
      return { result: 'INCIDENT' as const, epc, message: created.message, incident: created };
    }

    // The incidences «not available» of a chip that is finally accepted no
    // longer hold back the exit; they stay in the history.
    const settle = async () => {
      if (!context.prepare || !user) return;
      await tx.dispatchIncident.updateMany({
        where: { dispatchId: dispatch.id, epc, kind: 'NOT_AVAILABLE', status: 'OPEN' },
        data: { status: 'RESOLVED', resolution: 'El paquete se leyó de nuevo y quedó preparado en este despacho', resolvedById: user.id, resolvedAt: now },
      });
    };

    const lines = await this.requirements(tx, dispatch.id);
    // Every bundle this read may move (the one read and the stock of the equal
    // lines) is locked at once, in id order: two reads never wait for each
    // other. Then the bundle is read again: it may have changed.
    const equal = lines.filter((line) => line.referenceId === bundle!.referenceId && line.finishId === bundle!.finishId);
    const scope = await this.dispatchScope(tx, dispatch.inventoryLocationId);
    if (equal.length > 0) {
      const own = await tx.stockReservation.findMany({ where: { dispatchLineId: { in: equal.map((line) => line.dispatchLineId) }, status: 'ACTIVE' }, select: { bundleId: true } });
      const stock = await this.reservations.candidateIds(tx, { referenceId: bundle.referenceId, finishId: bundle.finishId, origin: null, supplierId: null }, scope.ids);
      await this.reservations.lockBundles(tx, [bundle.id, ...own.map((row) => row.bundleId), ...stock]);
      bundle = (await readBundle())!;
    }

    // Opened bundle: its profiles are loose (no chip to read for them).
    const picked = await tx.dispatchPick.findMany({ where: { dispatchId: dispatch.id, bundleId: bundle.id }, select: { dispatchLineId: true, quantity: true } });
    const alreadyPrepared = async () => {
      const quantity = picked.reduce((total, pick) => total + pick.quantity, 0);
      await record('ALREADY_PREPARED');
      await settle();
      return { result: 'ALREADY_PREPARED' as const, epc, message: `Paquete ya preparado (${quantity} perfiles); la lectura repetida no suma de nuevo.`, quantity };
    };
    if (bundle.openedAt) {
      if (picked.length > 0) return alreadyPrepared();
      await record('OPENED');
      return {
        result: 'OPENED' as const,
        epc,
        message: 'Este paquete ya está abierto: sus perfiles son sueltos. Si la guía del despacho los pide, retíralos y pulsa «Ya los retiré», sin leer chips.',
      };
    }

    // What is committed on this bundle: for the lines of this dispatch and for
    // anything else (other orders and dispatches, material requests, or lines
    // of this same order that are not in this dispatch).
    const reserved = await tx.stockReservation.findMany({
      where: { bundleId: bundle.id, status: 'ACTIVE' },
      select: { quantity: true, dispatchLineId: true },
    });
    const ownOf = (dispatchLineId: string) => reserved.filter((row) => row.dispatchLineId === dispatchLineId).reduce((total, row) => total + row.quantity, 0);
    // Read before: nothing is added, except to a line that has this bundle
    // reserved and still without preparing (taken out and read again).
    let open = lines;
    if (picked.length > 0) {
      open = lines.filter((line) => line.pending > 0 && ownOf(line.dispatchLineId) > 0 && !picked.some((pick) => pick.dispatchLineId === line.dispatchLineId));
      if (open.length === 0) return alreadyPrepared();
    }

    const scanned: ScannedBundle = {
      id: bundle.id,
      epc: bundle.epc,
      referenceId: bundle.referenceId,
      finishId: bundle.finishId,
      referenceCode: bundle.reference.code,
      finishLabel: finishLabel(bundle.finish),
      quantity: bundle.quantity,
      inventoryLocationId: bundle.inventoryLocationId,
      locationLabel: `${bundle.inventoryLocation.code} ${bundle.inventoryLocation.name}`,
      origin: bundle.lot?.origin ?? null,
      supplierId: bundle.lot?.supplierId ?? null,
      supplierName: bundle.lot?.supplier?.name ?? null,
    };
    const match = matchBundle(scanned, open, scope.ids, scope.label);
    if (!match.ok) {
      if (match.kind === 'OTHER') {
        await record('LINE_COMPLETE');
        return { result: 'LINE_COMPLETE' as const, epc, message: match.message };
      }
      await record(match.kind);
      const created = await incident(match.kind, match.message, bundle.id);
      return { result: 'INCIDENT' as const, epc, message: created.message, incident: created };
    }

    // Free profiles: what neither this dispatch nor anyone else holds.
    const free = picked.length > 0 ? 0 : bundle.quantity - reserved.reduce((total, row) => total + row.quantity, 0);
    if (free <= 0 && !match.lines.some((line) => ownOf(line.dispatchLineId) > 0)) {
      await record('NOT_AVAILABLE');
      const created = await incident('NOT_AVAILABLE', `El paquete ${epc} está reservado para ${await this.holderText(tx, bundle.id, dispatch)}; no se puede usar en este despacho.`, bundle.id);
      return { result: 'INCIDENT' as const, epc, message: created.message, incident: created };
    }
    // Loose profiles assigned to a line and not yet prepared go first: a
    // closed bundle only covers what they do not. Stock without chip does
    // not: what has a chip is sold before it.
    const looseToTake = new Map<string, number>();
    for (const line of match.lines) {
      const where = { dispatchLineId: line.dispatchLineId, bundle: { openedAt: { not: null }, chipless: false } };
      const looseHeld = await tx.stockReservation.aggregate({ where: { ...where, status: 'ACTIVE' }, _sum: { quantity: true } });
      const loosePicked = await tx.dispatchPick.aggregate({ where, _sum: { quantity: true } });
      looseToTake.set(line.dispatchLineId, (looseHeld._sum.quantity ?? 0) - (loosePicked._sum.quantity ?? 0));
    }
    const shares = shareBundle(
      match.lines.map((line) => ({
        dispatchLineId: line.dispatchLineId,
        need: Math.max(0, line.pending - looseToTake.get(line.dispatchLineId)!),
        own: ownOf(line.dispatchLineId),
      })),
      free,
    );
    if (shares.length === 0) {
      const line = match.line;
      await record('LOOSE_FIRST');
      return {
        result: 'LOOSE_FIRST' as const,
        epc,
        message: `Renglón ${line.lineNo}: lo que falta se completa con ${looseToTake.get(line.dispatchLineId)} perfiles sueltos ya separados (la guía dice dónde están). No uses este paquete; si los sueltos no aparecen, pulsa «No están todos» en la guía.`,
      };
    }
    const quantity = shares.reduce((total, share) => total + share.quantity, 0);
    const lineNo = match.lines.find((line) => line.dispatchLineId === shares[0].dispatchLineId)!.lineNo;
    await record('MATCH');
    if (!context.prepare) {
      return { result: 'MATCH' as const, epc, lineNo, suggestedQuantity: quantity, message: 'Coincide con el despacho (solo monitoreo: no se prepara automáticamente).' };
    }
    for (const share of shares) {
      await tx.dispatchPick.create({
        data: { dispatchId: dispatch.id, dispatchLineId: share.dispatchLineId, bundleId: bundle.id, quantity: share.quantity, createdById: user!.id },
      });
      // What this line had on other bundles is released for the same amount.
      await this.rebalance(tx, dispatch, share.dispatchLineId, user!.id);
    }
    await settle();
    const total = quantity + picked.reduce((sum, pick) => sum + pick.quantity, 0);
    return {
      result: 'PREPARED' as const,
      epc,
      lineNo,
      quantity,
      message: bundle.basket
        ? `Preparado: ${quantity} unidades de la canasta (tiene ${bundle.quantity}). Ajusta la cantidad si es necesario.`
        : total < bundle.quantity
        ? `Preparado: ${quantity} de ${bundle.quantity} perfiles del paquete. Al confirmar la salida el paquete queda abierto y sus ${bundle.quantity - total} perfiles restantes pasan a sueltos. Ajusta la cantidad si es necesario.`
        : `Preparado: paquete completo de ${total} perfiles.`,
    };
  }

  // Who holds a bundle this dispatch cannot use, to say it on the incidence.
  private async holderText(tx: Tx, bundleId: string, dispatch: Dispatch) {
    const row = await tx.stockReservation.findFirst({
      where: { bundleId, status: 'ACTIVE' },
      orderBy: [{ quantity: 'desc' }, { id: 'asc' }],
      select: {
        dispatchLine: { select: { dispatch: { select: { id: true, number: true } } } },
        salesOrderLine: { select: { salesOrder: { select: { id: true, number: true } } } },
        materialRequestLine: { select: { request: { select: { number: true } } } },
      },
    });
    if (row?.materialRequestLine) return `la solicitud a bodega ${row.materialRequestLine.request.number}`;
    if (row?.dispatchLine && row.dispatchLine.dispatch.id !== dispatch.id) return `el despacho ${row.dispatchLine.dispatch.number}`;
    const order = row?.salesOrderLine?.salesOrder;
    if (order?.id === dispatch.salesOrderId) return 'otro renglón de esta orden que no está en este despacho';
    return order ? `otra orden (${order.number})` : 'otra operación';
  }

  // Lines of the dispatch with what is still pending (authorised − offcuts − picked).
  private async requirements(tx: Tx, dispatchId: string): Promise<DispatchLineRequirement[]> {
    const lines = await tx.dispatchLine.findMany({
      where: { dispatchId },
      include: {
        salesOrderLine: { include: { finish: { select: { code: true, description: true } }, supplier: { select: { name: true } } } },
        picks: { select: { quantity: true } },
      },
    });
    return lines.map((line) => ({
      dispatchLineId: line.id,
      lineNo: line.salesOrderLine.lineNo,
      referenceId: line.salesOrderLine.referenceId,
      finishId: line.salesOrderLine.finishId,
      referenceCode: line.salesOrderLine.referenceCode,
      finishLabel: finishLabel(line.salesOrderLine.finish),
      origin: line.salesOrderLine.origin,
      supplierId: line.salesOrderLine.supplierId,
      supplierName: line.salesOrderLine.supplier?.name ?? line.salesOrderLine.supplierName,
      pending: stockNeeded(line) - line.picks.reduce((total, pick) => total + pick.quantity, 0),
    }));
  }

  // Profiles of a (locked) bundle usable by a dispatch line: its quantity
  // minus ACTIVE reservations of anything else, including order reservations
  // not yet assigned to a dispatch (dispatchLineId NULL: `NOT { dispatchLineId }`
  // would skip them, as NULL <> x is not true in SQL).
  private async freeFor(tx: Tx, bundleId: string, quantity: number, dispatchLineId: string) {
    const others = await tx.stockReservation.aggregate({
      where: { bundleId, status: 'ACTIVE', OR: [{ dispatchLineId: null }, { dispatchLineId: { not: dispatchLineId } }] },
      _sum: { quantity: true },
    });
    return quantity - (others._sum.quantity ?? 0);
  }

  // --- Preparation ------------------------------------------------------------

  // Sets the prepared quantity of a bundle (0 removes it). Explicit
  // quantities allow partial exits of a bundle.
  async setPick(id: string, bundleId: string, quantity: number, user: SafeUser, dispatchLineId?: string) {
    try {
      await this.prisma.$transaction(
        async (tx) => {
          const dispatch = await this.lockDispatch(tx, id, user);
          await this.assertExecutor(tx, dispatch, user);
          if (dispatch.status !== 'OPEN') throw new ConflictException('El despacho no está abierto');
          const found = await tx.dispatchPick.findMany({ where: { dispatchId: id, bundleId, ...(dispatchLineId ? { dispatchLineId } : {}) }, take: 2 });
          if (found.length > 1) throw new BadRequestException('Este paquete cubre varios renglones del despacho: actualiza la página e indica en cuál cambias la cantidad');
          const pick = found.at(0);
          if (!pick) throw new NotFoundException('El paquete no está preparado en este despacho; léelo primero');
          if (quantity === 0) {
            await tx.dispatchPick.delete({ where: { id: pick.id } });
          } else {
            await this.reservations.lockBundles(tx, [bundleId]);
            const bundle = await tx.bundle.findUniqueOrThrow({ where: { id: bundleId } });
            if (quantity > bundle.quantity) throw new BadRequestException(`El paquete solo tiene ${bundle.quantity} perfiles`);
            const line = await tx.dispatchLine.findUniqueOrThrow({ where: { id: pick.dispatchLineId }, include: { picks: true } });
            const others = line.picks.filter((p) => p.bundleId !== bundleId).reduce((total, p) => total + p.quantity, 0);
            if (others + quantity > stockNeeded(line)) {
              throw new BadRequestException(`Supera lo autorizado para el renglón (${stockNeeded(line)} perfiles; ya preparados ${others})`);
            }
            const free = await this.freeFor(tx, bundleId, bundle.quantity, line.id);
            if (quantity > free) throw new ConflictException(`Solo ${free} perfiles de este paquete están libres para este despacho`);
            await tx.dispatchPick.update({ where: { id: pick.id }, data: { quantity } });
          }
          await this.rebalance(tx, dispatch, pick.dispatchLineId, user.id);
        },
        { maxWait: 10000, timeout: 30000 },
      );
      return this.get(id, user);
    } catch (error) {
      if (isLockTimeout(error)) throw new RetryableException('El despacho está ocupado; reintenta.');
      throw error;
    }
  }

  // Keeps the ACTIVE reservations of a dispatch line equal to its authorised
  // quantity and aligned with the picks: picked bundles hold exactly their
  // picked profiles; the remainder uses LOOSE profiles first (the line's own,
  // then free loose profiles of the location), then closed bundles (the
  // line's own, then free ones FIFO) and only then stock WITHOUT a chip
  // (docs/bitacora.md#inventario-sin-chip: what has a chip is sold first). Every involved bundle is locked in
  // one statement, in id order, before anything is read, and the swap happens
  // in the caller's transaction: reserved material is never free for another
  // order in between, and no profile is reserved twice (locks + deferred
  // trigger).
  private async rebalance(tx: Tx, dispatch: Dispatch, dispatchLineId: string, userId: string) {
    const line = await tx.dispatchLine.findUniqueOrThrow({ where: { id: dispatchLineId }, include: { picks: true, salesOrderLine: true } });
    const current = await tx.stockReservation.findMany({ where: { dispatchLineId, status: 'ACTIVE' }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
    const picks = new Map(line.picks.map((pick) => [pick.bundleId, pick.quantity]));
    const scopeIds = await profileScope(tx, dispatch.inventoryLocationId);
    const eligible = await tx.bundle.findMany({ where: eligibleWhere(line.salesOrderLine, scopeIds), select: { id: true } });
    const involved = new Set<string>([...picks.keys(), ...current.map((row) => row.bundleId), ...eligible.map((bundle) => bundle.id)]);
    await this.reservations.lockBundles(tx, [...involved]);
    // Read again after the lock: quantities, openings and places may have changed.
    const candidates = await tx.bundle.findMany({
      where: { ...eligibleWhere(line.salesOrderLine, scopeIds), id: { in: [...involved] } },
      select: { id: true, quantity: true, openedAt: true, chipless: true },
      orderBy: USE_ORDER,
    });

    const target = new Map(picks);
    let remainder = stockNeeded(line) - [...picks.values()].reduce((total, q) => total + q, 0);
    const currentByBundle = new Map<string, number>();
    for (const row of current) currentByBundle.set(row.bundleId, (currentByBundle.get(row.bundleId) ?? 0) + row.quantity);
    const take = async (bundle: { id: string; quantity: number }) => {
      if (remainder <= 0) return;
      // Free for this line (its own reservations included) minus what the
      // target already holds on it (e.g. its pick).
      const room = (await this.freeFor(tx, bundle.id, bundle.quantity, dispatchLineId)) - (target.get(bundle.id) ?? 0);
      if (room <= 0) return;
      const used = Math.min(room, remainder);
      target.set(bundle.id, (target.get(bundle.id) ?? 0) + used);
      remainder -= used;
    };
    const ownFirst = <T extends { id: string }>(list: T[]) => [...list.filter((b) => currentByBundle.has(b.id)), ...list.filter((b) => !currentByBundle.has(b.id))];
    // Loose profiles reported as missing in this dispatch: only if there is
    // nothing else (missingLoose refuses it then).
    const found = candidates.filter((b) => !dispatch.missingBundleIds.includes(b.id));
    for (const bundle of ownFirst(found.filter((b) => b.openedAt && !b.chipless))) await take(bundle);
    for (const bundle of ownFirst(found.filter((b) => !b.openedAt))) await take(bundle);
    for (const bundle of ownFirst(found.filter((b) => b.chipless))) await take(bundle);
    for (const bundle of candidates.filter((b) => dispatch.missingBundleIds.includes(b.id))) await take(bundle);
    if (remainder > 0) {
      throw new ConflictException('No hay existencias libres para mantener reservada la cantidad autorizada de este renglón');
    }
    // Apply: rows whose quantity changes are released and replaced (history).
    const now = new Date();
    for (const bundleId of new Set([...target.keys(), ...currentByBundle.keys()])) {
      const want = target.get(bundleId) ?? 0;
      const have = currentByBundle.get(bundleId) ?? 0;
      if (want === have) continue;
      await tx.stockReservation.updateMany({ where: { dispatchLineId, bundleId, status: 'ACTIVE' }, data: { status: 'RELEASED', closedAt: now } });
      if (want > 0) {
        await tx.stockReservation.create({
          data: { bundleId, salesOrderLineId: line.salesOrderLineId, dispatchLineId, quantity: want, createdById: userId },
        });
      }
    }
  }

  // --- Loose profiles -----------------------------------------------------------

  async setPieces(id: string, lineId: string, offcut: number, user: SafeUser) {
    await this.inLockedOpenDispatch(id, user, async (tx, dispatch) => {
      const line = await tx.dispatchLine.findFirst({
        where: { id: lineId, dispatchId: id },
        include: { salesOrderLine: { select: { lengthMeters: true, lineNo: true } }, picks: { select: { quantity: true } } },
      });
      if (!line) throw new NotFoundException('El renglón no pertenece a este despacho');
      if (line.salesOrderLine.lengthMeters === null) throw new BadRequestException('Solo aplica a piezas de menos de 6 m');
      // Loose profiles without inventory already answered also take pieces.
      const untracked = line.untrackedLoose ?? 0;
      if (offcut + untracked > line.quantity) {
        throw new BadRequestException(
          untracked
            ? `Solo hay ${line.quantity} piezas y ${untracked} salen de sueltos sin inventariar: el retal puede ser hasta ${line.quantity - untracked}`
            : `Solo hay ${line.quantity} piezas en este renglón`,
        );
      }
      if (offcut === line.offcutPieces) return;
      const fromStock = line.quantity - offcut - untracked;
      const excess = line.picks.reduce((sum, pick) => sum + pick.quantity, 0) - fromStock;
      if (excess > 0) throw new ConflictException(`Quita primero ${excess} de los perfiles preparados en «Corregir cantidades»`);
      await tx.dispatchLine.update({ where: { id: lineId }, data: { offcutPieces: offcut } });
      await this.rebalance(tx, dispatch, lineId, user.id);
      await audit(tx, {
        entity: 'Dispatch', entityId: id, action: 'OFFCUT_PIECES', userId: user.id,
        data: { lineId, lineNo: line.salesOrderLine.lineNo, previous: line.offcutPieces, offcut, fromStock },
      });
    });
    return this.get(id, user);
  }

  // Applies the loose-first rule to every line of an OPEN dispatch (e.g. after
  // a bundle was opened, or when the dispatch is shown to its executor).
  // Loose profiles WITHOUT inventory (docs/bitacora.md#sueltos-sin-inventariar,
  // user, 17/12/2026): the store's loose profiles from before the system were
  // never counted. Before taking stock, the warehouse says how many it took
  // for this line: they are delivered but never add to or subtract from the
  // inventory, so only the rest is reserved and prepared from stock.
  async setUntrackedLoose(id: string, lineId: string, quantity: number, user: SafeUser) {
    await this.inLockedOpenDispatch(id, user, async (tx, dispatch) => {
      const line = await tx.dispatchLine.findFirst({
        where: { id: lineId, dispatchId: id },
        include: { salesOrderLine: { select: { lineNo: true } }, picks: { select: { quantity: true } } },
      });
      if (!line) throw new NotFoundException('El renglón no pertenece a este despacho');
      // An answer given before the question was turned off can still be
      // corrected (it still counts at the exit).
      if (line.untrackedLoose === null && !(await this.asksUntrackedLoose(tx, dispatch.inventoryLocationId))) {
        throw new BadRequestException('Este despacho no pregunta por sueltos sin inventariar');
      }
      const room = line.quantity - (line.offcutPieces ?? 0);
      if (quantity > room) throw new BadRequestException(`El renglón tiene ${room} ${line.offcutPieces ? 'perfiles de tira' : 'perfiles'}: no pueden ser más los sueltos sin inventariar`);
      if (quantity === line.untrackedLoose) return;
      const fromStock = room - quantity;
      const excess = line.picks.reduce((sum, pick) => sum + pick.quantity, 0) - fromStock;
      if (excess > 0) throw new ConflictException(`Quita primero ${excess} de los perfiles preparados en «Corregir cantidades»`);
      await tx.dispatchLine.update({ where: { id: lineId }, data: { untrackedLoose: quantity } });
      await this.rebalance(tx, dispatch, lineId, user.id);
      await audit(tx, {
        entity: 'Dispatch', entityId: id, action: 'UNTRACKED_LOOSE', userId: user.id,
        data: { lineId, lineNo: line.salesOrderLine.lineNo, previous: line.untrackedLoose, untracked: quantity, fromStock },
      });
    });
    return this.get(id, user);
  }

  // Profile dispatches of a branch with a store ask for them, unless the
  // administrator turned it off.
  private async asksUntrackedLoose(client: Tx | PrismaService, inventoryLocationId: string) {
    const location = await client.inventoryLocation.findUniqueOrThrow({ where: { id: inventoryLocationId }, select: { type: true, branchId: true } });
    if (location.type === 'ACCESSORY_WAREHOUSE') return false;
    if (!(await this.settings.asksUntrackedLoose(client))) return false;
    return (await client.inventoryLocation.count({ where: { branchId: location.branchId, type: 'RETAIL_STORE', active: true } })) > 0;
  }

  // What left as loose profiles without inventory (confirmed dispatches), for
  // the administrator to audit.
  async untrackedLooseReport(query: { from?: string; to?: string }) {
    const day = (value: string | undefined, end: boolean) => {
      if (!value) return undefined;
      const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
      // A real calendar day (no 2026-13-01 nor 2026-02-31).
      const check = parts ? new Date(Date.UTC(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3]))) : null;
      if (!parts || !check || Number.isNaN(check.getTime()) || check.toISOString().slice(0, 10) !== value || Number(parts[1]) < 2000) {
        throw new BadRequestException(`Fecha inválida «${value}»: usa AAAA-MM-DD con un día que exista`);
      }
      return new Date(`${value}T${end ? '23:59:59.999' : '00:00:00.000'}-05:00`);
    };
    const from = day(query.from, false);
    const to = day(query.to, true);
    const where: Prisma.DispatchLineWhereInput = {
      untrackedLoose: { gt: 0 },
      dispatch: { status: 'CONFIRMED', confirmedAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } },
    };
    const all = await this.prisma.dispatchLine.aggregate({ where, _sum: { untrackedLoose: true }, _count: true });
    const rows = await this.prisma.dispatchLine.findMany({
      where,
      select: {
        quantity: true,
        untrackedLoose: true,
        dispatch: {
          select: {
            id: true,
            number: true,
            confirmedAt: true,
            confirmedBy: { select: { name: true } },
            assignee: { select: { name: true } },
            inventoryLocation: { select: { branch: { select: { name: true } } } },
            salesOrder: { select: { id: true, number: true, customerName: true } },
          },
        },
        salesOrderLine: { select: { lineNo: true, referenceCode: true, referenceDescription: true, finishCode: true, finishDescription: true } },
      },
      orderBy: [{ dispatch: { confirmedAt: 'desc' } }, { id: 'asc' }],
      take: REPORT_LIMIT,
    });
    return {
      // Over the whole period, also when only the latest rows are listed.
      total: all._sum.untrackedLoose ?? 0,
      lines: all._count,
      truncated: all._count > rows.length,
      rows: rows.map((row) => ({
        dispatchId: row.dispatch.id,
        dispatchNumber: row.dispatch.number,
        confirmedAt: row.dispatch.confirmedAt,
        confirmedBy: row.dispatch.confirmedBy?.name ?? null,
        assignee: row.dispatch.assignee.name,
        branch: row.dispatch.inventoryLocation.branch.name,
        orderId: row.dispatch.salesOrder.id,
        orderNumber: row.dispatch.salesOrder.number,
        customerName: row.dispatch.salesOrder.customerName,
        lineNo: row.salesOrderLine.lineNo,
        referenceCode: row.salesOrderLine.referenceCode,
        referenceDescription: row.salesOrderLine.referenceDescription,
        finishCode: row.salesOrderLine.finishCode,
        finishDescription: row.salesOrderLine.finishDescription,
        authorised: row.quantity,
        untracked: row.untrackedLoose ?? 0,
      })),
    };
  }

  async refreshLoose(id: string, user: SafeUser) {
    await this.inLockedOpenDispatch(id, user, async (tx, dispatch) => {
      for (const line of await tx.dispatchLine.findMany({ where: { dispatchId: id }, select: { id: true } })) {
        await this.rebalance(tx, dispatch, line.id, user.id);
      }
    });
    return this.get(id, user);
  }

  // «Ya retiré los sueltos»: prepares, without reading any chip, exactly the
  // loose profiles assigned to each line. The client sends the quantities it
  // showed; if the assignment changed meanwhile nothing is prepared (409) and
  // the screen shows the new instruction. Repeating it changes nothing.
  async prepareLoose(id: string, dto: PrepareLooseDto, user: SafeUser) {
    await this.inLockedOpenDispatch(id, user, async (tx, dispatch) => {
      const lines = await tx.dispatchLine.findMany({ where: { dispatchId: id }, include: { salesOrderLine: { select: { lineNo: true } } } });
      for (const line of lines) await this.rebalance(tx, dispatch, line.id, user.id);
      const expected = new Map(dto.lines.map((line) => [line.dispatchLineId, line.quantity]));
      for (const dispatchLineId of expected.keys()) {
        if (!lines.some((line) => line.id === dispatchLineId)) throw new BadRequestException('Un renglón no pertenece a este despacho');
      }
      let prepared = 0;
      for (const line of lines) {
        const loose = await tx.stockReservation.findMany({
          where: { dispatchLineId: line.id, status: 'ACTIVE', bundle: { openedAt: { not: null } } },
          select: { bundleId: true, quantity: true },
        });
        const assigned = loose.reduce((total, row) => total + row.quantity, 0);
        if (!expected.has(line.id)) continue;
        if (assigned !== expected.get(line.id)) {
          throw new ConflictException(
            `Renglón ${line.salesOrderLine.lineNo}: los sueltos asignados cambiaron (ahora ${assigned}). Revisa el aviso y confirma de nuevo; no se preparó nada.`,
          );
        }
        const byBundle = new Map<string, number>();
        for (const row of loose) byBundle.set(row.bundleId, (byBundle.get(row.bundleId) ?? 0) + row.quantity);
        for (const [bundleId, quantity] of byBundle) {
          const pick = await tx.dispatchPick.findUnique({ where: { dispatchId_bundleId_dispatchLineId: { dispatchId: id, bundleId, dispatchLineId: line.id } } });
          if (pick?.quantity === quantity) continue;
          if (pick) await tx.dispatchPick.update({ where: { id: pick.id }, data: { quantity } });
          else await tx.dispatchPick.create({ data: { dispatchId: id, dispatchLineId: line.id, bundleId, quantity, createdById: user.id } });
          prepared += quantity - (pick?.quantity ?? 0);
        }
        await this.rebalance(tx, dispatch, line.id, user.id);
      }
      if (prepared > 0) await audit(tx, { entity: 'Dispatch', entityId: id, action: 'LOOSE_PREPARED', userId: user.id, data: { profiles: prepared } });
    });
    return this.get(id, user);
  }

  // «No están todos»: the worker found fewer loose profiles than the system
  // says. What was found is prepared, the rest is covered with other material
  // and the reviewer gets a task to count: the stock is not touched here.
  async missingLoose(id: string, dto: MissingLooseDto, user: SafeUser) {
    await this.inLockedOpenDispatch(id, user, async (tx, dispatch) => {
      const lines = await tx.dispatchLine.findMany({ where: { dispatchId: id }, include: { salesOrderLine: true, picks: true } });
      const line = lines.find((item) => item.id === dto.dispatchLineId);
      if (!line) throw new BadRequestException('El renglón no pertenece a este despacho');
      const bundle = await tx.bundle.findUnique({ where: { id: dto.bundleId }, include: { inventoryLocation: { select: { name: true } }, rack: { select: { number: true, aisle: { select: { number: true } } } } } });
      if (!bundle?.openedAt) throw new BadRequestException('Solo aplica a perfiles sueltos');
      const pick = line.picks.find((item) => item.bundleId === bundle.id);
      const held = await tx.stockReservation.aggregate({ where: { dispatchLineId: line.id, bundleId: bundle.id, status: 'ACTIVE' }, _sum: { quantity: true } });
      const toTake = (held._sum.quantity ?? 0) - (pick?.quantity ?? 0);
      // The same report again (double click, lost answer).
      if (toTake === 0 && dispatch.missingBundleIds.includes(bundle.id)) return;
      if (toTake !== dto.expected) throw new ConflictException('Los sueltos asignados cambiaron. Revisa el aviso y vuelve a intentarlo; no se cambió nada.');
      if (dto.found >= toTake) throw new BadRequestException(`Si encontraste los ${toTake}, pulsa «Ya los retiré»`);
      if (dto.found > 0) {
        if (pick) await tx.dispatchPick.update({ where: { id: pick.id }, data: { quantity: pick.quantity + dto.found } });
        else await tx.dispatchPick.create({ data: { dispatchId: id, dispatchLineId: line.id, bundleId: bundle.id, quantity: dto.found, createdById: user.id } });
      }
      const updated = await tx.dispatch.update({ where: { id }, data: { missingBundleIds: [...new Set([...dispatch.missingBundleIds, bundle.id])] } });
      for (const item of lines) await this.rebalance(tx, updated, item.id, user.id);
      // Nothing else covers it: only what is already prepared may stay there.
      const still = await tx.stockReservation.aggregate({ where: { dispatchLineId: { in: lines.map((item) => item.id) }, bundleId: bundle.id, status: 'ACTIVE' }, _sum: { quantity: true } });
      const prepared = await tx.dispatchPick.aggregate({ where: { dispatchId: id, bundleId: bundle.id }, _sum: { quantity: true } });
      if ((still._sum.quantity ?? 0) > (prepared._sum.quantity ?? 0)) {
        throw new ConflictException('No hay más material libre para reemplazar esos sueltos. Avisa a ventas o a administración; no se cambió nada.');
      }
      const reviewer = await this.looseReviewer(tx, dispatch);
      const place = `${bundle.inventoryLocation.name}${bundle.rack ? ` · ${aisleLabel(bundle.rack.aisle.number)}` : ''}`;
      const now = new Date();
      await tx.task.create({
        data: {
          title: `Contar sueltos: no aparecieron en ${dispatch.number}`,
          description:
            `${line.salesOrderLine.referenceCode} · ${line.salesOrderLine.finishDescription ?? line.salesOrderLine.finishCode}, ${bundle.epc}, en ${place}: ` +
            `el despacho necesitaba ${toTake} y se ${dto.found === 1 ? 'encontró' : 'encontraron'} ${dto.found}. El sistema tiene ${bundle.quantity} en total. Cuéntalos y corrige la cantidad con un ajuste.`,
          dueAt: new Date(now.getTime() + 24 * 3_600_000),
          assigneeId: reviewer,
          createdById: user.id,
          kind: 'INCOMPLETE_BUNDLE',
        },
      });
      await enqueue(tx, [{ userId: reviewer, kind: 'dispatch-incident', dedupeKey: `loose-missing:${id}:${bundle.id}`, dispatchId: id }]);
      await audit(tx, { entity: 'Dispatch', entityId: id, action: 'LOOSE_MISSING', userId: user.id, data: { lineId: line.id, bundleId: bundle.id, epc: bundle.epc, expected: toTake, found: dto.found } });
    });
    return this.get(id, user);
  }

  // Who reviews incomplete bundles; without one, the oldest administrator.
  private async looseReviewer(tx: Tx, dispatch: Dispatch) {
    const configured = await this.settings.get(SETTING_KEYS.incompleteReviewerId, tx);
    const reviewer = configured ? await tx.user.findUnique({ where: { id: configured }, select: { id: true, active: true } }) : null;
    if (reviewer?.active) return reviewer.id;
    const admin = await tx.user.findFirst({ where: { active: true, role: 'ADMIN' }, select: { id: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
    return admin?.id ?? dispatch.createdById;
  }

  private async inLockedOpenDispatch(id: string, user: SafeUser, work: (tx: Tx, dispatch: Dispatch) => Promise<void>) {
    try {
      await this.prisma.$transaction(
        async (tx) => {
          const dispatch = await this.lockDispatch(tx, id, user);
          await this.assertExecutor(tx, dispatch, user);
          if (dispatch.status !== 'OPEN') throw new ConflictException('El despacho no está abierto');
          await work(tx, dispatch);
        },
        { maxWait: 10000, timeout: 30000 },
      );
    } catch (error) {
      if (isLockTimeout(error)) throw new RetryableException('El despacho o sus perfiles están ocupados por otra operación; reintenta.');
      throw error;
    }
  }

  // --- Confirmation -------------------------------------------------------------

  // Physical exit confirmed by the operator. In ONE transaction: final
  // validation, EXIT movements, reservations consumed, dispatched quantities,
  // task completion, order completion and persisted notices. Idempotent with
  // the operationKey; a second confirmation with another key is refused.
  async confirm(id: string, operationKey: string, user: SafeUser, shown?: string) {
    try {
      await this.prisma.$transaction(
        async (tx) => {
          // Order first, then the dispatch: the same lock order as cancelling
          // the order (which cancels its dispatches). The other way round both
          // transactions wait for each other (deadlock), or the cancellation
          // overwrites an exit that was just confirmed.
          await this.lockOrderOf(tx, id);
          const dispatch = await this.lockDispatch(tx, id, user);
          await this.assertExecutor(tx, dispatch, user);
          if (dispatch.status === 'CONFIRMED') {
            if (dispatch.confirmOperationKey === operationKey) return;
            throw new ConflictException('El despacho ya estaba confirmado; no se registra otra salida');
          }
          if (dispatch.status === 'CANCELLED') throw new ConflictException('El despacho está cancelado');
          const order = await tx.salesOrder.findUniqueOrThrow({ where: { id: dispatch.salesOrderId } });
          if (order.status === 'CANCELLED') throw new ConflictException('La orden está cancelada');
          const openIncidents = await tx.dispatchIncident.count({ where: { dispatchId: id, status: 'OPEN' } });
          if (openIncidents > 0) throw new ConflictException(`Hay ${openIncidents} incidencia(s) abierta(s): resuélvelas antes de confirmar la salida`);

          const lines = await tx.dispatchLine.findMany({ where: { dispatchId: id }, include: { picks: true, salesOrderLine: { include: { finish: true, supplier: true } } } });
          if (shown !== undefined && shown !== exitSignature(lines)) {
            throw new ConflictException('Lo preparado cambió desde que lo revisaste (otra persona lo modificó). Mira de nuevo qué sale y confirma; no se descontó nada.');
          }
          const asked = await this.asksUntrackedLoose(tx, dispatch.inventoryLocationId);
          for (const line of lines) {
            const prepared = line.picks.reduce((total, pick) => total + pick.quantity, 0);
            if (line.salesOrderLine.lengthMeters !== null && line.offcutPieces === null) {
              throw new ConflictException(`Renglón ${line.salesOrderLine.lineNo}: indica cuántas piezas salen de tira y de retal`);
            }
            if (asked && line.untrackedLoose === null) {
              throw new ConflictException(`Renglón ${line.salesOrderLine.lineNo}: indica cuántos sueltos sin inventariar tomaste del almacén (0 si no hay)`);
            }
            if (prepared !== stockNeeded(line)) {
              throw new ConflictException(`Renglón ${line.salesOrderLine.lineNo}: preparados ${prepared} de ${stockNeeded(line)} perfiles; completa la preparación antes de confirmar`);
            }
          }
          const picks = lines.flatMap((line) => line.picks.map((pick) => ({ ...pick, line })));
          await this.reservations.lockBundles(tx, picks.map((pick) => pick.bundleId));
          const scope = await this.dispatchScope(tx, dispatch.inventoryLocationId);
          const now = new Date();
          const stores = new Map<string, string | null>();
          for (const bundleId of [...new Set(picks.map((pick) => pick.bundleId))].sort((a, b) => a.localeCompare(b))) {
            // One exit per bundle, also when it covers several lines.
            const own = picks.filter((pick) => pick.bundleId === bundleId);
            const leaving = own.reduce((total, pick) => total + pick.quantity, 0);
            const bundle = await tx.bundle.findUniqueOrThrow({
              where: { id: bundleId },
              include: { reference: true, finish: true, inventoryLocation: true, lot: { include: { supplier: true } } },
            });
            // Final validation with current data.
            for (const pick of own) {
              const match = matchBundle(
                {
                  id: bundle.id,
                  epc: bundle.epc,
                  referenceId: bundle.referenceId,
                  finishId: bundle.finishId,
                  referenceCode: bundle.reference.code,
                  finishLabel: finishLabel(bundle.finish),
                  quantity: bundle.quantity,
                  inventoryLocationId: bundle.inventoryLocationId,
                  locationLabel: bundle.inventoryLocation.name,
                  origin: bundle.lot?.origin ?? null,
                  supplierId: bundle.lot?.supplierId ?? null,
                  supplierName: bundle.lot?.supplier?.name ?? null,
                },
                [
                  {
                    dispatchLineId: pick.line.id,
                    lineNo: pick.line.salesOrderLine.lineNo,
                    referenceId: pick.line.salesOrderLine.referenceId,
                    finishId: pick.line.salesOrderLine.finishId,
                    referenceCode: pick.line.salesOrderLine.referenceCode,
                    finishLabel: finishLabel(pick.line.salesOrderLine.finish),
                    origin: pick.line.salesOrderLine.origin,
                    supplierId: pick.line.salesOrderLine.supplierId,
                    supplierName: pick.line.salesOrderLine.supplier?.name ?? null,
                    pending: pick.quantity,
                  },
                ],
                scope.ids,
                scope.label,
              );
              if (!match.ok) throw new ConflictException(`Paquete ${bundle.epc}: ${match.message}`);
              const reserved = await tx.stockReservation.aggregate({ where: { dispatchLineId: pick.line.id, bundleId: bundle.id, status: 'ACTIVE' }, _sum: { quantity: true } });
              if ((reserved._sum.quantity ?? 0) !== pick.quantity) {
                throw new ConflictException(`La reserva del paquete ${bundle.epc} no coincide con lo preparado; vuelve a leerlo`);
              }
            }
            if (leaving > bundle.quantity) throw new ConflictException(`El paquete ${bundle.epc} ya no tiene ${leaving} perfiles`);
            // A closed bundle that leaves only in part is opened here: the rest
            // of its profiles becomes loose (and goes to the store, below).
            const openedHere = !bundle.openedAt && !bundle.basket && leaving < bundle.quantity;
            if (openedHere) {
              await tx.bundle.update({ where: { id: bundle.id }, data: { openedAt: now, openedById: user.id } });
              await tx.inventoryMovement.create({
                data: {
                  bundleId: bundle.id,
                  type: 'OPENING',
                  quantity: bundle.quantity,
                  quantityBefore: bundle.quantity,
                  quantityAfter: bundle.quantity,
                  sourceLocationId: bundle.inventoryLocationId,
                  sourceRackId: bundle.rackId,
                  occurredAt: now,
                  performedById: user.id,
                  reason: `Abierto al confirmar el despacho ${dispatch.number}: salen ${leaving} de ${bundle.quantity} perfiles; el resto queda suelto`,
                  operationKey: `dispatch:${operationKey}:${bundle.id}:open`,
                },
              });
            }
            const quantityAfter = bundle.quantity - leaving;
            await tx.bundle.update({ where: { id: bundle.id }, data: { quantity: quantityAfter } });
            await tx.inventoryMovement.create({
              data: {
                bundleId: bundle.id,
                type: 'EXIT',
                quantity: leaving,
                quantityBefore: bundle.quantity,
                quantityAfter,
                sourceLocationId: bundle.inventoryLocationId,
                sourceRackId: bundle.rackId,
                occurredAt: now,
                performedById: user.id,
                reason: `Despacho ${dispatch.number} · orden ${order.number}`,
                operationKey: `dispatch:${operationKey}:${bundle.id}`,
                dispatchId: id,
              },
            });
            await tx.stockReservation.updateMany({ where: { dispatchLineId: { in: own.map((pick) => pick.line.id) }, bundleId: bundle.id, status: 'ACTIVE' }, data: { status: 'CONSUMED', closedAt: now } });
            if (openedHere && quantityAfter > 0) {
              await this.remainderToStore(tx, { ...bundle, quantity: quantityAfter }, bundle.inventoryLocation, dispatch.number, `dispatch:${operationKey}:${bundle.id}:store`, now, user.id, stores);
            }
          }
          for (const line of lines) {
            await tx.dispatchLine.update({ where: { id: line.id }, data: { dispatchedQuantity: line.quantity } });
          }
          await tx.dispatch.update({ where: { id }, data: { status: 'CONFIRMED', confirmedAt: now, confirmedById: user.id, confirmOperationKey: operationKey } });
          await tx.task.updateMany({ where: { dispatchId: id, completedAt: null, cancelledAt: null }, data: { completedAt: now } });
          await tx.readerSession.updateMany({ where: { dispatchId: id, status: 'OPEN' }, data: { status: 'CLOSED', closedAt: now } });

          // Order completed when every line is delivered (dispatched, or marked
          // delivered if sold without inventory).
          const complete = await completeOrderIfDelivered(tx, order.id, now);
          await enqueue(tx, [{ userId: order.createdById, kind: 'dispatch-confirmed', dedupeKey: `dispatch-confirmed:${id}`, dispatchId: id }]);
          await audit(tx, { entity: 'Dispatch', entityId: id, action: 'CONFIRMED', userId: user.id, data: { orderCompleted: complete } });
        },
        { maxWait: 10000, timeout: 30000 },
      );
      return this.get(id, user);
    } catch (error) {
      if (isLockTimeout(error)) throw new RetryableException('El despacho está ocupado por otra operación; reintenta con la misma solicitud.');
      if (isUniqueViolation(error)) {
        const current = await this.prisma.dispatch.findUnique({ where: { id } });
        if (current?.confirmOperationKey === operationKey) return this.get(id, user);
      }
      throw error;
    }
  }

  // The rest of a bundle opened by this dispatch in a warehouse goes to the
  // store of that branch (user, 18/12/2026): there it is sold as loose
  // profiles. Only when the branch has exactly one active store; never with
  // a reservation of a material request on it (those take from the
  // warehouse). Recorded as a TRANSFER of the same confirmation.
  private async remainderToStore(
    tx: Tx,
    bundle: Prisma.BundleGetPayload<object>,
    from: { type: string; branchId: string },
    dispatchNumber: string,
    operationKey: string,
    now: Date,
    userId: string,
    stores: Map<string, string | null>,
  ) {
    if (from.type !== 'WAREHOUSE') return;
    if (!stores.has(from.branchId)) {
      const found = await tx.inventoryLocation.findMany({ where: { branchId: from.branchId, type: 'RETAIL_STORE', active: true }, select: { id: true }, take: 2 });
      stores.set(from.branchId, found.length === 1 ? found[0].id : null);
    }
    const storeId = stores.get(from.branchId);
    if (!storeId) return;
    const held = await tx.stockReservation.count({ where: { bundleId: bundle.id, status: 'ACTIVE', materialRequestLineId: { not: null } } });
    if (held > 0) return;
    const place = await requirePlace(tx, storeId, null);
    const transfer = await moveBundle(tx, bundle, place, `Sobrante del paquete abierto en el despacho ${dispatchNumber}: pasa a ${place.location.name}`);
    await tx.inventoryMovement.create({ data: { ...transfer, bundleId: bundle.id, occurredAt: now, performedById: userId, operationKey } });
  }

  // --- Cancellation, reassignment, incidents ----------------------------------

  async cancel(id: string, reason: string, user: SafeUser) {
    await this.prisma.$transaction(async (tx) => {
      const dispatch = await this.lockDispatch(tx, id, user);
      if (user.role !== 'ADMIN' && user.role !== 'SALES' && user.role !== 'ACCESSORIES') throw new ForbiddenException('Solo ventas o administración cancelan despachos');
      if (dispatch.status !== 'OPEN') throw new ConflictException('Solo se cancela un despacho abierto; las salidas confirmadas se conservan');
      const order = await tx.salesOrder.findUniqueOrThrow({ where: { id: dispatch.salesOrderId } });
      // A replacement dispatch needs the full reservation again: pieces marked
      // «de retal» released theirs, so they are reserved back.
      let shortage = false;
      if (order.status === 'CONFIRMED') {
        const split = await tx.dispatchLine.findMany({
          where: { dispatchId: id, OR: [{ offcutPieces: { gt: 0 } }, { untrackedLoose: { gt: 0 } }] },
          orderBy: { id: 'asc' },
        });
        for (const line of split) {
          await tx.dispatchLine.update({ where: { id: line.id }, data: { offcutPieces: null, untrackedLoose: null } });
          try {
            await this.rebalance(tx, dispatch, line.id, user.id);
          } catch (error) {
            // Another order took the freed profiles (rebalance refuses before
            // writing anything).
            if (!(error instanceof ConflictException)) throw error;
            shortage = true;
            break;
          }
        }
      }
      if (shortage) {
        // The dispatch is cancelled all the same and the order goes back to
        // «pending supply» with nothing reserved outside other open
        // dispatches; confirming it again reserves what is missing.
        await cancelOpenDispatches(tx, { dispatchIds: [id], reason, userId: user.id, keepReservations: false });
        await tx.stockReservation.updateMany({
          where: { salesOrderLine: { salesOrderId: order.id }, dispatchLineId: null, status: 'ACTIVE' },
          data: { status: 'RELEASED', closedAt: new Date() },
        });
        await tx.salesOrder.update({ where: { id: order.id }, data: { status: 'PENDING_SUPPLY' } });
        await audit(tx, { entity: 'SalesOrder', entityId: order.id, action: 'BACK_TO_PENDING_SUPPLY', userId: user.id, reason: `Despacho ${dispatch.number} cancelado sin material para volver a reservar` });
      } else {
        // A fully reserved order keeps its material; a partial authorisation
        // releases what it had reserved.
        await cancelOpenDispatches(tx, { dispatchIds: [id], reason, userId: user.id, keepReservations: order.status === 'CONFIRMED' });
      }
    });
    return this.get(id, user);
  }

  async reassign(id: string, dto: ReassignDispatchDto, user: SafeUser) {
    await this.prisma.$transaction(async (tx) => {
      const dispatch = await this.lockDispatch(tx, id, user);
      if (user.role !== 'ADMIN' && user.role !== 'SALES' && user.role !== 'ACCESSORIES') throw new ForbiddenException('Solo ventas o administración reasignan despachos');
      if (dispatch.status !== 'OPEN') throw new ConflictException('Solo se reasigna un despacho abierto');
      if (dispatch.assigneeId === dto.assigneeId) return;
      await this.requireAssignee(tx, dto.assigneeId, dispatch.inventoryLocationId);
      await tx.dispatch.update({ where: { id }, data: { assigneeId: dto.assigneeId } });
      await tx.task.updateMany({ where: { dispatchId: id }, data: { assigneeId: dto.assigneeId } });
      await audit(tx, { entity: 'Dispatch', entityId: id, action: 'REASSIGNED', userId: user.id, reason: dto.reason, data: { from: dispatch.assigneeId, to: dto.assigneeId } });
      const stamp = Date.now();
      await enqueue(tx, [
        { userId: dto.assigneeId, kind: 'dispatch-assigned', dedupeKey: `dispatch-assigned:${id}:${stamp}`, dispatchId: id },
        { userId: dispatch.assigneeId, kind: 'dispatch-reassigned', dedupeKey: `dispatch-reassigned:${id}:${stamp}`, dispatchId: id },
      ]);
    });
    return this.get(id, user);
  }

  // Resolved by ADMIN, the configured supervisor or the executor (with a
  // written resolution; audited). Resolving never counts the material.
  async resolveIncident(id: string, incidentId: string, resolution: string, user: SafeUser) {
    await this.prisma.$transaction(async (tx) => {
      const dispatch = await this.lockDispatch(tx, id, user);
      const supervisorId = await this.settings.get(SETTING_KEYS.dispatchSupervisorId, tx);
      if (user.role !== 'ADMIN' && user.id !== supervisorId) await this.assertExecutor(tx, dispatch, user);
      const incident = await tx.dispatchIncident.findFirst({ where: { id: incidentId, dispatchId: id } });
      if (!incident) throw new NotFoundException('La incidencia no existe');
      if (incident.status === 'RESOLVED') return;
      await tx.dispatchIncident.update({ where: { id: incidentId }, data: { status: 'RESOLVED', resolution, resolvedById: user.id, resolvedAt: new Date() } });
      await audit(tx, { entity: 'DispatchIncident', entityId: incidentId, action: 'RESOLVED', userId: user.id, reason: resolution });
    });
    return this.get(id, user);
  }
}
