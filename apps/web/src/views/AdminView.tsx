import { useState } from 'react'
import { EpcCodesAdmin } from '../components/admin/EpcCodesAdmin'
import { FamiliesAdmin } from '../components/admin/FamiliesAdmin'
import { ListPricesAdmin } from '../components/admin/ListPricesAdmin'
import { LotsAdmin } from '../components/admin/LotsAdmin'
import { SalePricesAdmin } from '../components/admin/SalePricesAdmin'
import { PurchasesAdmin } from '../components/admin/PurchasesAdmin'
import { ReadersAdmin } from '../components/admin/ReadersAdmin'
import { ReferencesAdmin } from '../components/admin/ReferencesAdmin'
import { SuppliersAdmin } from '../components/admin/SuppliersAdmin'
import { UsersAdmin } from '../components/admin/UsersAdmin'
import { PageHeader } from '../components/ui'

type Section = 'families' | 'references' | 'suppliers' | 'lots' | 'purchases' | 'pricing' | 'listPrices' | 'chips' | 'readers' | 'users'

const SECTIONS: { id: Section; label: string }[] = [
  { id: 'families', label: 'Familias' },
  { id: 'references', label: 'Referencias' },
  { id: 'suppliers', label: 'Proveedores' },
  { id: 'lots', label: 'Lotes y procedencia' },
  { id: 'purchases', label: 'Compras y costos' },
  { id: 'pricing', label: 'Precios de venta' },
  { id: 'listPrices', label: 'Lista de precios (sin inventario)' },
  { id: 'chips', label: 'Códigos de chip' },
  { id: 'readers', label: 'Lectores fijos' },
  { id: 'users', label: 'Usuarios' },
]

// ADMIN only (the menu hides it for other roles and the API enforces it).
export function AdminView() {
  const [section, setSection] = useState<Section>('families')

  return (
    <>
      <PageHeader
        eyebrow="Administración"
        title="Catálogo, abastecimiento y usuarios"
        description="Catálogo, proveedores reales y el proveedor fijo de China, procedencia y costos, lectores fijos y quién accede a la aplicación."
      />
      <div className="tabs admin-tabs" role="tablist">
        {SECTIONS.map((item) => (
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
      {section === 'pricing' ? <SalePricesAdmin /> : null}
      {section === 'listPrices' ? <ListPricesAdmin /> : null}
      {section === 'chips' ? <EpcCodesAdmin /> : null}
      {section === 'readers' ? <ReadersAdmin /> : null}
      {section === 'users' ? <UsersAdmin /> : null}
    </>
  )
}
