import { useState } from 'react'

/** Agents (and you) as Notion-style faces. Images live in faces/<id>.png next to the page;
 *  without one, a soft initial stands in. */
const IDS: Record<string, string> = {
  You: 'you', Plain: 'plain', 'Claude Code': 'claude', Codex: 'codex', Copilot: 'copilot', Gemini: 'gemini'
}
const TINTS: Record<string, string> = {
  Plain: 'var(--green-bg)', 'Claude Code': 'var(--orange-bg)', Codex: 'var(--gray-bg)', Copilot: 'var(--purple-bg)', Gemini: 'var(--blue-bg)'
}

export function Face({ who, size = 's', title }: { who: string; size?: 's' | 'm' | 'l' | 'xl'; title?: string }) {
  const [broken, setBroken] = useState(false)
  const id = IDS[who]
  const label = title ?? who
  if (id && !broken) {
    return (
      <span className={`av ${size} face nf`} title={label}>
        <img src={`faces/${id}.png`} alt="" onError={() => setBroken(true)} />
      </span>
    )
  }
  return (
    <span className={`av ${size}`} title={label} style={{ background: TINTS[who] ?? 'var(--gray-bg)', color: 'var(--fg2)' }}>
      {who.slice(0, 1)}
    </span>
  )
}

export function Who({ name }: { name: string }) {
  return <span className="who"><Face who={name} /> {name}</span>
}
