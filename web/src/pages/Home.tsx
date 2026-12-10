import { useState } from 'react'
import { personaOf } from '../lib/agents'
import { api, nativeAction } from '../lib/api'
import { agentNews } from '../lib/brief'
import { useWS } from '../lib/context'
import { ago, MONTHS, timeOf, WEEKDAYS } from '../lib/dates'
import * as L from '../lib/lists'
import type { CalendarEvent, Task } from '../lib/types'
import { Face } from '../components/Face'
import { AddCoverButton, Cover, useCoverStore } from '../components/Cover'
import { Checkbox, TaskList } from '../components/TaskRow'
import { Markdown } from '../components/Markdown'
import { GettingStarted } from '../components/GettingStarted'
import { useTideNow } from '../lib/tide'

export function EventStrip({ events, style }: { events: CalendarEvent[]; style?: React.CSSProperties }) {
  if (!events.length) return null
  const now = new Date()
  return (
    <div className="tev" style={style}>
      {events.map(e => (
        <div key={e.id} className={`e ${new Date(e.end) < now ? 'past' : ''}`}>
          <span className="b" style={{ background: e.color }} />
          <span className="h">{e['all-day'] ? 'All day' : `${timeOf(e.start)}–${timeOf(e.end)}`}</span>{e.title}
        </div>
      ))}
    </div>
  )
}

/** Things keeps a just-ticked to-do on screen until you leave the page. */
export function visible(list: Task[], justDone: Set<string>, all: Task[]) {
  const ids = new Set(list.map(t => t.id))
  const kept = all.filter(t => justDone.has(t.id) && !ids.has(t.id) && t.status !== 'open')
  return [...list, ...kept]
}

/** Plain's Mac engine runs inside Things 4: say so when it needs Full Disk Access or has stopped. */
function EngineNotice() {
  const { state, refresh } = useWS()
  const e = state.engine
  if (!e?.installed || (e['full-disk-access'] && !e.problem)) return null
  return (
    <div className="callout c-yellow" style={{ margin: '10px 0 4px' }}>
      <span className="emo">🔐</span>
      <div className="body" style={{ fontSize: 14 }}>
        {e.problem ? <>{e.problem} </> : <>Things 4 needs <b>Full Disk Access</b> so Dee can read Mail, WhatsApp and notifications. </>}
        {!e['full-disk-access'] && <button className="xlinkb" onClick={() => nativeAction('open', { url: 'x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles' })}>Open Privacy Settings</button>}
        {e.problem && <> · <button className="xlinkb" onClick={async () => { await api('POST', '/engine/retry'); refresh() }}>Retry</button></>}
      </div>
    </div>
  )
}

/** Your three for today: you pick them (agents never do). Kept per day in meta.three. */
function useThree() {
  const { state, refresh } = useWS()
  const saved = state.meta.three as { day: string; ids: string[] } | undefined
  const ids = saved?.day === state.today ? saved.ids : []
  const tasks = ids.map(id => state.tasks.find(t => t.id === id)).filter(Boolean) as Task[]
  const save = async (next: string[]) => { await api('PATCH', '/ui/meta', { three: { day: state.today, ids: next.slice(0, 3) } }); refresh() }
  return { tasks, ids, save }
}

