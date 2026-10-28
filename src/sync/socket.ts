import * as Y from 'yjs'
import { errorText, getSession } from './api'
import { decode, encode, MAX_UPDATE, openOutbox, replayOrigin } from './persistence'
import type { LocalBoard } from './persistence'

export type Connection = {
  phase: 'connecting' | 'online' | 'offline'
  pending: number
  error: string
  loaded: boolean
}
type Reply = { entries?: { cursor: number; data: string }[]; error?: string }

function sleep(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const finish = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', finish)
      resolve()
    }
    const timer = setTimeout(finish, ms)
    if (signal.aborted) finish()
    else signal.addEventListener('abort', finish, { once: true })
  })
}

function waitSocket<T>(
  socket: WebSocket,
  event: 'open' | 'message',
  parse: (event: Event) => T,
  send?: () => void,
) {
  return new Promise<T>((resolve, reject) => {
    const finish = () => {
      clearTimeout(timer)
      socket.removeEventListener(event, handle)
      socket.removeEventListener('close', failed)
      socket.removeEventListener('error', failed)
    }
    const failed = () => {
      finish()
      reject(new Error('Local WebSocket disconnected.'))
    }
    const handle = (received: Event) => {
      finish()
      try {
        resolve(parse(received))
      } catch (error) {
        reject(error)
      }
    }
    const timer = setTimeout(failed, 7000)
    socket.addEventListener(event, handle, { once: true })
    socket.addEventListener('close', failed, { once: true })
    socket.addEventListener('error', failed, { once: true })
    try {
      send?.()
    } catch (error) {
      finish()
      reject(error)
    }
  })
}

export function connect(
  board: LocalBoard | undefined,
  identity: string,
  status: (connection: Connection) => void,
) {
  const controller = new AbortController()
  let socket: WebSocket | undefined
  let cursor = 0
  let loaded = false
  let pending = 0
  const publish = (phase: Connection['phase'], error = '') => {
    if (!controller.signal.aborted) status({ phase, pending, error, loaded })
  }

  async function run() {
    try {
      await board?.ready
      if (controller.signal.aborted) return
      const db = await openOutbox(identity)
      try {
        let delay = 450
        while (!controller.signal.aborted) {
          try {
            pending = await db.count('pending')
            const session = await getSession(true)
            if (session.id !== identity)
              throw new Error(
                'This address now serves a different instance. Open the original address to sync these edits.',
              )
            if (controller.signal.aborted) return
            const url = new URL('/api/socket', window.location.href)
            url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
            const connection = new WebSocket(url, 'dtb.' + session.token)
            socket = connection
            await waitSocket(connection, 'open', () => {})
            cursor = 0
            delay = 450
            const rpc = (request: object) =>
              waitSocket(
                connection,
                'message',
                (event) => JSON.parse((event as MessageEvent<string>).data) as Reply,
                () => connection.send(JSON.stringify(request)),
              )
            let documentError = ''
            let after = 0
            while (!controller.signal.aborted) {
              let syncError = ''
              const read = db.transaction('pending')
              let entry = await read.store.openCursor(IDBKeyRange.lowerBound(after, true))
              const batch: { key: number; board: string; update: Uint8Array }[] = []
              while (entry && batch.length < 16) {
                batch.push({ key: entry.primaryKey, ...entry.value })
                entry = await entry.continue()
              }
              await read.done
              after = entry ? (batch.at(-1)?.key ?? 0) : 0
              for (const item of batch) {
                if (controller.signal.aborted) break
                if (item.update.length > MAX_UPDATE) {
                  syncError = 'A queued edit exceeds the service size limit. Export a copy before recovery.'
                  continue
                }
                const reply = await rpc({ kind: 'push', board: item.board, data: encode(item.update) })
                if (reply.error) syncError = reply.error
                else await db.delete('pending', item.key)
              }
              let more = false
              if (board && !controller.signal.aborted) {
                const reply = await rpc({ kind: 'pull', board: board.id, cursor })
                if (reply.error) syncError = reply.error
                else {
                  for (const entry of reply.entries ?? []) {
                    try {
                      Y.applyUpdate(board.doc, decode(entry.data), replayOrigin)
                    } catch {
                      documentError =
                        'A received update could not be read. Some board content may be unavailable.'
                    }
                    cursor = entry.cursor
                  }
                  more = (reply.entries?.length ?? 0) === 4
                  if (!more) loaded = true
                }
              }
              pending = await db.count('pending')
              publish('online', syncError || documentError)
              await sleep(more || (!syncError && pending > 0) ? 25 : board ? 650 : 2500, controller.signal)
            }
          } catch (error) {
            publish('offline', errorText(error))
            await sleep(delay, controller.signal)
            delay = Math.min(delay * 2, 12000)
          } finally {
            socket?.close()
          }
        }
      } finally {
        db.close()
      }
    } catch (error) {
      publish('offline', errorText(error))
    }
  }

  publish('connecting')
  void run()
  return () => {
    controller.abort()
    socket?.close()
  }
}
