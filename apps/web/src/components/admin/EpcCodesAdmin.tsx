import { useState, type FormEvent } from 'react'
import type { Finish, Reference } from '../../api/types'
import { ORIGIN_LABEL, type MaterialOrigin } from '../../lib/commerce'
import { describeChip, type DecodedEpc } from '../../lib/epc'
import { EMPTY_CATALOG, type CatalogValue } from '../../lib/forms'
import { useLoad } from '../../lib/useLoad'
import { useMutation } from '../../lib/useMutation'
import { useSession } from '../../session/session-context'
import { CatalogSelectors } from '../CatalogSelectors'
import { Field, Notice } from '../ui'

interface OriginCode {
  code: string
  origin: MaterialOrigin
}

const HEX = (length: number) => new RegExp(`^[0-9A-F]{${length}}$`)
const clean = (value: string) => value.trim().toUpperCase()

// Serialized chips remarked from the packing list. The EPC says
// REF(6) COLOR(2) ORIGIN(2) QTY(3) DATE DDMMYY(6) CONSEC(5); these tables
// translate the codes. A reference without a code of its own is found by the
// EPC code without leading zeros (00A009 → A009).
export function EpcCodesAdmin() {
  const { request } = useSession()
  const mutation = useMutation()
  const finishes = useLoad<Finish[]>('/catalog/finishes')
  const origins = useLoad<OriginCode[]>('/catalog/epc-origin-codes')
  const references = useLoad<Reference[]>('/catalog/references')
  const [message, setMessage] = useState<string | null>(null)
  const [colorCodes, setColorCodes] = useState<Record<string, string>>({})
  const [originCode, setOriginCode] = useState('')
  const [originValue, setOriginValue] = useState<MaterialOrigin>('CHINA')
  const [catalog, setCatalog] = useState<CatalogValue>(EMPTY_CATALOG)
  const [referenceCode, setReferenceCode] = useState('')
  const [chips, setChips] = useState('')
  const [tested, setTested] = useState<{ decoded: DecodedEpc[]; registered: number; factory: string[] } | null>(null)

  const done = (text: string) => {
    setMessage(text)
    finishes.reload()
    origins.reload()
    references.reload()
  }

  const saveColor = async (finish: Finish) => {
    const code = clean(colorCodes[finish.id] ?? finish.epcCode ?? '')
    if (code && !HEX(2).test(code)) return
    setMessage(null)
    const ok = await mutation.run(() => request(`/catalog/finishes/${encodeURIComponent(finish.id)}`, { method: 'PATCH', body: { epcCode: code || null } }))
    if (ok) done(code ? `${finish.description ?? finish.code} es ${code} en el chip.` : `${finish.description ?? finish.code} quedó sin código de chip.`)
  }

  const saveOrigin = async (event: FormEvent) => {
    event.preventDefault()
    const code = clean(originCode)
    if (!HEX(2).test(code)) return
    setMessage(null)
    const ok = await mutation.run(() => request(`/catalog/epc-origin-codes/${encodeURIComponent(code)}`, { method: 'PATCH', body: { origin: originValue } }))
    if (ok) {
      setOriginCode('')
      done(`${code} es ${ORIGIN_LABEL[originValue]} en el chip.`)
    }
  }

  const removeOrigin = async (code: string) => {
    setMessage(null)
    const ok = await mutation.run(() => request(`/catalog/epc-origin-codes/${encodeURIComponent(code)}/remove`, { method: 'POST' }))
    if (ok) done(`Se quitó el código de origen ${code}.`)
  }

  const saveReference = async (reference: Reference, code: string | null) => {
    setMessage(null)
    const ok = await mutation.run(() => request(`/catalog/references/${encodeURIComponent(reference.id)}`, { method: 'PATCH', body: { epcCode: code } }))
    if (ok) {
      setReferenceCode('')
      setCatalog(EMPTY_CATALOG)
      done(code ? `${reference.code} es ${code} en el chip.` : `${reference.code} vuelve a buscarse por su código sin ceros.`)
    }
  }

  // Paste the chips of a packing-list page: what each says and which codes
  // are still missing, before registering anything.
  const test = async (event: FormEvent) => {
    event.preventDefault()
    const epcs = [...new Set(chips.split(/[\s,;]+/).map(clean).filter(Boolean))].slice(0, 200)
    if (epcs.length === 0) return
    setTested(null)
    await mutation.run(async () => {
      const { data } = await request<{ bundles: unknown[]; missing: string[]; decoded: DecodedEpc[] }>('/inventory/bundles/lookup', { method: 'POST', body: { epcs } })
      const decodedEpcs = new Set(data.decoded.map((d) => d.epc))
      setTested({ decoded: data.decoded, registered: data.bundles.length, factory: data.missing.filter((epc) => !decodedEpcs.has(epc)) })
    })
  }

  const missingCodes = tested ? [...new Set(tested.decoded.flatMap((d) => d.problems))] : []
  const withCode = (references.data ?? []).filter((r) => r.epcCode).sort((a, b) => a.code.localeCompare(b.code, 'es', { numeric: true }))
  const chosen = (references.data ?? []).find((r) => r.id === catalog.referenceId) ?? null
  const referenceValue = clean(referenceCode)

  return (
    <div className="admin-section">
      {mutation.error ? <Notice kind="error">{mutation.error}</Notice> : null}
      {message ? <Notice kind="success">{message}</Notice> : null}

      <section className="card">
        <h2 className="subtitle">Chips serializados</h2>
        <p className="field-hint">
          Los chips remarcados con el packing list dicen, en 24 caracteres: referencia (6), color (2), origen (2), perfiles por paquete (3), fecha de
          impresión DDMMAA (6) y consecutivo (5). Ejemplo: <span className="mono">00E351 C1 B1 002 011226 00003</span>. Estas tablas traducen los códigos;
          al registrar, el chip llena producto, origen y perfiles. Los chips de fábrica se siguen registrando a mano.
        </p>
        <form className="form-grid" onSubmit={(e) => void test(e)}>
          <Field label="Probar chips (uno por línea)" wide hint="Pega los chips leídos de una página nueva del packing list para ver qué códigos faltan.">
            <textarea rows={4} className="mono" value={chips} onChange={(e) => setChips(e.target.value)} placeholder="00E351C1B100201122600003" />
          </Field>
          <div className="form-actions">
            <button type="submit" className="button" disabled={mutation.pending || !chips.trim()}>
              Probar
            </button>
          </div>
        </form>
        {tested ? (
          <>
            {missingCodes.length > 0 ? (
              <Notice kind="warning">
                Faltan códigos:
                <ul>
                  {missingCodes.map((problem) => (
                    <li key={problem}>{problem}</li>
                  ))}
                </ul>
              </Notice>
            ) : (
              <Notice kind="success">Todos los chips serializados se traducen completos.</Notice>
            )}
            <ul className="stack">
              {tested.decoded.map((d) => (
                <li key={d.epc}>
                  <span className="mono">{d.epc}</span> · {describeChip(d)}
                  {d.problems.length ? <span className="field-error"> · {d.problems.length} código(s) sin traducir</span> : null}
                </li>
              ))}
            </ul>
            {tested.registered > 0 ? <p className="cell-sub">{tested.registered} chip(s) ya registrados en el inventario.</p> : null}
            {tested.factory.length > 0 ? (
              <p className="cell-sub">
                No son chips serializados (de fábrica o mal grabados): <span className="mono">{tested.factory.join(', ')}</span>
              </p>
            ) : null}
          </>
        ) : null}
      </section>

      <section className="card">
        <h2 className="subtitle">Colores</h2>
        <p className="field-hint">El código de 2 caracteres de cada color en el chip (0-9 y A-F), p. ej. C1 = Negro pintura. Vacío: sin código.</p>
        {finishes.data ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Color</th>
                  <th>Código en el chip</th>
                  <th>
                    <span className="sr-only">Acciones</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {finishes.data
                  .filter((f) => f.active && !f.accessoriesOnly)
                  .map((finish) => {
                    const value = colorCodes[finish.id] ?? finish.epcCode ?? ''
                    const invalid = clean(value) !== '' && !HEX(2).test(clean(value))
                    return (
                      <tr key={finish.id}>
                        <td data-label="Color">
                          <strong>{finish.code}</strong> · {finish.description}
                        </td>
                        <td data-label="Código en el chip">
                          <input
                            className="mono"
                            maxLength={2}
                            aria-label={`Código de chip de ${finish.description ?? finish.code}`}
                            value={value}
                            onChange={(e) => setColorCodes((current) => ({ ...current, [finish.id]: e.target.value.toUpperCase() }))}
                          />
                          {invalid ? <span className="field-error">2 caracteres de 0-9 y A-F.</span> : null}
                        </td>
                        <td className="no-label row-actions" data-label="Acciones">
                          <button
                            type="button"
                            className="text-button"
                            disabled={mutation.pending || invalid || clean(value) === (finish.epcCode ?? '')}
                            onClick={() => void saveColor(finish)}
                          >
                            Guardar
                          </button>
                        </td>
                      </tr>
                    )
                  })}
              </tbody>
            </table>
          </div>
        ) : null}
      </section>

      <section className="card">
        <h2 className="subtitle">Orígenes</h2>
        <ul className="stack">
          {(origins.data ?? []).map((item) => (
            <li key={item.code}>
              <strong className="mono">{item.code}</strong> = {ORIGIN_LABEL[item.origin]}{' '}
              <button type="button" className="text-button" disabled={mutation.pending} onClick={() => void removeOrigin(item.code)}>
                Quitar
              </button>
            </li>
          ))}
        </ul>
        <form className="form-grid" onSubmit={(e) => void saveOrigin(e)}>
          <Field label="Código en el chip">
            <input className="mono" maxLength={2} placeholder="B1" value={originCode} onChange={(e) => setOriginCode(e.target.value.toUpperCase())} />
          </Field>
          <Field label="Origen">
            <select value={originValue} onChange={(e) => setOriginValue(e.target.value as MaterialOrigin)}>
              <option value="CHINA">China</option>
              <option value="NATIONAL">Nacional</option>
            </select>
          </Field>
          <div className="form-actions">
            <button type="submit" className="button" disabled={mutation.pending || !HEX(2).test(clean(originCode))}>
              Guardar origen
            </button>
          </div>
        </form>
      </section>

      <section className="card">
        <h2 className="subtitle">Referencias con código propio</h2>
        <p className="field-hint">
          Solo para las referencias cuyo código no se lee quitando los ceros de la izquierda: letras que no caben en el chip (S351 → 00E351) o prefijos
          (3771 → F03771). A009 (00A009), F06 (000F06) o 1101 (001101) no necesitan código propio, y tampoco las T y las U: el chip las escribe con D y C
          (T094 → 00D094, U068 → 00C068) y se leen solas.
        </p>
        {withCode.length > 0 ? (
          <ul className="stack">
            {withCode.map((reference) => (
              <li key={reference.id}>
                <strong>{reference.code}</strong> = <span className="mono">{reference.epcCode}</span>{' '}
                <button type="button" className="text-button" disabled={mutation.pending} onClick={() => void saveReference(reference, null)}>
                  Quitar
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="cell-sub">Ninguna referencia tiene código propio todavía.</p>
        )}
        <form
          className="form-grid"
          onSubmit={(e) => {
            e.preventDefault()
            if (chosen && HEX(6).test(referenceValue)) void saveReference(chosen, referenceValue)
          }}
        >
          <CatalogSelectors mode="form" searchFamily showFinish={false} value={catalog} onChange={setCatalog} />
          <Field label="Código en el chip (6 caracteres)">
            <input className="mono" maxLength={6} placeholder="00E351" value={referenceCode} onChange={(e) => setReferenceCode(e.target.value.toUpperCase())} />
            {referenceValue && !HEX(6).test(referenceValue) ? <span className="field-error">6 caracteres de 0-9 y A-F.</span> : null}
          </Field>
          <div className="form-actions">
            <button type="submit" className="button" disabled={mutation.pending || !chosen || !HEX(6).test(referenceValue)}>
              Guardar código
            </button>
          </div>
        </form>
      </section>
    </div>
  )
}
