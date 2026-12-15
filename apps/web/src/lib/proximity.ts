// «Buscar chip» (frío / caliente): how close the searched chip is, from the
// signal strength (RSSI, dBm) the Chafon handheld reports with every read.
// The RSSI bounces off aluminium and racks: it says "closer / farther", not
// an exact position. Pure functions, tested in scripts/proximity.test.mts.

// Range measured with the real H103 (15/12/2026): −26 dBm with the chip on
// the antenna (distance «Corta»), −54 dBm at 2 m («Media») and −69 dBm at
// 3 m («Larga»). Outside it the bar is simply empty or full.
export const RSSI_FAR = -70
export const RSSI_NEAR = -30
// Reads taken into account for the current signal (the strongest one wins:
// reflections only make the signal weaker).
export const WINDOW_MS = 700
// Without reads of the chip for this long, the signal is lost ("frío").
export const LOST_MS = 1500

// 0 (far or weaker) … 1 (next to it).
export function proximity(rssi: number): number {
  const value = (rssi - RSSI_FAR) / (RSSI_NEAR - RSSI_FAR)
  return Math.min(1, Math.max(0, value))
}

export type Heat = 'none' | 'cold' | 'warm' | 'hot' | 'burning'

export function heatOf(value: number | null): Heat {
  if (value === null) return 'none'
  if (value < 0.25) return 'cold'
  if (value < 0.5) return 'warm'
  if (value < 0.8) return 'hot'
  return 'burning'
}

export const HEAT_LABEL: Record<Heat, string> = {
  none: 'Sin señal',
  cold: 'Frío',
  warm: 'Tibio',
  hot: 'Caliente',
  burning: '¡Muy caliente!',
}

// Time between beeps: slow when far, almost continuous when next to it.
export function beepInterval(value: number): number {
  return Math.round(1000 - 900 * Math.min(1, Math.max(0, value)))
}

// Beep pitch, rising as the chip gets closer.
export function beepFrequency(value: number): number {
  return Math.round(500 + 1000 * Math.min(1, Math.max(0, value)))
}

// Recent reads of the searched chip. `signal(now)` is the strongest RSSI of
// the last WINDOW_MS (the last read if none is that recent), or null once
// the chip has not been seen for LOST_MS.
export class ProximityTracker {
  private reads: { rssi: number; at: number }[] = []
  best: number | null = null
  count = 0

  push(rssi: number, at: number) {
    this.reads.push({ rssi, at })
    this.count += 1
    if (this.best === null || rssi > this.best) this.best = rssi
    // Keep only what `signal` can still use.
    const keepFrom = at - Math.max(WINDOW_MS, LOST_MS)
    while (this.reads.length > 1 && this.reads[0].at < keepFrom) this.reads.shift()
  }

  signal(now: number): number | null {
    const last = this.reads[this.reads.length - 1]
    if (!last || now - last.at > LOST_MS) return null
    let strongest: number | null = null
    for (const read of this.reads) {
      if (now - read.at <= WINDOW_MS && (strongest === null || read.rssi > strongest)) strongest = read.rssi
    }
    return strongest ?? last.rssi
  }

  reset() {
    this.reads = []
    this.best = null
    this.count = 0
  }
}
