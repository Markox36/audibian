import React from 'react'
import { RAIL_WIDTH } from './theme'


function HeaderRail() {
  const cells = ['Channel', 'Source', 'Pan', 'Volume', 'Fader', 'Sends', 'Exclude']
  return (
    <div
      className="grid h-full select-none pointer-events-none py-[7px]"
      style={{
        gridRow: 'span 7',
        gridTemplateRows: 'subgrid',
        minWidth: RAIL_WIDTH,
      }}
    >
      {cells.map(c => (
        <div key={c} className="flex h-full items-center justify-end pr-2 text-[11px] text-muted">
          {c}
        </div>
      ))}
    </div>
  )
}

export { HeaderRail }
