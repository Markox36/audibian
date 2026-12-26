import React, { useState, useEffect, useRef } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { Settings, X, GripVertical, ChevronsRightLeft } from 'lucide-react'
import { ACCENT, INK, LINE, LIVE, MUTED, autoColor, faderToDb } from './theme'
import { MeterFader } from './MeterFader'
import { subscribeReadout } from './meterStore'
import { PanKnob } from './PanKnob'
import { SendsCell } from './SendsCell'
import { StripFrame } from './StripShell'
import { isFxActive } from './fxParams'


const InputStrip = React.memo(function InputStrip({
  ch, returnChannels, sends, captureNodes,
  faderVal, setFader,
  onRemoveInput, onOpenModal, onCollapse,
  onDragStart, onDragOver, onDragLeave, onDragEnd, onDrop,
  isDragging, isDragOverTarget,
  soloActive, onSoloToggle,
  onMonoToggle, onToggleSend, onSendLevel, onError, onFaderDrag,
  fxSelected, onSelectFx,
}) {
  const accent = ch.color || autoColor(ch.id)
  const faderKey = `in-${ch.id}`
  const [muted, setMuted] = useState(ch.muted)
  useEffect(() => { setMuted(ch.muted) }, [ch.muted])

  // Peak text and clip colour are written straight to this node by the meter
  // store — keeping them out of props is what stops a level change from
  // re-rendering the strip. See meterStore.js.
  const readoutRef = useRef(null)
  useEffect(
    () => subscribeReadout(ch.sink_name, readoutRef.current),
    [ch.sink_name]
  )

  const dragClasses = isDragging
    ? 'opacity-30'
    : isDragOverTarget
    ? '!border-accent'
    : ''

  const faderTxt = faderToDb(faderVal)
  const sourceLabel = (() => {
    if (!ch.source_name) return '—'
    const n = captureNodes.find(n => n.name === ch.source_name)
    return (n?.nick || n?.description || n?.app_name || ch.source_name).slice(0, 10)
  })()

  const toolBtn = 'flex-1 min-w-0 h-full text-[10px] font-medium leading-none rounded-md transition-colors'
  const fxOn = isFxActive(ch.fx)
  // Mono + FX sit on their own line under the name.
  const tools = (
    <div className="flex items-center gap-1 w-full h-5 shrink-0">
      <button
        onClick={() => onMonoToggle(ch.id, !ch.mono)}
        aria-label="Mono input"
        aria-pressed={!!ch.mono}
        className={toolBtn}
        style={{
          backgroundColor: ch.mono ? `${ACCENT}22` : 'transparent',
          color: ch.mono ? ACCENT : MUTED,
          border: `1px solid ${ch.mono ? ACCENT : LINE}`,
        }}
        title={ch.mono ? 'Disable mono input' : 'Enable mono input'}
      >
        Mono
      </button>
      <button
        onClick={() => onSelectFx(ch.id)}
        aria-label={`Efectos de ${ch.name}`}
        aria-pressed={fxSelected}
        className={toolBtn}
        style={{
          backgroundColor: fxSelected ? ACCENT : 'transparent',
          color: fxSelected ? 'white' : fxOn ? ACCENT : MUTED,
          border: `1px solid ${fxSelected || fxOn ? ACCENT : LINE}`,
        }}
        title="Efectos (denoise, gate, EQ, VST3)"
      >
        FX
      </button>
    </div>
  )

  return (
    <StripFrame
      accent={accent}
      dragClasses={dragClasses}
      editing={isDragOverTarget}
      onDragOver={e => onDragOver(e, ch.id, true)}
      onDragLeave={e => onDragLeave(e, ch.id)}
      onDrop={e => onDrop(e, ch.id, true)}
    >
      {/* Row 1 — Channel header: name, config, collapse */}
      <div className="flex flex-col justify-center gap-1 px-1 py-1 h-full w-full rounded-md">
        <div className="flex items-center gap-1 w-full min-w-0 flex-1">
          <div
            draggable
            onDragStart={e => onDragStart(e, ch.id, true)}
            onDragEnd={onDragEnd}
            className="cursor-grab shrink-0"
            style={{ color: accent }}
            title="Drag"
          >
            <GripVertical className="w-3 h-3" />
          </div>
          <input
            defaultValue={ch.name}
            key={ch.name}
            onBlur={e => invoke('update_input_channel_name', { id: ch.id, name: e.target.value }).catch(onError)}
            onMouseDown={e => e.stopPropagation()}
            className="bg-transparent text-xs font-medium px-1 flex-1 min-w-0 focus:outline-none focus:bg-raised rounded-md py-0.5 truncate"
            style={{ color: INK }}
          />
          <button
            onClick={() => onOpenModal({ id: ch.id, isInput: true, name: ch.name, color: accent })}
            className="hidden shrink-0 text-muted hover:text-ink group-hover:block group-focus-within:block"
            title="Config"
          >
            <Settings className="w-3 h-3" />
          </button>
          <button
            onClick={onCollapse}
            className="hidden shrink-0 text-muted hover:text-ink group-hover:block group-focus-within:block"
            title="Collapse"
            aria-label={`Collapse ${ch.name}`}
          >
            <ChevronsRightLeft className="w-3 h-3" />
          </button>
        </div>
        {tools}
      </div>

      {/* Row 2 — Source select */}
      <div className="h-full w-full cell overflow-hidden flex items-center">
        <select
          value={ch.source_name || ''}
          onChange={e => invoke('set_input_source', { id: ch.id, sourceName: e.target.value || null }).catch(onError)}
          className="w-full h-full bg-transparent text-[10px] font-medium text-center focus:outline-none cursor-pointer border-none appearance-none px-1"
          style={{
            color: INK,
            textAlignLast: 'center',
          }}
          title={sourceLabel}
        >
          <option value="">—</option>
          {captureNodes.map(n => (
            <option key={n.id} value={n.name}>{n.nick || n.description || n.app_name || n.name}</option>
          ))}
        </select>
      </div>

      {/* Row 3 — Pan */}
      <div className="w-full h-full flex items-center justify-center cell py-1">
        <PanKnob
          value={ch.pan ?? 0}
          label={`Pan ${ch.name}`}
          onChange={(p) => invoke('set_strip_pan', { id: ch.id, isInput: true, pan: p }).catch(onError)}
        />
      </div>

      {/* Row 4 — Volume readouts */}
      <div className="grid grid-cols-2 gap-1 w-full h-full">
        <button
          onDoubleClick={() => {
            setFader(faderKey, 100)
            invoke('set_strip_volume', { id: ch.id, isInput: true, volume: 1.0 }).catch(onError)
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
          label={`Volume ${ch.name}`}
          onChange={v => setFader(faderKey, v)}
          onCommit={v => invoke('set_strip_volume', { id: ch.id, isInput: true, volume: v / 100 }).catch(onError)}
          onDragState={active => onFaderDrag(faderKey, active)}
          nodeName={ch.sink_name}
        />
      </div>

      {/* Row 6 — Sends */}
      <SendsCell
        stripId={ch.id}
        returnChannels={returnChannels}
        sends={sends}
        onToggleSend={onToggleSend}
        onSendLevel={onSendLevel}
        onError={onError}
      />

      {/* Row 7 — Exclude */}
      <div className="flex items-center justify-center gap-1 w-full h-full">
        <button
          onClick={() => {
            const next = !muted
            setMuted(next)
            invoke('set_strip_mute', { id: ch.id, isInput: true, muted: next })
              .catch(e => { setMuted(!next); onError(e) })
          }}
          className={`key ${muted ? 'key-mute' : ''}`}
          title={muted ? 'Unmute' : 'Mute'}
        >
          M
        </button>
        <button
          onClick={() => onSoloToggle(ch.id, true)}
          className={`key ${soloActive ? 'key-solo' : ''}`}
          title="Solo"
        >
          S
        </button>
        <button
          onClick={() => onRemoveInput(ch.id)}
          className="key hover:!text-danger"
          title="Remove channel"
        >
          <X className="w-3 h-3 mx-auto" />
        </button>
      </div>
    </StripFrame>
  )
})

export { InputStrip }
