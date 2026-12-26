import React, { useState } from 'react'
import { Grid3x3, Layers, Music, PanelLeft, Settings, SlidersVertical } from 'lucide-react'
import logo from '../logo.png'
import Status from './Status'

const TABS = [
  { id: 'matrix', label: 'Matrix', Icon: Grid3x3 },
  { id: 'mixer', label: 'Mixer', Icon: SlidersVertical },
  { id: 'soundboard', label: 'Soundboard', Icon: Music },
  { id: 'profiles', label: 'Perfiles', Icon: Layers },
  { id: 'settings', label: 'Ajustes', Icon: Settings },
]
export const TAB_IDS = TABS.map(t => t.id)

const FOLDED_KEY = 'audibian.sidebarFolded'

export default function Sidebar({ activeTab, onSelect, graph, pwConnected }) {
  // Folded, it leaves its width to the mixer strips.
  const [folded, setFolded] = useState(() => localStorage.getItem(FOLDED_KEY) === '1')
  const toggle = () => {
    localStorage.setItem(FOLDED_KEY, folded ? '0' : '1')
    setFolded(!folded)
  }

  return (
    <aside className={`flex shrink-0 flex-col gap-3 py-1 ${folded ? 'w-[38px]' : 'w-48'}`}>
      <div className="flex h-9 shrink-0 items-center gap-2 pl-[5px]">
        {!folded && (
          <>
            <img src={logo} alt="" className="h-7 w-7" />
            <span className="text-sm font-medium text-ink">Audibian</span>
          </>
        )}
        <button
          onClick={toggle}
          aria-expanded={!folded}
          aria-label={folded ? 'Mostrar barra lateral' : 'Plegar barra lateral'}
          title={folded ? 'Mostrar barra lateral' : 'Plegar barra lateral'}
          className={`icon-btn ${folded ? '' : 'ml-auto mr-1'}`}
        >
          <PanelLeft className="h-4 w-4" />
        </button>
      </div>

      <nav aria-label="Secciones" className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto">
        {TABS.map(({ id, label, Icon }) => {
          const active = activeTab === id
          return (
            <button
              key={id}
              onClick={() => onSelect(id)}
              aria-current={active ? 'page' : undefined}
              aria-label={label}
              title={folded ? label : undefined}
              className={`nav-item ${active ? 'glass' : ''}`}
            >
              <span className={`tile ${active ? 'shine' : 'glass'}`}><Icon className="h-3.5 w-3.5" /></span>
              {!folded && label}
            </button>
          )
        })}
      </nav>

      <Status graph={graph} pwConnected={pwConnected} folded={folded} />
    </aside>
  )
}
