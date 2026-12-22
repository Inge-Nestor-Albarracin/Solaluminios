import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { isUniqueViolation, type Tx } from '../../shared/db.js';
import type { SafeUser } from '../auth/auth.types.js';
import { parseSerialEpc } from '../inventory/epc-serial.js';
import { colorChipCode, colorKey, comparePackingList, expectedTally, referenceCandidates, type FoundBundle, type ResolvedLine } from './packing-list-compare.js';
import { readPackingWorkbook, type PackingPack } from './packing-list-excel.js';
import type { UploadPackingListDto } from './upload-packing-list.dto.js';

export interface Arrival {
  year: number;
  month: number;
  half: number;
}

// How the arrival is printed on the chip: 0 + month + fortnight + year (011226).
export const arrivalChipCode = ({ year, month, half }: Arrival) => `0${String(month).padStart(2, '0')}${half}${String(year % 100).padStart(2, '0')}`;

const userSelect = { select: { id: true, name: true } } as const;

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
// «1.ª quincena de noviembre de 2026» for a chip date (011126).
const chipDateLabel = (code: string) => `${code[3] === '1' ? '1.ª' : '2.ª'} quincena de ${MONTHS[Number(code.slice(1, 3)) - 1]} de ${2000 + Number(code.slice(4, 6))}`;

// Which open packing list counts a chip whose fortnight is not its own (user,
// 12/12/2026: chips of one container remarked with mixed fortnights still
// count while its packing list is open). A fortnight with its own open list
// keeps its chips; otherwise the oldest open list whose rows have that
// reference and color.
interface Owners {
  byDate: Map<string, string>;
  byKey: Map<string, string>;
}

// Packing lists of containers and their comparison with the registered
// chips (docs/bitacora.md#packing-list). Never moves inventory.
@Injectable()
export class PackingListsService {
  constructor(private readonly prisma: PrismaService) {}

  async upload(file: { buffer: Buffer; originalname?: string } | undefined, dto: UploadPackingListDto, user: SafeUser) {
    if (!file?.buffer?.length) throw new BadRequestException('Adjunta el Excel del packing list');
    const parsed = await readPackingWorkbook(file.buffer);
    if (parsed.errors.length > 0) {
      throw new BadRequestException({ message: `El packing list tiene filas que no se pueden leer: ${parsed.errors.join('. ')}`, errors: parsed.errors });
    }
    const arrival = { arrivalYear: dto.arrivalYear, arrivalMonth: dto.arrivalMonth, arrivalHalf: dto.arrivalHalf };
    const fileName = file.originalname ? Buffer.from(file.originalname, 'latin1').toString('utf8').slice(0, 200) : null;
    const name = dto.name?.trim() || fileName?.replace(/\.xlsx$/i, '') || 'Packing list';
    const lines = parsed.rows.map((row) => ({
      rowNumber: row.rowNumber,
      referenceText: row.referenceText,
      colorText: row.colorText,
      totalPieces: row.totalPieces,
      packs: row.packs as unknown as Prisma.InputJsonValue,
    }));

    const saved = await this.prisma
      .$transaction(async (tx) => {
        // Only the open packing list of the fortnight is replaced; closed ones
        // are other containers and stay as they are.
        const existing = await tx.packingList.findFirst({ where: { ...arrival, closedAt: null }, select: { id: true, name: true } });
        if (existing && !dto.replace) {
          throw new ConflictException({
            message: `Ya hay un packing list abierto para esa quincena («${existing.name}»). Si este lo corrige, súbelo de nuevo eligiendo reemplazarlo; si es otro contenedor, cierra primero el anterior.`,
            packingListId: existing.id,
          });
        }
        if (existing) {
          await tx.packingListLine.deleteMany({ where: { packingListId: existing.id } });
          return tx.packingList.update({
            where: { id: existing.id },
            data: { name, fileName, uploadedById: user.id, lines: { create: lines } },
            select: { id: true },
          });
        }
        return tx.packingList.create({ data: { name, fileName, ...arrival, uploadedById: user.id, lines: { create: lines } }, select: { id: true } });
      })
      .catch((error: unknown) => {
        // Two uploads at once for the same fortnight: one open at most.
        if (isUniqueViolation(error)) throw new ConflictException('Otro packing list abierto de esa quincena se acaba de subir. Recarga la lista.');
        throw error;
      });
    const closedSameArrival = await this.prisma.packingList.count({ where: { ...arrival, closedAt: { not: null } } });
    return { id: saved.id, replaced: Boolean(dto.replace), lines: lines.length, warnings: parsed.warnings, closedSameArrival };
  }

