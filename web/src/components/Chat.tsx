import { useEffect, useMemo, useState } from 'react'
import { PERSONAS, personaOf, waitingFor, busy } from '../lib/agents'
import { useWS } from '../lib/context'
import { iconFor } from '../lib/icons'
import { Conversation, chatTitle, newChat, useChats, type ChatContext } from '../chat/Conversation'
import { Face } from './Face'
import { startAgentNotifications } from '../chat/notify'
import { Icon } from './Icon'

// Chat with your agents, native to Things 4 (the prototype's chat): the conversation is drawn here
// from Plain's server (reached through plain-embed://app, which adds Plain's token and streams answers).

export type { ChatContext } from '../chat/Conversation'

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

/** Which agent to talk to from here: the project's own agent, else Work for anything in the work section,
 *  else Dee. Pages inherit from the project or area they sit under. */
export function defaultAgent(state: ReturnType<typeof useWS>['state'], page: string) {
  const persona = (name?: string) => { const p = personaOf(name); return p && PERSONAS.includes(p) ? p : undefined }
  const ofArea = (areaId?: string) => (areaId && state.areas.find(a => a.id === areaId)?.section === 'work' ? 'Work' : undefined)
  const ofProject = (id?: string) => {
    const p = id ? state.tasks.find(t => t.id === id && t.type === 'project') : undefined
    return p ? persona(p.agent) ?? ofArea(p['area-id']) : undefined
  }
  if (page.startsWith('agent:') && PERSONAS.includes(page.slice(6))) return page.slice(6)
  if (page.startsWith('project:')) return ofProject(page.slice(8)) ?? PERSONAS[0]
  if (page.startsWith('area:')) return ofArea(page.slice(5)) ?? PERSONAS[0]
  if (page.startsWith('page:')) {
    // Walk up to the project or top page it belongs to.
    let id: string | undefined = page.slice(5)
    for (let hops = 0; id && hops < 8; hops++) {
      const fromProject = ofProject(id)
      if (fromProject) return fromProject
      const pg = state.pages.find(p => p.id === id)
      if (!pg) break
      if (!pg.parent) return pg.section === 'work' ? 'Work' : PERSONAS[0]
      id = pg.parent
    }
  }
  return PERSONAS[0]
}

/** An agent's chats as tabs (prototype): the current one, the ones before it, and New chat. */
function ThreadTabs({ agent, thread, setThread, files, setFiles }: { agent: string; thread: string | null; setThread: (t: string | null) => void; files: boolean; setFiles: (f: boolean) => void }) {
  const chats = useChats(agent)
  const current = chats.find(c => c.current)
  const older = chats.filter(c => !c.current).slice(0, 2)
  return (
    <div className="xcp-threads">
      <button className={thread === null ? 'on' : ''} onClick={() => setThread(null)} title={current && chatTitle(current.title)}>{(current && chatTitle(current.title)) || 'Current chat'}</button>
      {older.map(c => <button key={c.id} className={thread === c.id ? 'on' : ''} onClick={() => setThread(c.id)} title={chatTitle(c.title)}>{chatTitle(c.title) || 'Earlier chat'}</button>)}
      <button onClick={() => void newChat(agent).then(() => setThread(null))}><Icon name="plus" size={12} /> New chat</button>
      <span className="grow" />
      <button className={files ? 'on' : ''} onClick={() => setFiles(!files)}><Icon name="doc" size={12} /> Files</button>
    </div>
  )
}

/** The chat for one agent, on its page (Chat tab). `context` follows what you're looking at unless cleared. */
export function ChatFrame({ agent, context }: { agent: string; context: ChatContext | null }) {
  const [thread, setThread] = useState<string | null>(null)
  const [files, setFiles] = useState(false)
  return (
    <div className="xcp" key={agent}>
      <ThreadTabs agent={agent} thread={thread} setThread={setThread} files={files} setFiles={setFiles} />
      <Conversation agent={agent} context={context} where="page" thread={thread} filesOpen={files} onFiles={setFiles} />
    </div>
  )
}

