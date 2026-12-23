import { useState, type FormEvent } from 'react'
import { aisleLabel, UNLOCATED } from '../lib/format'
import type { MaterialRequestLine } from '../lib/materialRequests'
import { IconScan } from './icons'
import { Field } from './ui'

const plural = (count: number, one: string, many: string) => `${count.toLocaleString('es-CO')} ${count === 1 ? one : many}`

// «Pasillo 3 · Burro 7», «Almacén» (aisle 0, one burro) or nothing.
function placeOf(aisle: number | null, rack: number | null) {
  if (aisle === null) return ''
  return aisle === UNLOCATED || rack === null ? aisleLabel(aisle) : `${aisleLabel(aisle)} · Burro ${rack}`
}

// One line of a material request, like a dispatch card (user, 18/12/2026):
// its assigned whole bundles in the order Referencia · Color · Pasillo · Burro,
// and its own chip field. They are a suggestion: another free closed bundle of
// the same material serves; anything else only warns.
export function RequestLineCard({
  line,
  preparing,
  busy,
  onRead,
  onUnread,
  onRemoveLine,
}: {
  line: MaterialRequestLine
  preparing: boolean
  busy: boolean
  onRead: (epc: string) => Promise<{ ok: boolean; text: string }>
  onUnread: (bundleId: string) => void
  // Takes out a line without closed bundles in the warehouse (the material
  // is in bundles without chip).
  onRemoveLine: (note: string) => Promise<{ ok: boolean; text: string }>
}) {
  const [chip, setChip] = useState('')
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null)
  const [removing, setRemoving] = useState<string | null>(null)
  const colour = line.finishDescription ?? line.finishCode
  const total = line.bundles.length
  const read = line.bundles.filter((bundle) => bundle.read).length
  const done = total > 0 && read === total && line.unassigned === 0

  const removed = line.removedLine !== null
  // Only when the card says there are no closed bundles in the warehouse
  // (user, 18/12/2026): never over a suggested bundle.
  const removable = preparing && !removed && total === 0 && line.unassigned > 0

  const removeLine = async () => {
    if (removing === null) return
    const answer = await onRemoveLine(removing.trim())
    setResult(answer)
    if (answer.ok) setRemoving(null)
  }

  const percent = total === 0 ? 0 : Math.round((read / total) * 100)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const epc = chip.trim().toUpperCase()
    if (!epc) return
    const answer = await onRead(epc)
    setResult(answer)
    // Always empty: with the reader as a keyboard the next chip would be
    // appended to the one that did not match.
    setChip('')
  }

  return (
    <section className={`card guide-line${done ? ' guide-done' : ''}${removed ? ' guide-removed' : ''}`} aria-label={`Renglón ${line.lineNo}`}>
      <header className="guide-head">
        <div>
          <p className="guide-material">
            {line.referenceCode} · {colour}
          </p>
          <p className="guide-sub">
            Renglón {line.lineNo} · pedidas <strong>{plural(line.requested, 'tira', 'tiras')}</strong>
            {line.referenceDescription ? ` · ${line.referenceDescription}` : ''}
            {line.supplierName ? ` · ${line.supplierName}` : ''}
          </p>
        </div>
        <div className={`guide-status${done ? ' ok' : ''}`}>
          {removed ? 'QUITADO' : done ? '✓ LISTO' : total === 0 ? 'SIN PAQUETES' : `FALTAN ${plural(total - read, 'PAQUETE', 'PAQUETES')}`}
          <small>
            {read} de {plural(total, 'paquete', 'paquetes')} · {plural(line.assigned, 'tira', 'tiras')}
          </small>
        </div>
      </header>
      <div className="guide-bar" role="progressbar" aria-valuemin={0} aria-label="Lectura" aria-valuemax={100} aria-valuenow={percent}>
        <span style={{ width: `${percent}%` }} />
      </div>

      {line.removedLine ? (
        <p className="request-line-missing">
          Renglón quitado: no había paquetes cerrados con chip, el material está en paquetes sin chip{line.removedLine.by ? ` (${line.removedLine.by})` : ''}
          {line.removedLine.note ? ` · «${line.removedLine.note}»` : ''}. Se avisó para revisarlo.
        </p>
      ) : null}

      {line.unassigned > 0 ? (
        <p className="request-line-missing">
          ⚠️ No hay paquetes cerrados en la bodega para {plural(line.unassigned, 'tira', 'tiras')} de este renglón.
        </p>
      ) : null}

      {removable ? (
        removing === null ? (
          <div className="actions request-line-remove">
            <button type="button" className="button button-secondary" disabled={busy} onClick={() => setRemoving('')}>
              Quitar renglón
            </button>
            <span className="cell-sub">El material está en paquetes sin chip: se quita de la solicitud y se avisa.</span>
          </div>
        ) : (
          <div className="request-incomplete" role="group" aria-label="Quitar renglón">
            <strong>Quitar el renglón {line.lineNo} de la solicitud</strong>
            <p className="cell-sub">No hay paquetes cerrados con chip de este material: está en paquetes sin chip. Se avisa para revisarlo; si no queda ningún renglón, la solicitud se cancela.</p>
            <Field label="Nota (opcional)">
              <input maxLength={300} value={removing} onChange={(e) => setRemoving(e.target.value)} />
            </Field>
            <div className="actions">
              <button type="button" className="button button-danger" disabled={busy} onClick={() => void removeLine()}>
                Quitar renglón y avisar
              </button>
              <button type="button" className="button button-secondary" disabled={busy} onClick={() => setRemoving(null)}>
                Volver
              </button>
            </div>
          </div>
        )
      ) : null}

      <ol className="guide-tasks">
        {line.bundles.map((bundle) => (
          <li key={bundle.bundleId} className={bundle.read ? 'task-done' : 'task-read'}>
            <span className="task-icon" aria-hidden="true">{bundle.read ? '✓' : '📦'}</span>
            <div className="task-body">
              <strong>
                {line.referenceCode} · {colour}
                {placeOf(bundle.aisle, bundle.rack) ? ` · ${placeOf(bundle.aisle, bundle.rack)}` : ''}
              </strong>
              <small>
                {bundle.read ? 'Paquete completo' : 'Paquete sugerido'}: {plural(bundle.quantity, 'perfil', 'perfiles')} · Chip <span className="mono">{bundle.epc}</span>
                {bundle.read ? ' · leído' : ''}
              </small>
            </div>
            {preparing && bundle.read ? (
              <button type="button" className="text-button danger" disabled={busy} onClick={() => onUnread(bundle.bundleId)}>
                Quitar lectura
              </button>
            ) : null}
          </li>
        ))}
      </ol>

      {preparing && read < total ? (
        <p className="field-hint">Puedes leer otro paquete cerrado de {line.referenceCode} · {colour} que esté libre.</p>
      ) : null}

      {line.removed.length > 0 ? (
        <ul className="request-removed">
          {line.removed.map((item) => (
            <li key={item.epc + item.reportedAt}>
              Quitado por incompleto: <span className="mono">{item.epc}</span> · el sistema tenía {item.systemQuantity}, bodega contó {item.countedQuantity}
              {item.note ? ` · «${item.note}»` : ''} · {item.reviewed ? 'revisado' : 'pendiente de revisión'}
            </li>
          ))}
        </ul>
      ) : null}

      {preparing && read < total ? (
        <form className="transfer-add request-line-read" onSubmit={(e) => void submit(e)}>
          <Field label="Leer chip" hint="Pistola en modo teclado, o escribe el código y Enter.">
            <span className="input-wrap">
              <IconScan />
              <input
                id={`request-chip-${line.id}`}
                className="mono"
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                placeholder="E2801160…"
                value={chip}
                // Never disabled: it keeps the focus for the next chip of the reader.
                onChange={(e) => setChip(e.target.value.toUpperCase())}
              />
            </span>
          </Field>
          <button type="submit" className="button button-secondary" disabled={busy || !chip.trim()}>Leer</button>
        </form>
      ) : null}
      {result ? <p className={result.ok ? 'request-line-ok' : 'request-line-error'} role={result.ok ? 'status' : 'alert'}>{result.text}</p> : null}
    </section>
  )
}
