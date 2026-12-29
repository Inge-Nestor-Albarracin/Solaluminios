import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type MaterialOrigin, type Supplier } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { audit, businessToday, isUniqueViolation, nextNumber, setLockTimeout, type Tx } from '../../shared/db.js';
import { rememberOperation, requireSameOperation } from '../../shared/fingerprint.js';
import { dec } from '../../shared/money.js';
import type { SafeUser } from '../auth/auth.types.js';
import { CHIPLESS_OPENING_REASON } from '../inventory/chipless.service.js';
import { createContainerSalePrice, markupOf, priceProblem, priceWithoutTax } from '../supply/container-purchase.js';
import { suggest, type CatalogOption } from '../supply/purchase-import.js';
import { purchaseRows } from '../supply/purchase-rows.js';
import { LOAD_ACTION, LOAD_ENTRY, LOAD_UNDONE, deactivatedByUndo } from './chipless-accessories-undo.service.js';
import {
  MAX_ACCESSORY_ROWS,
  accessoryKey,
  buildAccessoryTemplate,
  looseText,
  readAccessoryWorkbook,
  sameNumbers,
  sideOf,
  supplierWithoutCode,
  type AccessoryIssue,
  type AccessoryRow,
} from './chipless-accessories.js';
import type { SaveChiplessAccessoriesDto } from './dto/chipless-accessories.dto.js';

const ACCESSORY: Prisma.ReferenceWhereInput = { family: { kind: 'ACCESSORY' } };
const ACTION = LOAD_ACTION;
const ENTRY = LOAD_ENTRY;
const colorAliases: Record<string, string> = { CRUDO: 'CR', BRILLO: 'BR', NEGRO: 'NP', CHAMPAGNE: 'CH', BLANCO: 'BP', MATE: 'BM', ANALOK: 'ANOLOK', NA: 'N A' };

type Accessory = { id: string; code: string; description: string | null; supplierCode: string | null; brand: string | null; active: boolean };

// What people see of an accessory: its description, then its codes.
const option = (a: Accessory): CatalogOption => ({
  id: a.id,
  code: a.code,
  description: [a.description, a.brand, a.supplierCode ? `cód. ${a.supplierCode}` : null].filter(Boolean).join(' · ') || null,
});
// How a new accessory is written in the catalog (upper case, like the rest).
const newDescription = (text: string) => text.trim().replace(/\s+/g, ' ').toUpperCase().slice(0, 200);
const optionLabel = (o: CatalogOption) => `${o.code}${o.description ? ` · ${o.description}` : ''}`;
const group = <T>(entries: [string, T][]) => {
  const map = new Map<string, T[]>();
  for (const [key, value] of entries) if (key) map.set(key, [...(map.get(key) ?? []), value]);
  return map;
};

// Origin of what a supplier gives: national when it supplies national
// material (accessories are bought here), else its only origin.
const supplierOrigin = (supplier: Pick<Supplier, 'origins'>): MaterialOrigin => (supplier.origins.includes('NATIONAL') ? 'NATIONAL' : supplier.origins[0]);

// Accessories without a chip (docs/bitacora.md#accesorios-sin-chip, user, 17/12/2026):
// until the baskets exist, one Excel gives each accessory its cost and its
// sale price (for every colour, the most expensive price stays enabled) and
// loads the units there are as stock WITHOUT chip in the accessories
// warehouse, sold with reservation and prepared by quantity. Temporary and
// for the owner only (prices and costs).
@Injectable()
export class ChiplessAccessoriesService {
  constructor(private readonly prisma: PrismaService) {}

  async template(): Promise<Buffer> {
    const [accessories, finishes, suppliers] = await Promise.all([
      this.prisma.reference.findMany({ where: { active: true, ...ACCESSORY }, select: { code: true, description: true, brand: true, supplierCode: true }, orderBy: { description: 'asc' } }),
      this.prisma.finish.findMany({ where: { active: true }, select: { code: true, description: true }, orderBy: { code: 'asc' } }),
      this.prisma.supplier.findMany({ where: { active: true }, select: { name: true }, orderBy: { name: 'asc' } }),
    ]);
    return buildAccessoryTemplate({ accessories, finishes, suppliers });
  }

