import React, { useEffect, useRef } from 'react'
import { ChevronsLeftRight } from 'lucide-react'
import { MeterBar } from './MeterFader'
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

  return (
    <div
      className="grid h-full overflow-hidden rounded-lg border border-line bg-panel px-1 py-1.5"
      style={{ gridRow: 'span 7', gridTemplateRows: 'subgrid' }}
    >
      <button
        onClick={onExpand}
        title={`Expand ${name}`}
        aria-label={`Expand ${name}`}
        className="flex h-full w-full items-center justify-center rounded-md hover:bg-raised"
        style={{ color: accent }}
      >
        <ChevronsLeftRight className="w-3 h-3" />
      </button>

      {/* Name and bars share the six remaining rows: one span, no inner grid. */}
      <div className="flex flex-col items-center gap-1.5 min-h-0 pt-1" style={{ gridRow: 'span 6' }}>
        <div
          className="shrink-0 overflow-hidden whitespace-nowrap text-xs font-medium text-ink"
          style={{ writingMode: 'vertical-rl', transform: 'rotate(180deg)', maxHeight: '35%' }}
          title={name}
        >
          {name}
        </div>
        <div className="flex flex-1 min-h-0 w-full justify-center gap-[2px] px-1 pb-1">
          <MeterBar ref={barLRef} />
          <MeterBar ref={barRRef} />
        </div>
      </div>
    </div>
  )
}

export { CollapsedStrip }
