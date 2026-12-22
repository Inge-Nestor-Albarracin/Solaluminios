import { waitFor } from '@testing-library/react'
import { useEffect } from 'react'
import { expect } from 'vitest'
import type { TagRead } from '../src/lib/chafon'

// The Bluetooth reader of the tests, instead of src/lib/useChafonReader:
// `gun.read(epc)` is one read of the gun. No device is used.
let listener: ((tag: TagRead) => void) | null = null

export const gun = {
  read: (epc: string) => {
    if (!listener) throw new Error('La pantalla todavía no escucha la pistola')
    listener({ epc } as TagRead)
  },
  // Before the first read: the screen starts listening just after it is drawn.
  ready: () => waitFor(() => expect(listener).not.toBeNull()),
  reset: () => {
    listener = null
  },
}

export const SHORT_RANGE = { startShort: true }
export const bluetoothSupported = () => false

export function useChafonReader(onTag: (tag: TagRead) => void) {
  useEffect(() => {
    listener = onTag
  }, [onTag])
  return { status: 'unsupported', reading: false, trigger: false, error: null, canReconnect: false, power: null }
}
