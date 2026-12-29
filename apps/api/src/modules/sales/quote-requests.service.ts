import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma, QuoteRequestKind } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { audit, isUniqueViolation, type Tx } from '../../shared/db.js';
import { Decimal, dec } from '../../shared/money.js';
import type { SafeUser } from '../auth/auth.types.js';
import { hasCostAccess } from '../auth/cost-access.js';
import { enqueue } from '../notifications/outbox.js';
import type { ApprovePriceDto, DiscountRequestDto, PriceRequestDto } from './dto/sales.dto.js';
import { sellerGlobalLimit } from './discount-authorization.js';
import { QuotesService } from './quotes.service.js';
import { PricesService } from './prices.service.js';
import { closeRequest } from './quote-request-close.js';
import { bothDiscounts, manualSignature, type ManualPriceItem, type ManualPriceDetails, globalBase, percentText, moneyText, requireSeenQuote } from './sales-shared.js';

// Time the chosen administrator has to answer a discount request. After it the
// task stays pending, flagged as overdue (it is never lost).
const DISCOUNT_ANSWER_HOURS = 24;

const DISCOUNT_STATUS = { PENDING: 'pendiente', APPROVED: 'aprobada', REJECTED: 'rechazada', CANCELLED: 'cancelada' } as const;

const PRICE_REQUEST_REPLACE =
  'Ya hay una solicitud de precio manual en curso. Si continúas, la anterior se cancela y se pierde su avance; confirma para continuar.';

