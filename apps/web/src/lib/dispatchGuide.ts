import type { DispatchDetail, DispatchLine } from './commerce'
import { aisleLabel } from './format'

// Helpers of the dispatch guide (components/DispatchLineGuide.tsx).

// «Bodega · Pasillo 3 · Burro 2», «Bodega · Almacén», or the store
// itself: a dispatch takes bundles from every warehouse and store of its
// branch (docs/bitacora.md#ordenes-y-reservas), so the place always says which.
export function placeText(location: string, aisle: number | null, rack: number | null) {
  if (aisle === null) return location
  return `${location} · ${aisleLabel(aisle)}${rack !== null ? ` · Burro ${rack}` : ''}`
}

// Totals of what is left in the whole dispatch, for the status at the top.
export function pendingWork(dispatch: DispatchDetail) {
  let decisions = 0
  // Lines still waiting for «¿cuántos sueltos sin inventariar tomaste?».
  let checks = 0
  let untracked = 0
  let offcuts = 0
  // Different bundles: one may cover several equal lines.
  const bundles = new Set<string>()
  const openings = new Set<string>()
  let chipless = 0
  let loose = 0
  let unassigned = 0
  // More profiles from bundles already read.
  let more = 0
  for (const line of dispatch.lines) {
    if (line.pieces && !line.pieces.decided) {
      decisions += line.pieces.total
      continue
    }
    if (line.untracked.asked && line.untracked.quantity === null) {
      checks += 1
      continue
    }
    offcuts += line.pieces?.offcut ?? 0
    untracked += line.untracked.quantity ?? 0
    for (const s of line.suggested) (s.needsOpening ? openings : bundles).add(s.bundleId)
    for (const item of line.loose.items) {
      if (item.chipless) chipless += item.toTake
      else loose += item.toTake
    }
    for (const item of line.more) more += item.quantity
    unassigned += shortage(line)
  }
  return { decisions, checks, offcuts, untracked, bundles: bundles.size, openings: openings.size, chipless, loose, more, unassigned }
}

// Profiles of the line with nothing reserved to cover them in this warehouse.
export function shortage(line: DispatchLine) {
  const covered = line.prepared + line.loose.toTake + line.suggested.reduce((sum, s) => sum + s.quantity, 0) + line.more.reduce((sum, item) => sum + item.quantity, 0)
  return Math.max(0, line.authorised - (line.pieces?.offcut ?? 0) - (line.untracked.quantity ?? 0) - covered)
}
