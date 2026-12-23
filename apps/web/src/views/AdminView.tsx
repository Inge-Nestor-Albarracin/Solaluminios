import { useEffect, useRef } from 'react'
import { EpcCodesAdmin } from '../components/admin/EpcCodesAdmin'
import { FamiliesAdmin } from '../components/admin/FamiliesAdmin'
import { ChiplessAccessoriesAdmin } from '../components/admin/ChiplessAccessoriesAdmin'
import { ChiplessAdmin } from '../components/admin/ChiplessAdmin'
import { LotsAdmin } from '../components/admin/LotsAdmin'
import { SalePricesAdmin } from '../components/admin/SalePricesAdmin'
import { PurchasesAdmin } from '../components/admin/PurchasesAdmin'
import { ReadersAdmin } from '../components/admin/ReadersAdmin'
import { ReferencesAdmin } from '../components/admin/ReferencesAdmin'
import { SuppliersAdmin } from '../components/admin/SuppliersAdmin'
import { UntrackedLooseAdmin } from '../components/admin/UntrackedLooseAdmin'
import { UsersAdmin } from '../components/admin/UsersAdmin'
import { PageHeader } from '../components/ui'
import { hasCostAccess, useSession } from '../session/session-context'
import { useKept } from '../lib/viewHistory'

type Section = 'families' | 'references' | 'suppliers' | 'lots' | 'purchases' | 'pricing' | 'chipless' | 'chiplessAccessories' | 'untrackedLoose' | 'chips' | 'readers' | 'users'

// Purchase values and sale prices with their margins: the owner only.
const COST_SECTIONS: readonly Section[] = ['lots', 'purchases', 'pricing', 'chiplessAccessories']

const SECTIONS: { id: Section; label: string }[] = [
  { id: 'families', label: 'Familias' },
  { id: 'references', label: 'Referencias' },
  { id: 'suppliers', label: 'Proveedores' },
  { id: 'lots', label: 'Lotes y procedencia' },
  { id: 'purchases', label: 'Compras y costos' },
  { id: 'pricing', label: 'Precios de venta' },
  // «Venta sin inventario» and its list prices were retired (16/12/2026): what
  // has no chip yet is loaded here and sold with inventory.
  { id: 'chipless', label: 'Inventario sin chip' },
  // Temporary until the baskets exist (docs/bitacora.md#accesorios-sin-chip).
  { id: 'chiplessAccessories', label: 'Accesorios sin chip' },
  // Store loose profiles from before the system (docs/bitacora.md#sueltos-sin-inventariar).
  { id: 'untrackedLoose', label: 'Sueltos sin inventariar' },
  { id: 'chips', label: 'Códigos de chip' },
  { id: 'readers', label: 'Lectores fijos' },
  { id: 'users', label: 'Usuarios' },
]

// ADMIN only (the menu hides it for other roles and the API enforces it).
// `initialSection` / `purchaseId`: opened from a pending-price task.
export function AdminView({ initialSection, purchaseId }: { initialSection?: 'pricing'; purchaseId?: string } = {}) {
  const { user } = useSession()
  const costs = hasCostAccess(user)
  const sections = SECTIONS.filter((item) => costs || !COST_SECTIONS.includes(item.id))
  const [chosen, setSection] = useKept<Section>('admin.section', initialSection ?? 'families')
  const section = costs || !COST_SECTIONS.includes(chosen) ? chosen : 'families'
  // Phones show the tabs in one swipeable line: keep the open one in sight.
  const tabs = useRef<HTMLDivElement>(null)
  useEffect(() => {
    tabs.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [section])

  return (
    <>
      <PageHeader
        eyebrow="Administración"
        title="Catálogo, abastecimiento y usuarios"
        description={
          costs
            ? 'Catálogo, proveedores reales y el proveedor fijo de China, procedencia y costos, lectores fijos y quién accede a la aplicación.'
            : 'Catálogo, proveedores, códigos de chip, lectores fijos y quién accede a la aplicación. Compras, costos y precios de venta son de la administración con acceso a costos.'
        }
      />
      <div ref={tabs} className="tabs tabs-scroll admin-tabs" role="tablist">
        {sections.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={section === item.id}
            className={section === item.id ? 'tab active' : 'tab'}
            onClick={() => setSection(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>
      {section === 'families' ? <FamiliesAdmin /> : null}
      {section === 'references' ? <ReferencesAdmin /> : null}
      {section === 'suppliers' ? <SuppliersAdmin /> : null}
      {section === 'lots' ? <LotsAdmin /> : null}
      {section === 'purchases' ? <PurchasesAdmin /> : null}
      {section === 'pricing' ? <SalePricesAdmin initialPurchaseId={purchaseId} /> : null}
      {section === 'chipless' ? <ChiplessAdmin /> : null}
      {section === 'chiplessAccessories' ? <ChiplessAccessoriesAdmin /> : null}
      {section === 'untrackedLoose' ? <UntrackedLooseAdmin /> : null}
      {section === 'chips' ? <EpcCodesAdmin /> : null}
      {section === 'readers' ? <ReadersAdmin /> : null}
      {section === 'users' ? <UsersAdmin /> : null}
    </>
  )
}
