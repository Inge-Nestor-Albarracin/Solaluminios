import { useMemo, useRef, useState } from 'react'
import { ApiError, describeError } from '../api/client'
import type { Bundle } from '../api/types'
import { chipArrival, chipComplete, type DecodedEpc } from '../lib/epc'
import { EMPTY_LOCATION, isStore, placePayload, placeReady, type LocationValue } from '../lib/forms'
import { uuid } from '../lib/uuid'
import { useUnsavedWork } from '../pwa/workGuard'
import { useSession } from '../session/session-context'
import type { Navigate } from '../views/navigation'
import { LocationSelectors } from './LocationSelectors'
import { Notice } from './ui'

// Chips sent per save (API limit): larger batches go in parts, each with its key.
const PART = 200

const TYPES = [
  { id: 'INITIAL_STOCK', label: 'Inventario inicial', hint: 'Lo que ya estaba en bodega' },
  { id: 'ENTRY', label: 'Entrada nueva', hint: 'Material que acaba de llegar' },
] as const
type RegistrationType = (typeof TYPES)[number]['id']

export interface UnregisteredChip {
  epc: string
  decoded: DecodedEpc | null | undefined
}

interface SaveResult {
  replayed: boolean
  count: number
  bundles: Bundle[]
  alreadyRegistered: { epc: string; bundle: Bundle }[]
  rejected: { epc: string; reason: string }[]
}

// Why the screen already knows a chip cannot be registered by itself (the
// API checks it again, with more: inactive references, China
// pre-registrations, future arrivals).
function problem(chip: UnregisteredChip): string | null {
  if (!chip.decoded) return 'No es un chip serializado (de fábrica o mal grabado): regístralo a mano'
  if (chip.decoded.problems.length > 0) return chip.decoded.problems.join('; ')
  if (!chipComplete(chip.decoded)) return 'El chip no está completo'
  if (chip.decoded.origin !== 'CHINA') return 'Material nacional: regístralo a mano para elegir el proveedor'
  return null
}

