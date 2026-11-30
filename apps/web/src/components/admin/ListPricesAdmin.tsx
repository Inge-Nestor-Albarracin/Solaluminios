import { useState, type FormEvent } from 'react'
import { ORIGIN_LABEL, formatMoney, type MaterialOrigin } from '../../lib/commerce'
import { EMPTY_CATALOG, type CatalogValue } from '../../lib/forms'
import { parseMoney } from '../../lib/numbers'
import { useLoad } from '../../lib/useLoad'
import { useMutation } from '../../lib/useMutation'
import { useUnsavedWork } from '../../pwa/workGuard'
import { useSession } from '../../session/session-context'
import { CatalogSelectors } from '../CatalogSelectors'
import { Field, Notice } from '../ui'

interface ListPrice {
  id: string
  origin: MaterialOrigin
  unitPrice: string
  active: boolean
  updatedAt: string
  reference: { id: string; code: string; description: string | null; stockTracked: boolean }
  finish: { id: string; code: string; description: string | null }
  updatedBy: { id: string; name: string }
}

// Up to 12 digits and 2 decimals, as the API accepts.
const PRICE = /^\d{1,12}(\.\d{1,2})?$/
const validPrice = (value: string) => PRICE.test(value) && Number(value) > 0

// Price list of the profiles sold without inventory («venta sin
// inventario»): one price per reference, color and origin, without a
// purchase. Sales receive it as the price of that profile; a quote copies it,
// so changing it never alters a saved quote. Every change is audited.
export function ListPricesAdmin() {
  const { request } = useSession()
  const mutation = useMutation()
  const [search, setSearch] = useState('')
  const query = search.trim()
  const prices = useLoad<ListPrice[]>(`/list-prices${query ? `?search=${encodeURIComponent(query)}` : ''}`)
  const [catalog, setCatalog] = useState<CatalogValue>(EMPTY_CATALOG)
  const [origin, setOrigin] = useState<MaterialOrigin>('CHINA')
  const [price, setPrice] = useState('')
  const [editing, setEditing] = useState<{ id: string; price: string } | null>(null)
  const [message, setMessage] = useState<string | null>(null)

  useUnsavedWork(price.trim() || editing ? 'Precio de lista sin guardar' : null)

  const value = parseMoney(price)
  const valid = Boolean(catalog.referenceId && catalog.finishId) && validPrice(value)

  const create = async (event: FormEvent) => {
    event.preventDefault()
    if (!valid) return
    setMessage(null)
    const ok = await mutation.run(() =>
      request('/list-prices', { method: 'POST', body: { referenceId: catalog.referenceId, finishId: catalog.finishId, origin, unitPrice: value } }),
    )
    if (ok) {
      setMessage('Precio de lista guardado: ventas ya lo recibe para ese perfil.')
      setPrice('')
      setCatalog(EMPTY_CATALOG)
      prices.reload()
    }
  }

  const update = async (item: ListPrice, body: Record<string, unknown>, done: string) => {
    setMessage(null)
    const ok = await mutation.run(() => request(`/list-prices/${encodeURIComponent(item.id)}`, { method: 'PATCH', body }))
    if (ok) {
      setMessage(done)
      setEditing(null)
      prices.reload()
    }
  }

  const editedValue = editing ? parseMoney(editing.price) : ''

  return (
    <div className="admin-section">
      {mutation.error ? <Notice kind="error">{mutation.error}</Notice> : null}
      {message ? <Notice kind="success">{message}</Notice> : null}

      <section className="card">
        <h2 className="subtitle">Nuevo precio de lista</h2>
        <p className="field-hint">
          Para los perfiles que se venden <strong>sin inventario</strong> (los que no están marcados «Se inventaría» en Referencias). Precio por perfil sin
          IVA; el IVA y los descuentos se aplican en la cotización. Si un perfil no tiene precio aquí, el vendedor solo puede usar precio manual con
          autorización.
        </p>
        <form className="form-grid" onSubmit={(e) => void create(e)}>
          <CatalogSelectors mode="form" searchFamily value={catalog} onChange={setCatalog} />
          <Field label="Origen">
            <select value={origin} onChange={(e) => setOrigin(e.target.value as MaterialOrigin)}>
              <option value="CHINA">China</option>
              <option value="NATIONAL">Nacional</option>
            </select>
          </Field>
          <Field label="Precio sin IVA (por perfil)">
            <input inputMode="decimal" placeholder="Ej. 125.000" value={price} onChange={(e) => setPrice(e.target.value)} />
            {price.trim() && !validPrice(value) ? <span className="field-error">Escribe un precio mayor que cero, p. ej. 125.000 o 125.000,50.</span> : null}
          </Field>
          <div className="form-actions">
            <button type="submit" className="button" disabled={!valid || mutation.pending}>
              {mutation.pending ? 'Guardando…' : 'Guardar precio'}
            </button>
          </div>
        </form>
      </section>

      <section className="card">
        <h2 className="subtitle">Lista de precios</h2>
        <Field label="Buscar referencia">
          <input type="search" placeholder="Código o descripción" value={search} onChange={(e) => setSearch(e.target.value)} />
        </Field>
        {prices.error ? <Notice kind="error">{prices.error}</Notice> : null}
        {prices.data && prices.data.length === 0 ? <p className="cell-sub">No hay precios de lista{query ? ' para esa búsqueda' : ''}.</p> : null}
        {prices.data && prices.data.length > 0 ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Perfil</th>
                  <th>Origen</th>
                  <th className="num">Precio sin IVA</th>
                  <th>Estado</th>
                  <th>Último cambio</th>
                  <th>
                    <span className="sr-only">Acciones</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {prices.data.map((item) => {
                  const isEditing = editing?.id === item.id
                  return (
                    <tr key={item.id}>
                      <td data-label="Perfil">
                        <strong>{item.reference.code}</strong> · {item.finish.description ?? item.finish.code}
                        {item.reference.description ? <span className="cell-sub"> {item.reference.description}</span> : null}
                        {item.reference.stockTracked ? <span className="cell-sub"> · se inventaría: ventas usa el precio de la compra</span> : null}
                      </td>
                      <td data-label="Origen">{ORIGIN_LABEL[item.origin]}</td>
                      <td className="num" data-label="Precio sin IVA">
                        {isEditing ? (
                          <input
                            inputMode="decimal"
                            aria-label={`Precio de ${item.reference.code}`}
                            value={editing.price}
                            onChange={(e) => setEditing({ id: item.id, price: e.target.value })}
                          />
                        ) : (
                          formatMoney(item.unitPrice)
                        )}
                      </td>
                      <td data-label="Estado">
                        <span className={item.active ? 'badge' : 'badge badge-muted'}>{item.active ? 'Activo' : 'Inactivo'}</span>
                      </td>
                      <td data-label="Último cambio">
                        {item.updatedBy.name}
                        <span className="cell-sub"> {new Date(item.updatedAt).toLocaleDateString('es-CO')}</span>
                      </td>
                      <td className="no-label row-actions" data-label="Acciones">
                        {isEditing ? (
                          <>
                            <button
                              type="button"
                              className="text-button"
                              disabled={!validPrice(editedValue) || mutation.pending}
                              onClick={() => void update(item, { unitPrice: editedValue }, `Precio de ${item.reference.code} actualizado.`)}
                            >
                              Guardar
                            </button>
                            <button type="button" className="text-button muted-link" onClick={() => setEditing(null)}>
                              Cancelar
                            </button>
                          </>
                        ) : (
                          <>
                            <button type="button" className="text-button" onClick={() => setEditing({ id: item.id, price: String(Number(item.unitPrice)) })}>
                              Cambiar precio
                            </button>
                            <button
                              type="button"
                              className="text-button"
                              disabled={mutation.pending}
                              onClick={() =>
                                void update(
                                  item,
                                  { active: !item.active },
                                  item.active ? `${item.reference.code} queda sin precio de lista activo.` : `Precio de ${item.reference.code} activo.`,
                                )
                              }
                            >
                              {item.active ? 'Desactivar' : 'Activar'}
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        ) : null}
      </section>
    </div>
  )
}
