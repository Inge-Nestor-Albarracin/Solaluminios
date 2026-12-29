import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { MaterialOrigin, Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { audit, isUniqueViolation, nextNumber, setLockTimeout, type Tx } from '../../shared/db.js';
import { rememberOperation, requireSameOperation } from '../../shared/fingerprint.js';
import type { SafeUser } from '../auth/auth.types.js';
import { ACCESSORY_COLOR_ONLY } from '../catalog/catalog-kind.js';
import { aisleLabel, aisleRack } from '../locations/aisle-rack.js';
import { colorChipCode, colorKey, referenceCandidates } from '../packing-lists/packing-list-compare.js';
import { assignChiplessCostOnLoad } from '../supply/chipless-pricing.js';
import { LotsService } from '../supply/lots.service.js';
import { suggest, type CatalogOption } from '../supply/purchase-import.js';
import { MAX_CHIPLESS_ROWS, buildChiplessTemplate, readChiplessWorkbook, type ChiplessRow } from './chipless.js';
import type { SaveChiplessDto } from './dto/chipless.dto.js';

// Profile references (accessories have their own flows).
const PROFILE_REFERENCE: Prisma.ReferenceWhereInput = { OR: [{ familyId: null }, { family: { kind: { not: 'ACCESSORY' } } }] };

const aliases: Record<string, string> = { CR: 'CRUDO', BR: 'BRILLO', NP: 'NEGRO', CH: 'CHAMPAGNE', BP: 'BLANCO', BM: 'MATE' };

const item = (entry: CatalogOption): CatalogOption => ({ id: entry.id, code: entry.code, description: entry.description });
const label = (entry: CatalogOption) => `${entry.code}${entry.description ? ` · ${entry.description}` : ''}`;

// Why the profiles of a bundle without chip are loose (OPENING movement).
export const CHIPLESS_OPENING_REASON = 'Inventario sin chip: se prepara por cantidad, sin leer chip';

// Stock without a chip (docs/bitacora.md#inventario-sin-chip): an Excel of what there
// is in a warehouse is reviewed and saved as bundles WITHOUT chip (internal
// code SC-000001, always opened). They are sold after the bundles with a
// chip, prepared by quantity, and pass to a chip bundle when it is
// registered «from the stock without chip».
@Injectable()
export class ChiplessService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly lots: LotsService,
  ) {}

  async template(): Promise<Buffer> {
    const [references, finishes] = await Promise.all([
      this.prisma.reference.findMany({ where: { active: true, ...PROFILE_REFERENCE }, select: { code: true, description: true }, orderBy: { code: 'asc' } }),
      this.prisma.finish.findMany({ where: { active: true, accessoriesOnly: false }, select: { code: true, description: true }, orderBy: { code: 'asc' } }),
    ]);
    return buildChiplessTemplate({ references, finishes });
  }

  // Reads the Excel (saves nothing): what was recognised, what not (with
  // suggestions), the aisles of the warehouse and what there already is
  // without chip there.
  async preview(file: { buffer: Buffer } | undefined, inventoryLocationId: string | undefined) {
    if (!file?.buffer?.length) throw new BadRequestException('Adjunta el archivo Excel del inventario sin chip');
    if (!inventoryLocationId) throw new BadRequestException('Elige la bodega');
    const location = await this.prisma.inventoryLocation.findUnique({ where: { id: inventoryLocationId }, select: { id: true, name: true, type: true, active: true } });
    if (!location) throw new NotFoundException('La bodega no existe');
    if (location.type === 'ACCESSORY_WAREHOUSE') throw new BadRequestException(`${location.name} es una bodega de accesorios`);
    const parsed = await readChiplessWorkbook(file.buffer, location.type === 'RETAIL_STORE');
    if (parsed.rows.length === 0) throw new BadRequestException({ statusCode: 400, message: parsed.errors[0] ?? 'No se pudo leer el Excel', issues: parsed.errors });

    const [references, finishes, aisles, existing] = await Promise.all([
      this.prisma.reference.findMany({ select: { id: true, code: true, description: true, active: true, family: { select: { kind: true } } }, orderBy: { code: 'asc' } }),
      this.prisma.finish.findMany({ where: { accessoriesOnly: false }, select: { id: true, code: true, description: true, epcCode: true, active: true }, orderBy: { code: 'asc' } }),
      this.prisma.aisle.findMany({ where: { inventoryLocationId, active: true }, select: { id: true, number: true, racks: { where: { active: true }, select: { number: true }, orderBy: { number: 'asc' } } }, orderBy: { number: 'asc' } }),
      this.prisma.bundle.findMany({
        where: { inventoryLocationId, chipless: true, quantity: { gt: 0 } },
        select: { referenceId: true, finishId: true, quantity: true, lot: { select: { origin: true } } },
      }),
    ]);
    // The workbook writes codes without spaces (3604LENNER for «3604 LENNER»).
    const referenceByCode = new Map(references.flatMap((r) => [[r.code.toUpperCase().replace(/\s+/g, ''), r] as const, [r.code.toUpperCase(), r] as const]));
    const referenceOptions = references.filter((r) => r.active && r.family?.kind !== 'ACCESSORY').map(item);
    const finishOptions = finishes.filter((f) => f.active).map(item);
    const unknownReferences = new Map<string, { text: string; rows: number[]; suggestions: CatalogOption[]; suggested: string | null }>();
    const unknownColors = new Map<string, { text: string; rows: number[]; suggestions: CatalogOption[]; suggested: string | null }>();
    const unknown = (groups: typeof unknownReferences, text: string, row: number, options: CatalogOption[]) => {
      let group = groups.get(text);
      if (!group) {
        const found = suggest(text, options);
        group = { text, rows: [], suggestions: found.options, suggested: found.best?.id ?? null };
        groups.set(text, group);
      }
      group.rows.push(row);
      return group;
    };

    const rows = parsed.rows.map((row: ChiplessRow) => {
      const result = { ...row, issues: [...row.issues], reference: null as CatalogOption | null, finish: null as CatalogOption | null, aisleId: null as string | null };
      if (row.referenceText) {
        const found = referenceCandidates(row.referenceText).map((code) => referenceByCode.get(code)).find(Boolean);
        if (found && found.family?.kind !== 'ACCESSORY') {
          result.reference = item(found);
          if (!found.active) result.issues.push({ field: 'reference', message: `La referencia ${found.code} está inactiva: actívala en el catálogo o quita la fila`, blocking: true });
        } else {
          const group = unknown(unknownReferences, row.referenceText, row.rowNumber, referenceOptions);
          // Never bulk-accept a special length or ambiguous reference.
          const best = row.issues.some((issue) => issue.field === 'reference' && issue.blocking)
            ? undefined
            : group.suggestions.find((o) => o.id === group.suggested);
          result.issues.push({
            field: 'reference',
            message: found ? `${found.code} es un accesorio: no va en el inventario de perfiles` : `La referencia «${row.referenceText}» no está en el catálogo`,
            blocking: true,
            ...(best && !found ? { suggestion: best.id, suggestionLabel: `Usar ${label(best)}` } : {}),
          });
        }
      }
      if (row.colorText) {
        const alias = row.sheetName ? aliases[row.colorText] : undefined;
        const chipCode = colorChipCode(alias ?? row.colorText);
        const key = colorKey(row.colorText);
        const found =
          finishes.find((f) => colorKey(f.code) === key) ??
          (chipCode ? finishes.find((f) => f.epcCode === chipCode) : undefined) ??
          finishes.find((f) => colorKey(f.code) === alias || (f.description !== null && [key, alias].includes(colorKey(f.description))));
        if (found) {
          result.finish = item(found);
          if (!found.active) result.issues.push({ field: 'finish', message: `El color ${found.code} está inactivo: actívalo en el catálogo o quita la fila`, blocking: true });
        } else {
          const group = unknown(unknownColors, row.colorText, row.rowNumber, finishOptions);
          const best = group.suggestions.find((o) => o.id === group.suggested);
          result.issues.push({
            field: 'finish',
            message: `El color «${row.colorText}» no está en el catálogo`,
            blocking: true,
            ...(best ? { suggestion: best.id, suggestionLabel: `Usar ${label(best)}` } : {}),
          });
        }
      }
      if (row.aisleNumber !== null) {
        const aisle = aisles.find((a) => a.number === row.aisleNumber);
        if (aisle) {
          result.aisleId = aisle.id;
          if (row.rackNumber != null && !aisle.racks.some((rack) => rack.number === row.rackNumber)) {
            result.issues.push({ field: 'rack', message: `El burro ${row.rackNumber} no está activo en el pasillo ${aisle.number}`, blocking: true });
          }
        } else result.issues.push({ field: 'aisle', message: `${location.name} no tiene el pasillo ${row.aisleNumber}`, blocking: true });
      }
      return result;
    });

    // What there already is without chip in this warehouse (uploading the same
    // file twice would add it again).
    // Operative workbook (rows with a sheet name): only references and
    // colours already in the catalog are taken (user, 17/12/2026); the rest is
    // skipped and listed, never offered for correction.
    const report = parsed.rows.some((row) => row.sheetName);
    const inactive = (row: (typeof rows)[number]) => row.issues.some((issue) => issue.blocking && /inactiv/.test(issue.message));
    const usable = (row: (typeof rows)[number]) => !!row.reference && !!row.finish && !inactive(row);
    const skipped = report ? rows.filter((row) => !usable(row)) : [];
    const kept = report ? rows.filter(usable) : rows;
    if (kept.length > MAX_CHIPLESS_ROWS) {
      throw new BadRequestException(`Quedan ${kept.length} filas para cargar y el máximo es ${MAX_CHIPLESS_ROWS} por vez. Divide el archivo; no se cargó ninguna fila.`);
    }
    const notices = [...parsed.errors];
    if (skipped.length > 0) {
      const codes = [...new Set(skipped.map((row) => row.originalCode ?? row.referenceText))];
      notices.push(
        `Se omitieron ${skipped.length} filas de referencias o colores que no están en el catálogo o están inactivos: ${codes.slice(0, 20).join(', ')}${codes.length > 20 ? ` y ${codes.length - 20} más` : ''}.`,
      );
    }
    const already: Record<string, number> = {};
    for (const bundle of existing) {
      const key = `${bundle.referenceId}|${bundle.finishId}|${bundle.lot?.origin ?? ''}`;
      already[key] = (already[key] ?? 0) + bundle.quantity;
    }
    const loaded = existing.reduce((sum, bundle) => sum + bundle.quantity, 0);
    if (loaded > 0) {
      notices.push(`${location.name} ya tiene ${loaded} perfiles sin chip cargados. Si este archivo ya se subió, guardarlo otra vez los suma de nuevo.`);
    }
    return {
      location: { id: location.id, name: location.name, retail: location.type === 'RETAIL_STORE' },
      rows: kept,
      unknownReferences: report ? [] : [...unknownReferences.values()],
      unknownColors: report ? [] : [...unknownColors.values()],
      catalog: { references: referenceOptions, finishes: finishOptions },
      aisles: aisles.map((a) => ({ id: a.id, number: a.number, label: aisleLabel(a.number), racks: a.racks.map((rack) => rack.number) })),
      existing: already,
      notices,
    };
  }

  // Saves the reviewed rows: one bundle WITHOUT chip per row, opened, with
  // its provenance lot, INITIAL_STOCK and OPENING movements. The same
  // operationKey again returns what was saved (a lost response retried).
  async save(dto: SaveChiplessDto, user: SafeUser) {
    const first = `chipless:${dto.operationKey}:0`;
    const replay = async () => {
      await requireSameOperation(this.prisma, 'chipless', dto.operationKey, dto, 'la lista anterior');
      const done = await this.prisma.inventoryMovement.findMany({
        where: { operationKey: { startsWith: `chipless:${dto.operationKey}:` }, type: 'INITIAL_STOCK' },
        select: { bundle: { select: { id: true, epc: true, quantity: true } } },
      });
      return { replayed: true, count: done.length, bundles: done.map((m) => m.bundle) };
    };
    if (await this.prisma.inventoryMovement.findUnique({ where: { operationKey: first }, select: { id: true } })) return replay();
    try {
      return await this.prisma.$transaction(
        async (tx) => {
          await setLockTimeout(tx);
          const location = await tx.inventoryLocation.findUnique({ where: { id: dto.inventoryLocationId }, include: { branch: { select: { active: true } } } });
          if (!location) throw new NotFoundException('La bodega no existe');
          if (!location.active || !location.branch.active) throw new BadRequestException('La bodega o su sucursal está inactiva');
          if (location.type === 'ACCESSORY_WAREHOUSE') throw new BadRequestException(`${location.name} es una bodega de accesorios`);
          const retail = location.type === 'RETAIL_STORE';
          await rememberOperation(tx, 'chipless', dto.operationKey, dto);
          const now = new Date();
          const created: { id: string; epc: string; quantity: number }[] = [];
          for (const [index, row] of dto.rows.entries()) {
            const n = index + 1;
            const reference = await tx.reference.findUnique({ where: { id: row.referenceId }, select: { active: true, family: { select: { kind: true } } } });
            if (!reference) throw new NotFoundException(`Renglón ${n}: la referencia no existe`);
            if (!reference.active) throw new BadRequestException(`Renglón ${n}: la referencia está inactiva`);
            if (reference.family?.kind === 'ACCESSORY') throw new BadRequestException(`Renglón ${n}: la referencia es un accesorio`);
            const finish = await tx.finish.findUnique({ where: { id: row.finishId }, select: { active: true, code: true, accessoriesOnly: true } });
            if (!finish) throw new NotFoundException(`Renglón ${n}: el color no existe`);
            if (!finish.active) throw new BadRequestException(`Renglón ${n}: el color está inactivo`);
            if (finish.accessoriesOnly) throw new BadRequestException(`Renglón ${n}: el color ${finish.code} ${ACCESSORY_COLOR_ONLY}`);
            const rackId = retail ? null : await this.rackOf(tx, row.aisleId, location.id, n, row.rackNumber);
            const provenance = await this.lots.resolveEntryProvenance(tx, row.origin as MaterialOrigin, row.origin === 'NATIONAL' ? dto.nationalSupplierId : undefined);
            const lot = await this.lots.findOrCreateEntryLot(tx, { entryKey: `chipless:${dto.operationKey}`, ...provenance, referenceId: row.referenceId, finishId: row.finishId }, user.id);
            // Prices already loaded for its material give it its cost
            // (docs/bitacora.md#inventario-sin-chip).
            await assignChiplessCostOnLoad(tx, lot.id, user.id);
            const bundle = await tx.bundle.create({
              data: {
                epc: await nextNumber(tx, 'chipless_code_seq', 'SC'),
                chipless: true,
                referenceId: row.referenceId,
                finishId: row.finishId,
                quantity: row.quantity,
                inventoryLocationId: location.id,
                rackId,
                lotId: lot.id,
                openedAt: now,
                openedById: user.id,
                notes: 'Inventario sin chip',
              },
              select: { id: true, epc: true, quantity: true },
            });
            await tx.inventoryMovement.create({
              data: {
                bundleId: bundle.id,
                type: 'INITIAL_STOCK',
                quantity: row.quantity,
                quantityBefore: 0,
                quantityAfter: row.quantity,
                destinationLocationId: location.id,
                destinationRackId: rackId,
                occurredAt: now,
                performedById: user.id,
                reason: 'Inventario sin chip cargado desde Excel',
                operationKey: `chipless:${dto.operationKey}:${index}`,
              },
            });
            await tx.inventoryMovement.create({
              data: {
                bundleId: bundle.id,
                type: 'OPENING',
                quantity: row.quantity,
                quantityBefore: row.quantity,
                quantityAfter: row.quantity,
                sourceLocationId: location.id,
                sourceRackId: rackId,
                occurredAt: now,
                performedById: user.id,
                reason: CHIPLESS_OPENING_REASON,
                operationKey: `chipless:${dto.operationKey}:${index}:open`,
              },
            });
            created.push(bundle);
          }
          await audit(tx, {
            entity: 'InventoryLocation',
            entityId: location.id,
            action: 'CHIPLESS_STOCK_LOADED',
            userId: user.id,
            data: { operationKey: dto.operationKey, bundles: created.length, profiles: created.reduce((sum, b) => sum + b.quantity, 0) },
          });
          return { replayed: false, count: created.length, bundles: created };
        },
        { maxWait: 10000, timeout: 60000 },
      );
    } catch (error) {
      // The same list sent twice at once: the first one saved it.
      if (isUniqueViolation(error)) return replay();
      throw error;
    }
  }

  private async rackOf(tx: Tx, aisleId: string | undefined, inventoryLocationId: string, n: number, rackNumber?: number) {
    if (!aisleId) throw new BadRequestException(`Renglón ${n}: elige el pasillo`);
    const aisle = await tx.aisle.findUnique({ where: { id: aisleId }, select: { inventoryLocationId: true, active: true } });
    if (!aisle || aisle.inventoryLocationId !== inventoryLocationId || !aisle.active) throw new BadRequestException(`Renglón ${n}: el pasillo no es de esta bodega`);
    if (rackNumber != null) {
      const rack = await tx.rack.findUnique({ where: { aisleId_number: { aisleId, number: rackNumber } }, select: { id: true, active: true } });
      if (!rack?.active) throw new BadRequestException(`Renglón ${n}: el burro no existe o está inactivo en el pasillo elegido`);
      return rack.id;
    }
    return aisleRack(tx, aisleId);
  }
}

