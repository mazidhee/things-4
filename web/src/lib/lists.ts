import type { Task, UIState } from './types'

// The same lists as the classic app. Things decides which list a to-do is in (`list`),
// so both designs always agree.

export const isOpen = (t: Task) => t.status === 'open'
export const todos = (s: UIState) => s.tasks.filter(t => t.type === 'to-do')
const byIndex = (a: Task, b: Task) => a.index - b.index

export function inbox(s: UIState) {
  return todos(s).filter(t => isOpen(t) && t.list === 'inbox').sort(byIndex)
}

export function today(s: UIState) {
  return todos(s).filter(t => isOpen(t) && (t.list === 'today' || t.list === 'evening')).sort(byIndex)
}

export function upcoming(s: UIState) {
  return todos(s).filter(t => isOpen(t) && t.list === 'upcoming')
    .sort((a, b) => (a['start-date'] ?? '').localeCompare(b['start-date'] ?? '') || byIndex(a, b))
}

export function anytime(s: UIState) {
  return todos(s).filter(t => isOpen(t) && ['anytime', 'today', 'evening'].includes(t.list)).sort(byIndex)
}

export function someday(s: UIState) {
  return s.tasks.filter(t => (t.type === 'to-do' || t.type === 'project') && isOpen(t) && t.list === 'someday').sort(byIndex)
}

export function logbook(s: UIState) {
  return s.tasks.filter(t => (t.type === 'to-do' || t.type === 'project') && (t.status === 'completed' || t.status === 'canceled'))
    .sort((a, b) => (b['completed-at'] ?? '').localeCompare(a['completed-at'] ?? ''))
}

export function trashed(s: UIState) {
  return s.tasks.filter(t => t.status === 'trashed' && t.type !== 'heading')
}

export function active(s: UIState) {
  return todos(s).filter(t => isOpen(t) && (t.state === 'in-progress' || t.state === 'waiting'))
}

export function projects(s: UIState, areaID?: string | null) {
  return s.tasks.filter(t => t.type === 'project' && isOpen(t) && (areaID === undefined || (t['area-id'] ?? null) === areaID))
    .sort(byIndex)
}

export function children(s: UIState, projectID: string) {
  return s.tasks.filter(t => t['project-id'] === projectID && t.type === 'to-do' && t.status !== 'trashed').sort(byIndex)
}

export function headings(s: UIState, projectID: string) {
  return s.tasks.filter(t => t['project-id'] === projectID && t.type === 'heading' && t.status !== 'trashed').sort(byIndex)
}

export function areaTodos(s: UIState, areaID: string) {
  return todos(s).filter(t => isOpen(t) && t['area-id'] === areaID && !t['project-id']).sort(byIndex)
}

export function ideas(s: UIState) {
  return s.tasks.filter(t => t.type === 'idea' && isOpen(t)).sort(byIndex)
}

export function openQuestions(s: UIState, id: string) {
  return (s.comments[id] ?? []).filter(c => c.kind === 'question' && !c.answered && !c['from-user'])
}

/** Every open to-do an agent asked you about, newest question first. */
export function waitingOnYou(s: UIState) {
  return s.tasks.filter(t => isOpen(t) && openQuestions(s, t.id).length)
    .map(t => ({ task: t, question: openQuestions(s, t.id).slice(-1)[0] }))
    .sort((a, b) => b.question.created.localeCompare(a.question.created))
}

export function place(t: Task): string {
  return t.project?.title ?? t.area?.title ?? ''
}

export function progress(s: UIState, projectID: string) {
  const kids = children(s, projectID)
  const done = kids.filter(t => t.status === 'completed' || t.status === 'canceled').length
  return { done, total: kids.length, ratio: kids.length ? done / kids.length : 0 }
}

/** Scratchpad lines not yet turned into to-dos (not struck through). */
export function scratchpadOpenLines(text: string) {
  return text.split('\n').filter(l => l.trim() && !l.trim().startsWith('#') && !l.includes('~~')).length
}
