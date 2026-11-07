import { useId, useState } from 'react'
import type { KeyboardEvent } from 'react'
import type { BoardModel } from '../model/board'
import type { Column, Task } from '../model/types'

interface Target {
  id: string
  kind: 'column' | 'task'
  column: string
  before?: string
}

export function useKeyboardDrag(model: BoardModel, columns: Column[], tasks: Task[]) {
  const instructions = useId()
  const [target, setTarget] = useState<Target>()
  const [announcement, setAnnouncement] = useState('')
  const reset = () => setTarget(undefined)
  const title = (id: string) => columns.find((column) => column.id === id)?.title ?? 'column'

  function handle(event: KeyboardEvent<HTMLButtonElement>, source: Target) {
    const confirm = event.key === ' ' || event.key === 'Enter'
    if (confirm && !target) {
      event.preventDefault()
      setTarget(source)
      setAnnouncement('Grabbed. Use the arrow keys to move, Enter or Space to drop, or Escape to cancel.')
      return
    }
    if (!target || target.id !== source.id) return
    switch (event.key) {
      case 'Escape':
        event.preventDefault()
        reset()
        setAnnouncement('Move canceled.')
        return
      case ' ':
      case 'Enter': {
        event.preventDefault()
        const handleId = event.currentTarget.id
        if (target.kind === 'column') model.moveColumn(source.id, target.column)
        else if (target.column !== source.column || target.before !== source.id) {
          model.moveTask(source.id, target.column, target.before)
        }
        reset()
        setAnnouncement('Dropped in ' + title(target.column) + '.')
        requestAnimationFrame(() => document.getElementById(handleId)?.focus())
        return
      }
      case 'ArrowLeft':
      case 'ArrowRight': {
        event.preventDefault()
        const index = columns.findIndex((column) => column.id === target.column)
        if (index < 0) return
        const adjacent = columns[index + (event.key === 'ArrowLeft' ? -1 : 1)]
        if (!adjacent) return
        setTarget({
          ...target,
          column: adjacent.id,
          before: adjacent.id === source.column ? source.before : undefined,
        })
        setAnnouncement('Target column ' + adjacent.title + '.')
        return
      }
      case 'ArrowUp':
      case 'ArrowDown': {
        if (target.kind !== 'task') return
        event.preventDefault()
        const items = tasks.filter((task) => task.column === target.column)
        const index = target.before ? items.findIndex((task) => task.id === target.before) : items.length
        const next = items[index + (event.key === 'ArrowUp' ? -1 : 1)]
        if (!next) return
        setTarget({ ...target, before: next.id })
        setAnnouncement('Target task ' + next.title + ' in ' + title(target.column) + '.')
      }
    }
  }

  const bindings = (kind: Target['kind'], id: string, column: string) => ({
    id: 'drag-handle:' + id,
    'aria-describedby': instructions,
    'aria-pressed': target?.id === id,
    onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) =>
      handle(event, { kind, id, column, before: kind === 'task' ? id : undefined }),
    onBlur: () => {
      if (target?.id === id) reset()
    },
  })

  return { announcement, bindings, instructions, reset, target }
}

export type KeyboardDrag = ReturnType<typeof useKeyboardDrag>
