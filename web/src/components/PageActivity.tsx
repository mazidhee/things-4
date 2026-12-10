import { useEffect, useState } from 'react'
import { api } from '../lib/api'
import { useWS } from '../lib/context'
import { ago } from '../lib/dates'
import { Face } from './Face'
import { Popover, usePop } from './Popover'

// Who has worked on this page, as faces in the top bar (Notion shows who's been here), and on
// click what each of them wrote: you and your agents, newest first.

interface Edit { who: string; at: string; added: string[]; lines: number; first: boolean }

export function PageActivity({ id }: { id: string }) {
  const { state } = useWS()
  const [data, setData] = useState<{ people: string[]; edits: Edit[] } | null>(null)
  const [anchor, open, close] = usePop()
  const modified = state.pages.find(p => p.id === id)?.modified ?? state.tasks.find(t => t.id === id)?.modified
  useEffect(() => {
    let alive = true
    api<{ people: string[]; edits: Edit[] }>('GET', `/pages/${id}/activity`).then(d => { if (alive) setData(d) }, () => { if (alive) setData(null) })
    return () => { alive = false }
  }, [id, modified])
  if (!data?.people.length) return null
  const faces = data.people.slice(0, 4)
  return (
    <>
      <button className="xpa" title={`Worked on by ${data.people.join(', ')}`} onClick={e => open(e.currentTarget)}>
        {faces.map((w, i) => <span key={w} className="f" style={{ zIndex: 10 - i }}><Face who={w} size="s" /></span>)}
        {data.people.length > 4 && <span className="more">+{data.people.length - 4}</span>}
      </button>
      {anchor && (
        <Popover anchor={anchor} onClose={close} width={360}>
          <div className="ph">Page activity</div>
          <div className="xpa-list">
            {data.edits.map((e, i) => (
              <div key={i} className="xpa-row">
                <Face who={e.who} size="m" />
                <div className="b">
                  <div className="l1"><b>{e.who}</b> {e.first ? 'created the page' : e.lines ? `added ${e.lines} line${e.lines === 1 ? '' : 's'}` : 'edited'}<span className="when">{ago(e.at)}</span></div>
                  {e.added.map((line, j) => <div key={j} className="q">{line.length > 140 ? line.slice(0, 140) + '…' : line}</div>)}
                </div>
              </div>
            ))}
          </div>
        </Popover>
      )}
    </>
  )
}
