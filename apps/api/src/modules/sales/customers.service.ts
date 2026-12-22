import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { isUniqueViolation } from '../../shared/db.js';
import { ACCENT_FOLD_FROM, ACCENT_FOLD_TO, escapeLike, foldAccents } from '../../shared/search.js';
import type { SafeUser } from '../auth/auth.types.js';
import type { CustomerBillingDataDto, CustomerQueryDto, SaveCustomerDto } from './dto/sales.dto.js';
import { customerCredit } from './order-payments.js';

// «Mostrador» is found like any other customer, but never offered first
// (user, 22/12/2026: everything would be sold to it).
const CUSTOMER_ORDER = [{ counter: 'asc' as const }, { name: 'asc' as const }, { id: 'asc' as const }];

// Customers of the sales documents, and the generic counter customer.
@Injectable()
export class CustomersService {
  constructor(
    private readonly prisma: PrismaService,
  ) {}

  // Active customers by name or NIT. The name ignores case and accents
  // («pena» finds «Peña») and the NIT ignores dots, dashes and spaces
  // («900123456» finds «900.123.456-7»).
  async listCustomers(query: CustomerQueryDto) {
    const term = query.search?.trim() ?? '';
    if (!term) return this.prisma.customer.findMany({ where: { active: true }, orderBy: CUSTOMER_ORDER, take: 100 });
    const text = foldAccents(term);
    const code = term.replace(/[^0-9a-z]/gi, '').toLowerCase();
    const matches = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT id FROM "customers"
      WHERE active
        AND (
          translate(lower(name), ${ACCENT_FOLD_FROM}, ${ACCENT_FOLD_TO}) LIKE ${`%${escapeLike(text)}%`}
          OR (${code} <> '' AND lower(regexp_replace(coalesce("taxId", ''), '[^0-9A-Za-z]', '', 'g')) LIKE ${`%${escapeLike(code)}%`})
        )
      ORDER BY counter, name, id
      LIMIT 50`;
    return this.prisma.customer.findMany({ where: { id: { in: matches.map((m) => m.id) } }, orderBy: CUSTOMER_ORDER });
  }

  async createCustomer(dto: SaveCustomerDto, user: SafeUser) {
    await this.requireNewTaxId(dto.taxId, null);
    return this.prisma.customer.create({ data: { ...this.customerData(dto), createdById: user.id } });
  }

  // One customer per NIT, whatever its format: «900.123.456-7»,
  // «900123456-7» and «900123456» are the same NIT (the check digit after
  // the dash is ignored). Customers without NIT are not compared.
  private async requireNewTaxId(taxId: string | null | undefined, exceptId: string | null) {
    const base = (taxId ?? '').split('-')[0].replace(/[^0-9a-z]/gi, '').toLowerCase();
    if (!base) return;
    const [found] = await this.prisma.$queryRaw<{ name: string; taxId: string; active: boolean }[]>`
      SELECT name, "taxId", active FROM "customers"
      WHERE lower(regexp_replace(split_part(coalesce("taxId", ''), '-', 1), '[^0-9A-Za-z]', '', 'g')) = ${base}
        AND (${exceptId}::text IS NULL OR id <> ${exceptId})
      ORDER BY active DESC, name
      LIMIT 1`;
    if (found) {
      throw new ConflictException(
        `Ya existe el cliente «${found.name}» con el NIT ${found.taxId}${found.active ? '' : ' (inactivo)'}. Búscalo por su NIT en vez de crearlo de nuevo.`,
      );
    }
  }

  async updateCustomer(id: string, dto: SaveCustomerDto) {
    if (!(await this.prisma.customer.findUnique({ where: { id } }))) throw new NotFoundException('El cliente no existe');
    await this.requireNewTaxId(dto.taxId, id);
    return this.prisma.customer.update({ where: { id }, data: this.customerData(dto) });
  }

  async customerCreditOf(id: string) {
    const customer = await this.prisma.customer.findUnique({ where: { id }, select: { id: true } });
    if (!customer) throw new NotFoundException('El cliente no existe');
    return { customerId: id, available: (await customerCredit(this.prisma, id)).toFixed(2) };
  }

  // Only what an invoice needs (NIT / ID and e-mail); the rest is kept.
  async updateCustomerBillingData(id: string, dto: CustomerBillingDataDto) {
    if (!(await this.prisma.customer.findUnique({ where: { id } }))) throw new NotFoundException('El cliente no existe');
    await this.requireNewTaxId(dto.taxId, id);
    return this.prisma.customer.update({ where: { id }, data: { taxId: dto.taxId, email: dto.email } });
  }

  private customerData(dto: SaveCustomerDto) {
    return { name: dto.name, taxId: dto.taxId || null, phone: dto.phone || null, email: dto.email || null, address: dto.address || null };
  }

  // The generic counter customer «Mostrador» (one in the whole system,
  // created by the first counter sale). Billing needs a real customer.
  async counterCustomer(user: SafeUser) {
    const existing = await this.prisma.customer.findFirst({ where: { counter: true } });
    if (existing) return existing;
    try {
      return await this.prisma.customer.create({ data: { name: 'Mostrador', counter: true, createdById: user.id } });
    } catch (error) {
      if (isUniqueViolation(error)) return this.prisma.customer.findFirstOrThrow({ where: { counter: true } });
      throw error;
    }
  }
}
