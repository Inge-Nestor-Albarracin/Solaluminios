import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { businessToday } from '../../shared/db.js';
import type { SafeUser } from '../auth/auth.types.js';
import { isAccessory, withFamilyKind } from '../catalog/catalog-kind.js';
import { aisleRack, rackOfAisle } from '../locations/aisle-rack.js';
import type { RegisterBundleDto } from './dto/register-bundle.dto.js';
import type { SerialBatchDto } from './dto/serial-batch.dto.js';
import { EpcSerialService } from './epc-serial.service.js';
import { bundleListInclude } from './inventory.shared.js';
import { InventoryService } from './inventory.service.js';

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

// A batch of serialized chips read with the handheld, placed in one aisle
// (docs/registro-masivo-serializado.md). Each chip says what the bundle is,
// so nothing is typed: the server decodes every chip again (never trusts the
// screen) and registers the complete ones together (all or nothing among
// them) with the existing batch registration. Chips already registered are
// only reported; the others are returned with the reason to register them
// by hand.
//
// Retries: the same operationKey returns the saved batch. Chips registered by
// this same key are not counted as "already registered", so the retry
// rebuilds the same list and the batch registration replays it.
@Injectable()
export class SerialBatchService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    private readonly serial: EpcSerialService,
  ) {}

  async register(dto: SerialBatchDto, user: SafeUser) {
    const epcs = [...new Set(dto.epcs)];
    if (dto.rackId && !dto.aisleId) throw new BadRequestException('Elige el pasillo del burro');
    const rackId = dto.aisleId ? await (dto.rackId ? rackOfAisle(this.prisma, dto.aisleId, dto.rackId) : aisleRack(this.prisma, dto.aisleId)) : undefined;
    const ownKey = `bundle-batch:${dto.operationKey}:`;

    const [decoded, existing, savedHere, announced] = await Promise.all([
      this.serial.decodeMany(epcs),
      this.prisma.bundle.findMany({ where: { epc: { in: epcs } }, include: bundleListInclude }),
      this.prisma.inventoryMovement.findMany({ where: { operationKey: { startsWith: ownKey } }, select: { bundle: { select: { epc: true } } } }),
      this.prisma.inboundPreRegistration.findMany({ where: { epc: { in: epcs }, status: 'PENDING' }, select: { epc: true } }),
    ]);
    const byEpc = new Map(decoded.map((d) => [d.epc, d]));
    const mine = new Set(savedHere.map((m) => m.bundle.epc));
    const registered = new Map(existing.filter((b) => !mine.has(b.epc)).map((b) => [b.epc, b]));
    const pendingChina = new Set(announced.map((a) => a.epc));
    const references = await this.prisma.reference.findMany({
      where: { id: { in: decoded.map((d) => d.reference?.id).filter((id): id is string => Boolean(id)) } },
      include: withFamilyKind,
    });
    const referenceById = new Map(references.map((r) => [r.id, r]));
    const thisMonth = businessToday().slice(0, 7);

    const ready: RegisterBundleDto[] = [];
    const rejected: { epc: string; reason: string }[] = [];
    const alreadyRegistered: { epc: string; bundle: (typeof existing)[number] }[] = [];
    for (const epc of epcs) {
      const known = registered.get(epc);
      if (known) {
        alreadyRegistered.push({ epc, bundle: known });
        continue;
      }
      const chip = byEpc.get(epc);
      const reason = this.problem(chip, pendingChina.has(epc), chip?.reference ? referenceById.get(chip.reference.id) : undefined, thisMonth);
      if (reason || !chip?.reference || !chip.finish || !chip.origin) {
        rejected.push({ epc, reason: reason ?? 'El chip no está completo' });
        continue;
      }
      ready.push({
        epc,
        referenceId: chip.reference.id,
        finishId: chip.finish.id,
        quantity: chip.serial.quantity,
        inventoryLocationId: dto.inventoryLocationId,
        rackId,
        registrationType: dto.registrationType,
        arrivalDatePrecision: 'MONTH',
        arrivalYear: chip.serial.arrival.year,
        arrivalMonth: chip.serial.arrival.month,
        origin: chip.origin,
        fromChipless: dto.fromChipless,
      } as RegisterBundleDto);
    }

    const saved = ready.length > 0 ? await this.inventory.registerBundles(ready, dto.operationKey, user) : { replayed: false, count: 0, bundles: [] };
    return {
      ...saved,
      alreadyRegistered,
      rejected,
    };
  }

  // Why a chip cannot be registered by itself (null: it can).
  private problem(
    chip: Awaited<ReturnType<EpcSerialService['decodeMany']>>[number] | undefined,
    announced: boolean,
    reference: { active: boolean; family: { kind: string } | null } | undefined,
    thisMonth: string,
  ): string | null {
    if (!chip) return 'No es un chip serializado (de fábrica o mal grabado): regístralo a mano';
    if (chip.problems.length > 0) return chip.problems.join('; ');
    if (announced) return 'Tiene prerregistro de China: recíbelo en Recepción China';
    if (!chip.reference?.active || !reference?.active) return `La referencia ${chip.reference?.code ?? ''} está inactiva en el catálogo`;
    if (isAccessory(reference)) return `${chip.reference.code} es un accesorio: va en su canasta de la bodega de accesorios`;
    if (!chip.finish?.active) return `El color ${chip.finish?.code ?? ''} está inactivo en el catálogo`;
    if (chip.origin !== 'CHINA') return 'Material nacional: regístralo a mano para elegir el proveedor';
    const { month, year } = chip.serial.arrival;
    if (`${year}-${String(month).padStart(2, '0')}` > thisMonth) {
      return `La llegada del chip (${MONTHS[month - 1]} de ${year}) es futura: regístralo cuando llegue`;
    }
    return null;
  }
}
