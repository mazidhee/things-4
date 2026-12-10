import { useCallback, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { PLAIN } from './plain'
import { BrandMark, PROVIDER_BRAND } from '../lib/brands'

// The model menu in the composer, as in Notion AI: the current model's name, quiet, with a
// chevron; a menu grouped by account with a check on the one in use, and how hard it thinks.
// Switching applies to the next message straight away (Dee's chat model).

type Effort = 'off' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'
interface Choice { id: string; name: string; efforts: Effort[] }
interface Connection { id: string; label: string; provider: string; status: string; models: Choice[]; issue?: { reason: string } }
interface Selection { connectionId: string; modelId: string; effort: Effort }
interface Models { connections: Connection[]; selection: Selection | null; selectionIssue?: { reason: string } }

const EFFORT_LABEL: Record<Effort, string> = { off: 'Off', minimal: 'Minimal', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max' }
const ACCOUNT: Record<string, string> = { google: 'Google', anthropic: 'Claude', openai: 'OpenAI', 'github-copilot': 'Copilot', openrouter: 'OpenRouter' }

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(PLAIN + path, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error((data as { error?: string }).error ?? `Couldn’t change the model (${res.status}).`)
  return data as T
}

/** "Claude Opus 5.5" → "Opus 5.5": the account already says Claude. */
const shortName = (name: string) => name.replace(/^Claude /, '')

export function ModelPicker() {
  const [models, setModels] = useState<Models | null>(null)
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(() => request<Models>('GET', '/api/models').then(setModels, () => setModels(null)), [])
  useEffect(() => { load() }, [load])

  const sel = models?.selection
  const conns = (models?.connections ?? []).filter(c => c.models.length)
  const current = conns.find(c => c.id === sel?.connectionId)?.models.find(m => m.id === sel?.modelId)

  const choose = async (connectionId: string, m: Choice, effort?: Effort) => {
    const e = effort ?? (m.efforts.includes(sel?.effort as Effort) ? sel!.effort : m.efforts.includes('medium') ? 'medium' : m.efforts[0])
    setBusy(true); setError(null)
    try { setModels(await request<Models>('PUT', '/api/models/selection', { connectionId, modelId: m.id, effort: e })) }
    catch (err) { setError((err as Error).message) }
    finally { setBusy(false) }
  }

  if (!models) return null
  return (
    <>
      <button className={`xmp-trigger ${anchor ? 'on' : ''}`} title="Choose the model" onClick={e => { load(); setAnchor(anchor ? null : e.currentTarget) }}>
        {current && sel && PROVIDER_BRAND[conns.find(c => c.id === sel.connectionId)?.provider ?? ''] && <BrandMark name={PROVIDER_BRAND[conns.find(c => c.id === sel.connectionId)!.provider]} size={13} />}
        <span>{current ? shortName(current.name) : 'Choose a model'}</span>
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden><path d="M2.5 4l2.5 2.5L7.5 4" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </button>
      {anchor && createPortal(<Menu anchor={anchor} onClose={() => setAnchor(null)}>
        {conns.map(c => (
          <div key={c.id} className="xmp-group">
            <div className="xmp-h">{PROVIDER_BRAND[c.provider] && <BrandMark name={PROVIDER_BRAND[c.provider]} size={13} />}{ACCOUNT[c.provider] ?? c.label}<span>{c.label}</span></div>
            {c.status !== 'connected' && <div className="xmp-issue">{c.issue?.reason ?? 'Reconnect this account in Settings › Models.'}</div>}
            {c.models.map(m => {
              const on = sel?.connectionId === c.id && sel?.modelId === m.id
              return (
                <button key={m.id} className={`xmp-row ${on ? 'on' : ''}`} disabled={busy || c.status !== 'connected'} onClick={() => void choose(c.id, m)}>
                  <span className="n">{m.name}</span>
                  {on && <svg className="ck" width="14" height="14" viewBox="0 0 14 14" aria-hidden><path d="M3 7.3l2.6 2.6L11 4.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>}
                </button>
              )
            })}
          </div>
        ))}
        {current && sel && current.efforts.length > 1 && (
          <div className="xmp-effort">
            <span className="l">Thinking</span>
            <div className="seg">
              {current.efforts.filter(e => e !== 'off' && e !== 'minimal').map(e => (
                <button key={e} className={sel.effort === e ? 'on' : ''} disabled={busy} onClick={() => void choose(sel.connectionId, current, e)}>{EFFORT_LABEL[e]}</button>
              ))}
            </div>
          </div>
        )}
        {(error || models.selectionIssue) && <div className="xmp-issue">{error ?? models.selectionIssue?.reason}</div>}
      </Menu>, document.body)}
    </>
  )
}

/** A small menu that opens above the composer (or below if there's no room). */
function Menu({ anchor, onClose, children }: { anchor: HTMLElement; onClose: () => void; children: React.ReactNode }) {
  const [el, setEl] = useState<HTMLDivElement | null>(null)
  const [pos, setPos] = useState({ left: -9999, top: -9999 })
  useEffect(() => {
    if (!el) return
    const r = anchor.getBoundingClientRect(), w = el.offsetWidth, h = el.offsetHeight
    const top = r.top - h - 6 > 8 ? r.top - h - 6 : Math.min(window.innerHeight - h - 8, r.bottom + 6)
    setPos({ left: Math.max(8, Math.min(r.left, window.innerWidth - w - 8)), top })
  }, [el, anchor])
  useEffect(() => {
    const down = (e: MouseEvent) => { if (el && !el.contains(e.target as Node) && !anchor.contains(e.target as Node)) onClose() }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }
    document.addEventListener('mousedown', down); document.addEventListener('keydown', key, true)
    return () => { document.removeEventListener('mousedown', down); document.removeEventListener('keydown', key, true) }
  }, [el, anchor, onClose])
  return <div ref={setEl} className="xmp-menu" style={{ left: pos.left, top: pos.top }} role="menu">{children}</div>
}
