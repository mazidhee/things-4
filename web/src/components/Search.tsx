import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { api, nativeAction } from '../lib/api'
import { IconGlyph } from './IconPicker'
import { Face } from './Face'
import { useWS } from '../lib/context'
import { PERSONAS } from '../lib/agents'
import { hintFor } from '../lib/shortcuts'
import { sendToAgent } from '../chat/Conversation'
import { markOnboarding } from '../lib/onboarding'
import type { UIState } from '../lib/types'

// ⌘K (also ⌘P, ⌘F): one box to go anywhere, run any command, search everything (to-dos, pages and
// their text, database rows and their pages) and ask an agent ("ask Career …").

type Group = 'Recent' | 'Suggested' | 'Ask' | 'Go to' | 'Agents' | 'Pages' | 'Projects and areas' | 'Tags' | 'Actions' | 'To-dos' | 'Database rows' | 'Found in pages' | 'Focus on'
interface Item {
  key: string
  group: Group
  label: string
  icon?: string
  face?: string
  detail?: string
  sub?: string
  hint?: string
  /** Extra words that should find this item. */
  words?: string
  /** Fixed score for items that only appear for a query (ask, add). */
  score?: number
  run: () => void | Promise<void>
  /** Stay open (the item switches the palette into another mode). */
  keep?: boolean
}

