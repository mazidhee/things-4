import { useState } from 'react'
import { api } from '../lib/api'
import { EMOJI_CHOICES, iconFor } from '../lib/icons'
import { Markdown } from '../components/Markdown'
import { AddCoverButton, Cover, useCoverStore } from '../components/Cover'
import { MenuItem, Popover, usePop } from '../components/Popover'
import { TagBar } from '../components/TagBar'
import { useWS } from '../lib/context'
import * as A from '../lib/actions'
import { relativeDay, minutesText } from '../lib/dates'
import * as L from '../lib/lists'
import type { Task } from '../lib/types'
import { Face, Who } from '../components/Face'
import { projectSession } from '../lib/agents'
import { sameRepo, useCodeSessions } from '../components/SendToCode'
import { Icon } from '../components/Icon'
import { FlowPill } from '../components/Peek'
import { Checkbox, Empty, PriorityMark, Ring, TagPill, TaskList } from '../components/TaskRow'

const COLUMNS = [['backlog', 'Backlog'], ['todo', 'To Do'], ['in-progress', 'In Progress'], ['waiting', 'Waiting'], ['done', 'Done']] as const

/** A project's brief: shown formatted like a Notion page; click to edit the Markdown. */
export function PageNotes({ task, placeholder = 'Write a brief: what this is, why, what done looks like…' }: { task: Task; placeholder?: string }) {
  const { refresh } = useWS()
  const [v, setV] = useState(task.notes)
  const [editing, setEditing] = useState(false)
  if (!editing) {
    return (
      <div className="blocks page-notes" onClick={() => setEditing(true)} style={{ cursor: 'text', minHeight: 28 }}>
        {task.notes.trim() ? <Markdown text={task.notes} /> : <div className="blk t-p"><div className="body muted">{placeholder}</div></div>}
      </div>
    )
  }
  return (
    <textarea autoFocus className="notes-area page-notes" value={v} placeholder={placeholder}
      onChange={e => { setV(e.target.value); e.currentTarget.style.height = 'auto'; e.currentTarget.style.height = e.currentTarget.scrollHeight + 'px' }}
      ref={el => { if (el) { el.style.height = 'auto'; el.style.height = el.scrollHeight + 'px' } }}
      onBlur={async () => { setEditing(false); if (v !== task.notes) { await A.update(task.id, { notes: v }); refresh() } }} />
  )
}

