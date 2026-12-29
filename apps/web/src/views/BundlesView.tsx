import type { Bundle, Page } from '../api/types'
import { CatalogSelectors } from '../components/CatalogSelectors'
import { ChipFilter, type ChipFilterValue } from '../components/ChipFilter'
import { LocationSelectors } from '../components/LocationSelectors'
import { Empty, Field, FilterPanel, Loading, Notice, PageHeader, Pagination } from '../components/ui'
import { ORIGIN_LABEL, type Supplier } from '../lib/commerce'
import { formatDateTime, rackLabel, referenceParts } from '../lib/format'
import { EMPTY_CATALOG, EMPTY_LOCATION, type CatalogValue, type LocationValue } from '../lib/forms'
import { queryString, useLoad } from '../lib/useLoad'
import { useSession } from '../session/session-context'
import type { Navigate } from './navigation'
import { useKept } from '../lib/viewHistory'

const PAGE_SIZE = 25

export function BundlesView({
  navigate,
  initialCatalog,
  initialChipless = '',
}: {
  navigate: Navigate
  initialCatalog?: Partial<CatalogValue>
  initialChipless?: ChipFilterValue
}) {
  const isAdmin = useSession().user?.role === 'ADMIN'
  const [catalog, setCatalog] = useKept<CatalogValue>('bundles.catalog', { ...EMPTY_CATALOG, ...initialCatalog })
  const [location, setLocation] = useKept<LocationValue>('bundles.location', EMPTY_LOCATION)
  const [available, setAvailable] = useKept('bundles.available', '')
  const [chipless, setChipless] = useKept<ChipFilterValue>('bundles.chipless', initialChipless)
  // Provenance: CHINA / NATIONAL / UNKNOWN (not classified yet) and supplier.
  const [origin, setOrigin] = useKept('bundles.origin', '')
  const [supplierId, setSupplierId] = useKept('bundles.supplier', '')
  const [page, setPage] = useKept('bundles.page', 1)
  // Inactive suppliers too: older bundles may come from them.
  const suppliers = useLoad<Supplier[]>(isAdmin ? '/suppliers' : null)
  const supplierOptions = (suppliers.data ?? []).filter((supplier) => origin === '' || supplier.origins.includes(origin as Supplier['origins'][number]))

  const path = `/inventory/bundles${queryString({
    familyId: catalog.familyId,
    referenceId: catalog.referenceId,
    finishId: catalog.finishId,
    branchId: location.branchId,
    inventoryLocationId: location.inventoryLocationId,
    aisleId: location.aisleId,
    available,
    chipless,
    origin,
    supplierId,
    page,
    pageSize: PAGE_SIZE,
  })}`
  const bundles = useLoad<Page<Bundle>>(path)

  const activeCount =
    Object.values(catalog).filter(Boolean).length +
    Object.values(location).filter(Boolean).length +
    (available ? 1 : 0) +
    (chipless ? 1 : 0) +
    (origin ? 1 : 0) +
    (supplierId ? 1 : 0)

  // Any filter change returns to the first page.
  const filter = <T,>(set: (value: T) => void) => (value: T) => {
    set(value)
    setPage(1)
  }

  const clear = () => {
    setCatalog(EMPTY_CATALOG)
    setLocation(EMPTY_LOCATION)
    setAvailable('')
    setChipless('')
    setOrigin('')
    setSupplierId('')
    setPage(1)
  }

  const data = bundles.data

  return (
    <>
      <PageHeader
        eyebrow="Inventario · Paquetes"
        title="Paquetes"
        description="Todos los paquetes registrados, del más reciente al más antiguo. Filtra por producto, ubicación o estado."
      />

      <FilterPanel activeCount={activeCount} onClear={clear}>
        <CatalogSelectors mode="filter" accessories="include" value={catalog} onChange={filter(setCatalog)} />
        <LocationSelectors mode="filter" value={location} onChange={filter(setLocation)} />
        <Field label="Estado">
          <select value={available} onChange={(e) => filter(setAvailable)(e.target.value)}>
            <option value="">Todos</option>
            <option value="true">Con perfiles</option>
            <option value="false">Agotados</option>
          </select>
        </Field>
        <ChipFilter value={chipless} onChange={filter(setChipless)} />
        {/* Origin and supplier: only the administrator (user, 23/12/2026). */}
        {isAdmin ? <>
        <Field label="Procedencia">
          <select
            value={origin}
            onChange={(e) => {
              setOrigin(e.target.value)
              // A supplier of the other origin would leave the list empty.
              const kept = (suppliers.data ?? []).find((supplier) => supplier.id === supplierId)
              if (e.target.value === 'UNKNOWN' || (kept && e.target.value && !kept.origins.includes(e.target.value as Supplier['origins'][number]))) setSupplierId('')
              setPage(1)
            }}
          >
            <option value="">Todas</option>
            <option value="CHINA">{ORIGIN_LABEL.CHINA}</option>
            <option value="NATIONAL">{ORIGIN_LABEL.NATIONAL}</option>
            <option value="UNKNOWN">Sin procedencia (por clasificar)</option>
          </select>
        </Field>
        <Field label="Proveedor">
          <select value={supplierId} disabled={origin === 'UNKNOWN'} onChange={(e) => filter(setSupplierId)(e.target.value)}>
            <option value="">Todos</option>
            {supplierOptions.map((supplier) => (
              <option key={supplier.id} value={supplier.id}>
                {supplier.name}
                {supplier.active ? '' : ' (inactivo)'}
              </option>
            ))}
          </select>
        </Field>
        </> : null}
      </FilterPanel>

      {bundles.error ? <Notice kind="error">{bundles.error}</Notice> : null}
      {bundles.loading && !data ? <Loading label="Cargando paquetes…" /> : null}

      {data ? (
        <div className="results-head">
          <span>
            <strong>{data.total}</strong> {data.total === 1 ? 'paquete' : 'paquetes'}
            {activeCount > 0 ? ' con los filtros aplicados' : ''}
          </span>
          {bundles.loading ? <span>Actualizando…</span> : null}
        </div>
      ) : null}

      {data && data.items.length === 0 ? (
        <Empty title="Sin paquetes">
          {activeCount > 0 ? 'No hay paquetes con estos filtros.' : 'Todavía no se ha registrado ningún paquete.'}
        </Empty>
      ) : null}

      {data && data.items.length > 0 ? (
        <>
          <div className="table-wrap stack" aria-busy={bundles.loading}>
            <table>
              <thead>
                <tr>
                  <th>Chip</th>
                  <th>Referencia</th>
                  <th>Acabado</th>
                  <th className="num">Perfiles</th>
                  {isAdmin ? <th>Procedencia</th> : null}
                  <th>Ubicación</th>
                  <th>Registrado</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((bundle) => (
                  <tr key={bundle.id}>
                    <td className="card-title" data-label="Chip">
                      <button type="button" className="epc-link" onClick={() => navigate({ name: 'bundle', id: bundle.id })}>
                        {bundle.epc}
                      </button>
                    </td>
                    <td data-label="Referencia">
                      <span className="cell-main">{referenceParts(bundle.reference).main}</span>
                      <span className="cell-sub">
                        {referenceParts(bundle.reference).sub ?? 'Sin descripción'}
                        {bundle.reference.family ? ` · ${bundle.reference.family.name}` : ''}
                      </span>
                    </td>
                    <td data-label="Acabado">
                      <span className="cell-main">{bundle.finish.code}</span>
                      {bundle.finish.description ? <span className="cell-sub">{bundle.finish.description}</span> : null}
                    </td>
                    <td className="num" data-label="Perfiles">
                      {bundle.quantity === 0 ? <span className="badge badge-muted">Agotado</span> : bundle.quantity}
                      {bundle.openedAt && bundle.quantity > 0 ? <span className="badge badge-loose">Sueltos</span> : null}
                    </td>
                    {isAdmin ? <td data-label="Procedencia">
                      {bundle.lot ? (
                        <>
                          <span className="cell-main">{ORIGIN_LABEL[bundle.lot.origin]}</span>
                          <span className="cell-sub">{bundle.lot.supplier?.name ?? 'Proveedor no documentado'}</span>
                        </>
                      ) : (
                        <span className="badge badge-warning">Sin procedencia</span>
                      )}
                    </td> : null}
                    <td data-label="Ubicación">
                      <span className="cell-main">{bundle.inventoryLocation.name}</span>
                      <span className="cell-sub">
                        {bundle.inventoryLocation.branch.name}
                        {bundle.rack ? ` · ${rackLabel(bundle.rack.aisle.number, bundle.rack.number)}` : ''}
                      </span>
                    </td>
                    <td data-label="Registrado">{formatDateTime(bundle.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination
            page={data.page}
            totalPages={data.totalPages}
            total={data.total}
            onChange={setPage}
            disabled={bundles.loading}
          />
        </>
      ) : null}
    </>
  )
}
