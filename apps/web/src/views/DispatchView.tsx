import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { ApiError, describeError } from '../api/client'
import { FixedReaderPanel } from '../components/FixedReaderPanel'
import { ReadRange } from '../components/ReadRange'
import { IconScan } from '../components/icons'
import { DispatchComments } from '../components/DispatchComments'
import { DispatchLineGuide } from '../components/DispatchLineGuide'
import { Field, Loading, Notice, PageHeader } from '../components/ui'
import type { TagRead } from '../lib/chafon'
import { DISPATCH_STATUS_LABEL, leavesFrom, type DispatchDetail } from '../lib/commerce'
import { pendingWork } from '../lib/dispatchGuide'
import { formatDateTime } from '../lib/format'
import { SHORT_RANGE, useChafonReader } from '../lib/useChafonReader'
import { useLoad } from '../lib/useLoad'
import { uuid } from '../lib/uuid'
import { useUnsavedWork } from '../pwa/workGuard'
import { operatesAccessories, useSession } from '../session/session-context'
import type { Navigate } from './navigation'

// Dispatch preparation with the handheld (phase 1). Every chip is validated
// by the API against the dispatch: matching bundles are prepared with an
// explicit quantity, mismatches open an incident (on screen + sound + push to
// the assignee and supervisor). Preparing is not dispatching: the stock only
// leaves with «Confirmar salida física».

interface ScanResult {
  result: 'PREPARED' | 'ALREADY_PREPARED' | 'LINE_COMPLETE' | 'INCIDENT' | 'MATCH' | 'OPENED' | 'LOOSE_FIRST'
  epc: string
  message: string
  quantity?: number
}

const RESEND_MS = 4000

function beep() {
  try {
    const AudioContextClass = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AudioContextClass) return
    const context = new AudioContextClass()
    const oscillator = context.createOscillator()
    oscillator.type = 'square'
    oscillator.frequency.value = 520
    oscillator.connect(context.destination)
    oscillator.start()
    oscillator.stop(context.currentTime + 0.35)
    oscillator.onended = () => void context.close()
  } catch {
    // Sound is an extra; the alert is on screen.
  }
}

