import * as Y from 'yjs'
import { BoardModel } from '../model/board'
import { decode, encode, MAX_UPDATE } from '../sync/persistence'

function download(filename: string, content: unknown) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(content, null, 2)], { type: 'application/json' }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function exportBoard(model: BoardModel, kind: 'readable' | 'copy') {
  const board = model.view()
  const stem = board.title.replace(/[^\p{L}\p{N}._-]+/gu, '-').slice(0, 70) || 'board'
  if (kind === 'readable') {
    download(stem + '.json', { format: 'dtb-readable-v1', board })
  } else {
    const data = Y.encodeStateAsUpdate(model.doc)
    if (data.byteLength > MAX_UPDATE)
      throw new Error(
        'The board is too large for a portable copy. Use a JSON export or back up the instance data directory.',
      )
    download(stem + '.dtb.json', { format: 'dtb-copy-v1', update: encode(data) })
  }
}

export async function importSnapshot(file: File) {
  if (file.size > 190 * 1024) throw new Error('This file exceeds the portable copy size limit.')
  let payload: { format?: unknown; update?: unknown } | undefined
  try {
    payload = JSON.parse(await file.text()) as typeof payload
  } catch {
    throw new Error('The file is not valid JSON.')
  }
  if (payload?.format !== 'dtb-copy-v1' || typeof payload.update !== 'string') {
    throw new Error('Select a Decentralized Task Board portable copy.')
  }
  let data: Uint8Array
  const doc = new Y.Doc()
  try {
    data = decode(payload.update)
    if (!data.length || data.length > MAX_UPDATE) throw new Error('Invalid portable copy size.')
    Y.applyUpdate(doc, data)
    const view = new BoardModel(doc, '').view()
    if (!view.initialized || !view.title) throw new Error('Unsupported board document.')
  } catch (error) {
    throw new Error('The portable board copy is invalid.', { cause: error })
  } finally {
    doc.destroy()
  }
  return data
}
