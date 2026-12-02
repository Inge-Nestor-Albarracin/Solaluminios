import { BadRequestException, Injectable } from '@nestjs/common';
import type { MaterialOrigin } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import type { Tx } from '../../shared/db.js';
import { parseSerialEpc, plainReferenceCode, substitutedReferenceCode, type SerialEpc } from './epc-serial.js';

export interface DecodedEpc {
  epc: string;
  serial: SerialEpc;
  reference: { id: string; code: string; description: string | null; familyId: string | null; active: boolean } | null;
  finish: { id: string; code: string; description: string | null; active: boolean } | null;
  origin: MaterialOrigin | null;
  // What could not be translated (codes missing from the tables).
  problems: string[];
}

const ORIGIN_TEXT: Record<MaterialOrigin, string> = { CHINA: 'China', NATIONAL: 'Nacional' };

// Translates serialized chips with the code tables. Read-only.
@Injectable()
export class EpcSerialService {
  constructor(private readonly prisma: PrismaService) {}

  // Each serialized EPC with what it names; EPCs that are not serialized
  // (factory chips, badly written ones) are left out.
  async decodeMany(epcs: string[], client: Tx | PrismaService = this.prisma): Promise<DecodedEpc[]> {
    const parsed = [...new Set(epcs.map((epc) => epc.trim().toUpperCase()))]
      .map((epc) => ({ epc, serial: parseSerialEpc(epc) }))
      .filter((item): item is { epc: string; serial: SerialEpc } => item.serial !== null);
    if (parsed.length === 0) return [];
    const referenceCodes = [...new Set(parsed.map((p) => p.serial.referenceCode))];
    const select = { id: true, code: true, description: true, familyId: true, active: true, epcCode: true } as const;
    const [byEpcCode, byPlainCode, finishes, origins] = await Promise.all([
      client.reference.findMany({ where: { epcCode: { in: referenceCodes } }, select }),
      client.reference.findMany({
        where: {
          code: {
            in: referenceCodes.flatMap((code) => [plainReferenceCode(code), substitutedReferenceCode(code)]).filter((code): code is string => Boolean(code)),
          },
        },
        select,
      }),
      client.finish.findMany({ where: { epcCode: { in: [...new Set(parsed.map((p) => p.serial.colorCode))] } }, select: { id: true, code: true, description: true, active: true, epcCode: true } }),
      client.epcOriginCode.findMany({ where: { code: { in: [...new Set(parsed.map((p) => p.serial.originCode))] } } }),
    ]);
    return parsed.map(({ epc, serial }) => {
      // Its own chip code first; otherwise the code without leading zeros,
      // and then with D/C read as T/U; never a reference that has another
      // chip code (then it is not it).
      const own = byEpcCode.find((r) => r.epcCode === serial.referenceCode);
      const plain = byPlainCode.find((r) => r.code === plainReferenceCode(serial.referenceCode) && !r.epcCode);
      const substituted = substitutedReferenceCode(serial.referenceCode);
      const lettered = substituted ? byPlainCode.find((r) => r.code === substituted && !r.epcCode) : undefined;
      const found = own ?? plain ?? lettered ?? null;
      const finish = finishes.find((f) => f.epcCode === serial.colorCode) ?? null;
      const origin = origins.find((o) => o.code === serial.originCode)?.origin ?? null;
      const problems = [
        found ? null : `La referencia ${serial.referenceCode} del chip no está en el catálogo ni en la tabla de códigos de chip`,
        finish ? null : `El color ${serial.colorCode} del chip no tiene un color asignado en la tabla de códigos de chip`,
        origin ? null : `El origen ${serial.originCode} del chip no está en la tabla de códigos de chip`,
      ].filter((p): p is string => p !== null);
      const reference = found ? { id: found.id, code: found.code, description: found.description, familyId: found.familyId, active: found.active } : null;
      const color = finish ? { id: finish.id, code: finish.code, description: finish.description, active: finish.active } : null;
      return { epc, serial, reference, finish: color, origin, problems };
    });
  }

  async decode(epc: string) {
    return (await this.decodeMany([epc]))[0] ?? null;
  }

  // A chip that names its material fully must be registered as that
  // material: the reference, color and origin chosen must match what the
  // chip says. Chips that are not serialized, or whose codes are not in the
  // tables yet, are registered by hand (as factory chips).
  async requireMatches(tx: Tx, bundle: { epc: string; referenceId: string; finishId: string; origin?: MaterialOrigin }) {
    const decoded = (await this.decodeMany([bundle.epc], tx))[0];
    if (!decoded || !decoded.reference || !decoded.finish || !decoded.origin) return;
    const differs = [
      decoded.reference.id !== bundle.referenceId ? 'referencia' : null,
      decoded.finish.id !== bundle.finishId ? 'color' : null,
      bundle.origin && decoded.origin !== bundle.origin ? 'origen' : null,
    ].filter(Boolean);
    if (differs.length > 0) {
      throw new BadRequestException(
        `El chip ${decoded.epc} es ${decoded.reference.code} · ${decoded.finish.description ?? decoded.finish.code} · ${ORIGIN_TEXT[decoded.origin]}: ` +
          `no coincide ${differs.join(', ')} con lo elegido. Revisa el paquete o el chip.`,
      );
    }
  }
}
