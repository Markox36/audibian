import React, { useState, useEffect, useRef, useCallback } from 'react'

export const DEFAULT_BANDS = [
  { filter_type: 'LowShelf',  frequency: 80,    gain_db: 0, q: 0.707, enabled: true },
  { filter_type: 'Peak',      frequency: 250,   gain_db: 0, q: 1.0,   enabled: true },
  { filter_type: 'Peak',      frequency: 1000,  gain_db: 0, q: 1.0,   enabled: true },
  { filter_type: 'Peak',      frequency: 4000,  gain_db: 0, q: 1.0,   enabled: true },
  { filter_type: 'HighShelf', frequency: 12000, gain_db: 0, q: 0.707, enabled: true },
]

export const FILTER_TYPES = ['LowShelf', 'Peak', 'HighShelf', 'LowPass', 'HighPass', 'Notch']
export const GAIN_TYPES = ['LowShelf', 'Peak', 'HighShelf']
export const Q_MIN = 0.1
export const Q_MAX = 10

const withGains = (gains) => DEFAULT_BANDS.map((b, i) => ({ ...b, gain_db: gains[i] }))
export const PRESETS = {
  Plano: DEFAULT_BANDS,
  Voz: withGains([-4, -2, 3, 4, -1]),
  'Graves+': withGains([6, 3, 0, 0, 1]),
}

function biquadMagnitudeDb(band, f, fs) {
  if (!band.enabled) return 0
  const { filter_type, frequency, gain_db, q } = band
  const f0 = Math.max(20, Math.min(frequency, fs / 2 - 1))
  const qv = Math.max(0.1, q)
  const gdb = Math.max(-24, Math.min(gain_db, 24))
  const w0 = 2 * Math.PI * f0 / fs
  const cosW0 = Math.cos(w0)
  const sinW0 = Math.sin(w0)
  const alpha = sinW0 / (2 * qv)
  const A = Math.pow(10, gdb / 40)

  let b0, b1, b2, a0, a1, a2
  if (filter_type === 'Peak') {
    b0 = 1 + alpha * A; b1 = -2 * cosW0; b2 = 1 - alpha * A
    a0 = 1 + alpha / A; a1 = -2 * cosW0; a2 = 1 - alpha / A
  } else if (filter_type === 'LowShelf') {
    const sqA = Math.sqrt(A)
    b0 = A * ((A + 1) - (A - 1) * cosW0 + 2 * sqA * alpha)
    b1 = 2 * A * ((A - 1) - (A + 1) * cosW0)
    b2 = A * ((A + 1) - (A - 1) * cosW0 - 2 * sqA * alpha)
    a0 = (A + 1) + (A - 1) * cosW0 + 2 * sqA * alpha
    a1 = -2 * ((A - 1) + (A + 1) * cosW0)
    a2 = (A + 1) + (A - 1) * cosW0 - 2 * sqA * alpha
  } else if (filter_type === 'HighShelf') {
    const sqA = Math.sqrt(A)
    b0 = A * ((A + 1) + (A - 1) * cosW0 + 2 * sqA * alpha)
    b1 = -2 * A * ((A - 1) + (A + 1) * cosW0)
    b2 = A * ((A + 1) + (A - 1) * cosW0 - 2 * sqA * alpha)
    a0 = (A + 1) - (A - 1) * cosW0 + 2 * sqA * alpha
    a1 = 2 * ((A - 1) - (A + 1) * cosW0)
    a2 = (A + 1) - (A - 1) * cosW0 - 2 * sqA * alpha
  } else if (filter_type === 'LowPass') {
    b0 = (1 - cosW0) / 2; b1 = 1 - cosW0; b2 = b0
    a0 = 1 + alpha; a1 = -2 * cosW0; a2 = 1 - alpha
  } else if (filter_type === 'HighPass') {
    b0 = (1 + cosW0) / 2; b1 = -(1 + cosW0); b2 = b0
    a0 = 1 + alpha; a1 = -2 * cosW0; a2 = 1 - alpha
  } else if (filter_type === 'Notch') {
    b0 = 1; b1 = -2 * cosW0; b2 = 1
    a0 = 1 + alpha; a1 = -2 * cosW0; a2 = 1 - alpha
  } else {
    return 0
  }

  const nb0 = b0 / a0, nb1 = b1 / a0, nb2 = b2 / a0
  const na1 = a1 / a0, na2 = a2 / a0
  const w = 2 * Math.PI * f / fs
  const numRe = nb0 + nb1 * Math.cos(w) + nb2 * Math.cos(2 * w)
  const numIm = -nb1 * Math.sin(w) - nb2 * Math.sin(2 * w)
  const denRe = 1 + na1 * Math.cos(w) + na2 * Math.cos(2 * w)
  const denIm = -na1 * Math.sin(w) - na2 * Math.sin(2 * w)
  const numMag2 = numRe * numRe + numIm * numIm
  const denMag2 = denRe * denRe + denIm * denIm
  if (denMag2 < 1e-30) return 0
  return 10 * Math.log10(numMag2 / denMag2)
}

