import { useRef, useState } from 'react'
import { describeError } from '../api/client'
import { todayIso } from '../lib/format'
import { DEFAULT_TIME, defaultDueDate, dueAtIso, type Task } from '../lib/tasks'
import { useSession } from '../session/session-context'
import { Field } from './ui'

// «Reanudar» (administrator): an expired task gets a new deadline and goes
// back to the pending ones of the same person.
export function ReopenTask({ task, onReopened }: { task: Task; onReopened: () => void }) {
  const { request } = useSession()
  const [open, setOpen] = useState(false)
  const [date, setDate] = useState(defaultDueDate)
  const [time, setTime] = useState(DEFAULT_TIME)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const lock = useRef(false)

  const reopen = async () => {
    if (lock.current) return
    lock.current = true
    setPending(true)
    setError(null)
    try {
      await request(`/tasks/${encodeURIComponent(task.id)}/reopen`, { method: 'PATCH', body: { dueAt: dueAtIso(date, time) } })
      onReopened()
    } catch (err) {
      setError(describeError(err))
    } finally {
      lock.current = false
      setPending(false)
    }
  }

  if (!open) {
    return (
      <div className="task-actions">
        <button type="button" className="button button-secondary" onClick={() => setOpen(true)}>
          Reanudar
        </button>
      </div>
    )
  }
  return (
    <div className="task-actions task-reopen">
      <Field label="Nueva fecha">
        <input type="date" min={todayIso()} disabled={pending} value={date} onChange={(e) => setDate(e.target.value)} />
      </Field>
      <Field label="Hora">
        <input type="time" disabled={pending} value={time} onChange={(e) => setTime(e.target.value)} />
      </Field>
      {error ? <p className="field-error">{error}</p> : null}
      <button type="button" className="button" disabled={pending || !date || !time} onClick={() => void reopen()}>
        {pending ? 'Guardando…' : `Reanudar para ${task.assignee.name}`}
      </button>
      <button type="button" className="text-button" disabled={pending} onClick={() => setOpen(false)}>
        Cancelar
      </button>
    </div>
  )
}
