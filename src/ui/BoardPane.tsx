import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import {
  Archive,
  Check,
  Copy,
  Download,
  LockKeyhole,
  Plus,
  Search,
  Settings2,
  Share2,
  Trash2,
  Users,
} from 'lucide-react'
import { filterTasks } from '../model/filter'
import { priorities } from '../model/types'
import type { BoardMeta, Priority, Sort } from '../model/types'
import { errorText } from '../sync/api'
import type { InstanceStatus } from '../sync/api'
import type { LocalBoard } from '../sync/persistence'
import { BoardGrid } from './BoardGrid'
import { ColumnEditor } from './ColumnEditor'
import { BoardForm, displayPeer, Markdown, Modal } from './common'
import { exportBoard } from './files'
import { ShareBoard } from './Sharing'
import type { ListedBoard } from './state'
import { useWorkspace } from './state'
import { TaskEditor } from './TaskEditor'

type Panel =
  | { type: 'task'; id?: string; column: string }
  | { type: 'column'; id?: string }
  | { type: 'settings' }
  | { type: 'share' }

export function BoardPane({
  local,
  board,
  loaded,
  instance,
  names,
  refresh,
  remove,
  duplicate,
}: {
  local: LocalBoard
  board: ListedBoard
  loaded: boolean
  instance?: InstanceStatus
  names: Record<string, string>
  refresh: () => void
  remove: () => Promise<void>
  duplicate: () => Promise<void>
}) {
  const model = local.model
  const view = useSyncExternalStore(model.subscribe, model.view)
  const persistence = useSyncExternalStore(local.subscribe, local.status)
  const [panel, setPanel] = useState<Panel>()
  const [query, setQuery] = useState('')
  const [priority, setPriority] = useState<Priority | ''>('')
  const [label, setLabel] = useState('')
  const [assignee, setAssignee] = useState('')
  const [sort, setSort] = useState<Sort>('manual')
  const [archived, setArchived] = useState(false)
  const search = useRef<HTMLInputElement>(null)
  const close = () => setPanel(undefined)
  const shared = board.members.length > 1
  const labels = useMemo(() => [...new Set(view.tasks.flatMap((task) => task.labels))].sort(), [view.tasks])
  const filtered = useMemo(
    () => filterTasks(view.tasks, { search: query, priority, sort, archived, label, assignee }),
    [view.tasks, query, priority, sort, archived, label, assignee],
  )
  const stored = useMemo(
    () => view.tasks.filter((task) => task.archived === archived),
    [view.tasks, archived],
  )

  useEffect(() => {
    if (view.initialized)
      useWorkspace.getState().setMeta(board.id, {
        title: view.title,
        description: view.description,
        color: view.color,
      })
  }, [board.id, view.initialized, view.title, view.description, view.color])

  useEffect(() => {
    const first = view.columns[0]?.id
    function shortcut(event: KeyboardEvent) {
      if (
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        panel ||
        (event.target instanceof HTMLElement &&
          event.target.closest('input, textarea, select, button, [contenteditable]'))
      )
        return
      if (event.key === '/' && search.current) {
        event.preventDefault()
        search.current.focus()
      }
      if (event.key === 'n' && first) {
        event.preventDefault()
        setPanel({ type: 'task', column: first })
      }
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [panel, view.columns])

  if (!view.initialized)
    return (
      <div className="empty">
        <h1>{shared ? 'Waiting for board data' : 'Empty board replica'}</h1>
        <p>
          {loaded
            ? shared
              ? 'Check Peer connections. The board appears when an authorized replica sends its first update.'
              : 'This replica has no document yet. Initialize it or remove it in Board settings.'
            : 'Checking the local update log…'}
        </p>
        {loaded && !shared && (
          <button
            onClick={() => model.initialize({ title: 'Untitled board', description: '', color: view.color })}
          >
            Initialize board
          </button>
        )}
        <button disabled={!instance} onClick={() => setPanel({ type: 'settings' })}>
          Board settings
        </button>
        {panel?.type === 'settings' && (
          <Settings
            close={close}
            view={view}
            save={(fields) => model.editBoard(fields)}
            canManage={!!instance}
            remove={remove}
            duplicate={duplicate}
            exportFile={(kind) => exportBoard(model, kind)}
          />
        )}
      </div>
    )

  const task = panel?.type === 'task' ? view.tasks.find((task) => task.id === panel.id) : undefined
  return (
    <>
      <header className="board-heading">
        <div className="board-heading-copy">
          <div className="board-type">
            <span className="dot" style={{ backgroundColor: view.color }} />
            {shared ? (
              <>
                <Users size={14} />
                Shared board
              </>
            ) : (
              <>
                <LockKeyhole size={13} />
                Private board
              </>
            )}
          </div>
          <h1>{view.title || 'Untitled board'}</h1>
          {view.description && <Markdown value={view.description} />}
        </div>
        <div className="board-buttons">
          <button
            className="save-indicator"
            disabled={!persistence.error}
            onClick={local.retryPersistence}
            title={persistence.error || undefined}
          >
            {persistence.error ? (
              'Retry local save'
            ) : persistence.writing ? (
              'Saving locally…'
            ) : (
              <>
                <Check size={15} /> Browser ready
              </>
            )}
          </button>
          <button
            aria-label="Board settings"
            className="icon bordered"
            onClick={() => setPanel({ type: 'settings' })}
          >
            <Settings2 size={18} />
          </button>
          <button disabled={!instance} onClick={() => setPanel({ type: 'share' })}>
            <Share2 size={15} /> Share
          </button>
          <button
            className="primary"
            title="New task (N)"
            disabled={!view.columns.length}
            onClick={() => setPanel({ type: 'task', column: view.columns[0].id })}
          >
            <Plus size={17} /> New task
          </button>
        </div>
      </header>
      <div className="toolbar">
        <label className="search">
          <Search size={16} />
          <input
            ref={search}
            placeholder="Search tasks…"
            aria-label="Search tasks"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <kbd>/</kbd>
        </label>
        <select
          aria-label="Filter priority"
          value={priority}
          onChange={(e) => setPriority(e.target.value as Priority | '')}
        >
          <option value="">All priorities</option>
          {priorities.map((value) => (
            <option key={value}>{value}</option>
          ))}
        </select>
        <select aria-label="Filter label" value={label} onChange={(e) => setLabel(e.target.value)}>
          <option value="">All labels</option>
          {labels.map((value) => (
            <option key={value}>{value}</option>
          ))}
        </select>
        <select aria-label="Filter assignee" value={assignee} onChange={(e) => setAssignee(e.target.value)}>
          <option value="">All assignees</option>
          {board.members.map((id) => (
            <option key={id} value={id}>
              {displayPeer(id, names)}
            </option>
          ))}
        </select>
        <select aria-label="Sort tasks" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
          <option value="manual">Manual order</option>
          <option value="priority">Priority</option>
          <option value="due">Due date</option>
          <option value="newest">Newest</option>
        </select>
        <button className="archive-toggle" aria-pressed={archived} onClick={() => setArchived(!archived)}>
          <Archive size={15} /> Archive
        </button>
      </div>
      {persistence.error && (
        <p className="notice error" role="alert">
          {persistence.error}
        </p>
      )}
      <BoardGrid
        model={model}
        columns={view.columns}
        tasks={filtered}
        all={stored}
        names={names}
        locked={archived || sort !== 'manual' || !!(query || priority || label || assignee)}
        open={(id) => setPanel({ type: 'task', id, column: '' })}
        add={(column) => {
          setArchived(false)
          setPanel({ type: 'task', column })
        }}
        edit={(id) => setPanel({ type: 'column', id })}
        addColumn={() => setPanel({ type: 'column' })}
      />
      {view.columns.length === 0 && (
        <section className="orphan-tasks">
          <p className="muted">Add a column to organize tasks.</p>
          {filtered.map((task) => (
            <button key={task.id} onClick={() => setPanel({ type: 'task', id: task.id, column: '' })}>
              {task.title}
            </button>
          ))}
        </section>
      )}
      {panel?.type === 'task' && (!panel.id || task) && (
        <TaskEditor
          task={task}
          initialColumn={panel.column}
          columns={view.columns}
          members={board.members}
          names={names}
          model={model}
          close={close}
        />
      )}
      {panel?.type === 'column' && (
        <ColumnEditor
          column={view.columns.find((item) => item.id === panel.id)}
          close={close}
          model={model}
        />
      )}
      {panel?.type === 'share' && instance && (
        <ShareBoard board={board} status={instance} names={names} close={close} refresh={refresh} />
      )}
      {panel?.type === 'settings' && (
        <Settings
          close={close}
          view={view}
          save={(fields) => model.editBoard(fields)}
          canManage={!!instance}
          remove={remove}
          duplicate={duplicate}
          exportFile={(kind) => exportBoard(model, kind)}
        />
      )}
    </>
  )
}

function Settings({
  view,
  close,
  save,
  remove,
  duplicate,
  canManage,
  exportFile,
}: {
  view: BoardMeta
  close: () => void
  save: (value: Partial<BoardMeta>) => void
  canManage: boolean
  remove: () => Promise<void>
  duplicate: () => Promise<void>
  exportFile: (kind: 'copy' | 'readable') => void
}) {
  const [initial] = useState<BoardMeta>({
    title: view.title,
    description: view.description,
    color: view.color,
  })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function action(run: () => void | Promise<void>) {
    setError('')
    setBusy(true)
    try {
      await run()
    } catch (error) {
      setError(errorText(error))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal title="Board settings" close={close}>
      <BoardForm
        initial={initial}
        save={(value) => {
          save(
            Object.fromEntries(
              Object.entries(value).filter(([key, value]) => initial[key as keyof BoardMeta] !== value),
            ),
          )
          close()
        }}
      />
      <div className="settings-tools separated">
        <button disabled={busy} onClick={() => void action(() => exportFile('readable'))}>
          <Download size={15} /> Export readable JSON
        </button>
        <button disabled={busy} onClick={() => void action(() => exportFile('copy'))}>
          <Download size={15} /> Export portable copy
        </button>
        <button disabled={!canManage || busy} onClick={() => void action(duplicate)}>
          <Copy size={15} /> Duplicate board
        </button>
        <button
          className="danger"
          disabled={!canManage || busy}
          onClick={() => {
            if (
              window.confirm('Remove this board from this workspace? Other participants keep their replicas.')
            )
              void action(remove)
          }}
        >
          <Trash2 size={15} /> Remove board locally
        </button>
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </Modal>
  )
}