  // Reads the Excel (saves nothing): the accessory, supplier and colour of
  // each row, with suggestions for what was not recognised.
  async preview(file: { buffer: Buffer } | undefined) {
    if (!file?.buffer?.length) throw new BadRequestException('Adjunta el archivo Excel de accesorios');
    const parsed = await readAccessoryWorkbook(file.buffer);
    if (parsed.rows.length === 0) throw new BadRequestException({ statusCode: 400, message: parsed.errors[0] ?? 'No se pudo leer el Excel', issues: parsed.errors });

    const [accessories, finishes, suppliers, warehouses] = await Promise.all([
      this.prisma.reference.findMany({ where: ACCESSORY, select: { id: true, code: true, description: true, supplierCode: true, brand: true, active: true }, orderBy: { description: 'asc' } }),
      this.prisma.finish.findMany({ where: { active: true }, select: { id: true, code: true, description: true }, orderBy: { code: 'asc' } }),
      this.prisma.supplier.findMany({ select: { id: true, name: true, code: true, origins: true, active: true }, orderBy: { name: 'asc' } }),
      this.prisma.inventoryLocation.findMany({
        where: { type: 'ACCESSORY_WAREHOUSE', active: true, branch: { active: true } },
        select: { id: true, name: true, bundles: { where: { chipless: true, quantity: { gt: 0 } }, select: { quantity: true } } },
        orderBy: { name: 'asc' },
      }),
    ]);
    const byDescription = group(accessories.map((a) => [accessoryKey(a.description ?? ''), a] as [string, Accessory]));
    const byCode = group(accessories.flatMap((a) => [[looseText(a.code), a], [looseText(a.supplierCode ?? ''), a]] as [string, Accessory][]));
    const options = accessories.filter((a) => a.active).map(option);
    const supplierByName = new Map(suppliers.flatMap((s) => [[looseText(s.name), s], [looseText(s.code), s]] as const));
    const finishByKey = new Map(finishes.flatMap((f) => [[looseText(f.code), f], [looseText(f.description ?? ''), f]] as const).filter(([key]) => key));
    const newSuppliers = new Set<string>();
    // Left inactive by an undone load: the Excel that names them again
    // activates them, like new ones.
    const returning = new Set<string>();
    const [backSuppliers, backAccessories] = await Promise.all([
      deactivatedByUndo(this.prisma, 'Supplier', suppliers.filter((s) => !s.active).map((s) => s.id)),
      deactivatedByUndo(this.prisma, 'Reference', accessories.filter((a) => !a.active).map((a) => a.id)),
    ]);

    const rows = parsed.rows.map((row: AccessoryRow) => {
      const issues: AccessoryIssue[] = [...row.issues];
      let reference: CatalogOption | null = null;
      if (row.referenceText) {
        const found = byDescription.get(accessoryKey(row.referenceText)) ?? byCode.get(looseText(row.referenceText)) ?? [];
        const all = [...new Map(found.map((a) => [a.id, a])).values()];
        // Written the same for two suppliers: the one of this row's supplier.
        const own = all.filter((a) => a.brand && looseText(supplierWithoutCode(row.supplierText)) === looseText(a.brand));
        const unique = all.length > 1 && own.length === 1 ? own : all;
        if (unique.length === 1 && !unique[0].active && backAccessories.has(unique[0].id)) {
          issues.push({ field: 'reference', message: `«${row.referenceText}» se quitó al deshacer un cargue: si está bien escrito, vuelve a crearlo`, blocking: true, create: unique[0].description ?? newDescription(row.referenceText) });
        } else if (unique.length === 1) {
          reference = option(unique[0]);
          if (!unique[0].active) issues.push({ field: 'reference', message: `${unique[0].code} está inactivo: actívalo en el catálogo o quita la fila`, blocking: true });
        } else if (unique.length > 1) {
          issues.push({ field: 'reference', message: `Hay ${unique.length} accesorios con «${row.referenceText}»: elige cuál (${unique.map((a) => a.code).join(', ')})`, blocking: true });
        } else {
          const found = suggest(row.referenceText, options, 4);
          // Never the other side, nor one without side, nor another measure:
          // their units would mix.
          const name = accessories.find((a) => a.id === found.best?.id)?.description ?? '';
          const best = found.best && sideOf(name) === sideOf(row.referenceText) && sameNumbers(name, row.referenceText) ? found.best : null;
          // Without one clear match, the closest ones help to choose.
          const close = best ? '' : found.options.length ? `. Parecidos: ${found.options.map((o) => o.description?.split(' · ')[0] ?? o.code).join(' / ')}` : '';
          issues.push({
            field: 'reference',
            message: `«${row.referenceText}» no está en el catálogo de accesorios${close}`,
            blocking: true,
            ...(best ? { suggestion: best.id, suggestionLabel: `Usar ${optionLabel(best)}` } : {}),
            create: newDescription(row.referenceText),
          });
        }
      }
      let supplier: { id: string; name: string } | null = null;
      // The code of the product is not part of the supplier's name, unless an
      // active supplier is called exactly so.
      const supplierText = supplierByName.get(looseText(row.supplierText))?.active ? row.supplierText : supplierWithoutCode(row.supplierText);
      if (supplierText) {
        const found = supplierByName.get(looseText(supplierText));
        if (found && !found.active && backSuppliers.has(found.id)) returning.add(found.name);
        else if (found && !found.active) issues.push({ field: 'supplier', message: `El proveedor ${found.name} está inactivo: actívalo o elige otro`, blocking: true });
        else if (found) supplier = { id: found.id, name: found.name };
        else newSuppliers.add(supplierText);
      }
      let finish: CatalogOption | null = null;
      if (row.colorText) {
        const key = looseText(row.colorText);
        const found = finishByKey.get(colorAliases[key] ?? key);
        if (found) finish = { id: found.id, code: found.code, description: found.description };
        else issues.push({ field: 'finish', message: `El color «${row.colorText}» no está en el catálogo`, blocking: true });
      }
      if (row.cost && row.publicPrice) {
        const problem = priceProblem(dec(row.publicPrice), dec(row.cost));
        if (problem) issues.push({ field: 'price', message: problem, blocking: true });
        else {
          // Saved, but probably a mistake in the cost (e.g. thousands missing).
          const markup = markupOf(priceWithoutTax(dec(row.publicPrice)), dec(row.cost));
          if (markup.greaterThan(1000)) issues.push({ field: 'cost', message: `Ganancia de ${markup.toFixed(0)} %: revisa que el valor bruto sea el costo por unidad`, blocking: false });
        }
      }
      return { ...row, supplierText, issues, reference, supplier, finish };
    });

    const notices = [...parsed.errors];
    if (returning.size > 0) notices.push(`Se volverán a activar los proveedores: ${[...returning].join(', ')}.`);
    if (newSuppliers.size > 0) notices.push(`Se crearán como proveedores nacionales: ${[...newSuppliers].join(', ')}.`);
    const loaded = warehouses.map((w) => ({ name: w.name, units: w.bundles.reduce((sum, b) => sum + b.quantity, 0) })).filter((w) => w.units > 0);
    for (const w of loaded) notices.push(`${w.name} ya tiene ${w.units} unidades de accesorios sin chip. Si este archivo ya se subió, guardarlo otra vez las suma de nuevo.`);
    return {
      rows,
      catalog: { accessories: options, finishes: finishes.map((f) => ({ id: f.id, code: f.code, description: f.description })), suppliers: suppliers.filter((s) => s.active).map((s) => ({ id: s.id, name: s.name })) },
      warehouses: warehouses.map((w) => ({ id: w.id, name: w.name })),
      notices,
    };
  }

