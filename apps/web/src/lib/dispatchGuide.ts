import type { DispatchDetail, DispatchLine } from './commerce'
import { aisleLabel } from './format'

// Helpers of the dispatch guide (components/DispatchLineGuide.tsx).

// «Bodega · Pasillo 3 · Burro 2», «Bodega · Por ubicar», or the store
// itself: a dispatch takes bundles from every warehouse and store of its
// branch (docs/ventas-por-sucursal.md), so the place always says which.
export function placeText(location: string, aisle: number | null, rack: number | null) {
  if (aisle === null) return location
  return `${location} · ${aisleLabel(aisle)}${rack !== null ? ` · Burro ${rack}` : ''}`
}

// Totals of what is left in the whole dispatch, for the status at the top.
export function pendingWork(dispatch: DispatchDetail) {
  let bundles = 0
  let openings = 0
  let chipless = 0
  let loose = 0
  let unassigned = 0
  for (const line of dispatch.lines) {
    bundles += line.suggested.filter((s) => !s.needsOpening).length
    openings += line.suggested.filter((s) => s.needsOpening).length
    for (const item of line.loose.items) {
      if (item.chipless) chipless += item.toTake
      else loose += item.toTake
    }
    unassigned += shortage(line)
  }
  return { bundles, openings, chipless, loose, unassigned }
}

// Profiles of the line with nothing reserved to cover them in this warehouse.
export function shortage(line: DispatchLine) {
  const covered = line.prepared + line.loose.toTake + line.suggested.reduce((sum, s) => sum + s.quantity, 0)
  return Math.max(0, line.authorised - covered)
}
