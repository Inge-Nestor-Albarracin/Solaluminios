import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { ApiError, describeError } from '../api/client'
import type { BundleDetail } from '../api/types'
import { ReadRange } from '../components/ReadRange'
import { IconScan } from '../components/icons'
import { Field, Notice, PageHeader } from '../components/ui'
import type { TagRead } from '../lib/chafon'
import { bundlePlace, finishLabel, referenceLabel } from '../lib/format'
import {
  HEAT_LABEL,
  ProximityTracker,
  beepFrequency,
  beepInterval,
  heatOf,
  proximity,
} from '../lib/proximity'
import { useChafonReader } from '../lib/useChafonReader'
import { useUnsavedWork } from '../pwa/workGuard'
import { useSession } from '../session/session-context'
import type { Navigate } from './navigation'
import { useKept } from '../lib/viewHistory'

const EPC_PATTERN = /^[A-Z0-9]{1,128}$/
// Screen refresh while searching (the signal and the bar).
const TICK_MS = 120
// Other chips counted, only to show that the reader is reading.
const MAX_OTHERS = 5000

const normalize = (value: string) => value.replace(/\s+/g, '').toUpperCase()

type Target =
  | { state: 'loading' }
  | { state: 'found'; bundle: BundleDetail }
  | { state: 'missing' }
  | { state: 'error'; message: string }

