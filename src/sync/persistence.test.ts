import { expect, it } from 'vitest'
import * as Y from 'yjs'
import { LocalBoard, decode, encode, openOutbox, replayOrigin } from './persistence'
import { defaultColor } from '../model/types'

it('restores offline writes after closing the browser document and excludes service replays from the outbox', async () => {
  const identity = crypto.randomUUID()
  const board = new LocalBoard('board', identity)
  await board.ready
  board.model.initialize({ title: 'Saved board', description: '', color: defaultColor })
  await board.settled()
  const remote = new LocalBoard('remote', identity)
  await remote.ready
  Y.applyUpdate(remote.doc, decode(encode(Y.encodeStateAsUpdate(board.doc))), replayOrigin)
  await remote.settled()
  expect(remote.model.view().title).toBe('Saved board')
  remote.close()
  board.close()
  const restored = new LocalBoard('board', identity)
  await restored.ready
  expect(restored.model.view().title).toBe('Saved board')
  const db = await openOutbox(identity)
  expect(await db.count('pending')).toBe(1)
  db.close()
  restored.close()
})
