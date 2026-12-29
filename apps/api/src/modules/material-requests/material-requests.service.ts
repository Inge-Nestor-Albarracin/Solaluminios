import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { MaterialRequest, Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { RetryableException } from '../../infrastructure/http/retryable.js';
import { audit, isLockTimeout, isUniqueViolation, nextNumber, setLockTimeout, type Tx } from '../../shared/db.js';
import { rememberOperation, requireSameOperation } from '../../shared/fingerprint.js';
import type { SafeUser } from '../auth/auth.types.js';
import { seesProvenance } from '../auth/provenance.js';
import { matchBundle, type DispatchLineRequirement } from '../dispatch/validation.js';
import { chooseBundles } from '../sales/reservations.service.js';
import { moveBundle, requirePlace, reservedQuantity } from '../inventory/inventory.shared.js';
import { ACCESSORY_CATALOG_ONLY, ACCESSORY_COLOR_ONLY, isAccessory, withFamilyKind } from '../catalog/catalog-kind.js';
import { enqueue } from '../notifications/outbox.js';
import { SETTING_KEYS } from '../supply/settings.service.js';
import type {
  AssigneeDto,
  CancelRequestDto,
  ClosedStockQueryDto,
  CreateMaterialRequestDto,
  MaterialRequestQueryDto,
  PickDto,
  ReceiveDto,
  RemoveLineDto,
  ShipDto,
} from './dto/material-request.dto.js';

// Material requests: Sales asks a warehouse (e.g. Bodega 116) for profiles
// for a retail store (e.g. Almacén 7 de agosto).
//
// - Sending it assigns and reserves WHOLE closed bundles of the warehouse to
//   each line (user, 18/12/2026: «como viene en el packing list»): one bundle
//   if one covers the line, otherwise the biggest first (chooseBundles, by
//   burro). Without enough closed bundles the request is refused. Loose
//   profiles (opened bundles) never travel in a request. The warehouse worker
//   whose turn it is (round robin among the active WAREHOUSE users of that
//   warehouse, changeable by Sales) gets a task and a notice.
// - Preparing, like a dispatch: one card per line with its assigned bundles;
//   the worker reads their chips. They are a suggestion (user, 23/12/2026):
//   another closed bundle of the same material, free, takes the place of the
//   assigned ones it covers. Anything else is refused with a warning and
//   changes nothing. Prepared may exceed asked (whole bundles).
// - Shipping (physical exit, idempotent with its key), once every assigned
//   bundle was read: each one is transferred to the store as it is (a closed
//   bundle stays closed); its reservation is consumed. The stock is available
//   at the store from that moment. A reception task goes to the store's staff
//   (in turn).
// - Receiving: the store marks it received (who, when and an optional note).
@Injectable()
export class MaterialRequestsService {
  constructor(private readonly prisma: PrismaService) {}

  // --- Who prepares and who receives (in turn) ---------------------------------

  // Active WAREHOUSE users working at a location (their default location).
  private workersOf(client: Tx | PrismaService, locationId: string) {
    return client.user.findMany({
      where: { active: true, role: 'WAREHOUSE', defaultInventoryLocationId: locationId },
      select: { id: true, name: true },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
  }

  // The next one after whoever got the previous request of that warehouse.
  private async nextWorker(client: Tx | PrismaService, sourceLocationId: string) {
    const workers = await this.workersOf(client, sourceLocationId);
    if (workers.length === 0) return { workers, next: null };
    const last = await client.materialRequest.findFirst({
      where: { sourceLocationId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { assigneeId: true },
    });
    const index = last ? workers.findIndex((worker) => worker.id === last.assigneeId) : -1;
    return { workers, next: workers[(index + 1) % workers.length] };
  }

  async workers(sourceLocationId: string) {
    return this.nextWorker(this.prisma, sourceLocationId);
  }

  // Store staff in turn for the reception; without staff, the requester.
  private async nextReceiver(tx: Tx, request: MaterialRequest) {
    const staff = await this.workersOf(tx, request.destinationLocationId);
    if (staff.length === 0) return request.createdById;
    const last = await tx.task.findFirst({
      where: { kind: 'MATERIAL_RECEPTION', materialRequest: { destinationLocationId: request.destinationLocationId } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { assigneeId: true },
    });
    const index = last ? staff.findIndex((person) => person.id === last.assigneeId) : -1;
    return staff[(index + 1) % staff.length].id;
  }

  private async requireWorker(client: Tx | PrismaService, assigneeId: string, sourceLocationId: string) {
    const worker = await client.user.findUnique({ where: { id: assigneeId }, select: { id: true, name: true, active: true, role: true, defaultInventoryLocationId: true } });
    if (!worker?.active || worker.role !== 'WAREHOUSE' || worker.defaultInventoryLocationId !== sourceLocationId) {
      throw new BadRequestException('El responsable debe ser un bodeguero activo de la bodega que abastece');
    }
    return worker;
  }

  // --- Create and send ------------------------------------------------------------

  async create(dto: CreateMaterialRequestDto, user: SafeUser) {
    const now = Date.now();
    const dueAt = dto.dueAt ? new Date(dto.dueAt) : new Date(now + 24 * 3_600_000);
    if (dueAt.getTime() <= now + 60_000) throw new BadRequestException('La fecha límite debe ser al menos un minuto en el futuro');
    if (dueAt.getTime() > now + 366 * 86_400_000) throw new BadRequestException('La fecha límite no puede superar un año');
    try {
      const id = await this.prisma.$transaction(
        async (tx) => {
          const replay = await tx.materialRequest.findUnique({ where: { createOperationKey: dto.operationKey } });
          if (replay) {
            if (replay.createdById !== user.id) throw new ConflictException('La clave de operación ya se usó');
            await requireSameOperation(tx, 'material-request', dto.operationKey, dto, `la solicitud ${replay.number}`);
            return replay.id;
          }
          const source = await tx.inventoryLocation.findUnique({ where: { id: dto.sourceLocationId }, include: { branch: true } });
          if (!source?.active || !source.branch.active || source.type !== 'WAREHOUSE') {
            throw new BadRequestException('La ubicación que abastece debe ser una bodega activa');
          }
          const destination = await tx.inventoryLocation.findUnique({ where: { id: dto.destinationLocationId }, include: { branch: true } });
          if (!destination?.active || !destination.branch.active || destination.type !== 'RETAIL_STORE') {
            throw new BadRequestException('El destino debe ser un almacén activo');
          }
          // One turn at a time per warehouse: two requests sent together do
          // not both go to the same worker.
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'material-request-turn:' + source.id}, 0))`;
          const assignee = dto.assigneeId
            ? await this.requireWorker(tx, dto.assigneeId, source.id)
            : (await this.nextWorker(tx, source.id)).next;
          if (!assignee) {
            throw new ConflictException(`No hay bodegueros activos en ${source.name}. Asígnales esa ubicación en Administración → Usuarios.`);
          }

          const lines: Prisma.MaterialRequestLineUncheckedCreateWithoutRequestInput[] = [];
          const seen = new Map<string, number>();
          for (const [index, sent] of dto.lines.entries()) {
            // Origin and supplier: only the administrator chooses them.
            const line = user.role === 'ADMIN' ? sent : { ...sent, origin: undefined, supplierId: undefined };
            const key = [line.referenceId, line.finishId, line.origin ?? '', line.supplierId ?? ''].join('|');
            if (seen.has(key)) throw new BadRequestException(`Renglón ${index + 1}: repite el material del renglón ${seen.get(key)}; suma las cantidades en uno`);
            seen.set(key, index + 1);
            const reference = await tx.reference.findUnique({ where: { id: line.referenceId }, include: withFamilyKind });
            if (!reference?.active) throw new BadRequestException(`Renglón ${index + 1}: la referencia no existe o está inactiva`);
            if (isAccessory(reference)) throw new BadRequestException(`Renglón ${index + 1}: la referencia ${ACCESSORY_CATALOG_ONLY}`);
            const finish = await tx.finish.findUnique({ where: { id: line.finishId } });
            if (!finish?.active) throw new BadRequestException(`Renglón ${index + 1}: el color no existe o está inactivo`);
            if (finish.accessoriesOnly) throw new BadRequestException(`Renglón ${index + 1}: el color ${finish.code} ${ACCESSORY_COLOR_ONLY}`);
            let supplierName: string | null = null;
            if (line.supplierId) {
              const supplier = await tx.supplier.findUnique({ where: { id: line.supplierId } });
              if (!supplier?.active || (line.origin && !supplier.origins.includes(line.origin))) {
                throw new BadRequestException(`Renglón ${index + 1}: el proveedor no está activo o no suministra ese origen`);
              }
              supplierName = supplier.name;
            }
            lines.push({
              lineNo: index + 1,
              referenceId: reference.id,
              finishId: finish.id,
              origin: line.origin ?? null,
              supplierId: line.supplierId ?? null,
              quantity: line.quantity,
              referenceCode: reference.code,
              referenceDescription: reference.description,
              finishCode: finish.code,
              finishDescription: finish.description,
              supplierName,
            });
          }

          const request = await tx.materialRequest.create({
            data: {
              number: await nextNumber(tx, 'material_request_number_seq', 'SM'),
              sourceLocationId: source.id,
              destinationLocationId: destination.id,
              dueAt,
              notes: dto.notes || null,
              assigneeId: assignee.id,
              createOperationKey: dto.operationKey,
              createdById: user.id,
              lines: { create: lines },
            },
          });
          await rememberOperation(tx, 'material-request', dto.operationKey, dto);
          const created = await tx.materialRequestLine.findMany({ where: { requestId: request.id }, orderBy: { lineNo: 'asc' } });
          for (const line of created) {
            const { available } = await this.assignLine(tx, line, source.id, line.quantity, user.id);
            if (available < line.quantity) {
              const material = `${line.referenceCode} ${line.finishDescription ?? line.finishCode}`;
              throw new ConflictException(
                available === 0
                  ? `Renglón ${line.lineNo} (${material}): en ${source.name} no hay paquetes cerrados disponibles de ese material.`
                  : `Renglón ${line.lineNo} (${material}): en ${source.name} solo hay ${available} perfiles en paquetes cerrados disponibles; pide como máximo ${available}.`,
              );
            }
          }
          const summary = lines.map((line) => `${line.quantity} perfiles ${line.referenceCode} ${line.finishCode}${line.origin ? ` (${line.origin === 'CHINA' ? 'China' : 'Nacional'})` : ''}`).join('; ');
          await tx.task.create({
            data: {
              title: `Solicitud ${request.number} · ${source.name} → ${destination.name}`,
              description: `Preparar y despachar: ${summary}.`,
              dueAt,
              assigneeId: assignee.id,
              createdById: user.id,
              kind: 'MATERIAL_REQUEST',
              materialRequestId: request.id,
            },
          });
          await enqueue(tx, [{ userId: assignee.id, kind: 'material-request-assigned', dedupeKey: `material-request-assigned:${request.id}:${assignee.id}` }]);
          await audit(tx, {
            entity: 'MaterialRequest',
            entityId: request.id,
            action: 'SENT',
            userId: user.id,
            data: { number: request.number, assigneeId: assignee.id, byTurn: !dto.assigneeId, lines: lines.length },
          });
          return request.id;
        },
        { maxWait: 10000, timeout: 30000 },
      );
      return this.get(id, user);
    } catch (error) {
      if (isUniqueViolation(error)) {
        const replay = await this.prisma.materialRequest.findUnique({ where: { createOperationKey: dto.operationKey } });
        if (replay?.createdById === user.id) {
          await requireSameOperation(this.prisma, 'material-request', dto.operationKey, dto, `la solicitud ${replay.number}`);
          return this.get(replay.id, user);
        }
      }
      throw error;
    }
  }

  // --- Read -------------------------------------------------------------------

  // ADMIN: every request. SALES: its own. WAREHOUSE: those it prepares or
  // receives, and those of its location (as source or destination).
  private async scope(user: SafeUser): Promise<Prisma.MaterialRequestWhereInput> {
    if (user.role === 'ADMIN') return {};
    if (user.role === 'SALES') return { createdById: user.id };
    if (user.role === 'WAREHOUSE') {
      const me = await this.prisma.user.findUnique({ where: { id: user.id }, select: { defaultInventoryLocationId: true } });
      const location = me?.defaultInventoryLocationId;
      return {
        OR: [
          { assigneeId: user.id },
          { tasks: { some: { assigneeId: user.id } } },
          ...(location ? [{ sourceLocationId: location }, { destinationLocationId: location }] : []),
        ],
      };
    }
    throw new ForbiddenException('Tu rol no tiene acceso a las solicitudes de materiales');
  }

  async list(query: MaterialRequestQueryDto, user: SafeUser) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const status: Prisma.MaterialRequestWhereInput =
      query.status === 'OPEN' ? { status: { in: ['SENT', 'PREPARING'] } } : query.status ? { status: query.status } : {};
    const where: Prisma.MaterialRequestWhereInput = { AND: [await this.scope(user), status] };
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.materialRequest.count({ where }),
      this.prisma.materialRequest.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          source: { select: { id: true, name: true } },
          destination: { select: { id: true, name: true } },
          assignee: { select: { id: true, name: true } },
          createdBy: { select: { id: true, name: true } },
          lines: { select: { quantity: true } },
          picks: { select: { quantity: true } },
        },
      }),
    ]);
    const items = rows.map(({ lines, picks, ...row }) => ({
      ...row,
      lineCount: lines.length,
      requested: lines.reduce((sum, line) => sum + line.quantity, 0),
      prepared: picks.reduce((sum, pick) => sum + pick.quantity, 0),
    }));
    return { items, page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) };
  }

  async get(id: string, user: SafeUser) {
    const request = await this.prisma.materialRequest.findFirst({
      where: { AND: [{ id }, await this.scope(user)] },
      include: {
        source: { select: { id: true, code: true, name: true, branch: { select: { name: true } } } },
        destination: { select: { id: true, code: true, name: true, branch: { select: { name: true } } } },
        assignee: { select: { id: true, name: true } },
        createdBy: { select: { id: true, name: true } },
        shippedBy: { select: { id: true, name: true } },
        receivedBy: { select: { id: true, name: true } },
        cancelledBy: { select: { id: true, name: true } },
        lines: {
          orderBy: { lineNo: 'asc' },
          include: {
            removedBy: { select: { name: true } },
            incomplete: {
              orderBy: { createdAt: 'asc' },
              select: {
                systemQuantity: true,
                countedQuantity: true,
                note: true,
                createdAt: true,
                reviewedAt: true,
                bundle: { select: { epc: true } },
                reportedBy: { select: { name: true } },
              },
            },
            reservations: {
              where: { status: { in: ['ACTIVE', 'CONSUMED'] } },
              orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
              select: {
                quantity: true,
                status: true,
                bundle: { select: { id: true, epc: true, rack: { select: { number: true, aisle: { select: { number: true } } } } } },
              },
            },
          },
        },
        picks: {
          orderBy: { createdAt: 'asc' },
          include: {
            bundle: {
              select: {
                id: true,
                epc: true,
                quantity: true,
                openedAt: true,
                rack: { select: { number: true, aisle: { select: { number: true } } } },
                lot: { select: { code: true, origin: true, supplier: { select: { name: true } } } },
              },
            },
          },
        },
        tasks: { select: { id: true, kind: true, assigneeId: true, completedAt: true, cancelledAt: true, assignee: { select: { id: true, name: true } } } },
      },
    });
    if (!request) throw new NotFoundException('La solicitud no existe');
    const open = request.status === 'SENT' || request.status === 'PREPARING';
    const shipped = request.status === 'SHIPPED' || request.status === 'RECEIVED';
    const preparer = open && (user.role === 'ADMIN' || request.assigneeId === user.id);
    const reception = request.tasks.find((task) => task.kind === 'MATERIAL_RECEPTION') ?? null;
    const me = user.role === 'WAREHOUSE' ? await this.prisma.user.findUnique({ where: { id: user.id }, select: { defaultInventoryLocationId: true } }) : null;
    const receives =
      (request.status === 'SHIPPED' || request.status === 'RECEIVED') &&
      (user.role === 'ADMIN' || reception?.assigneeId === user.id || (user.role === 'WAREHOUSE' && me?.defaultInventoryLocationId === request.destinationLocationId));

    const lines = request.lines.map(({ reservations, incomplete, removedBy, removedAt, removedNote, removedById: _removedById, ...line }) => {
      const picks = request.picks.filter((pick) => pick.requestLineId === line.id);
      const prepared = picks.reduce((sum, pick) => sum + pick.quantity, 0);
      // The bundles assigned to the line (what the worker must read).
      const bundles = reservations.map((reservation) => ({
        bundleId: reservation.bundle.id,
        epc: reservation.bundle.epc,
        quantity: reservation.quantity,
        aisle: reservation.bundle.rack?.aisle.number ?? null,
        rack: reservation.bundle.rack?.number ?? null,
        read: picks.some((pick) => pick.bundleId === reservation.bundle.id),
      }));
      const assigned = bundles.reduce((sum, bundle) => sum + bundle.quantity, 0);
      return {
        ...line,
        requested: line.quantity,
        prepared,
        shipped: shipped ? prepared : 0,
        pending: Math.max(0, line.quantity - prepared),
        bundles,
        assigned,
        // Bundles taken out as incomplete on 18/12/2026, when it was possible
        // (the line stays short).
        removed: incomplete.map((report) => ({
          epc: report.bundle.epc,
          systemQuantity: report.systemQuantity,
          countedQuantity: report.countedQuantity,
          note: report.note,
          reportedBy: report.reportedBy.name,
          reportedAt: report.createdAt,
          reviewed: report.reviewedAt !== null,
        })),
        // Requests created before 18/12/2026 may lack closed bundles (a line
        // short by incomplete bundles is not «without bundles»).
        unassigned: open && incomplete.length === 0 && !removedAt ? Math.max(0, line.quantity - assigned) : 0,
        // Taken out because it had no closed bundles.
        removedLine: removedAt ? { at: removedAt, by: removedBy?.name ?? null, note: removedNote } : null,
      };
    });
    const unread = lines.reduce((count, line) => count + line.bundles.filter((bundle) => !bundle.read).length, 0);
    const { tasks: _tasks, picks, ...rest } = request;
    return {
      ...rest,
      lines,
      picks: picks.map((pick) => ({
        id: pick.id,
        lineId: pick.requestLineId,
        quantity: pick.quantity,
        bundle: {
          id: pick.bundle.id,
          epc: pick.bundle.epc,
          loose: pick.bundle.openedAt !== null,
          aisle: pick.bundle.rack?.aisle.number ?? null,
          rack: pick.bundle.rack?.number ?? null,
          lot: pick.bundle.lot?.code ?? null,
          origin: pick.bundle.lot?.origin ?? null,
          supplier: pick.bundle.lot?.supplier?.name ?? null,
        },
      })),
      totals: {
        requested: lines.reduce((sum, line) => sum + line.requested, 0),
        prepared: lines.reduce((sum, line) => sum + line.prepared, 0),
        shipped: lines.reduce((sum, line) => sum + line.shipped, 0),
        bundles: picks.length,
      },
      reception: reception ? { assignee: reception.assignee, done: reception.completedAt !== null } : null,
      can: {
        prepare: preparer,
        ship: preparer && picks.length > 0 && unread === 0,
        receive: receives && request.status === 'SHIPPED',
        // Something noticed after marking it received.
        addNote: receives && request.status === 'RECEIVED',
        reassign: open && (user.role === 'ADMIN' || request.createdById === user.id),
        cancel: open && (user.role === 'ADMIN' || request.createdById === user.id),
      },
    };
  }

  // Whole closed bundles (with chip, nothing reserved) of the warehouse that
  // fit the line; the smallest first, so one bundle that covers the line by
  // itself is the smallest one that does.
  private closedBundles(
    client: Tx | PrismaService,
    sourceLocationId: string,
    line: { referenceId: string; finishId: string; origin: 'CHINA' | 'NATIONAL' | null; supplierId: string | null },
  ) {
    return client.bundle.findMany({
      where: {
        inventoryLocationId: sourceLocationId,
        referenceId: line.referenceId,
        finishId: line.finishId,
        quantity: { gt: 0 },
        openedAt: null,
        chipless: false,
        basket: false,
        // Never one without provenance: it is classified first.
        lotId: { not: null },
        lot: { ...(line.origin ? { origin: line.origin } : {}), ...(line.supplierId ? { supplierId: line.supplierId } : {}) },
        reservations: { none: { status: 'ACTIVE' } },
      },
      orderBy: [{ quantity: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true, quantity: true, rackId: true },
    });
  }

  // Reserves whole closed bundles for `needed` profiles of the line (as many
  // as there are, if they do not reach). Returns the closed profiles that were
  // available.
  private async assignLine(
    tx: Tx,
    line: { id: string; referenceId: string; finishId: string; origin: 'CHINA' | 'NATIONAL' | null; supplierId: string | null },
    sourceLocationId: string,
    needed: number,
    userId: string,
  ) {
    const found = await this.closedBundles(tx, sourceLocationId, line);
    if (found.length > 0) {
      await tx.$queryRaw`SELECT id FROM "bundles" WHERE id = ANY(${found.map((bundle) => bundle.id)}::text[]) ORDER BY id FOR UPDATE`;
    }
    // Again after the lock: a sale may have reserved one meanwhile.
    const candidates = found.length > 0 ? await this.closedBundles(tx, sourceLocationId, line) : [];
    const available = candidates.reduce((sum, bundle) => sum + bundle.quantity, 0);
    const take = Math.min(needed, available);
    if (take <= 0) return { available, assigned: 0 };
    const chosen = chooseBundles(
      candidates.map((bundle) => ({ id: bundle.id, free: bundle.quantity, locationId: bundle.rackId ?? sourceLocationId, tier: 1 as const })),
      take,
    );
    let assigned = 0;
    for (const { bundleId } of chosen) {
      const bundle = candidates.find((candidate) => candidate.id === bundleId)!;
      await tx.stockReservation.create({ data: { bundleId, materialRequestLineId: line.id, quantity: bundle.quantity, createdById: userId } });
      assigned += bundle.quantity;
    }
    return { available, assigned };
  }

  // Profiles in closed bundles a new request can get (hint of the form).
  async closedStock(query: ClosedStockQueryDto, user: SafeUser) {
    // Only the administrator requires an origin or a supplier (see create).
    const required = seesProvenance(user);
    const bundles = await this.closedBundles(this.prisma, query.sourceLocationId, {
      referenceId: query.referenceId,
      finishId: query.finishId,
      origin: (required && query.origin) || null,
      supplierId: (required && query.supplierId) || null,
    });
    return { bundles: bundles.length, profiles: bundles.reduce((sum, bundle) => sum + bundle.quantity, 0) };
  }

  // Requests sent before 18/12/2026 had no assigned bundles: the worker's
  // screen asks for them when it opens one. Idempotent; lines already covered
  // do not change.
  async assign(id: string, user: SafeUser) {
    await this.run(async (tx) => {
      const request = await this.lockRequest(tx, id, user);
      this.requirePreparer(request, user);
      const lines = await tx.materialRequestLine.findMany({
        where: { requestId: id },
        include: { reservations: { where: { status: 'ACTIVE' }, select: { quantity: true } }, incomplete: { select: { id: true } } },
        orderBy: { lineNo: 'asc' },
      });
      let added = 0;
      for (const line of lines) {
        // Short because of incomplete bundles: it stays short (user, 18/12/2026).
        if (line.incomplete.length > 0 || line.removedAt) continue;
        const missing = line.quantity - line.reservations.reduce((sum, reservation) => sum + reservation.quantity, 0);
        if (missing > 0) added += (await this.assignLine(tx, line, request.sourceLocationId, missing, user.id)).assigned;
      }
      if (added > 0) {
        await audit(tx, { entity: 'MaterialRequest', entityId: id, action: 'BUNDLES_ASSIGNED', userId: user.id, data: { profiles: added } });
      }
    });
    return this.get(id, user);
  }

  // --- Preparation -------------------------------------------------------------

  private async lockRequest(tx: Tx, id: string, user: SafeUser) {
    await setLockTimeout(tx);
    const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "material_requests" WHERE id = ${id} FOR UPDATE`;
    if (rows.length === 0) throw new NotFoundException('La solicitud no existe');
    const request = await tx.materialRequest.findFirstOrThrow({ where: { id } });
    const visible = await tx.materialRequest.count({ where: { AND: [{ id }, await this.scope(user)] } });
    if (visible === 0) throw new NotFoundException('La solicitud no existe');
    return request;
  }

  private requirePreparer(request: MaterialRequest, user: SafeUser) {
    if (request.status !== 'SENT' && request.status !== 'PREPARING') {
      throw new ConflictException(request.status === 'CANCELLED' ? 'La solicitud está cancelada' : 'La solicitud ya fue despachada');
    }
    if (user.role !== 'ADMIN' && request.assigneeId !== user.id) {
      throw new ForbiddenException('Solo el bodeguero asignado (o un administrador) prepara esta solicitud');
    }
  }

  private async run<T>(work: (tx: Tx) => Promise<T>) {
    try {
      return await this.prisma.$transaction(work, { maxWait: 10000, timeout: 30000 });
    } catch (error) {
      if (isLockTimeout(error)) throw new RetryableException('La solicitud o sus paquetes están ocupados por otra operación; reintenta.');
      throw error;
    }
  }

  // Reads a chip (or takes the loose profiles of an opened bundle): checks it
  // like a dispatch and reserves the WHOLE bundle for the line it fits.
  async pick(id: string, dto: PickDto, user: SafeUser) {
    const message = await this.run(async (tx) => {
      const request = await this.lockRequest(tx, id, user);
      this.requirePreparer(request, user);
      const found = await tx.bundle.findUnique({ where: { epc: dto.epc }, select: { id: true, epc: true } });
      if (!found) throw new NotFoundException(`No hay un paquete registrado con el chip ${dto.epc}`);
      await tx.$queryRaw`SELECT id FROM "bundles" WHERE id = ${found.id} FOR UPDATE`;
      const already = await tx.materialRequestPick.findUnique({ where: { requestId_bundleId: { requestId: id, bundleId: found.id } } });
      if (already) return `El paquete ${found.epc} ya está leído en esta solicitud; la lectura repetida no suma de nuevo.`;
      // Only the bundles assigned to the request (to that line, from a card).
      const reservation = await tx.stockReservation.findFirst({
        where: { bundleId: found.id, status: 'ACTIVE', materialRequestLine: { requestId: id } },
        include: { materialRequestLine: { select: { id: true, lineNo: true } } },
      });
      const line = reservation?.materialRequestLine;
      if (!reservation || !line) return this.takeOther(tx, request, found.id, dto.lineId ?? null, user);
      if (dto.lineId && line.id !== dto.lineId) {
        throw new ConflictException(`El paquete leído (${found.epc}) no coincide con los paquetes de este renglón: es del renglón ${line.lineNo}.`);
      }
      const bundle = await tx.bundle.findUniqueOrThrow({
        where: { id: found.id },
        include: { reference: true, finish: true, inventoryLocation: true, lot: { include: { supplier: true } } },
      });
      const requestLine = await tx.materialRequestLine.findUniqueOrThrow({ where: { id: line.id } });
      const source = await tx.inventoryLocation.findUniqueOrThrow({ where: { id: request.sourceLocationId } });
      const requirement: DispatchLineRequirement = {
        dispatchLineId: requestLine.id,
        lineNo: requestLine.lineNo,
        referenceId: requestLine.referenceId,
        finishId: requestLine.finishId,
        referenceCode: requestLine.referenceCode,
        finishLabel: `${requestLine.finishCode}${requestLine.finishDescription ? ` — ${requestLine.finishDescription}` : ''}`,
        origin: requestLine.origin,
        supplierId: requestLine.supplierId,
        supplierName: requestLine.supplierName,
        pending: bundle.quantity,
      };
      // Final check with current data (the reservation keeps it from moving).
      const match = matchBundle(
        {
          id: bundle.id,
          epc: bundle.epc,
          referenceId: bundle.referenceId,
          finishId: bundle.finishId,
          referenceCode: bundle.reference.code,
          finishLabel: `${bundle.finish.code}${bundle.finish.description ? ` — ${bundle.finish.description}` : ''}`,
          quantity: bundle.quantity,
          inventoryLocationId: bundle.inventoryLocationId,
          locationLabel: bundle.inventoryLocation.name,
          origin: bundle.lot?.origin ?? null,
          supplierId: bundle.lot?.supplierId ?? null,
          supplierName: bundle.lot?.supplier?.name ?? null,
        },
        [requirement],
        [source.id],
        source.name,
      );
      if (!match.ok) throw new ConflictException(match.message.replace('Este despacho', 'Esta solicitud').replace('este despacho', 'esta solicitud'));
      if (bundle.quantity !== reservation.quantity) {
        // Its count was corrected by the previous version, which did not tell
        // the request: it takes the whole bundle, unless a sale has the rest.
        const total = await reservedQuantity(tx, bundle.id);
        if (total !== reservation.quantity || bundle.quantity < reservation.quantity) {
          throw new ConflictException(
            `El paquete ${bundle.epc} cambió desde que se asignó (tenía ${reservation.quantity} perfiles, ahora ${bundle.quantity}) y no puede ir completo: lee otro paquete cerrado del mismo material.`,
          );
        }
        await tx.stockReservation.update({ where: { id: reservation.id }, data: { quantity: bundle.quantity } });
      }
      await tx.materialRequestPick.create({ data: { requestId: id, requestLineId: line.id, bundleId: bundle.id, quantity: bundle.quantity, createdById: user.id } });
      if (request.status === 'SENT') await tx.materialRequest.update({ where: { id }, data: { status: 'PREPARING' } });
      const settled = await this.settleLine(tx, request, line.id);
      if (settled.released.length > 0) {
        await audit(tx, {
          entity: 'MaterialRequest', entityId: id, action: 'BUNDLES_RELEASED', userId: user.id,
          data: { lineId: line.id, lineNo: line.lineNo, read: bundle.epc, released: settled.released },
        });
      }
      return readText(bundle, line.lineNo, settled);
    });
    return { message, request: await this.get(id, user) };
  }

  // Reads a bundle that was not assigned: it serves if it is closed, free and
  // of the material of a line that still needs profiles. It is reserved whole
  // for the line and the assigned bundles it makes unnecessary are released,
  // in the same transaction.
  private async takeOther(tx: Tx, request: MaterialRequest, bundleId: string, lineId: string | null, user: SafeUser) {
    const lines = await tx.materialRequestLine.findMany({
      where: { requestId: request.id, removedAt: null, ...(lineId ? { id: lineId } : {}) },
      orderBy: { lineNo: 'asc' },
      include: {
        picks: { select: { bundleId: true, quantity: true } },
      },
    });
    const bundle = await tx.bundle.findUniqueOrThrow({
      where: { id: bundleId },
      include: { reference: true, finish: true, inventoryLocation: true, lot: { include: { supplier: true } } },
    });
    if (bundle.openedAt || bundle.chipless || bundle.basket) {
      throw new ConflictException(`El paquete ${bundle.epc} no está cerrado: en una solicitud solo van paquetes completos y cerrados.`);
    }
    const source = await tx.inventoryLocation.findUniqueOrThrow({ where: { id: request.sourceLocationId } });
    const need = (line: (typeof lines)[number]) => line.quantity - line.picks.reduce((sum, pick) => sum + pick.quantity, 0);
    const match = matchBundle(
      {
        id: bundle.id,
        epc: bundle.epc,
        referenceId: bundle.referenceId,
        finishId: bundle.finishId,
        referenceCode: bundle.reference.code,
        finishLabel: bundle.finish.description ?? bundle.finish.code,
        quantity: bundle.quantity,
        inventoryLocationId: bundle.inventoryLocationId,
        locationLabel: bundle.inventoryLocation.name,
        origin: bundle.lot?.origin ?? null,
        supplierId: bundle.lot?.supplierId ?? null,
        supplierName: bundle.lot?.supplier?.name ?? null,
      },
      lines.map((line) => ({
        dispatchLineId: line.id,
        lineNo: line.lineNo,
        referenceId: line.referenceId,
        finishId: line.finishId,
        referenceCode: line.referenceCode,
        finishLabel: line.finishDescription ?? line.finishCode,
        origin: line.origin,
        supplierId: line.supplierId,
        supplierName: line.supplierName,
        pending: need(line),
      })),
      [source.id],
      source.name,
    );
    if (!match.ok) {
      throw new ConflictException(
        match.kind === 'OTHER'
          ? `Ya están leídas las tiras pedidas de ese material: el paquete ${bundle.epc} no se agrega.`
          : match.message.replace('Este despacho', 'Esta solicitud').replace('este despacho', 'esta solicitud'),
      );
    }
    // Free means whole: it travels complete, so nothing of it may be held.
    const held = await tx.stockReservation.findFirst({
      where: { bundleId, status: 'ACTIVE' },
      select: { salesOrderLine: { select: { salesOrder: { select: { number: true } } } }, materialRequestLine: { select: { request: { select: { number: true } } } } },
    });
    if (held) {
      const holder = held.materialRequestLine ? `la solicitud ${held.materialRequestLine.request.number}` : `la orden ${held.salesOrderLine?.salesOrder.number ?? 'de otra venta'}`;
      throw new ConflictException(`El paquete ${bundle.epc} está reservado para ${holder}: busca otro del mismo material.`);
    }
    const line = lines.find((item) => item.id === match.line.dispatchLineId)!;
    await tx.stockReservation.create({ data: { bundleId, materialRequestLineId: line.id, quantity: bundle.quantity, createdById: user.id } });
    await tx.materialRequestPick.create({ data: { requestId: request.id, requestLineId: line.id, bundleId, quantity: bundle.quantity, createdById: user.id } });
    if (request.status === 'SENT') await tx.materialRequest.update({ where: { id: request.id }, data: { status: 'PREPARING' } });
    const settled = await this.settleLine(tx, request, line.id);
    await audit(tx, {
      entity: 'MaterialRequest', entityId: request.id, action: 'BUNDLE_REPLACED', userId: user.id,
      data: { lineId: line.id, lineNo: line.lineNo, taken: bundle.epc, quantity: bundle.quantity, released: settled.released },
    });
    return readText(bundle, line.lineNo, settled);
  }

  // After every reading, or one taken back: the line keeps, of its assigned
  // bundles not read yet, only the ones that cover what it still lacks; the
  // rest are free again. Otherwise one read by mistake stayed assigned and the
  // exit asked to read a bundle nobody needed (testers, 23/12/2026).
  private async settleLine(tx: Tx, request: MaterialRequest, lineId: string) {
    const line = await tx.materialRequestLine.findUniqueOrThrow({
      where: { id: lineId },
      select: {
        quantity: true,
        picks: { select: { bundleId: true, quantity: true } },
        reservations: { where: { status: 'ACTIVE' }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true, bundleId: true, quantity: true, bundle: { select: { epc: true, rackId: true } } } },
      },
    });
    const missing = line.quantity - line.picks.reduce((sum, pick) => sum + pick.quantity, 0);
    const unread = line.reservations.filter((row) => !line.picks.some((pick) => pick.bundleId === row.bundleId));
    const keep = new Set(
      missing > 0
        ? chooseBundles(
            unread.map((row) => ({ id: row.bundleId, free: row.quantity, locationId: row.bundle.rackId ?? request.sourceLocationId, tier: 1 as const })),
            Math.min(missing, unread.reduce((sum, row) => sum + row.quantity, 0)),
          ).map((row) => row.bundleId)
        : [],
    );
    const extra = unread.filter((row) => !keep.has(row.bundleId));
    if (extra.length > 0) {
      await tx.stockReservation.updateMany({ where: { id: { in: extra.map((row) => row.id) } }, data: { status: 'RELEASED', closedAt: new Date() } });
    }
    return { released: extra.map((row) => row.bundle.epc), left: keep.size, over: Math.max(0, -missing) };
  }

  // Who reviews the lines taken out (setting); without an active one, the
  // requester.
  private async reviewerOf(tx: Tx, request: MaterialRequest) {
    const configured = await tx.setting.findUnique({ where: { key: SETTING_KEYS.incompleteReviewerId } });
    const reviewer = configured ? await tx.user.findUnique({ where: { id: configured.value }, select: { id: true, active: true } }) : null;
    return reviewer?.active ? { id: reviewer.id, configured: true } : { id: request.createdById, configured: false };
  }

  // A line with no bundle assigned (no closed bundles in the warehouse) leaves the request (user,
  // 18/12/2026): the reviewer gets a task for the history. With every line
  // out there is nothing to ship: the request is cancelled and the requester
  // is told.
  async removeLine(id: string, lineId: string, dto: RemoveLineDto, user: SafeUser) {
    const message = await this.run(async (tx) => {
      const request = await this.lockRequest(tx, id, user);
      this.requirePreparer(request, user);
      const line = await tx.materialRequestLine.findFirst({ where: { id: lineId, requestId: id } });
      if (!line) throw new NotFoundException('El renglón no es de esta solicitud');
      if (line.removedAt) return `El renglón ${line.lineNo} ya estaba quitado.`;
      const held = await tx.stockReservation.count({ where: { materialRequestLineId: line.id, status: 'ACTIVE' } });
      const read = await tx.materialRequestPick.count({ where: { requestLineId: line.id } });
      if (held > 0 || read > 0) {
        throw new ConflictException(`El renglón ${line.lineNo} tiene paquetes asignados: prepáralo leyendo sus chips.`);
      }
      // Only when the warehouse has no closed bundles of it (user,
      // 18/12/2026): new ones are assigned when the request is opened again.
      const closed = await this.closedBundles(tx, request.sourceLocationId, line);
      if (closed.length > 0) {
        throw new ConflictException(`Ya hay paquetes cerrados de ese material en la bodega: vuelve a abrir la solicitud para que se asignen al renglón ${line.lineNo}.`);
      }
      const now = new Date();
      await tx.materialRequestLine.update({ where: { id: line.id }, data: { removedAt: now, removedById: user.id, removedNote: dto.note || null } });
      const source = await tx.inventoryLocation.findUniqueOrThrow({ where: { id: request.sourceLocationId } });
      const reviewer = await this.reviewerOf(tx, request);
      const material = `${line.referenceCode} · ${line.finishDescription ?? line.finishCode}`;
      await tx.task.create({
        data: {
          title: `Renglón quitado en ${request.number}: paquetes sin chip`,
          description:
            `Renglón ${line.lineNo}: ${material}, pedidas ${line.quantity} tiras. En ${source.name} no hay paquetes cerrados con chip de ese material: está en paquetes sin chip.` +
            `${dto.note ? ` Nota: ${dto.note}.` : ''} Revísalo para agregarlo a mano.` +
            (reviewer.configured ? '' : ' (No hay quien revise paquetes incompletos en Administración: llegó a quien creó la solicitud.)'),
          dueAt: new Date(now.getTime() + 24 * 3_600_000),
          assigneeId: reviewer.id,
          createdById: user.id,
          kind: 'INCOMPLETE_BUNDLE',
        },
      });
      await enqueue(tx, [{ userId: reviewer.id, kind: 'material-request-line-removed', dedupeKey: `material-request-line-removed:${line.id}` }]);
      await audit(tx, { entity: 'MaterialRequest', entityId: id, action: 'LINE_REMOVED', userId: user.id, reason: dto.note || null, data: { lineId: line.id, lineNo: line.lineNo } });
      const left = await tx.materialRequestLine.count({ where: { requestId: id, removedAt: null } });
      if (left > 0) return `Renglón ${line.lineNo} quitado de la solicitud (paquetes sin chip). Se avisó para revisarlo.`;
      // Nothing left to ship: cancelled, like a cancellation by the requester.
      const reason = 'Sin paquetes cerrados para ningún renglón';
      await tx.stockReservation.updateMany({ where: { materialRequestLine: { requestId: id }, status: 'ACTIVE' }, data: { status: 'RELEASED', closedAt: now } });
      await tx.materialRequest.update({ where: { id }, data: { status: 'CANCELLED', cancelledAt: now, cancelledById: user.id, cancelReason: reason } });
      await tx.task.updateMany({ where: { materialRequestId: id, completedAt: null, cancelledAt: null }, data: { cancelledAt: now } });
      await enqueue(tx, [{ userId: request.createdById, kind: 'material-request-cancelled', dedupeKey: `material-request-cancelled:${id}` }]);
      await audit(tx, { entity: 'MaterialRequest', entityId: id, action: 'CANCELLED', userId: user.id, reason, data: { automatic: true } });
      return `Renglón ${line.lineNo} quitado. No quedó nada por despachar: la solicitud se canceló y se avisó a quien la creó.`;
    });
    return { message, request: await this.get(id, user) };
  }

  // Undoes a reading: the bundle stays assigned (reserved) to its line only
  // if the line still needs it.
  async unpick(id: string, pickId: string, user: SafeUser) {
    await this.run(async (tx) => {
      const request = await this.lockRequest(tx, id, user);
      this.requirePreparer(request, user);
      const pick = await tx.materialRequestPick.findFirst({ where: { id: pickId, requestId: id } });
      if (!pick) return;
      await tx.materialRequestPick.delete({ where: { id: pick.id } });
      const { released } = await this.settleLine(tx, request, pick.requestLineId);
      if (released.length > 0) {
        await audit(tx, { entity: 'MaterialRequest', entityId: id, action: 'BUNDLES_RELEASED', userId: user.id, data: { lineId: pick.requestLineId, released } });
      }
      if ((await tx.materialRequestPick.count({ where: { requestId: id } })) === 0) {
        await tx.materialRequest.update({ where: { id }, data: { status: 'SENT' } });
      }
    });
    return this.get(id, user);
  }

  // --- Shipment (physical exit) ------------------------------------------------

  // Every prepared bundle is transferred, whole, to the store (closed ones
  // stay closed); its reservation is consumed. Once per request: a repeated
  // confirmation with the same key changes nothing; another key is refused.
  async ship(id: string, dto: ShipDto, user: SafeUser) {
    try {
      await this.run(async (tx) => {
        const request = await this.lockRequest(tx, id, user);
        if (request.status === 'SHIPPED' || request.status === 'RECEIVED') {
          if (request.shipOperationKey === dto.operationKey) return;
          throw new ConflictException('La solicitud ya fue despachada; no se registra otra salida');
        }
        this.requirePreparer(request, user);
        const picks = await tx.materialRequestPick.findMany({ where: { requestId: id }, orderBy: { bundleId: 'asc' } });
        if (picks.length === 0) throw new BadRequestException('Prepara al menos un paquete antes de confirmar la salida');
        const unread = await tx.stockReservation.findMany({
          where: { status: 'ACTIVE', materialRequestLine: { requestId: id }, bundleId: { notIn: picks.map((pick) => pick.bundleId) } },
          select: { bundle: { select: { epc: true } } },
        });
        if (unread.length > 0) {
          throw new BadRequestException(`Faltan por leer ${unread.length} ${unread.length === 1 ? 'paquete asignado' : 'paquetes asignados'}: ${unread.map((r) => r.bundle.epc).join(', ')}`);
        }
        await tx.$queryRaw`SELECT id FROM "bundles" WHERE id = ANY(${picks.map((pick) => pick.bundleId)}::text[]) ORDER BY id FOR UPDATE`;
        const place = await requirePlace(tx, request.destinationLocationId, null);
        const now = new Date();
        const reason = `Solicitud ${request.number} → ${place.location.name}`;
        for (const pick of picks) {
          const bundle = await tx.bundle.findUniqueOrThrow({ where: { id: pick.bundleId } });
          if (bundle.inventoryLocationId !== request.sourceLocationId || bundle.quantity !== pick.quantity) {
            throw new ConflictException(`El paquete ${bundle.epc} cambió desde que se preparó (cantidad o ubicación); quítalo y vuelve a leerlo`);
          }
          const held = await tx.stockReservation.aggregate({
            where: { bundleId: bundle.id, materialRequestLineId: pick.requestLineId, status: 'ACTIVE' },
            _sum: { quantity: true },
          });
          if ((held._sum.quantity ?? 0) !== bundle.quantity) {
            throw new ConflictException(`La reserva del paquete ${bundle.epc} no coincide con lo preparado; quítalo y vuelve a leerlo`);
          }
          await tx.stockReservation.updateMany({
            where: { bundleId: bundle.id, materialRequestLineId: pick.requestLineId, status: 'ACTIVE' },
            data: { status: 'CONSUMED', closedAt: now },
          });
          const transfer = await moveBundle(tx, bundle, place, reason);
          const key = `material-request:${dto.operationKey}:${bundle.id}`;
          await tx.inventoryMovement.create({
            data: { ...transfer, bundleId: bundle.id, occurredAt: now, performedById: user.id, operationKey: key, materialRequestId: id },
          });
        }
        await tx.materialRequest.update({
          where: { id },
          data: { status: 'SHIPPED', shippedAt: now, shippedById: user.id, shipOperationKey: dto.operationKey },
        });
        await tx.task.updateMany({ where: { materialRequestId: id, kind: 'MATERIAL_REQUEST', completedAt: null, cancelledAt: null }, data: { completedAt: now } });
        const receiver = await this.nextReceiver(tx, request);
        const profiles = picks.reduce((sum, pick) => sum + pick.quantity, 0);
        await tx.task.create({
          data: {
            title: `Recibir ${request.number} en ${place.location.name}`,
            description: `Salió de bodega con ${picks.length} ${picks.length === 1 ? 'paquete' : 'paquetes'} (${profiles} perfiles, completos como estaban). Márcalo como recibido al llegar.`,
            dueAt: new Date(now.getTime() + 24 * 3_600_000),
            assigneeId: receiver,
            createdById: user.id,
            kind: 'MATERIAL_RECEPTION',
            materialRequestId: id,
          },
        });
        await enqueue(tx, [
          { userId: receiver, kind: 'material-request-shipped', dedupeKey: `material-request-shipped:${id}` },
          { userId: request.createdById, kind: 'material-request-shipped', dedupeKey: `material-request-shipped:${id}` },
        ]);
        await audit(tx, { entity: 'MaterialRequest', entityId: id, action: 'SHIPPED', userId: user.id, data: { bundles: picks.length, profiles, receiverId: receiver } });
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        const current = await this.prisma.materialRequest.findUnique({ where: { id } });
        if (current?.shipOperationKey === dto.operationKey) return this.get(id, user);
      }
      throw error;
    }
    return this.get(id, user);
  }

  // --- Reception at the store --------------------------------------------------

  async receive(id: string, dto: ReceiveDto, user: SafeUser) {
    await this.run(async (tx) => {
      const request = await this.lockRequest(tx, id, user);
      const note = dto.note || null;
      const received = request.status === 'RECEIVED';
      if (received && !note) return;
      if (!received && request.status !== 'SHIPPED') throw new ConflictException('Solo se recibe una solicitud ya despachada');
      const task = await tx.task.findFirst({ where: { materialRequestId: id, kind: 'MATERIAL_RECEPTION' } });
      const me = await tx.user.findUnique({ where: { id: user.id }, select: { defaultInventoryLocationId: true } });
      const allowed =
        user.role === 'ADMIN' || task?.assigneeId === user.id || (user.role === 'WAREHOUSE' && me?.defaultInventoryLocationId === request.destinationLocationId);
      if (!allowed) throw new ForbiddenException('Solo el personal del almacén destino (o un administrador) marca la recepción');
      const now = new Date();
      if (received) {
        // Something noticed after marking it: added to the note, never lost.
        // The same one sent again changes nothing.
        const notes = request.receptionNote?.split(NOTE_SEPARATOR) ?? [];
        if (request.receptionNote === note || notes.includes(note!)) return;
        await tx.materialRequest.update({ where: { id }, data: { receptionNote: [...notes, note].join(NOTE_SEPARATOR) } });
        await enqueue(tx, [{ userId: request.createdById, kind: 'material-request-received', dedupeKey: `material-request-received:${id}:${now.getTime()}` }]);
        await audit(tx, { entity: 'MaterialRequest', entityId: id, action: 'RECEPTION_NOTE_ADDED', userId: user.id, reason: note });
        return;
      }
      await tx.materialRequest.update({ where: { id }, data: { status: 'RECEIVED', receivedAt: now, receivedById: user.id, receptionNote: note } });
      await tx.task.updateMany({ where: { materialRequestId: id, kind: 'MATERIAL_RECEPTION', completedAt: null, cancelledAt: null }, data: { completedAt: now } });
      await enqueue(tx, [{ userId: request.createdById, kind: 'material-request-received', dedupeKey: `material-request-received:${id}` }]);
      await audit(tx, { entity: 'MaterialRequest', entityId: id, action: 'RECEIVED', userId: user.id, reason: dto.note || null });
    });
    return this.get(id, user);
  }

  // --- Changes by the requester -----------------------------------------------

  private requireOwner(request: MaterialRequest, user: SafeUser) {
    if (request.status !== 'SENT' && request.status !== 'PREPARING') {
      throw new ConflictException(request.status === 'CANCELLED' ? 'La solicitud está cancelada' : 'La solicitud ya fue despachada');
    }
    if (user.role !== 'ADMIN' && request.createdById !== user.id) {
      throw new ForbiddenException('Solo quien creó la solicitud (o un administrador) puede cambiarla');
    }
  }

  // E.g. the worker in turn did not come today.
  async reassign(id: string, dto: AssigneeDto, user: SafeUser) {
    await this.run(async (tx) => {
      const request = await this.lockRequest(tx, id, user);
      this.requireOwner(request, user);
      if (request.assigneeId === dto.assigneeId) return;
      const worker = await this.requireWorker(tx, dto.assigneeId, request.sourceLocationId);
      await tx.materialRequest.update({ where: { id }, data: { assigneeId: worker.id } });
      await tx.task.updateMany({ where: { materialRequestId: id, kind: 'MATERIAL_REQUEST', completedAt: null }, data: { assigneeId: worker.id } });
      await enqueue(tx, [{ userId: worker.id, kind: 'material-request-assigned', dedupeKey: `material-request-assigned:${id}:${worker.id}:${Date.now()}` }]);
      await audit(tx, { entity: 'MaterialRequest', entityId: id, action: 'REASSIGNED', userId: user.id, data: { from: request.assigneeId, to: worker.id } });
    });
    return this.get(id, user);
  }

  // Before the shipment only; prepared bundles are released.
  async cancel(id: string, dto: CancelRequestDto, user: SafeUser) {
    await this.run(async (tx) => {
      const request = await this.lockRequest(tx, id, user);
      if (request.status === 'CANCELLED') return;
      this.requireOwner(request, user);
      const now = new Date();
      const released = await tx.stockReservation.updateMany({
        where: { materialRequestLine: { requestId: id }, status: 'ACTIVE' },
        data: { status: 'RELEASED', closedAt: now },
      });
      await tx.materialRequest.update({ where: { id }, data: { status: 'CANCELLED', cancelledAt: now, cancelledById: user.id, cancelReason: dto.reason } });
      await tx.task.updateMany({ where: { materialRequestId: id, completedAt: null, cancelledAt: null }, data: { cancelledAt: now } });
      await enqueue(tx, [{ userId: request.assigneeId, kind: 'material-request-cancelled', dedupeKey: `material-request-cancelled:${id}` }]);
      await audit(tx, { entity: 'MaterialRequest', entityId: id, action: 'CANCELLED', userId: user.id, reason: dto.reason, data: { releasedReservations: released.count } });
    });
    return this.get(id, user);
  }
}

const NOTE_SEPARATOR = ' · ';

function readText(bundle: { epc: string; quantity: number }, lineNo: number, { released, left, over }: { released: string[]; left: number; over: number }) {
  return (
    `Coincide: paquete ${bundle.epc} con ${bundle.quantity} perfiles, renglón ${lineNo}.` +
    (released.length > 0 ? ` Reemplaza a ${released.join(', ')}, que ${released.length === 1 ? 'queda libre' : 'quedan libres'}.` : '') +
    (left > 0 ? ` Faltan ${left} ${left === 1 ? 'paquete' : 'paquetes'} por leer en este renglón.` : ' Renglón completo.') +
    (over > 0 ? ` Van ${over} perfiles más de los pedidos.` : '')
  );
}
