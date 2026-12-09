import { createContext, useContext } from 'react'
import type { UIState } from './types'

export type PageID = string // 'home' | 'brief' | 'inbox' | 'tasks' | 'upcoming' | 'scratchpad' | 'ideas' | 'project:ID' | 'area:ID' | 'tag:NAME' | 'agent:NAME'

export interface Workspace {
  state: UIState
  page: PageID
  nav: (page: PageID) => void
  peek: string | null
  openPeek: (id: string | null) => void
  /** To-dos ticked on this page stay visible (struck through) until you leave it, like Things. */
  justDone: Set<string>
  markDone: (id: string) => void
  toast: (text: string) => void
  refresh: () => void
}

export const WorkspaceContext = createContext<Workspace | null>(null)

export function useWS(): Workspace {
  const ws = useContext(WorkspaceContext)
  if (!ws) throw new Error('useWS outside WorkspaceContext')
  return ws
}
