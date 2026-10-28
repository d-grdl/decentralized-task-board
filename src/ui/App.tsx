import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  Boxes,
  Download,
  Kanban,
  LockKeyhole,
  Menu,
  Moon,
  Network,
  Plus,
  Search,
  Sun,
  Upload,
  Users,
} from 'lucide-react'
import * as Y from 'yjs'
import { defaultColor } from '../model/types'
import type { BoardMeta } from '../model/types'
import { api, errorText } from '../sync/api'
import type { InstanceStatus } from '../sync/api'
import { LocalBoard } from '../sync/persistence'
import { connect } from '../sync/socket'
import type { Connection } from '../sync/socket'
import { BoardPane } from './BoardPane'
import { BoardForm, Modal } from './common'
import { importSnapshot } from './files'
import { ImportInvitation, Peers } from './Sharing'
import { useWorkspace } from './state'

const initialConnection: Connection = { phase: 'connecting', pending: 0, error: '', loaded: false }

export function App() {
  const identity = useWorkspace((state) => state.identity)
  const selected = useWorkspace((state) => state.selected)
  const boards = useWorkspace((state) => state.boards)
  const theme = useWorkspace((state) => state.theme)
  const name = useWorkspace((state) => state.name)
  const avatar = useWorkspace((state) => state.avatar)
  const [boardSearch, setBoardSearch] = useState('')
  const [mobile, setMobile] = useState(false)
  const [dialog, setDialog] = useState<'new' | 'invitation' | 'peers' | 'import'>()
  const [local, setLocal] = useState<LocalBoard>()
  const [ready, setReady] = useState(false)
  const [error, setError] = useState('')
  const [connection, setConnection] = useState(initialConnection)
  const status = useQuery({
    queryKey: ['instance'],
    queryFn: () => api<InstanceStatus>('status'),
    refetchInterval: 2200,
  })
  const current = status.data
  const mismatch = !!identity && !!current && current.id !== identity
  const selectedBoard = boards.find((board) => board.id === selected)
  const live = status.isSuccess && !mismatch ? current : undefined
  const names = useMemo(
    () =>
      Object.fromEntries([
        ...(current?.peers.map((peer) => [peer.id, peer.name]) ?? []),
        [identity, name || 'This instance'],
      ]),
    [current?.peers, identity, name],
  )
  const close = () => setDialog(undefined)
  const refresh = () => {
    void status.refetch()
  }

  useEffect(() => {
    document.documentElement.dataset.theme = theme
  }, [theme])

  useEffect(() => {
    if (current) useWorkspace.getState().setCatalog(current.id, current.boards)
  }, [current])

  useEffect(() => {
    if (!identity || !selected) return
    let active = true
    const board = new LocalBoard(selected, identity)
    const timeout = setTimeout(() => {
      if (active) setError('Browser storage did not open. Check the site storage settings and reload.')
    }, 8000)
    setLocal(board)
    setReady(false)
    void board.ready.then(
      () => {
        clearTimeout(timeout)
        if (active) setReady(true)
      },
      (problem) => {
        if (active) setError(errorText(problem))
      },
    )
    return () => {
      active = false
      clearTimeout(timeout)
      board.close()
    }
  }, [identity, selected])

  const activeBoard = local?.id === selected ? local : undefined
  const loaded = !!activeBoard && ready
  useEffect(() => {
    if (!identity || (selected && !loaded)) return
    return connect(activeBoard, identity, setConnection)
  }, [activeBoard, identity, loaded, selected])

  const connected = live?.peers.filter((peer) => peer.connected).length ?? 0

  async function selectAfterRefresh(id: string) {
    const updated = await status.refetch()
    if (!updated.data) throw new Error('Cannot refresh boards from the local service.')
    useWorkspace.getState().setCatalog(updated.data.id, updated.data.boards)
    useWorkspace.getState().select(id)
  }

  async function createBoard(meta?: BoardMeta, snapshot?: Uint8Array, copyTitle?: string) {
    if (!live) throw new Error('Connect to the local service to create a board.')
    const id = live.id + '.' + crypto.randomUUID()
    await api('boards', 'POST', { id })
    const board = new LocalBoard(id, live.id)
    try {
      await board.ready
      if (snapshot) {
        Y.applyUpdate(board.doc, snapshot)
        if (copyTitle) board.model.editBoard({ title: copyTitle })
      } else if (meta) board.model.initialize(meta)
      await board.settled()
    } finally {
      board.close()
    }
    await selectAfterRefresh(id)
    close()
  }

  async function removeBoard() {
    await api('boards/' + selected, 'DELETE')
    const result = await status.refetch()
    if (result.data) useWorkspace.getState().setCatalog(result.data.id, result.data.boards)
  }

  return (
    <div className="workspace">
      <aside className={'sidebar' + (mobile ? ' mobile-visible' : '')}>
        <div className="brand">
          <div className="brand-mark">
            <Boxes size={22} strokeWidth={1.7} />
          </div>
          <div>
            <strong>Decentralized</strong>
            <span>Task Board</span>
          </div>
          <button
            className="icon mobile-toggle"
            aria-label="Close navigation"
            onClick={() => setMobile(false)}
          >
            <Menu size={19} />
          </button>
        </div>
        <label className="search sidebar-search">
          <Search size={16} />
          <input
            aria-label="Search boards"
            placeholder="Find a board…"
            value={boardSearch}
            onChange={(e) => setBoardSearch(e.target.value)}
          />
        </label>
        <div className="side-heading">
          <span>Boards</span>
          <button className="icon" aria-label="New board" disabled={!live} onClick={() => setDialog('new')}>
            <Plus size={19} />
          </button>
        </div>
        <nav className="board-nav" aria-label="Boards">
          {boards
            .filter((board) =>
              (board.meta?.title ?? 'Incoming board').toLowerCase().includes(boardSearch.toLowerCase()),
            )
            .map((board) => (
              <button
                className={'board-link' + (selected === board.id ? ' selected' : '')}
                key={board.id}
                aria-current={selected === board.id ? 'page' : undefined}
                onClick={() => {
                  useWorkspace.getState().select(board.id)
                  setMobile(false)
                }}
              >
                <span className="board-tint" style={{ backgroundColor: board.meta?.color ?? defaultColor }} />
                <span>{board.meta?.title || 'Incoming board'}</span>
                {board.members.length > 1 ? (
                  <Users size={14} aria-label="Shared board" />
                ) : (
                  <LockKeyhole size={13} aria-label="Private board" />
                )}
              </button>
            ))}
          {boards.length === 0 && <p className="sidebar-empty">Your boards will appear here.</p>}
        </nav>
        <div className="side-tools">
          <button onClick={() => setDialog('peers')}>
            <Network size={17} /> Peers <span className="mini-count">{connected}</span>
          </button>
          <button disabled={!live} onClick={() => setDialog('invitation')}>
            <Download size={17} /> Import invitation
          </button>
          <button disabled={!live} onClick={() => setDialog('import')}>
            <Upload size={17} /> Import board copy
          </button>
        </div>
        <div className="side-bottom">
          <button className="profile" onClick={() => setDialog('peers')}>
            <span className="avatar">{avatar || name.slice(0, 2).toUpperCase() || 'ME'}</span>
            <span>
              <strong>{name || 'This instance'}</strong>
              <small>{identity ? 'Peer ' + identity.slice(-7) : 'Local workspace'}</small>
            </span>
          </button>
          <button
            className="icon"
            aria-label={theme === 'light' ? 'Dark theme' : 'Light theme'}
            onClick={() => useWorkspace.getState().setTheme(theme === 'light' ? 'dark' : 'light')}
          >
            {theme === 'light' ? <Moon size={17} /> : <Sun size={17} />}
          </button>
        </div>
      </aside>

      <main className="workspace-main">
        <header className="topbar">
          <div className="breadcrumb">
            <button
              className="icon mobile-toggle"
              onClick={() => setMobile(!mobile)}
              aria-label="Toggle navigation"
            >
              <Menu size={19} />
            </button>
            <Kanban size={16} />
            <span>Workspace</span>
            <span className="slash">/</span>
            <strong>{selectedBoard?.meta?.title || 'Boards'}</strong>
          </div>
          <div className="statusbar">
            <button
              className={'connection ' + connection.phase}
              onClick={() => setDialog('peers')}
              title={connection.error || undefined}
            >
              <span className="dot" />
              {connection.phase === 'online'
                ? 'Local service online'
                : connection.phase === 'offline'
                  ? 'Local service offline'
                  : 'Connecting'}
            </button>
            <button className="connection remote" onClick={() => setDialog('peers')}>
              <Network size={14} />
              {connected} {connected === 1 ? 'peer' : 'peers'} connected
            </button>
          </div>
        </header>
        {(error || mismatch || connection.error || connection.pending > 0) && (
          <div className="notice" role="status">
            {mismatch
              ? 'This address serves a different peer identity. Use the original address and browser profile to continue syncing.'
              : error || connection.error}
            {connection.pending > 0 && <p>{connection.pending} local edits waiting for the service.</p>}
          </div>
        )}
        {selectedBoard && loaded && activeBoard ? (
          <BoardPane
            key={selected}
            board={selectedBoard}
            local={activeBoard}
            instance={live}
            loaded={connection.loaded}
            names={names}
            refresh={refresh}
            remove={removeBoard}
            duplicate={async () => {
              const snapshot = Y.encodeStateAsUpdate(activeBoard.doc)
              if (snapshot.length > 128 * 1024)
                throw new Error('This board exceeds the portable copy size limit.')
              await createBoard(
                undefined,
                snapshot,
                (activeBoard.model.view().title + ' (copy)').slice(0, 120),
              )
            }}
          />
        ) : selectedBoard ? (
          <div className="empty">
            <p role="status">Opening board from browser storage…</p>
          </div>
        ) : (
          <div className="empty">
            <div className="empty-icon">
              <Kanban size={29} />
            </div>
            <h1>Your boards</h1>
            <p>
              {status.isPending
                ? 'Connecting to the local service…'
                : live
                  ? 'Create a private board or join a shared board with an invitation.'
                  : 'Start the local service to create or join a board.'}
            </p>
            <div className="empty-actions">
              <button className="primary" disabled={!live} onClick={() => setDialog('new')}>
                <Plus size={17} /> Create a board
              </button>
              <button disabled={!live} onClick={() => setDialog('invitation')}>
                Import invitation
              </button>
            </div>
          </div>
        )}
      </main>

      {dialog === 'new' && (
        <Modal title="New board" close={close}>
          <BoardForm initial={{ title: '', description: '', color: defaultColor }} save={createBoard} />
        </Modal>
      )}
      {dialog === 'peers' && <Peers status={live} names={names} close={close} refresh={refresh} />}
      {dialog === 'invitation' && <ImportInvitation close={close} imported={selectAfterRefresh} />}
      {dialog === 'import' && <ImportCopy close={close} save={(data) => createBoard(undefined, data)} />}
    </div>
  )
}

function ImportCopy({ save, close }: { save: (data: Uint8Array) => Promise<void>; close: () => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  return (
    <Modal title="Import board copy" close={close}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault()
          const file = input.current?.files?.[0]
          if (!file) return
          setBusy(true)
          setError('')
          void importSnapshot(file)
            .then(save)
            .catch((error) => {
              setError(errorText(error))
              setBusy(false)
            })
        }}
      >
        <p className="muted">Open a portable .dtb.json file as a new private board.</p>
        <label>
          Board copy file
          <input required type="file" accept=".json,application/json" ref={input} />
        </label>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="actions">
          <button className="primary" disabled={busy}>
            Import board copy
          </button>
        </div>
      </form>
    </Modal>
  )
}
