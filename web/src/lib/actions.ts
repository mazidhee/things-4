import { api } from './api'
import type { Task } from './types'

// Every change goes through Things 4's API, so the app's undo, sync and agents see it.

export const complete = (id: string) => api('POST', `/tasks/${id}/complete`)
export const reopen = (id: string) => api('POST', `/tasks/${id}/reopen`)
export const toggle = (t: Task) => (t.status === 'open' ? complete(t.id) : reopen(t.id))
export const cancel = (id: string) => api('PATCH', `/tasks/${id}`, { canceled: true })
export const trash = (id: string) => api('DELETE', `/tasks/${id}`)
export const update = (id: string, changes: Record<string, unknown>) => api<Task>('PATCH', `/tasks/${id}`, changes)
export const comment = (id: string, text: string) => api('POST', `/tasks/${id}/comments`, { text, 'from-user': true })

/** Where a new to-do goes: a list ("today", "evening", "anytime", "someday", "inbox"),
 *  a project, a heading in a project, or a day. */
export type Target =
  | { kind: 'list'; list: 'inbox' | 'today' | 'evening' | 'anytime' | 'someday' }
  | { kind: 'project'; id: string; heading?: string }
  | { kind: 'area'; id: string }
  | { kind: 'date'; day: string }

export async function addTodo(title: string, target: Target): Promise<Task> {
  const body: Record<string, unknown> = { title }
  switch (target.kind) {
    case 'list': if (target.list !== 'inbox') body.when = target.list; break
    case 'project': body['list-id'] = target.id; if (target.heading) body['heading-id'] = target.heading; break
    case 'area': body['list-id'] = target.id; break
    case 'date': body.when = target.day; break
  }
  const created = await api<Task[]>('POST', '/tasks', body)
  return created[0]
}

export const toggleChecklistItem = (id: string, item: string) => api('PATCH', `/tasks/${id}`, { 'toggle-checklist-item': item })
