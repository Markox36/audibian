import React, { useLayoutEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { Plus } from 'lucide-react'
import { FAINT, GREEN, GREEN_DIM, RAIL_TEXT } from './theme'
import { PanKnob } from './PanKnob'

// Knob diameter that fits `n` sends in the cell: tries 1..n lines and keeps
// the largest knob, so one send gets a big knob and the knobs shrink (and wrap
// onto more lines) as returns are added. Re-fits when the strip is resized.
function useKnobSize(n) {
  const ref = useRef(null)
  const [size, setSize] = useState(30)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const fit = () => {
      const w = el.clientWidth - 10
      const h = el.clientHeight - 10
      let best = 16
      for (let lines = 1; lines <= n; lines++) {
        const cols = Math.ceil(n / lines)
        // 14px under each knob goes to its letter button.
        best = Math.max(best, Math.min((w - (cols - 1) * 4) / cols, (h - (lines - 1) * 4) / lines - 14, 36))
      }
      setSize(Math.floor(best))
    }
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    return () => ro.disconnect()
  }, [n])
  return [ref, size]
}

// One column per return bus: the letter switches the send on/off, the knob
// sets how much of the strip goes into it (0..1, 1 = unity). An off send keeps
// its level, so switching it back on restores it.
function SendsCell({ stripId, returnChannels, sends, onToggleSend, onSendLevel, onError }) {
  const [ref, size] = useKnobSize(returnChannels.length)
  return (
    <div ref={ref} className="flex flex-wrap content-center items-center justify-center gap-x-1 gap-y-1 px-1 py-1 h-full w-full bg-white/[0.05] border border-white/[0.11] rounded-sm overflow-y-auto">
      {returnChannels.length === 0 ? (
        <button
          className="w-6 h-6 rounded-sm flex items-center justify-center"
          style={{ color: RAIL_TEXT, border: `1px dashed ${FAINT}` }}
          title="No returns"
          disabled
        >
          <Plus className="w-3 h-3" />
        </button>
      ) : (
        returnChannels.map((ret, idx) => {
          const send = sends.find(s => s.input_channel_id === stripId && s.return_channel_id === ret.id)
          const active = !!send
          return (
            <div key={ret.id} className="flex flex-col items-center gap-0.5">
              <button
                onClick={() => onToggleSend(stripId, ret.id, !active)}
                title={`${active ? 'Quitar' : 'Activar'} envío a ${ret.name}`}
                aria-pressed={active}
                className="text-[8px] font-bold tracking-wider uppercase leading-3 px-1 rounded-sm transition-all"
                style={{
                  minWidth: Math.min(22, size),
                  backgroundColor: active ? `${GREEN}22` : 'transparent',
                  color: active ? GREEN : RAIL_TEXT,
                  border: `1px solid ${active ? GREEN_DIM : FAINT}`,
                }}
              >
                {String.fromCharCode(65 + idx)}
              </button>
              <div className={active ? '' : 'opacity-30 pointer-events-none'}>
                <PanKnob
                  size={size}
                  min={0}
                  max={1}
                  resetTo={1}
                  value={send?.level ?? 1}
                  label={`Envío a ${ret.name}`}
                  title={v => `${ret.name}: ${Math.round(v * 100)}%`}
                  onChange={level => invoke('set_send_level', { inputId: stripId, returnId: ret.id, level }).catch(onError)}
                  onCommit={level => onSendLevel(stripId, ret.id, level)}
                />
              </div>
            </div>
          )
        })
      )}
    </div>
  )
}

export { SendsCell }
