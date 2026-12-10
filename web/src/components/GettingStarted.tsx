import { useEffect, useState } from 'react'
import { api } from '../lib/api'
import { useWS } from '../lib/context'
import { onboardingOf } from '../lib/onboarding'
import { ownTodos } from '../lib/undo'

/** First run: four steps on Home that tick themselves off as you do them. */
export function GettingStarted() {
  const ws = useWS()
  const { state, nav, refresh, toast } = ws
  const o = onboardingOf(ws)
  const [calendar, setCalendar] = useState(false)
  const [adding, setAdding] = useState(false)
  const [text, setText] = useState('')
  useEffect(() => {
    if (o.state !== 'on') return
    api<{ shown: boolean }[]>('GET', '/calendars').then(cs => setCalendar(cs.some(c => c.shown)), () => setCalendar(false))
  }, [o.state, state.events.length])
  if (o.state !== 'on') return null

  const hide = async () => { await api('PATCH', '/ui/meta', { onboarding: { ...o, state: 'done' } }); refresh() }
  const addTodo = async () => {
    const t = text.trim(); if (!t) { setAdding(false); return }
    await api('POST', '/tasks', { title: t, when: 'today' }); setText(''); setAdding(false); refresh(); toast('Added to Today')
  }
  const steps = [
    { key: 'todo', done: ownTodos(state).some(t => t.type === 'to-do'), title: 'Add a to-do', text: 'Anything on your mind. It goes in Today; ⌘N works from anywhere in the app.',
      action: adding ? null : <button className="tbtn" onClick={() => setAdding(true)}>Add a to-do</button> },
    { key: 'page', done: state.pages.length > 0, title: 'Make a page', text: 'Notes, plans, a reading list. Type / on a page for headings, lists and databases.',
      action: <button className="tbtn" onClick={async () => { const p = await api<{ id: string }>('POST', '/pages', { title: '', section: 'private' }); refresh(); nav('page:' + p.id) }}>New page</button> },
    { key: 'talked', done: !!o.talked, title: 'Talk to an agent', text: 'Dee plans your day; Work, School and Career look after their part. Ask one something.',
      action: <button className="tbtn" onClick={() => window.dispatchEvent(new CustomEvent('things:ask', { detail: { agent: 'Dee', text: 'Hi Dee, what can you do for me?' } }))}>Say hi to Dee</button> },
    { key: 'calendar', done: calendar, title: 'Connect your calendar', text: 'Your Mac’s calendars show beside your to-dos, so Dee can plan around meetings.',
      action: <button className="tbtn" onClick={() => { const w = window as unknown as { __thingsSettings?: (s: string) => void }; w.__thingsSettings?.('calendar') }}>Connect calendar</button> }
  ]
  const left = steps.filter(s => !s.done).length
  return (
    <div className="xstart" aria-label="Getting started">
      <div className="xstart-h">
        <b>{left ? 'Getting started' : 'You’re all set'}</b>
        <span className="muted">{left ? `${steps.length - left} of ${steps.length} done` : 'Everything is ready.'}</span>
        <span className="grow" />
        <button className="xlinkb" onClick={hide}>{left ? 'Hide' : 'Done'}</button>
      </div>
      {steps.map(s => (
        <div key={s.key} className={`xstart-step ${s.done ? 'done' : ''}`} data-step={s.key}>
          <span className={`tcb ${s.done ? 'on' : ''}`} aria-checked={s.done} role="checkbox" />
          <div className="xstart-b">
            <div className="t">{s.title}</div>
            {!s.done && <div className="d">{s.text}</div>}
            {!s.done && s.key === 'todo' && adding && (
              <input className="xstart-in" autoFocus value={text} placeholder="What do you need to do?" onChange={e => setText(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') void addTodo(); if (e.key === 'Escape') { setAdding(false); setText('') } }} onBlur={() => void addTodo()} />
            )}
          </div>
          {!s.done && s.action}
        </div>
      ))}
    </div>
  )
}