/** How well `text` matches `q` (lowercase): exact > prefix > word start > inside > all words > letters in order; -1 if not at all. */
export function fuzzy(text: string, q: string): number {
  const t = text.toLowerCase()
  if (!q) return 0
  if (t === q) return 1000
  if (t.startsWith(q)) return 900 - Math.min(t.length, 100)
  const at = t.indexOf(q)
  if (at >= 0) return (/[\s\-–—_/·:(]/.test(t[at - 1] ?? ' ') ? 760 : 640) - Math.min(at, 100)
  const words = q.split(/\s+/).filter(Boolean)
  if (words.length > 1 && words.every(w => t.includes(w))) return 520
  // Letters in order (short names only): reward runs and word starts, give up if they're scattered too thin.
  if (t.length > 48) return -1
  let i = 0, score = 0, run = 0, gaps = 0
  for (let j = 0; j < t.length && i < q.length; j++) {
    if (t[j] === q[i]) {
      run++; score += 4 + run * 3 + (j === 0 || /[\s\-_/]/.test(t[j - 1]) ? 8 : 0); i++
    } else if (i > 0) { run = 0; gaps++ }
  }
  if (i < q.length || q.length < 2 || gaps > q.length * 4) return -1
  return Math.min(400, 100 + score - gaps)
}

/** A page id ("project:…", "inbox") as a name and icon, for Recent. */
export function describe(state: UIState, id: string): { label: string; icon?: string; face?: string } | null {
  const fixed: Record<string, [string, string]> = {
    home: ['Home', '🏠'], inbox: ['Inbox', '📥'], tasks: ['Tasks', '☑️'], upcoming: ['Upcoming', '📅'], calendar: ['Calendar', '🗓️'],
    scratchpad: ['Scratchpad', '📝'], ideas: ['Ideas', '💡'], briefs: ['Briefs', '📰']
  }
  if (fixed[id]) return { label: fixed[id][0], icon: fixed[id][1] }
  const [kind, ...rest] = id.split(':'), key = rest.join(':')
  if (kind === 'page') { const p = state.pages.find(x => x.id === key); return p ? { label: p.title || 'Untitled', icon: p.icon || '📄' } : null }
  if (kind === 'project') { const p = state.tasks.find(t => t.id === key && t.status !== 'trashed'); return p ? { label: p.title || 'New Project', icon: '◔' } : null }
  if (kind === 'area') { const a = state.areas.find(x => x.id === key); return a ? { label: a.title, icon: a.icon || '📂' } : null }
  if (kind === 'tag') return { label: key, icon: '🏷️' }
  if (kind === 'agent') return { label: key === 'Plain' ? 'Dee' : key, face: key === 'Plain' ? 'Dee' : key }
  return null
}

interface RowHit { db: string; row: string; title: string; database: string; 'page-id': string; 'page-title': string; 'page-icon': string; 'page-kind': 'page' | 'project'; match?: string }
interface TextHit { id: string; title: string; icon: string; match: string }

/** Opens a database row: its page first, then the row (Database listens for things:open-row). */
export function openRow(nav: (p: string) => void, hit: Pick<RowHit, 'db' | 'row' | 'page-id' | 'page-kind'>) {
  const target = (hit['page-kind'] === 'project' ? 'project:' : 'page:') + hit['page-id']
  const detail = { db: hit.db, row: hit.row }
  // Kept for a database that mounts after the event (a page still loading).
  ;(window as unknown as { __thingsOpenRow?: unknown }).__thingsOpenRow = detail
  nav(target)
  const fire = () => window.dispatchEvent(new CustomEvent('things:open-row', { detail }))
  setTimeout(fire, 60)
  setTimeout(fire, 600)
}

export function Search({ onClose, recent = [], onShortcuts, onChat }: { onClose: () => void; recent?: string[]; onShortcuts?: () => void; onChat?: () => void }) {
  const ws = useWS()
  const { state, nav, openPeek, page, toast, refresh, toggleSidebar, sidebarHidden, isWide, setWide } = ws
  const [q, setQ] = useState('')
  const [i, setI] = useState(0)
  const [mode, setMode] = useState<'all' | 'focus'>('all')
  const [found, setFound] = useState<{ q: string; rows: RowHit[]; pages: TextHit[] }>({ q: '', rows: [], pages: [] })
  const list = useRef<HTMLDivElement>(null)
  const needle = q.trim().toLowerCase()

  // Rows and page text are searched by the app (they aren't in the workspace state).
  useEffect(() => {
    if (needle.length < 2 || mode !== 'all') { setFound({ q: needle, rows: [], pages: [] }); return }
    let live = true
    const t = window.setTimeout(() => {
      api<{ rows: RowHit[]; pages: TextHit[] }>('GET', `/search?q=${encodeURIComponent(needle)}`)
        .then(r => { if (live) setFound({ q: needle, rows: r.rows ?? [], pages: r.pages ?? [] }) })
        .catch(() => { if (live) setFound({ q: needle, rows: [], pages: [] }) })
    }, 120)
    return () => { live = false; window.clearTimeout(t) }
  }, [needle, mode])

  const groups = useMemo(() => {
    const done = (fn: () => void | Promise<void>) => () => { onClose(); return fn() }
    const go = (p: string) => done(() => nav(p))
    const pagePath = (id?: string) => {
      const names: string[] = []
      for (let p = state.pages.find(x => x.id === id), n = 0; p && n < 4; p = state.pages.find(x => x.id === p!.parent), n++) names.unshift(p.title || 'Untitled')
      return names.join(' / ')
    }
    const theme = state.preferences?.appearance ?? 'system'
    const darkNow = theme === 'dark' || (theme === 'system' && window.matchMedia?.('(prefers-color-scheme: dark)').matches)
    const setTheme = (v: string) => done(async () => { await api('PATCH', '/settings', { appearance: v }); refresh() })
    const ask = (agent: string, text: string) => done(async () => {
      markOnboarding(ws, 'talked')
      if (!text) { window.dispatchEvent(new CustomEvent('things:ask', { detail: { agent, text: '' } })); return }
      try {
        await sendToAgent(agent, text)
        window.dispatchEvent(new CustomEvent('things:ask', { detail: { agent, text: '' } }))
        toast(`Asked ${agent}`)
      } catch {
        // Couldn't send from here: leave the question in the agent's box.
        window.dispatchEvent(new CustomEvent('things:ask', { detail: { agent, text } }))
      }
    })
    const newPage = done(async () => {
      const created = await api<{ id: string }>('POST', '/pages', { title: '', section: 'private' })
      refresh(); nav('page:' + created.id)
    })
    const newProject = done(async () => {
      const created = await api<{ id: string }[]>('POST', '/projects', { title: 'New Project' })
      refresh(); if (created[0]) nav('project:' + created[0].id)
    })
    const openTodos = state.tasks.filter(t => t.type === 'to-do' && t.status === 'open')
    const focusOn = (id: string, title: string) => done(() => { nativeAction('focus', { id, minutes: 25 }); toast(`Focus timer started: ${title}`) })

    if (mode === 'focus') {
      const today = new Set(state.tasks.filter(t => t.list === 'today' || t.list === 'evening').map(t => t.id))
      const items: Item[] = openTodos.map(t => ({ key: 'f' + t.id, group: 'Focus on' as Group, label: t.title || 'New To-Do', icon: '◯', detail: today.has(t.id) ? 'Today' : t.project?.title ?? t.area?.title, score: today.has(t.id) ? 1 : 0, run: focusOn(t.id, t.title) }))
      const scored = items.map(it => ({ it, s: needle ? fuzzy(it.label, needle) : it.score ?? 0 })).filter(x => x.s >= 0).sort((a, b) => b.s - a.s).slice(0, 40)
      return scored.length ? [{ group: 'Focus on' as Group, items: scored.map(x => x.it) }] : []
    }

    const nav0: Item[] = [
      { key: 'go:home', group: 'Go to', label: 'Home', icon: '🏠', words: 'today brief', hint: hintFor('go:home'), run: go('home') },
      { key: 'go:inbox', group: 'Go to', label: 'Inbox', icon: '📥', words: 'updates captured', hint: hintFor('go:inbox'), run: go('inbox') },
      { key: 'go:calendar', group: 'Go to', label: 'Calendar', icon: '🗓️', words: 'events week', hint: hintFor('go:calendar'), run: go('calendar') },
      { key: 'go:tasks', group: 'Go to', label: 'Tasks', icon: '☑️', words: 'to-dos todos today anytime', hint: hintFor('go:tasks'), run: go('tasks') },
      { key: 'go:upcoming', group: 'Go to', label: 'Upcoming', icon: '📅', words: 'scheduled', run: go('upcoming') },
      { key: 'go:scratchpad', group: 'Go to', label: 'Scratchpad', icon: '📝', run: go('scratchpad') },
      { key: 'go:ideas', group: 'Go to', label: 'Ideas', icon: '💡', run: go('ideas') },
      { key: 'go:briefs', group: 'Go to', label: 'Briefs', icon: '📰', words: 'letters morning', run: go('briefs') },
      { key: 'go:brief', group: 'Go to', label: 'Today’s brief', icon: '📰', run: go('brief') }
    ]
    const agents: Item[] = PERSONAS.map(a => ({ key: 'agent:' + a, group: 'Agents' as Group, label: a, face: a, detail: 'Agent', words: 'agent chat', run: go('agent:' + a) }))
    const wide = isWide(page)
    const actions: Item[] = [
      { key: 'new:todo', group: 'Actions', label: 'New to-do', icon: '➕', words: 'add task quick entry create', hint: hintFor('quick'), run: done(() => nativeAction('quickEntry')) },
      { key: 'new:page', group: 'Actions', label: 'New page', icon: '📄', words: 'add create doc note', run: newPage },
      { key: 'new:project', group: 'Actions', label: 'New project', icon: '◔', words: 'add create', run: newProject },
      { key: 'ask', group: 'Actions', label: 'Ask an agent…', icon: '💬', words: 'chat dee work school career ai', run: () => setQ('ask ') , keep: true },
      { key: 'chat', group: 'Actions', label: 'Open chat', icon: '💬', words: 'agents panel', hint: hintFor('chat'), run: done(() => onChat?.()) },
      { key: 'focus', group: 'Actions', label: 'Start focus timer…', icon: '⏱️', words: 'pomodoro timer focus', run: () => { setMode('focus'); setQ(''); setI(0) }, keep: true },
      { key: 'settings', group: 'Actions', label: 'Open settings', icon: '⚙️', words: 'preferences options', hint: hintFor('settings'), run: done(() => { const w = window as unknown as { __thingsSettings?: (s: string | null) => void }; if (w.__thingsSettings) w.__thingsSettings(null); else nativeAction('settings') }) },
      { key: 'sidebar', group: 'Actions', label: sidebarHidden ? 'Show sidebar' : 'Hide sidebar', icon: '◧', words: 'toggle sidebar', hint: hintFor('sidebar'), run: done(toggleSidebar) },
      { key: 'theme', group: 'Actions', label: darkNow ? 'Switch to light theme' : 'Switch to dark theme', icon: darkNow ? '☀️' : '🌙', words: 'toggle theme appearance dark mode light mode', run: setTheme(darkNow ? 'light' : 'dark') },
      ...(theme !== 'system' ? [{ key: 'theme:system', group: 'Actions' as Group, label: 'Use the system theme', icon: '🖥️', words: 'appearance theme auto', run: setTheme('system') }] : []),
      { key: 'wide', group: 'Actions', label: wide ? 'Turn off full width' : 'Full width', icon: '↔️', words: 'toggle wide layout', run: done(() => setWide(page, !wide)) },
      { key: 'shortcuts', group: 'Actions', label: 'Keyboard shortcuts', icon: '⌨️', words: 'help keys', hint: hintFor('shortcuts'), run: done(() => onShortcuts?.()) },
      { key: 'plan', group: 'Actions', label: 'Plan My Day', icon: '☀️', hint: hintFor('planDay'), run: done(() => nativeAction('planDay')) },
      { key: 'shutdown', group: 'Actions', label: 'Shut Down the Day', icon: '🌙', hint: hintFor('shutdown'), run: done(() => nativeAction('shutdown')) },
      { key: 'review', group: 'Actions', label: 'Weekly Review', icon: '✅', hint: hintFor('review'), run: done(() => nativeAction('review')) },
      { key: 'fullscreen', group: 'Actions', label: 'Full screen', icon: '⛶', hint: hintFor('fullscreen'), run: done(() => nativeAction('fullscreen')) }
    ]
    const pages: Item[] = state.pages.map(p => ({ key: 'page:' + p.id, group: 'Pages' as Group, label: p.title || 'Untitled', icon: p.icon || '📄', detail: p.parent ? pagePath(p.parent) : (p.section === 'work' ? 'Work' : p.section === 'journal' ? 'Journal' : 'Personal'), run: go('page:' + p.id) }))
    const places: Item[] = [
      ...state.areas.map(a => ({ key: 'area:' + a.id, group: 'Projects and areas' as Group, label: a.title, icon: a.icon || '📂', detail: 'Area', run: go('area:' + a.id) })),
      ...state.tasks.filter(t => t.type === 'project' && t.status === 'open').map(p => ({ key: 'project:' + p.id, group: 'Projects and areas' as Group, label: p.title || 'New Project', icon: '◔', detail: p.area ? `Project · ${p.area.title}` : 'Project', run: go('project:' + p.id) }))
    ]
    const tags: Item[] = state.tags.map(t => ({ key: 'tag:' + t.name, group: 'Tags' as Group, label: t.name, icon: '🏷️', detail: 'Tag', run: go('tag:' + t.name) }))

    if (!needle) {
      const seen = new Set<string>()
      const rec: Item[] = recent.filter(r => r !== page && !seen.has(r) && seen.add(r)).map(r => { const d = describe(state, r); return d ? { key: 'recent:' + r, group: 'Recent' as Group, label: d.label, icon: d.icon, face: d.face, run: go(r) } : null })
        .filter(Boolean).slice(0, 6) as Item[]
      const suggested = ['new:todo', 'new:page', 'ask', 'focus', 'settings', 'shortcuts'].map(k => actions.find(a => a.key === k)!).map(a => ({ ...a, group: 'Suggested' as Group }))
      return [
        ...(rec.length ? [{ group: 'Recent' as Group, items: rec }] : []),
        { group: 'Suggested' as Group, items: suggested },
        { group: 'Go to' as Group, items: nav0.slice(0, 5) }
      ]
    }

    // "ask Career what's next", "ask dee", or just "ask".
    const asks: Item[] = []
    const m = q.trim().match(/^ask(?:\s+(\S+))?(?:\s+([\s\S]*))?$/i)
    if (m) {
      const who = m[1] ? PERSONAS.find(a => a.toLowerCase().startsWith(m[1].toLowerCase())) : undefined
      if (who) { const text = (m[2] ?? '').trim(); asks.push({ key: 'ask:' + who, group: 'Ask', label: text ? `Ask ${who}: ${text}` : `Ask ${who}…`, face: who, detail: text ? 'Send' : 'Open chat', score: 2000, run: ask(who, text) }) }
      else if (!m[1]) PERSONAS.forEach((a, n) => asks.push({ key: 'ask:' + a, group: 'Ask', label: `Ask ${a}…`, face: a, detail: 'Type your question after the name', score: 1990 - n, run: () => setQ(`ask ${a} `), keep: true }))
    }
    if (!asks.length) asks.push({ key: 'ask:dee', group: 'Ask', label: `Ask Dee “${q.trim()}”`, face: 'Dee', score: 30, run: ask('Dee', q.trim()) })
    const add: Item = { key: 'add', group: 'Actions', label: `Add “${q.trim()}” to the Inbox`, icon: '➕', score: 25, run: done(async () => { await api('POST', '/tasks', { title: q.trim() }); refresh(); toast('Added to the Inbox') }) }

    const todos: Item[] = state.tasks.filter(t => (t.type === 'to-do' || t.type === 'idea') && t.status !== 'trashed').map(t => {
      // Many long titles: only whole-word or in-text matches count, not scattered letters.
      const f = fuzzy(t.title, needle)
      const s = Math.max(f >= 500 ? f : -1, t.notes.toLowerCase().includes(needle) ? 300 : -1, t.tags.some(x => x.toLowerCase().includes(needle)) ? 320 : -1)
      return { key: t.id, group: 'To-dos' as Group, label: t.title || 'New To-Do', icon: t.status === 'open' ? '◯' : '✓', detail: t.project?.title ?? t.area?.title ?? (t.status === 'open' ? t.list[0].toUpperCase() + t.list.slice(1) : 'Done'), score: s < 0 ? -1 : s - (t.status === 'open' ? 0 : 60), run: done(() => openPeek(t.id)) }
    })
    const rows: Item[] = found.q === needle ? found.rows.map((r, n) => ({
      key: 'row:' + r.row, group: 'Database rows' as Group, label: r.title || 'Untitled', icon: '▤', detail: [r.database, r['page-title']].filter(Boolean).join(' · '),
      sub: r.match, score: Math.max(fuzzy(r.title, needle), 300) - n, run: done(() => openRow(nav, r))
    })) : []
    const inText: Item[] = found.q === needle ? found.pages.filter(p => fuzzy(p.title, needle) < 0).map((p, n) => ({
      key: 'text:' + p.id, group: 'Found in pages' as Group, label: p.title || 'Untitled', icon: p.icon || '📄', sub: p.match, score: 280 - n, run: go('page:' + p.id)
    })) : []

    const scoreOf = (it: Item) => it.score ?? Math.max(fuzzy(it.label, needle), it.words ? fuzzy(it.words, needle) - 120 : -1, it.detail && it.group !== 'Pages' ? fuzzy(it.detail, needle) - 300 : -1)
    const all = [...asks, ...nav0, ...agents, ...pages, ...places, ...tags, ...actions, add, ...todos, ...rows, ...inText]
    const caps: Partial<Record<Group, number>> = { 'To-dos': 8, 'Database rows': 8, 'Found in pages': 6, Pages: 10, Tags: 5 }
    const byGroup = new Map<Group, { it: Item; s: number }[]>()
    for (const it of all) {
      const s = scoreOf(it)
      if (s < 0) continue
      byGroup.set(it.group, [...(byGroup.get(it.group) ?? []), { it, s }])
    }
    return [...byGroup.entries()].map(([group, xs]) => {
      const sorted = xs.sort((a, b) => b.s - a.s).slice(0, caps[group] ?? 8)
      return { group, best: sorted[0]?.s ?? 0, items: sorted.map(x => x.it) }
    }).sort((a, b) => b.best - a.best)
  }, [q, needle, mode, found, state, page, recent, nav, openPeek, onClose, onChat, onShortcuts, refresh, toast, toggleSidebar, sidebarHidden, isWide, setWide, ws])

  const flat = groups.flatMap(g => g.items)
  const onlyFallback = !!needle && mode === 'all' && flat.every(it => it.key === 'add' || it.key.startsWith('ask:'))
    && !/^ask\b/i.test(q.trim()) && found.q === needle
  useEffect(() => setI(0), [q, mode])
  useEffect(() => { list.current?.querySelector('.mi.on')?.scrollIntoView({ block: 'nearest' }) }, [i])
  const choose = (it?: Item) => { if (it) void it.run() }

  let n = -1
  const rows: ReactNode[] = []
  for (const g of groups) {
    rows.push(<div key={'h' + g.group} className="xpal-h">{g.group}</div>)
    for (const it of g.items) {
      const at = ++n
      rows.push(
        <button key={it.group + it.key} className={`mi xpal-it ${at === i ? 'on' : ''}`} onMouseMove={() => at !== i && setI(at)} onClick={() => choose(it)}>
          <span className="xpal-ic">{it.face ? <Face who={it.face} size="s" /> : <IconGlyph icon={it.icon} size={16} />}</span>
          <span className="xpal-t"><span className="l">{it.label}</span>{it.sub && <span className="s">{it.sub}</span>}</span>
          {it.detail && <span className="xpal-d">{it.detail}</span>}
          {it.hint && <kbd className="xpal-k">{it.hint}</kbd>}
        </button>
      )
    }
  }

  return (
    <div className="tveil on" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="tmodal tfind xpal" role="dialog" aria-label="Command palette">
        {mode === 'focus' && <div className="xpal-mode"><button onClick={() => { setMode('all'); setQ('') }}>‹ All commands</button> Start a 25-minute focus timer on…</div>}
        <input autoFocus value={q} placeholder={mode === 'focus' ? 'Which to-do?' : 'Search, go to, or type a command… (try “ask Career”)'} onChange={e => setQ(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Escape') { e.preventDefault(); if (mode !== 'all') { setMode('all'); setQ('') } else onClose() }
            else if (e.key === 'ArrowDown' || (e.ctrlKey && e.key === 'n')) { e.preventDefault(); setI(x => (flat.length ? (x + 1) % flat.length : 0)) }
            else if (e.key === 'ArrowUp' || (e.ctrlKey && e.key === 'p')) { e.preventDefault(); setI(x => (flat.length ? (x - 1 + flat.length) % flat.length : 0)) }
            else if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); choose(flat[i]) }
            else if (e.key === 'Backspace' && !q && mode !== 'all') { setMode('all') }
          }} />
        <div className="res search-res xpal-res" ref={list}>
          {onlyFallback && <div className="xempty-mini xpal-none">No pages, to-dos or rows match “{q.trim()}”. Add it as a to-do, or ask Dee:</div>}
          {rows}
          {!flat.length && (
            <div className="xempty-mini">
              {mode === 'focus' ? 'No open to-do matches. Add one first, then start the timer on it.' : <>Nothing matches “{q.trim()}”. Check the spelling, or try fewer words.</>}
            </div>
          )}
        </div>
        <div className="xpal-foot"><span><kbd>↑</kbd><kbd>↓</kbd> move</span><span><kbd>↵</kbd> open</span><span><kbd>esc</kbd> close</span><span className="grow" /><span><kbd>⌘/</kbd> all shortcuts</span></div>
      </div>
    </div>
  )
}
