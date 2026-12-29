import type { MaterialOrigin } from './commerce'

// Serialized chips remarked from the packing list (24 hexadecimal
// characters): REF(6) COLOR(2) ORIGIN(2) QTY(3) ARRIVAL 0+MONTH+FORTNIGHT+YEAR(6) CONSEC(5).
// The API translates the codes with the tables of Administración → Códigos
// de chip; factory chips are not serialized (decoded: null).
export interface DecodedEpc {
  epc: string
  serial: {
    referenceCode: string
    colorCode: string
    // Null for who may not see the origin (sales).
    originCode: string | null
    quantity: number
    // Arrival of the container (month, fortnight, year), not a print date.
    arrival: { month: number; half: 1 | 2; year: number }
    consecutive: number
  }
  reference: { id: string; code: string; description: string | null; familyId: string | null; active: boolean } | null
  finish: { id: string; code: string; description: string | null; active: boolean } | null
  origin: MaterialOrigin | null
  problems: string[]
}

export const SERIAL_EPC_LENGTH = 24

const ORIGIN_TEXT: Record<string, string> = { CHINA: 'China', NATIONAL: 'Nacional' }

const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']
export const chipArrival = (arrival: DecodedEpc['serial']['arrival']) =>
  `llegada ${arrival.half === 1 ? '1.ª' : '2.ª'} quincena de ${MONTHS[arrival.month - 1]} ${arrival.year}`

// «S351 · Negro pintura · China · 2 perfiles por paquete · llegada 2.ª quincena de nov 2026 · n.º 3»
// (codes the tables do not know are shown as they come in the chip).
export function describeChip(decoded: DecodedEpc): string {
  const { serial } = decoded
  return [
    decoded.reference?.code ?? `ref. ${serial.referenceCode}`,
    decoded.finish ? (decoded.finish.description ?? decoded.finish.code) : `color ${serial.colorCode}`,
    decoded.origin ? ORIGIN_TEXT[decoded.origin] : serial.originCode ? `origen ${serial.originCode}` : null,
    `${serial.quantity} ${serial.quantity === 1 ? 'perfil' : 'perfiles'} por paquete`,
    chipArrival(serial.arrival),
    `n.º ${serial.consecutive}`,
  ].filter(Boolean).join(' · ')
}

// The chip names its material fully (every code is in the tables).
export const chipComplete = (decoded: DecodedEpc | null): decoded is DecodedEpc & { reference: NonNullable<DecodedEpc['reference']>; finish: NonNullable<DecodedEpc['finish']>; origin: MaterialOrigin } =>
  Boolean(decoded?.reference && decoded.finish && decoded.origin)
