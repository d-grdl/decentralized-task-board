import { priorities } from './types'
import type { Priority, Sort, Task } from './types'

export function filterTasks(
  tasks: Task[],
  options: {
    search: string
    priority: Priority | ''
    archived: boolean
    sort: Sort
    label?: string
    assignee?: string
  },
): Task[] {
  const query = options.search.trim().toLowerCase()
  const filtered = tasks.filter(
    (task) =>
      task.archived === options.archived &&
      (!options.priority || task.priority === options.priority) &&
      (!options.label || task.labels.includes(options.label)) &&
      (!options.assignee || task.assignee === options.assignee) &&
      (!query ||
        [task.title, task.description, ...task.labels].some((text) => text.toLowerCase().includes(query))),
  )
  switch (options.sort) {
    case 'priority':
      return filtered.sort((a, b) => priorities.indexOf(b.priority) - priorities.indexOf(a.priority))
    case 'due':
      return filtered.sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999'))
    case 'newest':
      return filtered.sort((a, b) => b.created.localeCompare(a.created))
    case 'manual':
      return filtered
  }
}
