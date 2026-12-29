import type { ChipFilterValue } from '../components/ChipFilter'
import type { DecodedEpc } from '../lib/epc'
import type { CatalogValue } from '../lib/forms'

export type View =
  | { name: 'home' }
  // `chip`: what a serialized chip says, already read (bulk read, lookup).
  | { name: 'register'; epc?: string; chip?: DecodedEpc | null }
  | { name: 'lookup' }
  | { name: 'bulk' }
  // «Buscar chip» (frío / caliente); `epc`: from a bundle's detail.
  | { name: 'find'; epc?: string }
  // Packing lists of containers compared with the chips read; `warnings`:
  // what the upload noticed in the Excel.
  | { name: 'packingLists' }
  | { name: 'packingList'; id: string; warnings?: string[] }
  | { name: 'bundles'; catalog?: Partial<CatalogValue>; chipless?: ChipFilterValue }
  | { name: 'summary' }
  | { name: 'tasks' }
  // `section` / `purchaseId`: opened from a pending-price task (Precios de venta).
  | { name: 'admin'; section?: 'pricing'; purchaseId?: string }
  | { name: 'bundle'; id: string }
  | { name: 'sales'; tab?: 'quotes' | 'orders' | 'returns' }
  | { name: 'quote'; id?: string }
  | { name: 'order'; id: string }
  | { name: 'dispatches' }
  | { name: 'dispatch'; id: string }
  | { name: 'requests' }
  | { name: 'billing' }
  | { name: 'request'; id?: string }
  // Accessories warehouse (ACCESSORIES role and administrator).
  | { name: 'accessories' }
  | { name: 'basket'; id: string }
  | { name: 'basketNew'; epc?: string }
  | { name: 'vouchers' }
  | { name: 'voucher'; id: string }
  | { name: 'voucherNew'; kind: 'ENTRY' | 'EXIT' }
  // Sales returns (documento DV): detail and the request from an order.
  | { name: 'return'; id: string }
  | { name: 'returnNew'; orderId: string }
  // Own password (Mi cuenta).
  | { name: 'password' }

export type Navigate = (view: View) => void
