import { useEffect, useState } from 'react'
import { exportMarkdown, exportPDF } from '../editor/PageExtras'
import { editorEnv } from '../editor/env'
import { api, nativeAction } from '../lib/api'
import { HistoryModal } from './History'

export type PageStyle = { font?: 'default' | 'serif' | 'mono'; small?: boolean; locked?: boolean; wide?: boolean }
import { favorites, iconFor } from '../lib/icons'
import { useWS } from '../lib/context'
import { addDays, dayString, MO, relativeDay, startOfToday, timeOf, WD } from '../lib/dates'
import * as L from '../lib/lists'
import { Icon } from './Icon'
import { IconGlyph } from './IconPicker'
import { PageActivity } from './PageActivity'
import { MenuItem, Popover, usePop } from './Popover'

export function TopBar({ onMenu, onAsk, chatOpen }: { onMenu: () => void; onAsk: () => void; chatOpen: boolean }) {
  const { state, page, nav, refresh, isWide, setWide, sidebarHidden, toggleSidebar, toast } = useWS()
  // The Mac app reports back on exports and imports.
  useEffect(() => {
    const w = window as unknown as { __thingsNativeDone?: (r: Record<string, unknown>) => void; __thingsLastNative?: Record<string, unknown> }
    w.__thingsNativeDone = r => {
      w.__thingsLastNative = r
      if (r.cancelled) return
      if (!r.ok) { toast(String(r.error ?? 'That didn’t work.')); return }
      if (r.action === 'importNotion') {
        refresh()
        toast(`Imported ${r.pages} page${r.pages === 1 ? '' : 's'}${r.databases ? ` and ${r.databases} database${r.databases === 1 ? '' : 's'}` : ''} from Notion`)
        if (r.page) nav('page:' + r.page)
      } else toast(`Saved ${String(r.path ?? '').split('/').pop()}`)
    }
    return () => { if (w.__thingsNativeDone) w.__thingsNativeDone = undefined }
  }, [toast, nav, refresh])
  const [cal, , closeCal] = usePop()
  const [more, openMore, closeMore] = usePop()
  const favs = favorites(state)
  const favID = page.startsWith('project:') ? page.slice(8) : page.startsWith('area:') ? page.slice(5) : page.startsWith('page:') ? page.slice(5) : null
  const isFav = !!favID && favs.includes(favID)
  const [history, setHistory] = useState(false)
  const pageDoc = page.startsWith('page:') ? state.pages.find(p => p.id === page.slice(5)) : undefined
  const styles = (state.meta?.pageStyle as Record<string, PageStyle> | undefined) ?? {}
  const style: PageStyle = pageDoc ? styles[pageDoc.id] ?? {} : {}
  const setStyle = async (change: PageStyle) => {
    if (!pageDoc) return
    await api('PATCH', '/ui/meta', { pageStyle: { ...styles, [pageDoc.id]: { ...style, ...change } } }); refresh()
  }
  const crumbs = crumbsFor(page, state)

  return (
    <div className="top" id="top"
      onMouseDown={e => { if (e.button === 0 && !(e.target as HTMLElement).closest('button')) nativeAction('drag') }}
      onDoubleClick={e => { if (!(e.target as HTMLElement).closest('button')) nativeAction('zoom') }}>
      <button className="ib menu-btn" aria-label="Open sidebar" onClick={onMenu}><Icon name="menu" /></button>
      {sidebarHidden && <button className="ib" title="Show sidebar (⌘\\)" onClick={toggleSidebar}><Icon name="menu" /></button>}
      <div className="crumbs">
        {crumbs.map((c, i) => (
          <span key={i} style={{ display: 'contents' }}>
            {i > 0 && <span className="sep">/</span>}
            {c.to ? <button className="crumb" onClick={() => nav(c.to!)}>{c.svg && <Icon name={c.svg} size={14} />}{c.icon && <span className="e"><IconGlyph icon={c.icon} size={15} /></span>}{c.svg ? ' ' : ''}{c.label}</button>
              : <span className="crumb">{c.svg && <Icon name={c.svg} size={14} />}{c.icon && <span className="e"><IconGlyph icon={c.icon} size={15} /></span>}{c.svg ? ' ' : ''}{c.label}</span>}
          </span>
        ))}
      </div>
      {(page.startsWith('page:') || page.startsWith('project:')) && <PageActivity key={page} id={page.slice(page.indexOf(':') + 1)} />}
      {!chatOpen && !page.startsWith('agent:') && <button className="xask" title="Chat with your agents (⌘J)" onClick={onAsk}><Icon name="chat" size={15} /> Ask <kbd>⌘J</kbd></button>}
      <button className={`ib ${page === 'calendar' ? 'on' : ''}`} title="Calendar (⌘3)" onClick={() => nav('calendar')}><Icon name="cal" /></button>
      <button className="ib" title="Quick Entry (⌃Space)" onClick={() => nativeAction('quickEntry')}><Icon name="plus" /></button>
      <span className="xtsep" />
      {favID && (
        <button className={`ib ${isFav ? 'on' : ''}`} title={isFav ? 'Remove from Favorites' : 'Add to Favorites'}
          onClick={async () => { await api('PATCH', '/ui/meta', { favorites: isFav ? favs.filter(f => f !== favID) : [...favs, favID] }); refresh() }}>
          <Icon name="star" /></button>
      )}
      <button className="ib" title="More" onClick={e => openMore(e.currentTarget)}><Icon name="dots" /></button>
      {more && (
        <Popover anchor={more} onClose={closeMore}>
          <MenuItem hint="⌘K" onClick={() => { closeMore(); window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true })) }}>🔍 Search</MenuItem>
          {pageDoc && <>
            <div className="xfonts">
              {(['default', 'serif', 'mono'] as const).map(f => (
                <button key={f} className={(style.font ?? 'default') === f ? 'on' : ''} onClick={() => setStyle({ font: f })}>
                  <span className={`ag f-${f}`}>Ag</span>{f === 'default' ? 'Default' : f === 'serif' ? 'Serif' : 'Mono'}
                </button>
              ))}
            </div>
            <MenuItem checked={!!style.small} onClick={() => setStyle({ small: !style.small })}>🔡 Small text</MenuItem>
          </>}
          <MenuItem checked={isWide(page)} onClick={() => { closeMore(); setWide(page, !isWide(page)) }}>↔︎ Full width</MenuItem>
          {pageDoc && <>
            <MenuItem checked={!!style.locked} onClick={() => { closeMore(); setStyle({ locked: !style.locked }) }}>🔒 Lock page</MenuItem>
            <MenuItem onClick={() => { closeMore(); setHistory(true) }}>🕘 Page history</MenuItem>
            <div className="mdiv" />
            <MenuItem onClick={() => { closeMore(); exportPDF(pageDoc.title) }}>📄 Export as PDF…</MenuItem>
            <MenuItem onClick={() => { closeMore(); if (editorEnv.editor) exportMarkdown(editorEnv.editor as never, pageDoc.title) }}>⬇︎ Export as Markdown…</MenuItem>
            <MenuItem onClick={() => { closeMore(); nativeAction('importNotion', { section: pageDoc.section, parent: pageDoc.id }) }}>📥 Import from Notion…</MenuItem>
          </>}
          <MenuItem hint="⌘\\" onClick={() => { closeMore(); toggleSidebar() }}>{sidebarHidden ? '◧ Show sidebar' : '◧ Hide sidebar'}</MenuItem>
          <MenuItem hint="⌃⌘F" onClick={() => { closeMore(); nativeAction('fullscreen') }}>⛶ Full screen</MenuItem>
          <div className="mdiv" />
          <MenuItem onClick={() => { closeMore(); nativeAction('settings') }}>⚙️ Settings…</MenuItem>
          <MenuItem hint="⌘0" onClick={() => { closeMore(); nativeAction('classic') }}>↩︎ Classic design</MenuItem>
        </Popover>
      )}
      {history && pageDoc && <HistoryModal pageID={pageDoc.id} onClose={() => setHistory(false)} />}
      {cal && (
        <Popover anchor={cal} onClose={closeCal} width={360}>
          <div className="ph" style={{ display: 'flex', alignItems: 'center' }}>Upcoming<span style={{ flex: 1 }} /></div>
          {Array.from({ length: 7 }, (_, i) => {
            const d = addDays(startOfToday(), i), day = dayString(d)
            const ts = i === 0 ? L.today(state) : L.upcoming(state).filter(t => t['start-date'] === day)
            const evs = state.events.filter(e => dayString(new Date(e.start)) === day)
            if (!ts.length && !evs.length) return null
            return (
              <div key={day}>
                <div className="ph">{relativeDay(day, true)} <span style={{ fontWeight: 400 }}>{WD[d.getDay()]} {d.getDate()} {MO[d.getMonth()]}</span></div>
                {evs.map(e => (
                  <div key={e.id} className="mi" style={{ cursor: 'default' }}>
                    <span style={{ width: 3, height: 16, borderRadius: 2, background: e.color }} />
                    <span className="muted" style={{ fontSize: 12.5, width: 84, fontVariantNumeric: 'tabular-nums' }}>{e['all-day'] ? 'All day' : `${timeOf(e.start)}–${timeOf(e.end)}`}</span>{e.title}
                  </div>
                ))}
                {ts.slice(0, 6).map(t => <UpcomingItem key={t.id} id={t.id} title={t.title} close={closeCal} />)}
                {ts.length > 6 && <div className="ph" style={{ fontWeight: 400 }}>+{ts.length - 6} more</div>}
              </div>
            )
          })}
          <div className="mdiv" />
          <MenuItem onClick={() => { closeCal(); nav('upcoming') }}><Icon name="cal" size={14} /> Open Upcoming</MenuItem>
        </Popover>
      )}
    </div>
  )
}

