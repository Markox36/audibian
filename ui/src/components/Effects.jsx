import React, { useState, useEffect, useCallback } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { Sliders } from 'lucide-react'
import { DEFAULT_BANDS, EqCurve, FILTER_TYPES, GAIN_TYPES, PRESETS, Q_MAX, Q_MIN, clamp } from './eq'

const Card = ({ icon: Icon, title, badge, actions, children }) => (
  <div className="border border-white/[0.08] bg-white/[0.05] rounded-xl p-6 flex flex-col gap-4 shadow-lg">
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-white/[0.08] pb-4">
      <div className="flex items-center gap-3">
        <Icon className="w-5 h-5 text-[#45d99a]" />
        <h2 className="text-sm font-bold uppercase tracking-wider text-neutral-200">{title}</h2>
        {badge && (
          <span className="bg-emerald-500/10 text-emerald-450 border border-emerald-500/20 px-2 py-0.5 rounded-full text-[9px] font-bold tracking-wider uppercase flex items-center gap-1">
            <span className="h-1 w-1 rounded-full bg-emerald-500 animate-pulse" />
            {badge}
          </span>
        )}
      </div>
      {actions}
    </div>
    {children}
  </div>
)

// Curve, presets and per-band controls. `onChange` receives a new bands array
// or an updater, like a React state setter.
function EqEditor({ bands, onChange }) {
  const [selected, setSelected] = useState(null)

  const patchBand = useCallback((idx, patch) => {
    // A cleared number input yields NaN, which breaks the curve and makes
    // start_eq fail silently.
    if (!Object.values(patch).every(v => typeof v === 'string' || typeof v === 'boolean' || Number.isFinite(v))) return
    onChange(prev => prev.map((b, i) => i === idx ? { ...b, ...patch } : b))
  }, [onChange])

  const updateBand = (idx, field, value) => patchBand(idx, { [field]: value })

  const scaleQ = useCallback((idx, factor) =>
    onChange(prev => prev.map((b, i) => i === idx
      ? { ...b, q: clamp(Math.round(b.q * factor * 100) / 100, Q_MIN, Q_MAX) }
      : b)), [onChange])

  return (
    <>
      <EqCurve bands={bands} selected={selected} onSelect={setSelected} onPatch={patchBand} onQ={scaleQ} />

      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[10px] text-neutral-500 font-semibold uppercase tracking-wider">Presets:</span>
        {Object.keys(PRESETS).map(name => (
          <button
            key={name}
            type="button"
            onClick={() => onChange(PRESETS[name])}
            className="bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-neutral-300 text-[10px] font-bold tracking-wider uppercase py-1 px-2.5 rounded-md transition-colors"
          >
            {name}
          </button>
        ))}
        <span className="ml-auto text-[10px] text-neutral-600 hidden md:inline">Arrastra los nodos · rueda = Q · flechas = frecuencia/ganancia</span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-5 gap-3 mt-1">
        {bands.map((band, idx) => {
          const hasGain = GAIN_TYPES.includes(band.filter_type)
          return (
          <div
            key={idx}
            onFocus={() => setSelected(idx)}
            onPointerDown={() => setSelected(idx)}
            className={`border rounded-lg p-3.5 flex flex-col gap-3.5 transition-all ${
              selected === idx ? 'border-[#45d99a] ring-1 ring-[#45d99a]/60' : 'border-white/[0.08]'
            } ${
              band.enabled
                ? 'bg-[#101013]'
                : 'bg-white/[0.03] opacity-40 hover:opacity-60'
            }`}
          >
            <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] pb-2">
              <select
                aria-label={`Tipo de filtro de la banda ${idx + 1}`}
                value={band.filter_type}
                onChange={e => patchBand(idx, { filter_type: e.target.value })}
                className="min-w-0 bg-transparent text-[10px] font-extrabold uppercase tracking-wider text-[#45d99a] focus:outline-none focus:ring-1 focus:ring-[#45d99a] rounded cursor-pointer"
              >
                {FILTER_TYPES.map(t => (
                  <option key={t} value={t} className="bg-[#101013] text-neutral-200">{t}</option>
                ))}
              </select>
              <button
                onClick={() => updateBand(idx, 'enabled', !band.enabled)}
                className={`text-[9px] font-bold tracking-wider uppercase py-0.5 px-2 rounded border transition-colors ${
                  band.enabled
                    ? 'bg-[#45d99a]/10 text-[#45d99a] border-[#45d99a]/20'
                    : 'bg-white/[0.05] text-neutral-500 border-white/[0.08]'
                }`}
              >
                {band.enabled ? 'ON' : 'OFF'}
              </button>
            </div>

            <div className="flex flex-col gap-1.5">
              <div className="flex justify-between items-center text-[10px] font-mono text-neutral-500 uppercase">
                <span>Frecuencia</span>
                <span className="text-neutral-400">{band.frequency}Hz</span>
              </div>
              <input
                type="number"
                value={band.frequency}
                min="20"
                max="20000"
                onChange={e => updateBand(idx, 'frequency', parseFloat(e.target.value))}
                className="bg-white/[0.05] border border-white/[0.08] text-xs text-neutral-100 rounded-md py-1 px-2 w-full focus:outline-none focus:border-[#45d99a] text-center font-mono"
              />
            </div>

            <div className={`flex flex-col gap-1.5 ${hasGain ? '' : 'opacity-40'}`}>
              <div className="flex justify-between items-center text-[10px] font-mono text-neutral-500 uppercase">
                <span>Ganancia</span>
                <span className="text-neutral-400">{hasGain ? `${band.gain_db >= 0 ? '+' : ''}${band.gain_db.toFixed(1)} dB` : 'n/a'}</span>
              </div>
              <input
                type="range"
                min="-24"
                max="24"
                step="0.5"
                value={band.gain_db}
                disabled={!hasGain}
                onChange={e => updateBand(idx, 'gain_db', parseFloat(e.target.value))}
                className="accent-[#45d99a] h-1.5 w-full bg-white/[0.05] rounded-lg appearance-none cursor-pointer"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <div className="flex justify-between items-center text-[10px] font-mono text-neutral-500 uppercase">
                <span>Q</span>
                <span className="text-neutral-400">{band.q.toFixed(2)}</span>
              </div>
              <input
                type="number"
                value={band.q}
                min={Q_MIN}
                max={Q_MAX}
                step="0.1"
                onChange={e => updateBand(idx, 'q', parseFloat(e.target.value))}
                className="bg-white/[0.05] border border-white/[0.08] text-xs text-neutral-100 rounded-md py-1 px-2 w-full focus:outline-none focus:border-[#45d99a] text-center font-mono"
              />
            </div>
          </div>
          )
        })}
      </div>
    </>
  )
}

