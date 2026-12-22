import { BadRequestException } from '@nestjs/common';
import type { Prisma, SalesOrderStatus } from '../../generated/prisma/client.js';
import type { OrderListQueryDto } from './dto/sales.dto.js';

// Filters of the order list and the seller summary (combined with AND).
export function orderFilters(query: OrderListQueryDto): Prisma.SalesOrderWhereInput {
  // Days in Bogotá (UTC-05:00, no daylight saving time); `to` included.
  const day = (value: string, field: string) => {
    const date = new Date(`${value}T00:00:00.000-05:00`);
    if (Number.isNaN(date.getTime()) || new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) !== value) {
      throw new BadRequestException(`${field}: la fecha no existe`);
    }
    return date;
  };
  const from = query.dateFrom ? day(query.dateFrom, 'Desde') : undefined;
  const to = query.dateTo ? new Date(day(query.dateTo, 'Hasta').getTime() + 86_400_000) : undefined;
  if (from && to && from >= to) throw new BadRequestException('La fecha «desde» es posterior a la fecha «hasta»');
  const billing: Prisma.SalesOrderWhereInput =
    query.billing === 'PENDING'
      ? { requiresBilling: true, billedAt: null, NOT: { status: 'CANCELLED' } }
      : query.billing === 'BILLED'
        ? { billedAt: { not: null } }
        : {};
  return {
    ...(query.status ? { status: query.status as SalesOrderStatus } : {}),
    ...(query.sellerId ? { createdById: query.sellerId } : {}),
    ...(from || to ? { createdAt: { ...(from ? { gte: from } : {}), ...(to ? { lt: to } : {}) } } : {}),
    ...(query.payment ? { paymentStatus: query.payment === 'NONE' ? null : query.payment } : {}),
    ...(query.billing ? { AND: [billing] } : {}),
  };
}