function ThreeInput({ onPick }: { onPick: (id: string) => void }) {
  const { state, refresh } = useWS()
  const [v, setV] = useState('')
  const q = v.trim().toLowerCase()
  const matches = q ? L.todos(state).filter(t => t.status === 'open' && t.title.toLowerCase().includes(q)).slice(0, 5) : []
  const add = async () => {
    if (!q) return
    const exact = matches.find(t => t.title.toLowerCase() === q)
    if (exact) { onPick(exact.id); setV(''); return }
    const made = await api<Task[]>('POST', '/tasks', { title: v.trim(), when: 'today' })
    setV(''); refresh()
    if (made[0]) onPick(made[0].id)
  }
  return (
    <div className="xh-three-in">
      <span className="ck" />
      <input value={v} placeholder="What matters most today?" onChange={e => setV(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter') add(); if (e.key === 'Escape') setV('') }} />
      {matches.length > 0 && (
        <div className="xh-sugg">
          {matches.map(t => <button key={t.id} onMouseDown={e => { e.preventDefault(); onPick(t.id); setV('') }}>{t.title}<span>{L.place(t)}</span></button>)}
        </div>
      )}
    </div>
  )
}

/** Opens the chat on Dee with a message ready to send. */
function askDee(text: string) {
  window.dispatchEvent(new CustomEvent('things:ask', { detail: { agent: 'Dee', text } }))
}

/** "Studying now: <lesson> · <n> min", from Tide. Quiet, and gone when Tide is studying nothing or is closed. */
function StudyingNow() {
  const t = useTideNow()
  if (!t) return null
  return <div className="xh-tide" data-tide-now>Studying now: {t.now.lesson}{t.now.startedAt ? ` · ${t.minutes} min` : ''}</div>
}

const WHEN_DUE = (t: Task, today: string) => t.deadline ? (t.deadline <= today ? (t.deadline < today ? 'overdue' : 'due today') : `due ${t.deadline.slice(5).replace('-', '/')}`) : ''

export function Home() {
  const { state, justDone, openPeek, nav } = useWS()
  const cover = useCoverStore('home').value
  const [showAll, setShowAll] = useState(false)
  const [showAway, setShowAway] = useState(false)
  const three = useThree()
  const now = new Date(), h = now.getHours()
  const greet = h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'
  const today = visible(L.today(state), justDone, state.tasks)
  const others = today.filter(t => !three.ids.includes(t.id))
  const asks = L.waitingOnYou(state)
  const news = agentNews(state)
  const who = [...new Set(news.map(n => personaOf(n.agent) ?? n.agent))]
  const brief = state.brief
  const written = brief?.written ? timeOf(brief.written) : null
  const names = (xs: string[]) => xs.length <= 1 ? xs.join('') : xs.slice(0, -1).join(', ') + ' and ' + xs[xs.length - 1]

  return (
    <>
    <Cover coverKey="home" />
    <div className={`page xhome ${cover ? '' : 'nocover'}`}>
      <div className="xh-letter" id="brief">
        <div className="title-tools xfloat"><AddCoverButton coverKey="home" /></div>
        <div className="xh-date">{WEEKDAYS[now.getDay()]} {now.getDate()} {MONTHS[now.getMonth()]}</div>
        <h1 className="xh-hello">{greet}</h1>
        <StudyingNow />
        <EngineNotice />
        <GettingStarted />

        {/* Dee's letter: one or two paragraphs, written each morning. */}
        <div className="xh-sig"><Face who={personaOf(brief?.source) || 'Dee'} size="s" />From {personaOf(brief?.source) || 'Dee'}{written ? ` · ${written}` : ''}
          <span className="grow" /><button className="xh-briefs" onClick={() => nav('briefs')}>Briefs ›</button></div>
        {brief?.markdown?.trim()
          ? <div className="xh-body"><Markdown text={brief.markdown} /></div>
          : <p className="xh-body muted">No letter from Dee yet today. <button className="xh-inl" onClick={() => askDee('Write my letter for today: the one thing to sort out, and what’s coming up.')}>Write it now</button></p>}

        <div className="xh-h2">Your three <span className="c">· you set these</span></div>
        {three.tasks.map(t => (
          <div key={t.id} className={`xh-row ${t.status !== 'open' ? 'done' : ''}`} onClick={() => openPeek(t.id)}>
            <span onClick={e => e.stopPropagation()}><Checkbox task={t} /></span>
            <span className="t">{t.title}</span>
            <span className="meta">{WHEN_DUE(t, state.today) || L.place(t)}</span>
            <button className="x" title="Not one of my three" onClick={e => { e.stopPropagation(); three.save(three.ids.filter(i => i !== t.id)) }}>×</button>
          </div>
        ))}
        {three.tasks.length < 3 && <ThreeInput onPick={id => three.save([...three.ids.filter(i => i !== id), id])} />}
        {others.length > 0 && <button className="xh-more" onClick={() => setShowAll(s => !s)}>{others.length} more today {showAll ? '⌄' : '›'}</button>}
        {showAll && <div className="xh-all"><TaskList tasks={others} o={{ where: true }} target={{ kind: 'list', list: 'today' }} /></div>}
        {!today.length && !three.tasks.length && <div className="xh-more" style={{ cursor: 'default' }}>Nothing else planned for today.</div>}

        {asks.length > 0 && (<>
          <div className="xh-h2">Waiting on you <span className="c">{asks.length}</span></div>
          {asks.map(({ task, question }) => (
            <div key={question.id} className="xh-wait" onClick={() => openPeek(task.id)}>
              <Face who={personaOf(question.author) ?? question.author} size="s" />
              <div className="t">{question.text.split('\n')[0]}<span>{personaOf(question.author) ?? question.author} · {task.title}</span></div>
              <button className="a" onClick={e => { e.stopPropagation(); openPeek(task.id) }}>Answer</button>
            </div>
          ))}
        </>)}

        {news.length > 0 && (<>
          <button className="xh-away" onClick={() => setShowAway(s => !s)}>
            <span className="stack">{who.slice(0, 4).map(a => <Face key={a} who={a} size="s" />)}</span>
            While you were away, {names(who)} did {news.length} thing{news.length === 1 ? '' : 's'} {showAway ? '⌄' : '›'}
          </button>
          {showAway && news.map(n => (
            <div key={n.task.id + n.at} className="xh-wait" onClick={() => openPeek(n.task.id)}>
              <Face who={personaOf(n.agent) ?? n.agent} size="s" />
              <div className="t">{n.verb === 'finished' ? 'Finished' : 'Updated'} {n.task.title}{n.text && <span>{n.text.split('\n')[0]}</span>}</div>
              <span className="when">{ago(n.at)}</span>
            </div>
          ))}
        </>)}
        <div style={{ height: 80 }} onClick={() => nav('home')} />
      </div>
    </div>
    </>
  )
}