  async list() {
    const lists = await this.prisma.packingList.findMany({
      orderBy: [{ arrivalYear: 'desc' }, { arrivalMonth: 'desc' }, { arrivalHalf: 'desc' }, { createdAt: 'desc' }],
      take: 60,
      include: { uploadedBy: userSelect, closedBy: userSelect, lines: { select: { packs: true } } },
    });
    const owners = lists.some((list) => !list.closedAt) ? await this.owners(this.prisma) : undefined;
    return Promise.all(
      lists.map(async ({ lines, ...list }) => {
        const expected = expectedTally(lines.flatMap((line) => line.packs as unknown as PackingPack[]));
        const found = await this.bundlesOf(list, this.prisma, owners);
        return { ...list, lineCount: lines.length, expected: { bundles: expected.bundles, pieces: expected.pieces }, found: { bundles: found.length, pieces: found.reduce((acc, b) => acc + b.pieces, 0) } };
      }),
    );
  }

  async detail(id: string) {
    const list = await this.prisma.packingList.findUnique({
      where: { id },
      include: { uploadedBy: userSelect, closedBy: userSelect, lines: { orderBy: { rowNumber: 'asc' } } },
    });
    if (!list) throw new NotFoundException('El packing list no existe');
    const { lines, ...header } = list;
    const resolved = await this.resolve(lines.map((line) => ({ ...line, packs: line.packs as unknown as PackingPack[] })));
    const [bundles, sameArrival] = await Promise.all([
      this.bundlesOf(header),
      this.prisma.packingList.findMany({
        where: { arrivalYear: header.arrivalYear, arrivalMonth: header.arrivalMonth, arrivalHalf: header.arrivalHalf, id: { not: id } },
        orderBy: { createdAt: 'asc' },
        select: { id: true, name: true, closedAt: true },
      }),
    ]);
    const chipDate = arrivalChipCode(this.arrivalOf(header));
    // Counted chips of other fortnights (remarked with mixed dates), by fortnight.
    const others = new Map<string, { chipDate: string; label: string; bundles: number }>();
    for (const bundle of bundles) {
      const chip = parseSerialEpc(bundle.epc);
      const date = chip ? arrivalChipCode(chip.arrival) : chipDate;
      if (date === chipDate) continue;
      const entry = others.get(date) ?? { chipDate: date, label: chipDateLabel(date), bundles: 0 };
      entry.bundles += 1;
      others.set(date, entry);
    }
    const otherFortnights = [...others.values()].sort((a, b) => b.bundles - a.bundles);
    return { ...header, chipDate, lineCount: lines.length, sameArrival, otherFortnights, ...comparePackingList(resolved, bundles) };
  }

  // The container is done: the bundles of its fortnight registered so far
  // (and not kept by another closed packing list) stay as its own. Chips
  // registered later count for the next packing list of the fortnight.
  async close(id: string, user: SafeUser) {
    return this.prisma.$transaction(async (tx) => {
      const list = await tx.packingList.findUnique({ where: { id }, select: { id: true, closedAt: true, arrivalYear: true, arrivalMonth: true, arrivalHalf: true } });
      if (!list) throw new NotFoundException('El packing list no existe');
      // What it counts while still open (chips of other fortnights included).
      const bundles = list.closedAt ? [] : await this.bundlesOf(list, tx);
      const closed = await tx.packingList.updateMany({ where: { id, closedAt: null }, data: { closedAt: new Date(), closedById: user.id } });
      if (closed.count === 0) throw new ConflictException('El packing list ya está cerrado');
      await tx.packingListBundle.createMany({ data: bundles.map((b) => ({ bundleId: b.id, packingListId: id })) });
      return { closed: true, bundles: bundles.length };
    });
  }

  // Back to open: its bundles are released and counted again by arrival.
  async reopen(id: string) {
    return this.prisma
      .$transaction(async (tx) => {
        const list = await tx.packingList.findUnique({ where: { id }, select: { closedAt: true, arrivalYear: true, arrivalMonth: true, arrivalHalf: true } });
        if (!list) throw new NotFoundException('El packing list no existe');
        if (!list.closedAt) throw new ConflictException('El packing list ya está abierto');
        const open = await tx.packingList.findFirst({
          where: { arrivalYear: list.arrivalYear, arrivalMonth: list.arrivalMonth, arrivalHalf: list.arrivalHalf, closedAt: null },
          select: { name: true },
        });
        if (open) throw new ConflictException(`Hay otro packing list abierto de esa quincena («${open.name}»): ciérralo o quítalo antes de reabrir este.`);
        await tx.packingListBundle.deleteMany({ where: { packingListId: id } });
        await tx.packingList.update({ where: { id }, data: { closedAt: null, closedById: null } });
        return { reopened: true };
      })
      .catch((error: unknown) => {
        if (isUniqueViolation(error)) throw new ConflictException('Hay otro packing list abierto de esa quincena.');
        throw error;
      });
  }

  async remove(id: string) {
    const existing = await this.prisma.packingList.findUnique({ where: { id }, select: { id: true, purchase: { select: { documentNumber: true } } } });
    if (!existing) throw new NotFoundException('El packing list no existe');
    // Its container purchase and lots point to it (docs/bitacora.md#compra-de-contenedor).
    if (existing.purchase) throw new ConflictException(`El packing list tiene su compra de contenedor (${existing.purchase.documentNumber}): no se puede quitar`);
    await this.prisma.packingList.delete({ where: { id } });
    return { removed: true };
  }

