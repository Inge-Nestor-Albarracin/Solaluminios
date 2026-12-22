import { useEffect } from 'react'
import type { TagRead } from '../src/lib/chafon'

// The Bluetooth reader of the tests, instead of src/lib/useChafonReader:
// `gun.read(epc)` is one read of the gun. No device is used.
let listener: ((tag: TagRead) => void) | null = null

export const gun = {
  read: (epc: string) => listener?.({ epc } as TagRead),
  reset: () => {
    listener = null
  },
}

export const bluetoothSupported = () => false

export function useChafonReader(onTag: (tag: TagRead) => void) {
  useEffect(() => {
    listener = onTag
  }, [onTag])
  return { status: 'unsupported', reading: false, trigger: false, error: null, canReconnect: false, power: null }
}
