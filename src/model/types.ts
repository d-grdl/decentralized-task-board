export const priorities = ['Low', 'Medium', 'High', 'Urgent'] as const
export type Priority = (typeof priorities)[number]
export const colors = ['#178267', '#5174d2', '#ad6c24', '#8859c1', '#b84b61', '#63758a']
export const defaultColor = colors[0]

export interface BoardMeta {
  title: string
  description: string
  color: string
}

export interface Column {
  id: string
  title: string
  color: string
  rank: string
  limit: number
}

export interface TaskFields {
  title: string
  description: string
  priority: Priority
  labels: string[]
  due: string
  assignee: string
}

export interface Task extends TaskFields {
  id: string
  column: string
  rank: string
  archived: boolean
  created: string
  author: string
  checklist: { id: string; title: string; done: boolean }[]
  comments: Note[]
  activity: Note[]
}

export interface Note {
  id: string
  text: string
  author: string
  time: string
}

export interface BoardView extends BoardMeta {
  initialized: boolean
  columns: Column[]
  tasks: Task[]
}

export type Sort = 'manual' | 'priority' | 'due' | 'newest'