/** ⌘J: the chat docked on the right, Notion AI style. The page narrows beside it. */
export function ChatPanel({ open, agent, setAgent, onClose }: { open: boolean; agent: string; setAgent: (a: string) => void; onClose: () => void }) {
  const { state, nav, page } = useWS()
  const here = useChatContext()
  // Agents' replies notify on the desktop when Things 4 isn't in front (the panel is always mounted).
  useEffect(() => startAgentNotifications(), [])
  // An agent's own page is already the chat with it: one conversation surface at a time.
  useEffect(() => {
    if (!open || !page.startsWith('agent:')) return
    onClose()
    requestAnimationFrame(() => (document.querySelector('.xcp-foot textarea') as HTMLTextAreaElement | null)?.focus())
  }, [open, page]) // eslint-disable-line react-hooks/exhaustive-deps
  const [cleared, setCleared] = useState<string | null>(null)
  const context = here && cleared !== here.title + (here.pageId ?? '') ? here : null
  const [thread, setThread] = useState<string | null>(null)
  const [title, setTitle] = useState('New chat')
  const [history, setHistory] = useState(false)
  const [files, setFiles] = useState(false)
  const chats = useChats(agent)
  const pick = (a: string) => { setAgent(a); setThread(null); setHistory(false) }
  // The chats menu floats under the header (prototype) and closes on a click anywhere else.
  useEffect(() => {
    if (!history) return
    const away = (e: MouseEvent) => { if (!(e.target as Element).closest('.xc-hist, .xc-who')) setHistory(false) }
    document.addEventListener('mousedown', away)
    return () => document.removeEventListener('mousedown', away)
  }, [history])
  return (
    <div className={`xc ${open ? 'on' : ''}`} aria-hidden={!open}>
      <div className="xc-in">
        <div className="xc-h">
          <button className="xc-who" title={`Chats with ${agent}`} onClick={() => setHistory(!history)}>
            <Face who={agent} size="s" /><span className="nm">{agent}</span><span className="sub">· {thread ? chatTitle(chats.find(c => c.id === thread)?.title ?? '') || 'Earlier chat' : title}</span><Icon name="down" size={11} />
          </button>
          <span className="grow" />
          <button className={`ib ${files ? 'on' : ''}`} title="Files in this chat" onClick={() => setFiles(!files)}><Icon name="doc" size={15} /></button>
          <button className="ib" title="New chat" onClick={() => void newChat(agent).then(() => setThread(null))}><Icon name="plus" size={15} /></button>
          <button className="ib" title="Open as a page" onClick={() => { nav('agent:' + agent); onClose() }}><Icon name="open" size={15} /></button>
          <button className="ib" title="Close (⌘J)" onClick={onClose}><Icon name="dbl" size={15} /></button>
        </div>
        {history && (
          <div className="xc-hist">
            <div className="ph">Chats with {agent}</div>
            {chats.slice(0, 12).map(c => (
              <button key={c.id} className={(c.current ? thread === null : thread === c.id) ? 'on' : ''} onClick={() => { setThread(c.current ? null : c.id); setHistory(false) }}>
                <Icon name="chat" size={14} /><span className="t">{chatTitle(c.title) || (c.current ? 'Current chat' : 'Earlier chat')}</span><span className="muted">{c.current ? 'now' : new Date(c.lastAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</span>
              </button>
            ))}
            {!chats.length && <div className="muted" style={{ padding: '6px 10px', fontSize: 13 }}>No earlier chats.</div>}
            <div className="mdiv" />
            <button onClick={() => { setHistory(false); void newChat(agent).then(() => setThread(null)) }}><Icon name="plus" size={14} /><span className="t">New chat</span></button>
          </div>
        )}
        <div className="xc-faces">
          {PERSONAS.map(a => {
            const q = waitingFor(state, a)
            return (
              <button key={a} className={`xc-face ${a === agent ? 'on' : ''}`} title={a} onClick={() => pick(a)}>
                <Face who={a} size="m" />{q > 0 && <span className="xdot">{q}</span>}{!q && busy(state, a) && <span className="xrun" />}
              </button>
            )
          })}
        </div>
        <div className="xc-body">{open && <Conversation key={agent} agent={agent} context={context} where="panel" thread={thread} onThread={t => setTitle(t.title)} onDropContext={() => here && setCleared(here.title + (here.pageId ?? ''))} filesOpen={files} onFiles={setFiles} />}</div>
      </div>
    </div>
  )
}