function UpcomingItem({ id, title, close }: { id: string; title: string; close: () => void }) {
  const { openPeek } = useWS()
  return (
    <button className="mi" onClick={() => { close(); openPeek(id) }}>
      <span className="tcb" style={{ width: 14, height: 14 }} />
      <span style={{ flex: 1, minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{title}</span>
    </button>
  )
}

export type Crumb = { label: string; icon?: string; svg?: string; to?: string }

export function crumbsFor(page: string, state: ReturnType<typeof useWS>['state']): Crumb[] {
  const personal: Crumb = { label: 'Personal', to: 'tasks' }
  if (page === 'home') return [{ label: 'Home', svg: 'home' }]
  if (page === 'brief') return [{ label: 'Home', svg: 'home', to: 'home' }, { label: 'Today’s brief', icon: '📰' }]
  if (page === 'calendar') return [{ label: 'Calendar', svg: 'cal' }]
  if (page === 'briefs') return [{ label: 'Home', svg: 'home', to: 'home' }, { label: 'Briefs' }]
  if (page === 'inbox') return [{ label: 'Inbox', svg: 'inbox' }]
  if (page === 'tasks') return [personal, { label: 'Tasks' }]
  if (page === 'upcoming') return [personal, { label: 'Upcoming' }]
  if (page === 'scratchpad') return [personal, { label: 'Scratchpad' }]
  if (page === 'ideas') return [personal, { label: 'Ideas' }]
  if (page === 'journal') return [personal, { label: 'Journal', svg: 'cal' }]
  if (page.startsWith('journal:')) {
    const d = new Date(page.slice(8) + 'T12:00:00')
    return [personal, { label: 'Journal', svg: 'cal', to: 'journal' }, { label: isNaN(+d) ? page.slice(8) : d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }) }]
  }
  if (page.startsWith('agent:')) return [{ label: 'Agents' }, { label: page.slice(6) }]
  if (page.startsWith('tag:')) return [personal, { label: page.slice(4), icon: '🏷️' }]
  // Work › Rank › recon › its pages: groups and projects sit in their section.
  const sectionCrumb = (areaID?: string): Crumb => state.areas.find(x => x.id === areaID)?.section === 'work' ? { label: 'Work' } : personal
  const projectCrumbs = (id: string): Crumb[] => {
    const p = state.tasks.find(x => x.id === id)
    const a = p?.['area-id'] ? state.areas.find(x => x.id === p['area-id']) : undefined
    return [sectionCrumb(a?.id), ...(a ? [{ label: a.title, icon: a.icon || iconFor(state, a.id, a.title, 'area'), to: 'area:' + a.id }] : []),
      { label: p?.title ?? 'Project', icon: (p ? iconFor(state, p.id, p.title, 'project') : '') || undefined, to: 'project:' + id }]
  }
  if (page.startsWith('area:')) {
    const a = state.areas.find(x => x.id === page.slice(5))
    return [sectionCrumb(a?.id), { label: a?.title ?? 'Area', icon: a ? iconFor(state, a.id, a.title, 'area') : '📂' }]
  }
  if (page.startsWith('page:')) {
    const chain: Crumb[] = []
    let cur = state.pages.find(x => x.id === page.slice(5))
    const section = cur?.section
    while (cur && chain.length < 12) { chain.unshift({ label: cur.title || 'Untitled', icon: cur.icon || undefined, to: 'page:' + cur.id }); cur = cur.parent ? state.pages.find(x => x.id === cur!.parent) : undefined }
    if (chain.length) delete chain[chain.length - 1].to
    const top = cur === undefined && chain.length ? state.pages.find(x => x.id === (chain[0].to ?? page).slice(5))?.parent : undefined
    if (top && state.tasks.some(t => t.id === top && t.type === 'project')) return [...projectCrumbs(top), ...chain]
    return [section === 'work' ? { label: 'Work' } : { label: 'Personal' }, ...chain]
  }
  if (page.startsWith('project:')) {
    const cs = projectCrumbs(page.slice(8))
    delete cs[cs.length - 1].to
    return cs
  }
  return [{ label: 'Home' }]
}