  private arrivalOf(list: { arrivalYear: number; arrivalMonth: number; arrivalHalf: number }): Arrival {
    return { year: list.arrivalYear, month: list.arrivalMonth, half: list.arrivalHalf };
  }

  // References and colors of the catalog for each row (resolved every time,
  // so codes added after the upload count).
  private async resolve(lines: Omit<ResolvedLine, 'reference' | 'finish'>[]): Promise<ResolvedLine[]> {
    const candidates = [...new Set(lines.flatMap((line) => referenceCandidates(line.referenceText)))];
    const [references, finishes] = await Promise.all([
      this.prisma.reference.findMany({ where: { code: { in: candidates, mode: 'insensitive' } }, select: { id: true, code: true, description: true } }),
      this.prisma.finish.findMany({ where: { accessoriesOnly: false }, select: { id: true, code: true, description: true, epcCode: true } }),
    ]);
    const referenceByCode = new Map(references.map((r) => [r.code.toUpperCase(), r]));
    return lines.map((line) => {
      const reference = referenceCandidates(line.referenceText).map((code) => referenceByCode.get(code)).find(Boolean) ?? null;
      const chipCode = colorChipCode(line.colorText);
      const key = colorKey(line.colorText);
      // The chip color code (P.Black = C1) or, if written as in the catalog,
      // its code or name (NP, Negro pintura).
      const finish =
        (chipCode ? finishes.find((f) => f.epcCode === chipCode) : undefined) ??
        finishes.find((f) => colorKey(f.code) === key || (f.description !== null && colorKey(f.description) === key)) ??
        null;
      return { ...line, reference, finish: finish ? { id: finish.id, code: finish.code, description: finish.description } : null };
    });
  }

  // The bundles a packing list counts. Closed: the ones it kept when closed.
  // Open: the registered bundles that no closed packing list kept, whose
  // serialized chip carries its fortnight, and those of its references and
  // colors with any other fortnight that it owns (see Owners). Only
  // serialized chips say which container they came in.
  private async bundlesOf(
    list: { id: string; closedAt: Date | null; arrivalYear: number; arrivalMonth: number; arrivalHalf: number },
    client: Tx | PrismaService = this.prisma,
    owners?: Owners,
  ): Promise<FoundBundle[]> {
    const code = arrivalChipCode(this.arrivalOf(list));
    const open = !list.closedAt;
    const own = open ? (owners ?? (await this.owners(client))) : undefined;
    const keys = own ? [...own.byKey].filter(([, id]) => id === list.id).map(([key]) => key.split('|')) : [];
    const select = {
      id: true,
      epc: true,
      referenceId: true,
      finishId: true,
      reference: { select: { id: true, code: true, description: true } },
      finish: { select: { id: true, code: true, description: true } },
    } as const;
    const bundles = !open
      ? await client.bundle.findMany({ where: { packingList: { packingListId: list.id } }, select })
      : await client.bundle.findMany({
          where: { OR: [{ epc: { contains: code } }, ...keys.map(([referenceId, finishId]) => ({ referenceId, finishId }))], basket: false, packingList: null },
          select,
        });
    const found: FoundBundle[] = [];
    for (const bundle of bundles) {
      const chip = parseSerialEpc(bundle.epc);
      if (!chip) continue;
      // A kept bundle always counts. An open list: its fortnight's, and the
      // chips of other fortnights it owns.
      if (own) {
        const date = arrivalChipCode(chip.arrival);
        if (date !== code && (own.byDate.get(date) ?? own.byKey.get(`${bundle.referenceId}|${bundle.finishId}`)) !== list.id) continue;
      }
      found.push({ ...bundle, pieces: chip.quantity, consecutive: chip.consecutive });
    }
    return found;
  }

  // The open packing lists: the fortnight of each one, and for each reference
  // and color the oldest open list whose rows have it.
  private async owners(client: Tx | PrismaService): Promise<Owners> {
    const open = await client.packingList.findMany({
      where: { closedAt: null },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true, arrivalYear: true, arrivalMonth: true, arrivalHalf: true, lines: { select: { rowNumber: true, referenceText: true, colorText: true, totalPieces: true } } },
    });
    const owners: Owners = { byDate: new Map(), byKey: new Map() };
    for (const list of open) {
      owners.byDate.set(arrivalChipCode(this.arrivalOf(list)), list.id);
      for (const line of await this.resolve(list.lines.map((l) => ({ ...l, packs: [] })))) {
        const key = line.reference && line.finish ? `${line.reference.id}|${line.finish.id}` : null;
        if (key && !owners.byKey.has(key)) owners.byKey.set(key, list.id);
      }
    }
    return owners;
  }
}