// Batch of serialized chips placed in one aisle and rack (burro 1 to 12)
// (docs/bitacora.md#chips-serializados): read with the handheld (same reader
// and read distance as the bulk read), choose the place and the type once,
// save. Each chip says the rest.
export function SerialBatchPanel({
  chips,
  locked,
  navigate,
  onSaved,
}: {
  chips: UnregisteredChip[]
  // Reading in progress: wait before saving.
  locked: boolean
  navigate: Navigate
  // The chips now registered (saved or found already registered).
  onSaved: (bundles: Bundle[]) => void
}) {
  const { request } = useSession()
  const [location, setLocation] = useState<LocationValue>(EMPTY_LOCATION)
  const [description, setDescription] = useState('')
  const [type, setType] = useState<RegistrationType | ''>('')
  // The chips are of material loaded WITHOUT chip in this warehouse
  // (docs/bitacora.md#inventario-sin-chip): its profiles pass to the chip bundles.
  const [fromChipless, setFromChipless] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const [rejected, setRejected] = useState<Map<string, string>>(new Map())
  // Key of each part until it is saved (a retry after a lost answer replays it).
  const keys = useRef(new Map<string, string>())

  const ready = useMemo(() => chips.filter((chip) => !problem(chip) && !rejected.has(chip.epc)), [chips, rejected])
  const withProblem = useMemo(
    () => chips.map((chip) => ({ chip, reason: rejected.get(chip.epc) ?? problem(chip) })).filter((item): item is { chip: UnregisteredChip; reason: string } => item.reason !== null),
    [chips, rejected],
  )
  // «T094 · Negro pintura»: packages and profiles per reference and colour.
  const groups = useMemo(() => {
    const map = new Map<string, { label: string; arrival: string; bundles: number; profiles: number }>()
    for (const { decoded } of ready) {
      if (!chipComplete(decoded ?? null)) continue
      const d = decoded!
      const key = `${d.reference!.id}|${d.finish!.id}`
      const group = map.get(key) ?? { label: `${d.reference!.code} · ${d.finish!.description ?? d.finish!.code}`, arrival: chipArrival(d.serial.arrival), bundles: 0, profiles: 0 }
      group.bundles += 1
      group.profiles += d.serial.quantity
      map.set(key, group)
    }
    return [...map.values()].sort((a, b) => b.bundles - a.bundles)
  }, [ready])
  const profiles = groups.reduce((sum, group) => sum + group.profiles, 0)

  useUnsavedWork(ready.length > 0 && (location.inventoryLocationId || type) ? 'Tanda de chips sin registrar' : null)

  const blocker = !placeReady(location)
    ? 'elige la bodega y el pasillo (o un almacén)'
    : !isStore(location) && !location.rackId
      ? 'elige el burro'
      : !type ? 'elige si es inventario inicial o entrada nueva' : locked ? 'detén la lectura' : null

  const save = async () => {
    if (busy || blocker || ready.length === 0) return
    setBusy(true)
    setError(null)
    setDone(null)
    const epcs = ready.map((chip) => chip.epc)
    const saved: Bundle[] = []
    const found: Bundle[] = []
    const refused = new Map(rejected)
    try {
      for (let start = 0; start < epcs.length; start += PART) {
        const part = epcs.slice(start, start + PART)
        const id = `${placePayload(location).inventoryLocationId}|${location.aisleId}|${location.rackId}|${type}|${fromChipless}|${part.join(',')}`
        const key = keys.current.get(id) ?? uuid()
        keys.current.set(id, key)
        try {
          const { data } = await request<SaveResult>('/inventory/bundles/serialized-batch', {
            method: 'POST',
            body: { operationKey: key, ...placePayload(location), ...(!isStore(location) && location.rackId ? { rackId: location.rackId } : {}), registrationType: type, ...(fromChipless ? { fromChipless: true } : {}), epcs: part },
          })
          keys.current.delete(id)
          saved.push(...data.bundles)
          found.push(...data.alreadyRegistered.map((item) => item.bundle))
          for (const item of data.rejected) refused.set(item.epc, item.reason)
        } catch (err) {
          // Only a lost answer keeps the key (the retry replays the saved part).
          if (!(err instanceof ApiError && (err.status === 0 || err.status >= 500))) keys.current.delete(id)
          throw err
        }
      }
    } catch (err) {
      setError(`${saved.length > 0 ? `Se guardaron ${saved.length} paquetes; el resto no: ` : ''}${describeError(err)}`)
    } finally {
      setRejected(refused)
      if (saved.length + found.length > 0) onSaved([...saved, ...found])
      if (saved.length > 0 || refused.size > rejected.size) {
        const left = refused.size
        setDone(
          `Se registraron ${saved.length} ${saved.length === 1 ? 'paquete' : 'paquetes'} en ${description || 'el pasillo y burro elegidos'}.` +
            (found.length > 0 ? ` ${found.length} ya estaban registrados.` : '') +
            (left > 0 ? ` ${left} quedaron sin registrar (abajo, con su motivo).` : ''),
        )
      }
      setBusy(false)
    }
  }

  if (chips.length === 0 && !done) return null

  return (
    <section className="card serial-batch" aria-label="Registrar tanda en pasillo">
      <h2 className="subtitle">Registrar tanda en pasillo</h2>
      <p className="field-hint">
        Para los chips serializados sin registrar: cada chip ya dice referencia, color, origen, perfiles y mes de llegada. Elige el pasillo, el burro y el tipo una vez
        y guarda. Los que ya están registrados no se tocan.
      </p>
      <h3 className="serial-batch-step">¿Dónde quedan?</h3>
      <div className="form-grid">
        <LocationSelectors mode="form" value={location} disabled={busy} onChange={setLocation} onDescribe={setDescription} labels={{ location: 'Bodega o almacén', aisle: 'Pasillo', rack: 'Burro' }} racks />
      </div>
      <h3 className="serial-batch-step" id="serial-batch-type">¿Qué es?</h3>
      <div className="choice-options" role="radiogroup" aria-labelledby="serial-batch-type">
        {TYPES.map((option) => (
          <button
            key={option.id}
            type="button"
            role="radio"
            aria-checked={type === option.id}
            className={`range-option${type === option.id ? ' selected' : ''}`}
            disabled={busy}
            onClick={() => setType(option.id)}
          >
            <strong>{option.label}</strong>
            <small>{option.hint}</small>
          </button>
        ))}
      </div>
      <label className="check">
        <input type="checkbox" checked={fromChipless} disabled={busy} onChange={(e) => setFromChipless(e.target.checked)} /> Viene del inventario sin chip de esta
        bodega
      </label>
      <p className="field-hint">
        Márcalo si estos perfiles ya estaban cargados sin chip: pasan al paquete con chip y se descuentan del inventario sin chip, sin
        contarse dos veces. Si no alcanzan los perfiles libres sin chip de ese material, no se guarda nada y se avisa.
      </p>

      {groups.length > 0 ? <h3 className="serial-batch-step">Listos para registrar</h3> : null}
      {groups.length > 0 ? (
        <ul className="doc-list serial-batch-groups">
          {groups.map((group) => (
            <li key={group.label}>
              <div className="doc-row">
                <span className="doc-main">
                  <strong>{group.label}</strong>
                  <small>{group.arrival}</small>
                </span>
                <span className="doc-side">
                  <strong>{group.bundles}</strong> {group.bundles === 1 ? 'paquete' : 'paquetes'}
                  <small>{group.profiles.toLocaleString('es-CO')} perfiles</small>
                </span>
              </div>
            </li>
          ))}
        </ul>
      ) : null}

      {done ? <Notice kind="success">{done}</Notice> : null}
      {error ? <Notice kind="error">{error}</Notice> : null}
      {ready.length > 0 ? (
        <div className="actions">
          <button type="button" className="button" disabled={busy || blocker !== null} onClick={() => void save()}>
            {busy ? 'Guardando…' : `Registrar ${ready.length} ${ready.length === 1 ? 'paquete' : 'paquetes'} (${profiles.toLocaleString('es-CO')} perfiles)`}
          </button>
          {blocker && !busy ? <span className="cell-sub save-blocker">Para guardar: {blocker}</span> : null}
        </div>
      ) : null}

      {withProblem.length > 0 ? (
        <details className="serial-batch-problems" open={withProblem.length <= 10}>
          <summary>
            {withProblem.length} {withProblem.length === 1 ? 'chip no se registra solo' : 'chips no se registran solos'}
          </summary>
          <ul className="doc-list">
            {withProblem.map(({ chip, reason }) => (
              <li key={chip.epc}>
                <div className="doc-row">
                  <span className="doc-main">
                    <strong className="mono">{chip.epc}</strong>
                    <small>{reason}</small>
                  </span>
                  <span className="doc-side">
                    <button type="button" className="text-button" onClick={() => navigate({ name: 'register', epc: chip.epc, chip: chip.decoded ?? null })}>
                      Registrar a mano
                    </button>
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  )
}
