import { useRef, useState, type FormEvent } from 'react'
import { ApiError, describeError } from '../api/client'
import type { DispatchComment } from '../lib/commerce'
import { formatDateTime } from '../lib/format'
import { uuid } from '../lib/uuid'
import { useUnsavedWork } from '../pwa/workGuard'
import { useSession } from '../session/session-context'
import { Notice } from './ui'

// Conversation of a dispatch: seller, warehouse and administrator, before and
// after it leaves. Nothing is edited nor deleted.
export function DispatchComments({ dispatchId, comments }: { dispatchId: string; comments: DispatchComment[] }) {
  const { request, user } = useSession()
  // The answer of the last comment sent, until the dispatch is loaded again.
  const [sent, setSent] = useState<{ over: DispatchComment[]; list: DispatchComment[] } | null>(null)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const key = useRef<string | null>(null)
  const inFlight = useRef(false)
  useUnsavedWork(text.trim() ? 'Comentario del despacho sin enviar' : null)
  const shown = sent && sent.over === comments ? sent.list : comments

  const send = async (event: FormEvent) => {
    event.preventDefault()
    if (inFlight.current || !text.trim()) return
    inFlight.current = true
    key.current ??= uuid()
    setBusy(true)
    setError(null)
    try {
      const { data } = await request<DispatchComment[]>(`/dispatches/${encodeURIComponent(dispatchId)}/comments`, { method: 'POST', body: { operationKey: key.current, text: text.trim() } })
      setSent({ over: comments, list: data })
      setText('')
      key.current = null
    } catch (err) {
      // Lost answer: the same key is sent again and it is not repeated.
      if (!(err instanceof ApiError && (err.status === 0 || err.status >= 500))) key.current = null
      setError(describeError(err))
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  return (
    <section className="card" aria-label="Comentarios">
      <h2 className="subtitle">Comentarios{shown.length > 0 ? ` (${shown.length})` : ''}</h2>
      {shown.length === 0 ? <p className="field-hint">Aún no hay comentarios. Los ven el vendedor, bodega y administración.</p> : null}
      <ul className="comment-list">
        {shown.map((comment) => (
          <li key={comment.id} className={comment.author.id === user?.id ? 'own' : undefined}>
            <small>
              <strong>{comment.author.name}</strong> · {formatDateTime(comment.createdAt)}
            </small>
            <p>{comment.text}</p>
          </li>
        ))}
      </ul>
      {error ? <Notice kind="error">{error}</Notice> : null}
      <form className="comment-form" onSubmit={send}>
        <textarea
          rows={2}
          maxLength={500}
          aria-label="Escribe un comentario"
          placeholder="Escribe un comentario"
          value={text}
          disabled={busy}
          onChange={(e) => {
            setText(e.target.value)
            key.current = null
          }}
        />
        <button type="submit" className="button button-secondary" disabled={busy || !text.trim()}>
          {busy ? 'Enviando…' : 'Comentar'}
        </button>
      </form>
    </section>
  )
}
