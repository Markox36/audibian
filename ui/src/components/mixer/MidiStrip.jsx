import React, { useState, useEffect, useRef } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { X, Sparkles, ChevronsRightLeft } from 'lucide-react'
import { INK, LIVE, MUTED, autoColor, faderToDb } from './theme'
import { MeterFader } from './MeterFader'
import { subscribeReadout } from './meterStore'
import { PanKnob } from './PanKnob'
import { SendsCell } from './SendsCell'
import { StripFrame } from './StripShell'


// MIDI/plugin channel strip. Same shape as InputStrip minus the source
// select (has Sends to return channels, same as an input strip) plus a
// clickable plugin badge that opens the shared device footer at the bottom
// of the Mixer — same interaction as clicking a track in Ableton Live's
// Session/Arrangement view to show its device chain below.
const MidiStrip = React.memo(function MidiStrip({
  ch, returnChannels, sends, loaded, selected, onSelect, onToggleSend, onSendLevel,
  faderVal, setFader,
  onRemove, onCollapse,
  soloActive, onSoloToggle, onError, onFaderDrag,
}) {
  const accent = ch.color || autoColor(ch.id + 90)
  const faderKey = `midi-${ch.id}`
  const [muted, setMuted] = useState(ch.muted)
  useEffect(() => { setMuted(ch.muted) }, [ch.muted])

  // Written directly by the meter store; see meterStore.js.
  const readoutRef = useRef(null)
  useEffect(
    () => subscribeReadout(ch.sink_name, readoutRef.current),
    [ch.sink_name]
  )

  const plugin = ch.plugins?.[0]
  const faderTxt = faderToDb(faderVal)

  return (
    <StripFrame accent={accent} editing={selected} dragClasses="">
      {/* Row 1 — name */}
      {/* Plain container: it holds the name <input>, which cannot live inside
          a <button>. Selecting the channel is the plugin badge below. */}
      <div className="flex items-center gap-1 px-1 h-full w-full rounded-md">
        <input
          defaultValue={ch.name}
          key={ch.name}
          onBlur={e => invoke('midi_channel_rename', { id: ch.id, name: e.target.value }).catch(onError)}
          onMouseDown={e => e.stopPropagation()}
          onClick={e => e.stopPropagation()}
          className="bg-transparent text-xs font-medium px-1 flex-1 min-w-0 focus:outline-none focus:bg-raised rounded-md py-0.5 truncate"
          style={{ color: INK }}
        />
        <button
          onClick={onCollapse}
          className="hidden shrink-0 text-muted hover:text-ink group-hover:block group-focus-within:block"
          title="Collapse"
          aria-label={`Collapse ${ch.name}`}
        >
          <ChevronsRightLeft className="w-3 h-3" />
        </button>
      </div>

      {/* Row 2 — Plugin badge + load state, click opens the device footer */}
      <button
        onClick={onSelect}
        className="flex items-center justify-between gap-1 h-full w-full px-1 cell transition-colors hover:bg-white/[0.08]"
        title={plugin ? plugin.name : 'Add a plugin'}
      >
        <span className="flex items-center gap-1 min-w-0">
          <Sparkles className="w-3 h-3 shrink-0" style={{ color: plugin ? accent : MUTED }} />
          <span
            className="text-[10px] font-medium truncate"
            style={{ color: plugin ? INK : MUTED }}
          >
            {plugin ? plugin.name : 'Add Plugin'}
          </span>
        </span>
        <span
          className="text-[10px] font-medium shrink-0"
          style={{ color: loaded ? LIVE : MUTED }}
        >
          {loaded ? '● Live' : plugin ? '○ Idle' : '—'}
        </span>
      </button>

      {/* Row 3 — Pan */}
      <div className="w-full h-full flex items-center justify-center cell py-1">
        <PanKnob
          value={ch.pan ?? 0}
          label={`Pan ${ch.name}`}
          onChange={(p) => invoke('midi_channel_set_pan', { id: ch.id, pan: p }).catch(onError)}
        />
      </div>

      {/* Row 4 — Volume readouts */}
      <div className="grid grid-cols-2 gap-1 w-full h-full">
        <button
          onDoubleClick={() => {
            setFader(faderKey, 100)
            invoke('midi_channel_set_volume', { id: ch.id, volume: 1.0 }).catch(onError)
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
          onCommit={v => invoke('midi_channel_set_volume', { id: ch.id, volume: v / 100 }).catch(onError)}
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
            invoke('midi_channel_set_mute', { id: ch.id, muted: next })
              .catch(e => { setMuted(!next); onError(e) })
          }}
          className={`key ${muted ? 'key-mute' : ''}`}
        >
          M
        </button>
        <button
          onClick={() => onSoloToggle(ch.id)}
          className={`key ${soloActive ? 'key-solo' : ''}`}
        >
          S
        </button>
        <button
          onClick={() => onRemove(ch.id)}
          className="key hover:!text-danger"
        >
          <X className="w-3 h-3 mx-auto" />
        </button>
      </div>
    </StripFrame>
  )
})

export { MidiStrip }
