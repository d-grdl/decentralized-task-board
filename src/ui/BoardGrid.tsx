import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  pointerWithin,
  useSensor,
  useSensors,
} from '@dnd-kit/core'
import type {
  CollisionDetection,
  DragEndEvent,
  DragStartEvent,
  KeyboardCoordinateGetter,
} from '@dnd-kit/core'
import {
  SortableContext,
  horizontalListSortingStrategy,
  sortableKeyboardCoordinates,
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

const keyboardCoordinates: KeyboardCoordinateGetter = (event, args) => {
  const { active, collisionRect, droppableContainers, droppableRects, over } = args.context
  const horizontal = event.code === 'ArrowLeft' || event.code === 'ArrowRight'
  if (!horizontal) {
    if (active?.data.current?.kind !== 'column') return sortableKeyboardCoordinates(event, args)
    return
  }
  if (!active || !collisionRect) return
  event.preventDefault()
  const column = over?.data.current?.column ?? active.data.current?.column
  const lanes = droppableContainers
    .getEnabled()
    .flatMap((lane) => {
      const rect = droppableRects.get(lane.id)
      return lane.data.current?.kind === 'column' && rect ? [{ lane, rect }] : []
    })
    .sort((a, b) => a.rect.left - b.rect.left)
  const index = lanes.findIndex(({ lane }) => lane.data.current?.column === column)
  if (index < 0) return
  const target = lanes[index + (event.code === 'ArrowRight' ? 1 : -1)]?.rect
  if (!target) return
  return {
    x: target.left + (target.width - collisionRect.width) / 2,
    y: target.top + (target.height - collisionRect.height) / 2,
  }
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
}: {
  task: Task
  names: Record<string, string>
  open: () => void
  locked: boolean
}) {
  const drag = useSortable({
    id: 'task:' + task.id,
    data: { kind: 'task', id: task.id, column: task.column },
    disabled: locked,
  })
  return (
    <article
      className={'task ' + (drag.isDragging ? 'dragging' : '')}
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
}: {
  column: Column
  tasks: Task[]
  total: number
  names: Record<string, string>
  locked: boolean
  open: (task: string) => void
  edit: () => void
  add: () => void
}) {
  const drag = useSortable({
    id: 'col:' + column.id,
    data: { kind: 'column', id: column.id, column: column.id },
  })
  return (
    <section
      className={'lane' + (drag.isOver ? ' drop-target' : '') + (drag.isDragging ? ' dragging' : '')}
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
            <Card key={task.id} task={task} names={names} open={() => open(task.id)} locked={locked} />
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
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: keyboardCoordinates, scrollBehavior: 'auto' }),
  )
  const [active, setActive] = useState<string>()
  const [movingColumn, setMovingColumn] = useState<string>()
  const movedTask = tasks.find((task) => task.id === active)
  const movedColumn = columns.find((column) => column.id === movingColumn)
  const reset = () => {
    setActive(undefined)
    setMovingColumn(undefined)
  }
  const start = ({ active }: DragStartEvent) => {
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
