import React, { forwardRef, useEffect, useMemo, useRef } from 'react'
import { DB_TICKS, LINE, METER_BG, MUTED } from './theme'
import { subscribeBars } from './meterStore'
import { createRafSend } from './rafSend'

// Volume fader and level meters, side by side.
//
// Layout, left to right: the dB scale, the stereo meter bars, then the fader
// in its own lane. The fader cap used to be a full-width pill floating over
// the meters, which cut the level bars in half at whatever volume was set;
// keeping the lanes parallel means neither obscures the other.
//
//   ┌────┬─────┬──────┐
//   │ 0  │ █ █ │  ▓▓▓ │   dB ticks · meters L/R · fader cap
//   │ 12 │ █ █ │   │  │
//   └────┴─────┴──────┘

const FADER_MIN = 0
// Every strip's backend command (`set_strip_volume`, `midi_channel_set_volume`,
// `set_master_volume`) clamps the fader to [0.0, 4.0] and pushes it straight to
// `pactl set-sink-volume <fader*100>%`. The UI used to cap requests at 150 (only
// +10.6dB of real boost, see theme.js `faderToDb`), silently leaving most of that
// backend range unreachable — the actual blocker for a quiet VST instrument on a
// MIDI channel, whose output level nothing else in the chain compensates for.
// 400 matches the backend ceiling exactly (fader = value/100 = 4.0 at the top).
const FADER_MAX = 400
const FADER_UNITY = 100

// Cap height, and the travel padding that keeps it inside the slot at either end.
const CAP_H = 16
const TRAVEL_PAD = 4

// One meter bar. The colours are painted once and stay put; `ref` is the unlit
// part over them, which the meter store scales from its top edge. `transform`
// avoids a layout pass for every bar on every frame.
const MeterBar = forwardRef(function MeterBar(_, ref) {
  return (
    <div className="relative flex-1 min-w-0 max-w-[12px]" style={{ background: METER_BG }}>
      <div ref={ref} className="absolute inset-0 origin-top will-change-transform bg-pane" style={{ transform: 'scaleY(1)' }} />
    </div>
  )
})

// `nodeName` is the PipeWire sink the bars follow. Levels are NOT props: the
// meter store writes the two bar elements directly, so a level change costs
// two style writes instead of a React render of this strip. See meterStore.js.
// `onChange` updates the on-screen value on every move; `onCommit` is the
// backend write and is coalesced to one per frame (see rafSend.js).
function MeterFader({ value, onChange, onCommit, onDragState, nodeName, label = 'Volume' }) {
  const containerRef = useRef(null)
  const barLRef = useRef(null)
  const barRRef = useRef(null)
  const send = useMemo(createRafSend, [])

  useEffect(
    () => subscribeBars(nodeName, barLRef.current, barRRef.current),
    [nodeName]
  )

  const pct = Math.min(1, Math.max(0, (value - FADER_MIN) / (FADER_MAX - FADER_MIN)))
  const unityPct = (FADER_UNITY - FADER_MIN) / (FADER_MAX - FADER_MIN)

  const apply = (next) => {
    onChange(next)
    send.queue(() => onCommit(next))
  }

  const startDrag = (e) => {
    e.preventDefault()
    const cont = containerRef.current
    if (!cont) return
    const rect = cont.getBoundingClientRect()
    const startY = e.clientY
    const startVal = value
    onDragState?.(true)
    const onMove = (ev) => {
      const dy = startY - ev.clientY
      apply(Math.max(FADER_MIN, Math.min(FADER_MAX, startVal + (dy / rect.height) * FADER_MAX)))
    }
    const onUp = () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
      send.flush()
      onDragState?.(false)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  const onKeyDown = (e) => {
    const step = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: 10, PageDown: -10 }[e.key]
    if (step === undefined && e.key !== 'Home') return
    e.preventDefault()
    if (e.key === 'Home') apply(FADER_UNITY)
    else apply(Math.max(FADER_MIN, Math.min(FADER_MAX, value + step)))
  }

  return (
    <div
      ref={containerRef}
      onMouseDown={startDrag}
      onKeyDown={onKeyDown}
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={FADER_MIN}
      aria-valuemax={FADER_MAX}
      aria-valuenow={Math.round(value)}
      className="relative flex h-full w-full select-none cursor-ns-resize gap-1 cell px-1 py-1.5"
      style={{ minHeight: 0 }}
    >
      {/* dB scale */}
      <div
        className="flex w-3.5 shrink-0 flex-col justify-between items-start text-[8px] font-mono leading-none"
        style={{ color: MUTED }}
      >
        {DB_TICKS.map(t => (
          <span key={t} className="tabular-nums">{t}</span>
        ))}
      </div>

      {/* Stereo meters */}
      <div className="flex flex-1 min-w-0 justify-center gap-[3px]">
        <MeterBar ref={barLRef} />
        <MeterBar ref={barRRef} />
      </div>

      {/* Fader lane */}
      <div className="relative w-[21px] shrink-0">
        {/* Routed slot the cap rides in */}
        <div
          className="absolute inset-y-0 left-1/2 w-[3px] -translate-x-1/2 rounded-full"
          style={{ backgroundColor: LINE }}
        />
        {/* Unity mark, level with the cap's grip line at 0 dB */}
        <div
          className="absolute left-0 right-0 h-px"
          style={{ bottom: `calc(${TRAVEL_PAD + CAP_H / 2}px + ${unityPct} * (100% - ${CAP_H + TRAVEL_PAD}px))`, backgroundColor: MUTED, opacity: 0.5 }}
        />
        {/* Cap */}
        <div
          className="pointer-events-none absolute left-0 right-0"
          style={{ bottom: `calc(${TRAVEL_PAD}px + ${pct} * (100% - ${CAP_H + TRAVEL_PAD}px))` }}
        >
          <div
            className="relative w-full rounded-[5px] border border-white/20 shadow-md"
            style={{ height: CAP_H, background: 'linear-gradient(#5a5c63, #35363c)' }}
          >
            {/* Grip line at the exact level */}
            <div className="absolute inset-x-1 top-1/2 h-px -translate-y-1/2 bg-ink" />
          </div>
        </div>
      </div>
    </div>
  )
}

export { MeterBar, MeterFader }
