import { useContext, useState } from 'react'
import { WorkspaceContext } from '../lib/context'
import { isEngine } from '../lib/agents'
import { BrandMark } from '../lib/brands'

/** Agents (and you) as Notion-style faces. Images live in faces/<id>.png next to the page;
 *  without one, a soft initial stands in. */
// Work, School and Career borrow faces until their own are made (faces/work.png etc. win).
const IDS: Record<string, string[]> = {
  You: ['you'], Dee: ['plain'], Plain: ['plain'], Work: ['work', 'codex'], School: ['school', 'gemini'], Career: ['career', 'copilot']
}
const TINTS: Record<string, string> = {
  Work: 'var(--blue-bg)', School: 'var(--yellow-bg)', Career: 'var(--purple-bg)',
  Dee: 'var(--green-bg)', Plain: 'var(--green-bg)', 'Claude Code': 'var(--orange-bg)', Codex: 'var(--gray-bg)', Copilot: 'var(--purple-bg)', Gemini: 'var(--blue-bg)'
}

export function Face({ who, size = 's', title }: { who: string; size?: 's' | 'm' | 'l' | 'xl'; title?: string }) {
  // Your own picture, when you've set one (an uploaded photo or a Notion face).
  const mine = useContext(WorkspaceContext)?.state.meta.youImage as string | undefined
  if ((who === 'You' || who === 'you') && mine) {
    return <span className={`av ${size} face nf`} title={title ?? 'You'}><img src={mine} alt="" /></span>
  }
  const [tries, setTries] = useState(0)
  const ids = IDS[who] ?? []
  const label = title ?? who
  if (isEngine(who)) {
    const px = { s: 12, m: 14, l: 18, xl: 44 }[size]
    return <span className={`av ${size} xeng`} title={who}><BrandMark name={who} size={px} /></span>
  }
  if (tries < ids.length) {
    return (
      <span className={`av ${size} face nf`} title={label}>
        <img src={`faces/${ids[tries]}.png`} alt="" onError={() => setTries(n => n + 1)} />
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
