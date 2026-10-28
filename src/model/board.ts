import * as Y from 'yjs'
import { generateKeyBetween } from 'fractional-indexing'
import { defaultColor, priorities } from './types'
import type { BoardMeta, BoardView, Column, Note, Task, TaskFields } from './types'

type RecordMap = Y.Map<unknown>
const uid = () => crypto.randomUUID()
const text = (value: unknown, max = 120) => (typeof value === 'string' ? value.slice(0, max) : '')
const color = (value: unknown) =>
  typeof value === 'string' && /^#[\da-f]{6}$/i.test(value) ? value : defaultColor
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
const ordered = <T extends { id: string; rank: string }>(a: T, b: T) =>
  compare(a.rank, b.rank) || compare(a.id, b.id)
const entries = (map: unknown): [string, RecordMap][] =>
  map instanceof Y.Map
    ? [...map.entries()].filter((item): item is [string, RecordMap] => item[1] instanceof Y.Map)
    : []
const notes = (map: unknown): Note[] =>
  entries(map)
    .map(([id, item]) => ({
      id,
      text: text(item.get('text'), 8000),
      author: text(item.get('author')),
      time: text(item.get('time'), 35),
    }))
    .sort((a, b) => compare(a.time, b.time) || compare(a.id, b.id))

function rankAt(items: { rank: string }[], index: number) {
  const left = items[index - 1]?.rank || null
  let right = items[index]?.rank || null
  // Concurrent inserts can share a rank. Keep the tied group intact.
  for (let i = index; left !== null && right === left; i++) right = items[i + 1]?.rank || null
  try {
    return generateKeyBetween(left, right)
  } catch {
    // A trusted writer can supply unrecognized ranks. Keep the board editable.
    return generateKeyBetween(null, null)
  }
}

export class BoardModel {
  private readonly meta: RecordMap
  private readonly columns: RecordMap
  private readonly tasks: RecordMap
  private cached: BoardView | undefined

  constructor(
    readonly doc: Y.Doc,
    readonly author: string,
  ) {
    this.meta = doc.getMap('meta')
    this.columns = doc.getMap('columns')
    this.tasks = doc.getMap('tasks')
    doc.on('update', () => {
      this.cached = undefined
    })
  }

  subscribe = (listener: () => void) => {
    this.doc.on('update', listener)
    return () => this.doc.off('update', listener)
  }

  view = (): BoardView => {
    if (this.cached) return this.cached
    const columns = entries(this.columns)
      .filter(([, c]) => c.get('deleted') !== true)
      .map(([id, c]): Column => ({
        id,
        title: text(c.get('title')) || 'Untitled column',
        color: color(c.get('color')),
        rank: text(c.get('rank'), 256),
        limit: Math.max(0, Math.min(999, Number(c.get('limit')) || 0)),
      }))
      .sort(ordered)
    const ids = new Set(columns.map((c) => c.id))
    const tasks = entries(this.tasks)
      .filter(([, task]) => task.get('deleted') !== true)
      .map(([id, task]): Task => {
        const position: unknown = task.get('position')
        const [target, rank] = Array.isArray(position) ? position : []
        const priority = priorities.find((item) => item === task.get('priority')) ?? 'Medium'
        const labels: unknown = task.get('labels')
        return {
          id,
          title: text(task.get('title')) || 'Untitled task',
          description: text(task.get('description'), 16000),
          priority,
          labels: Array.isArray(labels)
            ? labels
                .slice(0, 12)
                .map((value) => text(value, 30))
                .filter(Boolean)
            : [],
          due: text(task.get('due'), 10),
          assignee: text(task.get('assignee')),
          column: ids.has(target) ? target : (columns[0]?.id ?? ''),
          rank: text(rank, 256),
          archived: task.get('archived') === true,
          author: text(task.get('author')),
          created: text(task.get('created'), 35),
          checklist: entries(task.get('checklist'))
            .filter(([, item]) => item.get('deleted') !== true)
            .map(([key, item]) => ({
              id: key,
              title: text(item.get('title')),
              done: item.get('done') === true,
            }))
            .sort((a, b) => compare(a.id, b.id)),
          comments: notes(task.get('comments')),
          activity: notes(task.get('activity')),
        }
      })
      .sort(ordered)
    this.cached = {
      initialized: this.meta.get('version') === 1,
      title: text(this.meta.get('title')),
      description: text(this.meta.get('description'), 2000),
      color: color(this.meta.get('color')),
      columns,
      tasks,
    }
    return this.cached
  }

  initialize(meta: BoardMeta) {
    if (this.view().initialized) return
    this.doc.transact(() => {
      this.meta.set('version', 1)
      this.editBoard(meta)
      for (const [title, tint] of [
        ['To do', '#63758a'],
        ['In progress', '#5174d2'],
        ['Review', '#ad6c24'],
        ['Done', '#178267'],
      ]) {
        this.addColumn(title, tint)
      }
    })
  }

  editBoard(fields: Partial<BoardMeta>) {
    this.doc.transact(() => this.setChanged(this.meta, fields))
  }

