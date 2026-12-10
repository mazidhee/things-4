export interface ToastAction { label: string; run: () => unknown }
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
  /** A short message at the bottom; with an action (e.g. {label: 'Undo', run}) it shows a button. */
  toast: (text: string, action?: ToastAction) => void
  /** How a to-do opens: a side panel, a window in the middle, or the whole page (as in Notion). */
  peekMode: 'side' | 'center' | 'full'
  setPeekMode: (m: 'side' | 'center' | 'full') => void
  /** Pages set to Full width. */
  isWide: (page: string) => boolean
  setWide: (page: string, wide: boolean) => void
  sidebarHidden: boolean
  toggleSidebar: () => void
  refresh: () => void
  /** Opens a page in a new tab (⌘-click), as in Notion. */
  openTab?: (page: PageID) => void
}

export const WorkspaceContext = createContext<Workspace | null>(null)

export function useWS(): Workspace {
  const ws = useContext(WorkspaceContext)
  if (!ws) throw new Error('useWS outside WorkspaceContext')
  return ws
}