  // Saves the reviewed rows in one transaction: the new suppliers, one
  // confirmed purchase per supplier (its lines document the cost, one per
  // accessory and colour), the sale prices (most expensive stays enabled)
  // and the stock without chip. The same operationKey returns what was saved.
  async save(dto: SaveChiplessAccessoriesDto, user: SafeUser) {
    const undone = await this.prisma.auditEvent.count({ where: { entity: 'ChiplessAccessories', entityId: dto.operationKey, action: LOAD_UNDONE } });
    if (undone > 0) throw new ConflictException('Ese cargue ya se deshizo: vuelve a subir el archivo');
    const replay = async () => {
      const done = await this.prisma.auditEvent.findFirst({ where: { entity: 'ChiplessAccessories', entityId: dto.operationKey, action: ACTION }, select: { data: true } });
      if (done) await requireSameOperation(this.prisma, 'chipless-accessories', dto.operationKey, dto, 'la lista anterior');
      return done ? { replayed: true, ...(done.data as Record<string, unknown>) } : null;
    };
    const previous = await replay();
    if (previous) return previous;
    try {
      return await this.prisma.$transaction((tx) => this.saveIn(tx, dto, user), { maxWait: 10000, timeout: 120000 });
    } catch (error) {
      // The same list sent twice at once: the first one saved it.
      if (isUniqueViolation(error)) {
        const done = await replay();
        if (done) return done;
        throw new ConflictException('Otra persona creó una referencia o un proveedor al mismo tiempo. No se guardó nada: vuelve a guardar.');
      }
      // A value too big for its column: a clear message instead of a 500.
      if ((error as { code?: string } | null)?.code === 'P2020') {
        throw new BadRequestException('Un valor del archivo es demasiado grande para guardarse (costo, precio o cantidad). Revisa los valores y vuelve a intentarlo; no se guardó nada.');
      }
      throw error;
    }
  }

