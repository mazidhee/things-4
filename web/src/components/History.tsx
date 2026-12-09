import { useEffect, useState } from 'react'
import { api } from '../lib/api'
import { useWS } from '../lib/context'
import { ago } from '../lib/dates'
import { Markdown } from './Markdown'

type Version = { id: string; title: string; markdown: string; created: string; author?: string }

/** Page history: earlier versions of a page, with a preview and Restore, like Notion's. */
export function HistoryModal({ pageID, onClose }: { pageID: string; onClose: () => void }) {
  const { refresh, toast } = useWS()
  const [versions, setVersions] = useState<Version[] | null>(null)
  const [pick, setPick] = useState(0)
  useEffect(() => { api<Version[]>('GET', `/pages/${pageID}/versions`).then(setVersions).catch(() => setVersions([])) }, [pageID])
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [onClose])
  const v = versions?.[pick]
  return (
    <div className="tveil on" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="tmodal xhist">
        <div className="xhist-list">
          <div className="ph">Page history</div>
          {versions === null ? <div className="muted" style={{ padding: '8px 14px' }}>Loading…</div>
            : versions.length === 0 ? <div className="muted" style={{ padding: '8px 14px', fontSize: 13.5 }}>No earlier versions yet. Versions are kept as the page changes: every ten minutes while you write, and whenever an agent edits it.</div>
            : versions.map((x, i) => (
              <button key={x.id} className={`mi ${i === pick ? 'on' : ''}`} onClick={() => setPick(i)}>
                <span style={{ flex: 1 }}>{new Date(x.created).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>
                <span className="muted" style={{ fontSize: 12 }}>{x.author ?? 'You'}</span>
              </button>
            ))}
        </div>
        <div className="xhist-view">
          {v ? (<>
            <div className="xhist-bar">
              <span className="muted" style={{ fontSize: 13 }}>{v.author ?? 'You'} · {ago(v.created)}</span><span style={{ flex: 1 }} />
              <button className="tbtn" onClick={onClose}>Cancel</button>
              <button className="tbtn pri" onClick={async () => {
                await api('POST', `/pages/${pageID}/versions/${v.id}/restore`); refresh(); toast('Restored the earlier version'); onClose()
              }}>Restore version</button>
            </div>
            <div className="xhist-doc"><h1 className="title" style={{ fontSize: 30 }}>{v.title || 'Untitled'}</h1><div className="blocks"><Markdown text={v.markdown} /></div></div>
          </>) : <div className="muted" style={{ padding: 30 }}>Pick a version on the left.</div>}
        </div>
      </div>
    </div>
  )
}
