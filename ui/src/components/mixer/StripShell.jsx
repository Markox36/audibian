import React from 'react'


function StripFrame({ children, dragClasses, onDragOver, onDragLeave, onDrop, editing }) {
  return (
    <div
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      className={`group grid h-full w-full min-w-0 overflow-hidden rounded-lg border bg-panel p-1.5 text-ink transition-colors duration-200 ${editing ? 'border-line-strong' : 'border-line'} ${dragClasses}`}
      style={{
        gridRow: 'span 7',
        gridTemplateRows: 'subgrid',
        // `minmax(0, 1fr)`, not `1fr`: grid items default to `min-width: auto`,
        // so the meter row's dB rail imposed a min-content width wider than the
        // strip. That widened the column for every row, and `overflow: hidden`
        // then clipped the right-hand side — the solo button vanished and the
        // controls looked shifted. minmax(0, …) lets the column shrink.
        gridTemplateColumns: 'minmax(0, 1fr)',
      }}
    >
      {children}
    </div>
  )
}

function CellLabel({ children }) {
  return (
    <div className="cell flex h-full w-full items-center justify-center truncate px-1 text-[11px] leading-none text-muted">
      {children}
    </div>
  )
}

export { StripFrame, CellLabel }
