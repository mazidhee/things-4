import { nativeAction } from '../lib/api'
import { useWS } from '../lib/context'
import { addDays, dayString, MO, MONTHS, minutesText, startOfToday, timeOf, WD, WEEKDAYS, ago } from '../lib/dates'
import * as L from '../lib/lists'
import type { CalendarEvent, Task } from '../lib/types'
import { Face } from '../components/Face'
import { Icon } from '../components/Icon'
import { Empty, TaskList } from '../components/TaskRow'

export function EventStrip({ events }: { events: CalendarEvent[] }) {
  if (!events.length) return null
  const now = new Date()
  return (
    <div className="tev">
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

export function Home() {
  const { state, justDone, openPeek, nav } = useWS()
  const now = new Date(), h = now.getHours()
  const greet = h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'
  const today = L.today(state)
  const shown = visible(today, justDone, state.tasks)
  const day = shown.filter(t => t.list !== 'evening' && !(t.status !== 'open' && t.evening))
  const eve = shown.filter(t => t.list === 'evening' || (t.status !== 'open' && t.evening))
  const est = today.reduce((a, t) => a + (t.estimate_minutes ?? 0), 0)
  const asks = L.waitingOnYou(state)
  const todayEvents = state.events.filter(e => dayString(new Date(e.start)) === state.today)
  const next = [1, 2, 3].map(i => {
    const d = addDays(startOfToday(), i), key = dayString(d)
    return { d, tasks: L.upcoming(state).filter(t => t['start-date'] === key), events: state.events.filter(e => dayString(new Date(e.start)) === key) }
  }).filter(x => x.tasks.length || x.events.length)
  const working = state.tasks.filter(t => t.status === 'open' && t.agent && t.state === 'in-progress')

  return (
    <div className="page nocover">
      <div className="page-head" style={{ paddingTop: 40 }}>
        <button className="xbrief" onClick={() => nav('brief')} style={{ width: '100%', textAlign: 'left' }}>
          <span>📰</span><span><b>Today’s brief</b> <span className="muted">· {today.length} to-do{today.length === 1 ? '' : 's'}, {todayEvents.length} meeting{todayEvents.length === 1 ? '' : 's'}{asks.length ? `, ${asks.length} question${asks.length === 1 ? '' : 's'} for you` : ''}</span></span>
        </button>
        <div className="muted" style={{ fontSize: 14, fontWeight: 500, marginTop: 22 }}>{WEEKDAYS[now.getDay()]} {now.getDate()} {MONTHS[now.getMonth()]}</div>
        <h1 className="title" style={{ marginTop: 2 }}>{greet}</h1>
        <div className="tsub">{today.length} to-do{today.length === 1 ? '' : 's'} today{est ? ` · ${minutesText(est)} planned` : ''}{asks.length ? ` · ${asks.length} waiting on you` : ''}</div>
        <div className="tbtns">
          <button className="tbtn pri" onClick={() => nativeAction('planDay')}><Icon name="sun" size={14} /> Plan My Day</button>
          <span style={{ flex: 1 }} />
          <button className="tbtn ghost" title="⌥⌘D" onClick={() => nativeAction('shutdown')}><Icon name="moon" size={14} /> Shut down</button>
          <button className="tbtn ghost" title="⌥⌘R" onClick={() => nativeAction('review')}><Icon name="check" size={14} /> Weekly review</button>
        </div>
        <EventStrip events={todayEvents} />
      </div>

      <div className="tg-h">⭐ Today</div>
      {day.length || eve.length ? <TaskList tasks={day} o={{ where: true }} target={{ kind: 'list', list: 'today' }} />
        : <><Empty emoji="☀️" title="Nothing left for today." text="Plan your day, or move a to-do here with When › Today." /><TaskList tasks={[]} target={{ kind: 'list', list: 'today' }} /></>}
      {(eve.length > 0 || day.length > 0) && (<>
        <div className="tg-h eve">☾ This Evening<span className="gc">{eve.length}</span></div>
        <TaskList tasks={eve} o={{ where: true }} target={{ kind: 'list', list: 'evening' }} addLabel="New evening to-do" />
      </>)}

      {asks.length > 0 && (<>
        <div className="tg-h"><Icon name="comment" size={15} /> Waiting on you<span className="gc">{asks.length}</span></div>
        <div className="panel">
          {asks.map(({ task, question }) => (
            <div key={task.id} className="it" onClick={() => openPeek(task.id)}>
              <Face who={question.author} size="m" />
              <div className="ib2">
                <div className="l1"><b>{question.author}</b> asked about <b>{task.title}</b></div>
                <div className="q ask">{question.text}</div>
                <div className="l2">{L.place(task) || 'Personal'} · {ago(question.created)}</div>
              </div>
            </div>
          ))}
        </div>
      </>)}

      {working.length > 0 && (<>
        <div className="tg-h">▶ Agents working</div>
        <TaskList tasks={working} o={{ where: true }} />
      </>)}

      <div className="tg-h">📅 Next 3 days<span className="grow" /><button className="xlinkb" onClick={() => nav('upcoming')}>Open Upcoming</button></div>
      {next.length ? next.map(({ d, tasks, events }) => (
        <div key={d.toISOString()}>
          <div className="tg-h sub">{d.getTime() === addDays(startOfToday(), 1).getTime() ? 'Tomorrow' : WD[d.getDay()]}<span className="gc">{d.getDate()} {MO[d.getMonth()]}</span></div>
          <EventStrip events={events} />
          <TaskList tasks={tasks} o={{ where: true }} />
        </div>
      )) : <div className="muted" style={{ fontSize: 14, padding: '6px 0' }}>Nothing scheduled.</div>}
    </div>
  )
}
