import { useEffect, useState } from 'react'
import { api, nativeAction } from '../lib/api'
import { useWS } from '../lib/context'
import { ago } from '../lib/dates'
import { BrandMark } from '../lib/brands'
import { Markdown } from './Markdown'

// The owner's Claude Code sessions (Ghostty tabs), seen from Things 4: which project, whether it's
// working, what it was last asked and what it last said (read from Claude Code's own transcript).

interface Session { id: string; repo: string; title: string; state: 'idle' | 'working' | 'shell' }
interface Said { role: 'user' | 'assistant'; text: string; at: string }

const norm = (p: string) => p.replace(/^~(?=\/)/, '').replace(/\/+$/, '').toLowerCase()
const sameRepo = (a: string, b: string) => { const x = norm(a), y = norm(b); return x === y || x.endsWith(y) || y.endsWith(x) }

export function useCodeSessions(every = 10_000) {
  const [sessions, setSessions] = useState<Session[] | null>(null)
  useEffect(() => {
    let alive = true
    const load = () => api<{ sessions: Session[] } | Session[]>('GET', '/plain/api/code-sessions')
      .then(r => { if (alive) setSessions(Array.isArray(r) ? r : r.sessions ?? []) }, () => { if (alive) setSessions([]) })
    load()
    const t = setInterval(load, every)
    return () => { alive = false; clearInterval(t) }
  }, [every])
  return sessions
}

function SessionCard({ s }: { s: Session }) {
  const { state } = useWS()
  const [said, setSaid] = useState<{ messages: Said[]; updated: string } | null>(null)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    let alive = true
    api<{ messages: Said[]; updated: string }>('GET', `/code/transcript?repo=${encodeURIComponent(s.repo)}&limit=8`)
      .then(r => { if (alive) setSaid(r) }, () => { if (alive) setSaid(null) })
    return () => { alive = false }
  }, [s.repo, s.state])
  const project = state.tasks.find(t => t.type === 'project' && t.repo && sameRepo(t.repo, s.repo))
  const lastAsk = said?.messages.filter(m => m.role === 'user').slice(-1)[0]
  const lastReply = said?.messages.filter(m => m.role === 'assistant').slice(-1)[0]
  const folder = s.repo.split('/').filter(Boolean).pop()
  const ask = () => window.dispatchEvent(new CustomEvent('things:ask', { detail: { agent: 'Work', text: `Check the Claude Code session in ${folder} and tell me what it did and what's next.` } }))
  return (
    <div className={`xcs ${s.state}`}>
      <div className="xcs-h">
        <BrandMark name="Claude Code" size={14} />
        <b>{project?.title ?? folder}</b>
        <span className="sub">{project ? folder : s.repo.replace(/^\/Users\/[^/]+/, '~')}</span>
        <span className="grow" />
        <span className={`xcs-st ${s.state}`}>{s.state === 'working' ? <><i />Working</> : s.state === 'idle' ? 'Idle' : 'Shell'}</span>
      </div>
      {s.title && <div className="xcs-title">{s.title}</div>}
      {lastAsk && <div className="xcs-ask"><span>Asked</span>{lastAsk.text.length > 220 ? lastAsk.text.slice(0, 220) + '…' : lastAsk.text}</div>}
      {lastReply
        ? <div className={`xcs-reply ${open ? 'open' : ''}`} onClick={() => setOpen(true)}><Markdown text={lastReply.text} /></div>
        : <div className="xcs-reply muted">{said ? 'No reply yet.' : 'No transcript found for this folder.'}</div>}
      <div className="xcs-foot">
        {said?.updated && <span className="muted">Updated {ago(said.updated)}</span>}
        <span className="grow" />
        {lastReply && !open && <button onClick={() => setOpen(true)}>Show all</button>}
        <button onClick={ask}>Ask Work about it</button>
        <button onClick={() => nativeAction('open', { url: 'file:///Applications/Ghostty.app' })}>Open in Ghostty</button>
      </div>
    </div>
  )
}

/** All sessions (Work's page), or the one for a project's folder (project pages). */
export function CodeSessions({ repo, title = 'Coding sessions' }: { repo?: string; title?: string }) {
  const sessions = useCodeSessions()
  if (!sessions) return repo ? null : <div className="xcs-wrap"><div className="xcs-sec">{title}</div><div className="muted" style={{ fontSize: 13.5 }}>Looking for Claude Code sessions in Ghostty…</div></div>
  const shown = repo ? sessions.filter(s => sameRepo(s.repo, repo)) : sessions.filter(s => s.state !== 'shell')
  if (!shown.length) return repo ? null : (
    <div className="xcs-wrap"><div className="xcs-sec">{title}</div><div className="muted" style={{ fontSize: 13.5 }}>No Claude Code session is open in Ghostty.</div></div>
  )
  return (
    <div className="xcs-wrap">
      <div className="xcs-sec">{title}<span className="gc">{shown.filter(s => s.state === 'working').length} working</span></div>
      {[...shown].sort((a, b) => (a.state === 'working' ? 0 : 1) - (b.state === 'working' ? 0 : 1)).map(s => <SessionCard key={s.id} s={s} />)}
    </div>
  )
}
