import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { BoardAccess } from '../sync/api'
import type { BoardMeta } from '../model/types'

export interface ListedBoard extends BoardAccess {
  meta?: BoardMeta
}

interface WorkspaceState {
  selected: string
  identity: string
  boards: ListedBoard[]
  theme: 'light' | 'dark'
  name: string
  avatar: string
  select: (id: string) => void
  setCatalog: (id: string, boards: BoardAccess[]) => void
  setMeta: (id: string, meta: BoardMeta) => void
  setTheme: (value: 'light' | 'dark') => void
  setProfile: (name: string, avatar: string) => void
}

export const useWorkspace = create<WorkspaceState>()(
  persist(
    (set) => ({
      selected: '',
      identity: '',
      boards: [],
      theme: 'light',
      name: '',
      avatar: '',
      select: (selected) => set({ selected }),
      setCatalog: (identity, remote) =>
        set((state) => {
          if (state.identity && state.identity !== identity) return state
          const boards = remote.map((board) => ({
            ...board,
            meta: state.boards.find((old) => old.id === board.id)?.meta,
          }))
          return {
            identity,
            boards,
            selected: boards.some((board) => board.id === state.selected)
              ? state.selected
              : (boards[0]?.id ?? ''),
          }
        }),
      setMeta: (id, meta) =>
        set((state) => ({
          boards: state.boards.map((board) => (board.id === id ? { ...board, meta } : board)),
        })),
      setTheme: (theme) => set({ theme }),
      setProfile: (name, avatar) => set({ name, avatar }),
    }),
    { name: 'dtb-workspace-v1' },
  ),
)
