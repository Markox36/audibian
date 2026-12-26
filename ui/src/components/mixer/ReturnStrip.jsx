import React, { useState, useEffect, useRef } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { Settings, X, GripVertical, ChevronsRightLeft } from 'lucide-react'
import { INK, LIVE, autoColor, faderToDb } from './theme'
import { MeterFader } from './MeterFader'
import { subscribeReadout } from './meterStore'
import { PanKnob } from './PanKnob'
import { CellLabel, StripFrame } from './StripShell'


const ReturnStrip = React.memo(function ReturnStrip({
  ret,
  faderVal, setFader,
  onRemoveReturn, onOpenModal, onCollapse,
  onDragStart, onDragOver, onDragLeave, onDragEnd, onDrop,
  isDragging, isDragOverTarget,
  soloActive, onSoloToggle,
  letter, onError, onFaderDrag,
}) {
  const accent = ret.color || autoColor(ret.id + 180)
  const faderKey = `ret-${ret.id}`
  const [muted, setMuted] = useState(ret.muted)
  useEffect(() => { setMuted(ret.muted) }, [ret.muted])

  // Written directly by the meter store; see meterStore.js.
  const readoutRef = useRef(null)
  useEffect(
    () => subscribeReadout(ret.sink_name, readoutRef.current),
    [ret.sink_name]
  )

  const dragClasses = isDragging ? 'opacity-30' : isDragOverTarget ? '!border-accent' : ''
  const faderTxt = faderToDb(faderVal)

  return (
    <StripFrame
      accent={accent}
      dragClasses={dragClasses}
      editing={isDragOverTarget}
      onDragOver={e => onDragOver(e, ret.id, false)}
      onDragLeave={e => onDragLeave(e, ret.id)}
      onDrop={e => onDrop(e, ret.id, false)}
    >
      {/* Row 1 — name */}
      <div className="flex items-center gap-1 px-1 h-full w-full rounded-md">
        <div
          draggable
          onDragStart={e => onDragStart(e, ret.id, false)}
          onDragEnd={onDragEnd}
          className="cursor-grab shrink-0"
          style={{ color: accent }}
        >
          <GripVertical className="w-3 h-3" />
        </div>
        <input
          defaultValue={ret.name}
          key={ret.name}
          onBlur={e => invoke('update_return_channel_name', { id: ret.id, name: e.target.value }).catch(onError)}
          onMouseDown={e => e.stopPropagation()}
          className="bg-transparent text-xs font-medium px-1 flex-1 min-w-0 focus:outline-none focus:bg-raised rounded-md py-0.5 truncate"
          style={{ color: INK }}
        />
        <button
          onClick={() => onOpenModal({ id: ret.id, isInput: false, name: ret.name, color: accent })}
          className="hidden shrink-0 text-muted hover:text-ink group-hover:block group-focus-within:block"
        >
          <Settings className="w-3 h-3" />
        </button>
        <button
          onClick={onCollapse}
          className="hidden shrink-0 text-muted hover:text-ink group-hover:block group-focus-within:block"
          title="Collapse"
          aria-label={`Collapse ${ret.name}`}
        >
          <ChevronsRightLeft className="w-3 h-3" />
        </button>
      </div>

      {/* Row 2 — Output (BUS label) */}
      <div className="h-full w-full">
        <CellLabel>Bus</CellLabel>
      </div>

      {/* Row 3 — Pan */}
      <div className="w-full h-full flex items-center justify-center cell py-1">
        <PanKnob
          value={ret.pan ?? 0}
          label={`Pan ${ret.name}`}
          onChange={(p) => invoke('set_strip_pan', { id: ret.id, isInput: false, pan: p }).catch(onError)}
        />
      </div>

      {/* Row 4 — Volume */}
      <div className="grid grid-cols-2 gap-1 w-full h-full">
        <button
          onDoubleClick={() => {
            setFader(faderKey, 100)
            invoke('set_strip_volume', { id: ret.id, isInput: false, volume: 1.0 }).catch(onError)
          }}
          className="text-[10px] font-mono text-center flex items-center justify-center cell cursor-pointer tabular-nums hover:bg-white/[0.08] transition-colors"
          style={{ color: INK }}
          title="Volume — double-click to reset"
        >
          {faderTxt}
        </button>
        <div
          ref={readoutRef}
          className="text-[10px] font-mono text-center flex items-center justify-center cell tabular-nums"
          style={{ color: LIVE }}
          title="Peak (L+R max)"
        >
          -inf
        </div>
      </div>

      {/* Row 5 — Meter */}
      <div className="h-full w-full min-h-0 relative">
        <MeterFader
          value={faderVal}
          label={`Volume ${ret.name}`}
          onChange={v => setFader(faderKey, v)}
          onCommit={v => invoke('set_strip_volume', { id: ret.id, isInput: false, volume: v / 100 }).catch(onError)}
          onDragState={active => onFaderDrag(faderKey, active)}
          nodeName={ret.sink_name}
        />
      </div>

      {/* Row 6 — Sends placeholder (letter) */}
      <div
        className="flex items-center justify-center h-full w-full text-[11px] font-medium cell"
        style={{ color: accent }}
      >
        {letter}
      </div>

      {/* Row 7 — Exclude */}
      <div className="flex items-center justify-center gap-1 w-full h-full">
        <button
          onClick={() => {
            const next = !muted
            setMuted(next)
            invoke('set_strip_mute', { id: ret.id, isInput: false, muted: next })
              .catch(e => { setMuted(!next); onError(e) })
          }}
          className={`key ${muted ? 'key-mute' : ''}`}
        >
          M
        </button>
        <button
          onClick={() => onSoloToggle(ret.id, false)}
          className={`key ${soloActive ? 'key-solo' : ''}`}
        >
          S
        </button>
        <button
          onClick={() => onRemoveReturn(ret.id)}
          className="key hover:!text-danger"
        >
          <X className="w-3 h-3 mx-auto" />
        </button>
      </div>
    </StripFrame>
  )
})

// ---------------------------------------------------------------------------
// Master strip

export { ReturnStrip }
