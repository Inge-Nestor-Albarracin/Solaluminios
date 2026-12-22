import type { Bundle, Movement, MovementPlace, MovementType } from '../api/types'

export const BUSINESS_TIME_ZONE = 'America/Bogota'

export const MOVEMENT_LABELS: Record<MovementType, string> = {
  INITIAL_STOCK: 'Inventario inicial',
  ENTRY: 'Entrada',
  EXIT: 'Salida',
  TRANSFER: 'Traslado',
  ADJUSTMENT_IN: 'Ajuste (+)',
  ADJUSTMENT_OUT: 'Ajuste (−)',
  OPENING: 'Apertura (pasa a sueltos)',
  RETURN: 'Devolución de cliente',
}

export const MONTHS = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
]

// YYYY-MM-DD in the business time zone, same rule as the API.
export function todayIso(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: BUSINESS_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())
}

// «Ana María Pérez» → «AM»: a person's avatar.
export function initialsOf(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('')
}

export function formatDateTime(value: string): string {
  return new Date(value).toLocaleString('es-CO', {
    timeZone: BUSINESS_TIME_ZONE,
    dateStyle: 'medium',
    timeStyle: 'short',
  })
}

type Arrival = Pick<Bundle, 'arrivalDatePrecision' | 'arrivalDate' | 'arrivalYear' | 'arrivalMonth'>

export function formatArrival(bundle: Arrival): string {
  switch (bundle.arrivalDatePrecision) {
    case 'EXACT': {
      const [year, month, day] = (bundle.arrivalDate ?? '').slice(0, 10).split('-')
      return `${day}/${month}/${year}`
    }
    case 'MONTH':
      return `${MONTHS[(bundle.arrivalMonth ?? 1) - 1]} de ${bundle.arrivalYear}`
    default:
      return 'Desconocida'
  }
}

// `accessory`: the reference belongs to an accessory family, whose code is
// internal: it shows the supplier's code (when there is one), the
// description and the brand instead.
// An accessory, as people know it: «MANIJAS DE LUJO · 2009 · ACC-077» (name,
// supplier's code, internal code).
export const accessoryText = (reference: { code: string; description: string | null; supplierCode?: string | null }) =>
  [...new Set([reference.description || reference.code, reference.supplierCode, reference.code])].filter(Boolean).join(' · ')

// Material of a line of a document: accessories by their name, profiles by
// their reference.
export const lineMaterial = (line: { referenceCode: string; referenceDescription?: string | null; supplierCode?: string | null; accessory?: boolean }) =>
  line.accessory ? accessoryText({ code: line.referenceCode, description: line.referenceDescription ?? null, supplierCode: line.supplierCode }) : line.referenceCode

// The two lines of a reference in a list: what people look for, then the rest.
export function referenceParts(reference: { code: string; description: string | null; supplierCode?: string | null; family?: { kind?: string; name?: string } | null }) {
  if (reference.family?.kind !== 'ACCESSORY' || !reference.description) return { main: reference.code, sub: reference.description }
  return { main: reference.description, sub: [reference.supplierCode, reference.code].filter(Boolean).join(' · ') }
}

export function referenceLabel(
  reference: { code: string; description: string | null; supplierCode?: string | null; brand?: string | null },
  accessory = false,
): string {
  if (accessory) return accessoryText(reference)
  return reference.description ? `${reference.code} — ${reference.description}` : reference.code
}

export function finishLabel(finish: { code: string; description: string | null }): string {
  return finish.description ? `${finish.code} — ${finish.description}` : finish.code
}

// «Por ubicar» (docs/bitacora.md#pasillos-y-almacen): aisle 0 with its only rack 0 in
// every warehouse, for bundles whose place is not known yet.
export const UNLOCATED = 0

export const aisleLabel = (aisle: number) => (aisle === UNLOCATED ? 'Almacén' : `Pasillo ${aisle}`)

export const rackLabel = (aisle: number, rack: number) => (aisle === UNLOCATED ? 'Almacén' : `Pasillo ${aisle} · Burro ${rack}`)

export function bundlePlace(bundle: Pick<Bundle, 'inventoryLocation' | 'rack'>): string {
  const parts = [bundle.inventoryLocation.branch.name, bundle.inventoryLocation.name]
  if (bundle.rack) parts.push(rackLabel(bundle.rack.aisle.number, bundle.rack.number))
  return parts.join(' · ')
}

function place(location?: MovementPlace | null, rack?: MovementPlace | null): string {
  if (!location) return ''
  const parts = [location.name ?? location.code ?? '']
  if (rack?.aisle) parts.push(rack.number != null ? rackLabel(rack.aisle.number, rack.number) : aisleLabel(rack.aisle.number))
  return parts.join(' ')
}

export function movementPlaces(movement: Movement): string {
  const from = place(movement.sourceLocation, movement.sourceRack)
  const to = place(movement.destinationLocation, movement.destinationRack)
  if (from && to) return `${from} → ${to}`
  return from || to || '—'
}
