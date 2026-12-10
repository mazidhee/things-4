import { api } from './api'
import type { Workspace } from './context'
import type { PageDoc, Task, UIState } from './types'

// Destructive actions happen at once and offer Undo (a toast button, or ⌘Z right after) instead of
// asking first, as in Notion and Things. Each undo really puts things back through the API.

type Entry = { run: () => Promise<unknown> | unknown; at: number }
let last: Entry | null = null
/** How long ⌘Z keeps meaning "undo that" after an action. */
const WINDOW_MS = 12_000

/** Shows `text` with an Undo button and remembers it for ⌘Z. */
export function offerUndo(ws: Pick<Workspace, 'toast'>, text: string, run: () => Promise<unknown> | unknown) {
  const entry: Entry = { run, at: Date.now() }
  last = entry
  ws.toast(text, { label: 'Undo', run: () => { if (last !== entry) return; last = null; return run() } })
}

/** The pending undo, if the last action was recent enough; taking it uses it up. */
export function takeUndo(): Entry['run'] | null {
  if (!last || Date.now() - last.at > WINDOW_MS) return null
  const run = last.run
  last = null
  return run
}

/** Forgets the pending undo (another change happened that ⌘Z should reach instead). */
export function dropUndo() { last = null }

const quote = (s: string, fallback: string) => `“${(s || fallback).length > 40 ? (s || fallback).slice(0, 38) + '…' : s || fallback}”`

/** Moves a to-do or project (with its to-dos) to the Trash; Undo restores each as it was. */
export async function trashTask(ws: Workspace, task: Task) {
  const kids = task.type === 'project'
    ? ws.state.tasks.filter(t => t['project-id'] === task.id && t.status !== 'trashed').map(t => ({ id: t.id, status: t.status }))
    : []
  const wasOn = ws.page === 'project:' + task.id
  await api('DELETE', `/tasks/${task.id}`)
  if (ws.peek === task.id) ws.openPeek(null)
  if (wasOn) ws.nav('home')
  ws.refresh()
  const label = task.type === 'project' ? 'project' : 'to-do'
  offerUndo(ws, `Moved ${quote(task.title, label === 'project' ? 'New Project' : 'New To-Do')} to the Trash`, async () => {
    // The project first, so its to-dos go back inside it.
    await api('POST', `/tasks/${task.id}/restore`, { status: task.status === 'trashed' ? 'open' : task.status })
    for (const k of kids) await api('POST', `/tasks/${k.id}/restore`, { status: k.status })
    ws.refresh()
    if (wasOn) ws.nav('project:' + task.id)
    ws.toast(`Restored ${quote(task.title, label)}`)
  })
}

/** All pages under `id` (not including it). */
function descendants(pages: PageDoc[], id: string) {
  const out: string[] = []
  const walk = (p: string) => pages.filter(x => x.parent === p).forEach(x => { out.push(x.id); walk(x.id) })
  walk(id)
  return out
}

/** Moves a page and its sub-pages to the Trash; Undo brings back exactly what was moved. */
export async function trashPage(ws: Workspace, id: string) {
  const page = ws.state.pages.find(p => p.id === id)
  const inside = new Set([id, ...descendants(ws.state.pages, id)])
  // Pages already in the Trash before this stay there after Undo.
  const before = await api<{ id: string }[]>('GET', '/pages?trashed=1').catch(() => [])
  const wasOn = ws.page.startsWith('page:') && inside.has(ws.page.slice(5))
  const was = ws.page
  await api('DELETE', `/pages/${id}`)
  if (wasOn) ws.nav('home')
  ws.refresh()
  offerUndo(ws, `Moved ${quote(page?.title ?? '', 'Untitled')} to the Trash`, async () => {
    await api('PATCH', `/pages/${id}`, { trashed: false })
    const now = new Set((await api<PageDoc[]>('GET', '/pages')).map(p => p.id))
    for (const b of before) if (b.id !== id && now.has(b.id)) await api('PATCH', `/pages/${b.id}`, { trashed: true })
    ws.refresh()
    if (wasOn) ws.nav(was)
    ws.toast(`Restored ${quote(page?.title ?? '', 'Untitled')}`)
  })
}

/** Deletions that can't be taken back once done (delete forever, meeting notes) wait until the
 *  Undo toast has gone; `onGone` hides the item meanwhile and shows it again on Undo. */
export function deferDelete(ws: Pick<Workspace, 'toast'>, text: string, onGone: (gone: boolean) => void, commit: () => Promise<unknown>) {
  let undone = false
  onGone(true)
  const timer = window.setTimeout(() => { if (!undone) void commit().catch(() => {}) }, 6500)
  offerUndo(ws, text, () => { undone = true; window.clearTimeout(timer); onGone(false) })
}

export function deletePageForever(ws: Workspace, p: { id: string; title: string }, onGone: (gone: boolean) => void) {
  deferDelete(ws, `Deleted ${quote(p.title, 'Untitled')} forever`, onGone, async () => { await api('DELETE', `/pages/${p.id}?forever=1`); ws.refresh() })
}

/** Moves to-dos an agent just made to the Trash; Undo brings them back. */
export async function trashMany(ws: Pick<Workspace, 'toast' | 'refresh'>, tasks: Pick<Task, 'id' | 'status'>[], text: string, after?: () => void) {
  for (const t of tasks) await api('DELETE', `/tasks/${t.id}`)
  ws.refresh()
  offerUndo(ws, text, async () => {
    for (const t of tasks) await api('POST', `/tasks/${t.id}/restore`, { status: t.status === 'trashed' ? 'open' : t.status })
    ws.refresh()
    after?.()
  })
}

/** For tests and first-run: true while the workspace holds only what Things 4 put there itself. */
export const SEEDED = new Set([
  'Press ⌘N to add a to-do', 'Press Return on a to-do to open it', 'Drag to-dos to reorder them', 'Press ⌃Space anywhere for Quick Entry',
  'Open Settings with ⌘, to pick Light or Dark', 'Right-click a to-do for every action', 'Explore the Today list', 'Wind down',
  'Write down the first thing on your mind', 'Welcome to Things 4'
])
export const ownTodos = (s: UIState) => s.tasks.filter(t => (t.type === 'to-do' || t.type === 'project') && t.status !== 'trashed' && !SEEDED.has(t.title))