export default function Effects({ graph }) {
  const [bands, setBands] = useState(DEFAULT_BANDS)
  const [targetSink, setTargetSink] = useState('')
  const [eqActive, setEqActive] = useState(false)
  const [error, setError] = useState('')

  const sinkNodes = graph.nodes.filter(n => n.media_class?.includes('Sink'))
  const displayName = (node) => node.nick || node.description || node.app_name || node.name

  useEffect(() => {
    invoke('get_eq_target').then(t => {
      if (t) { setTargetSink(t); setEqActive(true) }
    }).catch(() => {})
  }, [])

  const applyEq = () => {
    if (!targetSink) return
    setError('')
    invoke('start_eq', { targetSink, bands, sampleRate: 48000 })
      .then(() => setEqActive(true))
      .catch(() => setError('No se pudo iniciar el EQ'))
  }

  const removeEq = () => {
    setError('')
    invoke('stop_eq').then(() => setEqActive(false)).catch(() => setError('No se pudo detener el EQ'))
  }

  return (
    <div className="flex-1 overflow-auto bg-[#101013] p-6 flex flex-col gap-6 text-neutral-300 font-sans">
      <div className="max-w-4xl w-full mx-auto flex flex-col gap-6">
        <Card
          icon={Sliders}
          title="Parametric Equalizer"
          badge={eqActive && 'Active'}
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-neutral-500 font-semibold uppercase tracking-wider">Sink:</span>
              <select
                value={targetSink}
                onChange={e => setTargetSink(e.target.value)}
                className="bg-white/[0.05] border border-white/10 text-xs text-neutral-100 rounded-md py-1.5 px-3 focus:outline-none focus:ring-1 focus:ring-[#45d99a] cursor-pointer"
              >
                <option value="">-- Select Sink --</option>
                {sinkNodes.map(n => (
                  <option key={n.id} value={n.name}>{displayName(n)}</option>
                ))}
              </select>
              <button
                onClick={applyEq}
                disabled={!targetSink}
                className="inline-flex items-center bg-[#45d99a] hover:bg-[#6fe0b3] disabled:opacity-40 disabled:hover:bg-[#45d99a] text-black font-extrabold text-[10px] tracking-wider uppercase py-1.5 px-3.5 rounded-md transition-colors"
              >
                {eqActive ? 'Update' : 'Apply'}
              </button>
              {eqActive && (
                <button
                  onClick={removeEq}
                  className="inline-flex items-center bg-rose-600 hover:bg-rose-500 text-white font-extrabold text-[10px] tracking-wider uppercase py-1.5 px-3.5 rounded-md transition-colors"
                >
                  Remove
                </button>
              )}
            </div>
          }
        >
          <EqEditor bands={bands} onChange={setBands} />
          {error && (
            <div role="alert" className="border border-[#ff6b6e]/30 bg-[#ff6b6e]/10 text-[#ff6b6e] text-xs rounded-md px-3 py-2">
              {error}
            </div>
          )}
        </Card>
      </div>
    </div>
  )
}
