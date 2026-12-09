import type { ReactNode } from 'react'
import { Icon } from '../components/Icon'

// Plain's replies can carry rich blocks in fenced code (```next, ```schedule, ```tasks, ```messages,
// ```sources, ```draft, ```chart) with JSON inside. They're drawn here in the prototype's style; anything
// that doesn't parse shows as plain code rather than raw JSON in a sentence.

export type Piece = { kind: 'text'; text: string } | { kind: 'block'; lang: string; body: string }

/** Splits a reply into text and fenced blocks. An unfinished fence (still streaming) waits as nothing. */
export function pieces(text: string): Piece[] {
  const out: Piece[] = []
  const re = /```([\w-]*)[^\n]*\n([\s\S]*?)```/g
  let last = 0, m: RegExpExecArray | null
  while ((m = re.exec(text))) {
    if (m.index > last) out.push({ kind: 'text', text: text.slice(last, m.index) })
    out.push({ kind: 'block', lang: m[1].toLowerCase(), body: m[2] })
    last = m.index + m[0].length
  }
  const rest = text.slice(last)
  const open = rest.indexOf('```')
  out.push({ kind: 'text', text: open >= 0 ? rest.slice(0, open) : rest })
  return out.filter(p => p.kind === 'block' || p.text.trim())
}

type Obj = Record<string, unknown>
const s = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '')
const items = (v: unknown): Obj[] => (Array.isArray(v) ? v : Array.isArray((v as Obj)?.items) ? ((v as Obj).items as unknown[]) : []).filter((x): x is Obj => !!x && typeof x === 'object')
const titleOf = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? s((v as Obj).title) : '')
const noteOf = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? s((v as Obj).note) : '')
const KNOWN = ['next', 'schedule', 'tasks', 'messages', 'sources', 'draft', 'chart']

function Head({ title, icon }: { title: string; icon: string }) {
  return title ? <div className="ph2"><Icon name={icon} size={13} /> {title}</div> : null
}

export function Block({ lang, body, onPrompt }: { lang: string; body: string; onPrompt: (text: string) => void }) {
  if (!KNOWN.includes(lang)) return <pre className="xm-code"><code>{body.replace(/\n$/, '')}</code></pre>
  let v: unknown
  try { v = JSON.parse(body) } catch { return <pre className="xm-code"><code>{body.replace(/\n$/, '')}</code></pre> }
  const note = noteOf(v)
  let inner: ReactNode = null
  if (lang === 'next') {
    const steps = items(v).filter(x => s(x.label) && (s(x.prompt) || s(x.href)))
    if (!steps.length) return null
    return (
      <div className="xm-pick xm-next">
        {steps.map((x, i) => (
          <button key={i} title={s(x.prompt) || s(x.href)} onClick={() => {
            if (s(x.prompt)) onPrompt(s(x.prompt))
            else if (/^https?:/.test(s(x.href))) window.open(s(x.href), '_blank')
          }}>{s(x.label)}</button>
        ))}
      </div>
    )
  }
  if (lang === 'schedule') {
    inner = (
      <div className="xm-plan">
        <Head title={titleOf(v) || 'Schedule'} icon="cal" />
        {items(v).map((x, i) => (
          <div key={i} className={`pr ${x.now ? 'now' : ''}`}>
            <span className="h">{[s(x.day), s(x.start) && s(x.end) ? `${s(x.start)}–${s(x.end)}` : s(x.start)].filter(Boolean).join(' ')}</span>
            <span className="b" style={{ background: x.clash ? 'var(--red)' : 'var(--accent)' }} />
            <span className="t">{s(x.title)}{s(x.where) && <span className="muted"> · {s(x.where)}</span>}</span>
          </div>
        ))}
      </div>
    )
  }
  if (lang === 'tasks') {
    inner = (
      <div className="xm-plan">
        <Head title={titleOf(v) || 'To-dos'} icon="check" />
        {items(v).map((x, i) => (
          <div key={i} className={`pr task ${x.done ? 'done' : ''}`}>
            <span className={`tcb ${x.done ? 'on' : ''}`} />
            <span className="t">{s(x.title)}</span>
            <span className="muted r">{[s(x.when), s(x.due) && `due ${s(x.due)}`, s(x.project)].filter(Boolean).join(' · ')}</span>
          </div>
        ))}
      </div>
    )
  }
  if (lang === 'messages') {
    inner = (
      <div className="xm-plan">
        <Head title={titleOf(v) || 'Messages'} icon="inbox" />
        {items(v).map((x, i) => (
          <div key={i} className="pr msg">
            <span className="t"><b>{s(x.from)}</b>{s(x.subject) && <> · {s(x.subject)}</>}{s(x.snippet) && <span className="muted"> {s(x.snippet)}</span>}</span>
            <span className="muted r">{[s(x.app) !== 'other' ? s(x.app) : '', s(x.time)].filter(Boolean).join(' · ')}</span>
          </div>
        ))}
      </div>
    )
  }
  if (lang === 'sources') {
    inner = (
      <div className="xm-sources">
        {items(v).map((x, i) => {
          const url = s(x.url)
          const label = <>{s(x.title)}{s(x.detail) && <span className="muted"> · {s(x.detail)}</span>}</>
          return /^https?:/.test(url) ? <a key={i} className="xc-chip" href={url} target="_blank" rel="noreferrer">{label}</a> : <span key={i} className="xc-chip">{label}</span>
        })}
      </div>
    )
  }
  if (lang === 'draft' && v && typeof v === 'object') {
    const d = v as Obj
    const to = Array.isArray(d.to) ? (d.to as unknown[]).map(s).join(', ') : s(d.to)
    inner = (
      <div className="xm-ap ok xm-draft">
        <div className="aph"><b>{s(d.title) || s(d.subject) || 'Draft'}</b><span className="muted"> · {s(d.app) || 'Mail'}</span></div>
        {(to || s(d.subject)) && <dl className="apf">{to && <div><dt>To</dt><dd>{to}</dd></div>}{s(d.subject) && <div><dt>Subject</dt><dd>{s(d.subject)}</dd></div>}</dl>}
        {(s(d.body) || s(d.text)) && <div className="apb">{s(d.body) || s(d.text)}</div>}
      </div>
    )
  }
  if (lang === 'chart' && v && typeof v === 'object') {
    const c = v as Obj
    const data = items(c.data)
    const max = Math.max(1, ...data.map(x => Number(x.value) || 0))
    inner = (
      <div className="xm-plan">
        <Head title={s(c.title) || 'Chart'} icon="bolt" />
        {data.length ? data.map((x, i) => (
          <div key={i} className="pr bar"><span className="h">{s(x.label)}</span><span className="bar"><i style={{ width: `${((Number(x.value) || 0) / max) * 100}%` }} /></span><span className="muted r">{s(x.value)}</span></div>
        )) : <div className="pr muted">{s(c.subtitle) || 'A chart'}</div>}
      </div>
    )
  }
  if (!inner) return null
  return <>{inner}{note && <div className="xm-note muted">{note}</div>}</>
}
