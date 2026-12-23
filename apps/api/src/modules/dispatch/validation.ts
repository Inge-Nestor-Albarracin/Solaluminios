import type { IncidentKind, MaterialOrigin } from '../../generated/prisma/client.js';

// Matching of one scanned bundle against the lines of a dispatch (pure).
// The same function serves the handheld (phase 1) and fixed readers
// (phase 2), so both apply identical business rules.

export interface ScannedBundle {
  id: string;
  epc: string;
  referenceId: string;
  finishId: string;
  referenceCode: string;
  finishLabel: string;
  quantity: number;
  inventoryLocationId: string;
  locationLabel: string;
  origin: MaterialOrigin | null;
  supplierId: string | null;
  supplierName: string | null;
}

export interface DispatchLineRequirement {
  dispatchLineId: string;
  lineNo: number;
  referenceId: string;
  finishId: string;
  referenceCode: string;
  finishLabel: string;
  // null: any origin (sales lines since 16/12/2026).
  origin: MaterialOrigin | null;
  supplierId: string | null;
  supplierName: string | null;
  // Authorised for this dispatch minus what other bundles already cover.
  pending: number;
}

export type MatchResult =
  // `lines`: every line that admits the bundle and still needs profiles.
  | { ok: true; line: DispatchLineRequirement; lines: DispatchLineRequirement[] }
  | { ok: false; kind: IncidentKind; message: string; line?: DispatchLineRequirement };

const ORIGIN_ADJECTIVE: Record<MaterialOrigin, string> = { CHINA: 'de origen China', NATIONAL: 'nacionales' };
const ORIGIN_NAME: Record<MaterialOrigin, string> = { CHINA: 'China', NATIONAL: 'Nacional' };

function requirementText(line: DispatchLineRequirement) {
  return `${line.pending} perfiles ${line.origin ? `${ORIGIN_ADJECTIVE[line.origin]} ` : ""}de referencia ${line.referenceCode}, ${line.finishLabel}`;
}

// `dispatchLocationIds`: where the dispatch may take bundles from (every
// warehouse and store of the branch for profiles, docs/bitacora.md#ordenes-y-reservas).
export function matchBundle(bundle: ScannedBundle, lines: DispatchLineRequirement[], dispatchLocationIds: readonly string[], dispatchLocationLabel: string): MatchResult {
  const sameMaterial = lines.filter((line) => line.referenceId === bundle.referenceId && line.finishId === bundle.finishId);
  if (sameMaterial.length === 0) {
    const wanted = lines.map((line) => `${line.referenceCode} ${line.finishLabel}`).join('; ');
    return {
      ok: false,
      kind: 'WRONG_MATERIAL',
      message: `No coincide: el paquete leído es ${bundle.referenceCode}, ${bundle.finishLabel}. Este despacho requiere: ${wanted}.`,
    };
  }
  if (!bundle.origin) {
    return {
      ok: false,
      kind: 'UNKNOWN_ORIGIN',
      line: sameMaterial[0],
      message: `No coincide: el paquete leído no tiene procedencia registrada (origen desconocido). Este despacho requiere ${requirementText(sameMaterial[0])}.`,
    };
  }
  const sameOrigin = sameMaterial.filter((line) => line.origin === null || line.origin === bundle.origin);
  if (sameOrigin.length === 0) {
    return {
      ok: false,
      kind: 'WRONG_ORIGIN',
      line: sameMaterial[0],
      message: `No coincide: este despacho requiere ${requirementText(sameMaterial[0])}. El paquete leído es de origen ${ORIGIN_NAME[bundle.origin]}.`,
    };
  }
  const allowed = sameOrigin.filter((line) => !line.supplierId || line.supplierId === bundle.supplierId);
  if (allowed.length === 0) {
    return {
      ok: false,
      kind: 'WRONG_SUPPLIER',
      line: sameOrigin[0],
      message: `No coincide: el renglón exige el proveedor ${sameOrigin[0].supplierName ?? ''}; el paquete leído es del proveedor ${bundle.supplierName ?? 'sin registrar'}.`,
    };
  }
  if (!dispatchLocationIds.includes(bundle.inventoryLocationId)) {
    return {
      ok: false,
      kind: 'WRONG_LOCATION',
      line: allowed[0],
      message: `No coincide: el paquete está en ${bundle.locationLabel}; este despacho sale de ${dispatchLocationLabel}.`,
    };
  }
  if (bundle.quantity <= 0) {
    return { ok: false, kind: 'INSUFFICIENT', line: allowed[0], message: 'El paquete leído está agotado (0 perfiles).' };
  }
  // Lines that still need profiles first; a restricted line (supplier, then
  // origin) before an open one.
  const open = allowed
    .filter((line) => line.pending > 0)
    .sort((a, b) => Number(!!b.supplierId) - Number(!!a.supplierId) || Number(!!b.origin) - Number(!!a.origin) || a.lineNo - b.lineNo);
  if (open.length === 0) {
    return { ok: false, kind: 'OTHER', line: allowed[0], message: 'Ese renglón ya tiene preparada toda la cantidad autorizada; el paquete no se agrega.' };
  }
  return { ok: true, line: open[0], lines: open };
}

// A line that admits the bundle that was read.
export interface ShareCandidate {
  dispatchLineId: string;
  // Profiles it still needs from closed bundles.
  need: number;
  // Profiles of THIS bundle already reserved for the line.
  own: number;
}

// How a bundle is shared among the lines of the dispatch that admit it, given
// in order of preference (matchBundle). The chip shown in the guide is only a
// suggestion: the lines that have this bundle reserved go first, whatever
// their position; what nobody holds (`free`) then goes to the lines that
// still need profiles, one that needs exactly that amount before the rest. A
// line never takes what is reserved for another line of the dispatch.
export function shareBundle(lines: ShareCandidate[], free: number): { dispatchLineId: string; quantity: number }[] {
  const holders = lines.filter((line) => line.own > 0);
  const others = lines.filter((line) => line.own <= 0);
  const exact = others.findIndex((line) => line.need === free);
  if (exact > 0) others.unshift(...others.splice(exact, 1));
  const shares: { dispatchLineId: string; quantity: number }[] = [];
  let left = Math.max(0, free);
  // First what each holder already has; then the free part, holders first.
  const taken = new Map(holders.map((line) => [line.dispatchLineId, Math.min(line.need, line.own)]));
  for (const line of [...holders, ...others]) {
    const base = taken.get(line.dispatchLineId) ?? 0;
    const extra = Math.min(left, Math.max(0, line.need - base));
    left -= extra;
    if (base + extra > 0) shares.push({ dispatchLineId: line.dispatchLineId, quantity: base + extra });
  }
  return shares;
}
