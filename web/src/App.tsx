import { useCallback, useEffect, useMemo, useState } from 'react'
import { api, isNative, nativeAction } from './lib/api'
import { WorkspaceContext, type PageID, type Workspace } from './lib/context'
import { useWorkspace } from './lib/store'
import { Peek } from './components/Peek'
import { Search } from './components/Search'
import { Sidebar } from './components/Sidebar'
import { TopBar } from './components/TopBar'
import { TabStrip } from './components/Tabs'
import { Home } from './pages/Home'
import { Inbox, TagPage, Tasks, Upcoming } from './pages/Lists'
import { Agent, Ideas, Scratchpad } from './pages/More'
import { Area, Project } from './pages/Project'
import { Page } from './pages/Page'
import { ChatPanel, defaultAgent } from './components/Chat'

function readPage(): PageID {
  const h = decodeURIComponent(location.hash.slice(1))
  return !h || h === 'brief' ? 'home' : h
}


export default function App() {
  const { state, error, refresh } = useWorkspace()
  const [page, setPage] = useState<PageID>(readPage)
  const [peek, setPeek] = useState<string | null>(null)
  const [justDone, setJustDone] = useState<Set<string>>(new Set())
  const [toastText, setToast] = useState<string | null>(null)
  const [searching, setSearching] = useState(false)
  const [sidebarOpen, setSidebarOpen] = useState(false)

  const nav = useCallback((target: PageID) => {
    // Today's brief is part of Home now: "brief" opens Home at the brief.
    const p = target === 'brief' ? 'home' : target
    setPage(p)
    setPeek(null)
    setSidebarOpen(false)
    setJustDone(new Set())
    try { history.replaceState(null, '', '#' + encodeURIComponent(p)) } catch { /* file:// */ }
    if (target === 'brief') setTimeout(() => document.getElementById('brief')?.scrollIntoView({ behavior: 'smooth' }), 80)
    document.querySelector('.scroll')?.scrollTo(0, 0)
  }, [])
  // Tabs, as in Notion: each holds a page; the current one follows navigation. Remembered here.
  const [tabs, setTabs] = useState<{ list: PageID[]; at: number }>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('things4.tabs') ?? 'null') as { list: PageID[]; at: number } | null
      if (saved?.list?.length) { const at = Math.min(saved.at, saved.list.length - 1); return { list: saved.list.map((x, i) => (i === at ? readPage() : x)), at } }
    } catch { /* storage unavailable */ }
    return { list: [readPage()], at: 0 }
  })
  useEffect(() => { setTabs(t => (t.list[t.at] === page ? t : { ...t, list: t.list.map((x, i) => (i === t.at ? page : x)) })) }, [page])
  useEffect(() => { try { localStorage.setItem('things4.tabs', JSON.stringify(tabs)) } catch { /* storage unavailable */ } }, [tabs])
  const switchTab = useCallback((i: number) => { setTabs(t => ({ ...t, at: i })); nav(tabs.list[i] ?? 'home') }, [tabs.list, nav])
  const openTab = useCallback((p: PageID) => { setTabs(t => ({ list: [...t.list, p], at: t.list.length })); nav(p) }, [nav])
  const closeTab = useCallback((i: number) => {
    if (tabs.list.length === 1) { nativeAction('closeWindow'); return }
    const list = tabs.list.filter((_, j) => j !== i)
    const at = i < tabs.at ? tabs.at - 1 : Math.min(tabs.at, list.length - 1)
    setTabs({ list, at }); if (i === tabs.at || at !== tabs.at) nav(list[at])
  }, [tabs, nav])
  useEffect(() => {
    (window as unknown as { __thingsTab?: (a: string) => void }).__thingsTab = (a: string) => {
      if (a === 'new') openTab('home')
      else if (a === 'close') closeTab(tabs.at)
      else if (a === 'prev') switchTab((tabs.at - 1 + tabs.list.length) % tabs.list.length)
      else if (a === 'next') switchTab((tabs.at + 1) % tabs.list.length)
    }
  }, [tabs, openTab, closeTab, switchTab])
  const toast = useCallback((t: string) => { setToast(t); setTimeout(() => setToast(null), 2600) }, [])
  const markDone = useCallback((id: string) => setJustDone(s => new Set(s).add(id)), [])
  const [sidebarHidden, setSidebarHidden] = useState(false)
  const [chatOpen, setChatOpen] = useState(false)
  const [chatAgent, setChatAgent] = useState<string | null>(null)
  // "Ask Dee…" buttons elsewhere: open the panel on that agent with the message ready to send.
  useEffect(() => {
    const ask = (e: Event) => {
      const d = (e as CustomEvent<{ agent: string; text: string }>).detail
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
  const isWide = useCallback((p: string) => wideList.includes(p), [wideList])
  const setWide = useCallback(async (p: string, wide: boolean) => {
    await api('PATCH', '/ui/meta', { fullWidth: wide ? [...wideList.filter(x => x !== p), p] : wideList.filter(x => x !== p) }); refresh()
  }, [wideList, refresh])

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || (e.target as HTMLElement)?.isContentEditable
      if (e.metaKey && (e.key === 'k' || e.key === 'p' || e.key === 'f')) { e.preventDefault(); setSearching(true) }
      else if (e.metaKey && e.key === 'z' && !typing) { e.preventDefault(); nativeAction(e.shiftKey ? 'redo' : 'undo') }
      else if (e.metaKey && e.key === 'n' && !e.shiftKey) { e.preventDefault(); nativeAction('quickEntry') }
      else if (e.metaKey && e.key === '1') { e.preventDefault(); nav('inbox') }
      else if (e.metaKey && e.key === '2') { e.preventDefault(); nav('home') }
      else if (e.metaKey && e.key === '3') { e.preventDefault(); nav('upcoming') }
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
      const p = readPage(); setPage(p); setPeek(null); setJustDone(new Set())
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

  let body
  if (page === 'home') body = <Home />

  else if (page === 'brief') body = <Home />
  else if (page === 'inbox') body = <Inbox />
  else if (page === 'tasks') body = <Tasks />
  else if (page === 'upcoming') body = <Upcoming />
  else if (page === 'scratchpad') body = <Scratchpad />
  else if (page === 'ideas') body = <Ideas />
  else if (page.startsWith('page:')) body = <Page key={page} id={page.slice(5)} />
  else if (page.startsWith('project:')) body = <Project key={page} id={page.slice(8)} />
  else if (page.startsWith('area:')) body = <Area key={page} id={page.slice(5)} />
  else if (page.startsWith('tag:')) body = <TagPage tag={page.slice(4)} />
  else if (page.startsWith('agent:')) body = <Agent key={page} name={page.slice(6) === 'Plain' ? 'Dee' : page.slice(6)} />
  else body = <Home />

  return (
    <WorkspaceContext.Provider value={ws}>
      <div className={`app ${isNative() ? 'native' : ''} ${sidebarHidden ? 'sb-hidden' : ''}`}>
        <Sidebar open={sidebarOpen} onSearch={() => setSearching(true)} />
        <div className={`scrim ${sidebarOpen ? 'on' : ''}`} onClick={() => setSidebarOpen(false)} />
        <div className={`main ${isWide(page) ? 'wide' : ''}`}>
          <TabStrip tabs={tabs.list} at={tabs.at} onSwitch={switchTab} onClose={closeTab} onNew={() => openTab('home')} />
          <TopBar onMenu={() => setSidebarOpen(o => !o)} onAsk={() => setChatOpen(o => !o)} chatOpen={chatOpen} />
          <div className="scroll" id="scroll">{body}</div>
          <Peek />
        </div>
        <ChatPanel open={chatOpen} agent={chatAgent ?? defaultAgent(state!, page)} setAgent={setChatAgent} onClose={() => setChatOpen(false)} />
      </div>
      {searching && <Search onClose={() => setSearching(false)} />}
      <div className={`toast ${toastText ? 'on' : ''}`}>{toastText}</div>
    </WorkspaceContext.Provider>
  )
}
