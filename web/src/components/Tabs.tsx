import { useWS } from '../lib/context'
import { crumbsFor } from './TopBar'
import { IconGlyph } from './IconPicker'
import { Icon } from './Icon'

/** Tabs along the top, as in Notion's desktop app: icon, title, ×, and + for a new one. */
export function TabStrip({ tabs, at, onSwitch, onClose, onNew }: { tabs: string[]; at: number; onSwitch: (i: number) => void; onClose: (i: number) => void; onNew: () => void }) {
  const { state } = useWS()
  return (
    <div className="xtabs" role="tablist">
      {tabs.map((p, i) => {
        const crumbs = crumbsFor(p, state)
        const last = crumbs[crumbs.length - 1]
        return (
          <div key={i} role="tab" aria-selected={i === at} className={`xtab ${i === at ? 'on' : ''}`} title={last?.label}
            onMouseDown={e => { if (e.button === 1) { e.preventDefault(); onClose(i) } }} onClick={() => onSwitch(i)}>
            <span className="ic">{last?.svg ? <Icon name={last.svg} size={14} /> : last?.icon ? <IconGlyph icon={last.icon} size={14} /> : <Icon name="doc" size={14} />}</span>
            <span className="t">{last?.label ?? 'Home'}</span>
            {tabs.length > 1 && <button className="x" title="Close tab (⌘W)" onClick={e => { e.stopPropagation(); onClose(i) }}><Icon name="close" size={10} /></button>}
          </div>
        )
      })}
      <button className="xtab-new" title="New tab (⌘T)" onClick={onNew}><Icon name="plus" size={14} /></button>
    </div>
  )
}