function combinedMagnitudeDb(bands, f, fs) {
  return bands.reduce((sum, b) => sum + biquadMagnitudeDb(b, f, fs), 0)
}

export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))

// Plot geometry shared by the canvas drawing and the node overlay.
const PLOT_H = 120
const dbToY = (db) => PLOT_H / 2 - (db / 24) * (PLOT_H / 2 - 8)
const yToDb = (y) => ((PLOT_H / 2 - y) / (PLOT_H / 2 - 8)) * 24
const freqToFrac = (f) => Math.log10(f / 20) / Math.log10(20000 / 20)
const fracToFreq = (x) => 20 * Math.pow(20000 / 20, x)

export function EqCurve({ bands, selected, onSelect, onPatch, onQ }) {
  const canvasRef = useRef(null)
  const boxRef = useRef(null)
  const fs = 48000

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    const W = canvas.width
    const H = canvas.height
    ctx.clearRect(0, 0, W, H)

    // Deep dark background
    ctx.fillStyle = '#101013'
    ctx.fillRect(0, 0, W, H)

    // Grid lines (dB)
    ctx.strokeStyle = '#2a2a2a'
    ctx.lineWidth = 1
    for (let db = -24; db <= 24; db += 6) {
      const y = dbToY(db)
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke()
      if (db !== 0) {
        ctx.fillStyle = '#4b5563'
        ctx.font = '8px monospace'
        ctx.fillText(`${db > 0 ? '+' : ''}${db} dB`, 4, y - 3)
      }
    }

    // Frequency grid (20, 50, 100, 200, 500, 1k, 2k, 5k, 10k, 20k)
    const freqMarks = [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000]
    freqMarks.forEach(freq => {
      const x = freqToFrac(freq) * W
      ctx.strokeStyle = '#2a2a2a'
      ctx.lineWidth = 1
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke()
      const label = freq >= 1000 ? `${freq / 1000}kHz` : `${freq}Hz`
      ctx.fillStyle = '#4b5563'
      ctx.font = '8px monospace'
      ctx.fillText(label, x + 2, H - 4)
    })

    // Zero dB line
    ctx.strokeStyle = '#333333'
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.moveTo(0, H / 2)
    ctx.lineTo(W, H / 2)
    ctx.stroke()

    // One pass over the curve, reused by the fill and the stroke: each sample
    // runs 5 biquads, so computing it twice doubled the cost of every slider
    // tick.
    const ys = new Float32Array(W)
    for (let x = 0; x < W; x++) {
      const f = fracToFreq(x / W)
      ys[x] = dbToY(combinedMagnitudeDb(bands, f, fs))
    }

    // Fill under curve
    ctx.beginPath()
    for (let x = 0; x < W; x++) {
      if (x === 0) ctx.moveTo(x, ys[x])
      else ctx.lineTo(x, ys[x])
    }
    ctx.lineTo(W, H / 2)
    ctx.lineTo(0, H / 2)
    ctx.closePath()
    ctx.fillStyle = 'rgba(69, 217, 154, 0.08)'
    ctx.fill()

    // Curve line
    ctx.strokeStyle = '#45d99a'
    ctx.lineWidth = 2
    ctx.beginPath()
    for (let x = 0; x < W; x++) {
      if (x === 0) ctx.moveTo(x, ys[x])
      else ctx.lineTo(x, ys[x])
    }
    ctx.stroke()
  }, [bands])

  // React wheel listeners are passive, so preventing page scroll needs a native one.
  useEffect(() => {
    const box = boxRef.current
    if (!box) return
    const onWheel = (e) => {
      const node = e.target.closest?.('[data-band]')
      if (!node || !Number.isFinite(e.deltaY) || e.deltaY === 0) return
      e.preventDefault()
      onQ(Number(node.dataset.band), e.deltaY < 0 ? 1.1 : 1 / 1.1)
    }
    box.addEventListener('wheel', onWheel, { passive: false })
    return () => box.removeEventListener('wheel', onWheel)
  }, [onQ])

  const drag = (e, idx, hasGain) => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
    const r = boxRef.current.getBoundingClientRect()
    if (!(r.width > 0 && r.height > 0)) return
    const fx = clamp((e.clientX - r.left) / r.width, 0, 1)
    const patch = { frequency: Math.round(fracToFreq(fx)) }
    if (hasGain) {
      const y = clamp((e.clientY - r.top) / r.height, 0, 1) * PLOT_H
      patch.gain_db = clamp(Math.round(yToDb(y) * 2) / 2, -24, 24)
    }
    onPatch(idx, patch)
  }

  const onKeyDown = (e, idx, band, hasGain) => {
    const big = e.shiftKey
    let patch = null
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      const oct = (big ? 1 / 3 : 1 / 12) * (e.key === 'ArrowRight' ? 1 : -1)
      patch = { frequency: clamp(Math.round(band.frequency * Math.pow(2, oct)), 20, 20000) }
    } else if (hasGain && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      const step = (big ? 3 : 0.5) * (e.key === 'ArrowUp' ? 1 : -1)
      patch = { gain_db: clamp(band.gain_db + step, -24, 24) }
    }
    if (!patch) return
    e.preventDefault()
    onPatch(idx, patch)
  }

  return (
    <div ref={boxRef} className="relative w-full border border-white/[0.08] bg-[#101013] rounded-lg my-3">
      <canvas ref={canvasRef} width={900} height={PLOT_H} className="w-full h-32 block rounded-lg" />
      {bands.map((band, idx) => {
        if (!band.enabled || !Number.isFinite(band.frequency) || !Number.isFinite(band.gain_db)) return null
        const hasGain = GAIN_TYPES.includes(band.filter_type)
        const left = clamp(freqToFrac(band.frequency), 0, 1) * 100
        const top = (dbToY(hasGain ? clamp(band.gain_db, -24, 24) : 0) / PLOT_H) * 100
        const sel = selected === idx
        return (
          <div
            key={idx}
            data-band={idx}
            role="slider"
            tabIndex={0}
            aria-label={`Banda ${idx + 1} ${band.filter_type}`}
            aria-orientation="horizontal"
            aria-valuemin={20}
            aria-valuemax={20000}
            aria-valuenow={band.frequency}
            aria-valuetext={`${band.frequency} Hz${hasGain ? `, ${band.gain_db.toFixed(1)} dB` : ''}, Q ${band.q.toFixed(2)}`}
            onFocus={() => onSelect(idx)}
            onKeyDown={e => onKeyDown(e, idx, band, hasGain)}
            onDoubleClick={() => {
              const d = DEFAULT_BANDS[idx]
              if (d) onPatch(idx, { frequency: d.frequency, gain_db: d.gain_db, q: d.q })
            }}
            onPointerDown={e => {
              e.currentTarget.setPointerCapture(e.pointerId)
              e.currentTarget.focus()
              onSelect(idx)
            }}
            onPointerMove={e => drag(e, idx, hasGain)}
            style={{ left: `${left}%`, top: `${top}%`, touchAction: 'none' }}
            className={`absolute -translate-x-1/2 -translate-y-1/2 h-4 w-4 rounded-full border-2 flex items-center justify-center text-[8px] font-bold cursor-grab active:cursor-grabbing select-none focus:outline-none focus-visible:ring-2 focus-visible:ring-white/70 ${
              sel ? 'bg-[#45d99a] border-white text-black z-10' : 'bg-[#101013] border-[#45d99a] text-[#45d99a]'
            }`}
          >
            {idx + 1}
          </div>
        )
      })}
    </div>
  )
}

