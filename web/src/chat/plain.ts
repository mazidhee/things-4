// Plain's server, reached through Things 4's plain-embed:// scheme handler (it adds Plain's token,
// streams responses and answers CORS preflights), so the page never sees the token.

export const PLAIN = 'plain-embed://app'

export interface PlainAgent { id: string; name: string }
export interface Artifact { id: string; name?: string; mimeType?: string; url?: string }
export interface AnswerChoice { id: string; label: string; description?: string }
export interface Approval {
  id: string
  state: 'pending' | 'working' | 'done' | 'declined' | 'expired' | 'uncertain'
  failure?: string
  title: string
  decline?: string
  app: string
  fields?: Array<{ label: string; value: string }>
  body?: string
  approve?: string
}
export interface Message {
  id: string
  role: 'user' | 'assistant'
  text: string
  displayText?: string
  turnId: string | null
  createdAt: string
  attachments: Artifact[]
  streamId?: string | null
  answerChoices?: { options: AnswerChoice[]; multiple: boolean }
  answerChoicesPending?: boolean
  choiceAnswer?: { choiceIds: string[]; text?: string }
  approval?: Approval
  cardAnswer?: true
  cardChoice?: true
  retryable?: boolean
}
export interface Turn { id: string; status: string; source: string; createdAt: string; finishedAt?: string | null; error?: string | null }
export interface Activity { turnId: string; agentId?: string | null; title: string | null; step: string | null; doing: 'queued' | 'model' | 'tool'; tool?: string; background?: true }
export interface ChatState {
  threadId: string
  chatClearedAt?: string
  messages: Message[]
  turns: Turn[]
  activity?: Activity[]
  hasEarlierMessages?: boolean
}
export interface ChatSummary { id: string; agentId: string | null; title: string; lastAt: string; current: boolean }
export interface TurnStep { id: string; tool: string; site: string | null; detail: string | null; ok: boolean; ms: number | null; visited?: string[] }
/** A site the agent really opened this turn (host without www., up to 10 of its URLs). */
export interface OpenedSite { host: string; urls: string[] }
export interface TurnSteps { turnId: string; ms: number | null; steps: TurnStep[]; opened?: OpenedSite[] }

export class PlainError extends Error { constructor(message: string, readonly status: number) { super(message) } }

const isRaw = (b: unknown): b is { raw: ArrayBuffer; type: string } => typeof b === 'object' && b !== null && (b as { raw?: unknown }).raw instanceof ArrayBuffer

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response
  try {
    res = await fetch(PLAIN + path, {
      method,
      headers: body === undefined || body instanceof FormData ? undefined : { 'Content-Type': isRaw(body) ? body.type : 'application/json' },
      body: body === undefined ? undefined : body instanceof FormData ? body : isRaw(body) ? body.raw : JSON.stringify(body),
    })
  } catch {
    throw new PlainError('Plain isn’t answering.', 0)
  }
  const text = await res.text()
  const json = text ? (() => { try { return JSON.parse(text) } catch { return undefined } })() : undefined
  if (!res.ok) throw new PlainError((json as { error?: string } | undefined)?.error ?? `Plain answered ${res.status}.`, res.status)
  return json as T
}

const q = (agentId: string | null) => (agentId ? `?agentId=${encodeURIComponent(agentId)}` : '')

