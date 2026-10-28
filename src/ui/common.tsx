import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { X } from 'lucide-react'
import { colors } from '../model/types'
import type { BoardMeta } from '../model/types'
import { errorText } from '../sync/api'

export function Modal({
  title,
  close,
  children,
  wide = false,
}: {
  title: string
  close: () => void
  children: ReactNode
  wide?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current
    dialog?.showModal()
    return () => dialog?.close()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-label={title}
      className={wide ? 'dialog wide' : 'dialog'}
      onCancel={(event) => {
        event.preventDefault()
        close()
      }}
    >
      <header className="dialog-head">
        <h2>{title}</h2>
        <button type="button" className="icon" aria-label="Close dialog" onClick={close}>
          <X size={18} />
        </button>
      </header>
      {children}
    </dialog>
  )
}

const ReactMarkdown = lazy(() => import('react-markdown'))

export function Markdown({ value }: { value: string }) {
  return (
    <div className="markdown">
      <Suspense fallback={<p>{value}</p>}>
        <ReactMarkdown skipHtml disallowedElements={['img', 'a']} unwrapDisallowed>
          {value}
        </ReactMarkdown>
      </Suspense>
    </div>
  )
}

export function ColorPicker({ value, setColor }: { value: string; setColor: (color: string) => void }) {
  return (
    <fieldset className="swatches">
      <legend>Color</legend>
      {colors.map((color, index) => (
        <button
          key={color}
          type="button"
          aria-label={'Color ' + (index + 1)}
          aria-pressed={color === value}
          style={{ backgroundColor: color }}
          onClick={() => setColor(color)}
        />
      ))}
    </fieldset>
  )
}

export function BoardForm({
  initial,
  save,
}: {
  initial: BoardMeta
  save: (value: BoardMeta) => Promise<void> | void
}) {
  const [draft, setDraft] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!draft.title.trim()) return
    setBusy(true)
    setError('')
    try {
      await save({ ...draft, title: draft.title.trim() })
    } catch (error) {
      setError(errorText(error))
      setBusy(false)
    }
  }
  return (
    <form className="stack" onSubmit={(event) => void submit(event)}>
      <label>
        Board name
        <input
          required
          autoFocus
          maxLength={120}
          value={draft.title}
          onChange={(e) => setDraft({ ...draft, title: e.target.value })}
        />
      </label>
      <label>
        Description
        <textarea
          maxLength={2000}
          rows={3}
          value={draft.description}
          onChange={(e) => setDraft({ ...draft, description: e.target.value })}
        />
      </label>
      <ColorPicker value={draft.color} setColor={(color) => setDraft({ ...draft, color })} />
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="actions">
        <button className="primary" disabled={busy}>
          {busy ? 'Saving…' : 'Save board'}
        </button>
      </div>
    </form>
  )
}

export function displayPeer(id: string, names: Record<string, string>) {
  return !id ? 'Unassigned' : names[id] || 'Peer ' + id.slice(-7)
}
