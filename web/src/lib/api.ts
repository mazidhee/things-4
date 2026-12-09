// Talks to Things 4. Inside the Mac app, messages go straight to the app's API
// (window.webkit.messageHandlers.things); in a browser during development they go
// over HTTP to the running app, using the token passed as ?token=… in the URL.

type Reply = { status: number; body: unknown }
type Pending = { resolve: (r: Reply) => void }

declare global {
  interface Window {
    __THINGS_NATIVE__?: boolean
    __thingsReply?: (id: number, status: number, body: unknown) => void
    __thingsChanged?: () => void
    webkit?: { messageHandlers?: { things?: { postMessage: (m: unknown) => void } } }
  }
}

const pending = new Map<number, Pending>()
let nextID = 1

window.__thingsReply = (id, status, body) => {
  const p = pending.get(id)
  if (!p) return
  pending.delete(id)
  p.resolve({ status, body })
}

const native = () => window.webkit?.messageHandlers?.things

export class APIError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

async function send(method: string, path: string, body?: unknown): Promise<Reply> {
  const handler = native()
  if (handler) {
    const id = nextID++
    return new Promise(resolve => {
      pending.set(id, { resolve })
      handler.postMessage({ id, method, path, body: body ?? null })
    })
  }
  const params = new URLSearchParams(location.search)
  const base = params.get('api') ?? 'http://127.0.0.1:21842/v1'
  const res = await fetch(base + path, {
    method,
    headers: { Authorization: `Bearer ${params.get('token') ?? ''}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
  })
  const text = await res.text()
  return { status: res.status, body: text ? JSON.parse(text) : null }
}

export async function api<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
  const reply = await send(method, path, body)
  if (reply.status >= 400) {
    const message = (reply.body as { error?: string } | null)?.error ?? `Things 4 said ${reply.status}`
    throw new APIError(reply.status, message)
  }
  return reply.body as T
}

/** Things only the Mac app can do: Quick Entry, Settings, the classic design, undo. */
export function nativeAction(action: string, extra: Record<string, unknown> = {}) {
  native()?.postMessage({ native: action, ...extra })
}

export const isNative = () => !!native()
