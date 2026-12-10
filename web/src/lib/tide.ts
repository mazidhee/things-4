import { useEffect, useState } from 'react'
import { api } from './api'

// Tide, from Things 4's side. Tide decides what to learn and judges mastery; Wren puts timed study on the
// calendar as blocks whose notes carry a tide:// link; Things only opens those links and shows what Tide
// is studying now. Nothing here writes to Tide. All Tide reads go through the Mac app (GET /tide/now), so
// the page never holds Tide's token and never needs to reach another origin.

/** The characters Plain allows in a Tide link (LearnPlanner.linkCheck). */
const LINK = /tide:\/\/[\w/?=&%.-]+/

/** The first tide:// link in any of the texts (a block's link, notes or url). */
export function tideLink(...texts: (string | null | undefined)[]): string | undefined {
  for (const t of texts) { const m = t ? LINK.exec(t) : null; if (m) return m[0] }
  return undefined
}

type W = { __thingsDryRun?: boolean; __thingsOpened?: string[] }

/** Opens a study block in Tide. Tests (window.__thingsDryRun) only record it: Tide never opens. */
export async function openInTide(link: string, title?: string, from = 'calendar') {
  const w = window as unknown as W
  if (w.__thingsDryRun) (w.__thingsOpened ??= []).push(link)
  await api('POST', '/tide/open', { url: link, title, from, ...(w.__thingsDryRun ? { dryRun: true } : {}) }).catch(() => {})
}

export interface TideNow { lesson: string; itemId?: string; startedAt?: string }

/** What Tide is open on right now, or null when nothing is, Tide is closed, or it doesn't say. */
export async function tideNow(): Promise<TideNow | null> {
  const r = await api<{ now: TideNow | null }>('GET', '/tide/now').catch(() => null)
  return r?.now?.lesson ? r.now : null
}

/** Studying now, polled lightly (every minute, and when the window comes back), with minutes so far. */
export function useTideNow(every = 60_000): { now: TideNow; minutes: number } | null {
  const [now, setNow] = useState<TideNow | null>(null)
  const [, tick] = useState(0)
  useEffect(() => {
    let live = true
    const read = () => { if (document.visibilityState !== 'hidden') tideNow().then(n => { if (live) setNow(n) }) }
    read()
    const t = window.setInterval(() => { read(); tick(x => x + 1) }, every)
    document.addEventListener('visibilitychange', read)
    return () => { live = false; window.clearInterval(t); document.removeEventListener('visibilitychange', read) }
  }, [every])
  if (!now) return null
  const started = now.startedAt ? Date.parse(now.startedAt) : NaN
  return { now, minutes: Number.isFinite(started) ? Math.max(0, Math.round((Date.now() - started) / 60_000)) : 0 }
}
