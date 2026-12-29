import { useRef, useState } from 'react'
import { ApiError, describeError } from '../api/client'
import { lineMaterial } from '../lib/format'
import { leavesFrom, restrictionText, type DispatchDetail, type DispatchLine } from '../lib/commerce'
import { placeText, shortage } from '../lib/dispatchGuide'
import { uuid } from '../lib/uuid'
import { useSession } from '../session/session-context'
import { Notice } from './ui'

// What the warehouse worker still has to take for each line of a dispatch,
// as a checklist with the place of each thing (user, 16/12/2026: «hazlo
// mucho más claro»). In the order the system assigned it: loose profiles
// with chip, bundles with chip (read with the gun, or open one) and, last,
// stock WITHOUT chip (docs/bitacora.md#inventario-sin-chip), counted by hand.

const plural = (count: number, one: string, many: string) => `${count.toLocaleString('es-CO')} ${count === 1 ? one : many}`

export function DispatchLineGuide({
  dispatch,
  line,
  executor,
  edits,
  busy: parentBusy,
  onEdit,
  onPieceEdit,
  onSetPick,
  onChanged,
}: {
  dispatch: DispatchDetail
  line: DispatchLine
  executor: boolean
  edits: Record<string, string>
  busy: boolean
  onPieceEdit: (editing: boolean) => void
  // `edits`: by bundle within this line (a bundle may cover several lines).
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
  // «No están todos»: which loose profiles and how many were found.
  const [lost, setLost] = useState<{ bundleId: string; found: string } | null>(null)
  const openKey = useRef<{ bundleId: string; key: string } | null>(null)
  const open = dispatch.status === 'OPEN'
  const colour = line.finishDescription ?? line.finishCode
  const restriction = restrictionText(line.origin, line.supplierRequired)
  const missing = shortage(line)
  const toTake = line.loose.items.filter((item) => item.toTake > 0)
  const [draft, setDraft] = useState<string | null>(null)
  const pieces = line.pieces
  const piecesUndecided = pieces?.offcut === null && open
  // First check the store's loose profiles without inventory (17/12/2026).
  const unchecked = open && line.untracked.asked && line.untracked.quantity === null
  const undecided = piecesUndecided || unchecked
  const untracked = line.untracked.quantity ?? 0
  const room = line.authorised - (pieces?.offcut ?? 0)
  const fromStock = room - untracked
  const done = !undecided && line.pending === 0
  const [looseDraft, setLooseDraft] = useState<string | null>(null)
  const looseValid = looseDraft !== null && /^\d+$/.test(looseDraft) && Number(looseDraft) <= room
  const editLoose = (value: string | null) => {
    setLooseDraft(value)
    onPieceEdit(value !== null)
    setOpening(null)
  }
  const saveLoose = (quantity: number) =>
    run(async () => {
      await request(`/dispatches/${enc(dispatch.id)}/lines/${enc(line.id)}/untracked`, { method: 'POST', body: { quantity } })
      editLoose(null)
    })
  const percent = fromStock ? Math.round((line.prepared / fromStock) * 100) : 100
  const valid = draft !== null && /^\d+$/.test(draft) && Number(draft) <= line.authorised
  const editSplit = (value: string | null) => {
    setDraft(value)
    onPieceEdit(value !== null)
    setOpening(null)
  }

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

  const reportMissing = (bundleId: string, expected: number, found: number) =>
    run(async () => {
      await request(`/dispatches/${enc(dispatch.id)}/loose/missing`, { method: 'POST', body: { dispatchLineId: line.id, bundleId, expected, found } })
      setLost(null)
    })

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
            {lineMaterial(line)} · {colour}
          </p>
          <p className="guide-sub">
            {line.accessory ? '' : (line.referenceDescription ?? '')}
            {/* Nacional or China only when the line requires it (older lines). */}
            {restriction ? (
              <>
                {line.referenceDescription && !line.accessory ? ' · ' : ''}
                <span className={`badge ${line.origin === 'CHINA' ? 'badge-china' : line.origin ? 'badge-national' : 'badge-muted'}`}>{restriction}</span>
              </>
            ) : null}
          </p>
        </div>
        <div className={`guide-status${done ? ' ok' : ''}`}>
          {dispatch.status === 'CANCELLED' ? 'SIN SALIDA' : piecesUndecided ? 'FALTA DECIDIR' : unchecked ? 'REVISA EL ALMACÉN' : done ? '✓ LISTO' : `FALTAN ${line.pending}`}
          {!undecided && fromStock > 0 ? <small>{line.prepared} de {fromStock} perfiles</small> : null}
        </div>
      </header>
      <div className="guide-bar" role="progressbar" aria-valuemin={0} aria-label="Preparación" aria-valuemax={100} aria-valuenow={percent}>
        <span style={{ width: `${percent}%` }} />
      </div>

      {pieces ? (
        <div className="guide-pieces">
          <strong>{plural(pieces.total, 'pieza', 'piezas')} de {Number(pieces.lengthMeters).toFixed(2).replace('.', ',')} m</strong>
          {pieces.decided ? <span>{room} de tira · {pieces.offcut} de retal</span> : null}
          {executor && open && (piecesUndecided || draft !== null) ? (
            <>
              <strong>¿De dónde las sacas?</strong>
              <small>De tira: un perfil entero por pieza, de paquete o suelto. De retal: no descuenta inventario.</small>
              <label>De retal
                <input type="text" inputMode="numeric" value={draft ?? ''} placeholder={`0 a ${pieces.total}`}
                  disabled={busy || parentBusy} onChange={(e) => editSplit(e.target.value)} />
              </label>
              <span aria-live="polite">{valid ? `De tira: ${pieces.total - Number(draft)}` : `Indica un entero entre 0 y ${pieces.total}. Si todo sale de tira, escribe 0.`}</span>
              <div className="actions">
                <button type="button" className="button" disabled={busy || parentBusy || !valid}
                  onClick={() => void run(async () => {
                    await request(`/dispatches/${enc(dispatch.id)}/lines/${enc(line.id)}/pieces`, { method: 'POST', body: { offcut: Number(draft) } })
                    editSplit(null)
                  })}>Guardar distribución</button>
                {pieces.decided ? <button type="button" className="text-button" disabled={busy} onClick={() => { editSplit(null); setError(null) }}>Volver</button> : null}
              </div>
            </>
          ) : open && executor ? (
            <button type="button" className="text-button" disabled={busy || parentBusy} onClick={() => editSplit(String(pieces.offcut))}>Cambiar distribución</button>
          ) : null}
        </div>
      ) : null}

      {/* Also when the question was turned off after answering: the answer still counts. */}
      {(line.untracked.asked || line.untracked.quantity !== null) && !piecesUndecided && (unchecked || untracked > 0 || looseDraft !== null || open) ? (
        <div className="guide-pieces">
          {executor && open && (unchecked || looseDraft !== null) ? (
            <>
              <strong>🔎 Revisa primero el almacén</strong>
              <small>
                ¿Cuántos perfiles sueltos <strong>sin inventariar</strong> de {line.referenceCode} · {colour} tomaste? Son los sueltos de antes del
                sistema: se entregan al cliente, pero no suman ni descuentan inventario. Si no hay, escribe 0.
              </small>
              <label>Sueltos sin inventariar
                <input type="text" inputMode="numeric" value={looseDraft ?? ''} placeholder={`0 a ${room}`}
                  disabled={busy || parentBusy} onChange={(e) => editLoose(e.target.value)} />
              </label>
              <span aria-live="polite">{looseValid ? `Del inventario: ${room - Number(looseDraft)}` : `Indica un entero entre 0 y ${room}.`}</span>
              <div className="actions">
                <button type="button" className="button" disabled={busy || parentBusy || !looseValid} onClick={() => void saveLoose(Number(looseDraft))}>Guardar</button>
                {unchecked && looseDraft === null ? (
                  <button type="button" className="button button-secondary" disabled={busy || parentBusy} onClick={() => void saveLoose(0)}>No hay sueltos (0)</button>
                ) : null}
                {!unchecked ? <button type="button" className="text-button" disabled={busy} onClick={() => { editLoose(null); setError(null) }}>Volver</button> : null}
              </div>
            </>
          ) : !unchecked ? (
            <>
              <span>Sueltos sin inventariar del almacén: <strong>{untracked}</strong>{untracked > 0 ? ` · del inventario: ${fromStock}` : ''}</span>
              {open && executor ? <button type="button" className="text-button" disabled={busy || parentBusy} onClick={() => editLoose(String(untracked))}>Cambiar</button> : null}
            </>
          ) : (
            <span>Falta que bodega revise los sueltos sin inventariar del almacén.</span>
          )}
        </div>
      ) : null}

      {open && !done && !undecided && draft === null && looseDraft === null ? (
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
                {executor ? (
                  lost?.bundleId === item.bundleId ? (
                    <>
                      <label>¿Cuántos encontraste?
                        <input type="text" inputMode="numeric" value={lost.found} placeholder={`0 a ${item.toTake - 1}`} disabled={busy || parentBusy}
                          onChange={(e) => setLost({ bundleId: item.bundleId, found: e.target.value })} />
                      </label>
                      <small>Lo que falte sale de otro material, y le llega una tarea a quien revisa el inventario para contarlos.</small>
                      <span className="actions">
                        <button type="button" className="button" disabled={busy || parentBusy || !/^\d+$/.test(lost.found) || Number(lost.found) >= item.toTake}
                          onClick={() => void reportMissing(item.bundleId, item.toTake, Number(lost.found))}>Usar otro material</button>
                        <button type="button" className="text-button" disabled={busy} onClick={() => setLost(null)}>Volver</button>
                      </span>
                    </>
                  ) : (
                    <span className="actions">
                      <button type="button" className="text-button" disabled={busy || parentBusy} onClick={() => setLost({ bundleId: item.bundleId, found: '' })}>No están todos</button>
                    </span>
                  )
                ) : null}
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
          {line.more.map((item) => (
            <li key={`more-${item.bundleId}`} className="task-read">
              <div className="task-body">
                <strong>Saca {plural(item.quantity, 'perfil más', 'perfiles más')} del paquete que ya leíste</strong>
                <span className="task-place">{placeText(item.location, item.aisle, item.rack)}</span>
                <small>Chip <span className="mono">{item.epc}</span> · ya van {item.prepared}</small>
                {executor ? (
                  <span className="actions">
                    <button type="button" className="button button-secondary" disabled={busy || parentBusy} onClick={() => onSetPick(item.bundleId, item.prepared + item.quantity)}>
                      Ya saqué {plural(item.quantity, 'más', 'más')}
                    </button>
                  </span>
                ) : null}
              </div>
            </li>
          ))}
          {line.suggested.map((s) => (
            <li key={s.bundleId} className={s.needsOpening ? 'task-open' : 'task-read'}>
              <div className="task-body">
                <strong>
                  {s.needsOpening
                    ? `Sugerido: abre el paquete de ${s.bundleQuantity} y saca ${s.quantity}`
                    : `Paquete sugerido: ${plural(s.bundleQuantity, 'perfil', 'perfiles')}`}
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
          {/* The chip is only a suggestion (user, 23/12/2026): the bundle at hand serves. */}
          {executor && line.suggested.length > 0 ? (
            <li className="task-any">
              <small>
                Puedes leer otro paquete disponible de {lineMaterial(line)} · {colour}
                {restriction ? ` (${restriction})` : ''}, en cualquier orden.
              </small>
            </li>
          ) : null}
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
