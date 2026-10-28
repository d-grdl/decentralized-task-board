import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { BoardModel } from './board'
import { filterTasks } from './filter'
import { defaultColor } from './types'
import type { TaskFields } from './types'

const fields: TaskFields = {
  title: 'Check release',
  description: 'Document **changes**',
  priority: 'High',
  labels: ['release'],
  assignee: '',
  due: '2026-12-11',
}

function setup() {
  const a = new BoardModel(new Y.Doc(), 'A')
  a.initialize({ title: 'Launch', description: '', color: defaultColor })
  const cols = a.view().columns
  const id = a.addTask(cols[0].id, fields)
  return { a, cols, id }
}

describe('board document', () => {
  it('orders columns and tasks, preserves tasks on column deletion, and filters archived items', () => {
    const { a, cols, id } = setup()
    const next = a.addTask(cols[0].id, { ...fields, title: 'Next task', priority: 'Low' })
    a.moveTask(id, cols[0].id, next)
    expect(a.view().tasks.map((task) => task.id)).toEqual([next, id])
    a.moveColumn(cols[2].id, cols[0].id)
    expect(a.view().columns[0].id).toBe(cols[2].id)
    a.deleteColumn(cols[0].id)
    expect(a.view().tasks.find((task) => task.id === id)?.column).toBe(cols[2].id)
    a.archiveTask(id, true)
    const options = {
      priority: 'High',
      search: 'CHANGES',
      sort: 'priority',
      archived: true,
      label: 'release',
    } as const
    expect(filterTasks(a.view().tasks, options).map((task) => task.id)).toEqual([id])
    expect(filterTasks(a.view().tasks, { ...options, archived: false })).toEqual([])
    a.deleteTask(id)
    expect(a.view().tasks.map((task) => task.id)).toEqual([next])
  })

  it('converges across concurrent moves, field edits, comments and independent checklist edits', () => {
    const { a, cols, id } = setup()
    a.addChecklist(id, 'Check tests')
    a.addChecklist(id, 'Notify team')
    const b = new BoardModel(new Y.Doc(), 'B')
    Y.applyUpdate(b.doc, Y.encodeStateAsUpdate(a.doc))
    const [first, second] = a.view().tasks[0].checklist
    const baseline = Y.encodeStateVector(a.doc)
    a.moveTask(id, cols[1].id)
    b.moveTask(id, cols[2].id)
    a.editTask(id, { description: 'Edited description', title: 'Title from A' })
    b.editTask(id, { priority: 'Urgent', title: 'Title from B' })
    a.editChecklist(id, first.id, { done: true })
    b.editChecklist(id, second.id, { done: true })
    a.comment(id, 'Comment A')
    b.comment(id, 'Comment B')
    const localA = Y.encodeStateAsUpdate(a.doc, baseline)
    const localB = Y.encodeStateAsUpdate(b.doc, baseline)
    Y.applyUpdate(b.doc, localA)
    Y.applyUpdate(a.doc, localB)
    Y.applyUpdate(a.doc, localB)
    expect(a.view()).toEqual(b.view())
    const task = a.view().tasks[0]
    expect(task).toMatchObject({ description: 'Edited description', priority: 'Urgent' })
    expect([cols[1].id, cols[2].id]).toContain(task.column)
    expect(task.comments.map((note) => note.text).sort()).toEqual(['Comment A', 'Comment B'])
    expect(task.checklist.every((item) => item.done)).toBe(true)
    a.deleteTask(id)
    b.editTask(id, { title: 'Must remain deleted' })
    Y.applyUpdate(b.doc, Y.encodeStateAsUpdate(a.doc))
    Y.applyUpdate(a.doc, Y.encodeStateAsUpdate(b.doc))
    expect(a.view().tasks).toEqual([])
    expect(b.view()).toEqual(a.view())
  })

  it('does not lose an archive flag when a peer moves a task concurrently', () => {
    const { a, cols, id } = setup()
    const b = new BoardModel(new Y.Doc(), 'B')
    Y.applyUpdate(b.doc, Y.encodeStateAsUpdate(a.doc))
    a.archiveTask(id, true)
    b.moveTask(id, cols[1].id)
    Y.applyUpdate(a.doc, Y.encodeStateAsUpdate(b.doc))
    Y.applyUpdate(b.doc, Y.encodeStateAsUpdate(a.doc))
    expect(a.view().tasks[0]).toMatchObject({ archived: true, column: cols[1].id })
    expect(a.view()).toEqual(b.view())
  })
})
