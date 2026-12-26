import React, { useCallback, useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { Plus, Power, X } from 'lucide-react'
import { INK, LINE, MUTED, PANE_BG, autoColor } from './theme'
import { DEFAULT_FX, isFxActive } from './fxParams'
import { DEFAULT_BANDS, EqCurve, FILTER_TYPES, GAIN_TYPES, PRESETS, Q_MAX, Q_MIN, clamp } from '../eq'

const pluginName = (path) => path.split('/').pop().replace(/\.vst3$/i, '')

const BUILTINS = [
  { key: 'denoise', label: 'Denoise · RNNoise', on: f => f.denoise },
  { key: 'gate', label: 'Gate', on: f => f.gate.enabled },
  { key: 'eq', label: 'EQ', on: f => f.eq_enabled },
]
const builtinsOn = (fx) => BUILTINS.filter(b => b.on(fx)).map(b => b.key)

// Leading + trailing throttle: a dragged slider reaches the audio thread while
// it moves, but the backend (which also writes mixer.toml) sees ~10 calls/s.
function makeThrottle(ms) {
  let last = 0
  let timer = 0
  let pending = null
  return (fn) => {
    pending = fn
    const wait = last + ms - Date.now()
    if (wait <= 0) { last = Date.now(); pending(); pending = null; return }
    if (!timer) timer = setTimeout(() => { timer = 0; last = Date.now(); pending?.(); pending = null }, wait)
  }
}

function Device({ title, on, onToggle, onRemove, children, width }) {
  return (
    <div
      className="shrink-0 flex flex-col rounded-md border overflow-hidden"
      style={{ width, borderColor: LINE, backgroundColor: '#15161a', opacity: on ? 1 : 0.7 }}
    >
      <div className="flex h-8 shrink-0 items-center gap-2 px-2">
        <button
          onClick={onToggle}
          aria-pressed={on}
          aria-label={`${title} ${on ? 'on' : 'off'}`}
          className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md ${on ? 'shine' : 'glass'}`}
        >
          <Power className="w-2.5 h-2.5" />
        </button>
        <span className="text-[11px] font-medium truncate flex-1" style={{ color: INK }}>{title}</span>
        {onRemove && (
          <button onClick={onRemove} aria-label={`Quitar ${title}`} title="Quitar" className="hover:text-danger" style={{ color: MUTED }}>
            <X className="w-3 h-3" />
          </button>
        )}
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto px-2 pb-2 pt-1">{children}</div>
    </div>
  )
}

function Param({ label, value, unit, min, max, step, onChange, disabled }) {
  return (
    <label className={`flex items-center gap-2 text-[10px] font-mono ${disabled ? 'opacity-40' : ''}`} style={{ color: MUTED }}>
      <span className="w-14 shrink-0">{label}</span>
      <input
        type="range" min={min} max={max} step={step} value={value} disabled={disabled}
        onChange={e => onChange(parseFloat(e.target.value))}
        className="flex-1 min-w-0 h-1 accent-accent cursor-pointer"
      />
      <span className="w-14 text-right tabular-nums" style={{ color: INK }}>{value} {unit}</span>
    </label>
  )
}

const numInput = 'field h-6 w-full min-w-0 px-1 text-center font-mono text-[11px]'

// Curve plus a one-row-per-band table.
function CompactEq({ bands, onChange }) {
  const [selected, setSelected] = useState(null)

  const patchBand = useCallback((idx, patch) => {
    // A cleared number input yields NaN, which would break the curve.
    if (!Object.values(patch).every(v => typeof v === 'string' || typeof v === 'boolean' || Number.isFinite(v))) return
    onChange(prev => prev.map((b, i) => i === idx ? { ...b, ...patch } : b))
  }, [onChange])

  const scaleQ = useCallback((idx, factor) =>
    onChange(prev => prev.map((b, i) => i === idx
      ? { ...b, q: clamp(Math.round(b.q * factor * 100) / 100, Q_MIN, Q_MAX) }
      : b)), [onChange])

  return (
    <div className="flex gap-3">
     <div className="flex flex-col gap-2 min-w-0" style={{ width: 340 }}>
      <EqCurve bands={bands} selected={selected} onSelect={setSelected} onPatch={patchBand} onQ={scaleQ} />
      <div className="flex items-center gap-1.5">
        {Object.keys(PRESETS).map(name => (
          <button
            key={name}
            onClick={() => onChange(PRESETS[name])}
            className="btn h-6 px-2"
          >
            {name}
          </button>
        ))}
      </div>
     </div>
      <div className="grid gap-x-1.5 gap-y-1 items-center content-start text-[10px] flex-1 min-w-0" style={{ gridTemplateColumns: 'auto 1fr 1fr 1fr 1fr', color: MUTED }}>
        {['', 'Tipo', 'Hz', 'dB', 'Q'].map((h, i) => <span key={i} className="font-medium">{h}</span>)}
        {bands.map((b, idx) => {
          const hasGain = GAIN_TYPES.includes(b.filter_type)
          return (
            <React.Fragment key={idx}>
              <input type="checkbox" checked={b.enabled} onChange={e => patchBand(idx, { enabled: e.target.checked })} aria-label={`Banda ${idx + 1}`} className="accent-accent" />
              <select value={b.filter_type} onChange={e => patchBand(idx, { filter_type: e.target.value })} className="field h-6 min-w-0 px-1.5 text-[11px]">
                {FILTER_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
              </select>
              <input type="number" className={numInput} value={b.frequency} min="20" max="20000" onChange={e => patchBand(idx, { frequency: parseFloat(e.target.value) })} />
              <input type="number" className={numInput} style={{ opacity: hasGain ? 1 : 0.35 }} value={b.gain_db} min="-24" max="24" step="0.5" disabled={!hasGain} onChange={e => patchBand(idx, { gain_db: parseFloat(e.target.value) })} />
              <input type="number" className={numInput} value={b.q} min={Q_MIN} max={Q_MAX} step="0.1" onChange={e => patchBand(idx, { q: parseFloat(e.target.value) })} />
            </React.Fragment>
          )
        })}
      </div>
    </div>
  )
}

// Device chain for the selected input strip, like Ableton Live's bottom panel:
// select a channel and its effects show up here. The chain sits between the
// channel's hardware source and its sink, so the fader, meters, sends, master
// and your headphones all hear the processed signal.
function FxFooter({ channel, onClose, onSaved, onError }) {
  const [fx, setFx] = useState(channel.fx ?? DEFAULT_FX)
  const [vstPaths, setVstPaths] = useState([])
  const [addChoice, setAddChoice] = useState('')
  // Built-in effects with a device on screen: the ones that are on when the
  // channel is selected, plus whatever is added afterwards.
  const [shown, setShown] = useState(() => builtinsOn(channel.fx ?? DEFAULT_FX))
  const [editorsOpen, setEditorsOpen] = useState([])
  const fxRef = useRef(fx)
  const throttle = useRef(makeThrottle(100)).current
  const id = channel.id
  const hasSource = !!channel.source_name

  // Local state is the truth while a channel is selected; only a switch reloads it.
  useEffect(() => {
    const next = channel.fx ?? DEFAULT_FX
    fxRef.current = next
    setFx(next)
    setShown(builtinsOn(next))
    setEditorsOpen([])
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])

  useEffect(() => { invoke('midi_plugin_scan').then(setVstPaths).catch(() => {}) }, [])

  const send = useCallback((next) =>
    invoke('set_strip_fx', { id, params: next }).then(failed => { onSaved(id, next); return failed }), [id, onSaved])

  // `fn` maps the current params to the new ones. Sliders stream through the
  // throttle; toggles and plugin changes go out at once.
  const update = useCallback((fn, { stream = false } = {}) => {
    const next = fn(fxRef.current)
    fxRef.current = next
    setFx(next)
    if (stream) {
      throttle(() => send(next).catch(onError))
      return Promise.resolve([])
    }
    return send(next).catch(e => { onError(e); return [] })
  }, [send, throttle, onError])

  const patch = (p, opts) => update(f => ({ ...f, ...p }), opts)
  const patchGate = (p, opts) => update(f => ({ ...f, gate: { ...f.gate, ...p } }), opts)
  const setBands = useCallback((u) => update(f => ({ ...f, bands: typeof u === 'function' ? u(f.bands) : u }), { stream: true }), [update])

  const addItem = () => {
    if (!addChoice) return
    setAddChoice('')
    if (addChoice.startsWith('fx:')) {
      const key = addChoice.slice(3)
      setShown(s => [...s, key])
      if (key === 'denoise') patch({ denoise: true })
      else if (key === 'gate') patchGate({ enabled: true })
      else patch({ eq_enabled: true })
      return
    }
    const slot = { id: Math.floor(Math.random() * 2 ** 32), path: addChoice, bypass: false }
    update(f => ({ ...f, plugins: [...f.plugins, slot] })).then(failed => {
      if (failed.includes(slot.id)) {
        onError(`No se pudo cargar ${pluginName(slot.path)}`)
        update(f => ({ ...f, plugins: f.plugins.filter(p => p.id !== slot.id) }))
      }
    })
  }
  // Removing a built-in effect turns it off and puts its settings back to the
  // defaults, so adding it again starts clean.
  const removeBuiltin = (key) => {
    setShown(s => s.filter(k => k !== key))
    update(f => key === 'denoise' ? { ...f, denoise: false }
      : key === 'gate' ? { ...f, gate: DEFAULT_FX.gate }
      : { ...f, eq_enabled: false, bands: DEFAULT_BANDS })
  }
  const patchPlugin = (pid, p) => update(f => ({ ...f, plugins: f.plugins.map(x => x.id === pid ? { ...x, ...p } : x) }))
  const removePlugin = (pid) => {
    setEditorsOpen(prev => prev.filter(x => x !== pid))
    update(f => ({ ...f, plugins: f.plugins.filter(x => x.id !== pid) }))
  }
  const toggleEditor = (pid) => {
    const open = editorsOpen.includes(pid)
    const call = open
      ? invoke('hide_strip_plugin_gui', { id, pluginId: pid }).then(() => true)
      : invoke('show_strip_plugin_gui', { id, pluginId: pid })
    call.then(ok => {
      if (!ok) return onError('No se pudo abrir el editor del plugin')
      setEditorsOpen(prev => open ? prev.filter(x => x !== pid) : [...prev, pid])
    }).catch(onError)
  }

  const accent = channel.color || autoColor(channel.id)
  const active = isFxActive(fx)

  return (
    <div className="shrink-0 border-t flex flex-col" style={{ backgroundColor: PANE_BG, borderColor: LINE, height: 270 }}>
      <div className="flex items-center gap-2 px-3 pt-2">
        <span className="w-2 h-2 rounded-full" style={{ backgroundColor: accent }} />
        <span className="text-xs font-medium" style={{ color: INK }}>{channel.name} · Efectos</span>
        {hasSource && (
          <span className={`text-[11px] ${active ? 'text-live' : 'text-muted'}`}>
            {active ? 'Activo' : 'Sin efectos'}
          </span>
        )}
        <span className="text-[10px] flex-1 truncate" style={{ color: MUTED }}>
          Entrada → efectos → canal. Se oye en master, envíos y cascos.
        </span>
        <button onClick={onClose} aria-label="Cerrar efectos" className="hover:text-white" style={{ color: MUTED }}><X className="w-3.5 h-3.5" /></button>
      </div>

      {!hasSource ? (
        <div className="flex-1 flex items-center justify-center text-xs text-center px-6" style={{ color: MUTED }}>
          Este canal no tiene una entrada de hardware. Elige un micro en el selector del canal para poder añadirle efectos.
        </div>
      ) : (
        <div className="flex-1 min-h-0 flex gap-2 p-2 overflow-x-auto">
          {shown.includes('denoise') && (
            <Device title="Denoise · RNNoise" on={fx.denoise} onToggle={() => patch({ denoise: !fx.denoise })} onRemove={() => removeBuiltin('denoise')} width={170}>
              <p className="text-[11px] leading-snug" style={{ color: MUTED }}>
                Quita ruido de fondo (ventilador, teclado, siseo) con una red neuronal pensada para voz. Añade unos 15 ms.
              </p>
            </Device>
          )}

          {shown.includes('gate') && (
            <Device title="Gate" on={fx.gate.enabled} onToggle={() => patchGate({ enabled: !fx.gate.enabled })} onRemove={() => removeBuiltin('gate')} width={270}>
              <div className="flex flex-col gap-2.5">
                <Param label="Umbral" unit="dB" min={-80} max={-10} step={1} value={fx.gate.threshold_db} disabled={!fx.gate.enabled} onChange={v => patchGate({ threshold_db: v }, { stream: true })} />
                <Param label="Reducción" unit="dB" min={-80} max={0} step={1} value={fx.gate.range_db} disabled={!fx.gate.enabled} onChange={v => patchGate({ range_db: v }, { stream: true })} />
                <Param label="Ataque" unit="ms" min={0.5} max={50} step={0.5} value={fx.gate.attack_ms} disabled={!fx.gate.enabled} onChange={v => patchGate({ attack_ms: v }, { stream: true })} />
                <Param label="Hold" unit="ms" min={0} max={500} step={10} value={fx.gate.hold_ms} disabled={!fx.gate.enabled} onChange={v => patchGate({ hold_ms: v }, { stream: true })} />
                <Param label="Release" unit="ms" min={10} max={1000} step={10} value={fx.gate.release_ms} disabled={!fx.gate.enabled} onChange={v => patchGate({ release_ms: v }, { stream: true })} />
              </div>
            </Device>
          )}

          {shown.includes('eq') && (
            <Device title="EQ" on={fx.eq_enabled} onToggle={() => patch({ eq_enabled: !fx.eq_enabled })} onRemove={() => removeBuiltin('eq')} width={720}>
              <CompactEq bands={fx.bands} onChange={setBands} />
            </Device>
          )}

          {fx.plugins.map(pl => (
            <Device
              key={pl.id}
              title={pluginName(pl.path)}
              on={!pl.bypass}
              onToggle={() => patchPlugin(pl.id, { bypass: !pl.bypass })}
              width={190}
              onRemove={() => removePlugin(pl.id)}
            >
              <div className="flex flex-col gap-2">
                <span className="text-[10px] font-mono break-all" style={{ color: MUTED }}>VST3</span>
                <button
                  onClick={() => toggleEditor(pl.id)}
                  className="btn"
                >
                  {editorsOpen.includes(pl.id) ? 'Cerrar editor' : 'Abrir editor'}
                </button>
              </div>
            </Device>
          ))}

          <div className="shrink-0 flex flex-col gap-2 rounded-md border border-dashed p-2" style={{ width: 190, borderColor: LINE }}>
            <span className="text-[11px] font-medium flex items-center gap-1" style={{ color: MUTED }}><Plus className="w-3 h-3" />Añadir efecto</span>
            <select
              value={addChoice}
              onChange={e => setAddChoice(e.target.value)}
              className="field min-w-0 px-1.5"
            >
              <option value="">— elegir —</option>
              {BUILTINS.some(b => !shown.includes(b.key)) && (
                <optgroup label="Integrados">
                  {BUILTINS.filter(b => !shown.includes(b.key)).map(b => (
                    <option key={b.key} value={`fx:${b.key}`}>{b.label}</option>
                  ))}
                </optgroup>
              )}
              {vstPaths.length > 0 && (
                <optgroup label="VST3">
                  {vstPaths.map(p => <option key={p} value={p}>{pluginName(p)}</option>)}
                </optgroup>
              )}
            </select>
            <button
              onClick={addItem}
              disabled={!addChoice}
              className="btn-primary"
            >
              Añadir
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

export { FxFooter }
