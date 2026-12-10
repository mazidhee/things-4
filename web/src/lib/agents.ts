import type { Task, UIState } from './types'
import { openQuestions } from './lists'

// Agents you talk to have faces: Dee (personal; called Plain in old data), Work, School, Career.
// Coding tools are sessions inside a project (one per repo): Claude Code, Codex, Copilot, Gemini.
export const PERSONAS = ['Dee', 'Work', 'School', 'Career']
export const ENGINES = ['Claude Code', 'Codex', 'Copilot', 'Gemini']
export const ENGINE_GLYPH: Record<string, string> = { 'Claude Code': '✻', Codex: '❯', Copilot: '◇', Gemini: '✦' }
export const isEngine = (name?: string) => !!name && ENGINES.includes(name)

export const PERSONA_ROLE: Record<string, string> = {
  Dee: 'Your chief of staff: plans your day and week, writes the morning brief, keeps your calendar, errands and reminders.',
  Work: 'Knows every work project. Hands coding to each project’s own session and keeps you posted.',
  School: 'Classes, exams and revision. Turns notes into study tasks.',
  Career: 'Applications, follow-ups and interviews.'
}

/** Which agent you talk to about a to-do: coding sessions answer through Work. */
export function personaOf(agent?: string) {
  if (!agent) return undefined
  // Dee's engine has gone by Plain/plain/Wren; any of them is Dee.
  if (/^(plain|wren|dee)$/i.test(agent.trim())) return 'Dee'
  return isEngine(agent) ? 'Work' : agent
}

export function waitingFor(s: UIState, persona: string) {
  return s.tasks.filter(t => t.status === 'open').reduce((n, t) =>
    n + openQuestions(s, t.id).filter(q => personaOf(q.author) === persona).length, 0)
}

export function busy(s: UIState, persona: string) {
  return s.tasks.some(t => t.status === 'open' && t.state === 'in-progress' && personaOf(t.agent) === persona)
}

/** A project's session: the coding tool doing most of its to-dos (Claude Code if none yet). */
export function projectSession(s: UIState, projectID: string) {
  const kids = s.tasks.filter(t => t['project-id'] === projectID && t.type === 'to-do')
  const live = kids.find(t => t.status === 'open' && t.state === 'in-progress' && isEngine(t.agent))
  const counts: Record<string, number> = {}
  kids.forEach(t => { if (isEngine(t.agent)) counts[t.agent!] = (counts[t.agent!] ?? 0) + 1 })
  const top = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0]
  const engine = live?.agent ?? top
  const asks = kids.filter(t => t.status === 'open').reduce((n, t) => n + openQuestions(s, t.id).length, 0)
  const lastDone = kids.filter(t => t.status === 'completed' && isEngine(t.agent)).sort((a, b) => (b['completed-at'] ?? '').localeCompare(a['completed-at'] ?? ''))[0]
  return { engine, working: live as Task | undefined, asks, lastDone, used: !!engine }
}

/** A to-do's tags without the one naming its agent ("plain", "work"…): the face already says it. */
export function shownTags(t: Task) {
  const names = new Set([t.agent, personaOf(t.agent), t.agent === 'Dee' || t.agent === 'Plain' ? 'plain' : undefined]
    .filter(Boolean).map(n => n!.toLowerCase()))
  return t.tags.filter(x => !names.has(x.toLowerCase()) && x.toLowerCase() !== 'plain')
}
