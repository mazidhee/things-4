import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, isNative, nativeAction } from './lib/api'
import { WorkspaceContext, type PageID, type ToastAction, type Workspace } from './lib/context'
import { useWorkspace } from './lib/store'
import { Peek } from './components/Peek'
import { Search } from './components/Search'
import { Sidebar } from './components/Sidebar'
import { TopBar } from './components/TopBar'
import { TabStrip } from './components/Tabs'
import { SettingsSheet } from './components/Settings'
import { Home } from './pages/Home'
import { Inbox, TagPage, Tasks, Upcoming } from './pages/Lists'
import { Agent, Ideas, Scratchpad } from './pages/More'
import { Area, Project } from './pages/Project'
import { Page } from './pages/Page'
import { Journal } from './pages/Journal'
import { JOURNAL } from './lib/features'
import { Briefs } from './pages/Briefs'
import { CalendarPage } from './pages/Calendar'
import { ChatPanel, defaultAgent } from './components/Chat'
import { ShortcutsSheet } from './components/Shortcuts'
import { ownTodos, takeUndo } from './lib/undo'

function readPage(): PageID {
  const h = decodeURIComponent(location.hash.slice(1))
  return !h || h === 'brief' ? 'home' : h
}


export default function App() {
  const { state, error, refresh } = useWorkspace()
  const [peek, setPeek] = useState<string | null>(null)
  const [justDone, setJustDone] = useState<Set<string>>(new Set())
  const [toastText, setToast] = useState<{ text: string; action?: ToastAction } | null>(null)
  const toastTimer = useRef<number | undefined>(undefined)
  const [searching, setSearching] = useState(false)
  const [shortcuts, setShortcuts] = useState(false)
  // Pages you opened lately, newest first (the palette's Recent).
  const [recent, setRecent] = useState<string[]>(() => { try { return JSON.parse(localStorage.getItem('things4.recent') ?? '[]') as string[] } catch { return [] } })
  const [sidebarOpen, setSidebarOpen] = useState(false)

  // Tabs, as in Notion: each keeps its own page and back/forward history, and stays alive when
  // you switch away (scroll, open toggles and edits are kept). Remembered between launches.
  type Tab = { id: string; page: PageID; back: PageID[]; fwd: PageID[] }
  const newTab = (p: PageID): Tab => ({ id: Math.random().toString(36).slice(2), page: p, back: [], fwd: [] })
  const [tabs, setTabs] = useState<{ list: Tab[]; at: number }>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('things4.tabs.v2') ?? 'null') as { list: Tab[]; at: number } | null
      if (saved?.list?.length) {
        const at = Math.min(saved.at, saved.list.length - 1)
        const hashPage = location.hash ? readPage() : null
        return { list: saved.list.map((t, i) => (i === at && hashPage ? { ...t, page: hashPage } : t)), at }
      }
    } catch { /* storage unavailable */ }
    return { list: [newTab(readPage())], at: 0 }
  })
  const current = tabs.list[Math.min(tabs.at, tabs.list.length - 1)]
  const page = current.page
  useEffect(() => { try { localStorage.setItem('things4.tabs.v2', JSON.stringify(tabs)) } catch { /* storage unavailable */ } }, [tabs])
  useEffect(() => { try { history.replaceState(null, '', '#' + encodeURIComponent(page)) } catch { /* file:// */ } }, [page])
  useEffect(() => {
    setRecent(r => {
      const next = [page, ...r.filter(x => x !== page)].slice(0, 12)
      try { localStorage.setItem('things4.recent', JSON.stringify(next)) } catch { /* storage unavailable */ }
      return next
    })
  }, [page])
  // Help › Keyboard Shortcuts in the Mac menu opens the sheet.
  useEffect(() => { (window as unknown as { __thingsShortcuts?: () => void }).__thingsShortcuts = () => { setSearching(false); setShortcuts(true) } }, [])
  /** Tabs mounted so far: only these render (hidden when not in front). */
  const [mounted, setMounted] = useState<Set<string>>(() => new Set([current.id]))
  useEffect(() => { setMounted(m => (m.has(current.id) ? m : new Set(m).add(current.id))) }, [current.id])
  const front = () => document.querySelector('.scroll.on') as HTMLElement | null

  const nav = useCallback((target: PageID) => {
    // Today's brief is part of Home now: "brief" opens Home at the brief.
    const p = target === 'brief' ? 'home' : target
    setTabs(t => {
      const cur = t.list[t.at]
      if (cur.page === p) return t
      return { ...t, list: t.list.map((x, i) => (i === t.at ? { ...x, page: p, back: [...x.back, x.page].slice(-50), fwd: [] } : x)) }
    })
    setPeek(null)
    setSidebarOpen(false)
    setJustDone(new Set())
    if (target === 'brief') setTimeout(() => document.getElementById('brief')?.scrollIntoView({ behavior: 'smooth' }), 80)
    setTimeout(() => front()?.scrollTo(0, 0), 0)
  }, [])
  const goBack = useCallback(() => setTabs(t => {
    const cur = t.list[t.at]; if (!cur.back.length) return t
    const prev = cur.back[cur.back.length - 1]
    return { ...t, list: t.list.map((x, i) => (i === t.at ? { ...x, page: prev, back: x.back.slice(0, -1), fwd: [x.page, ...x.fwd] } : x)) }
  }), [])
  const goForward = useCallback(() => setTabs(t => {
    const cur = t.list[t.at]; if (!cur.fwd.length) return t
    const next = cur.fwd[0]
    return { ...t, list: t.list.map((x, i) => (i === t.at ? { ...x, page: next, back: [...x.back, x.page], fwd: x.fwd.slice(1) } : x)) }
  }), [])
  const switchTab = useCallback((i: number) => { setTabs(t => ({ ...t, at: Math.max(0, Math.min(i, t.list.length - 1)) })); setPeek(null) }, [])
  const openTab = useCallback((p: PageID) => { setTabs(t => ({ list: [...t.list, newTab(p)], at: t.list.length })); setPeek(null) }, [])
  const closeTab = useCallback((i: number) => {
    if (tabs.list.length === 1) { nativeAction('closeWindow'); return }
    const gone = tabs.list[i]?.id
    setTabs(t => {
      const list = t.list.filter((_, j) => j !== i)
      return { list, at: i < t.at ? t.at - 1 : Math.min(t.at, list.length - 1) }
    })
    setMounted(m => { const n = new Set(m); if (gone) n.delete(gone); return n })
  }, [tabs.list])
  useEffect(() => {
    (window as unknown as { __thingsTab?: (a: string) => void }).__thingsTab = (a: string) => {
      if (a === 'new') openTab('home')
      else if (a === 'close') closeTab(tabs.at)
      else if (a === 'prev') switchTab((tabs.at - 1 + tabs.list.length) % tabs.list.length)
      else if (a === 'next') switchTab((tabs.at + 1) % tabs.list.length)
      else if (a === 'back') goBack()
      else if (a === 'forward') goForward()
    }
  }, [tabs, openTab, closeTab, switchTab, goBack, goForward])
  // Settings, as a Notion-style sheet (⌘, and ⋯ › Settings come here through the Mac app).
  const [settings, setSettings] = useState<string | null>(null)
  useEffect(() => {
    (window as unknown as { __thingsSettings?: (s: string | null) => void }).__thingsSettings = (sec: string | null) => setSettings(sec ?? 'prefs')
  }, [])
  // A toast can carry one action (Undo); it then stays up longer so there's time to press it.
  const toast = useCallback((text: string, action?: ToastAction) => {
    window.clearTimeout(toastTimer.current)
    setToast({ text, action })
    toastTimer.current = window.setTimeout(() => setToast(null), action ? 6000 : 2600)
  }, [])
  const markDone = useCallback((id: string) => setJustDone(s => new Set(s).add(id)), [])
  const [sidebarHidden, setSidebarHidden] = useState(false)
  const [chatOpen, setChatOpen] = useState(false)
  const [chatAgent, setChatAgent] = useState<string | null>(null)
  // "Ask Dee…" buttons elsewhere: open the panel on that agent with the message ready to send.
  useEffect(() => {
    const ask = (e: Event) => {
      // detail.files (File[]) are attached to the message; detail.send sends it straight away.
      const d = (e as CustomEvent<{ agent: string; text: string; files?: File[]; send?: boolean }>).detail
      ;(window as unknown as { __thingsAsk?: unknown }).__thingsAsk = d
      setChatAgent(d.agent); setChatOpen(true)
      setTimeout(() => window.dispatchEvent(new Event('things:ask-ready')), 50)
    }
    window.addEventListener('things:ask', ask)
    return () => window.removeEventListener('things:ask', ask)
  }, [])
  // The panel follows the page's agent; a manual pick lasts while you stay on that page.
  useEffect(() => { setChatAgent(null) }, [page])
  const toggleSidebar = useCallback(() => setSidebarHidden(h => !h), [])
  const peekMode = ((state?.meta?.peekMode as string) ?? 'side') as 'side' | 'center' | 'full'
  const setPeekMode = useCallback(async (m: 'side' | 'center' | 'full') => { await api('PATCH', '/ui/meta', { peekMode: m }); refresh() }, [refresh])
  const wideList = (state?.meta?.fullWidth as string[] | undefined) ?? []
  // A page's own setting lives in its page style (like Lock page); other views use the list.
  const pageStyles = (state?.meta?.pageStyle as Record<string, { wide?: boolean }> | undefined) ?? {}
  const isWide = useCallback((p: string) => {
    const own = p.startsWith('page:') ? pageStyles[p.slice(5)]?.wide : undefined
    return own ?? (wideList.includes(p) || (p.startsWith('page:') && !!state?.pages.find(x => x.id === p.slice(5))?.['full-width']))
  }, [wideList, pageStyles, state?.pages])
  const setWide = useCallback(async (p: string, wide: boolean) => {
    if (p.startsWith('page:')) {
      const id = p.slice(5)
      await api('PATCH', '/ui/meta', { pageStyle: { ...pageStyles, [id]: { ...pageStyles[id], wide } }, fullWidth: wideList.filter(x => x !== p) }); refresh(); return
    }
    await api('PATCH', '/ui/meta', { fullWidth: wide ? [...wideList.filter(x => x !== p), p] : wideList.filter(x => x !== p) }); refresh()
  }, [wideList, pageStyles, refresh])

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || (e.target as HTMLElement)?.isContentEditable
      if (e.metaKey && (e.key === 'k' || e.key === 'p' || e.key === 'f')) { e.preventDefault(); setShortcuts(false); setSearching(true) }
      else if ((e.metaKey && (e.key === '/' || e.key === '?')) || (e.key === '?' && !typing && !e.metaKey && !e.ctrlKey && !e.altKey)) { e.preventDefault(); setSearching(false); setShortcuts(s => !s) }
      else if (e.metaKey && e.key === 'z' && !typing) {
        e.preventDefault()
        // Right after a delete or trash, ⌘Z takes it back (the same as the toast's Undo).
        const undo = e.shiftKey ? null : takeUndo()
        if (undo) { window.clearTimeout(toastTimer.current); setToast(null); void undo() }
        else nativeAction(e.shiftKey ? 'redo' : 'undo')
      }
      else if (e.metaKey && e.key === 'n' && !e.shiftKey) { e.preventDefault(); nativeAction('quickEntry') }
      else if (e.metaKey && e.key === '1') { e.preventDefault(); nav('inbox') }
      else if (e.metaKey && e.key === '2') { e.preventDefault(); nav('home') }
      else if (e.metaKey && e.key === '3') { e.preventDefault(); nav('calendar') }
      else if (e.metaKey && e.key === '4') { e.preventDefault(); nav('tasks') }
      else if (e.metaKey && e.key === '\\') { e.preventDefault(); setSidebarHidden(h => !h) }
      else if (e.metaKey && !e.shiftKey && e.key === 'j') { e.preventDefault(); setChatOpen(o => !o) }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [nav])

  useEffect(() => {
    const onHash = () => {
      const wasBrief = location.hash === '#brief'
      nav(readPage())
      if (wasBrief) {
        try { history.replaceState(null, '', '#home') } catch { /* file:// */ }
        setTimeout(() => document.getElementById('brief')?.scrollIntoView({ behavior: 'smooth' }), 80)
      }
    }
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  // Test hook: open a to-do's peek by id or title.
  useEffect(() => {
    (window as unknown as { __thingsOpenPeek?: (k: string) => void }).__thingsOpenPeek = (k: string) => {
      const t = state?.tasks.find(x => x.id === k || x.title === k)
      if (t) setPeek(t.id)
    }
  }, [state])

  // First run: an empty workspace (nothing but Things 4's own welcome to-dos) gets a getting-started
  // checklist on Home until it's done or dismissed.
  useEffect(() => {
    if (!state || state.meta.onboarding !== undefined) return
    const empty = state.pages.length === 0 && ownTodos(state).length === 0
    void api('PATCH', '/ui/meta', { onboarding: empty ? { state: 'on' } : { state: 'done' } }).then(refresh).catch(() => {})
  }, [state, refresh])

  // Follow the app's appearance setting (System, Light or Dark).
  useEffect(() => {
    const mode = state?.preferences.appearance
    if (mode === 'light' || mode === 'dark') document.documentElement.dataset.theme = mode
    else delete document.documentElement.dataset.theme
  }, [state?.preferences.appearance])

  const ws = useMemo<Workspace | null>(() => state && {
    state, page, nav, peek, openPeek: setPeek, justDone, markDone, toast, refresh,
    peekMode, setPeekMode, isWide, setWide, sidebarHidden, toggleSidebar, openTab
  }, [state, page, nav, peek, justDone, markDone, toast, refresh, peekMode, setPeekMode, isWide, setWide, sidebarHidden, toggleSidebar, openTab])

  if (!ws) {
    return error
      ? <div className="err"><b>Things 4 isn’t answering.</b><br />{error}<br /><br />Open Things 4, or check Settings › API.</div>
      : <div className="loading">Loading…</div>
  }

  const bodyFor = (page: PageID) => {
    let body
    if (page === 'home') body = <Home />

    else if (page === 'brief') body = <Home />
    else if (page === 'briefs') body = <Briefs />
    else if (page === 'calendar') body = <CalendarPage />
    else if (page === 'inbox') body = <Inbox />
    else if (page === 'tasks') body = <Tasks />
    else if (page === 'upcoming') body = <Upcoming />
    else if (page === 'scratchpad') body = <Scratchpad />
    else if (page === 'ideas') body = <Ideas />
    else if (JOURNAL && page === 'journal') body = <Journal key={page} />
    else if (JOURNAL && page.startsWith('journal:')) body = <Journal key={page} date={page.slice(8)} />
    else if (page.startsWith('page:')) body = <Page key={page} id={page.slice(5)} />
    else if (page.startsWith('project:')) body = <Project key={page} id={page.slice(8)} />
    else if (page.startsWith('area:')) body = <Area key={page} id={page.slice(5)} />
    else if (page.startsWith('tag:')) body = <TagPage tag={page.slice(4)} />
    else if (page.startsWith('agent:')) body = <Agent key={page} name={page.slice(6) === 'Plain' ? 'Dee' : page.slice(6)} />
    else body = <Home />
    return body
  }

  return (
    <WorkspaceContext.Provider value={ws}>
      <div className={`app ${isNative() ? 'native' : ''} ${sidebarHidden ? 'sb-hidden' : ''}`}>
        <Sidebar open={sidebarOpen} onSearch={() => setSearching(true)} />
        <div className={`scrim ${sidebarOpen ? 'on' : ''}`} onClick={() => setSidebarOpen(false)} />
        <div className={`main ${isWide(page) ? 'wide' : ''}`}>
          <TabStrip tabs={tabs.list.map(t => t.page)} at={tabs.at} onSwitch={switchTab} onClose={closeTab} onNew={() => openTab('home')}
            canBack={current.back.length > 0} canForward={current.fwd.length > 0} onBack={goBack} onForward={goForward} />
          <TopBar onMenu={() => setSidebarOpen(o => !o)} onAsk={() => setChatOpen(o => !o)} chatOpen={chatOpen} />
          {tabs.list.filter(t => mounted.has(t.id)).map(t => {
            const on = t.id === current.id
            return <div key={t.id} className={`scroll ${on ? 'on' : ''}`} id={on ? 'scroll' : undefined} style={on ? undefined : { display: 'none' }}>{bodyFor(t.page)}</div>
          })}
          <Peek />
        </div>
        <ChatPanel open={chatOpen} agent={chatAgent ?? defaultAgent(state!, page)} setAgent={setChatAgent} onClose={() => setChatOpen(false)} />
      </div>
      {searching && <Search onClose={() => setSearching(false)} recent={recent} onShortcuts={() => setShortcuts(true)} onChat={() => setChatOpen(o => !o)} />}
      {shortcuts && <ShortcutsSheet onClose={() => setShortcuts(false)} />}
      {settings && <SettingsSheet start={settings} onClose={() => setSettings(null)} />}
      <div className={`toast ${toastText ? 'on' : ''}`} role="status">{toastText?.text}{toastText?.action && <button onClick={() => { const a = toastText.action!; setToast(null); void a.run() }}>{toastText.action.label}</button>}</div>
    </WorkspaceContext.Provider>
  )
}