// «Buscar chip» (frío / caliente): the handheld reads continuously and this
// screen listens only to the searched chip; the closer it is, the stronger
// its signal, the fuller the bar and the faster the beep. Read-only: it
// changes nothing in the inventory.
export function FindChipView({ navigate, initialEpc }: { navigate: Navigate; initialEpc?: string }) {
  const { request } = useSession()
  const start = initialEpc ? normalize(initialEpc) : ''
  const [draft, setDraft] = useKept('find.chip', start)
  const [epc, setEpc] = useState(EPC_PATTERN.test(start) ? start : '')
  const [draftError, setDraftError] = useState<string | null>(null)
  // Answer of the lookup, kept with the chip it belongs to.
  const [lookup, setLookup] = useState<{ epc: string; target: Target } | null>(null)
  const [sound, setSound] = useState(true)
  const [signal, setSignal] = useState<number | null>(null)
  const [stats, setStats] = useState({ count: 0, best: null as number | null, others: 0 })

  const epcRef = useRef(epc)
  const tracker = useRef(new ProximityTracker())
  const others = useRef(new Set<string>())
  const value = useRef<number | null>(null)
  const audio = useRef<AudioContext | null>(null)

  useEffect(() => {
    epcRef.current = epc
  }, [epc])

  // A new chip to search: the readings of the previous one are discarded.
  const chooseTarget = (next: string) => {
    if (next === epc) return
    epcRef.current = next
    tracker.current.reset()
    others.current.clear()
    value.current = null
    setSignal(null)
    setStats({ count: 0, best: null, others: 0 })
    setEpc(next)
  }

  const onTag = useCallback((tag: TagRead) => {
    if (!epcRef.current) return
    if (tag.epc === epcRef.current) tracker.current.push(tag.rssi, Date.now())
    else if (others.current.size < MAX_OTHERS) others.current.add(tag.epc)
  }, [])
  const reader = useChafonReader(onTag)
  const connected = reader.status === 'connected'
  const reading = reader.reading || reader.trigger
  useUnsavedWork(reading ? 'Búsqueda de chip en curso' : connected ? 'Pistola RFID conectada por Bluetooth' : null)

  // What the searched chip is and where the system expects it.
  useEffect(() => {
    if (!epc) return
    let active = true
    request<BundleDetail>(`/inventory/bundles/epc/${encodeURIComponent(epc)}`)
      .then(({ data }) => active && setLookup({ epc, target: { state: 'found', bundle: data } }))
      .catch((err: unknown) => {
        if (!active) return
        if (err instanceof ApiError && err.status === 404) setLookup({ epc, target: { state: 'missing' } })
        else setLookup({ epc, target: { state: 'error', message: describeError(err) } })
      })
    return () => {
      active = false
    }
  }, [epc, request])

  // Signal of the searched chip, refreshed a few times per second.
  useEffect(() => {
    if (!epc) return
    const id = window.setInterval(() => {
      const rssi = tracker.current.signal(Date.now())
      value.current = rssi === null ? null : proximity(rssi)
      setSignal(rssi)
      setStats((previous) =>
        previous.count === tracker.current.count && previous.best === tracker.current.best && previous.others === others.current.size
          ? previous
          : { count: tracker.current.count, best: tracker.current.best, others: others.current.size },
      )
    }, TICK_MS)
    return () => window.clearInterval(id)
  }, [epc])

  // Browsers only play sound after a tap: prepared on the buttons below.
  const prepareAudio = () => {
    if (typeof AudioContext === 'undefined') return
    audio.current ??= new AudioContext()
    void audio.current.resume().catch(() => undefined)
  }
  useEffect(
    () => () => {
      void audio.current?.close().catch(() => undefined)
      audio.current = null
    },
    [],
  )

  // Beeps faster and higher as the chip gets closer; silent without signal.
  useEffect(() => {
    if (!sound || !epc) return
    let timer = 0
    const loop = () => {
      const current = value.current
      const ctx = audio.current
      if (current !== null && ctx?.state === 'running') {
        const osc = ctx.createOscillator()
        const gain = ctx.createGain()
        osc.type = 'square'
        osc.frequency.value = beepFrequency(current)
        gain.gain.value = 0.06
        osc.connect(gain).connect(ctx.destination)
        osc.start()
        osc.stop(ctx.currentTime + 0.05)
      }
      timer = window.setTimeout(loop, current === null ? 250 : beepInterval(current))
    }
    loop()
    return () => window.clearTimeout(timer)
  }, [sound, epc])

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const next = normalize(draft)
    if (!EPC_PATTERN.test(next)) {
      setDraftError('Escribe o lee el código del chip (letras y números).')
      return
    }
    setDraftError(null)
    setDraft(next)
    chooseTarget(next)
  }

  const target: Target | null = !epc ? null : lookup?.epc === epc ? lookup.target : { state: 'loading' }
  const level = signal === null ? null : proximity(signal)
  const heat = heatOf(level)
  const bundle = target?.state === 'found' ? target.bundle : null

  const targetForm = (
    <form className="card find-target" onSubmit={submit}>
      <Field
        label="Chip que buscas"
        wide
        hint="Escríbelo, pégalo o léelo con la pistola en modo teclado. Desde el detalle de un paquete llega ya escrito."
      >
        <span className="input-wrap">
          <IconScan />
          <input
            className="mono"
            type="text"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            placeholder="E2003412…"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
          />
        </span>
      </Field>
      <button type="submit" className="button">
        {epc && normalize(draft) === epc ? 'Buscando este chip' : 'Buscar este chip'}
      </button>
      {draftError ? <Notice kind="error">{draftError}</Notice> : null}
      {target?.state === 'loading' ? <small className="find-target-note">Consultando el chip…</small> : null}
      {bundle ? (
        <div className="find-target-bundle">
          <button type="button" className="epc-link" onClick={() => navigate({ name: 'bundle', id: bundle.id })}>
            {bundle.epc}
          </button>
          <span>
            <strong>{referenceLabel(bundle.reference)}</strong> · {finishLabel(bundle.finish)} · {bundle.quantity} perf.
          </span>
          <small>Según el sistema está en: {bundlePlace(bundle)}</small>
        </div>
      ) : null}
      {target?.state === 'missing' ? (
        <small className="find-target-note">No hay un paquete registrado con este chip; igual puedes buscarlo.</small>
      ) : null}
      {target?.state === 'error' ? <small className="find-target-note">{target.message} Igual puedes buscarlo.</small> : null}
    </form>

  )

  const searchPanel = (
    <div className="find-layout">
      <section className={`card find-meter heat-${heat}`} aria-label="Qué tan cerca está el chip">
        {epc ? (
          <>
            <p className="find-heat" role="status" aria-live="polite">
              {HEAT_LABEL[heat]}
            </p>
            <div className="find-bar" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((level ?? 0) * 100)} aria-label="Cercanía">
              <span style={{ width: `${Math.round((level ?? 0) * 100)}%` }} />
            </div>
            <dl className="find-stats">
              <div>
                <dt>Señal ahora</dt>
                <dd>{signal !== null ? `${Math.round(signal)} dBm` : '—'}</dd>
              </div>
              <div>
                <dt>Mejor señal</dt>
                <dd>{stats.best !== null ? `${Math.round(stats.best)} dBm` : '—'}</dd>
              </div>
              <div>
                <dt>Lecturas del chip</dt>
                <dd>{stats.count}</dd>
              </div>
              <div>
                <dt>Otros chips vistos</dt>
                <dd>{stats.others}</dd>
              </div>
            </dl>
            <small className="find-hint">
              {!connected
                ? 'Conecta la pistola para empezar.'
                : !reading
                  ? 'Pulsa «Iniciar búsqueda» o aprieta el gatillo.'
                  : signal === null
                    ? stats.others > 0
                      ? 'La pistola lee otros chips, pero no el que buscas: muévete por el pasillo apuntando a los paquetes.'
                      : 'Leyendo… apunta a los paquetes y muévete despacio.'
                    : 'Gira despacio y camina hacia donde la barra sube.'}
            </small>
          </>
        ) : (
          <p className="find-empty">Escribe el chip que buscas para empezar.</p>
        )}
      </section>

      <section className="card bulk-reader" aria-label="Lector">
        <div className="bulk-reader-head">
          <span className={`reader-dot ${connected ? (reading ? 'reading' : 'on') : ''}`} aria-hidden="true" />
          <div>
            <strong>
              {reader.status === 'unsupported'
                ? 'Bluetooth no disponible en este navegador'
                : connected
                  ? reader.deviceName
                  : reader.status === 'connecting'
                    ? 'Conectando…'
                    : 'Lector desconectado'}
            </strong>
            <small>
              {reader.status === 'unsupported'
                ? 'La búsqueda necesita la señal de la pistola: usa Chrome en Android o en computador, con HTTPS.'
                : 'Pistola Chafon H100 / H102 / H103 en modo transparente (no sirve en modo teclado).'}
            </small>
          </div>
        </div>

        {reader.error ? <Notice kind="error">{reader.error}</Notice> : null}

        {reader.status !== 'unsupported' ? (
          <div className="bulk-reader-actions">
            {connected ? (
              <>
                {reader.reading ? (
                  <button type="button" className="button bulk-main" onClick={() => void reader.stop()}>
                    Detener búsqueda
                  </button>
                ) : (
                  <button
                    type="button"
                    className="button bulk-main"
                    disabled={!epc}
                    onClick={() => {
                      prepareAudio()
                      void reader.start()
                    }}
                  >
                    Iniciar búsqueda
                  </button>
                )}
                <button type="button" className="button button-secondary" onClick={() => void reader.disconnect()}>
                  Desconectar
                </button>
              </>
            ) : reader.canReconnect ? (
              <button
                type="button"
                className="button bulk-main"
                disabled={reader.status === 'connecting'}
                onClick={() => {
                  prepareAudio()
                  void reader.reconnect()
                }}
              >
                {reader.status === 'connecting' ? 'Conectando…' : 'Reconectar'}
              </button>
            ) : (
              <button
                type="button"
                className="button bulk-main"
                disabled={reader.status === 'connecting'}
                onClick={() => {
                  prepareAudio()
                  void reader.connect()
                }}
              >
                {reader.status === 'connecting' ? 'Conectando…' : 'Conectar lector Bluetooth'}
              </button>
            )}
          </div>
        ) : null}

        <label className="find-sound">
          <input
            type="checkbox"
            checked={sound}
            onChange={(e) => {
              if (e.target.checked) prepareAudio()
              setSound(e.target.checked)
            }}
          />
          Pitar en el celular (más rápido mientras más cerca)
        </label>

        {connected ? (
          <ReadRange
            power={reader.power}
            locked={reading}
            onChange={(next) => void reader.setPower(next)}
            onRetry={() => void reader.reloadPower()}
          />
        ) : null}

        <ul className="find-tips">
          <li>Empieza en distancia <strong>Larga</strong> para encontrar el pasillo.</li>
          <li>
            Cuando esté <strong>caliente</strong>, detén la búsqueda, cambia a <strong>Corta</strong> y sigue: solo lo verás
            muy cerca y sabrás en qué paquete está.
          </li>
          <li>El aluminio refleja la señal: sube y baja un poco. Fíjate en la tendencia, no en un número.</li>
          <li>La pistola también pita con cada chip que lee; el pitido de esta pantalla es solo del chip que buscas.</li>
        </ul>
      </section>
    </div>
  )

  return (
    <>
      <PageHeader
        eyebrow="Inventario · RFID"
        title="Buscar chip"
        description="Frío o caliente: la pistola lee sin parar y esta pantalla solo escucha el chip que buscas. Mientras más cerca estés, más se llena la barra y más rápido pita. Solo consulta: no cambia el inventario."
        actions={
          <button type="button" className="button button-secondary" onClick={() => navigate({ name: 'lookup' })}>
            Consultar chip
          </button>
        }
      />

      {/* While searching, the meter and the reader go first (on a phone they must be on screen). */}
      {epc ? searchPanel : targetForm}
      {epc ? targetForm : searchPanel}
    </>
  )
}
