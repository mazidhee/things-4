import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { api, nativeAction } from '../lib/api'
import { useWS } from '../lib/context'
import { PERSONA_ROLE, PERSONAS } from '../lib/agents'
import { Face } from './Face'
import { ModelAccounts } from './ModelAccounts'

// Settings, as in Notion: a large sheet with a search box and grouped sections on the left, and on
// the right a title, a subtitle, and rows (label and grey description, control on the right).
// Everything saves as it changes; ✕ or Esc closes.

type S = Record<string, unknown>
interface Row { label: string; desc?: ReactNode; control?: ReactNode; wide?: ReactNode }
interface Block { heading?: string; rows: Row[] }
interface Section { key: string; group: 'Account' | 'Workspace' | 'Features'; label: string; icon: ReactNode; title: string; subtitle: string; blocks: Block[] }

const I = (d: string) => <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden dangerouslySetInnerHTML={{ __html: d }} />
const ICONS = {
  prefs: I('<path d="M4 6h8M15 6h1M4 14h1M8 14h8"/><circle cx="13.5" cy="6" r="1.6"/><circle cx="6.5" cy="14" r="1.6"/>'),
  general: I('<circle cx="10" cy="10" r="2.6"/><path d="M10 2.8v2M10 15.2v2M2.8 10h2M15.2 10h2M4.9 4.9l1.4 1.4M13.7 13.7l1.4 1.4M4.9 15.1l1.4-1.4M13.7 6.3l1.4-1.4"/>'),
  agents: I('<circle cx="7" cy="7.5" r="2.6"/><circle cx="14" cy="8.5" r="2.1"/><path d="M2.8 16c.6-2.5 2.3-3.8 4.2-3.8s3.6 1.3 4.2 3.8M12 12.6c.7-.3 1.3-.4 2-.4 1.7 0 3 1.1 3.4 3.3"/>'),
  connections: I('<rect x="3" y="3" width="5.5" height="5.5" rx="1.3"/><rect x="11.5" y="3" width="5.5" height="5.5" rx="1.3"/><rect x="3" y="11.5" width="5.5" height="5.5" rx="1.3"/><rect x="11.5" y="11.5" width="5.5" height="5.5" rx="1.3"/>'),
  engine: I('<path d="M10 2.8l6 2.4v4.3c0 3.6-2.6 6.4-6 7.7-3.4-1.3-6-4.1-6-7.7V5.2z"/><path d="M7.3 10l1.9 1.9 3.6-3.8"/>'),
  calendar: I('<rect x="3" y="4.2" width="14" height="12.6" rx="2"/><path d="M3 8h14M7 2.8v2.6M13 2.8v2.6"/>'),
  api: I('<path d="M7 6l-4 4 4 4M13 6l4 4-4 4M11.2 4.5l-2.4 11"/>'),
  data: I('<ellipse cx="10" cy="5" rx="6" ry="2.2"/><path d="M4 5v10c0 1.2 2.7 2.2 6 2.2s6-1 6-2.2V5M4 10c0 1.2 2.7 2.2 6 2.2s6-1 6-2.2"/>')
}

function Toggle({ on, onChange }: { on: boolean; onChange: (v: boolean) => void }) {
  return <button role="switch" aria-checked={on} className={`xs-toggle ${on ? 'on' : ''}`} onClick={() => onChange(!on)}><i /></button>
}
function Select({ value, options, onChange }: { value: string; options: [string, string][]; onChange: (v: string) => void }) {
  return (
    <label className="xs-select">
      <span>{options.find(o => o[0] === value)?.[1] ?? value}</span>
      <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden><path d="M2.5 4l2.5 2.5L7.5 4" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
      <select value={value} onChange={e => onChange(e.target.value)}>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
    </label>
  )
}
function Btn({ children, onClick, primary }: { children: ReactNode; onClick: () => void; primary?: boolean }) {
  return <button className={`xs-btn ${primary ? 'pri' : ''}`} onClick={onClick}>{children}</button>
}