export const plain = {
  agents: () => call<PlainAgent[] | { agents: PlainAgent[] }>('GET', '/api/agents').then(r => (Array.isArray(r) ? r : r.agents ?? [])),
  state: (agentId: string | null) => call<ChatState>('GET', '/api/state' + q(agentId)),
  chats: () => call<{ chats: ChatSummary[] }>('GET', '/api/chats').then(r => r.chats ?? []),
  pastChat: (id: string) => call<{ messages: Message[] }>('GET', `/api/chats/${encodeURIComponent(id)}`),
  newChat: (agentId: string | null) => call<unknown>('POST', '/api/chats', agentId ? { agentId } : {}),
  stop: (agentId: string | null) => call<unknown>('POST', '/api/thread/stop', agentId ? { agentId } : {}),
  steps: (turnIds: string[]) =>
    turnIds.length ? call<{ turns: TurnSteps[] }>('GET', `/api/turn-steps?ids=${turnIds.map(encodeURIComponent).join(',')}`).then(r => r.turns ?? []) : Promise.resolve([]),
  upload: async (file: File) => {
    // Built by hand as bytes: WebKit hands a FormData body to the app's scheme handler empty, so Dee saw no file.
    const boundary = '----things4' + Math.random().toString(36).slice(2)
    const name = file.name.replace(/["\r\n]/g, '_')
    const head = new TextEncoder().encode(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: ${file.type || 'application/octet-stream'}\r\n\r\n`)
    const tail = new TextEncoder().encode(`\r\n--${boundary}--\r\n`)
    const data = new Uint8Array(await file.arrayBuffer())
    const body = new Uint8Array(head.length + data.length + tail.length)
    body.set(head); body.set(data, head.length); body.set(tail, head.length + data.length)
    return call<Artifact>('POST', '/api/uploads', { raw: body.buffer, type: `multipart/form-data; boundary=${boundary}` })
  },
  send: (input: {
    agentId: string | null
    threadId: string
    chatClearedAt?: string
    text: string
    displayText?: string
    attachmentIds?: string[]
    replyToMessageId?: string
    questionAnswer?: { choiceIds: string[] } | { custom: true }
    approvalAnswer?: { approvalId: string; approved: boolean }
  }) =>
    call<{ messageId: string; turnId: string }>('POST', '/api/messages', {
      threadId: input.threadId,
      ...(input.agentId ? { agentId: input.agentId } : {}),
      ...(input.chatClearedAt ? { chatClearedAt: input.chatClearedAt } : {}),
      clientMessageId: crypto.randomUUID(),
      text: input.text,
      ...(input.displayText ? { displayText: input.displayText } : {}),
      attachmentIds: input.attachmentIds ?? [],
      ...(input.replyToMessageId ? { replyToMessageId: input.replyToMessageId } : {}),
      ...(input.questionAnswer ? { questionAnswer: input.questionAnswer } : {}),
      ...(input.approvalAnswer ? { approvalAnswer: input.approvalAnswer } : {}),
    }),
}

/** Live events: a refresh (reload the chat), or a piece of an answer as it's written. */
export type PlainEvent =
  | { type: 'refresh' }
  | { type: 'delta'; threadId: string; turnId: string; agentId?: string | null; text?: string; streamId?: string; done?: boolean }
  | { type: 'activity'; items: Activity[] }

export function subscribe(on: (e: PlainEvent) => void, onState: (connected: boolean) => void) {
  let source: EventSource | undefined
  let timer: number | undefined
  let delay = 1000
  let closed = false
  const connect = () => {
    if (closed) return
    source = new EventSource(PLAIN + '/api/events')
    source.onopen = () => { delay = 1000; onState(true) }
    source.onerror = () => {
      onState(false)
      if (source?.readyState === EventSource.CLOSED && !closed) {
        timer = window.setTimeout(connect, delay)
        delay = Math.min(delay * 2, 30_000)
      }
    }
    source.onmessage = ev => { try { on(JSON.parse(ev.data) as PlainEvent) } catch { /* a malformed event is skipped */ } }
  }
  connect()
  return () => { closed = true; if (timer) window.clearTimeout(timer); source?.close() }
}

/** A tool call in words: what the agent looked at or did. */
const WORDS: Record<string, string> = {
  MAC_TODAY: 'Looked at today', MAC_LOOK_AT_DAY: 'Looked at the day', MAC_PLAN_RANGE: 'Planned your days', MAC_PLAN_MONTH: 'Planned the month',
  MAC_PLAN_HORIZON: 'Looked at the weeks ahead', MAC_PLAN_APPLY: 'Put the plan on your calendar', MAC_CALENDAR_RANGE: 'Read your calendar',
  MAC_CLASS_SCHEDULE: 'Read your classes', MAC_INBOX: 'Read your mail', MAC_READ_EMAIL: 'Read an email', MAC_SEARCH_MAIL: 'Searched your mail',
  MAC_TEAMS_MESSAGES: 'Read Teams', MAC_WHATSAPP_RECENT: 'Read WhatsApp', MAC_WHATSAPP_READ: 'Read a WhatsApp chat', MAC_WHATSAPP_SEARCH: 'Searched WhatsApp',
  MAC_LIST_TODOS: 'Read your to-dos', MAC_ADD_TODO: 'Added a to-do', MAC_TODO_UPDATE: 'Updated a to-do', MAC_TASK_PROGRESS: 'Updated the task',
  MAC_ADD_EVENT: 'Added an event', MAC_DOCS_RECALL: 'Searched your notes', MAC_DOCS_READ: 'Read a document', MAC_CODE_SESSIONS: 'Looked at Claude Code',
  MAC_CODE_SEND: 'Sent it to Claude Code', MAC_CODE_HANDOFF: 'Handed it to Claude Code', MAC_WEB_LOOK: 'Looked in your browser', MAC_WEB_ACT: 'Worked in your browser',
  MAC_FOOD: 'Noted food', MAC_SLOT_PERSONAL: 'Fitted it into today', MAC_MORNING_QUESTIONS: 'Checked what to ask', MAC_SAVE_BRIEF: 'Saved the brief',
  Bash: 'Ran a command', Read: 'Read a file', Write: 'Wrote a file', Edit: 'Edited a file', Grep: 'Searched files', Glob: 'Looked for files',
  WebFetch: 'Read a page', WebSearch: 'Searched the web', share_file: 'Shared a file', browser_run: 'Worked in your browser',
  web_search: 'Searched the web', fetch_content: 'Read a page', send_message: 'Wrote to you', ask_user: 'Asked you',
}
export function stepWords(tool: string) {
  if (WORDS[tool]) return WORDS[tool]
  const key = Object.keys(WORDS).find(k => k.toLowerCase() === tool.toLowerCase().replace(/\s+/g, '_'))
  if (key) return WORDS[key]
  const t = tool.replace(/^MAC_/, '').replace(/^mcp_[a-z]+_/, '').toLowerCase().replace(/_/g, ' ')
  return t.charAt(0).toUpperCase() + t.slice(1)
}
