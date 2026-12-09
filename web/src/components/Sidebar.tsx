import { useState } from 'react'
import { nativeAction } from '../lib/api'
import { useWS } from '../lib/context'
import * as L from '../lib/lists'
import { Face } from './Face'
import { Icon } from './Icon'
import { Ring } from './TaskRow'

const AGENTS = ['Plain', 'Claude Code', 'Codex', 'Copilot', 'Gemini']

export function Sidebar({ onSearch, open }: { onSearch: () => void; open: boolean }) {
  const { state, page, nav } = useWS()
  const [shut, setShut] = useState<Record<string, boolean>>({})
  const toggle = (k: string) => setShut(s => ({ ...s, [k]: !s[k] }))

  const inboxCount = L.inbox(state).length
  const waiting = L.waitingOnYou(state)
  const askedBy = (a: string) => waiting.filter(w => w.question.author === a).length
  const working = (a: string) => state.tasks.some(t => t.agent === a && t.status === 'open' && t.state === 'in-progress')
  const scratch = L.scratchpadOpenLines(state.scratchpad)

  const row = (id: string, icon: React.ReactNode, label: string, extra?: React.ReactNode, depth = 0, kids?: boolean, open?: boolean, onToggle?: () => void) => (
    <button key={id} className={`si ${page === id ? 'on' : ''}`} style={{ paddingLeft: 4 + depth * 12 }} onClick={() => nav(id)}>
      <span className="tg" onClick={e => { if (onToggle) { e.stopPropagation(); onToggle() } }}>
        {kids && <span style={{ display: 'inline-flex', transform: `rotate(${open ? 90 : 0}deg)` }}><Icon name="chev" size={12} /></span>}
      </span>
      <span className="ic">{icon}</span><span className="lbl">{label}</span>{extra}
    </button>
  )

  const section = (key: string, title: React.ReactNode, body: React.ReactNode) => (
    <div className="sec">
      <div className="sec-h tog" onClick={() => toggle(key)}>
        <span>{title}<span className={`chev ${shut[key] ? 'shut' : ''}`}><Icon name="down" size={11} /></span></span>
      </div>
      {!shut[key] && body}
    </div>
  )

  const loose = L.projects(state, null).filter(p => p.bucket !== 'someday')
  return (
    <div className={`sb ${open ? 'on' : ''}`} id="sb">
      <div className="sb-top">
        <div className="sb-actions">
          <button className="ib" title="Search (⌘K)" onClick={onSearch}><Icon name="search" /></button>
          <button className={`ib ${page === 'home' ? 'on' : ''}`} title="Home · Today" onClick={() => nav('home')}><Icon name="home" /></button>
          <button className={`ib ${page === 'brief' ? 'on' : ''}`} title="Today’s brief" onClick={() => nav('brief')}><Icon name="doc" /></button>
          <button className={`ib ${page === 'inbox' ? 'on' : ''}`} title="Inbox" onClick={() => nav('inbox')}>
            <Icon name="inbox" />{inboxCount + waiting.length > 0 && <span className="dot">{inboxCount + waiting.length}</span>}
          </button>
          <span style={{ flex: 1 }} />
          <button className="ib" title="Settings" onClick={() => nativeAction('settings')}><Icon name="dots" /></button>
        </div>
      </div>
      <div className="sb-scroll">
        {section('agents', <>Agents{waiting.length > 0 && <span className="beta">{waiting.length} waiting on you</span>}</>, (
          <div className="xagrow">
            {AGENTS.map(a => {
              const q = askedBy(a)
              return (
                <button key={a} className={`xag ${page === 'agent:' + a ? 'on' : ''}`} onClick={() => nav('agent:' + a)}
                  title={a + (q ? ` · ${q} waiting on you` : working(a) ? ' · working' : '')}>
                  <Face who={a} size="m" />{q > 0 && <span className="xdot">{q}</span>}{!q && working(a) && <span className="xrun" />}
                </button>
              )
            })}
          </div>
        ))}
        {section('personal', 'Personal', (<>
          {row('tasks', '🗂️', 'Tasks')}
          {row('scratchpad', '📝', 'Scratchpad', scratch ? <span className="cnt">{scratch}</span> : null)}
          {row('ideas', '💡', 'Ideas')}
          <div className="si-gap" />
          {state.areas.map(a => {
            const ps = L.projects(state, a.id).filter(p => p.bucket !== 'someday')
            const open = !shut['area:' + a.id]
            return (
              <div key={a.id}>
                {row('area:' + a.id, '📂', a.title, null, 0, ps.length > 0, open, () => toggle('area:' + a.id))}
                {open && ps.map(p => row('project:' + p.id, <Ring ratio={L.progress(state, p.id).ratio} size={14} />, p.title || 'New Project', null, 1))}
              </div>
            )
          })}
          {loose.map(p => row('project:' + p.id, <Ring ratio={L.progress(state, p.id).ratio} size={14} />, p.title || 'New Project'))}
        </>))}
      </div>
      <div className="sb-bottom">
        <button className="si muted" onClick={() => nativeAction('classic')}><span className="tg" /><span className="ic">↩︎</span><span className="lbl">Classic design (⌘0)</span></button>
      </div>
    </div>
  )
}
