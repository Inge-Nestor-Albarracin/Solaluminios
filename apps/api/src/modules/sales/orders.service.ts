import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { MaterialOrigin, PaymentStatus, Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { RetryableException } from '../../infrastructure/http/retryable.js';
import { audit, isLockTimeout, setLockTimeout, type Tx } from '../../shared/db.js';
import { Decimal, ZERO, dec } from '../../shared/money.js';
import type { SafeUser } from '../auth/auth.types.js';
import { hideProvenance } from '../auth/provenance.js';
import { cancelOpenDispatches } from '../dispatch/dispatch-cancel.js';
import { DEFAULT_PAGE_SIZE } from '../inventory/dto/inventory-query.dto.js';
import { accessoryReferenceIds } from '../catalog/catalog-kind.js';
import { saleAccessoryWarehouse } from '../accessories/accessory-warehouse.js';
import { enqueue } from '../notifications/outbox.js';
import type { CancelOrderDto, ConfirmOrderDto, OrderListQueryDto } from './dto/sales.dto.js';
import { mainProfileLocation, profileScope } from '../locations/branch-scope.js';
import { ReservationsService, type Allocation } from './reservations.service.js';
import { UntrackedDeliveryService } from './untracked-delivery.service.js';
import { COLLECTED_LATER, customerCredit, paidWithoutPayments } from './order-payments.js';
import { REASON_LABEL, SETTLEMENT_LABEL, orderMoney } from '../returns/returns.js';
import { requireBillingData, openBillingTask, billingAfterCancel } from './order-billing.js';
import { orderFilters } from './order-filters.js';
import { forViewer, authorSelect } from './sales-shared.js';

const orderInclude = {
  customer: { select: { id: true, name: true, taxId: true, email: true } },
  // Main location of the branch the profiles leave from (with its branch).
  inventoryLocation: { select: { id: true, code: true, name: true, type: true, branch: { select: { id: true, name: true } } } },
  createdBy: { select: { id: true, name: true } },
  convertedBy: { select: { id: true, name: true } },
  globalDiscountApprovedBy: { select: { id: true, name: true } },
  paymentStatusBy: { select: { id: true, name: true } },
  billedBy: { select: { id: true, name: true } },
  quote: { select: { id: true, number: true } },
  payments: {
    orderBy: [{ paidOn: 'asc' }, { createdAt: 'asc' }],
    select: {
      id: true,
      medium: true,
      // Transfers: where the money was received (null: «Sin especificar»).
      transferEntity: { select: { id: true, name: true } },
      amount: true,
      paidOn: true,
      note: true,
      atSale: true,
      createdAt: true,
      updatedAt: true,
      createdBy: { select: { id: true, name: true } },
      updatedBy: { select: { id: true, name: true } },
    },
  },
  lines: {
    orderBy: { lineNo: 'asc' },
    include: {
      supplier: { select: { id: true, code: true, name: true } },
      manualApprovedBy: { select: { id: true, name: true } },
      discountApprovedBy: { select: { id: true, name: true } },
      deliveredBy: { select: { id: true, name: true } },
      reservations: { where: { status: 'ACTIVE' }, select: { quantity: true, dispatchLineId: true } },
      dispatchLines: { select: { quantity: true, offcutPieces: true, dispatchedQuantity: true, dispatch: { select: { status: true } } } },
    },
  },
  dispatches: {
    orderBy: { createdAt: 'asc' },
    select: {
      id: true,
      number: true,
      status: true,
      dueAt: true,
      partial: true,
      confirmedAt: true,
      assignee: { select: { id: true, name: true } },
      _count: { select: { incidents: { where: { status: 'OPEN' } } } },
    },
  },
  // Sales returns of the order (documento DV): header only.
  returns: {
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      number: true,
      status: true,
      reason: true,
      settlement: true,
      amount: true,
      baseAmount: true,
      settledAmount: true,
      createdAt: true,
      receivedAt: true,
      refundedAt: true,
      creditNoteNumber: true,
      _count: { select: { lines: true } },
    },
  },
} satisfies Prisma.SalesOrderInclude;

type OrderWithLines = Prisma.SalesOrderGetPayload<{ include: typeof orderInclude }>;