export function SettingsSheet({ onClose, start }: { onClose: () => void; start?: string | null }) {
  const { state, refresh, toast } = useWS()
  const [s, setS] = useState<S | null>(null)
  const [conns, setConns] = useState<{ name: string; state: string; detail: string; fix: string }[]>([])
  const [engine, setEngine] = useState<S | null>(null)
  const [server, setServer] = useState<S | null>(null)
  const [section, setSection] = useState(start ?? 'prefs')
  const [q, setQ] = useState('')
  const load = () => {
    api<S>('GET', '/settings').then(setS, () => {})
    api<typeof conns>('GET', '/settings/connections').then(setConns, () => {})
    api<S>('GET', '/engine').then(setEngine, () => {})
    api<S>('GET', '/server').then(setServer, () => {})
  }
  useEffect(load, [])
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  }, [onClose])
  const set = async (patch: S) => { setS(await api<S>('PATCH', '/settings', patch)); refresh() }
  const meta = async (patch: S) => { await api('PATCH', '/ui/meta', patch); refresh() }
  const fix = (kind: string) => {
    if (kind === 'fda') nativeAction('open', { url: 'x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles' })
    else if (kind === 'calendar') nativeAction('open', { url: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Calendars' })
    else if (kind === 'reminders') nativeAction('open', { url: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Reminders' })
  }
  const youName = (state.meta.youName as string) || ''
  const wsName = (state.meta.workspaceName as string) || 'My Workspace'

  const sections: Section[] = useMemo(() => !s ? [] : [
    {
      key: 'you', group: 'Account', label: youName || 'You', icon: <span className="xs-av"><Face who="You" size="s" /></span>,
      title: 'Your profile', subtitle: 'How you appear to your agents, in comments and on pages',
      blocks: [{ rows: [
        { label: 'Picture', desc: 'An uploaded photo, or a Notion face you made at faces.notion.com', control: <span className="xs-row-r"><Face who="You" size="l" />
          <Btn onClick={() => window.dispatchEvent(new Event('things:pick-you'))}>Upload</Btn>
          <Btn onClick={() => nativeAction('open', { url: 'https://faces.notion.com' })}>Make a Notion face</Btn></span> },
        { label: 'Name', desc: 'What your agents call you', control: <input className="xs-input" defaultValue={youName} placeholder="Your name" onBlur={e => meta({ youName: e.target.value.trim() })} /> }
      ] }]
    },
    {
      key: 'prefs', group: 'Account', label: 'Preferences', icon: ICONS.prefs, title: 'Preferences', subtitle: 'Choose how Things 4 looks and behaves',
      blocks: [
        { heading: 'Appearance', rows: [
          { label: 'Theme', desc: 'Choose a theme for Things 4 on this Mac', control: <Select value={String(s.appearance)} options={[['system', 'Use system setting'], ['light', 'Light'], ['dark', 'Dark']]} onChange={v => set({ appearance: v })} /> },
          { label: 'Dark theme', desc: 'The colour of dark mode', control: <Select value={String(s.darkTheme)} options={[['graphite', 'Graphite'], ['midnight', 'Midnight'], ['slate', 'Slate'], ['espresso', 'Espresso']]} onChange={v => set({ darkTheme: v })} /> },
          { label: 'Text size', desc: 'For lists and pages', control: <Select value={String(s.textScale)} options={[['0.9', 'Small'], ['1', 'Default'], ['1.1', 'Large'], ['1.2', 'Larger']]} onChange={v => set({ textScale: Number(v) })} /> }
        ] },
        { heading: 'To-dos', rows: [
          { label: 'Move done to-dos to the Logbook right away', desc: 'Off keeps them, ticked, until the end of the day', control: <Toggle on={!!s.logImmediately} onChange={v => set({ logImmediately: v })} /> },
          { label: 'Group Today by project', desc: 'Show today’s to-dos under their projects', control: <Toggle on={!!s.groupToday} onChange={v => set({ groupToday: v })} /> },
          { label: 'Ask where I left off', desc: 'When you pause a to-do, ask for one line to pick it up again', control: <Toggle on={!!s.askWhereLeftOff} onChange={v => set({ askWhereLeftOff: v })} /> }
        ] },
        { heading: 'On this Mac', rows: [
          { label: 'Quick Entry', desc: 'Add a to-do from anywhere with ⌃Space', control: <Toggle on={!!s.quickEntry} onChange={v => set({ quickEntry: v })} /> },
          { label: 'Count on the Dock icon', desc: 'How many to-dos are left today', control: <Toggle on={!!s.dockBadge} onChange={v => set({ dockBadge: v })} /> },
          { label: 'Menu bar', desc: 'Who is working, what’s waiting on you, and a capture line', control: <Toggle on={!!s.menuBar} onChange={v => set({ menuBar: v })} /> }
        ] }
      ]
    },
    {
      key: 'general', group: 'Workspace', label: 'General', icon: ICONS.general, title: 'Workspace', subtitle: 'The name and icon in the top of the sidebar',
      blocks: [{ rows: [
        { label: 'Name', desc: 'Shown in the sidebar', control: <input className="xs-input" defaultValue={wsName} onBlur={e => meta({ workspaceName: e.target.value.trim() || 'My Workspace' })} /> },
        { label: 'Icon', desc: 'Click the icon in the sidebar to change it: an emoji or your own image', control: <span className="xs-muted">In the sidebar</span> }
      ] }]
    },
    {
      key: 'agents', group: 'Workspace', label: 'Agents', icon: ICONS.agents, title: 'Agents', subtitle: 'Who works with you, and on what',
      blocks: [
        { rows: PERSONAS.map(a => ({ label: a, desc: PERSONA_ROLE[a], control: <span className="xs-row-r"><Face who={a} size="m" /><Btn onClick={() => { onClose(); window.location.hash = 'agent:' + a }}>Open</Btn></span> })) },
        { heading: 'Coding sessions', rows: [{ label: 'Claude Code, Codex, Copilot and Gemini', desc: 'They work inside each project’s own folder; Work hands code to them and reports back when they finish' }] },
        { heading: 'Connect another agent', rows: [{ label: 'Any MCP agent can join', desc: 'Point it at the Things 4 MCP server and tell it “check Things”. It picks up what’s assigned to it, asks in comments, and posts a summary when it’s done.',
          control: <Btn onClick={() => { navigator.clipboard?.writeText('Check Things: read what’s assigned to you in Things 4 (MCP server "things4"), ask in comments when something is unclear, and post a short summary when you finish.'); toast('Copied the prompt.') }}>Copy prompt</Btn> }] }
      ]
    },
    {
      key: 'models', group: 'Workspace', label: 'Models', icon: ICONS.agents, title: 'Models', subtitle: 'The AI accounts your agents can use',
      blocks: [{ rows: [{ label: 'AI accounts Copilot GitHub Claude models', wide: <ModelAccounts /> }] }]
    },
    {
      key: 'connections', group: 'Workspace', label: 'Connections', icon: ICONS.connections, title: 'Connections', subtitle: 'What Dee reads on this Mac, and whether it can',
      blocks: [{ rows: conns.map(c => ({ label: c.name, desc: <span className="xs-dotline"><i className={`xs-dot ${c.state}`} />{c.detail}</span>,
        control: c.fix ? <Btn onClick={() => fix(c.fix)}>{c.fix === 'fda' ? 'Allow' : 'Open Settings'}</Btn> : undefined })) }]
    },
    {
      key: 'engine', group: 'Features', label: 'Engine & permissions', icon: ICONS.engine, title: 'Engine & permissions', subtitle: 'Things 4 runs Dee’s engine and agent server itself',
      blocks: [{ rows: [
        { label: 'Full Disk Access', desc: <span className="xs-dotline"><i className={`xs-dot ${engine?.['full-disk-access'] ? 'ok' : 'off'}`} />{engine?.['full-disk-access'] ? 'Allowed: Dee can read Mail, WhatsApp and notifications' : 'Needed for Mail, WhatsApp and notifications'}</span>,
          control: engine?.['full-disk-access'] ? undefined : <Btn primary onClick={() => fix('fda')}>Open System Settings</Btn> },
        { label: 'Dee’s engine', desc: <span className="xs-dotline"><i className={`xs-dot ${engine?.running ? 'ok' : 'off'}`} />{engine?.running ? `Running${engine.pid ? ` · process ${engine.pid}` : ''}` : String(engine?.problem ?? 'Not running')}</span>,
          control: engine?.running ? undefined : <Btn onClick={async () => { await api('POST', '/engine/retry'); load() }}>Start</Btn> },
        { label: 'Agent server', desc: <span className="xs-dotline"><i className={`xs-dot ${server?.running ? 'ok' : 'off'}`} />{server?.running ? 'Running · your agents are available' : String(server?.problem ?? 'Not running')}</span>,
          control: server?.running ? undefined : <Btn onClick={async () => { await api('POST', '/server/retry'); load() }}>Start</Btn> }
      ] }]
    },
    {
      key: 'calendar', group: 'Features', label: 'Calendar', icon: ICONS.calendar, title: 'Calendar & Reminders', subtitle: 'Events next to your to-dos, and to-dos on your phone',
      blocks: [{ rows: [
        { label: 'Show calendar events', desc: 'Today and Upcoming show your Mac’s calendars', control: <Toggle on={!!s.calendars} onChange={v => set({ calendars: v })} /> },
        { label: 'Sync with Reminders', desc: 'Today’s to-dos appear in a Reminders list on your iPhone', control: <Toggle on={!!s.remindersSync} onChange={v => set({ remindersSync: v })} /> }
      ] }]
    },
    {
      key: 'api', group: 'Features', label: 'API', icon: ICONS.api, title: 'API', subtitle: 'For your agents and scripts on this Mac',
      blocks: [{ rows: [
        { label: 'Local API', desc: `http://127.0.0.1:${s.apiPort}/v1 · the token is in api.json next to your data`, control: <span className="xs-muted">{s.apiEnabled ? 'On' : 'Off'}</span> },
        { label: 'MCP server', desc: 'Agents connect with “Things4 --mcp” and act as themselves', control: <span className="xs-muted">Built in</span> }
      ] }]
    },
    {
      key: 'data', group: 'Features', label: 'Data', icon: ICONS.data, title: 'Data', subtitle: 'Everything stays on this Mac',
      blocks: [{ rows: [
        { label: 'Your database', desc: String(s.database ?? ''), control: <Btn onClick={() => nativeAction('revealDatabase')}>Show in Finder</Btn> },
        { label: 'Back up now', desc: 'A copy in Things4/Backups (installs also make one)', control: <Btn onClick={() => { nativeAction('backupNow'); toast('Backed up.') }}>Back up</Btn> },
        { label: 'Version', desc: `Things 4 ${s.version} (${s.build})` },
        { label: 'Classic settings', desc: 'The older settings window, with every option', control: <Btn onClick={() => nativeAction('classicSettings')}>Open</Btn> }
      ] }]
    }
  ], [s, conns, engine, server, youName, wsName]) // eslint-disable-line react-hooks/exhaustive-deps

  const query = q.trim().toLowerCase()
  const hits = query ? sections.flatMap(sec => sec.blocks.flatMap(b => b.rows.filter(r => `${r.label} ${typeof r.desc === 'string' ? r.desc : ''}`.toLowerCase().includes(query)).map(r => ({ sec, r })))) : []
  const cur = sections.find(x => x.key === section) ?? sections[1]
  const rowEl = (r: Row, i: number) => r.wide ? <div key={i} className="xs-row xs-wide">{r.wide}</div> : (
    <div key={i} className="xs-row">
      <div className="l"><div className="t">{r.label}</div>{r.desc && <div className="d">{r.desc}</div>}</div>
      {r.control && <div className="c">{r.control}</div>}
    </div>
  )

  return (
    <div className="xs-veil" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="xs-sheet" role="dialog" aria-label="Settings">
        <nav className="xs-nav">
          <label className="xs-search">
            <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden><circle cx="7" cy="7" r="4.6" fill="none" stroke="currentColor" strokeWidth="1.5" /><path d="M10.5 10.5L14 14" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>
            <input autoFocus value={q} placeholder="Search settings" onChange={e => setQ(e.target.value)} />
          </label>
          {(['Account', 'Workspace', 'Features'] as const).map(g => (
            <div key={g} className="xs-group">
              <div className="h">{g}</div>
              {sections.filter(x => x.group === g).map(x => (
                <button key={x.key} className={`xs-item ${!query && cur?.key === x.key ? 'on' : ''}`} onClick={() => { setQ(''); setSection(x.key) }}>
                  <span className="i">{x.icon}</span>{x.label}
                </button>
              ))}
            </div>
          ))}
        </nav>
        <div className="xs-pane">
          <button className="xs-close" title="Close (Esc)" onClick={onClose}>
            <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden><path d="M2 2l8 8M10 2l-8 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>
          </button>
          {!s ? <div className="xs-muted" style={{ padding: 40 }}>Loading…</div> : query ? (
            <div className="xs-body">
              <h1>Search</h1><p className="sub">{hits.length ? `${hits.length} setting${hits.length === 1 ? '' : 's'} match “${q}”` : `Nothing matches “${q}”`}</p>
              {hits.map(({ sec, r }, i) => <div key={i}><div className="xs-crumb">{sec.label}</div>{rowEl(r, i)}</div>)}
            </div>
          ) : cur && (
            <div className="xs-body">
              <h1>{cur.title}</h1><p className="sub">{cur.subtitle}</p>
              {cur.blocks.map((b, i) => (
                <section key={i} className="xs-block">
                  {b.heading && <h2>{b.heading}</h2>}
                  {b.rows.map(rowEl)}
                </section>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
