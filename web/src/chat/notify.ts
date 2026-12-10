import { api } from '../lib/api'
import { PERSONAS } from '../lib/agents'
import { plain, subscribe, type Message } from './plain'

/*
 * Desktop notifications for agents' replies, as the old desktop app gave them: when an agent writes to the
 * owner (an answer, a question, a finished job) and Things 4 isn't in front, Things 4 posts a notification
 * (POST /ui/notify {title, body, page}; clicking it opens that agent's chat). The first look only learns
 * what's already there, so nothing old ever notifies.
 */
const plainText = (t: string) =>
  t.replace(/```[\s\S]*?```/g, ' ').replace(/[*_`#>]+/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/\s+/g, ' ').trim()

export function startAgentNotifications(): () => void {
  const seen = new Map<string, Set<string>>()
  let ids: Map<string, string | null> | null = null
  let busy = false, again = false

  async function agentIds() {
    if (ids) return ids
    const list = await plain.agents()
    ids = new Map(PERSONAS.map((p, i) => [p, i === 0 ? null : list.find(a => a.name.toLowerCase() === p.toLowerCase())?.id ?? null]))
    for (const [p, id] of ids) if (p !== PERSONAS[0] && !id) ids.delete(p)
    return ids
  }

  async function look() {
    if (busy) { again = true; return }
    busy = true
    try {
      for (const [persona, id] of await agentIds()) {
        const state = await plain.state(id).catch(() => null)
        if (!state) continue
        const known = seen.get(persona)
        const fresh: Message[] = []
        for (const m of state.messages) {
          if (m.role !== 'assistant' || !m.text?.trim()) continue
          if (known && !known.has(m.id)) fresh.push(m)
        }
        seen.set(persona, new Set(state.messages.map(m => m.id)))
        if (!known || !fresh.length) continue
        if (document.hasFocus() && !document.hidden) continue
        const last = fresh[fresh.length - 1]
        const asking = !!last.answerChoices || !!last.approval
        const text = plainText(last.text.replace(/^⚠️?\s*/, ''))
        await api('POST', '/ui/notify', {
          title: asking ? `${persona} is asking` : persona,
          body: text.length > 160 ? text.slice(0, 157).replace(/\s+\S*$/, '') + '…' : text,
          page: 'agent:' + persona,
          id: last.id,
        }).catch(() => {})
      }
    } finally {
      busy = false
      if (again) { again = false; void look() }
    }
  }

  void look()
  let timer: number | undefined
  const stop = subscribe(e => {
    if (e.type !== 'refresh') return
    window.clearTimeout(timer)
    timer = window.setTimeout(() => void look(), 400)
  }, () => {})
  return () => { window.clearTimeout(timer); stop() }
}
