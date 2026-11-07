import {
  DndContext,
  DragOverlay,
  PointerSensor,
  closestCenter,
  pointerWithin,
  useSensor,
  useSensors,
} from '@dnd-kit/core'
import type { CollisionDetection, DragEndEvent, DragStartEvent } from '@dnd-kit/core'
import {
  SortableContext,
  horizontalListSortingStrategy,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import {
  CalendarDays,
  CheckSquare,
  GripVertical,
  MessageSquare,
  MoreHorizontal,
  Plus,
  UserRound,
} from 'lucide-react'
import { useState } from 'react'
import type { BoardModel } from '../model/board'
import type { Column, Task } from '../model/types'
import { displayPeer } from './common'
import { useKeyboardDrag } from './keyboardDrag'
import type { KeyboardDrag } from './keyboardDrag'

const detect: CollisionDetection = (args) => {
  const kind = args.active.data.current?.kind
  const droppableContainers = args.droppableContainers.filter(
    (container) => kind !== 'column' || container.data.current?.kind === 'column',
  )
  const eligible = { ...args, droppableContainers }
  const direct = pointerWithin(eligible)
  if (direct.length)
    return direct.sort(
      (a, b) =>
        Number(a.data?.droppableContainer.data.current?.kind === 'column') -
        Number(b.data?.droppableContainer.data.current?.kind === 'column'),
    )
  return closestCenter(eligible)
}

function TaskPreview({
  task,
  names,
  open,
}: {
  task: Task
  names: Record<string, string>
  open?: () => void
}) {
  return (
    <>
      <div className="task-top">
        <span className={'priority ' + task.priority.toLowerCase()}>
          <i />
          {task.priority}
        </span>
      </div>
      {open ? (
        <button className="task-title" onClick={open}>
          {task.title}
        </button>
      ) : (
        <span className="task-title">{task.title}</span>
      )}
      {task.labels.length > 0 && (
        <div className="tags">
          {task.labels.map((label, index) => (
            <span key={label + index}>{label}</span>
          ))}
        </div>
      )}
      {(task.due || task.checklist.length > 0 || task.comments.length > 0 || task.assignee) && (
        <div className="task-meta">
          {task.due && (
            <span>
              <CalendarDays size={13} />
              {task.due}
            </span>
          )}
          {task.checklist.length > 0 && (
            <span>
              <CheckSquare size={13} />
              {task.checklist.filter((item) => item.done).length}/{task.checklist.length}
            </span>
          )}
          {task.comments.length > 0 && (
            <span>
              <MessageSquare size={13} />
              {task.comments.length}
            </span>
          )}
          {task.assignee && (
            <span title={displayPeer(task.assignee, names)}>
              <UserRound size={13} />
            </span>
          )}
        </div>
      )}
    </>
  )
}

function Card({
  task,
  names,
  open,
  locked,
  keyboard,
}: {
  task: Task
  names: Record<string, string>
  open: () => void
  locked: boolean
  keyboard: KeyboardDrag
}) {
  const drag = useSortable({
    id: 'task:' + task.id,
    data: { kind: 'task', id: task.id, column: task.column },
    disabled: locked,
  })
  return (
    <article
      className={
        'task ' +
        (drag.isDragging ? 'dragging' : '') +
        (keyboard.target?.before === task.id && keyboard.target.id !== task.id ? ' drop-target' : '')
      }
      ref={drag.setNodeRef}
      style={{ transform: CSS.Transform.toString(drag.transform), transition: drag.transition }}
    >
      {!locked && (
        <button
          ref={drag.setActivatorNodeRef}
          className="icon task-grip"
          type="button"
          {...drag.attributes}
          {...drag.listeners}
          {...keyboard.bindings('task', task.id, task.column)}
          aria-label={'Move ' + task.title}
        >
          <GripVertical size={15} />
        </button>
      )}
      <TaskPreview task={task} names={names} open={open} />
    </article>
  )
}

function Lane({
  column,
  tasks,
  total,
  names,
  open,
  edit,
  add,
  locked,
  keyboard,
}: {
  column: Column
  tasks: Task[]
  total: number
  names: Record<string, string>
  locked: boolean
  open: (task: string) => void
  edit: () => void
  add: () => void
  keyboard: KeyboardDrag
}) {
  const drag = useSortable({
    id: 'col:' + column.id,
    data: { kind: 'column', id: column.id, column: column.id },
  })
  return (
    <section
      className={
        'lane' +
        (drag.isOver || keyboard.target?.column === column.id ? ' drop-target' : '') +
        (drag.isDragging ? ' dragging' : '')
      }
      aria-label={column.title}
      ref={drag.setNodeRef}
      style={{ transform: CSS.Transform.toString(drag.transform), transition: drag.transition }}
    >
      <header className="lane-head">
        <button
          className="icon column-grip"
          ref={drag.setActivatorNodeRef}
          {...drag.attributes}
          {...drag.listeners}
          {...keyboard.bindings('column', column.id, column.id)}
          aria-label={'Reorder ' + column.title}
        >
          <GripVertical size={16} />
        </button>
        <span className="dot" style={{ backgroundColor: column.color }} />
        <h2>{column.title}</h2>
        <span
          className={'count ' + (column.limit > 0 && total > column.limit ? 'over-limit' : '')}
          aria-label={total + ' tasks' + (column.limit ? ', limit ' + column.limit : '')}
        >
          {taskCount(tasks.length, total)}
          {column.limit > 0 && ' / ' + column.limit}
        </span>
        <button className="icon" aria-label={'Edit column ' + column.title} onClick={edit}>
          <MoreHorizontal size={17} />
        </button>
      </header>
      <div className="lane-cards">
        <SortableContext
          items={tasks.map((task) => 'task:' + task.id)}
          strategy={verticalListSortingStrategy}
        >
          {tasks.map((task) => (
            <Card
              key={task.id}
              task={task}
              names={names}
              open={() => open(task.id)}
              locked={locked}
              keyboard={keyboard}
            />
          ))}
        </SortableContext>
        {!tasks.length && <div className="drop-hint">{total ? 'No matching tasks' : 'No tasks yet'}</div>}
      </div>
      <button className="lane-add" onClick={add}>
        <Plus size={16} /> Add task
      </button>
    </section>
  )
}

const taskCount = (filtered: number, total: number) =>
  filtered === total ? total : filtered + ' of ' + total

export function BoardGrid({
  model,
  columns,
  tasks,
  all,
  names,
  locked,
  open,
  add,
  edit,
  addColumn,
}: {
  model: BoardModel
  columns: Column[]
  tasks: Task[]
  all: Task[]
  names: Record<string, string>
  locked: boolean
  open: (id: string) => void
  add: (column: string) => void
  edit: (column: string) => void
  addColumn: () => void
}) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }))
  const keyboard = useKeyboardDrag(model, columns, tasks)
  const [active, setActive] = useState<string>()
  const [movingColumn, setMovingColumn] = useState<string>()
  const movedTask = tasks.find((task) => task.id === active)
  const movedColumn = columns.find((column) => column.id === movingColumn)
  const reset = () => {
    setActive(undefined)
    setMovingColumn(undefined)
  }
  const start = ({ active }: DragStartEvent) => {
    keyboard.reset()
    if (active.data.current?.kind === 'column') setMovingColumn(active.data.current.id as string)
    else setActive(active.data.current?.id as string | undefined)
  }
  const end = ({ active, over }: DragEndEvent) => {
    reset()
    if (!over || active.id === over.id) return
    const source = active.data.current
    const target = over.data.current
    if (!source || !target) return
    if (source.kind === 'column') model.moveColumn(source.id as string, target.column as string)
    else
      model.moveTask(
        source.id as string,
        target.column as string,
        target.kind === 'task' ? (target.id as string) : undefined,
      )
  }
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={detect}
      onDragStart={start}
      onDragEnd={end}
      onDragCancel={reset}
    >
      <p className="sr-only" id={keyboard.instructions}>
        Grab with Enter or Space. Move with arrow keys. Drop with Enter or Space. Cancel with Escape.
      </p>
      <p className="sr-only" role="status">
        {keyboard.announcement}
      </p>
      <div className="lanes">
        <SortableContext
          items={columns.map((column) => 'col:' + column.id)}
          strategy={horizontalListSortingStrategy}
        >
          {columns.map((column) => (
            <Lane
              key={column.id}
              column={column}
              tasks={tasks.filter((task) => task.column === column.id)}
              total={all.filter((task) => task.column === column.id).length}
              locked={locked}
              keyboard={keyboard}
              names={names}
              open={open}
              add={() => add(column.id)}
              edit={() => edit(column.id)}
            />
          ))}
        </SortableContext>
        <button className="new-lane" onClick={addColumn}>
          <Plus size={16} /> New column
        </button>
      </div>
      <DragOverlay dropAnimation={null}>
        {movedTask && (
          <article className="task overlay">
            <TaskPreview task={movedTask} names={names} />
          </article>
        )}
        {movedColumn && (
          <div className="column-overlay">
            <span className="dot" style={{ backgroundColor: movedColumn.color }} />
            {movedColumn.title}
          </div>
        )}
      </DragOverlay>
    </DndContext>
  )
}
