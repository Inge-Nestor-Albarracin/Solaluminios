import { useRef, useState } from 'react'
import { ApiError, describeError } from '../api/client'
import { leavesFrom, restrictionText, type DispatchDetail, type DispatchLine } from '../lib/commerce'
import { placeText, shortage } from '../lib/dispatchGuide'
import { uuid } from '../lib/uuid'
import { useSession } from '../session/session-context'
import { Notice } from './ui'

// What the warehouse worker still has to take for each line of a dispatch,
// as a checklist with the place of each thing (user, 16/12/2026: «hazlo
// mucho más claro»). In the order the system assigned it: loose profiles
// with chip, bundles with chip (read with the gun, or open one) and, last,
// stock WITHOUT chip (docs/inventario-sin-chip.md), counted by hand.

const plural = (count: number, one: string, many: string) => `${count.toLocaleString('es-CO')} ${count === 1 ? one : many}`

export function DispatchLineGuide({
  dispatch,
  line,
  executor,
  edits,
  busy: parentBusy,
  onEdit,
  onSetPick,
  onChanged,
}: {
  dispatch: DispatchDetail
  line: DispatchLine
  executor: boolean
  edits: Record<string, string>
  busy: boolean
  onEdit: (bundleId: string, value: string | null) => void
  onSetPick: (bundleId: string, quantity: number) => void
  onChanged: () => void
}) {
  const { request } = useSession()
  const enc = encodeURIComponent
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [opening, setOpening] = useState<string | null>(null)
  const [fixing, setFixing] = useState(false)
  // One key per intended opening; kept while the outcome is unknown.
  const openKey = useRef<{ bundleId: string; key: string } | null>(null)
  const open = dispatch.status === 'OPEN'
  const colour = line.finishDescription ?? line.finishCode
  const restriction = restrictionText(line.origin, line.supplierRequired)
  const missing = shortage(line)
  const toTake = line.loose.items.filter((item) => item.toTake > 0)
  const done = line.pending === 0
  const percent = line.authorised > 0 ? Math.round((line.prepared / line.authorised) * 100) : 0

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true)
    setError(null)
    try {
      await action()
      onChanged()
    } catch (err) {
      setError(describeError(err))
      // The assignment changed or the answer is unknown: show the current state.
      if (err instanceof ApiError && (err.status === 409 || err.status === 0 || err.status >= 500)) onChanged()
    } finally {
      setBusy(false)
    }
  }

  // «Ya los retiré»: prepares exactly the loose profiles the screen showed.
  const takeLoose = () =>
    run(() => request(`/dispatches/${enc(dispatch.id)}/loose/prepare`, { method: 'POST', body: { lines: [{ dispatchLineId: line.id, quantity: line.loose.assigned }] } }))

  const openBundle = (bundleId: string) =>
    run(async () => {
      if (openKey.current?.bundleId !== bundleId) openKey.current = { bundleId, key: uuid() }
      try {
        await request(`/inventory/bundles/${enc(bundleId)}/open`, { method: 'POST', body: { operationKey: openKey.current.key } })
      } catch (err) {
        // Already opened (by us or someone else): continue with the loose profiles.
        if (!(err instanceof ApiError && err.status === 409 && /ya fue abierto/.test(describeError(err)))) throw err
      }
      openKey.current = null
      setOpening(null)
      await request(`/dispatches/${enc(dispatch.id)}/loose/refresh`, { method: 'POST' })
    })

  const looseTotal = toTake.reduce((sum, item) => sum + item.toTake, 0)

  return (
    <section className={`card guide-line${done ? ' guide-done' : ''}`} aria-label={`Renglón ${line.lineNo}`}>
      <header className="guide-head">
        <div>
          <p className="guide-material">
            {line.referenceCode} · {colour}
          </p>
          <p className="guide-sub">
            {line.referenceDescription ?? ''}
            {/* Nacional or China only when the line requires it (older lines). */}
            {restriction ? (
              <>
                {line.referenceDescription ? ' · ' : ''}
                <span className={`badge ${line.origin === 'CHINA' ? 'badge-china' : line.origin ? 'badge-national' : 'badge-muted'}`}>{restriction}</span>
              </>
            ) : null}
          </p>
        </div>
        <div className={`guide-status${done ? ' ok' : ''}`}>
          {dispatch.status === 'CANCELLED' ? 'SIN SALIDA' : done ? '✓ LISTO' : `FALTAN ${line.pending}`}
          <small>{line.prepared} de {line.authorised} perfiles</small>
        </div>
      </header>
      <div className="guide-bar" role="progressbar" aria-valuemin={0} aria-valuemax={line.authorised} aria-valuenow={line.prepared}>
        <span style={{ width: `${percent}%` }} />
      </div>

      {open && !done ? (
        <ol className="guide-tasks">
          {toTake.map((item) => (
            <li key={item.bundleId} className={item.chipless ? 'task-chipless' : 'task-loose'}>
              <span className="task-icon" aria-hidden="true">{item.chipless ? '🏷' : '🖐'}</span>
              <div className="task-body">
                <strong>
                  Retira {plural(item.toTake, 'perfil', 'perfiles')} {item.chipless ? 'SIN CHIP' : 'SUELTOS'}
                </strong>
                <span className="task-place">{placeText(item.location, item.aisle, item.rack)}</span>
                <small>{item.chipless ? `Cuéntalos a mano, no tienen chip · ${item.code}` : `De un paquete ya abierto · ${item.code}`}</small>
              </div>
            </li>
          ))}
          {toTake.length > 0 && executor ? (
            <li className="task-action">
              <button type="button" className="button guide-take" disabled={busy || parentBusy} onClick={() => void takeLoose()}>
                {busy ? 'Registrando…' : `Ya los retiré (${plural(looseTotal, 'perfil', 'perfiles')})`}
              </button>
            </li>
          ) : null}
          {line.suggested.map((s) => (
            <li key={s.bundleId} className={s.needsOpening ? 'task-open' : 'task-read'}>
              <div className="task-body">
                <strong>
                  {s.needsOpening
                    ? `Abre el paquete de ${s.bundleQuantity} y saca ${s.quantity}`
                    : `Lee con la pistola el paquete de ${plural(s.bundleQuantity, 'perfil', 'perfiles')}`}
                </strong>
                <span className="task-place">{placeText(s.location, s.aisle, s.rack)}</span>
                <small>
                  Chip <span className="mono">{s.epc}</span>
                  {s.needsOpening ? ` · quedan ${s.bundleQuantity - s.quantity} sueltos en su lugar` : ''}
                </small>
                {executor && s.needsOpening ? (
                  opening === s.bundleId ? (
                    <span className="actions">
                      <button type="button" className="button" disabled={busy} onClick={() => void openBundle(s.bundleId)}>
                        {busy ? 'Abriendo…' : `Confirmar: abrir paquete de ${s.bundleQuantity}`}
                      </button>
                      <button type="button" className="text-button" disabled={busy} onClick={() => setOpening(null)}>Volver</button>
                    </span>
                  ) : (
                    <span className="actions">
                      <button type="button" className="button button-secondary" disabled={busy} onClick={() => setOpening(s.bundleId)}>Abrir paquete</button>
                    </span>
                  )
                ) : null}
              </div>
            </li>
          ))}
          {missing > 0 ? (
            <li className="task-missing">
              <span className="task-icon" aria-hidden="true">⚠️</span>
              <div className="task-body">
                <strong>Faltan {plural(missing, 'perfil', 'perfiles')} sin material asignado</strong>
                <small>No hay más de este material libre en la {leavesFrom(dispatch.inventoryLocation)}. Avisa a ventas o a administración.</small>
              </div>
            </li>
          ) : null}
        </ol>
      ) : null}

      {line.picks.length > 0 ? (
        <div className="guide-picked">
          <div className="guide-picked-head">
            <strong>Ya preparado</strong>
            {open && executor ? (
              <button type="button" className="text-button" onClick={() => setFixing(!fixing)}>
                {fixing ? 'Listo' : 'Corregir cantidades'}
              </button>
            ) : null}
          </div>
          <ul className="guide-picked-list">
            {line.picks.map((pick) => (
              <li key={pick.bundleId}>
                <span className="task-icon" aria-hidden="true">✓</span>
                <span className="task-body">
                  <strong>
                    {plural(pick.quantity, 'perfil', 'perfiles')} {pick.chipless ? 'sin chip' : pick.loose ? 'sueltos' : 'del paquete leído'}
                  </strong>
                  <small>
                    {placeText(pick.location, pick.aisle, pick.rack)} · <span className="mono">{pick.epc}</span>
                    {!pick.loose ? ` · paquete de ${pick.bundleQuantity}` : ''}
                  </small>
                </span>
                {fixing && open && executor ? (
                  <span className="pick-qty">
                    <input
                      type="number"
                      min={0}
                      max={pick.bundleQuantity}
                      aria-label={`Perfiles de ${pick.epc}`}
                      value={edits[pick.bundleId] ?? String(pick.quantity)}
                      onChange={(e) => onEdit(pick.bundleId, e.target.value === String(pick.quantity) ? null : e.target.value)}
                    />
                    {edits[pick.bundleId] !== undefined ? (
                      <button type="button" className="text-button" disabled={parentBusy} onClick={() => onSetPick(pick.bundleId, Number(edits[pick.bundleId]))}>Aplicar</button>
                    ) : null}
                    <button type="button" className="text-button danger" disabled={parentBusy} onClick={() => onSetPick(pick.bundleId, 0)}>Quitar</button>
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {error ? <Notice kind="error">{error}</Notice> : null}
    </section>
  )
}
