import React, { useState, useEffect, useRef } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { INK, LIVE, MUTED, RED, faderToDb } from './theme'
import { MeterFader } from './MeterFader'
import { subscribeReadout } from './meterStore'
import { PanKnob } from './PanKnob'
import { StripFrame } from './StripShell'


// The master strip always meters the `audibian_master` null-sink.
const MASTER_NODE = 'audibian_master'

const MasterStrip = React.memo(function MasterStrip({
  masterSink, masterMuted, masterPan, sinkNodes,
  faderVal, setFader, onError, onFaderDrag,
}) {
  const [muted, setMuted] = useState(masterMuted)
  useEffect(() => { setMuted(masterMuted) }, [masterMuted])

  // Written directly by the meter store; see meterStore.js.
  const readoutRef = useRef(null)
  useEffect(() => subscribeReadout(MASTER_NODE, readoutRef.current), [])

  const faderTxt = faderToDb(faderVal)

  return (
    <StripFrame editing dragClasses="">
      {/* Row 1 — Title */}
      <div className="flex items-center justify-center h-full w-full rounded-md">
        <span className="text-[11px] font-medium" style={{ color: INK }}>
          Master
        </span>
      </div>

      {/* Row 2 — HW Sink Select */}
      <div className="h-full w-full cell overflow-hidden flex items-center">
        <select
          value={masterSink || ''}
          onChange={e => invoke('set_master_sink', { sinkName: e.target.value || null }).catch(onError)}
          className="w-full h-full text-[10px] font-medium text-center focus:outline-none cursor-pointer bg-transparent border-none appearance-none px-1"
          style={{
            color: INK,
            textAlignLast: 'center',
          }}
        >
          <option value="">—</option>
          {sinkNodes.map(n => (
            <option key={n.id} value={n.name}>{n.nick || n.description || n.app_name || n.name}</option>
          ))}
        </select>
      </div>

      {/* Row 3 — Pan */}
      <div className="w-full h-full flex items-center justify-center cell py-1">
        <PanKnob
          value={masterPan ?? 0}
          label="Pan Master"
          onChange={(p) => invoke('set_master_pan', { pan: p }).catch(onError)}
        />
      </div>

      {/* Row 4 — Volume */}
      <div className="grid grid-cols-2 gap-1 w-full h-full">
        <button
          onDoubleClick={() => {
            setFader('master', 100)
            invoke('set_master_volume', { volume: 1.0 }).catch(onError)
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
          label="Volume Master"
          onChange={v => setFader('master', v)}
          onCommit={v => invoke('set_master_volume', { volume: v / 100 }).catch(onError)}
          onDragState={active => onFaderDrag('master', active)}
          nodeName={MASTER_NODE}
        />
      </div>

      {/* Row 6 — Stereo Label */}
      <div className="flex items-center justify-center h-full w-full cell" style={{ color: MUTED }}>
        <span className="text-[10px] font-medium">stereo</span>
      </div>

      {/* Row 7 — Exclude */}
      <div className="flex items-center justify-center gap-1 w-full h-full">
        <button
          onClick={() => {
            const next = !muted
            setMuted(next)
            invoke('set_master_mute', { muted: next })
              .catch(e => { setMuted(!next); onError(e) })
          }}
          className="w-full h-6 rounded-md text-[11px] font-medium flex items-center justify-center transition-colors"
          style={{
            backgroundColor: muted ? RED : `${LIVE}1f`,
            color: muted ? 'white' : LIVE,
          }}
        >
          {muted ? 'Muted' : 'Live'}
        </button>
      </div>
    </StripFrame>
  )
})

// ---------------------------------------------------------------------------
// Header rail (label column)

export { MasterStrip }
