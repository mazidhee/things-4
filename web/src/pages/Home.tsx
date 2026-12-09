import { useEffect, useState } from 'react'
import { api, nativeAction } from '../lib/api'
import { BriefBody } from './More'
import { agentNews, todaysEvents, top3 } from '../lib/brief'
import { useWS } from '../lib/context'
import { addDays, ago, dayString, MO, MONTHS, minutesText, startOfToday, timeOf, WD, WEEKDAYS } from '../lib/dates'
import { iconFor } from '../lib/icons'
import * as L from '../lib/lists'
import type { CalendarEvent, Task } from '../lib/types'
import { Face } from '../components/Face'
import { AddCoverButton, Cover, useCoverStore } from '../components/Cover'
import { Icon } from '../components/Icon'
import { TagBar } from '../components/TagBar'
import { Empty, TaskList } from '../components/TaskRow'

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

/** Today's brief, at the top of Home. It opens by itself each morning, and again whenever
 *  Plain sends a new one; once you've read it, it folds to one line you can click to reopen. */
export function BriefSection() {
  const { state, refresh } = useWS()
  const stamp = `${state.today}|${state.brief?.written ?? ''}`
  const read = state.meta?.briefRead === stamp
  const [open, setOpen] = useState<boolean | null>(null)
  const expanded = open ?? !read
  const markRead = async (value: boolean) => {
    setOpen(value)
    if (!value && !read) { await api('PATCH', '/ui/meta', { briefRead: stamp }); refresh() }
  }
  useEffect(() => {
    const show = () => setOpen(true)
    window.addEventListener('things:brief', show)
    return () => window.removeEventListener('things:brief', show)
  }, [])
  if (!expanded) return <BriefTeaser onOpen={() => markRead(true)} />
  return (
    <div className="brief-open" id="brief">
      <div className="brief-head">
        <span className="xbi">📰</span><b>Today’s brief</b>
        <span className="grow" />
        <button className="xlinkb" onClick={() => markRead(false)}>Done reading</button>
      </div>
      <BriefBody />
    </div>
  )
}

export function BriefTeaser({ onOpen }: { onOpen: () => void }) {
  const { state } = useWS()
  const top = top3(state)
  const news = agentNews(state)
  const asks = L.waitingOnYou(state).length
  const meetings = todaysEvents(state).length
  return (
    <button className="xbrief" onClick={onOpen}>
      <span className="xbi">📰</span>
      <span className="xbt"><b>Today’s brief</b> · {top.length ? `start with “${top[0].t.title}”` : 'a clear day'} · {meetings} meeting{meetings === 1 ? '' : 's'} · {news.length ? `${news[0].agent} ${news[0].verb} ${news[0].done ? 'a task' : 'work'}` : 'agents quiet overnight'}{asks ? ` · ${asks} question${asks === 1 ? '' : 's'} for you` : ''}</span>
      <span className="xbgo">Read ›</span>
    </button>
  )
}