  private async saveIn(tx: Tx, dto: SaveChiplessAccessoriesDto, user: SafeUser) {
    await setLockTimeout(tx);
    await rememberOperation(tx, 'chipless-accessories', dto.operationKey, dto);
    const now = new Date();
    if (dto.rows.length > MAX_ACCESSORY_ROWS) throw new BadRequestException(`Máximo ${MAX_ACCESSORY_ROWS} renglones por vez`);

    // Where the units go.
    const withUnits = dto.rows.some((row) => row.quantity > 0);
    let locationId: string | null = null;
    if (withUnits) {
      if (!dto.inventoryLocationId) throw new BadRequestException('Elige la bodega de accesorios donde quedan las unidades');
      const location = await tx.inventoryLocation.findUnique({ where: { id: dto.inventoryLocationId }, include: { branch: { select: { active: true } } } });
      if (!location) throw new NotFoundException('La bodega no existe');
      if (location.type !== 'ACCESSORY_WAREHOUSE') throw new BadRequestException(`${location.name} no es una bodega de accesorios`);
      if (!location.active || !location.branch.active) throw new BadRequestException('La bodega de accesorios o su sucursal está inactiva');
      locationId = location.id;
    }

    // Suppliers: the chosen ones, or created as national by name.
    const suppliers = new Map<string, Supplier>();
    const createdSuppliers: string[] = [];
    const supplierOf = async (row: SaveChiplessAccessoriesDto['rows'][number], n: number) => {
      if (row.supplierId) {
        const known = suppliers.get(row.supplierId) ?? (await tx.supplier.findUnique({ where: { id: row.supplierId } }));
        if (!known?.active) throw new BadRequestException(`Renglón ${n}: el proveedor no existe o está inactivo`);
        suppliers.set(known.id, known);
        return known;
      }
      const name = row.supplierName?.trim().replace(/\s+/g, ' ');
      if (!name) throw new BadRequestException(`Renglón ${n}: falta el proveedor`);
      const key = looseText(name);
      const same = [...suppliers.values()].find((s) => looseText(s.name) === key);
      if (same) return same;
      const all = await tx.supplier.findMany({ select: { id: true, name: true, code: true } });
      const existing = all.find((s) => looseText(s.name) === key);
      if (existing) {
        const found = await tx.supplier.findUniqueOrThrow({ where: { id: existing.id } });
        if (!found.active) {
          if (!(await deactivatedByUndo(tx, 'Supplier', [found.id])).has(found.id)) throw new BadRequestException(`Renglón ${n}: el proveedor ${found.name} está inactivo`);
          await tx.supplier.update({ where: { id: found.id }, data: { active: true } });
          await audit(tx, { entity: 'Supplier', entityId: found.id, action: 'REACTIVATED', userId: user.id, data: { source: 'CHIPLESS_ACCESSORIES' } });
          found.active = true;
          createdSuppliers.push(found.name);
        }
        suppliers.set(found.id, found);
        return found;
      }
      const base = key.replace(/\s+/g, '-').slice(0, 26) || 'PROVEEDOR';
      let code = base;
      for (let i = 2; all.some((s) => s.code === code); i++) code = `${base}-${i}`;
      const created = await tx.supplier.create({ data: { code, name, origins: ['NATIONAL'], notes: 'Creado al cargar accesorios sin chip' } });
      await audit(tx, { entity: 'Supplier', entityId: created.id, action: 'CREATED', userId: user.id, data: { source: 'CHIPLESS_ACCESSORIES', name } });
      suppliers.set(created.id, created);
      createdSuppliers.push(created.name);
      return created;
    };

    // Accessories the reviewer decided to create, one per description.
    const created = new Map<string, string>();
    const accessoriesCreated: { code: string; description: string }[] = [];
    const accessoryOf = async (row: SaveChiplessAccessoriesDto['rows'][number], n: number) => {
      if (row.referenceId) return row.referenceId;
      const description = newDescription(row.newReference ?? '');
      const key = accessoryKey(description);
      if (!key) throw new BadRequestException(`Renglón ${n}: elige el accesorio o escribe la descripción del nuevo`);
      const done = created.get(key);
      if (done) return done;
      if (created.size === 0) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('accessory-code', 0))`;
      const all = await tx.reference.findMany({ where: { OR: [ACCESSORY, { code: { startsWith: 'ACC-' } }] }, select: { id: true, code: true, description: true, active: true, family: { select: { kind: true } } } });
      // Created meanwhile, or already there with another spelling of the side.
      const same = all.filter((a) => a.family?.kind === 'ACCESSORY' && accessoryKey(a.description ?? '') === key);
      if (same.length > 1) throw new BadRequestException(`Renglón ${n}: ya hay ${same.length} accesorios con «${description}»: elige cuál`);
      if (same.length === 1) {
        if (!same[0].active && (await deactivatedByUndo(tx, 'Reference', [same[0].id])).has(same[0].id)) {
          await tx.reference.update({ where: { id: same[0].id }, data: { active: true } });
          await audit(tx, { entity: 'Reference', entityId: same[0].id, action: 'REACTIVATED', userId: user.id, data: { source: 'CHIPLESS_ACCESSORIES' } });
          accessoriesCreated.push({ code: same[0].code, description: same[0].description ?? description });
        }
        created.set(key, same[0].id);
        return same[0].id;
      }
      const families = await tx.productFamily.findMany({ where: { kind: 'ACCESSORY', active: true }, select: { id: true, code: true, _count: { select: { references: true } } } });
      const family = families.find((f) => f.code === 'ACCESORIOS') ?? families.sort((a, b) => b._count.references - a._count.references)[0];
      if (!family) throw new BadRequestException('No hay una familia de accesorios activa: créala en Administración → Familias');
      const last = Math.max(0, ...all.map((a) => Number(/^ACC-(\d{1,6})$/.exec(a.code)?.[1] ?? 0)));
      const code = `ACC-${String(last + 1).padStart(3, '0')}`;
      const supplier = await supplierOf(row, n);
      const reference = await tx.reference.create({ data: { code, description, familyId: family.id, brand: supplier.name }, select: { id: true } });
      await audit(tx, { entity: 'Reference', entityId: reference.id, action: 'CREATED', userId: user.id, data: { source: 'CHIPLESS_ACCESSORIES', code, description } });
      created.set(key, reference.id);
      accessoriesCreated.push({ code, description });
      return reference.id;
    };

    // Colours priced: the chosen ones and those of the units.
    const unitColours = dto.rows.filter((row) => row.quantity > 0).map((row) => row.finishId ?? dto.defaultFinishId);
    const wanted = [...new Set([...dto.finishIds, ...unitColours.filter((id): id is string => !!id)])];
    const finishes = await tx.finish.findMany({ where: { id: { in: wanted }, active: true }, select: { id: true }, orderBy: { code: 'asc' } });
    if (finishes.length !== wanted.length) throw new BadRequestException('Un color elegido no existe o está inactivo');

    // Each row checked and grouped: one price per accessory and supplier.
    type Priced = { supplier: Supplier; referenceId: string; cost: string; publicPrice: string; firstRow: number };
    const priced = new Map<string, Priced>();
    const units: { supplier: Supplier; referenceId: string; finishId: string; quantity: number }[] = [];
    for (const [index, sent] of dto.rows.entries()) {
      const n = index + 1;
      // The public price is whole pesos (it may be typed with cents).
      const row = { ...sent, publicPrice: dec(sent.publicPrice).toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP).toString() };
      const referenceId = await accessoryOf(row, n);
      const reference = await tx.reference.findUnique({ where: { id: referenceId }, select: { code: true, active: true, family: { select: { kind: true } } } });
      if (!reference) throw new NotFoundException(`Renglón ${n}: el accesorio no existe`);
      if (reference.family?.kind !== 'ACCESSORY') throw new BadRequestException(`Renglón ${n}: ${reference.code} no es un accesorio`);
      if (!reference.active) throw new BadRequestException(`Renglón ${n}: ${reference.code} está inactivo`);
      const problem = priceProblem(dec(row.publicPrice), dec(row.cost));
      if (problem) throw new BadRequestException(`Renglón ${n} (${reference.code}): ${problem}`);
      const supplier = await supplierOf(row, n);
      const key = `${supplier.id}|${referenceId}`;
      const same = priced.get(key);
      if (same && (!dec(same.cost).equals(dec(row.cost)) || !dec(same.publicPrice).equals(dec(row.publicPrice)))) {
        throw new BadRequestException(`Renglón ${n}: ${reference.code} de ${supplier.name} ya está en el renglón ${same.firstRow} con otro costo o precio`);
      }
      if (!same) priced.set(key, { supplier, referenceId, cost: row.cost, publicPrice: row.publicPrice, firstRow: n });
      if (row.quantity > 0) {
        const finishId = row.finishId ?? dto.defaultFinishId;
        if (!finishId) throw new BadRequestException(`Renglón ${n}: elige el color de las unidades (o el color para filas sin color)`);
        if (!finishes.some((f) => f.id === finishId)) throw new BadRequestException(`Renglón ${n}: el color no existe o está inactivo`);
        units.push({ supplier, referenceId, finishId, quantity: row.quantity });
      }
    }

    // One confirmed purchase per supplier: cost and price for every colour.
    const documentNumber = `SIN-CHIP-${businessToday(now).replace(/-/g, '')}-${dto.operationKey.slice(0, 8).toUpperCase()}`;
    const lineOf = new Map<string, { id: string; unitCostCop: Prisma.Decimal | null }>();
    const purchases: { id: string; supplier: string; lines: number }[] = [];
    let enabled = 0;
    let kept = 0;
    for (const supplier of suppliers.values()) {
      const origin = supplierOrigin(supplier);
      const mine = [...priced.values()].filter((p) => p.supplier.id === supplier.id);
      if (mine.length === 0) continue;
      const inputs = mine.flatMap((p) =>
        finishes.map((f) => ({ referenceId: p.referenceId, finishId: f.id, origin, quantity: 1, grossAmount: p.cost, discountPercent: '0', taxRatePercent: '0', publicPrice: p.publicPrice })),
      );
      const { totals, rows } = purchaseRows(inputs, 'unidad');
      const purchase = await tx.purchase.create({
        data: {
          supplierId: supplier.id,
          documentNumber,
          documentDate: new Date(`${businessToday(now)}T00:00:00Z`),
          notes: 'Accesorios sin chip cargados desde Excel: costo por unidad sin IVA y precio de venta (no es una factura)',
          ...totals,
          status: 'CONFIRMED',
          createdById: user.id,
          confirmedById: user.id,
          confirmedAt: now,
          lines: { create: rows },
        },
        select: { id: true, lines: { select: { id: true, lineNo: true, referenceId: true, finishId: true, unitCostCop: true, publicPrice: true } } },
      });
      purchases.push({ id: purchase.id, supplier: supplier.name, lines: purchase.lines.length });
      for (const line of purchase.lines) {
        lineOf.set(`${supplier.id}|${line.referenceId}|${line.finishId}`, line);
        const price = await createContainerSalePrice(tx, line, user.id, now, { origin, source: 'CHIPLESS_ACCESSORIES' });
        if (price?.enabled) enabled++;
        else kept++;
      }
    }

    // The units: one bundle WITHOUT chip per accessory, colour and supplier,
    // with its cost already known (its purchase line).
    const merged = new Map<string, (typeof units)[number]>();
    for (const u of units) {
      const key = `${u.supplier.id}|${u.referenceId}|${u.finishId}`;
      const same = merged.get(key);
      merged.set(key, same ? { ...same, quantity: same.quantity + u.quantity } : u);
    }
    const bundles: { id: string; epc: string; quantity: number }[] = [];
    for (const [index, [key, u]] of [...merged.entries()].entries()) {
      const line = lineOf.get(key)!;
      const lot = await tx.stockLot.create({
        data: {
          code: await nextNumber(tx, 'stock_lot_code_seq', 'LOT'),
          kind: 'MANUAL_ENTRY',
          referenceId: u.referenceId,
          finishId: u.finishId,
          origin: supplierOrigin(u.supplier),
          supplierId: u.supplier.id,
          entryKey: `${ENTRY}${dto.operationKey}:${u.supplier.id}`,
          purchaseLineId: line.id,
          unitCost: line.unitCostCop,
          costConfirmedAt: now,
          notes: 'Accesorios sin chip',
          createdById: user.id,
        },
        select: { id: true },
      });
      const bundle = await tx.bundle.create({
        data: {
          epc: await nextNumber(tx, 'chipless_code_seq', 'SC'),
          chipless: true,
          referenceId: u.referenceId,
          finishId: u.finishId,
          quantity: u.quantity,
          inventoryLocationId: locationId!,
          lotId: lot.id,
          openedAt: now,
          openedById: user.id,
          notes: 'Accesorio sin chip',
        },
        select: { id: true, epc: true, quantity: true },
      });
      await tx.inventoryMovement.create({
        data: {
          bundleId: bundle.id,
          type: 'INITIAL_STOCK',
          quantity: u.quantity,
          quantityBefore: 0,
          quantityAfter: u.quantity,
          destinationLocationId: locationId,
          occurredAt: now,
          performedById: user.id,
          reason: 'Accesorios sin chip cargados desde Excel',
          operationKey: `${ENTRY}${dto.operationKey}:${index}`,
        },
      });
      await tx.inventoryMovement.create({
        data: {
          bundleId: bundle.id,
          type: 'OPENING',
          quantity: u.quantity,
          quantityBefore: u.quantity,
          quantityAfter: u.quantity,
          sourceLocationId: locationId,
          occurredAt: now,
          performedById: user.id,
          reason: CHIPLESS_OPENING_REASON,
          operationKey: `${ENTRY}${dto.operationKey}:${index}:open`,
        },
      });
      bundles.push(bundle);
    }

    const result = {
      accessories: new Set([...priced.values()].map((p) => p.referenceId)).size,
      purchases,
      prices: { enabled, kept },
      bundles: bundles.length,
      units: bundles.reduce((sum, b) => sum + b.quantity, 0),
      suppliersCreated: createdSuppliers,
      accessoriesCreated,
    };
    await audit(tx, { entity: 'ChiplessAccessories', entityId: dto.operationKey, action: ACTION, userId: user.id, data: result });
    return { replayed: false, ...result };
  }
}
