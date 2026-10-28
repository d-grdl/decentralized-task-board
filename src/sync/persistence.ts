import { openDB } from 'idb'
import type { DBSchema, IDBPDatabase } from 'idb'
import * as Y from 'yjs'
import { IndexeddbPersistence } from 'y-indexeddb'
import { BoardModel } from '../model/board'

export const MAX_UPDATE = 128 * 1024
export const replayOrigin = Symbol('persistent or service replay')

interface Pending {
  board: string
  update: Uint8Array
}

interface OutboxSchema extends DBSchema {
  pending: { key: number; value: Pending; indexes: { board: string } }
}

export function openOutbox(identity: string) {
  return openDB<OutboxSchema>('dtb-outbox-v1:' + identity, 1, {
    upgrade(db) {
      db.createObjectStore('pending', { autoIncrement: true }).createIndex('board', 'board')
    },
  })
}

export function encode(data: Uint8Array) {
  let binary = ''
  for (let i = 0; i < data.length; i += 8192) binary += String.fromCharCode(...data.subarray(i, i + 8192))
  return btoa(binary)
}

export const decode = (data: string) => Uint8Array.from(atob(data), (c) => c.charCodeAt(0))

export class LocalBoard {
  readonly doc = new Y.Doc()
  readonly model: BoardModel
  private readonly provider: IndexeddbPersistence
  private db?: IDBPDatabase<OutboxSchema>
  private closed = false
  private activeWrites = 0
  private writeError = ''
  private rejected?: Uint8Array[]
  private snapshot = { writing: false, error: '' }
  private listeners = new Set<() => void>()
  readonly ready: Promise<void>

  constructor(
    readonly id: string,
    identity: string,
  ) {
    this.model = new BoardModel(this.doc, identity)
    this.provider = new IndexeddbPersistence('dtb-board-v1:' + identity + ':' + id, this.doc)
    // The provider's public readiness promise only resolves on success.
    this.ready = this.restore(identity)
  }

  private async restore(identity: string) {
    const opening = openOutbox(identity).then((db) => {
      if (this.closed) db.close()
      return db
    })
    const [db] = await Promise.all([opening, this.provider.whenSynced]).catch(async (error) => {
      void opening.then(
        (connection) => connection.close(),
        () => {},
      )
      throw error
    })
    if (this.closed) return
    this.db = db
    const saved = await db.getAllFromIndex('pending', 'board', this.id)
    if (this.closed) return
    for (const entry of saved) Y.applyUpdate(this.doc, entry.update, replayOrigin)
    this.doc.on('update', this.updated)
  }

  private updated = (update: Uint8Array, origin: unknown) => {
    if (origin === replayOrigin || origin === this.provider) return
    this.persist(update)
  }

  private persist(update: Uint8Array) {
    if (!this.db) return
    this.activeWrites++
    this.publish()
    const db = this.db
    void (async () => {
      try {
        const tx = db.transaction('pending', 'readwrite', { durability: 'strict' })
        await tx.store.add({ board: this.id, update })
        await tx.done
      } catch (error) {
        ;(this.rejected ??= []).push(update)
        this.writeError = 'Could not save the sync queue. ' + String(error)
      } finally {
        this.activeWrites--
        this.publish()
      }
    })()
  }

  async settled() {
    if (this.activeWrites)
      await new Promise<void>((resolve) => {
        const unsubscribe = this.subscribe(() => {
          if (!this.activeWrites) {
            unsubscribe()
            resolve()
          }
        })
      })
    if (this.writeError) throw new Error(this.writeError)
  }

  retryPersistence = () => {
    const rejected = this.rejected
    if (!rejected) return
    this.rejected = undefined
    this.writeError = ''
    for (const update of rejected) this.persist(update)
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  status = () => this.snapshot

  private publish() {
    this.snapshot = { writing: this.activeWrites > 0, error: this.writeError }
    for (const listener of this.listeners) listener()
  }

  close() {
    this.closed = true
    this.doc.off('update', this.updated)
    this.doc.destroy()
    this.db?.close()
  }
}
