import { api } from './api'

// Today's brief as Dee's server keeps it: when it was written, why, up to when it read your agent
// chats, and what has happened since (so the Brief page can say how current it is and refresh it).

export interface BriefBasis { reason?: string; evidenceUntil?: string; read?: string[] }
export interface BriefPending { count: number; agents: string[]; latest?: string; touches: string[] }
export interface BriefStatus {
  status: 'ready' | 'writing' | 'missing' | 'unavailable'
  day: string
  madeAt?: string
  reason?: string
  since?: string
  basis?: BriefBasis
  pending?: BriefPending
}

type Fake = { status?: BriefStatus; refreshed?: string[] }
// Tests set __thingsDryRun (and __thingsDeeBrief for the answer) so they never reach your real Dee.
const fake = () => {
  const w = window as unknown as { __thingsDryRun?: boolean; __thingsDeeBrief?: Fake }
  return w.__thingsDryRun ? (w.__thingsDeeBrief ??= {}) : null
}

export async function briefStatus(day: string): Promise<BriefStatus> {
  const f = fake()
  if (f) return f.status ?? { status: 'unavailable', day }
  return api<BriefStatus>('GET', `/plain/api/mac/brief/status?day=${day}`)
}

export async function refreshBrief(day: string): Promise<BriefStatus> {
  const f = fake()
  if (f) {
    (f.refreshed ??= []).push(day)
    return (f.status = { ...(f.status ?? { day }), status: 'writing', day, reason: 'you asked for a fresh one', since: new Date().toISOString() })
  }
  return api<BriefStatus>('POST', '/plain/api/mac/brief/refresh', { day })
}

const names = (xs: string[]) => xs.length <= 1 ? xs.join('') : xs.slice(0, -1).join(', ') + ' and ' + xs[xs.length - 1]

/** One line on how current the brief is, and whether Dee is about to update it. */
export function behind(p: BriefPending | undefined): string | null {
  if (!p || !p.count) return null
  const where = `${p.count} message${p.count === 1 ? '' : 's'} in your ${names(p.agents)} chat${p.agents.length === 1 ? '' : 's'}`
  return p.touches.length
    ? `Since then: ${where}, about ${names(p.touches)}. Dee will update it within minutes, or refresh now.`
    : `Since then: ${where}. Dee folds these in within the hour, or refresh now.`
}
