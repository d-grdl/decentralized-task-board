import { useState } from 'react'
import type { FormEvent } from 'react'
import { Archive, ChevronDown, Copy, CornerDownLeft, Plus, Trash2 } from 'lucide-react'
import { priorities } from '../model/types'
import type { Column, Task, TaskFields } from '../model/types'
import type { BoardModel } from '../model/board'
import { displayPeer, Markdown, Modal } from './common'

const empty: TaskFields = {
  title: '',
  description: '',
  due: '',
  labels: [],
  priority: 'Medium',
  assignee: '',
}

export function TaskEditor({
  task,
  initialColumn,
  columns,
  members,
  names,
  model,
  close,
}: {
  task?: Task
  initialColumn: string
  columns: Column[]
  members: string[]
  names: Record<string, string>
  model: BoardModel
  close: () => void
}) {
  const [initial] = useState(() => ({
    title: task?.title ?? '',
    description: task?.description ?? '',
    due: task?.due ?? '',
    labels: task?.labels ?? [],
    priority: task?.priority ?? 'Medium',
    assignee: task?.assignee ?? '',
    column: task?.column ?? initialColumn,
  }))
  const [draft, setDraft] = useState(initial)
  const [labels, setLabels] = useState(initial.labels.join(', '))
  const [preview, setPreview] = useState(false)
  const patch = <K extends keyof typeof draft>(key: K, value: (typeof draft)[K]) =>
    setDraft((current) => ({ ...current, [key]: value }))

  function submit(event: FormEvent) {
    event.preventDefault()
    const title = draft.title.trim()
    if (!title || (!task && !draft.column)) return
    const fields: TaskFields = {
      ...empty,
      title,
      description: draft.description,
      priority: draft.priority,
      due: draft.due,
      assignee: draft.assignee,
      labels: [
        ...new Set(
          labels
            .split(',')
            .map((label) => label.trim().slice(0, 30))
            .filter(Boolean),
        ),
      ].slice(0, 12),
    }
    if (task) {
      const changes = Object.fromEntries(
        Object.entries(fields).filter(
          ([key, value]) => JSON.stringify(value) !== JSON.stringify(initial[key as keyof TaskFields]),
        ),
      ) as Partial<TaskFields>
      model.editTask(task.id, changes)
      if (draft.column !== initial.column) model.moveTask(task.id, draft.column)
    } else model.addTask(draft.column, fields)
    close()
  }

  function duplicate() {
    if (!task || !(task.column || columns[0]?.id)) return
    const { description, priority, labels, due, assignee, checklist } = task
    model.addTask(
      task.column || columns[0].id,
      {
        title: (task.title + ' (copy)').slice(0, 120),
        description,
        priority,
        labels,
        due,
        assignee,
      },
      checklist,
    )
    close()
  }

  return (
    <Modal title={task ? 'Task details' : 'New task'} close={close} wide>
      <form className="stack task-form" onSubmit={submit}>
        <label>
          Title
          <input
            required
            autoFocus
            maxLength={120}
            value={draft.title}
            onChange={(e) => patch('title', e.target.value)}
          />
        </label>
        <div className="fields">
          <label>
            Column
            <select
              disabled={task?.archived}
              value={draft.column}
              onChange={(e) => patch('column', e.target.value)}
            >
              {columns.map((column) => (
                <option value={column.id} key={column.id}>
                  {column.title}
                </option>
              ))}
            </select>
          </label>
          <label>
            Priority
            <select
              value={draft.priority}
              onChange={(e) => patch('priority', e.target.value as TaskFields['priority'])}
            >
              {priorities.map((priority) => (
                <option key={priority}>{priority}</option>
              ))}
            </select>
          </label>
          <label>
            Due date
            <input type="date" value={draft.due} onChange={(e) => patch('due', e.target.value)} />
          </label>
          <label>
            Assignee
            <select value={draft.assignee} onChange={(e) => patch('assignee', e.target.value)}>
              <option value="">Unassigned</option>
              {[...new Set([...members, ...(draft.assignee ? [draft.assignee] : [])])].map((id) => (
                <option value={id} key={id}>
                  {displayPeer(id, names)}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label>
          Labels
          <input
            placeholder="Design, release"
            maxLength={380}
            value={labels}
            onChange={(e) => setLabels(e.target.value)}
          />
        </label>
        <div className="description-field">
          <div className="split">
            <label htmlFor="task-description">Description</label>
            <button type="button" className="ghost small" onClick={() => setPreview(!preview)}>
              {preview ? 'Edit Markdown' : 'Preview Markdown'}
            </button>
          </div>
          {preview ? (
            <Markdown value={draft.description || 'No description.'} />
          ) : (
            <textarea
              id="task-description"
              maxLength={16000}
              rows={4}
              value={draft.description}
              onChange={(e) => patch('description', e.target.value)}
            />
          )}
        </div>
        <div className="actions">
          <button type="submit" className="primary">
            {task ? 'Save task' : 'Add task'}
          </button>
        </div>
      </form>
      {task && (
        <>
          <TaskDiscussion task={task} names={names} model={model} />
          <footer className="task-actions">
            <button onClick={duplicate}>
              <Copy size={15} />
              Duplicate
            </button>
            <button
              onClick={() => {
                model.archiveTask(task.id, !task.archived)
                close()
              }}
            >
              <Archive size={15} />
              {task.archived ? 'Restore' : 'Archive'}
            </button>
            <button
              className="danger"
              onClick={() => {
                if (window.confirm('Delete this task for all board participants?')) {
                  model.deleteTask(task.id)
                  close()
                }
              }}
            >
              <Trash2 size={15} />
              Delete task
            </button>
          </footer>
        </>
      )}
    </Modal>
  )
}

function TaskDiscussion({
  task,
  model,
  names,
}: {
  task: Task
  model: BoardModel
  names: Record<string, string>
}) {
  const [item, setItem] = useState('')
  const [comment, setComment] = useState('')
  const latest = task.activity.at(-1)
  return (
    <div className="discussion stack">
      <section>
        <h3>
          Checklist{' '}
          <span className="count">
            {task.checklist.filter((entry) => entry.done).length} / {task.checklist.length}
          </span>
        </h3>
        {task.checklist.map((entry) => (
          <div className="check-row" key={entry.id}>
            <input
              type="checkbox"
              checked={entry.done}
              aria-label={'Complete ' + entry.title}
              onChange={(e) => model.editChecklist(task.id, entry.id, { done: e.target.checked })}
            />
            <input
              className={entry.done ? 'check-done' : ''}
              aria-label={'Edit checklist item ' + entry.title}
              maxLength={120}
              key={entry.title}
              defaultValue={entry.title}
              onBlur={(e) => {
                const title = e.target.value.trim()
                if (title) model.editChecklist(task.id, entry.id, { title })
                else e.target.value = entry.title
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur()
              }}
            />
            <button
              type="button"
              className="icon danger"
              aria-label={'Remove ' + entry.title}
              onClick={() => model.editChecklist(task.id, entry.id, { deleted: true })}
            >
              <Trash2 size={15} />
            </button>
          </div>
        ))}
        <form
          className="inline-form"
          onSubmit={(e) => {
            e.preventDefault()
            if (item.trim()) {
              model.addChecklist(task.id, item.trim())
              setItem('')
            }
          }}
        >
          <input
            aria-label="New checklist item"
            placeholder="Add a checklist item"
            maxLength={120}
            value={item}
            onChange={(e) => setItem(e.target.value)}
          />
          <button aria-label="Add checklist item">
            <Plus size={16} />
          </button>
        </form>
      </section>
      <section>
        <h3>
          Comments <span className="count">{task.comments.length}</span>
        </h3>
        {task.comments.map((note) => (
          <article className="comment" key={note.id}>
            <div className="split">
              <strong>{displayPeer(note.author, names)}</strong>
              <time>{date(note.time)}</time>
            </div>
            <Markdown value={note.text} />
          </article>
        ))}
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault()
            if (comment.trim()) {
              model.comment(task.id, comment.trim())
              setComment('')
            }
          }}
        >
          <textarea
            aria-label="New comment"
            placeholder="Write a comment in Markdown"
            maxLength={8000}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
          />
          <div className="actions">
            <button disabled={!comment.trim()}>
              <CornerDownLeft size={15} /> Post comment
            </button>
          </div>
        </form>
      </section>
      <details>
        <summary>
          <ChevronDown size={15} /> Activity history
        </summary>
        <p className="muted">
          Created {date(task.created)} by {displayPeer(task.author, names)}.
        </p>
        {latest && (
          <p className="muted">
            Last activity {date(latest.time)} by {displayPeer(latest.author, names)}.
          </p>
        )}
        <ul>
          {[...task.activity].reverse().map((note) => (
            <li key={note.id}>
              {note.text} · {displayPeer(note.author, names)} · {date(note.time)}
            </li>
          ))}
        </ul>
      </details>
    </div>
  )
}

function date(value: string) {
  const time = new Date(value)
  return Number.isFinite(time.valueOf())
    ? time.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
    : 'Unknown time'
}
