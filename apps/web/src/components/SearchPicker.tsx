import { useId, useState } from 'react'
import { fold, searchOptions, type PickerOption } from '../lib/searchOptions'

const MAX_SHOWN = 60

// A box to type in; below, only the options that match. What counts is the
// option picked: text left half written goes back to it.
export function SearchPicker({
  label,
  options,
  value,
  onChange,
  placeholder = 'Escribe para buscar',
  required,
  disabled,
}: {
  label: string
  options: PickerOption[]
  value: string
  // '' when the box is emptied.
  onChange: (id: string) => void
  placeholder?: string
  required?: boolean
  disabled?: boolean
}) {
  const listId = useId()
  // null: not typing, the box shows the option picked.
  const [text, setText] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const selected = options.find((option) => option.id === value)
  const found = open ? searchOptions(options, text ?? '') : []
  const shown = found.slice(0, MAX_SHOWN)

  const close = () => {
    setText(null)
    setOpen(false)
    setActive(0)
  }
  const pick = (option: PickerOption) => {
    close()
    if (option.id !== value) onChange(option.id)
  }
  // Leaving the box: emptied → nothing chosen; a complete code → that one.
  const leave = () => {
    if (text !== null) {
      const typed = fold(text.trim())
      const exact = typed ? options.filter((option) => fold(option.code ?? '') === typed) : []
      if (!typed && value) onChange('')
      else if (exact.length === 1 && exact[0].id !== value) onChange(exact[0].id)
    }
    close()
  }
  const move = (to: number) => {
    setActive(to)
    document.getElementById(`${listId}-${to}`)?.scrollIntoView?.({ block: 'nearest' })
  }

  return (
    <span className="search-picker">
      <input
        type="text"
        role="combobox"
        aria-label={label}
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && shown[active] ? `${listId}-${active}` : undefined}
        autoComplete="off"
        spellCheck={false}
        value={text ?? selected?.label ?? ''}
        title={text === null ? selected?.label : undefined}
        placeholder={placeholder}
        required={required}
        disabled={disabled}
        onFocus={(e) => {
          setOpen(true)
          e.currentTarget.select()
        }}
        onClick={() => setOpen(true)}
        onBlur={leave}
        onChange={(e) => {
          setText(e.target.value)
          setOpen(true)
          setActive(0)
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault()
            if (!open) setOpen(true)
            else move(Math.min(active + 1, shown.length - 1))
          } else if (e.key === 'ArrowUp') {
            e.preventDefault()
            move(Math.max(active - 1, 0))
          } else if (e.key === 'Enter' && open) {
            // Never sends the form while choosing.
            e.preventDefault()
            if (text?.trim() && shown[active]) pick(shown[active])
            else if (text === null && active > 0 && shown[active]) pick(shown[active])
          } else if (e.key === 'Escape' && open) {
            e.preventDefault()
            close()
          }
        }}
      />
      {open ? (
        // Pressing the list (or its scroll bar) does not take the focus away.
        <span className="search-picker-list" role="listbox" id={listId} aria-label={label} onMouseDown={(e) => e.preventDefault()}>
          {shown.map((option, index) => (
            <span
              key={option.id}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={option.id === value}
              className={index === active && text?.trim() ? 'active' : undefined}
              onClick={(e) => {
                // Inside a <label>: do not send the click back to the box.
                e.preventDefault()
                e.stopPropagation()
                pick(option)
              }}
            >
              {option.label}
            </span>
          ))}
          {found.length > shown.length ? <small>Hay {found.length - shown.length} más: escribe para acortar la lista.</small> : null}
          {found.length === 0 ? <small>{text?.trim() ? `Nada coincide con «${text.trim()}».` : 'Sin opciones.'}</small> : null}
        </span>
      ) : null}
    </span>
  )
}
