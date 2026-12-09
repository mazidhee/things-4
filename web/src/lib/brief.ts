import { daysFromToday, minutesText, relativeDay } from './dates'
import * as L from './lists'
import type { Task, UIState } from './types'

// The morning brief's reasoning, shared by Home's one-line teaser and the Brief page.

const PRIO: Record<string, number> = { none: 0, low: 1, medium: 2, high: 3, urgent: 4 }

export function top3(s: UIState): { t: Task; why: string }[] {
  const isToday = (t: Task) => t.list === 'today' || t.list === 'evening'
  const cands = L.todos(s).filter(t => t.status === 'open' && (isToday(t) || t.deadline || (PRIO[t.priority ?? 'none'] ?? 0) >= 3 || t.state === 'in-progress'))
  const qs = (t: Task) => L.openQuestions(s, t.id)
  const score = (t: Task) => (t.deadline ? Math.max(0, 40 - daysFromToday(t.deadline) * 8) : 0) + (PRIO[t.priority ?? 'none'] ?? 0) * 6
    + (t.state === 'in-progress' ? 10 : 0) + (isToday(t) ? 8 : 0) + (qs(t).length ? 4 : 0)
  return cands.map(t => ({ t, s: score(t) })).sort((a, b) => b.s - a.s).slice(0, 3).map(({ t }) => {
    const why: string[] = []
    if (t.deadline) {
      const n = daysFromToday(t.deadline)
      why.push(n < 0 ? `${-n} day${n === -1 ? '' : 's'} overdue` : n === 0 ? 'due today' : n === 1 ? 'due tomorrow' : `due ${relativeDay(t.deadline, true)}`)
    }
    if ((PRIO[t.priority ?? 'none'] ?? 0) >= 3) why.push(`${t.priority} priority`)
    if (t.state === 'in-progress') why.push(t['left-off'] ? `in progress — you left off at “${t['left-off']}”` : 'in progress')
    if (qs(t).length) why.push(`${qs(t)[0].author} is waiting on your answer`)
    if (!why.length && isToday(t)) why.push('planned for today')
    if (t.estimate_minutes) why.push('about ' + minutesText(t.estimate_minutes))
    return { t, why: why.join(', ') }
  })
}

export interface News { agent: string; verb: string; task: Task; text: string; at: string; done: boolean }

/** What agents did in the last 30 hours: finished to-dos and progress updates. */
export function agentNews(s: UIState): News[] {
  const since = Date.now() - 30 * 3600_000
  const out: News[] = []
  for (const t of s.tasks) {
    const updates = (s.comments[t.id] ?? []).filter(c => !c['from-user'] && c.kind === 'update' && new Date(c.created).getTime() >= since)
    const last = updates[updates.length - 1]
    if (t.agent && t.status === 'completed' && t['completed-at'] && new Date(t['completed-at']).getTime() >= since) {
      out.push({ agent: t.agent, verb: 'finished', task: t, text: last?.text ?? '', at: t['completed-at'], done: true })
    } else if (last) {
      out.push({ agent: last.author, verb: 'updated', task: t, text: last.text, at: last.created, done: false })
    }
  }
  return out.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 6)
}

export function todaysEvents(s: UIState) {
  return s.events.filter(e => e.start.slice(0, 10) === s.today || new Date(e.start).toDateString() === new Date().toDateString())
}
