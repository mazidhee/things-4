import type { ReactNode } from 'react'

// A small Markdown renderer for briefs and notes written by agents: headings, bullets,
// numbered lists, checkboxes, quotes, **bold**, *italic*, `code` and [links](…).

function inline(text: string): ReactNode[] {
  const out: ReactNode[] = []
  const re = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/g
  let last = 0, m: RegExpExecArray | null, k = 0
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index))
    const tok = m[0]
    if (tok.startsWith('**')) out.push(<b key={k++}>{tok.slice(2, -2)}</b>)
    else if (tok.startsWith('`')) out.push(<span key={k++} className="inline-code">{tok.slice(1, -1)}</span>)
    else if (tok.startsWith('[')) {
      const [, label, href] = /\[([^\]]+)\]\(([^)]+)\)/.exec(tok)!
      out.push(<a key={k++} href={href} className="xbl2">{label}</a>)
    } else out.push(<i key={k++}>{tok.slice(1, -1)}</i>)
    last = m.index + tok.length
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}

export function Markdown({ text }: { text: string }) {
  const blocks: ReactNode[] = []
  text.split('\n').forEach((raw, i) => {
    const line = raw.trimEnd()
    if (!line.trim()) return
    let m: RegExpMatchArray | null
    if ((m = line.match(/^(#{1,3})\s+(.*)/))) {
      const size = ['1.5em', '1.3em', '1.15em'][m[1].length - 1]
      blocks.push(<div key={i} className="blk t-h2"><div className="body h2" style={{ fontSize: size }}>{inline(m[2])}</div></div>)
    } else if ((m = line.match(/^\s*[-*]\s+\[( |x)\]\s+(.*)/i))) {
      blocks.push(<div key={i} className="blk t-todo"><div className="mark"><span className={`tcb ${m[1] !== ' ' ? 'on' : ''}`} style={{ marginTop: 5 }} /></div><div className="body">{inline(m[2])}</div></div>)
    } else if ((m = line.match(/^\s*[-*]\s+(.*)/))) {
      blocks.push(<div key={i} className="blk t-ul"><div className="mark"><span className="bul" /></div><div className="body">{inline(m[1])}</div></div>)
    } else if ((m = line.match(/^\s*(\d+)[.)]\s+(.*)/))) {
      blocks.push(<div key={i} className="blk t-ol"><div className="mark">{m[1]}.</div><div className="body">{inline(m[2])}</div></div>)
    } else if ((m = line.match(/^>\s?(.*)/))) {
      blocks.push(<div key={i} className="blk t-quote"><div className="body">{inline(m[1])}</div></div>)
    } else {
      blocks.push(<div key={i} className="blk t-p"><div className="body">{inline(line)}</div></div>)
    }
  })
  return <>{blocks}</>
}