export function Home() {
  const { state, justDone, openPeek, nav } = useWS()
  const [tag, setTag] = useState<string | null>(null)
  const [addDay, setAddDay] = useState(0)
  const [addEve, setAddEve] = useState(0)
  const cover = useCoverStore('home').value
  const now = new Date(), h = now.getHours()
  const greet = h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'
  const all = visible(L.today(state), justDone, state.tasks)
  const shown = tag ? all.filter(t => t.tags.includes(tag)) : all
  const isEve = (t: Task) => t.list === 'evening' || (t.status !== 'open' && !!t.evening)
  const day = shown.filter(t => !isEve(t)), eve = shown.filter(isEve)
  const open = shown.filter(t => t.status === 'open')
  const est = open.reduce((a, t) => a + (t.estimate_minutes ?? 0), 0)
  const asks = L.waitingOnYou(state)
  const running = state.tasks.filter(t => t.status === 'open' && t.agent && t.state === 'in-progress')
  const next = [1, 2, 3].map(i => {
    const d = addDays(startOfToday(), i), key = dayString(d)
    return { i, d, tasks: L.upcoming(state).filter(t => t['start-date'] === key), events: state.events.filter(e => dayString(new Date(e.start)) === key) }
  }).filter(x => x.tasks.length || x.events.length)
  const recent = [...state.tasks.filter(t => t.type === 'project' && t.status === 'open')]
    .sort((a, b) => b.modified.localeCompare(a.modified)).slice(0, 6)
  const secH = (icon: React.ReactNode, title: string, extra?: React.ReactNode, id?: string) => (
    <div className="tg-h" id={id}>{icon} {title}<span className="grow" />{extra}</div>
  )

  return (
    <>
    <Cover coverKey="home" />
    <div className={`page ${cover ? '' : 'nocover'}`}>
      <div className="page-head" style={{ paddingTop: cover ? 24 : 40 }}>
        <div className="title-tools" style={{ marginTop: 0 }}><AddCoverButton coverKey="home" /></div>
        <div className="muted" style={{ fontSize: 14, fontWeight: 500 }}>{WEEKDAYS[now.getDay()]} {now.getDate()} {MONTHS[now.getMonth()]}</div>
        <h1 className="title" style={{ marginTop: 2 }}>{greet}</h1>
        <div className="tsub">
          {open.length} to-do{open.length === 1 ? '' : 's'} today{est ? ` · ${minutesText(est)} planned` : ''}
          {asks.length > 0 && <> · <button className="xlinkb" onClick={() => document.getElementById('home-asks')?.scrollIntoView({ behavior: 'smooth' })}>{asks.length} waiting on you</button></>}
        </div>
        <div className="tbtns">
          <button className="tbtn pri" onClick={() => nativeAction('planDay')}><Icon name="sun" size={14} /> Plan My Day</button>
          <span style={{ flex: 1 }} />
          <button className="tbtn ghost" title="⌥⌘D" onClick={() => nativeAction('shutdown')}><Icon name="moon" size={14} /> Shut down</button>
          <button className="tbtn ghost" title="⌥⌘R" onClick={() => nativeAction('review')}><Icon name="check" size={14} /> Weekly review</button>
        </div>
        <EventStrip events={todaysEvents(state)} />
        <div style={{ marginTop: 18 }}><BriefSection /></div>
      </div>
      <TagBar tasks={all} tag={tag} onTag={setTag} />
      {secH('⭐', 'Today', <button className="ga" title="New to-do (⌘N)" onClick={() => setAddDay(n => n + 1)}><Icon name="plus" size={14} /></button>)}
      {!day.length && !eve.length && <Empty emoji="☀️" title="Nothing left for today." text="Plan your day, or move a to-do here with ⌘T." />}
      <TaskList tasks={day} o={{ where: true }} target={{ kind: 'list', list: 'today' }} startAdding={addDay} />
      {(eve.length > 0 || day.length > 0) && (<>
        <div className="tg-h eve">☾ This Evening<span className="gc">{eve.length}</span><span className="grow" />
          <button className="ga" title="New evening to-do" onClick={() => setAddEve(n => n + 1)}><Icon name="plus" size={14} /></button></div>
        <TaskList tasks={eve} o={{ where: true }} target={{ kind: 'list', list: 'evening' }} startAdding={addEve} hideAddLine />
      </>)}

      {asks.length > 0 && (
        <div id="home-asks">
          {secH(<Icon name="comment" size={15} />, 'Waiting on you', <span className="gc">{asks.length}</span>)}
          <div className="panel">
            {asks.map(({ task, question }) => (
              <div key={task.id} className="it" onClick={() => openPeek(task.id)}>
                <Face who={question.author} size="m" />
                <div className="ib2">
                  <div className="l1"><b>{question.author}</b> asked about <b>{task.title}</b></div>
                  <div className="q ask">{question.text}</div>
                  <div className="l2">{task.project ? `${iconFor(state, task.project.id, task.project.title, 'project')} ${task.project.title}` : '🔒 Personal'} · {ago(question.created)}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {running.length > 0 && (<>
        {secH('▶', 'Working in the background')}
        <div className="panel" style={{ padding: 4 }}>
          {running.map(t => (
            <div key={t.id} className="it" onClick={() => openPeek(t.id)}>
              <Face who={t.agent!} size="m" />
              <div className="ib2">
                <div className="l1"><b>{t.agent}</b> is working on <b>{t.title}</b></div>
                <div className="l2">{(state.comments[t.id] ?? []).filter(c => c.kind === 'update').slice(-1)[0]?.text ?? 'Started'} · {ago(t.modified)}</div>
              </div>
            </div>
          ))}
        </div>
      </>)}

      {secH('📅', 'Next 3 days', <button className="xlinkb" onClick={() => nav('upcoming')}>Open Upcoming</button>)}
      {next.length ? next.map(({ i, d, tasks, events }) => (
        <div key={i}>
          <div className="tg-h sub">{i === 1 ? 'Tomorrow' : WD[d.getDay()]}<span className="gc">{d.getDate()} {MO[d.getMonth()]}</span></div>
          <EventStrip events={events} style={{ margin: '4px 0' }} />
          <TaskList tasks={tasks} o={{ where: true }} />
        </div>
      )) : <div className="muted" style={{ fontSize: 14, padding: '6px 0' }}>Nothing scheduled.</div>}

      {recent.length > 0 && (<>
        {secH('🕘', 'Recently visited')}
        <div className="cards" style={{ marginTop: 8 }}>
          {recent.map(p => (
            <button key={p.id} className="rc" onClick={() => nav('project:' + p.id)}>
              <div className="rcv" style={{ background: 'var(--hover)' }} />
              <div className="rci">{iconFor(state, p.id, p.title, 'project')}</div>
              <div className="rct">{p.title}</div>
              <div className="rcm">{ago(p.modified)}</div>
            </button>
          ))}
        </div>
      </>)}
    </div>
    </>
  )
}
