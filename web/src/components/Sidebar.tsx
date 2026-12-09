import { useEffect, useRef, useState, type ReactNode } from 'react'
import { api, nativeAction } from '../lib/api'
import { useWS } from '../lib/context'
import { favorites, iconFor } from '../lib/icons'
import * as L from '../lib/lists'
import { Face } from './Face'
import { Icon } from './Icon'
import { MenuItem, Popover, usePop } from './Popover'
import { Ring } from './TaskRow'
import { busy, PERSONAS, projectSession, waitingFor } from '../lib/agents'
import { childPages } from '../pages/Page'


// The sidebar, as in the prototype: workspace switcher, Search / Home / Brief / Inbox,
// Favorites, Agents as a row of faces, Work, and Personal (Tasks, Scratchpad, Ideas, then
// areas with their projects).
export function Sidebar({ onSearch, open }: { onSearch: () => void; open: boolean }) {
  const { state, page, nav, refresh, toggleSidebar, toast } = useWS()
  const [shut, setShut] = useState<Record<string, boolean>>({})
  const [newAnchor, openNew, closeNew] = usePop()
  const [wsAnchor, openWs, closeWs] = usePop()
  const [trashAnchor, openTrash, closeTrash] = usePop()
  const toggle = (k: string) => setShut(s => ({ ...s, [k]: !s[k] }))

  const waiting = L.waitingOnYou(state)
  const askedBy = (a: string) => waitingFor(state, a)
  const working = (a: string) => busy(state, a)
  const unread = L.inbox(state).length + waiting.length
  const scratch = L.scratchpadOpenLines(state.scratchpad)
  const favs = favorites(state).map(id => {
    const pg = state.pages.find(x => x.id === id)
    if (pg) return { id: 'page:' + id, icon: pg.icon || '📄', title: pg.title || 'Untitled' }
    const p = state.tasks.find(t => t.id === id && t.status === 'open')
    if (p) return { id: 'project:' + id, icon: iconFor(state, id, p.title, 'project'), title: p.title }
    const a = state.areas.find(x => x.id === id)
    return a ? { id: 'area:' + id, icon: iconFor(state, id, a.title, 'area'), title: a.title } : null
  }).filter(Boolean) as { id: string; icon: string; title: string }[]

  const sec = (key: string, title: ReactNode, body: ReactNode, extra?: ReactNode) => (
    <div className="sec">
      <div className="sec-h tog" onClick={() => toggle('sec:' + key)} {...(key === 'work' || key === 'personal' ? dropOnSection(key === 'work' ? 'work' : 'private') : {})}>
        <span>{title}<span className={`chev ${shut['sec:' + key] ? 'shut' : ''}`}><Icon name="down" size={11} /></span></span>
        {extra}
      </div>
      {!shut['sec:' + key] && body}
    </div>
  )

  const row = (id: string, icon: ReactNode, label: string, opts: { depth?: number; kids?: boolean; tail?: ReactNode; after?: ReactNode; pageID?: string } = {}) => {
    const openKids = !shut[id]
    const pid = opts.pageID
    const zone = pid && drop?.id === pid ? drop.zone : null
    return (
      <button key={id} className={`si ${page === id ? 'on' : ''} ${zone === 'inside' ? 'drop' : zone ? 'drop-' + zone : ''}`}
        style={opts.depth ? { paddingLeft: 4 + opts.depth * 12 } : undefined} onClick={() => nav(id)}
        draggable={!!pid}
        onDragStart={pid ? e => { e.dataTransfer.setData('text/x-things-page', pid); e.dataTransfer.effectAllowed = 'move'; dragging.current = pid } : undefined}
        onDragEnd={pid ? () => { dragging.current = null; setDrop(null) } : undefined}
        onDragOver={pid ? e => {
          if (!dragging.current || dragging.current === pid || isInside(pid, dragging.current)) return
          e.preventDefault()
          const r = e.currentTarget.getBoundingClientRect(), y = (e.clientY - r.top) / r.height
          const z = y < 0.28 ? 'before' : y > 0.72 ? 'after' : 'inside'
          if (drop?.id !== pid || drop.zone !== z) setDrop({ id: pid, zone: z })
        } : undefined}
        onDragLeave={pid ? () => setDrop(d => (d?.id === pid ? null : d)) : undefined}
        onDrop={pid ? e => { e.preventDefault(); const from = dragging.current; setDrop(null); if (from && zone) movePage(from, pid, zone) } : undefined}>
        <span className="tg" onClick={e => { if (opts.kids) { e.stopPropagation(); toggle(id) } }}>
          {opts.kids && <span style={{ display: 'inline-flex', transform: `rotate(${openKids ? 90 : 0}deg)` }}><Icon name="chev" size={12} /></span>}
        </span>
        <span className="ic">{icon}</span><span className="lbl">{label}</span>
        {opts.tail && <span className="tail">{opts.tail}</span>}
        {opts.after}
      </button>
    )
  }

  // Dragging pages: drop on the middle of a row to put it inside, near the top or bottom
  // edge to put it before or after; drop on a section's title to move it to that section.
  const dragging = useRef<string | null>(null)
  const [drop, setDrop] = useState<{ id: string; zone: 'before' | 'after' | 'inside' } | null>(null)
  const isInside = (id: string, ancestor: string): boolean => {
    let cur = state.pages.find(p => p.id === id)
    while (cur?.parent) { if (cur.parent === ancestor) return true; cur = state.pages.find(p => p.id === cur!.parent) }
    return false
  }
  const movePage = async (from: string, target: string, zone: 'before' | 'after' | 'inside') => {
    const t = state.pages.find(p => p.id === target)
    if (!t) return
    if (zone === 'inside') {
      const kids = state.pages.filter(p => p.parent === target)
      await api('PATCH', `/pages/${from}`, { parent: target, index: (kids.map(k => k.index).reduce((a, b) => Math.max(a, b), 0)) + 1 })
      setShut(s => ({ ...s, ['page:' + target]: false }))
    } else {
      const sibs = childPages(state.pages, t.parent ?? null, t.section).filter(p => p.id !== from)
      const i = sibs.findIndex(p => p.id === target)
      const neighbour = zone === 'before' ? sibs[i - 1] : sibs[i + 1]
      const index = neighbour ? (t.index + neighbour.index) / 2 : t.index + (zone === 'before' ? -1 : 1)
      await api('PATCH', `/pages/${from}`, { parent: t.parent ?? '', section: t.section, index })
    }
    refresh()
  }
  const dropOnSection = (section: 'work' | 'private') => ({
    onDragOver: (e: React.DragEvent) => { if (dragging.current) e.preventDefault() },
    onDrop: async (e: React.DragEvent) => {
      e.preventDefault(); const from = dragging.current; if (!from) return
      const tops = childPages(state.pages, null, section)
      await api('PATCH', `/pages/${from}`, { parent: '', section, index: tops.map(p => p.index).reduce((a, b) => Math.max(a, b), 0) + 1 })
      refresh()
    }
  })

  const newPage = async (section: 'work' | 'private', parent?: string) => {
    const created = await api<{ id: string }>('POST', '/pages', { title: '', section, ...(parent ? { parent } : {}) })
    if (parent) setShut(s => ({ ...s, ['page:' + parent]: false }))
    refresh()
    nav('page:' + created.id)
  }
  const [pageMenu, setPageMenu] = useState<{ el: HTMLElement; id: string } | null>(null)
  const favList = favorites(state)
  const pageTree = (parent: string | null, section: 'work' | 'private', depth: number): ReactNode =>
    childPages(state.pages, parent, section).map(p => {
      const kids = state.pages.some(c => c.parent === p.id)
      return (
        <div key={p.id}>
          {row('page:' + p.id, p.icon || '📄', p.title || 'Untitled', {
            depth, kids, pageID: p.id,
            tail: <>
              <span title="Delete, favourite…" onClick={e => { e.stopPropagation(); setPageMenu({ el: e.currentTarget as HTMLElement, id: p.id }) }}><Icon name="dots" size={14} /></span>
              <span title="Add a page inside" onClick={e => { e.stopPropagation(); newPage(section, p.id) }}><Icon name="plus" size={14} /></span>
            </>
          })}
          {kids && !shut['page:' + p.id] && pageTree(p.id, section, depth + 1)}
        </div>
      )
    })

  // A project's row shows its session: a red count when it's waiting on you, a spinner while it works.
  const projectRow = (p: (typeof state.tasks)[number], depth: number) => {
    const sess = projectSession(state, p.id)
    const mark = sess.asks ? <span className="xmark" title={`${sess.asks} waiting on you`}>{sess.asks}</span>
      : sess.working ? <span className="xspin" title={`${sess.engine} is working`} />
      : <Ring ratio={L.progress(state, p.id).ratio} size={14} color="var(--fg3)" />
    return row('project:' + p.id, iconFor(state, p.id, p.title, 'project'), p.title || 'New Project', { depth, after: mark })
  }

  const newProject = async (areaID?: string) => {
    const created = await api<{ id: string }[]>('POST', '/projects', { title: 'New Project', ...(areaID ? { area: areaID } : {}) })
    refresh()
    if (created[0]) nav('project:' + created[0].id)
  }
  const newArea = async () => {
    await api('POST', '/areas', { title: 'New Area' })
    refresh()
  }

  return (
    <div className={`sb ${open ? 'on' : ''}`} id="sb">
      <div className="sb-top">
        <button className="ws" onClick={e => openWs(e.currentTarget)}><span className="ws-badge">W</span><span className="name">My Workspace</span><Icon name="down" size={12} /></button>
        {wsAnchor && (
          <Popover anchor={wsAnchor} onClose={closeWs}>
            <MenuItem onClick={() => { closeWs(); nativeAction('settings') }}>⚙️ Settings…</MenuItem>
            <MenuItem hint="⌘0" onClick={() => { closeWs(); nativeAction('classic') }}>↩︎ Classic design</MenuItem>
          </Popover>
        )}
        <div className="sb-actions">
          <button className="ib" title="Search (⌘K)" onClick={onSearch}><Icon name="search" /></button>
          <button className={`ib ${page === 'home' ? 'on' : ''}`} title="Home · Today" onClick={() => nav('home')}><Icon name="home" /></button>
          <button className={`ib ${page === 'brief' ? 'on' : ''}`} title="Today’s brief" onClick={() => nav('brief')}><Icon name="doc" /></button>
          <button className={`ib ${page === 'inbox' ? 'on' : ''}`} title="Inbox" onClick={() => nav('inbox')}>
            <Icon name="inbox" />{unread > 0 && <span className="dot">{unread}</span>}
          </button>
          <button className="ib" title="Chat with your agents (⌘J)" onClick={() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', metaKey: true }))}><Icon name="chat" /></button>
          <span style={{ flex: 1 }} />
          <button className="ib" title="Settings" onClick={() => nativeAction('settings')}><Icon name="dots" /></button>
          <button className="ib xhide" title="Hide sidebar (⌘\\)" onClick={toggleSidebar}><span style={{ display: 'inline-flex', transform: 'scaleX(-1)' }}><Icon name="dbl" /></span></button>
        </div>
      </div>
      <div className="sb-scroll">
        {favs.length > 0 && sec('favorites', 'Favorites', favs.map(f => row(f.id, f.icon, f.title)))}
        {sec('agents', <>Agents{waiting.length > 0 && <span className="beta">{waiting.length} waiting on you</span>}</>, (
          <div className="xagrow">
            {PERSONAS.map(a => {
              const q = askedBy(a), run = working(a)
              return (
                <button key={a} className={`xag ${page === 'agent:' + a ? 'on' : ''}`} onClick={() => nav('agent:' + a)}
                  title={a + (q ? ` · ${q} waiting on you` : run ? ' · working' : '')}>
                  <Face who={a} size="m" />{q > 0 && <span className="xdot">{q}</span>}{run && <span className="xrun" />}
                </button>
              )
            })}
            <button className="xag add" title="Connect an agent" onClick={() => toast('Agents join through MCP: Claude Code, Codex, Copilot and Gemini are already set up. Others can use the Things 4 MCP server.')}><Icon name="plus" size={14} /></button>
          </div>
        ))}
        {sec('work', 'Work', (<>
          {pageTree(null, 'work', 0)}
          <button className="si muted" onClick={() => newPage('work')}><span className="tg" /><span className="ic"><Icon name="plus" size={14} /></span><span className="lbl">Add new</span></button>
        </>))}
        {sec('personal', 'Personal', (<>
          {row('tasks', '🗂️', 'Tasks')}
          {row('scratchpad', '📝', 'Scratchpad', { after: scratch ? <span className="cnt">{scratch}</span> : null })}
          {row('ideas', '💡', 'Ideas')}
          <div className="si-gap" />
          {state.areas.map(a => {
            const ps = L.projects(state, a.id).filter(p => p.bucket !== 'someday')
            return (
              <div key={a.id}>
                {row('area:' + a.id, iconFor(state, a.id, a.title, 'area'), a.title, {
                  kids: ps.length > 0,
                  tail: <span title="New project" onClick={e => { e.stopPropagation(); newProject(a.id) }}><Icon name="plus" size={14} /></span>
                })}
                {!shut['area:' + a.id] && ps.map(p => projectRow(p, 1))}
              </div>
            )
          })}
          {L.projects(state, null).filter(p => p.bucket !== 'someday').map(p => projectRow(p, 0))}
          {state.pages.some(p => p.section === 'private') && <div className="si-gap" />}
          {pageTree(null, 'private', 0)}
          <button className="si muted" onClick={e => openNew(e.currentTarget)}><span className="tg" /><span className="ic"><Icon name="plus" size={14} /></span><span className="lbl">Add a page</span></button>
        </>), <span className="ib" title="New project or area" style={{ height: 20, minWidth: 20 }} onClick={e => { e.stopPropagation(); openNew(e.currentTarget) }}><Icon name="plus" size={13} /></span>)}
        {newAnchor && (
          <Popover anchor={newAnchor} onClose={closeNew}>
            <MenuItem onClick={() => { closeNew(); newPage('private') }}>📄 New page</MenuItem>
            <MenuItem onClick={() => { closeNew(); newProject() }}>◔ New project</MenuItem>
            <MenuItem onClick={() => { closeNew(); newArea() }}>📂 New area</MenuItem>
            <MenuItem onClick={() => { closeNew(); nav('ideas') }}>💡 New idea</MenuItem>
          </Popover>
        )}
      </div>
      {pageMenu && (
        <Popover anchor={pageMenu.el} onClose={() => setPageMenu(null)}>
          <MenuItem onClick={async () => { const id = pageMenu.id; setPageMenu(null); await api('PATCH', '/ui/meta', { favorites: favList.includes(id) ? favList.filter(f => f !== id) : [...favList, id] }); refresh() }}>
            ⭐️ {favList.includes(pageMenu.id) ? 'Remove from Favorites' : 'Add to Favorites'}</MenuItem>
          <MenuItem onClick={() => { const id = pageMenu.id; setPageMenu(null); newPage(state.pages.find(p => p.id === id)?.section ?? 'private', id) }}>➕ Add a page inside</MenuItem>
          <MenuItem onClick={async () => { const id = pageMenu.id; setPageMenu(null); const copy = await api<{ id: string }>('POST', `/pages/${id}/duplicate`); refresh(); nav('page:' + copy.id) }}>⧉ Duplicate</MenuItem>
          <div className="mdiv" />
          <MenuItem onClick={async () => { const id = pageMenu.id; setPageMenu(null); await api('DELETE', `/pages/${id}`); if (page === 'page:' + id) nav('home'); refresh() }}>🗑 Move to Trash</MenuItem>
        </Popover>
      )}
      {trashAnchor && <TrashPanel anchor={trashAnchor} onClose={closeTrash} />}
      <div className="sb-bottom">
        <button className="si muted" onClick={e => openTrash(e.currentTarget)}><span className="tg" /><span className="ic">🗑</span><span className="lbl">Trash</span></button>
        <div className="invite"><b>Invite agents</b>Connect any MCP agent and it joins as a member.</div>
      </div>
    </div>
  )
}

/** Notion's Trash: pages you deleted, with Restore and Delete forever. To-dos have their own Trash in Tasks. */
function TrashPanel({ anchor, onClose }: { anchor: HTMLElement; onClose: () => void }) {
  const { nav, refresh, state } = useWS()
  const [items, setItems] = useState<{ id: string; title: string; icon?: string; modified: string }[] | null>(null)
  const load = () => api<{ id: string; title: string; icon?: string; modified: string }[]>('GET', '/pages?trashed=1').then(setItems)
  useEffect(() => { load() }, [state.pages.length]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Popover anchor={anchor} onClose={onClose} width={340}>
      <div className="ph">Trash</div>
      {items === null ? <div className="ph" style={{ fontWeight: 400 }}>Loading…</div>
        : items.length === 0 ? <div className="ph" style={{ fontWeight: 400 }}>No pages in the Trash.</div>
        : items.map(p => (
          <div key={p.id} className="mi xtrash">
            <span>{p.icon || '📄'}</span><span className="t">{p.title || 'Untitled'}</span>
            <button title="Restore" onClick={async () => { await api('PATCH', `/pages/${p.id}`, { trashed: false }); refresh(); load() }}>Restore</button>
            <button title="Delete forever" onClick={async () => { if (confirm(`Delete “${p.title || 'Untitled'}” and its sub-pages forever?`)) { await api('DELETE', `/pages/${p.id}?forever=1`); refresh(); load() } }}>Delete</button>
          </div>
        ))}
      <div className="mdiv" />
      <button className="mi" onClick={() => { onClose(); nav('tasks') }}>To-dos in the Trash are in Tasks › Trash</button>
    </Popover>
  )
}