export function Project({ id }: { id: string }) {
  const { state, refresh, nav, justDone, openPeek } = useWS()
  const [view, setView] = useState<'list' | 'board' | 'table'>('list')
  const [addTop, setAddTop] = useState(0)
  const [filter, setFilter] = useState<'all' | 'open' | 'high' | 'today' | 'deadline'>('all')
  const [group, setGroup] = useState<'headings' | 'status' | 'priority' | 'none'>('headings')
  const [tag, setTag] = useState<string | null>(null)
  const [fAnchor, openF, closeF] = usePop()
  const [gAnchor, openG, closeG] = usePop()
  const [nAnchor, openN, closeN] = usePop()
  const [pmAnchor, openPM, closePM] = usePop()
  const cover = useCoverStore('project:' + id).value
  const p = state.tasks.find(t => t.id === id)
  if (!p) return <div className="page nocover"><Empty emoji="🔍" title="This project isn’t here any more." /></div>
  const prog = L.progress(state, id)
  // As in the prototype: the list shows done to-dos too (ticked), unless a filter hides them.
  let kids = L.children(state, id).filter(t => t.status !== 'canceled' || justDone.has(t.id))
  if (filter === 'open') kids = kids.filter(t => t.status === 'open' || justDone.has(t.id))
  if (filter === 'high') kids = kids.filter(t => t.priority === 'high' || t.priority === 'urgent')
  if (filter === 'today') kids = kids.filter(t => t.list === 'today' || t.list === 'evening')
  if (filter === 'deadline') kids = kids.filter(t => !!t.deadline)
  if (tag) kids = kids.filter(t => t.tags.includes(tag))
  const all = L.children(state, id)
  const heads = L.headings(state, id)
  const area = p['area-id'] ? state.areas.find(a => a.id === p['area-id']) : undefined

  return (
    <>
    <Cover coverKey={'project:' + id} />
    <div className={`page ${cover ? '' : 'nocover'}`}>
      <div className="page-head">
        <IconPicker id={id} icon={iconFor(state, id, p.title, 'project')} />
        <div className="title-tools"><AddCoverButton coverKey={'project:' + id} /></div>
        <h1 className="title" contentEditable suppressContentEditableWarning spellCheck={false}
          onBlur={async e => { const v = e.currentTarget.textContent?.trim(); if (v && v !== p.title) { await A.update(id, { title: v }); refresh() } }}>{p.title}</h1>
        <div className="tsub">
          <Ring ratio={prog.ratio} size={16} /><span>{prog.done} of {prog.total} done</span>
          {p.deadline && <span className="due">⚑ {relativeDay(p.deadline)}</span>}
          {area && <button className="crumb" onClick={() => nav('area:' + area.id)}>{iconFor(state, area.id, area.title, 'area')} {area.title}</button>}
          <span style={{ flex: 1 }} />
          <button className="tbtn" title="More" onClick={e => openPM(e.currentTarget)}><Icon name="dots" size={14} /></button>
          {p.status === 'open' && <button className="tbtn" onClick={async () => { await A.complete(id); refresh() }}><Icon name="check" size={14} /> Complete Project</button>}
          {pmAnchor && (
            <Popover anchor={pmAnchor} onClose={closePM}>
              <MenuItem onClick={async () => { closePM(); await A.update(id, { when: p.bucket === 'someday' ? 'anytime' : 'someday' }); refresh() }}>{p.bucket === 'someday' ? '📂 Make active' : '📦 Move to Someday'}</MenuItem>
              <MenuItem onClick={async () => { closePM(); const t = prompt('Heading name'); if (t) { await api('POST', `/projects/${id}/headings`, { title: t }); refresh() } }}>🔤 New heading</MenuItem>
              <div className="mdiv" />
              <MenuItem onClick={async () => { closePM(); if (confirm(`Move “${p.title}” and its to-dos to the Trash?`)) { await A.trash(id); nav('home'); refresh() } }}>🗑 Delete project</MenuItem>
            </Popover>
          )}
        </div>
      </div>
      <SessionStrip projectID={id} />
      <PageNotes key={p.id} task={p} />
      <TagBar tasks={L.children(state, id)} tag={tag} onTag={setTag} />
      <div className="db">
        <div className="db-title">To-Dos</div>
        <div className="db-head">
          <div className="views">
            {(['list', 'board', 'table'] as const).map(v => (
              <button key={v} className={`vt ${view === v ? 'on' : ''}`} onClick={() => setView(v)}><Icon name={v} size={15} />{v[0].toUpperCase() + v.slice(1)}</button>
            ))}
          </div>
          <div className="tools">
            <button className={`ib ${filter !== 'all' ? 'on' : ''}`} title="Filter" onClick={e => openF(e.currentTarget)}><Icon name="filter" /></button>
            {view === 'list' && <button className="ib" title="Group by" onClick={e => openG(e.currentTarget)}><Icon name="sort" /></button>}
            <button className="ib" title="New heading" onClick={async () => {
              const title = prompt('Heading name'); if (title) { await api('POST', `/projects/${id}/headings`, { title }); refresh() }
            }}><Icon name="text" /></button>
            <span className="newbtn"><button onClick={() => { setView('list'); setAddTop(n => n + 1) }}>New</button><button title="More" onClick={e => openN(e.currentTarget)}><Icon name="down" size={12} /></button></span>
            {fAnchor && (
              <Popover anchor={fAnchor} onClose={closeF}>
                <div className="ph">Show</div>
                {([['all', 'All to-dos'], ['open', 'Hide done'], ['high', 'High priority'], ['today', 'Planned for today'], ['deadline', 'Has a deadline']] as const).map(([k, l]) => (
                  <MenuItem key={k} checked={filter === k} onClick={() => { closeF(); setFilter(k) }}>{l}</MenuItem>
                ))}
              </Popover>
            )}
            {gAnchor && (
              <Popover anchor={gAnchor} onClose={closeG}>
                <div className="ph">Group by</div>
                {([['headings', 'Headings'], ['status', 'Status'], ['priority', 'Priority'], ['none', 'No grouping']] as const).map(([k, l]) => (
                  <MenuItem key={k} checked={group === k} onClick={() => { closeG(); setGroup(k) }}>{l}</MenuItem>
                ))}
              </Popover>
            )}
            {nAnchor && (
              <Popover anchor={nAnchor} onClose={closeN}>
                <MenuItem onClick={() => { closeN(); setView('list'); setAddTop(n => n + 1) }}>☐ New to-do</MenuItem>
                <MenuItem onClick={async () => { closeN(); const t = prompt('Heading name'); if (t) { await api('POST', `/projects/${id}/headings`, { title: t }); refresh() } }}>🔤 New heading</MenuItem>
              </Popover>
            )}
          </div>
        </div>
        {filter !== 'all' && <div className="muted" style={{ fontSize: 12.5, margin: '-4px 0 4px' }}>Filtered · <button style={{ color: 'var(--accent)' }} onClick={() => setFilter('all')}>Clear</button></div>}
        {view === 'list' && group === 'status' && COLUMNS.map(([k, l]) => {
          const ks = kids.filter(t => (t.status === 'completed' ? 'done' : t.state) === k)
          return ks.length ? <div key={k}><div className="tg-h"><FlowPill flow={k} /><span className="gc">{ks.length}</span></div><TaskList tasks={ks} /></div> : <span key={l} />
        })}
        {view === 'list' && group === 'priority' && (['urgent', 'high', 'medium', 'low', 'none'] as const).map(pr => {
          const ks = kids.filter(t => (t.priority ?? 'none') === pr)
          return ks.length ? <div key={pr}><div className="tg-h">{pr === 'none' ? 'No priority' : <><PriorityMark priority={pr} /> {pr[0].toUpperCase() + pr.slice(1)}</>}<span className="gc">{ks.length}</span></div><TaskList tasks={ks} /></div> : null
        })}
        {view === 'list' && group === 'none' && <TaskList tasks={kids} target={{ kind: 'project', id }} startAdding={addTop} />}
        {view === 'list' && group === 'headings' && (<>
          <TaskList tasks={kids.filter(t => !t['heading-id'])} target={{ kind: 'project', id }} startAdding={addTop} />
          {heads.map(h => {
            const ks = kids.filter(t => t['heading-id'] === h.id)
            return (
              <div key={h.id}>
                <div className="tg-h"><span>{h.title}</span><span className="gc">{ks.filter(t => t.status === 'open').length}</span></div>
                <TaskList tasks={ks} target={{ kind: 'project', id, heading: h.id }} />
              </div>
            )
          })}
        </>)}
        {view === 'board' && (
          <div className="board">
            {COLUMNS.map(([k]) => {
              const rs = all.filter(t => (t.status === 'completed' ? 'done' : t.status === 'canceled' ? 'canceled' : t.state) === k)
              return (
                <div className="col" key={k}
                  onDragOver={e => e.preventDefault()}
                  onDrop={async e => { const tid = e.dataTransfer.getData('text/plain'); if (tid) { await A.update(tid, k === 'done' ? { completed: true } : { state: k, completed: false }); refresh() } }}>
                  <div className="col-h"><FlowPill flow={k} /><span className="muted">{rs.length}</span></div>
                  {rs.map(t => (
                    <div key={t.id} className="card" draggable onDragStart={e => e.dataTransfer.setData('text/plain', t.id)} onClick={() => openPeek(t.id)}>
                      <div className="ct">{t.title}</div>
                      <div className="cp">{t.agent && <Who name={t.agent} />}<PriorityMark priority={t.priority} />{t.tags.slice(0, 2).map(x => <TagPill key={x} name={x} />)}
                        {t.deadline && <span className="due">⚑ {relativeDay(t.deadline)}</span>}</div>
                    </div>
                  ))}
                </div>
              )
            })}
          </div>
        )}
        {view === 'table' && (
          <div className="tbl-wrap">
            <table className="tbl">
              <thead><tr>{[['text', 'Name'], ['status', 'Status'], ['cal', 'When'], ['cal', 'Deadline'], ['select', 'Priority'], ['sort', 'Estimate'], ['select', 'Tags'], ['person', 'Agent']].map(([i, l]) => (
                <th key={l}><span className="h"><Icon name={i} size={14} />{l}</span></th>))}</tr></thead>
              <tbody>
                {all.map(t => (
                  <tr key={t.id}>
                    <td className="t cell" onClick={() => openPeek(t.id)}><span className="tx"><Checkbox task={t} /> {t.title}</span></td>
                    <td className="cell"><FlowPill flow={t.status === 'completed' ? 'done' : t.status === 'canceled' ? 'canceled' : t.state} /></td>
                    <td className="cell">{t.list === 'evening' ? 'This Evening' : t['start-date'] ? relativeDay(t['start-date']) : t.bucket === 'someday' ? 'Someday' : ''}</td>
                    <td className="cell">{t.deadline ? <span className="due">{relativeDay(t.deadline)}</span> : ''}</td>
                    <td className="cell"><PriorityMark priority={t.priority} /></td>
                    <td className="cell">{minutesText(t.estimate_minutes)}</td>
                    <td className="cell">{t.tags.map(x => <TagPill key={x} name={x} />)}</td>
                    <td className="cell">{t.agent ? <Who name={t.agent} /> : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
    </>
  )
}

/** The page icon: click for a choice of emoji, like Notion. */
export function IconPicker({ id, icon }: { id: string; icon: string }) {
  const { state, refresh } = useWS()
  const [anchor, open, close] = usePop()
  const icons = (state.meta?.icons as Record<string, string> | undefined) ?? {}
  return (<>
    <div className="icon-big" title="Change icon" onClick={e => open(e.currentTarget)} style={{ cursor: 'pointer' }}>{icon}</div>
    {anchor && (
      <Popover anchor={anchor} onClose={close} width={292}>
        <div className="ph">Choose an icon</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(8, 1fr)', gap: 2, padding: '2px 8px 6px' }}>
          {EMOJI_CHOICES.map(e => (
            <button key={e} className="ib" style={{ fontSize: 20, height: 32 }} onClick={async () => { close(); await api('PATCH', '/ui/meta', { icons: { ...icons, [id]: e } }); refresh() }}>{e}</button>
          ))}
        </div>
      </Popover>
    )}
  </>)
}

/** The project's coding session, one line under the title: which tool, what it's doing, what it needs. */
function SessionStrip({ projectID }: { projectID: string }) {
  const { state, openPeek, nav, refresh } = useWS()
  const s = projectSession(state, projectID)
  const repo = state.tasks.find(t => t.id === projectID)?.repo
  const sessions = useCodeSessions(!!repo)
  const tab = repo && sessions ? sessions.find(x => sameRepo(x.repo, repo)) : undefined
  const setRepo = async () => {
    const v = prompt('The folder this project’s code lives in (its Claude Code session runs there):', repo ?? '~/Documents/code/')
    if (v !== null) { await api('PATCH', `/tasks/${projectID}`, { repo: v }); refresh() }
  }
  if (!s.used && !repo) return (
    <div className="xsess" style={{ background: 'transparent', paddingLeft: 0 }}>
      <button className="xlinkb" onClick={setRepo}>＋ Link a code folder for this project’s Claude Code session</button>
    </div>
  )
  return (
    <div className="xsess">
      <Face who={s.engine ?? 'Claude Code'} size="s" /><b>{s.engine ?? 'Claude Code'} session</b>
      {repo && <button className="xbl2" title="Change the folder" onClick={setRepo} style={{ fontFamily: 'var(--mono)', fontSize: 12.5 }}>{repo}</button>}
      {repo && sessions !== null && <span className={tab?.state === 'working' ? 't-orange' : 'muted'}>{tab ? (tab.state === 'working' ? '◑ working in Ghostty' : '✳ idle in Ghostty') : 'no tab open'}</span>}
      {!repo && <button className="xlinkb" onClick={setRepo}>Link code folder</button>}
      {s.working ? <>· working on <button className="xbl2" onClick={() => openPeek(s.working!.id)}>{s.working.title}</button></>
        : s.lastDone ? <>· idle · last finished <button className="xbl2" onClick={() => openPeek(s.lastDone!.id)}>{s.lastDone.title}</button></> : <>· idle</>}
      {s.asks > 0 && <>· <span className="due late">{s.asks} waiting on you</span></>}
      <span style={{ flex: 1 }} />
      <button className="xlinkb" onClick={() => nav('agent:Work')}>Ask Work</button>
    </div>
  )
}

export function Area({ id }: { id: string }) {
  const { state, nav } = useWS()
  const a = state.areas.find(x => x.id === id)
  const cover = useCoverStore('area:' + id).value
  if (!a) return <div className="page nocover"><Empty emoji="🔍" title="This area isn’t here any more." /></div>
  const ps = L.projects(state, id)
  const loose = L.areaTodos(state, id)
  return (
    <>
    <Cover coverKey={'area:' + a.id} />
    <div className={`page ${cover ? '' : 'nocover'}`}>
      <div className="page-head"><IconPicker id={a.id} icon={iconFor(state, a.id, a.title, 'area')} />
        <div className="title-tools"><AddCoverButton coverKey={'area:' + a.id} /></div><h1 className="title">{a.title}</h1>
        <div className="tsub">{ps.length} project{ps.length === 1 ? '' : 's'} · {loose.length} to-do{loose.length === 1 ? '' : 's'}</div></div>
      {ps.length > 0 && <div className="tg-h">Projects<span className="gc">{ps.length}</span></div>}
      <div className="tl">
        {ps.map(p => (
          <div key={p.id} className="tr" onClick={() => nav('project:' + p.id)}>
            <span style={{ width: 18, textAlign: 'center' }}>{iconFor(state, p.id, p.title, 'project')}</span>
            <span className="tt"><span className="tx">{p.title}</span></span>
            <span className="tm"><span className="muted" style={{ fontSize: 12.5 }}>{L.progress(state, p.id).done}/{L.progress(state, p.id).total}</span></span>
          </div>
        ))}
      </div>
      <div className="tg-h">To-Dos<span className="gc">{loose.length}</span></div>
      <TaskList tasks={loose} target={{ kind: 'area', id }} />
    </div>
    </>
  )
}
