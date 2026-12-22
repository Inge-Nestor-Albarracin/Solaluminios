import { useState, type FormEvent } from 'react'
import { ORIGIN_LABEL, type MaterialOrigin, type Supplier } from '../../lib/commerce'
import type { AdminUser } from '../../lib/admin'
import { useLoad } from '../../lib/useLoad'
import { useMutation } from '../../lib/useMutation'
import { useUnsavedWork } from '../../pwa/workGuard'
import { useSession } from '../../session/session-context'
import { Field, Loading, Notice } from '../ui'

interface Settings {
  chinaSupplier: { id: string; code: string; name: string; active: boolean } | null
  dispatchSupervisor: { id: string; name: string } | null
  incompleteReviewer: { id: string; name: string } | null
}

// Real supplier names are entered here (none are invented). A supplier may
// provide China and/or National material; the fixed Chinese supplier and
// the dispatch supervisor are configured below.
export function SuppliersAdmin() {
  const { request } = useSession()
  const suppliers = useLoad<Supplier[]>('/suppliers')
  const settings = useLoad<Settings>('/supply/settings')
  const users = useLoad<AdminUser[]>('/users')
  const [form, setForm] = useState({ code: '', name: '', taxId: '', origins: [] as MaterialOrigin[] })
  const [message, setMessage] = useState<string | null>(null)
  const mutation = useMutation()

  useUnsavedWork(form.code || form.name ? 'Formulario de proveedor sin guardar' : null)

  const create = async (event: FormEvent) => {
    event.preventDefault()
    const ok = await mutation.run(() =>
      request('/suppliers', { method: 'POST', body: { code: form.code, name: form.name, origins: form.origins, ...(form.taxId.trim() ? { taxId: form.taxId.trim() } : {}) } }),
    )
    if (ok) {
      setForm({ code: '', name: '', taxId: '', origins: [] })
      setMessage('Proveedor creado.')
      suppliers.reload()
    }
  }

  const toggle = (supplier: Supplier) =>
    mutation.run(async () => {
      await request(`/suppliers/${encodeURIComponent(supplier.id)}`, { method: 'PATCH', body: { active: !supplier.active } })
      suppliers.reload()
    })

  const saveSetting = (body: Record<string, string | null>) =>
    mutation.run(async () => {
      await request('/supply/settings', { method: 'PATCH', body })
      settings.reload()
      setMessage('Configuración guardada.')
    })

  const chinaCandidates = (suppliers.data ?? []).filter((s) => s.active && s.origins.includes('CHINA'))
  const supervisors = (users.data ?? []).filter((u) => u.active && (u.role === 'ADMIN' || u.role === 'WAREHOUSE'))
  const reviewers = (users.data ?? []).filter((u) => u.active && (u.role === 'ADMIN' || u.role === 'WAREHOUSE' || u.role === 'SALES'))

  return (
    <div className="admin-section">
      {mutation.error ? <Notice kind="error">{mutation.error}</Notice> : null}
      {message ? <Notice kind="success">{message}</Notice> : null}

      <section className="card">
        <h2 className="subtitle">Configuración</h2>
        {settings.loading && !settings.data ? <Loading /> : null}
        <div className="form-grid">
          <Field label="Proveedor fijo de China" hint="Se asigna solo al registrar paquetes de origen China.">
            <select value={settings.data?.chinaSupplier?.id ?? ''} disabled={mutation.pending} onChange={(e) => void saveSetting({ chinaSupplierId: e.target.value || null })}>
              <option value="">Sin configurar</option>
              {chinaCandidates.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          </Field>
          <Field label="Supervisor de despachos (opcional)" hint="No es necesario para registrar ni despachar. Si se elige, recibe las incidencias y los atrasos además del responsable.">
            <select value={settings.data?.dispatchSupervisor?.id ?? ''} disabled={mutation.pending} onChange={(e) => void saveSetting({ dispatchSupervisorId: e.target.value || null })}>
              <option value="">Sin supervisor</option>
              {supervisors.map((u) => (
                <option key={u.id} value={u.id}>{u.name}</option>
              ))}
            </select>
          </Field>
          <Field label="Revisa paquetes incompletos" hint="Recibe una tarea cada vez que bodega quita de una solicitud un paquete incompleto, para validarlo y ajustar el inventario a mano. Sin nadie, la recibe quien creó la solicitud.">
            <select value={settings.data?.incompleteReviewer?.id ?? ''} disabled={mutation.pending} onChange={(e) => void saveSetting({ incompleteReviewerId: e.target.value || null })}>
              <option value="">Sin configurar</option>
              {reviewers.map((u) => (
                <option key={u.id} value={u.id}>{u.name}</option>
              ))}
            </select>
          </Field>
        </div>
      </section>

      <section className="card">
        <h2 className="subtitle">Proveedores</h2>
        <ul className="doc-list">
          {(suppliers.data ?? []).map((supplier) => (
            <li key={supplier.id} className="doc-row static">
              <span className="doc-main">
                <strong>{supplier.name}</strong>
                <small>{supplier.code}{supplier.taxId ? ` · NIT ${supplier.taxId}` : ''} · {supplier.origins.map((o) => ORIGIN_LABEL[o]).join(' y ')}</small>
              </span>
              <span className="doc-side">
                {!supplier.active ? <span className="badge badge-muted">Inactivo</span> : null}
                <button type="button" className="text-button" disabled={mutation.pending} onClick={() => void toggle(supplier)}>
                  {supplier.active ? 'Desactivar' : 'Activar'}
                </button>
              </span>
            </li>
          ))}
        </ul>
        <form className="form-grid" onSubmit={(e) => void create(e)}>
          <Field label="Código"><input value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} maxLength={30} /></Field>
          <Field label="Nombre"><input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} maxLength={150} /></Field>
          <Field label="NIT (opcional)"><input value={form.taxId} onChange={(e) => setForm({ ...form, taxId: e.target.value })} maxLength={30} /></Field>
          <fieldset className="field">
            <span className="field-label">Origen que suministra</span>
            {(['CHINA', 'NATIONAL'] as const).map((origin) => (
              <label key={origin} className="check">
                <input
                  type="checkbox"
                  checked={form.origins.includes(origin)}
                  onChange={(e) => setForm({ ...form, origins: e.target.checked ? [...form.origins, origin] : form.origins.filter((o) => o !== origin) })}
                />{' '}
                {ORIGIN_LABEL[origin]}
              </label>
            ))}
          </fieldset>
          <div className="actions">
            <button type="submit" className="button" disabled={mutation.pending || !form.code || !form.name || form.origins.length === 0}>Crear proveedor</button>
          </div>
        </form>
      </section>
    </div>
  )
}
