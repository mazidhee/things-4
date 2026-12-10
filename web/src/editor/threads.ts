import { api } from '../lib/api'

// Comment threads on a page, anchored to highlighted text. Stored by Things 4 (page_comments),
// so agents can read and answer them through the API too.

export type PageComment = { id: string; author?: string; body: string; created: string }
export type Thread = { id: string; quote: string; resolved: boolean; created: string; comments: PageComment[] }

const listeners = new Set<() => void>()
let threads = new Map<string, Thread>()
let page = ''

export const threadStore = {
  /** The thread whose popover is open (its highlight shows stronger). */
  active: '' as string,
  /** Bumped on every change (a stable snapshot for useSyncExternalStore). */
  version: 0,
  subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn) } },
  get: (id: string) => threads.get(id),
  all: () => [...threads.values()],
  page: () => page,
  emit() { threadStore.version++; listeners.forEach(f => f()) },
  setActive(id: string) { threadStore.active = id; threadStore.emit() },
  async load(pageId: string) {
    page = pageId
    const list = await api<Thread[]>('GET', `/pages/${pageId}/comments`).catch(() => [] as Thread[])
    if (page !== pageId) return
    threads = new Map(list.map(t => [t.id, t]))
    threadStore.emit()
  },
  async add(thread: string, body: string, quote?: string) {
    const t = await api<Thread>('POST', `/pages/${page}/comments`, { thread, body, ...(quote ? { quote } : {}) })
    threads.set(t.id, t); threadStore.emit()
    return t
  },
  async resolve(id: string, resolved: boolean) {
    const t = await api<Thread>('PATCH', `/pages/${page}/comments/${id}`, { resolved })
    threads.set(t.id, t); threadStore.emit()
  },
  async remove(id: string) {
    await api('DELETE', `/pages/${page}/comments/${id}`)
    threads.delete(id); threadStore.emit()
  },
  async removeComment(thread: string, comment: string) {
    const t = await api<Thread | { deleted: true }>('DELETE', `/pages/${page}/comments/${thread}?comment=${comment}`)
    if ('deleted' in t) threads.delete(thread); else threads.set(t.id, t)
    threadStore.emit()
  }
}
