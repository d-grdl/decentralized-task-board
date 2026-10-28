import { useState } from 'react'
import type { FormEvent } from 'react'
import { Check, Copy, Link2, Trash2 } from 'lucide-react'
import { api, errorText } from '../sync/api'
import type { BoardAccess, InstanceStatus, Invitation, PeerStatus } from '../sync/api'
import { displayPeer, Modal } from './common'
import { useWorkspace } from './state'

function CopyField({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="inline-form">
      <input readOnly aria-label={label} value={value} onFocus={(e) => e.target.select()} />
      <button
        type="button"
        aria-label={'Copy ' + label}
        onClick={() => {
          void navigator.clipboard?.writeText(value).then(
            () => setCopied(true),
            () => setCopied(false),
          )
        }}
      >
        {copied ? <Check size={16} /> : <Copy size={16} />}
      </button>
    </div>
  )
}

export function ShareBoard({
  board,
  status,
  names,
  close,
  refresh,
}: {
  board: BoardAccess
  status: InstanceStatus
  names: Record<string, string>
  close: () => void
  refresh: () => void
}) {
  const [member, setMember] = useState('')
  const [address, setAddress] = useState(status.addresses[0] ?? '')
  const [invite, setInvite] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const isOwner = board.id.startsWith(status.id + '.')
  async function share(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      const invitation = await api<Invitation>('boards/' + board.id + '/invite', 'POST', {
        member: member.trim(),
        address: address.trim(),
      })
      setInvite(JSON.stringify(invitation))
      refresh()
    } catch (error) {
      setError(errorText(error))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal title="Share board" close={close}>
      <div className="stack">
        <section className="stack compact">
          <h3>Board participants</h3>
          {board.members.map((id) => (
            <div className="participant" key={id}>
              <span className="dot" />
              <span>
                <strong>{displayPeer(id, names)}</strong>
                <code title={id}>{id}</code>
              </span>
              {board.id.startsWith(id + '.') && <span className="chip">Owner</span>}
            </div>
          ))}
        </section>
        {isOwner && (
          <form className="stack separated" onSubmit={(event) => void share(event)}>
            <label>
              Invitee peer ID
              <input
                required
                value={member}
                onChange={(e) => setMember(e.target.value)}
                placeholder="12D3KooW…"
                maxLength={100}
              />
            </label>
            <label>
              Your reachable multiaddress
              <input
                required
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                list="addresses"
                maxLength={300}
              />
              <small>Choose an address the recipient can reach.</small>
            </label>
            <datalist id="addresses">
              {status.addresses.map((value) => (
                <option key={value} value={value} />
              ))}
            </datalist>
            <div className="actions">
              <button className="primary" disabled={busy}>
                <Link2 size={16} /> Create invitation
              </button>
            </div>
          </form>
        )}
        {invite && (
          <section className="stack compact">
            <h3>Invitation</h3>
            <p className="muted">
              Send this invitation to the specified peer. They can paste it into Import invitation.
            </p>
            <CopyField label="Invitation" value={invite} />
          </section>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </div>
    </Modal>
  )
}

export function ImportInvitation({
  close,
  imported,
}: {
  close: () => void
  imported: (id: string) => Promise<void>
}) {
  const [value, setValue] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit(event: FormEvent) {
    event.preventDefault()
    setError('')
    setBusy(true)
    try {
      let invitation: unknown
      try {
        invitation = JSON.parse(value)
      } catch {
        throw new Error('Paste the full invitation JSON.')
      }
      const board = await api<{ id: string }>('invitations', 'POST', invitation)
      await imported(board.id)
      close()
    } catch (error) {
      setError(errorText(error))
      setBusy(false)
    }
  }
  return (
    <Modal title="Import invitation" close={close}>
      <form className="stack" onSubmit={(event) => void submit(event)}>
        <label>
          Invitation JSON
          <textarea
            rows={6}
            maxLength={64 * 1024}
            autoFocus
            required
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
        </label>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="actions">
          <button className="primary" disabled={busy}>
            Join board
          </button>
        </div>
      </form>
    </Modal>
  )
}

export function Peers({
  status,
  names,
  close,
  refresh,
}: {
  status?: InstanceStatus
  names: Record<string, string>
  close: () => void
  refresh: () => void
}) {
  const identity = useWorkspace((state) => state.identity)
  const [name, setName] = useState(useWorkspace.getState().name)
  const [avatar, setAvatar] = useState(useWorkspace.getState().avatar)
  const [address, setAddress] = useState('')
  const [alias, setAlias] = useState('')
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function add(event: FormEvent) {
    event.preventDefault()
    setError('')
    setBusy(true)
    try {
      await api('peers', 'PUT', { address: address.trim(), name: alias.trim() })
      setAddress('')
      setAlias('')
      refresh()
    } catch (error) {
      setError(errorText(error))
    } finally {
      setBusy(false)
    }
  }
  async function remove(peer: PeerStatus) {
    setError('')
    try {
      await api('peers/' + peer.id, 'DELETE')
      refresh()
    } catch (error) {
      setError(errorText(error))
    }
  }
  return (
    <Modal title="Peer connections" close={close} wide>
      <div className="stack">
        <section className="stack compact">
          <h3>This instance</h3>
          {identity && <CopyField label="Your peer ID" value={identity} />}
          {status?.addresses.map((value, i) => (
            <CopyField label={'Your address ' + (i + 1)} value={value} key={value} />
          ))}
          <form
            className="fields"
            onSubmit={(e) => {
              e.preventDefault()
              useWorkspace.getState().setProfile(name.trim(), avatar.trim())
              setNotice('Profile saved on this device.')
            }}
          >
            <label>
              Display name
              <input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
            </label>
            <label>
              Avatar text
              <input
                value={avatar}
                maxLength={6}
                placeholder="Initials or emoji"
                onChange={(e) => setAvatar(e.target.value)}
              />
            </label>
            <button className="align-end">Save profile</button>
          </form>
          {notice && (
            <p className="muted" role="status">
              {notice}
            </p>
          )}
        </section>
        <section className="stack compact separated">
          <h3>Known peers</h3>
          {status?.peers.length === 0 && (
            <p className="muted">Add a reachable address or import a board invitation.</p>
          )}
          {!status && <p className="muted">Local service unavailable.</p>}
          {status?.peers.map((peer) => (
            <article className="peer-card" key={peer.id}>
              <div className="split">
                <strong>{displayPeer(peer.id, names)}</strong>
                <span className={'chip ' + (peer.connected ? 'good' : '')}>
                  {peer.connected ? 'Connected' : 'Disconnected'}
                </span>
                {peer.address && (
                  <button
                    className="icon danger"
                    aria-label={'Remove address for ' + displayPeer(peer.id, names)}
                    onClick={() => void remove(peer)}
                  >
                    <Trash2 size={15} />
                  </button>
                )}
              </div>
              <code title={peer.id}>{peer.id}</code>
              {peer.address && <code title={peer.address}>{peer.address}</code>}
              <p className="muted">
                Last successful sync{' '}
                {peer.lastSync ? new Date(peer.lastSync).toLocaleString() : 'unavailable'}
              </p>
              <p className="muted">
                Boards{' '}
                {status.boards
                  .filter((board) => board.members.includes(peer.id))
                  .map(
                    (board) =>
                      useWorkspace.getState().boards.find((item) => item.id === board.id)?.meta?.title ||
                      'Untitled board',
                  )
                  .join(', ') || 'none'}
              </p>
              {peer.error && <p className="error">{peer.error}</p>}
            </article>
          ))}
        </section>
        <form className="stack separated" onSubmit={(event) => void add(event)}>
          <label>
            Peer multiaddress
            <input
              required
              placeholder="/ip4/192.168.1.10/tcp/7631/p2p/…"
              maxLength={300}
              value={address}
              onChange={(e) => setAddress(e.target.value)}
            />
          </label>
          <label>
            Local alias
            <input maxLength={40} value={alias} onChange={(e) => setAlias(e.target.value)} />
          </label>
          <div className="actions">
            <button className="primary" disabled={busy || !status}>
              Save peer address
            </button>
          </div>
        </form>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </div>
    </Modal>
  )
}
