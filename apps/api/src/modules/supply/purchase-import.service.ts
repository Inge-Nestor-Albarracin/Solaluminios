import { BadRequestException, Injectable } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { ACCESSORY_CATALOG_ONLY } from '../catalog/catalog-kind.js';
import { colorChipCode, colorKey, referenceCandidates } from '../packing-lists/packing-list-compare.js';
import { buildPurchaseTemplate, readPurchaseWorkbook, suggest, type CatalogOption, type ImportRow } from './purchase-import.js';

// Profile references (accessories have their own purchases).
const PROFILE_REFERENCE: Prisma.ReferenceWhereInput = { OR: [{ familyId: null }, { family: { kind: { not: 'ACCESSORY' } } }] };

// A text of the Excel that is not in the catalog, with the rows that use it
// and what it most looks like: choosing one fixes every row at once.
export interface UnknownText {
  text: string;
  rows: number[];
  reason: 'missing' | 'accessory';
  suggestions: CatalogOption[];
  suggested: string | null;
}

const item = (entry: CatalogOption): CatalogOption => ({ id: entry.id, code: entry.code, description: entry.description });
const label = (entry: CatalogOption) => `${entry.code}${entry.description ? ` · ${entry.description}` : ''}`;

// Purchase from Excel (docs/bitacora.md#compras-y-precios-de-venta): the template to fill and the
// reading of the filled file. Reading saves nothing.
@Injectable()
export class PurchaseImportService {
  constructor(private readonly prisma: PrismaService) {}

  async template(): Promise<Buffer> {
    const [references, finishes] = await Promise.all([
      this.prisma.reference.findMany({
        where: { active: true, ...PROFILE_REFERENCE },
        select: { code: true, description: true, family: { select: { name: true } } },
        orderBy: { code: 'asc' },
      }),
      this.prisma.finish.findMany({ where: { active: true, accessoriesOnly: false }, select: { code: true, description: true, epcCode: true }, orderBy: { code: 'asc' } }),
    ]);
    return buildPurchaseTemplate({
      references: references.map((r) => ({ code: r.code, description: r.description, family: r.family?.name ?? null })),
      finishes,
    });
  }

  async preview(file: { buffer: Buffer } | undefined) {
    if (!file?.buffer?.length) throw new BadRequestException('Adjunta el archivo Excel de la compra');
    const parsed = await readPurchaseWorkbook(file.buffer);
    if (parsed.rows.length === 0) {
      throw new BadRequestException({ statusCode: 400, message: parsed.errors[0] ?? 'No se pudo leer el Excel', issues: parsed.errors });
    }

    const [references, finishes] = await Promise.all([
      this.prisma.reference.findMany({
        select: { id: true, code: true, description: true, active: true, family: { select: { kind: true } } },
        orderBy: { code: 'asc' },
      }),
      this.prisma.finish.findMany({ where: { accessoriesOnly: false }, select: { id: true, code: true, description: true, epcCode: true, active: true }, orderBy: { code: 'asc' } }),
    ]);
    const referenceByCode = new Map(references.map((r) => [r.code.toUpperCase(), r]));
    const referenceOptions = references.filter((r) => r.active && r.family?.kind !== 'ACCESSORY').map(item);
    const finishOptions = finishes.filter((f) => f.active).map(item);

    const unknownReferences = new Map<string, UnknownText>();
    const unknownColors = new Map<string, UnknownText>();
    const seen = new Map<string, number>();

    const rows = parsed.rows.map((row) => {
      const result: ImportRow & { reference: CatalogOption | null; finish: CatalogOption | null } = { ...row, issues: [...row.issues], reference: null, finish: null };

      if (row.referenceText) {
        const found = referenceCandidates(row.referenceText)
          .map((code) => referenceByCode.get(code))
          .find(Boolean);
        if (found && found.family?.kind === 'ACCESSORY') {
          this.unknown(unknownReferences, row.referenceText, row.rowNumber, 'accessory', referenceOptions);
          result.issues.push({ field: 'reference', message: `La referencia ${found.code} ${ACCESSORY_CATALOG_ONLY}`, blocking: true });
        } else if (found) {
          result.reference = item(found);
          if (!found.active) result.issues.push({ field: 'reference', message: `La referencia ${found.code} está inactiva en el catálogo`, blocking: false });
        } else {
          const group = this.unknown(unknownReferences, row.referenceText, row.rowNumber, 'missing', referenceOptions);
          const best = group.suggestions.find((option) => option.id === group.suggested);
          result.issues.push({
            field: 'reference',
            message: `La referencia «${row.referenceText}» no está en el catálogo`,
            blocking: true,
            ...(best ? { suggestion: best.id, suggestionLabel: `Usar ${label(best)}` } : {}),
          });
        }
      }

      if (row.colorText) {
        // The chip color code (P.Black = C1) or the catalog code or name.
        const chipCode = colorChipCode(row.colorText);
        const key = colorKey(row.colorText);
        const found =
          (chipCode ? finishes.find((f) => f.epcCode === chipCode) : undefined) ??
          finishes.find((f) => colorKey(f.code) === key || (f.description !== null && colorKey(f.description) === key));
        if (found) {
          result.finish = item(found);
          if (!found.active) result.issues.push({ field: 'finish', message: `El color ${found.code} está inactivo en el catálogo`, blocking: false });
        } else {
          const group = this.unknown(unknownColors, row.colorText, row.rowNumber, 'missing', finishOptions);
          const best = group.suggestions.find((option) => option.id === group.suggested);
          result.issues.push({
            field: 'finish',
            message: `El color «${row.colorText}» no está en el catálogo`,
            blocking: true,
            ...(best ? { suggestion: best.id, suggestionLabel: `Usar ${label(best)}` } : {}),
          });
        }
      }

      // The same material twice: allowed (two prices on the invoice), but
      // usually a copy mistake.
      if (result.reference && result.finish) {
        const key = `${result.reference.id}|${result.finish.id}|${row.origin ?? ''}`;
        const first = seen.get(key);
        if (first !== undefined) result.issues.push({ field: 'reference', message: `Repite la referencia y el color de la fila ${first}`, blocking: false });
        else seen.set(key, row.rowNumber);
      }
      return result;
    });

    // Container cost Excel: the enabled China sale prices (without VAT), to
    // show which public prices would be enabled (the most expensive stays).
    const enabledPrices = parsed.container
      ? await this.prisma.salePrice.findMany({ where: { enabled: true, origin: 'CHINA' }, select: { referenceId: true, finishId: true, unitPrice: true } })
      : [];

    return {
      rows,
      unknownReferences: [...unknownReferences.values()],
      unknownColors: [...unknownColors.values()],
      // To choose by hand when no suggestion fits.
      catalog: { references: referenceOptions, finishes: finishOptions },
      notices: parsed.errors,
      container: parsed.container === true,
      sheetName: parsed.sheetName ?? null,
      enabledPrices,
    };
  }

  private unknown(groups: Map<string, UnknownText>, text: string, rowNumber: number, reason: UnknownText['reason'], options: CatalogOption[]): UnknownText {
    let group = groups.get(text);
    if (!group) {
      const found = suggest(text, options);
      group = { text, rows: [], reason, suggestions: found.options, suggested: reason === 'missing' ? (found.best?.id ?? null) : null };
      groups.set(text, group);
    }
    group.rows.push(rowNumber);
    return group;
  }
}
