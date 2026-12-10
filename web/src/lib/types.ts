export type ListName = 'inbox' | 'today' | 'evening' | 'upcoming' | 'anytime' | 'someday' | 'logbook' | 'trash' | 'ideas'
export type Flow = 'backlog' | 'todo' | 'in-progress' | 'waiting' | 'done' | 'canceled'
export type Priority = 'none' | 'low' | 'medium' | 'high' | 'urgent'

export interface ChecklistItem { id: string; title: string; completed: boolean }

export interface Task {
  id: string
  type: 'to-do' | 'project' | 'heading' | 'idea'
  title: string
  notes: string
  status: 'open' | 'completed' | 'canceled' | 'trashed'
  list: ListName
  bucket: 'inbox' | 'anytime' | 'someday' | 'scheduled'
  index: number
  evening?: boolean
  tags: string[]
  checklist: ChecklistItem[]
  created: string
  modified: string
  'start-date'?: string
  deadline?: string
  reminder?: string
  'completed-at'?: string
  repeat?: string
  'project-id'?: string
  'area-id'?: string
  'heading-id'?: string
  project?: { id: string; title: string }
  area?: { id: string; title: string }
  state?: Flow
  priority?: Priority
  estimate_minutes?: number
  'waiting-on'?: string
  'waiting-days'?: number
  person?: string
  agent?: string
  link?: string
  repo?: string
  'left-off'?: string
  'left-off-at'?: string
  tracked_minutes?: number
  'comment-count'?: number
  'open-questions'?: number
  progress?: { done: number; total: number }
  stage?: 'raw' | 'researching' | 'ready'
  'project-status'?: 'active' | 'ongoing' | 'paused'
  icon?: string
}

export interface Area { id: string; title: string; index: number; section?: 'work' | 'personal'; icon?: string }

export interface Comment {
  id: string
  author: string
  'from-user': boolean
  kind: 'comment' | 'question' | 'update'
  text: string
  created: string
  answered?: boolean
}

/** `tide`: the tide:// link a study block Wren put on the calendar carries in its notes. */
export interface CalendarEvent { id: string; title: string; start: string; end: string; 'all-day': boolean; calendar: string; color: string; tide?: string }

/** A page's properties (AFFiNE's doc properties): tags, the day it's the journal for, custom values. */
export interface PageProps { tags?: string[]; journal?: string; custom?: Record<string, unknown> }
/** A custom page property, defined for the whole workspace (AFFiNE's workspace properties). */
export interface PagePropDef { id: string; name: string; type: 'text' | 'number' | 'checkbox' | 'date' | 'url' }

export interface PageDoc {
  id: string
  title: string
  section: 'work' | 'private' | 'journal'
  index: number
  created: string
  modified: string
  parent?: string
  icon?: string
  cover?: string
  'modified-by'?: string
  'full-width'?: boolean
  props?: PageProps
}

export interface PageFull extends PageDoc {
  markdown: string
  blocks: unknown[] | null
  children: PageDoc[]
  path: { id: string; title: string; icon: string }[]
}

export interface UIState {
  pages: PageDoc[]
  today: string
  tasks: Task[]
  areas: Area[]
  tags: { name: string; color: string }[]
  comments: Record<string, Comment[]>
  events: CalendarEvent[]
  agents: { name: string; symbol: string }[]
  scratchpad: string
  preferences: { appearance: 'system' | 'light' | 'dark'; ai: boolean }
  meta: Record<string, unknown>
  engine?: { installed: boolean; 'full-disk-access': boolean; problem: string }
  brief?: { markdown: string; source: string; written: string } | null
}
