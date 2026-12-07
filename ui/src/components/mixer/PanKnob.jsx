import React, { useEffect, useMemo, useRef, useState } from 'react'
import { CREAM, FAINT } from './theme'
import { createRafSend } from './rafSend'

// Rotary knob. Pan is the default use (-1..1, reset to centre); the sends use
// it as a 0..1 level with `resetTo` at unity. `value` is the backend's value;
// the knob keeps its own copy so dragging moves it immediately instead of
// waiting for a config reload. The backend write is coalesced to one per
// frame (see rafSend.js); `onCommit` fires once, with the final value, when
// the gesture ends.
function PanKnob({
  value, onChange, onCommit, size = 30, label = 'Pan',
  min = -1, max = 1, resetTo = 0, title,
}) {
  const span = max - min
  const clamp = (x) => Math.max(min, Math.min(max, x))
  const [local, setLocal] = useState(value ?? resetTo)
  const dragging = useRef(false)
  const send = useMemo(createRafSend, [])
  useEffect(() => { if (!dragging.current) setLocal(value ?? resetTo) }, [value, resetTo])

  const v = clamp(local)
  const angle = ((v - min) / span * 2 - 1) * 135
  const half = size / 2
  const radius = half - 3
  const indicatorX = half + Math.sin((angle * Math.PI) / 180) * (radius - 2)
  const indicatorY = half - Math.cos((angle * Math.PI) / 180) * (radius - 2)

  const apply = (next) => {
    setLocal(next)
    send.queue(() => onChange(next))
  }

  const startDrag = (e) => {
    e.preventDefault()
    e.stopPropagation()
    const startY = e.clientY
    const startVal = v
    let last = v
    dragging.current = true
    const onMove = (ev) => {
      last = clamp(startVal + ((startY - ev.clientY) / 80) * (span / 2))
      apply(last)
    }
    const onUp = () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
      dragging.current = false
      send.flush()
      onCommit?.(last)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  const set = (next) => { apply(next); send.flush(); onCommit?.(next) }

  const onKeyDown = (e) => {
    const dir = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[e.key]
    if (dir === undefined && e.key !== 'Home') return
    e.preventDefault()
    set(e.key === 'Home' ? resetTo : clamp(v + dir * span * 0.025))
  }

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      onMouseDown={startDrag}
      onKeyDown={onKeyDown}
      onDoubleClick={(e) => { e.stopPropagation(); set(resetTo) }}
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={Math.round(v * 100) / 100}
      className="cursor-ns-resize"
    >
      {title && <title>{title(v)}</title>}
      <circle cx={half} cy={half} r={radius} fill="#0d0d0d" stroke={FAINT} strokeWidth="1" />
      <circle cx={half} cy={half} r={radius - 2} fill="#181818" />
      <line
        x1={half} y1={half}
        x2={indicatorX} y2={indicatorY}
        stroke={CREAM}
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      <circle cx={half} cy={half} r="1.5" fill={CREAM} />
    </svg>
  )
}

export { PanKnob }