// Authorisations a seller asks an administrator for: global discount above
// 3 % and manual prices.
@Injectable()
export class QuoteRequestsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly quotes: QuotesService,
    private readonly prices: PricesService,
  ) {}

  // Administrators a seller may ask (active ADMIN users).
  discountApprovers() {
    return this.prisma.user.findMany({ where: { role: 'ADMIN', active: true }, select: { id: true, name: true }, orderBy: [{ name: 'asc' }, { id: 'asc' }] });
  }

  // Who authorises a manual price: active administrators with access to costs
  // (the request shows the estimated cost and margin).
  priceApprovers() {
    return this.prisma.user.findMany({
      where: { role: 'ADMIN', costAccess: true, active: true },
      select: { id: true, name: true },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
  }

  // In-app notice of the sales menu: the answers to the session user's own
  // requests (approved or rejected) it has not seen yet, newest first. It
  // works without push notifications enabled on the device.
  async requestUpdates(user: SafeUser) {
    const where: Prisma.QuoteDiscountRequestWhereInput = {
      requestedById: user.id,
      status: { in: ['APPROVED', 'REJECTED'] },
      requesterSeenAt: null,
    };
    const [count, items] = await Promise.all([
      this.prisma.quoteDiscountRequest.count({ where }),
      this.prisma.quoteDiscountRequest.findMany({
        where,
        orderBy: [{ resolvedAt: 'desc' }, { id: 'desc' }],
        take: 20,
        select: {
          id: true,
          kind: true,
          status: true,
          requestedPercent: true,
          resolution: true,
          resolvedAt: true,
          approver: { select: { id: true, name: true } },
          quote: { select: { id: true, number: true, customerName: true } },
        },
      }),
    ]);
    return { count, items };
  }

  // The seller opened the quote: its answered requests are seen. Only its
  // own requests; repeating it changes nothing.
  async markRequestUpdatesSeen(quoteId: string, user: SafeUser) {
    const { count } = await this.prisma.quoteDiscountRequest.updateMany({
      where: { quoteId, requestedById: user.id, status: { in: ['APPROVED', 'REJECTED'] }, requesterSeenAt: null },
      data: { requesterSeenAt: new Date() },
    });
    return { seen: count };
  }

  // SALES asks the administrator it chooses for a global discount above its
  // limit. It becomes a task of that administrator; the quote keeps its
  // current discount until the request is approved. One open request per
  // quote: repeating the same request (double click, lost answer) is a no-op.
  async requestDiscount(quoteId: string, dto: DiscountRequestDto, user: SafeUser) {
    if (user.role === 'ADMIN') {
      throw new BadRequestException('Como administrador aplicas el descuento global directamente al guardar la cotización');
    }
    const percent = dec(dto.percent);
    try {
      await this.prisma.$transaction(async (tx) => {
        const locked = await this.quotes.lockQuote(tx, quoteId, user);
        if (locked.status !== 'DRAFT') throw new ConflictException('Solo se pide descuento para una cotización vigente (borrador)');
        const pending = await tx.quoteDiscountRequest.findFirst({ where: { quoteId, kind: 'GLOBAL_DISCOUNT', status: 'PENDING' } });
        if (pending) {
          if (pending.requestedPercent?.equals(percent) && pending.approverId === dto.approverId) return;
          throw new ConflictException('Esta cotización ya tiene una solicitud de descuento pendiente; cancélala para enviar otra');
        }
        await this.requireNoLineDiscount(tx, quoteId);
        if (percent.greaterThan(100)) throw new BadRequestException('El descuento global no puede superar 100 %');
        const saved = await tx.quote.findUniqueOrThrow({
          where: { id: quoteId },
          select: { subtotal: true, discountTotal: true, globalDiscountApprovedPercent: true, globalDiscountApprovedBase: true },
        });
        const limit = sellerGlobalLimit(saved, globalBase(saved));
        if (!percent.greaterThan(limit)) {
          throw new BadRequestException(`Hasta ${percentText(limit)} % aplicas el descuento global tú mismo; la solicitud es para un descuento mayor`);
        }
        const approver = await tx.user.findUnique({ where: { id: dto.approverId }, select: { role: true, active: true } });
        if (!approver || approver.role !== 'ADMIN' || !approver.active) {
          throw new BadRequestException('Elige un administrador activo para autorizar el descuento');
        }
        const quote = await tx.quote.findUniqueOrThrow({ where: { id: quoteId }, select: { number: true, customerName: true, total: true } });
        const request = await tx.quoteDiscountRequest.create({
          data: { quoteId, requestedPercent: percent, reason: dto.reason || null, requestedById: user.id, approverId: dto.approverId },
        });
        const now = new Date();
        await tx.task.create({
          data: {
            title: `Autorizar descuento global de ${percentText(percent)} % · ${quote.number}`,
            description:
              `${user.name} pide un descuento global de ${percentText(percent)} % en la cotización ${quote.number} ` +
              `para ${quote.customerName} (total actual ${moneyText(quote.total)}).${dto.reason ? ` Motivo: ${dto.reason}` : ''}`,
            dueAt: new Date(now.getTime() + DISCOUNT_ANSWER_HOURS * 3_600_000),
            createdAt: now,
            assigneeId: dto.approverId,
            createdById: user.id,
            kind: 'DISCOUNT_APPROVAL',
            discountRequestId: request.id,
          },
        });
        await enqueue(tx, [{ userId: dto.approverId, kind: 'discount-requested', dedupeKey: `discount-requested:${request.id}` }]);
        await audit(tx, {
          entity: 'Quote',
          entityId: quoteId,
          action: 'DISCOUNT_REQUESTED',
          userId: user.id,
          reason: dto.reason || undefined,
          data: { requestId: request.id, percent: percent.toString(), approverId: dto.approverId },
        });
      });
    } catch (error) {
      // Only one open request per quote (unique index), even if two arrive at once.
      if (isUniqueViolation(error)) throw new ConflictException('Esta cotización ya tiene una solicitud de descuento pendiente');
      throw error;
    }
    return this.quotes.getQuote(quoteId, user);
  }

  // Only the administrator the seller chose answers. Approving applies the
  // discount to the quote at once. Repeating the same answer is a no-op.
  async resolveDiscount(quoteId: string, requestId: string, decision: 'APPROVED' | 'REJECTED', resolution: string | undefined, user: SafeUser, seen?: string) {
    await this.prisma.$transaction(async (tx) => {
      const locked = await this.quotes.lockQuote(tx, quoteId, user);
      const request = await this.answerable(tx, quoteId, requestId, 'GLOBAL_DISCOUNT', user);
      if (request.status === decision) return;
      if (request.status !== 'PENDING') throw new ConflictException(`La solicitud ya está ${DISCOUNT_STATUS[request.status]}`);
      if (locked.status !== 'DRAFT') throw new ConflictException('La cotización ya no está vigente');
      if (decision === 'APPROVED') {
        // It may have been edited after the administrator opened it.
        requireSeenQuote(await tx.quote.findUniqueOrThrow({ where: { id: quoteId }, select: { updatedAt: true } }), seen);
        await this.requireNoLineDiscount(tx, quoteId);
      }
      await closeRequest(tx, request, decision, decision === 'REJECTED' ? resolution || null : null, user);
      if (decision === 'APPROVED') {
        await this.quotes.reapplyGlobalDiscount(tx, quoteId, request.requestedPercent!);
        // The authorisation covers this percentage at the current base.
        const saved = await tx.quote.findUniqueOrThrow({ where: { id: quoteId }, select: { subtotal: true, discountTotal: true } });
        await tx.quote.update({
          where: { id: quoteId },
          data: {
            globalDiscountApprovedPercent: request.requestedPercent,
            globalDiscountApprovedBase: globalBase(saved),
            globalDiscountApprovedById: user.id,
            globalDiscountApprovedAt: new Date(),
          },
        });
      }
      const kind = decision === 'APPROVED' ? 'discount-approved' : 'discount-rejected';
      await enqueue(tx, [{ userId: request.requestedById, kind, dedupeKey: `${kind}:${request.id}` }]);
    });
    return this.quotes.getQuote(quoteId, user);
  }

  private async requireNoLineDiscount(tx: Tx, quoteId: string) {
    const line = await tx.quoteLine.findFirst({ where: { quoteId, discountPercent: { gt: 0 } }, orderBy: { lineNo: 'asc' }, select: { lineNo: true } });
    if (line) throw new ConflictException(bothDiscounts(line.lineNo));
  }

  // The request of that kind on that quote, which only the administrator the
  // seller chose may answer.
  private async answerable(tx: Tx, quoteId: string, requestId: string, kind: QuoteRequestKind, user: SafeUser) {
    const request = await tx.quoteDiscountRequest.findFirst({ where: { id: requestId, quoteId, kind } });
    if (!request) throw new NotFoundException(kind === 'GLOBAL_DISCOUNT' ? 'La solicitud de descuento no existe' : 'La solicitud de precio manual no existe');
    if (request.approverId !== user.id) {
      throw new ForbiddenException('Solo el administrador elegido por el vendedor responde esta solicitud');
    }
    return request;
  }

  // The seller (or an administrator) withdraws an open request.
  async cancelDiscountRequest(quoteId: string, requestId: string, user: SafeUser, kind: QuoteRequestKind = 'GLOBAL_DISCOUNT') {
    await this.prisma.$transaction(async (tx) => {
      await this.quotes.lockQuote(tx, quoteId, user);
      const request = await tx.quoteDiscountRequest.findFirst({ where: { id: requestId, quoteId, kind } });
      if (!request) throw new NotFoundException(kind === 'GLOBAL_DISCOUNT' ? 'La solicitud de descuento no existe' : 'La solicitud de precio manual no existe');
      if (request.status === 'CANCELLED') return;
      if (request.status !== 'PENDING') throw new ConflictException(`La solicitud ya está ${DISCOUNT_STATUS[request.status]}`);
      await closeRequest(tx, request, 'CANCELLED', null, user, 'Retirada por quien la pidió o por un administrador');
    });
    return this.quotes.getQuote(quoteId, user);
  }

  // SALES asks the administrator it chooses to authorise every manual price of
  // the quote that is not authorised yet. It becomes a task of that
  // administrator; the quote can be neither printed for the customer nor
  // converted until then. Repeating the same request is a no-op; another one
  // while one is open needs `replace` (the open one is cancelled).
  async requestPrice(quoteId: string, dto: PriceRequestDto, user: SafeUser) {
    if (hasCostAccess(user)) {
      throw new BadRequestException('Como administrador, tus precios manuales quedan autorizados al guardar la cotización');
    }
    try {
      await this.prisma.$transaction(async (tx) => {
        const locked = await this.quotes.lockQuote(tx, quoteId, user);
        if (locked.status !== 'DRAFT') throw new ConflictException('Solo se pide autorización para una cotización vigente (borrador)');
        const lines = await this.quotes.unauthorisedManual(tx, quoteId);
        if (lines.length === 0) throw new BadRequestException('La cotización no tiene precios manuales por autorizar');
        const signature = manualSignature(lines);
        const pending = await tx.quoteDiscountRequest.findFirst({ where: { quoteId, kind: 'MANUAL_PRICE', status: 'PENDING' } });
        if (pending) {
          // Retry of the same request (double click, lost answer): nothing new.
          if ((pending.details as unknown as ManualPriceDetails).signature === signature && pending.approverId === dto.approverId) return;
          if (!dto.replace) throw new ConflictException(PRICE_REQUEST_REPLACE);
        }
        const approver = await tx.user.findUnique({ where: { id: dto.approverId }, select: { role: true, active: true, costAccess: true } });
        if (!approver?.active || !hasCostAccess(approver)) {
          throw new BadRequestException('Elige un administrador activo con acceso a costos para autorizar el precio manual');
        }
        const items: ManualPriceItem[] = [];
        for (const line of lines) {
          const enabled = await this.prices.catalogPrice(tx, line);
          items.push({
            lineNo: line.lineNo,
            referenceCode: line.referenceCode,
            referenceDescription: line.referenceDescription,
            finishCode: line.finishCode,
            finishDescription: line.finishDescription,
            origin: line.origin,
            supplierName: line.supplierName,
            quantity: line.quantity,
            lengthMeters: line.lengthMeters ? line.lengthMeters.toFixed(2) : null,
            discountPercent: line.discountPercent.toString(),
            proposedUnitPrice: line.unitPrice.toFixed(2),
            enabledUnitPrice: enabled.unitPrice ? enabled.unitPrice.toFixed(2) : null,
            estimatedUnitCost: line.estimatedUnitCost ? line.estimatedUnitCost.toString() : null,
            priceReason: line.priceReason ?? '',
          });
        }
        const details: ManualPriceDetails = { signature, lines: items };
        if (pending) await closeRequest(tx, pending, 'CANCELLED', null, user, 'Reemplazada por una solicitud nueva');
        const request = await tx.quoteDiscountRequest.create({
          data: {
            quoteId,
            kind: 'MANUAL_PRICE',
            details: details as unknown as Prisma.InputJsonValue,
            reason: dto.reason || null,
            requestedById: user.id,
            approverId: dto.approverId,
          },
        });
        if (pending) await tx.quoteDiscountRequest.update({ where: { id: pending.id }, data: { replacedById: request.id } });
        const quote = await tx.quote.findUniqueOrThrow({ where: { id: quoteId }, select: { number: true, customerName: true } });
        const summary = items
          .map((item) => `${item.quantity} × ${item.referenceCode} ${item.finishDescription ?? item.finishCode} a ${moneyText(dec(item.proposedUnitPrice))}`)
          .join('; ');
        const now = new Date();
        await tx.task.create({
          data: {
            title: `Autorizar precio manual · ${quote.number}`,
            description: `${user.name} pide autorizar precios manuales en la cotización ${quote.number} para ${quote.customerName}: ${summary}.${dto.reason ? ` Nota: ${dto.reason}` : ''}`,
            dueAt: new Date(now.getTime() + DISCOUNT_ANSWER_HOURS * 3_600_000),
            createdAt: now,
            assigneeId: dto.approverId,
            createdById: user.id,
            kind: 'DISCOUNT_APPROVAL',
            discountRequestId: request.id,
          },
        });
        await enqueue(tx, [{ userId: dto.approverId, kind: 'price-requested', dedupeKey: `price-requested:${request.id}` }]);
        await audit(tx, {
          entity: 'Quote',
          entityId: quoteId,
          action: 'MANUAL_PRICE_REQUESTED',
          userId: user.id,
          reason: dto.reason || undefined,
          data: { requestId: request.id, approverId: dto.approverId, replaces: pending?.id ?? null, lines: items },
        });
      });
    } catch (error) {
      // Only one open request per quote and kind (unique index), even if two arrive at once.
      if (isUniqueViolation(error)) throw new ConflictException(PRICE_REQUEST_REPLACE);
      throw error;
    }
    return this.quotes.getQuote(quoteId, user);
  }

  // Only the administrator the seller chose answers. Approving may correct
  // any requested price; the quote is recomputed and becomes printable and
  // convertible (if nothing else is pending). Repeating the same answer is a
  // no-op.
  async resolvePrice(quoteId: string, requestId: string, decision: 'APPROVED' | 'REJECTED', dto: ApprovePriceDto & { resolution?: string }, user: SafeUser) {
    await this.prisma.$transaction(async (tx) => {
      const locked = await this.quotes.lockQuote(tx, quoteId, user);
      const request = await this.answerable(tx, quoteId, requestId, 'MANUAL_PRICE', user);
      if (request.status === decision) return;
      if (request.status !== 'PENDING') throw new ConflictException(`La solicitud ya está ${DISCOUNT_STATUS[request.status]}`);
      if (locked.status !== 'DRAFT') throw new ConflictException('La cotización ya no está vigente');
      const details = request.details as unknown as ManualPriceDetails;
      if (decision === 'REJECTED') {
        await closeRequest(tx, request, 'REJECTED', dto.resolution || null, user, undefined, { lines: details.lines });
      } else {
        const lines = await this.quotes.unauthorisedManual(tx, quoteId);
        // Edits cancel the request, so this only guards against the impossible.
        if (manualSignature(lines) !== details.signature) {
          throw new ConflictException('La cotización cambió después de la solicitud; pide a ventas que la envíe de nuevo');
        }
        const corrections = new Map<number, Decimal>();
        for (const correction of dto.lines ?? []) {
          if (!lines.some((line) => line.lineNo === correction.lineNo)) {
            throw new BadRequestException(`El renglón ${correction.lineNo} no está en esta solicitud de precio manual`);
          }
          const price = dec(correction.unitPrice);
          if (!price.greaterThan(0) || price.decimalPlaces() > 2) {
            throw new BadRequestException(`Renglón ${correction.lineNo}: el precio debe ser mayor que cero y tener máximo 2 decimales`);
          }
          corrections.set(correction.lineNo, price);
        }
        const now = new Date();
        for (const line of lines) {
          await tx.quoteLine.update({
            where: { id: line.id },
            data: { unitPrice: corrections.get(line.lineNo) ?? line.unitPrice, manualApprovedById: user.id, manualApprovedAt: now },
          });
        }
        await this.quotes.recomputeQuote(tx, quoteId);
        await this.quotes.followGlobalApproval(tx, quoteId, user);
        const approved = details.lines.map((item) => ({
          ...item,
          approvedUnitPrice: (corrections.get(item.lineNo) ?? dec(item.proposedUnitPrice)).toFixed(2),
        }));
        await tx.quoteDiscountRequest.update({
          where: { id: request.id },
          data: { details: { ...details, lines: approved } as unknown as Prisma.InputJsonValue },
        });
        await closeRequest(tx, request, 'APPROVED', null, user, undefined, {
          lines: approved.map((item) => ({ lineNo: item.lineNo, referenceCode: item.referenceCode, proposedUnitPrice: item.proposedUnitPrice, approvedUnitPrice: item.approvedUnitPrice })),
          corrected: corrections.size > 0,
        });
      }
      const kind = decision === 'APPROVED' ? 'price-approved' : 'price-rejected';
      await enqueue(tx, [{ userId: request.requestedById, kind, dedupeKey: `${kind}:${request.id}` }]);
    });
    return this.quotes.getQuote(quoteId, user);
  }
}