// Sales orders: reading, confirming (reserves every line or nothing),
// cancelling, payment state and invoice number.
@Injectable()
export class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly untracked: UntrackedDeliveryService,
    private readonly reservations: ReservationsService,
  ) {}

  // ADMIN: every order. BILLING: the orders sent to billing. SALES: its own.
  orderScope(user: SafeUser): Prisma.SalesOrderWhereInput {
    if (user.role === 'ADMIN') return {};
    if (user.role === 'BILLING') return { requiresBilling: true };
    return { createdById: user.id };
  }

  async listOrders(query: OrderListQueryDto, user: SafeUser) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? DEFAULT_PAGE_SIZE;
    // SALES: always within its own orders (whatever seller it asks for).
    const where: Prisma.SalesOrderWhereInput = { AND: [orderFilters(query), this.orderScope(user)] };
    const [total, items] = await this.prisma.$transaction([
      this.prisma.salesOrder.count({ where }),
      this.prisma.salesOrder.findMany({
        where,
        include: {
          ...(user.role === 'ADMIN' || user.role === 'BILLING' ? { createdBy: authorSelect, convertedBy: authorSelect } : {}),
          billedBy: authorSelect,
          _count: { select: { lines: true, dispatches: true } },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    return { items, page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) };
  }

  // Entities where Solaluminios receives transfers (the only list; inactive
  // ones are not offered).
  transferEntities() {
    return this.prisma.transferEntity.findMany({ where: { active: true }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], select: { id: true, name: true } });
  }

  async getOrder(id: string, user: SafeUser) {
    return hideProvenance(forViewer(await this.withPayments(await this.loadOrder(id, user), user), user), user);
  }

  // Payments of the order, with total paid and balance computed here (never
  // typed by anyone), and the corrections of each one from the audit. Only
  // who records payments sees them (ADMIN and the owner seller): billing
  // reads the order without them. Authors of payments and corrections: ADMIN.
  //
  // Returns (documento DV) are shown to everyone who sees the order (billing
  // makes their credit notes). The balance counts them: net total = total −
  // value returned; paid = payments − what was given back to the customer.
  private async withPayments<T extends { total: Decimal; customerId: string; payments: OrderWithLines['payments']; returns: OrderWithLines['returns'] }>(
    order: T,
    user: SafeUser,
  ) {
    const { payments, returns, ...rest } = order;
    const received = returns.filter((r) => r.status === 'RECEIVED');
    const returned = received.reduce((total, r) => total.plus(dec(r.amount)), ZERO);
    const settled = received.reduce((total, r) => total.plus(dec(r.settledAmount)), ZERO);
    const returnList = returns.map(({ _count, amount, baseAmount, settledAmount, ...r }) => ({
      ...r,
      reasonLabel: REASON_LABEL[r.reason],
      settlementLabel: SETTLEMENT_LABEL[r.settlement],
      lines: _count.lines,
      amount: amount?.toFixed(2) ?? null,
      baseAmount: baseAmount?.toFixed(2) ?? null,
      settledAmount: settledAmount?.toFixed(2) ?? null,
      refundPending: r.status === 'RECEIVED' && r.settlement === 'REFUND' && dec(settledAmount).gt(ZERO) && !r.refundedAt,
    }));
    const returnSummary = { returned: returned.toFixed(2), net: order.total.minus(returned).toFixed(2) };
    if (user.role !== 'ADMIN' && user.role !== 'SALES' && user.role !== 'ACCESSORIES') return { ...rest, returns: returnList, returnSummary };
    const admin = user.role === 'ADMIN';
    const edits = payments.length
      ? await this.prisma.auditEvent.findMany({
          where: { entity: 'SalesOrderPayment', action: 'PAYMENT_EDITED', entityId: { in: payments.map((p) => p.id) } },
          orderBy: { at: 'asc' },
          select: { entityId: true, at: true, data: true, user: { select: { id: true, name: true } } },
        })
      : [];
    const paid = payments.reduce((total, p) => total.plus(p.amount), ZERO);
    const { net, balance } = orderMoney({ total: order.total, paid, returned, settled });
    return {
      ...rest,
      returns: returnList,
      returnSummary,
      // Saldo a favor of the customer (from returns), usable as a payment.
      customerCredit: (await customerCredit(this.prisma, order.customerId)).toFixed(2),
      payments: payments.map(({ createdBy, updatedBy, ...payment }) => ({
        ...payment,
        paidOn: payment.paidOn.toISOString().slice(0, 10),
        edited: updatedBy !== null,
        ...(admin ? { createdBy, updatedBy } : {}),
        changes: edits
          .filter((e) => e.entityId === payment.id)
          .map((e) => ({ at: e.at, changed: (e.data as { changed?: unknown } | null)?.changed ?? {}, ...(admin ? { by: e.user } : {}) })),
      })),
      paymentSummary: {
        // No records: an order converted before payments existed (nothing is
        // invented) or an abono / cartera order still without abonos.
        recorded: payments.length > 0,
        total: order.total.toFixed(2),
        // Value of the received returns and what of it went back to the
        // customer (saldo a favor or reintegro); the rest lowered the balance.
        returned: returned.toFixed(2),
        settled: settled.toFixed(2),
        net: net.toFixed(2),
        paid: paid.toFixed(2),
        balance: balance.toFixed(2),
        complete: payments.length > 0 && balance.lte(ZERO),
      },
    };
  }

  // Full order (with its authors) for internal use, e.g. the printable copy.
  async loadOrder(id: string, user: SafeUser) {
    const order = await this.prisma.salesOrder.findFirst({ where: { id, ...this.orderScope(user) }, include: orderInclude });
    if (!order) throw new NotFoundException('La orden no existe');
    const withLines = this.withFulfilment(order);
    // Accessory lines: counted in units and dispatched by Accesorios.
    const accessories = await accessoryReferenceIds(this.prisma, order.lines.map((line) => line.referenceId));
    return { ...withLines, lines: withLines.lines.map((line) => ({ ...line, accessory: accessories.has(line.referenceId), supplierCode: accessories.get(line.referenceId) ?? null })) };
  }

  // Derived fulfilment per line (single source of truth: reservations and
  // dispatch lines). Never stored on the order.
  withFulfilment(order: OrderWithLines) {
    const lines = order.lines.map((line) => {
      if (!line.stockTracked) {
        // Sold without inventory: never reserved nor dispatched; delivered
        // as a whole when the warehouse marks it (nothing left to authorise).
        const { reservations: _reservations, dispatchLines: _dispatchLines, ...rest } = line;
        const delivered = line.deliveredAt ? line.quantity : 0;
        return {
          ...rest,
          reservedQuantity: 0,
          authorisedQuantity: 0,
          dispatchedQuantity: delivered,
          pendingQuantity: line.quantity - delivered,
          unauthorisedQuantity: 0,
        };
      }
      const reserved = line.reservations.reduce((total, r) => total + r.quantity, 0);
      const live = line.dispatchLines.filter((dl) => dl.dispatch.status !== 'CANCELLED');
      const authorised = live.reduce((total, dl) => total + dl.quantity, 0);
      const dispatched = line.dispatchLines.reduce((total, dl) => total + dl.dispatchedQuantity, 0);
      const { reservations: _reservations, dispatchLines: _dispatchLines, ...rest } = line;
      return {
        ...rest,
        reservedQuantity: reserved,
        authorisedQuantity: authorised,
        dispatchedQuantity: dispatched,
        deliveredOffcuts: line.lengthMeters !== null && dispatched > 0 &&
          live.every((dl) => !dl.dispatchedQuantity || dl.offcutPieces !== null)
          ? live.reduce((sum, dl) => sum + (dl.dispatchedQuantity ? dl.offcutPieces ?? 0 : 0), 0)
          : undefined,
        pendingQuantity: line.quantity - dispatched,
        unauthorisedQuantity: line.quantity - authorised,
      };
    });
    return { ...order, lines };
  }

  async lockOrder(tx: Tx, id: string, user: SafeUser) {
    await setLockTimeout(tx);
    const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "sales_orders" WHERE id = ${id} FOR UPDATE`;
    const order = rows.length ? await tx.salesOrder.findFirst({ where: { id, ...this.orderScope(user) } }) : null;
    if (!order) throw new NotFoundException('La orden no existe');
    return order;
  }

  // Reserves the full pending quantity of every line in the chosen branch
  // (all its warehouses and stores, docs/bitacora.md#ordenes-y-reservas), or nothing. Idempotent by state (a confirmed order is returned as is).
  async confirmOrder(id: string, dto: ConfirmOrderDto, user: SafeUser) {
    try {
      const outcome = await this.prisma.$transaction(
        async (tx) => {
          const order = await this.lockOrder(tx, id, user);
          if (order.status === 'CONFIRMED' || order.status === 'COMPLETED') return { confirmed: true, shortages: [] };
          if (order.status === 'CANCELLED') throw new ConflictException('La orden está cancelada');

          // Lines sold without inventory are never reserved: the warehouse
          // gets a task to deliver them.
          const lines = await tx.salesOrderLine.findMany({
            where: { salesOrderId: id, stockTracked: true },
            orderBy: { lineNo: 'asc' },
            include: { dispatchLines: { include: { dispatch: true } } },
          });
          // Accessories are reserved in the accessories warehouse; profiles
          // (and lines sold without inventory) in the chosen location. Still
          // all or nothing for the whole order.
          const accessories = await accessoryReferenceIds(tx, lines.map((line) => line.referenceId));
          const untrackedLines = await tx.salesOrderLine.count({ where: { salesOrderId: id, stockTracked: false } });
          const needsLocation = untrackedLines > 0 || lines.some((line) => !accessories.has(line.referenceId));
          let profileLocation: string | null = null;
          let profileLocations: string[] = [];
          if (needsLocation) {
            // Sales choose the branch; the order keeps its main location and
            // reserves in every warehouse and store of the branch. A location
            // (older clients) stands for its branch.
            let mainId = dto.inventoryLocationId ?? null;
            if (!mainId && dto.branchId) {
              const branch = await tx.branch.findUnique({ where: { id: dto.branchId } });
              if (!branch?.active) throw new BadRequestException('La sucursal no existe o está inactiva');
              const main = await mainProfileLocation(tx, branch.id);
              if (!main) throw new BadRequestException(`La sucursal ${branch.name} no tiene bodegas ni almacenes activos`);
              mainId = main.id;
            }
            if (!mainId) throw new BadRequestException('Elige la sucursal de la que salen los perfiles');
            const location = await tx.inventoryLocation.findUnique({ where: { id: mainId }, include: { branch: true } });
            if (!location?.active || !location.branch.active) throw new BadRequestException('La ubicación no existe o está inactiva');
            if (dto.branchId && location.branchId !== dto.branchId) throw new BadRequestException(`La ubicación ${location.name} no es de la sucursal elegida`);
            if (location.type === 'ACCESSORY_WAREHOUSE') throw new BadRequestException('Los perfiles no salen de la bodega de accesorios: elige su ubicación');
            profileLocation = location.id;
            profileLocations = await profileScope(tx, location.id);
            await this.untracked.openTask(tx, order, profileLocation, user);
          }
          let accessoryLocation: string | null = null;
          if (accessories.size > 0) {
            accessoryLocation = order.accessoryLocationId ?? dto.accessoryLocationId ?? (await saleAccessoryWarehouse(tx, user));
            const warehouse = await tx.inventoryLocation.findUnique({ where: { id: accessoryLocation }, include: { branch: true } });
            if (!warehouse || warehouse.type !== 'ACCESSORY_WAREHOUSE' || !warehouse.active || !warehouse.branch.active) {
              throw new BadRequestException('La bodega de accesorios no existe o está inactiva');
            }
          }
          const locationOf = (line: { referenceId: string }) => (accessories.has(line.referenceId) ? [accessoryLocation!] : profileLocations);
          // Lock every candidate bundle of every line once, in id order.
          const candidates = new Set<string>();
          for (const line of lines) {
            for (const bundleId of await this.reservations.candidateIds(tx, line, locationOf(line))) candidates.add(bundleId);
          }
          await this.reservations.lockBundles(tx, [...candidates]);

          const taken = new Map<string, number>();
          const plans: { lineId: string; allocations: Allocation[] }[] = [];
          const shortages: { lineNo: number; referenceCode: string; finishCode: string; origin: MaterialOrigin | null; required: number; available: number; missing: number }[] = [];
          // Restricted lines (supplier, then origin) plan first, so a line
          // that takes any origin does not use the profiles they need.
          const restriction = (line: { supplierId: string | null; origin: MaterialOrigin | null }) => Number(!!line.supplierId) * 2 + Number(!!line.origin);
          for (const line of [...lines].sort((a, b) => restriction(b) - restriction(a) || a.lineNo - b.lineNo)) {
            // Quantities already authorised in partial dispatches keep their own reservations.
            const authorised = line.dispatchLines.filter((dl) => dl.dispatch.status !== 'CANCELLED').reduce((total, dl) => total + dl.quantity, 0);
            const required = line.quantity - authorised;
            if (required <= 0) continue;
            const plan = await this.reservations.plan(tx, line, locationOf(line), required, taken, candidates);
            if (plan.shortage > 0) {
              shortages.push({ lineNo: line.lineNo, referenceCode: line.referenceCode, finishCode: line.finishCode, origin: line.origin, required, available: plan.available, missing: plan.shortage });
            }
            for (const allocation of plan.allocations) taken.set(allocation.bundleId, (taken.get(allocation.bundleId) ?? 0) + allocation.quantity);
            plans.push({ lineId: line.id, allocations: plan.allocations });
          }
          if (shortages.length > 0) {
            await tx.salesOrder.update({ where: { id }, data: { status: 'PENDING_SUPPLY', inventoryLocationId: profileLocation, accessoryLocationId: accessoryLocation } });
            return { confirmed: false, shortages: shortages.sort((a, b) => a.lineNo - b.lineNo) };
          }
          for (const plan of plans) {
            for (const allocation of plan.allocations) {
              await tx.stockReservation.create({
                data: { bundleId: allocation.bundleId, salesOrderLineId: plan.lineId, quantity: allocation.quantity, createdById: user.id },
              });
            }
          }
          await tx.salesOrder.update({
            where: { id },
            data: { status: 'CONFIRMED', inventoryLocationId: profileLocation, accessoryLocationId: accessoryLocation, confirmedAt: new Date() },
          });
          return { confirmed: true, shortages: [] };
        },
        { maxWait: 10000, timeout: 30000 },
      );
      return { ...hideProvenance(outcome, user), order: await this.getOrder(id, user) };
    } catch (error) {
      if (isLockTimeout(error)) throw new RetryableException('Hay paquetes ocupados por otra operación; reintenta la confirmación en unos segundos.');
      throw error;
    }
  }

  // Abono / cartera orders are paid when their payments cover the balance,
  // never by hand: a hand-marked order let a return give back money that never
  // came in (testers, 23/12/2026). Only orders marked by the previous version
  // go back to pending here, to record their real payments.
  async setPaymentStatus(id: string, status: PaymentStatus, user: SafeUser) {
    await this.prisma.$transaction(async (tx) => {
      const order = await this.lockOrder(tx, id, user);
      if (!order.paymentMethod || !COLLECTED_LATER.includes(order.paymentMethod)) {
        throw new ConflictException('Solo las órdenes con abono o a crédito (cartera) registran si ya están pagadas');
      }
      if (order.paymentStatus === status) return;
      if (status === 'PAID') {
        throw new ConflictException('Una orden queda pagada con sus pagos: registra lo recibido en «Agregar abono» (valor, fecha y método) y el estado cambia solo al llegar a saldo cero');
      }
      if (!(await paidWithoutPayments(tx, order))) {
        throw new ConflictException('El estado de pago lo calculan los pagos registrados: agrega o corrige un abono');
      }
      await tx.salesOrder.update({ where: { id }, data: { paymentStatus: status, paymentStatusAt: new Date(), paymentStatusById: user.id } });
      await audit(tx, { entity: 'SalesOrder', entityId: id, action: 'PAYMENT_STATUS_CHANGED', userId: user.id, data: { from: order.paymentStatus, to: status } });
    });
    return this.getOrder(id, user);
  }

  // Releases pending reservations and open dispatches. Not while the
  // customer keeps delivered material (it must be returned first).
  // Accessories have no return yet: if they came back, the administrator
  // cancels saying whether they go back to their baskets now or an
  // adjustment already did it.
  async cancelOrder(id: string, { reason, deliveredAccessories }: CancelOrderDto, user: SafeUser) {
    if (deliveredAccessories && user.role !== 'ADMIN') {
      throw new ForbiddenException('Solo un administrador cancela una orden con accesorios ya entregados');
    }
    await this.prisma.$transaction(async (tx) => {
      const order = await this.lockOrder(tx, id, user);
      if (order.status === 'CANCELLED') return;
      if (order.status === 'COMPLETED') throw new ConflictException('La orden ya fue entregada por completo');
      // Material bodega already delivered (confirmed dispatches, or lines
      // without inventory marked delivered): a cancelled order receives no
      // returns, so the order is not cancelled while the customer has it
      // (first its return is received).
      const lines = await tx.salesOrderLine.findMany({
        where: { salesOrderId: id },
        select: {
          lineNo: true, quantity: true, stockTracked: true, deliveredAt: true, referenceId: true,
          dispatchLines: {
            where: { dispatch: { status: 'CONFIRMED' } },
            select: { dispatchedQuantity: true, picks: { select: { bundleId: true, quantity: true } } },
          },
          returnLines: { where: { salesReturn: { status: 'RECEIVED' } }, select: { goodQuantity: true, damagedQuantity: true } },
        },
        orderBy: { lineNo: 'asc' },
      });
      const accessories = await accessoryReferenceIds(tx, lines.map((line) => line.referenceId));
      const withCustomer = lines.filter((line) => {
        const delivered = line.stockTracked
          ? line.dispatchLines.reduce((sum, d) => sum + d.dispatchedQuantity, 0)
          : line.deliveredAt ? line.quantity : 0;
        const returned = line.returnLines.reduce((sum, r) => sum + (r.goodQuantity ?? 0) + (r.damagedQuantity ?? 0), 0);
        return delivered > returned;
      });
      const kept = withCustomer.filter((line) => !accessories.has(line.referenceId));
      const keptAccessories = withCustomer.filter((line) => accessories.has(line.referenceId));
      const linesText = (some: { lineNo: number }[]) => (some.length === 1 ? `el renglón ${some[0].lineNo}` : `los renglones ${some.map((line) => line.lineNo).join(', ')}`);
      if (kept.length > 0) {
        const which = linesText(kept);
        throw new ConflictException(
          `Bodega ya entregó ${which}: la orden no se cancela mientras el cliente tenga ese material. Si lo devuelve, registra primero la devolución`,
        );
      }
      if (keptAccessories.length > 0 && !deliveredAccessories) {
        throw new ConflictException(
          `Ya se entregaron los accesorios de ${linesText(keptAccessories)}: la orden no se cancela mientras el cliente los tenga. Si los devolvió, un administrador la cancela indicando que volvieron`,
        );
      }
      if (deliveredAccessories === 'RESTOCK') {
        await this.restockAccessories(tx, order, keptAccessories.flatMap((line) => line.dispatchLines.flatMap((d) => d.picks)), user);
      }
      const open = await tx.dispatch.findMany({ where: { salesOrderId: id, status: 'OPEN' }, select: { id: true } });
      await cancelOpenDispatches(tx, { dispatchIds: open.map((d) => d.id), reason, userId: user.id, keepReservations: false });
      await tx.stockReservation.updateMany({
        where: { salesOrderLine: { salesOrderId: id }, status: 'ACTIVE' },
        data: { status: 'RELEASED', closedAt: new Date() },
      });
      await tx.salesOrder.update({ where: { id }, data: { status: 'CANCELLED', cancelledAt: new Date(), cancelReason: reason } });
      await this.untracked.cancelTask(tx, id);
      await audit(tx, { entity: 'SalesOrder', entityId: id, action: 'CANCELLED', userId: user.id, reason, ...(keptAccessories.length > 0 ? { data: { deliveredAccessories, lines: keptAccessories.map((line) => line.lineNo) } } : {}) });
      if (order.requiresBilling) await billingAfterCancel(tx, order, reason, user);
    });
    return this.getOrder(id, user);
  }

  // Accessories of a cancelled order back into the baskets they left.
  private async restockAccessories(tx: Tx, order: { id: string; number: string }, picks: { bundleId: string; quantity: number }[], user: SafeUser) {
    const back = new Map<string, number>();
    for (const pick of picks) back.set(pick.bundleId, (back.get(pick.bundleId) ?? 0) + pick.quantity);
    await this.reservations.lockBundles(tx, [...back.keys()]);
    const now = new Date();
    for (const [bundleId, quantity] of back) {
      const bundle = await tx.bundle.findUniqueOrThrow({ where: { id: bundleId } });
      await tx.bundle.update({ where: { id: bundleId }, data: { quantity: bundle.quantity + quantity } });
      await tx.inventoryMovement.create({
        data: {
          bundleId,
          type: 'ADJUSTMENT_IN',
          quantity,
          quantityBefore: bundle.quantity,
          quantityAfter: bundle.quantity + quantity,
          destinationLocationId: bundle.inventoryLocationId,
          destinationRackId: bundle.rackId,
          reason: `Orden ${order.number} cancelada: el cliente devolvió los accesorios`,
          occurredAt: now,
          performedById: user.id,
          operationKey: `order-cancel:${order.id}:${bundleId}`,
        },
      });
    }
  }

  // The seller (own orders) or ADMIN marks whether the order needs an
  // invoice. Unmarking is possible until it is invoiced.
  async setBilling(id: string, required: boolean, user: SafeUser) {
    await this.prisma.$transaction(async (tx) => {
      const order = await this.lockOrder(tx, id, user);
      if (order.requiresBilling === required) return;
      if (order.status === 'CANCELLED') throw new ConflictException('La orden está cancelada');
      if (!required && order.billedAt) {
        throw new ConflictException(`La orden ya está facturada (factura ${order.invoiceNumber}): ya no se puede desmarcar`);
      }
      if (required) {
        await requireBillingData(tx, order.customerId);
        await tx.salesOrder.update({ where: { id }, data: { requiresBilling: true, billingRequestedAt: new Date() } });
        await openBillingTask(tx, order, user);
      } else {
        await tx.salesOrder.update({ where: { id }, data: { requiresBilling: false, billingRequestedAt: null } });
        const task = await tx.task.findUnique({ where: { salesOrderId_kind: { salesOrderId: id, kind: 'BILLING' } } });
        if (task && !task.completedAt && !task.cancelledAt) {
          await tx.task.update({ where: { id: task.id }, data: { cancelledAt: new Date() } });
          await enqueue(tx, [{ userId: task.assigneeId, kind: 'billing-cancelled', dedupeKey: `billing-cancelled:${id}:${Date.now()}` }]);
        }
      }
      await audit(tx, { entity: 'SalesOrder', entityId: id, action: required ? 'BILLING_REQUESTED' : 'BILLING_UNREQUESTED', userId: user.id });
    });
    return this.getOrder(id, user);
  }

  // The billing user (or ADMIN) records the number of the invoice made in
  // the billing software. Repeating the same number changes nothing.
  async recordInvoice(id: string, invoiceNumber: string, user: SafeUser) {
    await this.prisma.$transaction(async (tx) => {
      const order = await this.lockOrder(tx, id, user);
      if (order.billedAt) {
        if (order.invoiceNumber === invoiceNumber) return;
        throw new ConflictException(`La orden ya está facturada con la factura ${order.invoiceNumber}`);
      }
      if (!order.requiresBilling) throw new ConflictException('La orden no está marcada para facturación');
      if (order.status === 'CANCELLED') throw new ConflictException('La orden está cancelada: no se factura');
      const now = new Date();
      await tx.salesOrder.update({ where: { id }, data: { invoiceNumber, billedAt: now, billedById: user.id } });
      await tx.task.updateMany({ where: { salesOrderId: id, kind: 'BILLING', completedAt: null }, data: { completedAt: now, cancelledAt: null } });
      await enqueue(tx, [{ userId: order.createdById, kind: 'order-billed', dedupeKey: `order-billed:${id}` }]);
      await audit(tx, { entity: 'SalesOrder', entityId: id, action: 'INVOICED', userId: user.id, data: { invoiceNumber } });
    });
    return this.getOrder(id, user);
  }
}
