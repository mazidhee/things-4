import { useCallback, useEffect, useRef, useState } from 'react'
import { PLAIN } from '../chat/plain'
import { nativeAction } from '../lib/api'

// Settings › Models: the AI accounts your agents can use, and signing in to GitHub Copilot with
// GitHub's device code (the agent server runs the sign-in; this only shows the code and waits).

interface Connection { id: string; label: string; provider: string; status: string; models: { id: string; name: string }[]; issue?: { reason: string } }
interface Models { connections: Connection[] }
interface Started { url: string; attempt: string; deviceCode?: { userCode: string; verificationUri: string; expiresInSeconds: number } }

const NAME: Record<string, string> = { anthropic: 'Claude', 'github-copilot': 'GitHub Copilot', openai: 'ChatGPT', google: 'Google', openrouter: 'OpenRouter' }

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(PLAIN + path, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error((data as { error?: string }).error ?? `The agent server said no (${res.status}).`)
  return data as T
}

export function ModelAccounts() {
  const [models, setModels] = useState<Models | null>(null)
  const [unreachable, setUnreachable] = useState(false)
  const [code, setCode] = useState<Started | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const timer = useRef<number | undefined>(undefined)

  const load = useCallback(() => request<Models>('GET', '/api/models').then(m => { setModels(m); setUnreachable(false) }, () => setUnreachable(true)), [])
  useEffect(() => { load(); return () => window.clearInterval(timer.current) }, [load])

  const copilot = models?.connections.find(c => c.provider === 'github-copilot')

  const connect = async () => {
    setError(null); setBusy(true)
    try {
      const started = await request<Started>('POST', '/api/models/oauth', { provider: 'github-copilot', ...(copilot ? { connectionId: copilot.id } : {}) })
      setCode(started)
      navigator.clipboard?.writeText(started.deviceCode?.userCode ?? '')
      nativeAction('open', { url: started.deviceCode?.verificationUri ?? started.url })
      window.clearInterval(timer.current)
      timer.current = window.setInterval(async () => {
        try {
          const s = await request<{ status: string; error?: string }>('GET', `/api/models/oauth/status/${started.attempt}`)
          if (s.status === 'waiting') return
          window.clearInterval(timer.current); setCode(null)
          if (s.status === 'failed') setError(s.error ?? 'GitHub sign-in didn’t finish. Try again.')
          load()
        } catch { /* keep waiting */ }
      }, 2000)
    } catch (e) { setError(String((e as Error).message)) } finally { setBusy(false) }
  }

  const cancel = async () => {
    window.clearInterval(timer.current)
    if (code) await request('DELETE', `/api/models/oauth/${code.attempt}`).catch(() => {})
    setCode(null)
  }

  if (unreachable) return <div className="xs-muted">Couldn’t reach the agent server. Check Engine & permissions.</div>
  if (!models) return <div className="xs-muted">Loading…</div>

  return (
    <div className="xmodels">
      {models.connections.map(c => (
        <div key={c.id} className="xmodels-row">
          <div>
            <div className="xmodels-name">{NAME[c.provider] ?? c.label}{c.label && NAME[c.provider] && c.label !== NAME[c.provider] ? <span className="xs-muted"> · {c.label}</span> : null}</div>
            <div className="xs-dotline"><i className={`xs-dot ${c.status === 'connected' ? 'ok' : 'off'}`} />
              {c.status === 'connected' ? `${c.models.length} model${c.models.length === 1 ? '' : 's'}: pick one per agent from the model menu in its chat` : (c.issue?.reason ?? 'Needs signing in again')}</div>
          </div>
          {c.provider === 'github-copilot' && c.status !== 'connected' && !code && <button className="xs-btn" disabled={busy} onClick={() => void connect()}>Sign in again</button>}
        </div>
      ))}
      {!copilot && !code && (
        <div className="xmodels-row">
          <div>
            <div className="xmodels-name">GitHub Copilot</div>
            <div className="xs-muted">Use your Copilot Pro models with Dee, Work, School and Career</div>
          </div>
          <button className="xs-btn pri" disabled={busy} onClick={() => void connect()}>{busy ? 'Starting…' : 'Connect'}</button>
        </div>
      )}
      {code && (
        <div className="xmodels-code">
          <div>GitHub opened in your browser. Enter this code there and approve:</div>
          <div className="xmodels-usercode">{code.deviceCode?.userCode ?? '…'}</div>
          <div className="xs-muted">Copied to your clipboard. This page updates by itself once you approve.</div>
          <div className="xmodels-actions">
            <button className="xs-btn" onClick={() => nativeAction('open', { url: code.deviceCode?.verificationUri ?? code.url })}>Open GitHub again</button>
            <button className="xs-btn" onClick={() => void cancel()}>Cancel</button>
          </div>
        </div>
      )}
      {error && <div className="xmodels-error">{error}</div>}
    </div>
  )
}
