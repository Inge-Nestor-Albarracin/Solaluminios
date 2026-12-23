import { useCallback, useEffect, useRef, useState } from 'react'
import { describeError } from '../api/client'
import type { TagRead } from '../lib/chafon'
import type { MaterialRequest } from '../lib/materialRequests'
import { SHORT_RANGE, useChafonReader } from '../lib/useChafonReader'
import { useUnsavedWork } from '../pwa/workGuard'
import { useSession } from '../session/session-context'
import { Notice } from './ui'
import { ReadRange } from './ReadRange'

interface ReadResult {
  epc: string
  ok: boolean
  text: string
}

// The reader repeats the same tag many times per second: a chip that did
// not match is not sent again for a while (its neighbours would flood the
// list); one that matched stays read.
const MISMATCH_QUIET_MS = 15_000
const RESEND_MS = 4_000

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

// Bluetooth reader for preparing a material request (user, 19/12/2026), like
// the dispatch: connect, read range (RF power) and start/stop. Each chip read
// is checked by the API: a bundle of the material asked is marked read in its
// card (the assigned ones are a suggestion); any other only warns.
export function RequestReaderPanel({
  requestId,
  readEpcs,
  onView,
}: {
  requestId: string
  // Chips already read in this request: not sent again.
  readEpcs: Set<string>
  onView: (view: MaterialRequest) => void
}) {
  const { request } = useSession()
  const [results, setResults] = useState<ReadResult[]>([])
  const [sound, setSound] = useState(true)
  const sentAt = useRef(new Map<string, { at: number; ok: boolean }>())
  const queue = useRef<string[]>([])
  const draining = useRef(false)
  const readRef = useRef(readEpcs)
  useEffect(() => {
    readRef.current = readEpcs
  }, [readEpcs])

  const drain = useCallback(async () => {
    if (draining.current) return
    draining.current = true
    try {
      while (queue.current.length > 0) {
        const epc = queue.current.shift()!
        try {
          const { data } = await request<{ message: string; request: MaterialRequest }>(`/material-requests/${encodeURIComponent(requestId)}/picks`, {
            method: 'POST',
            body: { epc },
          })
          sentAt.current.set(epc, { at: Date.now(), ok: true })
          onView(data.request)
          setResults((current) => [{ epc, ok: true, text: data.message }, ...current].slice(0, 20))
        } catch (err) {
          sentAt.current.set(epc, { at: Date.now(), ok: false })
          setResults((current) => [{ epc, ok: false, text: describeError(err) }, ...current].slice(0, 20))
          if (sound) beep()
          navigator.vibrate?.([200, 80, 200])
        }
      }
    } finally {
      draining.current = false
    }
  }, [onView, request, requestId, sound])

  const onTag = useCallback(
    (tag: TagRead) => {
      const epc = tag.epc.trim().toUpperCase()
      if (!/^[A-Z0-9]{1,128}$/.test(epc) || readRef.current.has(epc)) return
      const last = sentAt.current.get(epc)
      if (last && Date.now() - last.at < (last.ok ? RESEND_MS : MISMATCH_QUIET_MS)) return
      sentAt.current.set(epc, { at: Date.now(), ok: true })
      queue.current.push(epc)
      void drain()
    },
    [drain],
  )

  const reader = useChafonReader(onTag, SHORT_RANGE)
  const connected = reader.status === 'connected'
  const reading = reader.reading || reader.trigger
  useUnsavedWork(reading ? 'Lectura RFID de una solicitud en curso' : connected ? 'Pistola RFID conectada a una solicitud' : null)

  return (
    <section className="card dispatch-reader request-reader">
      <h3 className="subtitle">Pistola Bluetooth</h3>
      <div className="actions">
        {reader.status === 'unsupported' ? (
          <span className="field-hint">Bluetooth no disponible en este navegador: usa la pistola en modo teclado en el campo «Leer chip» de cada renglón.</span>
        ) : connected ? (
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
          <input type="checkbox" checked={sound} onChange={(e) => setSound(e.target.checked)} /> Sonido si no coincide
        </label>
      </div>
      {connected ? (
        <ReadRange power={reader.power} locked={reading} onChange={(value) => void reader.setPower(value)} onRetry={() => void reader.reloadPower()} />
      ) : reader.status !== 'unsupported' ? (
        <p className="field-hint dispatch-range-tip">
          Al conectar la pistola eliges la <strong>distancia de lectura</strong>: corta para leer solo el paquete que vas a sacar, sin los vecinos.
        </p>
      ) : null}
      {reader.error ? <Notice kind="error">{reader.error}</Notice> : null}
      {results.length > 0 ? (
        <ul className="scan-feed" aria-live="polite">
          {results.map((result, index) => (
            <li key={`${result.epc}-${index}`} className={result.ok ? 'scan-prepared' : 'scan-incident'}>
              <span className="mono">{result.epc}</span>
              <span>{result.text}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  )
}
