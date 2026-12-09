import { useEffect, useMemo, useRef, useState } from 'react'
import { PERSONAS, waitingFor, busy } from '../lib/agents'
import { useWS } from '../lib/context'
import { iconFor } from '../lib/icons'
import { Face } from './Face'
import { Icon } from './Icon'

// Plain's real chat, embedded. The Mac app serves it at plain-embed://app (it adds Plain's
// token and streams answers), so here it's just an iframe and a few messages:
//   from the chat: plain:ready, plain:thread, plain:open (open a to-do, project or page here)
//   to the chat:   plain:context (what you're looking at), plain:theme

const EMBED_ORIGIN = 'plain-embed://app'

export type ChatContext = { title: string; icon?: string; pageId?: string; kind?: string }

/** What you're looking at, so the agent knows without you saying. */
export function useChatContext(): ChatContext | null {
  const { state, page } = useWS()
  return useMemo(() => {
    if (page === 'home') return { title: 'Today', icon: '🏠', kind: 'today' }
    if (page === 'inbox') return { title: 'Inbox', icon: '📥', kind: 'inbox' }
    if (page === 'upcoming') return { title: 'Upcoming', icon: '📅', kind: 'upcoming' }
    if (page.startsWith('project:')) {
      const p = state.tasks.find(t => t.id === page.slice(8))
      return p ? { title: p.title, icon: iconFor(state, p.id, p.title, 'project'), pageId: p.id, kind: 'project' } : null
    }
    if (page.startsWith('area:')) {
      const a = state.areas.find(x => x.id === page.slice(5))
      return a ? { title: a.title, icon: iconFor(state, a.id, a.title, 'area'), pageId: a.id, kind: 'area' } : null
    }
    if (page.startsWith('page:')) {
      const p = state.pages.find(x => x.id === page.slice(5))
      return p ? { title: p.title || 'Untitled', icon: p.icon || '📄', pageId: p.id, kind: 'page' } : null
    }
    return null
  }, [state, page])
}

/** Which agent to talk to from here: Work for work pages and projects, otherwise Plain. */
export function defaultAgent(state: ReturnType<typeof useWS>['state'], page: string) {
  if (page.startsWith('agent:') && PERSONAS.includes(page.slice(6))) return page.slice(6)
  if (page.startsWith('page:')) return state.pages.find(p => p.id === page.slice(5))?.section === 'work' ? 'Work' : 'Plain'
  if (page.startsWith('project:')) {
    const p = state.tasks.find(t => t.id === page.slice(8))
    const area = p?.['area-id'] ? state.areas.find(a => a.id === p['area-id'])?.title ?? '' : ''
    return /work/i.test(area) ? 'Work' : 'Plain'
  }
  return 'Plain'
}

function useDark() {
  const { state } = useWS()
  const [system, setSystem] = useState(() => window.matchMedia('(prefers-color-scheme: dark)').matches)
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const on = () => setSystem(mq.matches)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])
  const a = state.preferences.appearance
  return a === 'dark' || (a !== 'light' && system)
}

/** The chat for one agent. `context` follows what you're looking at unless cleared. */
export function ChatFrame({ agent, context }: { agent: string; context: ChatContext | null }) {
  const { nav, openPeek } = useWS()
  const frame = useRef<HTMLIFrameElement>(null)
  const dark = useDark()
  // The iframe loads once per agent; later context and theme changes are messages.
  const src = useMemo(() => {
    const q = new URLSearchParams({ embed: '1', agent: agent.toLowerCase(), theme: dark ? 'dark' : 'light' })
    if (context) q.set('context', JSON.stringify(context))
    return `${EMBED_ORIGIN}/?${q.toString()}`
  }, [agent]) // eslint-disable-line react-hooks/exhaustive-deps

  const post = (msg: unknown) => frame.current?.contentWindow?.postMessage(msg, EMBED_ORIGIN)
  const sendContext = () => post({ type: 'plain:context', title: context?.title ?? '', icon: context?.icon, pageId: context?.pageId, kind: context?.kind })

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow || e.origin !== EMBED_ORIGIN) return
      const m = e.data as { type?: string; kind?: string; id?: string; path?: string }
      if (m?.type === 'plain:ready') { sendContext(); post({ type: 'plain:theme', mode: dark ? 'dark' : 'light' }) }
      if (m?.type === 'plain:open') {
        if (m.kind === 'task' && m.id) openPeek(m.id)
        else if (m.kind === 'project' && m.id) nav('project:' + m.id)
        else if (m.kind === 'page' && m.id) nav('page:' + m.id)
        else if (m.path === 'today') nav('home')
        else if (m.path === 'calendar' || m.path === 'upcoming') nav('upcoming')
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }) // re-bound each render so it sees the current context

  useEffect(() => { sendContext() }, [context?.title, context?.pageId]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { post({ type: 'plain:theme', mode: dark ? 'dark' : 'light' }) }, [dark]) // eslint-disable-line react-hooks/exhaustive-deps

  return <iframe ref={frame} key={agent} className="xc-frame" src={src} title={`Chat with ${agent}`} allow="microphone; clipboard-write" />
}

/** ⌘J: the chat docked on the right, Notion AI style. The page narrows beside it. */
export function ChatPanel({ open, agent, setAgent, onClose }: { open: boolean; agent: string; setAgent: (a: string) => void; onClose: () => void }) {
  const { state } = useWS()
  const here = useChatContext()
  const [cleared, setCleared] = useState<string | null>(null)
  const context = here && cleared !== here.title + (here.pageId ?? '') ? here : null
  const [loaded, setLoaded] = useState(false)
  useEffect(() => { if (open) setLoaded(true) }, [open])
  return (
    <div className={`xc ${open ? 'on' : ''}`} aria-hidden={!open}>
      <div className="xc-in">
        <div className="xc-h">
          <span className="xc-who"><Face who={agent} size="s" /><span className="nm">{agent}</span></span>
          <span className="grow" />
          <button className="ib" title="Close (⌘J)" onClick={onClose}><Icon name="close" size={15} /></button>
        </div>
        <div className="xc-faces">
          {PERSONAS.map(a => {
            const q = waitingFor(state, a)
            return (
              <button key={a} className={`xc-face ${a === agent ? 'on' : ''}`} title={a} onClick={() => setAgent(a)}>
                <Face who={a} size="m" />{q > 0 && <span className="xdot">{q}</span>}{!q && busy(state, a) && <span className="xrun" />}
              </button>
            )
          })}
        </div>
        {context && (
          <div className="xc-ctx">
            <span className="xc-chip" title="The agent can see what you're looking at">{context.icon} <b>{context.title}</b>
              <span className="x" title="Don't share this page" onClick={() => setCleared(context.title + (context.pageId ?? ''))}><Icon name="close" size={11} /></span></span>
          </div>
        )}
        <div className="xc-body xc-body-frame">{loaded && <ChatFrame agent={agent} context={context} />}</div>
      </div>
    </div>
  )
}
