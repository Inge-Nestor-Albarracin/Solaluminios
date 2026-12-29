export type UserRole = 'ADMIN' | 'WAREHOUSE' | 'SALES' | 'READ_ONLY' | 'CHINA_OPERATOR' | 'BILLING' | 'ACCESSORIES'

export interface SessionUser {
  id: string
  name: string
  // Login name, e.g. «pedro.alvarez».
  username: string
  email: string | null
  role: UserRole
  active: boolean
  defaultInventoryLocationId: string | null
  // Still with the initial password (ID number): must change it first.
  mustChangePassword: boolean
  // ADMIN only: sees purchase values (costs), enabled sale prices with their
  // margins and authorises manual prices (the owner). Without it: limited
  // administrator (docs/bitacora.md#administrador-limitado).
  costAccess: boolean
  // SALES only: «Ventas y accesorios», also operates the accessories warehouse.
  accessoryAccess: boolean
}

export interface LoginResponse {
  access_token: string
  token_type: 'Bearer'
  expires_in: number
  user: SessionUser
}

// PROFILE: aluminium profiles. ACCESSORY: hardware and gaskets, catalog only
// for now (operations do not offer nor accept them).
export type ProductKind = 'PROFILE' | 'ACCESSORY'

export interface Family {
  id: string
  code: string
  name: string
  kind?: ProductKind
  active: boolean
  // Active references of the family (sent by the family list).
  activeReferences?: number
  // Version used for conflict-safe edits (expectedUpdatedAt).
  updatedAt?: string
}

export interface Reference {
  id: string
  code: string
  description: string | null
  active: boolean
  familyId: string | null
  // Other families where it is also known (a hint on screen only).
  familyHint: string | null
  // Accessories: their `code` is internal; people see this code (it may be
  // missing: then only the description) and the brand.
  supplierCode?: string | null
  brand?: string | null
  // Counted in the inventory (pilot): sold with reservation and RFID
  // dispatch. Otherwise sold without inventory (list price, delivery task).
  stockTracked?: boolean
  // Sold by metres (pieces shorter than the 6 m profile); false: whole
  // profiles only, as S369 and S351 (docs/bitacora.md#venta-por-medida).
  soldByLength?: boolean
  // From the references list: its live packages with chip, and the lines of
  // its open orders (they keep how they were sold if the mark changes).
  liveBundles?: number
  openOrderLines?: number
  // Serialized chips: its 6-character code in the EPC (null: the code
  // without leading zeros).
  epcCode?: string | null
  updatedAt?: string
}

export interface Finish {
  id: string
  code: string
  description: string | null
  active: boolean
  // Serialized chips: its 2-character code in the EPC (e.g. C1).
  epcCode?: string | null
  // Anolok and N/A: never offered for profiles.
  accessoriesOnly?: boolean
}

export interface Branch {
  id: string
  code: string
  name: string
}

export interface InventoryLocation {
  id: string
  code: string
  name: string
  type: 'WAREHOUSE' | 'RETAIL_STORE'
}

export interface Aisle {
  id: string
  number: number
  floorNumber: number | null
}

export interface Rack {
  id: string
  number: number
}

export type ArrivalDatePrecision = 'EXACT' | 'MONTH' | 'UNKNOWN'
export type MovementType =
  | 'INITIAL_STOCK'
  | 'ENTRY'
  | 'EXIT'
  | 'TRANSFER'
  | 'ADJUSTMENT_IN'
  | 'ADJUSTMENT_OUT'
  | 'OPENING'
  // A customer gave profiles back (sales return).
  | 'RETURN'

export interface Bundle {
  id: string
  epc: string
  quantity: number
  arrivalDate: string | null
  arrivalYear: number | null
  arrivalMonth: number | null
  arrivalDatePrecision: ArrivalDatePrecision
  notes: string | null
  createdAt: string
  inventoryLocationId: string
  rackId: string | null
  reference: Reference & { family: (Pick<Family, 'id' | 'code' | 'name'> & Partial<Pick<Family, 'kind'>>) | null }
  finish: Finish
  inventoryLocation: InventoryLocation & { branch: Branch }
  rack: (Rack & { aisle: Aisle }) | null
  // Provenance (no cost). null = origin unknown (historical stock).
  lot?: { id: string; code: string; origin: 'CHINA' | 'NATIONAL'; supplier: { id: string; code: string; name: string } | null } | null
  // Opened bundle: `quantity` are loose profiles in its location.
  openedAt?: string | null
  openedBy?: { id: string; name: string } | null
}

export interface MovementPlace {
  id: string
  code?: string
  name?: string
  number?: number
  aisle?: Aisle
}

export interface Movement {
  id: string
  type: MovementType
  quantity: number
  quantityBefore: number
  quantityAfter: number
  occurredAt: string
  reason: string | null
  performedBy: { id: string; name: string; role: UserRole }
  sourceLocation?: MovementPlace | null
  destinationLocation?: MovementPlace | null
  sourceRack?: MovementPlace | null
  destinationRack?: MovementPlace | null
}

export interface BundleDetail extends Bundle {
  movements: Movement[]
}

export interface Page<T> {
  items: T[]
  page: number
  pageSize: number
  total: number
  totalPages: number
}

export interface SummaryLocation {
  inventoryLocation: InventoryLocation & { branch: Branch }
  aisle: Aisle | null
  rack: Rack | null
  profiles: number
  // Closed bundles; loose profiles (opened bundles) apart.
  bundles: number
  looseProfiles: number
  // Of the profiles, those without a chip yet.
  chiplessProfiles: number
}

export interface SummaryGroup {
  reference: Pick<Reference, 'id' | 'code' | 'description' | 'active'> & {
    family: (Pick<Family, 'id' | 'code' | 'name'> & Partial<Pick<Family, 'kind'>>) | null
  }
  finish: Finish
  profiles: number
  bundles: number
  looseProfiles: number
  chiplessProfiles: number
  locations: SummaryLocation[]
}

export interface SummaryPage extends Page<SummaryGroup> {
  totals: { profiles: number; bundles: number; looseProfiles: number }
}

export interface OperationResult {
  replayed: boolean
  movement: Movement
  bundle: BundleDetail
}