// When a chip bundle is registered «from the stock without chip», the same
// profiles leave the bundles without chip of that material in the warehouse
// (oldest first), so nothing is counted twice. Only free profiles (not
// reserved for an order) can pass.
export async function consumeChipless(
  tx: Tx,
  input: { epc: string; referenceId: string; finishId: string; origin: MaterialOrigin | undefined; inventoryLocationId: string; quantity: number },
  userId: string,
  operationKey: string,
  now: Date,
) {
  if (!input.origin) throw new BadRequestException('Para pasar perfiles del inventario sin chip indica el origen del material');
  const candidates = await tx.bundle.findMany({
    where: { chipless: true, quantity: { gt: 0 }, referenceId: input.referenceId, finishId: input.finishId, inventoryLocationId: input.inventoryLocationId, lot: { origin: input.origin } },
    select: { id: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  const ids = candidates.map((c) => c.id);
  if (ids.length > 0) await tx.$queryRaw`SELECT id FROM "bundles" WHERE id = ANY(${[...ids].sort()}::text[]) ORDER BY id FOR UPDATE`;
  const bundles = await tx.bundle.findMany({ where: { id: { in: ids } }, select: { id: true, epc: true, quantity: true, rackId: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  const reserved = await tx.stockReservation.groupBy({ by: ['bundleId'], where: { bundleId: { in: ids }, status: 'ACTIVE' }, _sum: { quantity: true } });
  const held = new Map(reserved.map((r) => [r.bundleId, r._sum.quantity ?? 0]));
  const free = bundles.reduce((sum, b) => sum + Math.max(0, b.quantity - (held.get(b.id) ?? 0)), 0);
  if (free < input.quantity) {
    const total = bundles.reduce((sum, b) => sum + b.quantity, 0);
    throw new ConflictException(
      `El chip ${input.epc} trae ${input.quantity} perfiles, pero en esta bodega solo hay ${free} libres sin chip de ese material` +
        (total > free ? ` (${total - free} están reservados para órdenes)` : '') +
        '. Regístralo sin marcar «viene del inventario sin chip» o revisa el inventario sin chip.',
    );
  }
  let remaining = input.quantity;
  for (const [index, bundle] of bundles.entries()) {
    if (remaining === 0) break;
    const take = Math.min(remaining, bundle.quantity - (held.get(bundle.id) ?? 0));
    if (take <= 0) continue;
    await tx.bundle.update({ where: { id: bundle.id }, data: { quantity: bundle.quantity - take } });
    await tx.inventoryMovement.create({
      data: {
        bundleId: bundle.id,
        type: 'ADJUSTMENT_OUT',
        quantity: take,
        quantityBefore: bundle.quantity,
        quantityAfter: bundle.quantity - take,
        sourceLocationId: input.inventoryLocationId,
        sourceRackId: bundle.rackId,
        occurredAt: now,
        performedById: userId,
        reason: `Pasó al paquete con chip ${input.epc}`,
        operationKey: `${operationKey}:chipless:${index}`,
      },
    });
    remaining -= take;
  }
}
