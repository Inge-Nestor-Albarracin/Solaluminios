import { Injectable } from '@nestjs/common';
import type { MaterialOrigin } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { type Tx } from '../../shared/db.js';
import type { SafeUser } from '../auth/auth.types.js';
import { seesProvenance } from '../auth/provenance.js';
import type { AvailabilityQueryDto, SalePriceQueryDto } from './dto/sales.dto.js';
import { originLabel } from './origin-label.js';
import { ReservationsService } from './reservations.service.js';

// The enabled price a sale uses, and what is available to sell.
@Injectable()
export class PricesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reservations: ReservationsService,
  ) {}

  // The price ADMIN enabled for this reference and finish (at most one per
  // origin, unique index); its cost comes from one specific purchase line.
  // Sales do not choose the origin (user, 16/12/2026): the most expensive
  // enabled price is sold; with a required supplier, the most expensive of
  // the origins it supplies. A line saved with an origin keeps that origin.
  async enabledPrice(
    client: Tx | PrismaService,
    selection: { referenceId: string; finishId: string; origin: MaterialOrigin | null; supplierId?: string | null },
  ) {
    let origins: MaterialOrigin[] | null = selection.origin ? [selection.origin] : null;
    if (!origins && selection.supplierId) {
      const supplier = await client.supplier.findUnique({ where: { id: selection.supplierId }, select: { origins: true } });
      origins = supplier?.origins ?? [];
    }
    return client.salePrice.findFirst({
      where: { referenceId: selection.referenceId, finishId: selection.finishId, enabled: true, ...(origins ? { origin: { in: origins } } : {}) },
      orderBy: [{ unitPrice: 'desc' }, { id: 'asc' }],
    });
  }

  // The price sales receive for a profile: the purchase price ADMIN
  // enabled. Every profile is sold with inventory (with or without chip,
  // docs/bitacora.md#inventario-sin-chip): «venta sin inventario» and its list price
  // were retired on 16/12/2026; orders converted before keep how they sold.
  async catalogPrice(
    client: Tx | PrismaService,
    selection: { referenceId: string; finishId: string; origin: MaterialOrigin | null; supplierId?: string | null },
  ) {
    const reference = await client.reference.findUnique({ where: { id: selection.referenceId }, select: { soldByLength: true, family: { select: { kind: true } } } });
    const accessory = reference?.family?.kind === 'ACCESSORY';
    const salePrice = await this.enabledPrice(client, selection);
    // Profiles may be sold by metres unless the reference is whole-only.
    const soldByLength = !accessory && (reference?.soldByLength ?? true);
    return { stockTracked: true, accessory, soldByLength, unitPrice: salePrice?.unitPrice ?? null, salePrice };
  }

  async salePrice(query: SalePriceQueryDto) {
    const price = await this.catalogPrice(this.prisma, {
      referenceId: query.referenceId,
      finishId: query.finishId,
      origin: query.origin ?? null,
      supplierId: query.supplierId ?? null,
    });
    const origin = query.origin ? ` de origen ${originLabel(query.origin)}` : '';
    if (!price.unitPrice) {
      return {
        available: false,
        stockTracked: true,
        accessory: price.accessory,
        soldByLength: price.soldByLength,
        message: `Administración aún no habilitó un precio de venta para este ${price.accessory ? 'accesorio' : 'perfil'}${origin}. Usa precio manual.`,
      };
    }
    return { available: true, stockTracked: true, accessory: price.accessory, soldByLength: price.soldByLength, unitPrice: price.unitPrice.toFixed(2) };
  }

  availability(query: AvailabilityQueryDto, user: SafeUser) {
    return this.reservations.availability(query, seesProvenance(user));
  }
}
