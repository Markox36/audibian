import React, { useEffect, useRef } from 'react'
import { ChevronsLeftRight } from 'lucide-react'
import { CREAM, GREEN, RAIL_TEXT, RED, STRIP_BG } from './theme'
import { subscribeBars } from './meterStore'

// A strip reduced to the two things worth watching at a glance: its name and
// its level. Everything else is one click away through the expand button.
// Levels are written straight to the bars by the meter store, as in MeterFader.
function CollapsedStrip({ name, accent, nodeName, onExpand }) {
  const barLRef = useRef(null)
  const barRRef = useRef(null)

  useEffect(
    () => subscribeBars(nodeName, barLRef.current, barRRef.current),
    [nodeName]
  )

  const bar = (ref) => (
    <div className="relative flex-1 min-w-0 rounded-[1px] border border-white/[0.07] bg-black/70 overflow-hidden">
      <div
        ref={ref}
        className="absolute inset-0 origin-bottom will-change-transform"
        style={{
          transform: 'scaleY(0)',
          background: `linear-gradient(to top, ${GREEN} 0%, ${GREEN} 78%, ${RED} 100%)`,
        }}
      />
    </div>
  )

  return (
    <div
      className="grid h-full"
      style={{
        gridRow: 'span 7',
        gridTemplateRows: 'subgrid',
        padding: '4px 3px 6px 3px',
        backgroundColor: STRIP_BG,
        borderRadius: 4,
        border: '1px solid rgba(255, 255, 255, 0.12)',
        borderTop: `2px solid ${accent}`,
        color: CREAM,
        overflow: 'hidden',
      }}
    >
      <button
        onClick={onExpand}
        title={`Expand ${name}`}
        aria-label={`Expand ${name}`}
        className="flex items-center justify-center w-full h-full rounded-sm bg-white/[0.09] border border-white/[0.11] hover:text-white"
        style={{ color: RAIL_TEXT }}
      >
        <ChevronsLeftRight className="w-3 h-3" />
      </button>

      {/* Name and bars share the six remaining rows: one span, no inner grid. */}
      <div className="flex flex-col items-center gap-1 min-h-0 pt-1" style={{ gridRow: 'span 6' }}>
        <div
          className="text-[9px] font-semibold tracking-wider uppercase whitespace-nowrap overflow-hidden shrink-0"
          style={{ writingMode: 'vertical-rl', transform: 'rotate(180deg)', color: CREAM, maxHeight: '35%' }}
          title={name}
        >
          {name}
        </div>
        <div className="flex flex-1 min-h-0 w-full justify-center gap-[2px] px-1 pb-1">
          {bar(barLRef)}
          {bar(barRRef)}
        </div>
      </div>
    </div>
  )
}

export { CollapsedStrip }