  addColumn(title: string, tint = defaultColor) {
    const id = uid()
    const columns = this.view().columns
    const column = new Y.Map<unknown>()
    for (const [key, value] of Object.entries({
      title,
      color: tint,
      rank: rankAt(columns, columns.length),
      limit: 0,
    })) {
      column.set(key, value)
    }
    this.columns.set(id, column)
    // Nested initialization needs immediate reads before the outer transaction emits an update.
    this.cached = undefined
    return id
  }

  editColumn(id: string, fields: Partial<Pick<Column, 'title' | 'color' | 'limit'>>) {
    const column = this.columns.get(id)
    if (column instanceof Y.Map) this.doc.transact(() => this.setChanged(column, fields))
  }

  deleteColumn(id: string) {
    const column = this.columns.get(id)
    if (column instanceof Y.Map) column.set('deleted', true)
  }

  moveColumn(id: string, over: string) {
    const columns = this.view().columns
    const from = columns.findIndex((c) => c.id === id)
    const to = columns.findIndex((c) => c.id === over)
    const column = this.columns.get(id)
    if (from === to || from < 0 || to < 0 || !(column instanceof Y.Map)) return
    column.set(
      'rank',
      rankAt(
        columns.filter((c) => c.id !== id),
        to,
      ),
    )
  }

  addTask(column: string, fields: TaskFields, checklist: Task['checklist'] = []) {
    const id = uid()
    const tasks = this.view().tasks.filter((t) => t.column === column && !t.archived)
    const record = new Y.Map<unknown>()
    const items = new Y.Map<unknown>()
    for (const item of checklist)
      items.set(
        uid(),
        new Y.Map<unknown>([
          ['title', item.title],
          ['done', item.done],
        ]),
      )
    for (const [key, value] of Object.entries({
      ...fields,
      position: [column, rankAt(tasks, tasks.length)],
      created: new Date().toISOString(),
      author: this.author,
      checklist: items,
      comments: new Y.Map(),
      activity: new Y.Map(),
    }))
      record.set(key, value)
    this.doc.transact(() => {
      this.tasks.set(id, record)
      this.note(record, 'activity', 'Created task')
    })
    return id
  }

  editTask(id: string, fields: Partial<TaskFields>) {
    this.changeTask(id, (task) => {
      if (this.setChanged(task, fields)) this.note(task, 'activity', 'Edited task')
    })
  }

  moveTask(id: string, column: string, over?: string) {
    if (id === over) return
    const all = this.view().tasks
    const task = all.find((t) => t.id === id)
    if (!task || task.archived || !this.view().columns.some((c) => c.id === column)) return
    const tasks = all.filter((t) => t.column === column && !t.archived && t.id !== id)
    let index = tasks.findIndex((t) => t.id === over)
    if (index < 0) index = tasks.length
    else if (task.column === column && all.indexOf(task) < all.findIndex((t) => t.id === over)) index++
    this.changeTask(id, (record) => {
      record.set('position', [column, rankAt(tasks, index)])
      this.note(record, 'activity', 'Moved task')
    })
  }

  archiveTask(id: string, archived: boolean) {
    this.changeTask(id, (task) => {
      task.set('archived', archived)
      this.note(task, 'activity', archived ? 'Archived task' : 'Restored task')
    })
  }

  deleteTask(id: string) {
    this.changeTask(id, (task) => task.set('deleted', true))
  }

  addChecklist(id: string, title: string) {
    this.changeTask(id, (task) => {
      const checklist = task.get('checklist')
      if (checklist instanceof Y.Map) checklist.set(uid(), new Y.Map([['title', title]]))
      this.note(task, 'activity', 'Added checklist item')
    })
  }

  editChecklist(id: string, item: string, changes: { title?: string; done?: boolean; deleted?: boolean }) {
    this.changeTask(id, (task) => {
      const checklist = task.get('checklist')
      const entry: unknown = checklist instanceof Y.Map ? checklist.get(item) : undefined
      if (entry instanceof Y.Map && this.setChanged(entry, changes))
        this.note(task, 'activity', 'Updated checklist')
    })
  }

  comment(id: string, message: string) {
    this.changeTask(id, (task) => {
      this.note(task, 'comments', message)
      this.note(task, 'activity', 'Added comment')
    })
  }

  private changeTask(id: string, action: (task: RecordMap) => void) {
    const task = this.tasks.get(id)
    if (task instanceof Y.Map && task.get('deleted') !== true) this.doc.transact(() => action(task))
  }

  private note(task: RecordMap, section: 'comments' | 'activity', message: string) {
    const log = task.get(section)
    if (log instanceof Y.Map)
      log.set(
        uid(),
        new Y.Map([
          ['text', message],
          ['author', this.author],
          ['time', new Date().toISOString()],
        ]),
      )
  }

  private setChanged(record: RecordMap, fields: object) {
    let changed = false
    for (const [key, value] of Object.entries(fields)) {
      if (JSON.stringify(record.get(key)) === JSON.stringify(value)) continue
      record.set(key, value)
      changed = true
    }
    return changed
  }
}
