import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { audit, isUniqueViolation } from '../../shared/db.js';
import { dec } from '../../shared/money.js';
import type { SafeUser } from '../auth/auth.types.js';
import { isAccessory, withFamilyKind } from '../catalog/catalog-kind.js';
import type { CreateListPriceDto, ListPriceQueryDto, UpdateListPriceDto } from './dto/list-prices.dto.js';

const listPriceInclude = {
  reference: { select: { id: true, code: true, description: true, stockTracked: true } },
  finish: { select: { id: true, code: true, description: true } },
  updatedBy: { select: { id: true, name: true } },
} satisfies Prisma.ListPriceInclude;

// Price per profile before VAT: more than zero, cents at most.
function unitPriceOf(value: string) {
  const price = dec(value);
  if (!price.greaterThan(0) || price.decimalPlaces() > 2) {
    throw new BadRequestException('El precio debe ser mayor que cero y tener máximo 2 decimales');
  }
  return price;
}

const describe = (price: { referenceId: string; finishId: string; origin: string; unitPrice: Prisma.Decimal; active: boolean }) => ({
  referenceId: price.referenceId,
  finishId: price.finishId,
  origin: price.origin,
  unitPrice: price.unitPrice.toFixed(2),
  active: price.active,
});

// Price list of the profiles sold without inventory («venta sin
// inventario», Reference.stockTracked false): one price per reference,
// finish and origin, set by an administrator with no purchase behind it.
// Quotes copy the price they use, so a change never alters a saved quote.
// Every creation and change is audited.
@Injectable()
export class ListPricesService {
  constructor(private readonly prisma: PrismaService) {}

  list(query: ListPriceQueryDto) {
    return this.prisma.listPrice.findMany({
      where: {
        ...(query.referenceId ? { referenceId: query.referenceId } : {}),
        ...(query.finishId ? { finishId: query.finishId } : {}),
        ...(query.origin ? { origin: query.origin } : {}),
        ...(query.search
          ? {
              reference: {
                OR: [{ code: { contains: query.search, mode: 'insensitive' } }, { description: { contains: query.search, mode: 'insensitive' } }],
              },
            }
          : {}),
      },
      include: listPriceInclude,
      orderBy: [{ reference: { code: 'asc' } }, { finish: { code: 'asc' } }, { origin: 'asc' }],
      take: 500,
    });
  }

  async create(dto: CreateListPriceDto, user: SafeUser) {
    const unitPrice = unitPriceOf(dto.unitPrice);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const reference = await tx.reference.findUnique({ where: { id: dto.referenceId }, include: withFamilyKind });
        if (!reference?.active) throw new BadRequestException('La referencia no existe o está inactiva');
        if (isAccessory(reference)) throw new BadRequestException('Los accesorios no llevan precio de lista de perfiles');
        const finish = await tx.finish.findUnique({ where: { id: dto.finishId } });
        if (!finish?.active) throw new BadRequestException('El color no existe o está inactivo');
        const price = await tx.listPrice.create({
          data: { referenceId: reference.id, finishId: finish.id, origin: dto.origin, unitPrice, createdById: user.id, updatedById: user.id },
          include: listPriceInclude,
        });
        await audit(tx, { entity: 'ListPrice', entityId: price.id, action: 'LIST_PRICE_CREATED', userId: user.id, data: describe(price) });
        return price;
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException('Ya hay un precio de lista para esa referencia, color y origen: edítalo en la lista');
      }
      throw error;
    }
  }

  async update(id: string, dto: UpdateListPriceDto, user: SafeUser) {
    if (dto.unitPrice === undefined && dto.active === undefined) {
      throw new BadRequestException('Envía el precio o si queda activo');
    }
    const unitPrice = dto.unitPrice === undefined ? undefined : unitPriceOf(dto.unitPrice);
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "list_prices" WHERE id = ${id} FOR UPDATE`;
      if (rows.length === 0) throw new NotFoundException('El precio de lista no existe');
      const before = await tx.listPrice.findUniqueOrThrow({ where: { id } });
      const price = await tx.listPrice.update({
        where: { id },
        data: { ...(unitPrice ? { unitPrice } : {}), ...(dto.active === undefined ? {} : { active: dto.active }), updatedById: user.id },
        include: listPriceInclude,
      });
      await audit(tx, { entity: 'ListPrice', entityId: id, action: 'LIST_PRICE_UPDATED', userId: user.id, data: { before: describe(before), after: describe(price) } });
      return price;
    });
  }
}
