import type { PageDoc } from '../lib/types'

/** What the editor's blocks need from the workspace, also outside React (export, Markdown). */
export const editorEnv: {
  pages: PageDoc[]
  nav: (page: string) => void
  /** The page open in the editor ('' for a database row's page). */
  pageId: string
  /** The open page's editor (for export from the ⋯ menu). */
  editor: unknown
} = { pages: [], nav: () => {}, pageId: '', editor: null }

export const pageById = (id: string) => editorEnv.pages.find(p => p.id === id)

/** A page by its title (case-insensitive), or by id. */
export function pageByTitle(name: string): PageDoc | undefined {
  const n = name.trim().toLowerCase()
  if (!n) return undefined
  return editorEnv.pages.find(p => p.id === name.trim())
    ?? editorEnv.pages.find(p => (p.title || 'Untitled').trim().toLowerCase() === n)
}

/** Pages for a picker: title matches first (prefix before substring), then most recently edited. */
export function findPages(query: string, limit = 8, exclude?: string): PageDoc[] {
  const q = query.trim().toLowerCase()
  const all = editorEnv.pages.filter(p => p.id !== exclude)
  if (!q) return [...all].sort((a, b) => (b.modified > a.modified ? 1 : -1)).slice(0, limit)
  const score = (p: PageDoc) => {
    const t = (p.title || 'Untitled').toLowerCase()
    if (t === q) return 0
    if (t.startsWith(q)) return 1
    if (t.split(/\s+/).some(w => w.startsWith(q))) return 2
    if (t.includes(q)) return 3
    return 9
  }
  return all.map(p => [score(p), p] as const).filter(([s]) => s < 9)
    .sort((a, b) => a[0] - b[0] || (b[1].modified > a[1].modified ? 1 : -1)).slice(0, limit).map(([, p]) => p)
}