// `onChanged`: the dispatch task was completed, cancelled or reassigned (the
// pending-tasks badge depends on it).
export function DispatchView({ id, navigate, onChanged }: { id: string; navigate: Navigate; onChanged?: () => void }) {
  const { request, user } = useSession()
  const enc = encodeURIComponent
  const detail = useLoad<DispatchDetail>(`/dispatches/${enc(id)}`)
  const [results, setResults] = useState<ScanResult[]>([])
  const [manual, setManual] = useState('')
  const [sound, setSound] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [editingPieces, setEditingPieces] = useState<Record<string, boolean>>({})
  // The exit under confirmation: what the screen showed when it was opened.
  const [confirming, setConfirming] = useState<string | null>(null)
  const [uncertain, setUncertain] = useState(false)
  const [edits, setEdits] = useState<Record<string, string>>({})
  const [resolving, setResolving] = useState<Record<string, string>>({})
  const confirmKey = useRef<string | null>(null)
  const [manage, setManage] = useState<{ kind: 'cancel' | 'reassign'; reason: string; assigneeId: string } | null>(null)
  // Chips already sent recently: the reader repeats the same tag many times
  // per second; each one is validated once (the API ignores repeats anyway).
  const sentAt = useRef(new Map<string, number>())
  const queue = useRef<string[]>([])
  const draining = useRef(false)
  const data = detail.data
  // Accessory dispatches: Accesorios and «Ventas y accesorios» (the API checks it is theirs).
  const executor = user?.role === 'ADMIN' || user?.role === 'WAREHOUSE' || operatesAccessories(user)
  const manager = user?.role === 'ADMIN' || user?.role === 'SALES' || user?.role === 'ACCESSORIES'
  const open = data?.status === 'OPEN'
  const assignees = useLoad<{ id: string; name: string }[]>(
    manage?.kind === 'reassign' && data ? `/dispatches/eligible-assignees?inventoryLocationId=${enc(data.inventoryLocation.id)}` : null,
  )

  const drain = useCallback(async () => {
    if (draining.current) return
    draining.current = true
    try {
      while (queue.current.length > 0) {
        const epc = queue.current.shift()!
        try {
          const { data: result } = await request<ScanResult>(`/dispatches/${enc(id)}/scan`, { method: 'POST', body: { epc } })
          setResults((current) => [result, ...current].slice(0, 30))
          if (result.result === 'INCIDENT') {
            if (sound) beep()
            navigator.vibrate?.([200, 80, 200])
          }
        } catch (err) {
          setResults((current) => [{ result: 'INCIDENT' as const, epc, message: describeError(err) }, ...current].slice(0, 30))
          sentAt.current.delete(epc)
        }
      }
    } finally {
      draining.current = false
      detail.reload()
    }
  }, [detail, enc, id, request, sound])

  const submitEpc = useCallback(
    (raw: string) => {
      const epc = raw.trim().toUpperCase()
      if (!/^[A-Z0-9]{1,128}$/.test(epc)) return
      const last = sentAt.current.get(epc)
      if (last && Date.now() - last < RESEND_MS) return
      sentAt.current.set(epc, Date.now())
      queue.current.push(epc)
      void drain()
    },
    [drain],
  )

  const onTag = useCallback((tag: TagRead) => submitEpc(tag.epc), [submitEpc])
  const reader = useChafonReader(onTag, SHORT_RANGE)

  useUnsavedWork(
    reader.reading || reader.trigger
      ? 'Lectura RFID de un despacho en curso'
      : reader.status === 'connected'
        ? 'Pistola RFID conectada a un despacho'
        : uncertain
          ? 'Confirmación de despacho con resultado sin verificar'
          : Object.keys(edits).length > 0
            ? 'Cantidades de despacho sin aplicar'
            : null,
  )

  // When its executor opens it, the server applies «loose first» again:
  // loose profiles that appeared since (an opened bundle) replace closed
  // bundles not read yet. Once per dispatch shown.
  const refreshed = useRef(false)
  useEffect(() => {
    if (!open || !executor || refreshed.current) return
    refreshed.current = true
    request(`/dispatches/${enc(id)}/loose/refresh`, { method: 'POST' })
      .then(() => detail.reload())
      .catch(() => undefined) // The detail already shows the current state.
  }, [open, executor, request, enc, id, detail])

  // Refreshes the open dispatch every 20 s while visible (incidents from a
  // portal, reassignments). The stock rules never depend on this screen.
  useEffect(() => {
    if (!open) return
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible' && !draining.current) detail.reload()
    }, 20_000)
    return () => window.clearInterval(timer)
  }, [open, detail])

  const act = async (action: () => Promise<unknown>) => {
    setBusy(true)
    setError(null)
    try {
      await action()
      detail.reload()
    } catch (err) {
      setError(describeError(err))
    } finally {
      setBusy(false)
    }
  }

  // Unsaved quantities by line and bundle: one bundle may cover several lines.
  const editKey = (lineId: string, bundleId: string) => `${lineId}:${bundleId}`
  const setPick = (lineId: string, bundleId: string, quantity: number) =>
    act(async () => {
      await request(`/dispatches/${enc(id)}/picks/${enc(bundleId)}`, { method: 'PATCH', body: { quantity, dispatchLineId: lineId } })
      setEdits((current) => {
        const next = { ...current }
        delete next[editKey(lineId, bundleId)]
        return next
      })
    })

  const confirm = async () => {
    setBusy(true)
    setError(null)
    confirmKey.current ??= uuid()
    try {
      await request(`/dispatches/${enc(id)}/confirm`, { method: 'POST', body: { operationKey: confirmKey.current, ...(confirming ? { exitSignature: confirming } : {}) } })
      confirmKey.current = null
      setUncertain(false)
      setConfirming(null)
      if (reader.status === 'connected') await reader.disconnect()
      detail.reload()
      onChanged?.()
    } catch (err) {
      const status = err instanceof ApiError ? err.status : 0
      const retryable = err instanceof ApiError && (err.data as { retryable?: boolean } | null)?.retryable === true
      if (status === 0 || (status >= 500 && !retryable)) {
        // Unknown outcome: same key for the retry (never applied twice).
        setUncertain(true)
        setError('No se recibió respuesta del servidor: la salida pudo haberse registrado. Pulsa de nuevo «Confirmar salida física»; no se descontará dos veces.')
      } else {
        if (!retryable) {
          confirmKey.current = null
          setConfirming(null)
        }
        setError(describeError(err))
      }
      detail.reload()
    } finally {
      setBusy(false)
    }
  }

  const submitManual = (event: FormEvent) => {
    event.preventDefault()
    for (const code of manual.split(/[\s,;]+/)) submitEpc(code)
    setManual('')
  }

  if (detail.loading && !data) return <Loading />
  if (detail.error && !data) return <Notice kind="error">{detail.error}</Notice>
  if (!data) return null

  const openIncidents = data.incidents.filter((incident) => incident.status === 'OPEN')
  const work = pendingWork(data)
  const stockTotal = data.progress.authorised - work.offcuts - work.untracked
  const remaining = stockTotal - data.progress.prepared
  // Somebody changed what leaves while the confirmation was open (while the
  // result is unknown it stays, to repeat the same confirmation).
  const changed = confirming !== null && !uncertain && confirming !== data.exitSignature
  const editing = data.lines.some((line) => editingPieces[line.id])
  const plural = (count: number, one: string, many: string) => `${count.toLocaleString('es-CO')} ${count === 1 ? one : many}`

  return (
    <>
      <PageHeader
        eyebrow={`Despacho · ${DISPATCH_STATUS_LABEL[data.status]}`}
        title={data.salesOrder.customerName}
        description={`${data.number} · orden ${data.salesOrder.number} · sale de la ${leavesFrom(data.inventoryLocation)} · responsable ${data.assignee.name} · plazo ${formatDateTime(data.dueAt)}`}
        actions={
          <button type="button" className="button button-secondary" onClick={() => navigate({ name: 'dispatches' })}>
            Despachos
          </button>
        }
      />
      {data.progress.overdue ? <Notice kind="warning">Despacho atrasado: sigue pendiente; el plazo vencido no libera reservas ni confirma nada.</Notice> : null}
      {data.status === 'CONFIRMED' ? <Notice kind="success">Salida confirmada {data.confirmedAt ? formatDateTime(data.confirmedAt) : ''}{data.confirmedBy ? ` por ${data.confirmedBy.name}` : ''}.</Notice> : null}
      {data.status === 'CANCELLED' ? <Notice kind="warning">Despacho cancelado: {data.cancelReason}</Notice> : null}

      <DispatchComments dispatchId={data.id} comments={data.comments} />

      {/* What is left, in one sentence, before anything else. */}
      {open ? (
        <section className={`guide-summary${data.progress.readyToConfirm ? ' ready' : openIncidents.length > 0 ? ' blocked' : ''}`} aria-live="polite">
          {data.progress.readyToConfirm ? (
            <>
              <p className="guide-summary-title">✓ TODO PREPARADO</p>
              <p className="guide-summary-sub">Revisa y confirma la salida física al final de la página.</p>
            </>
          ) : (
            <>
              <p className="guide-summary-title">{work.checks ? 'REVISA PRIMERO EL ALMACÉN' : work.decisions ? 'FALTA DECIDIR' : remaining ? `FALTAN ${plural(remaining, 'PERFIL', 'PERFILES')}` : 'REVISA LAS INCIDENCIAS'}</p>
              <ul className="guide-summary-list">
                {work.checks > 0 ? <li>🔎 Revisar los sueltos sin inventariar del almacén ({plural(work.checks, 'renglón', 'renglones')}) y escribir cuántos tomaste</li> : null}
                {work.decisions > 0 ? <li>Decidir de dónde salen {plural(work.decisions, 'pieza', 'piezas')}</li> : null}
                {work.bundles > 0 ? <li>Leer {plural(work.bundles, 'paquete', 'paquetes')} con la pistola</li> : null}
                {work.openings > 0 ? <li>Abrir {plural(work.openings, 'paquete', 'paquetes')} y sacar lo indicado</li> : null}
                {work.loose > 0 ? <li>🖐 Retirar {plural(work.loose, 'perfil suelto', 'perfiles sueltos')}</li> : null}
                {work.chipless > 0 ? <li>🏷 Retirar {plural(work.chipless, 'perfil sin chip', 'perfiles sin chip')} (contar a mano)</li> : null}
                {work.more > 0 ? <li>Sacar {plural(work.more, 'perfil más', 'perfiles más')} de paquetes ya leídos</li> : null}
                {work.unassigned > 0 ? <li className="warn">⚠️ {plural(work.unassigned, 'perfil', 'perfiles')} sin material en esta bodega</li> : null}
                {openIncidents.length > 0 ? <li className="warn">⛔ Resolver {plural(openIncidents.length, 'incidencia', 'incidencias')} (abajo)</li> : null}
              </ul>
            </>
          )}
          <p className="guide-summary-count">
            {work.checks ? 'Primero los sueltos sin inventariar; después el sistema dice qué más tomar del inventario.' : work.decisions ? 'Indica las piezas de retal antes de retirar material.' : stockTotal ? `Preparado ${data.progress.prepared} de ${stockTotal} perfiles` : 'Sin retiro de inventario'}
            {work.offcuts > 0 ? ` · ${work.offcuts} de retal` : null}
            {work.untracked > 0 ? ` · ${work.untracked} sueltos sin inventariar` : null}
          </p>
        </section>
      ) : (
        <p className="guide-summary-closed">
          Autorizado {data.progress.authorised} · entregado {data.progress.dispatched} {data.lines.some((l) => l.pieces) ? 'unidades' : 'perfiles'}
        </p>
      )}

      {data.lines.map((line) => (
        <DispatchLineGuide
          key={line.id}
          dispatch={data}
          line={line}
          executor={open && executor && (!line.pieces || user?.role === 'ADMIN' || user?.role === 'WAREHOUSE')}
          onPieceEdit={(active) => {
            setEditingPieces((prev) => ({ ...prev, [line.id]: active }))
            setConfirming(null)
          }}
          edits={Object.fromEntries(Object.entries(edits).filter(([key]) => key.startsWith(`${line.id}:`)).map(([key, value]) => [key.slice(line.id.length + 1), value]))}
          busy={busy}
          onEdit={(bundleId, value) =>
            setEdits((current) => {
              // Back to the saved value: nothing left to apply.
              const key = editKey(line.id, bundleId)
              const { [key]: _previous, ...rest } = current
              return value === null ? rest : { ...rest, [key]: value }
            })
          }
          onSetPick={(bundleId, quantity) => void setPick(line.id, bundleId, quantity)}
          onChanged={detail.reload}
        />
      ))}

      {open && executor ? (
        <section className="card dispatch-reader">
          <h2 className="subtitle">Leer paquetes</h2>
          <div className="actions">
            {reader.status === 'unsupported' ? (
              <span className="field-hint">Bluetooth no disponible en este navegador: usa la pistola en modo teclado.</span>
            ) : reader.status === 'connected' ? (
              <>
                {reader.reading ? (
                  <button type="button" className="button" onClick={() => void reader.stop()}>Detener lectura</button>
                ) : (
                  <button type="button" className="button" onClick={() => void reader.start()}>Iniciar lectura</button>
                )}
                <button type="button" className="button button-secondary" onClick={() => void reader.disconnect()}>Desconectar</button>
              </>
            ) : reader.canReconnect ? (
              <>
                <button type="button" className="button" disabled={reader.status === 'connecting'} onClick={() => void reader.reconnect()}>Reconectar pistola</button>
                <button type="button" className="button button-secondary" onClick={() => void reader.connect()}>Elegir otro lector</button>
              </>
            ) : (
              <button type="button" className="button" disabled={reader.status === 'connecting'} onClick={() => void reader.connect()}>
                {reader.status === 'connecting' ? 'Conectando…' : 'Conectar pistola Bluetooth'}
              </button>
            )}
            <label className="check">
              <input type="checkbox" checked={sound} onChange={(e) => setSound(e.target.checked)} /> Sonido en incidencias
            </label>
          </div>
          {reader.status === 'connected' ? (
            <ReadRange
              power={reader.power}
              locked={reader.reading || reader.trigger}
              onChange={(value) => void reader.setPower(value)}
              onRetry={() => void reader.reloadPower()}
            />
          ) : reader.status !== 'unsupported' ? (
            <p className="field-hint dispatch-range-tip">
              Al conectar la pistola eliges la <strong>distancia de lectura</strong>: corta para leer solo el paquete que vas a sacar, sin los vecinos.
            </p>
          ) : null}
          {reader.error ? <Notice kind="error">{reader.error}</Notice> : null}
          <form onSubmit={submitManual}>
            <Field label="Chip (modo teclado o manual)">
              <span className="input-wrap">
                <IconScan />
                <input className="mono" value={manual} autoComplete="off" spellCheck={false} onChange={(e) => setManual(e.target.value)} placeholder="E280…" />
              </span>
            </Field>
          </form>
          <ul className="scan-feed" aria-live="polite">
            {results.map((result, index) => (
              <li key={`${result.epc}-${index}`} className={`scan-${result.result.toLowerCase()}`}>
                <span className="mono">{result.epc}</span>
                <span>{result.message}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {open && executor ? <FixedReaderPanel dispatchId={id} onChanged={detail.reload} /> : null}

      {data.incidents.length > 0 ? (
        <section className="card">
          <h2 className="subtitle">Incidencias</h2>
          <ul className="incident-list">
            {data.incidents.map((incident) => (
              <li key={incident.id} className={incident.status === 'OPEN' ? 'incident-open' : 'incident-resolved'}>
                <div>
                  <strong>{incident.message}</strong>
                  <small>
                    {incident.epc} · {incident.occurrences} lectura(s) · {incident.source === 'HANDHELD' ? 'pistola' : incident.source === 'SIMULATOR' ? 'simulador' : 'lector fijo'} · {formatDateTime(incident.lastSeenAt)}
                    {incident.resolution ? ` · resuelta: ${incident.resolution}` : ''}
                  </small>
                </div>
                {incident.status === 'OPEN' && (executor || user?.role === 'ADMIN') ? (
                  <span className="incident-resolve">
                    <input
                      aria-label={`Resolución de la incidencia del chip ${incident.epc}`}
                      placeholder="Cómo se resolvió (p. ej. paquete retirado)"
                      value={resolving[incident.id] ?? ''}
                      onChange={(e) => setResolving({ ...resolving, [incident.id]: e.target.value })}
                    />
                    <button
                      type="button"
                      className="text-button"
                      disabled={busy || !(resolving[incident.id] ?? '').trim()}
                      onClick={() =>
                        void act(() =>
                          request(`/dispatches/${enc(id)}/incidents/${enc(incident.id)}/resolve`, { method: 'POST', body: { resolution: resolving[incident.id].trim() } }),
                        )
                      }
                    >
                      Resolver
                    </button>
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
          {openIncidents.length > 0 ? <p className="field-hint">El material incompatible no cuenta para el despacho. La salida se confirma cuando no hay incidencias abiertas.</p> : null}
        </section>
      ) : null}

      {open && manager ? (
        <section className="card">
          {manage ? (
            <>
              {manage.kind === 'reassign' ? (
                <Field label="Nuevo responsable">
                  <select value={manage.assigneeId} onChange={(e) => setManage({ ...manage, assigneeId: e.target.value })}>
                    <option value="">Elige…</option>
                    {(assignees.data ?? []).filter((a) => a.id !== data.assignee.id).map((a) => (
                      <option key={a.id} value={a.id}>{a.name}</option>
                    ))}
                  </select>
                </Field>
              ) : null}
              <Field label="Motivo" hint={manage.kind === 'cancel' ? 'Libera lo preparado; las salidas confirmadas no existen aún en este despacho.' : 'Se avisa al nuevo y al anterior responsable.'}>
                <input value={manage.reason} maxLength={300} onChange={(e) => setManage({ ...manage, reason: e.target.value })} />
              </Field>
              <div className="actions">
                <button
                  type="button"
                  className={manage.kind === 'cancel' ? 'button button-danger' : 'button'}
                  disabled={busy || !manage.reason.trim() || (manage.kind === 'reassign' && !manage.assigneeId)}
                  onClick={() =>
                    void act(async () => {
                      await request(`/dispatches/${enc(id)}/${manage.kind}`, {
                        method: 'POST',
                        body: manage.kind === 'cancel' ? { reason: manage.reason.trim() } : { assigneeId: manage.assigneeId, reason: manage.reason.trim() },
                      })
                      setManage(null)
                      onChanged?.()
                    })
                  }
                >
                  {manage.kind === 'cancel' ? 'Cancelar despacho' : 'Reasignar'}
                </button>
                <button type="button" className="text-button" onClick={() => setManage(null)}>Volver</button>
              </div>
            </>
          ) : (
            <div className="actions">
              <button type="button" className="button button-secondary" onClick={() => setManage({ kind: 'reassign', reason: '', assigneeId: '' })}>Reasignar responsable</button>
              <button type="button" className="text-button danger" onClick={() => setManage({ kind: 'cancel', reason: '', assigneeId: '' })}>Cancelar despacho…</button>
            </div>
          )}
        </section>
      ) : null}

      {error ? <Notice kind={uncertain ? 'warning' : 'error'}>{error}</Notice> : null}
      {open && executor ? (
        <section className="card">
          {editing ? <p className="field-hint">Guarda la distribución antes de confirmar.</p> : null}
          {changed ? <Notice kind="warning">Otra persona cambió lo preparado mientras confirmabas. Revisa arriba qué sale y vuelve a confirmar.</Notice> : null}
          {confirming && !changed && !editing && data.progress.readyToConfirm ? (
            <div className="confirm" role="alertdialog" aria-label="Confirmar salida">
              <div>
                {work.offcuts ? (
                  <>¿Entregaste las {data.progress.authorised} unidades? {work.offcuts} de retal. {stockTotal ? `Se descontarán ${stockTotal} perfiles del inventario.` : 'No se descontará inventario.'}</>
                ) : (
                  <>¿Salieron físicamente los <strong>{data.progress.prepared}</strong> perfiles preparados? Se descontarán del inventario, se consumirán las reservas y se completará la tarea.</>
                )}
              </div>
              <div className="actions">
                <button type="button" className="button button-danger" disabled={busy} onClick={() => void confirm()}>
                  {busy ? 'Registrando…' : 'Confirmar salida física'}
                </button>
                <button type="button" className="button button-secondary" disabled={busy || uncertain} onClick={() => setConfirming(null)}>Volver</button>
              </div>
            </div>
          ) : (
            <button type="button" className="button" disabled={!data.progress.readyToConfirm || busy || editing} onClick={() => setConfirming(data.exitSignature)}>
              Revisar y confirmar salida
            </button>
          )}
          {!data.progress.readyToConfirm ? <p className="field-hint">Disponible cuando todo lo autorizado esté preparado y no haya incidencias abiertas.</p> : null}
        </section>
      ) : null}
    </>
  )
}
