import React, { useEffect, useState, useCallback, useRef } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { Plus, Square, Music, Scissors, MoreHorizontal } from 'lucide-react'
import { ErrorNote, Modal, PaneHeader } from './Pane'

// ---------------------------------------------------------------------------
// Soundboard tab. Sounds play into the `audibian_soundboard` virtual input
// strip (auto-provisioned at startup) so routing/fader/sends are managed
// from the Mixer like any other input channel.
// ---------------------------------------------------------------------------

const fmtTime = (ms) => {
  if (ms == null) return '—'
  const s = ms / 1000
  const m = Math.floor(s / 60)
  const r = (s - m * 60)
  return m > 0 ? `${m}:${r.toFixed(2).padStart(5, '0')}` : `${r.toFixed(2)}s`
}

const PALETTE = ['#45d99a', '#5ab0ff', '#b48cff', '#ff8fb3', '#ffb454', '#ff6b6e', '#4fd6e0', '#c6e05a']
const defaultColor = (id) => {
  let h = 0
  for (const ch of String(id)) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return PALETTE[h % PALETTE.length]
}
const normKey = (k) => (k.length === 1 ? k.toUpperCase() : k)
const isTyping = (el) => !!el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable)
const playLen = (s) => (s.duration_ms == null ? null : (s.end_ms ?? s.duration_ms) - (s.start_ms ?? 0))

export default function Soundboard() {
  const [sounds, setSounds] = useState([])
  const [renaming, setRenaming] = useState(null) // { id, value }
  const [trimming, setTrimming] = useState(null) // { id, start, end }
  const [adding, setAdding] = useState(false)
  const [playError, setPlayError] = useState('')
  const [plays, setPlays] = useState({}) // id -> { n, ms } progress bar run
  const [menu, setMenu] = useState(null) // { id, left, top, mode: 'main' | 'color' }
  const [capturing, setCapturing] = useState(null) // sound id awaiting a key
  const gridRef = useRef(null)
  const live = useRef({})
  live.current = { sounds, capturing, menu, trimming, renaming }

  const refresh = useCallback(() => {
    invoke('soundboard_list').then(setSounds).catch(e => setPlayError(`No se pudo cargar la lista: ${e}`))
  }, [])

  useEffect(() => { refresh() }, [refresh])

  // Poll while there are sounds without a duration yet (background probe).
  const needsPoll = sounds.some(s => s.duration_ms == null)
  useEffect(() => {
    if (!needsPoll) return
    const t = setInterval(refresh, 500)
    return () => clearInterval(t)
  }, [needsPoll, refresh])

  // A pointer press outside the menu closes it, so clicking another pad's
  // button or right-clicking another pad goes straight to that pad's menu.
  const menuOpen = menu != null
  useEffect(() => {
    if (!menuOpen) return
    const close = (e) => { if (!e.target.closest?.('[role="menu"]')) setMenu(null) }
    window.addEventListener('pointerdown', close)
    return () => window.removeEventListener('pointerdown', close)
  }, [menuOpen])

  const handleAdd = async () => {
    if (adding) return
    setAdding(true)
    try {
      const paths = await invoke('soundboard_pick_file').catch(() => [])
      if (!paths || paths.length === 0) return
      // Backend persists each entry immediately + copies/probes in bg.
      // Fire all calls in parallel; refresh once at the end.
      await Promise.all(
        paths.map(p =>
          invoke('soundboard_add', { sourcePath: p, displayName: null })
            .catch(fail('Error al añadir'))
        )
      )
      refresh()
    } finally {
      setAdding(false)
    }
  }

  const handlePlay = async (id) => {
    setPlayError('')
    try {
      await invoke('soundboard_play', { id })
      const s = live.current.sounds.find(x => x.id === id)
      const ms = s && playLen(s)
      setPlays(p => {
        const next = { ...p }
        if (Number.isFinite(ms) && ms > 0) next[id] = { n: (p[id]?.n ?? 0) + 1, ms }
        else delete next[id]
        return next
      })
    } catch (error) {
      setPlayError(`Error al reproducir: ${error}`)
    }
  }

  const handleStopAll = () => {
    setPlays({})
    invoke('soundboard_stop_all').catch(e => setPlayError(`Error al parar: ${e}`))
  }

  const fail = (what) => (e) => setPlayError(`${what}: ${e}`)

  const handleRemove = (id) => {
    invoke('soundboard_remove', { id }).then(refresh).catch(fail('Error al quitar'))
  }

  const setMeta = (s, key, color) => {
    setPlayError('')
    invoke('soundboard_set_meta', { id: s.id, key, color })
      .then(refresh)
      .catch(fail('Error al guardar'))
  }

  const commitRename = () => {
    if (!renaming) return
    const { id, value } = renaming
    const trimmed = (value || '').trim()
    if (trimmed) {
      invoke('soundboard_rename', { id, name: trimmed })
        .then(refresh)
        .catch(fail('Error al renombrar'))
    }
    setRenaming(null)
  }

  const openTrim = (s) => {
    setTrimming({
      id: s.id,
      start: s.start_ms != null ? (s.start_ms / 1000).toFixed(2) : '',
      end: s.end_ms != null ? (s.end_ms / 1000).toFixed(2) : '',
      duration_ms: s.duration_ms,
    })
  }

  const commitTrim = () => {
    if (!trimming) return
    const parse = (v) => {
      const t = (v || '').trim()
      if (!t) return null
      const n = parseFloat(t)
      if (!Number.isFinite(n) || n < 0) return null
      return Math.round(n * 1000)
    }
    invoke('soundboard_set_trim', {
      id: trimming.id,
      startMs: parse(trimming.start),
      endMs: parse(trimming.end),
    }).then(refresh).catch(fail('Error al recortar'))
    setTrimming(null)
  }

  const clearTrim = () => {
    if (!trimming) return
    invoke('soundboard_set_trim', {
      id: trimming.id,
      startMs: null,
      endMs: null,
    }).then(refresh).catch(fail('Error al recortar'))
    setTrimming(null)
  }

  const askRemove = (s) => {
    if (window.confirm(`¿Quitar «${s.name}» del soundboard?`)) handleRemove(s.id)
  }

  // One keydown listener for the lifetime of the tab (not a global hotkey).
  const handlers = useRef({})
  handlers.current = { handlePlay, handleStopAll, setMeta }
  useEffect(() => {
    const onKey = (e) => {
      const { sounds, capturing, menu, trimming, renaming } = live.current
      if (capturing != null) {
        e.preventDefault()
        if (e.repeat || ['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return
        const s = sounds.find(x => x.id === capturing)
        setCapturing(null)
        if (e.key === 'Escape' || !s) return
        handlers.current.setMeta(s, e.key === 'Backspace' ? null : normKey(e.key), s.color ?? null)
        return
      }
      if (isTyping(e.target) || e.ctrlKey || e.altKey || e.metaKey || e.repeat) return
      if (e.key === 'Escape') {
        if (menu) setMenu(null)
        else if (!trimming && !renaming) handlers.current.handleStopAll()
        return
      }
      if (trimming || menu) return
      const k = normKey(e.key)
      const s = sounds.find(x => x.key === k)
      if (s && s.duration_ms != null) {
        e.preventDefault()
        handlers.current.handlePlay(s.id)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const menuSound = menu && sounds.find(s => s.id === menu.id)
  const openMenu = (id, card) => {
    const box = gridRef.current
    const W = 208, H = 200
    const left = Math.max(4, Math.min(card.offsetLeft + card.offsetWidth - W, box.clientWidth - W - 4))
    const top = Math.max(box.scrollTop + 4, Math.min(card.offsetTop + 32, box.scrollTop + box.clientHeight - H - 4))
    setMenu({ id, left, top, mode: 'main' })
  }
  const menuItem = 'w-full text-left px-3 py-1.5 text-xs text-ink hover:bg-white/[0.08] focus:bg-white/[0.08] focus:outline-none'

  return (
    <div className="flex-1 flex flex-col h-full bg-pane text-ink font-sans overflow-hidden">
      <style>{'@keyframes sb-fill{from{width:0}to{width:100%}}'}</style>

      {/* Toolbar */}
      <PaneHeader
        Icon={Music}
        title="Soundboard"
        detail={`${sounds.length} sonido${sounds.length === 1 ? '' : 's'} · salida por el strip Soundboard del Mixer`}
      >
        <button onClick={handleAdd} disabled={adding} className="btn">
          <Plus className="h-3.5 w-3.5" />
          {adding ? 'Eligiendo…' : 'Añadir sonidos'}
        </button>
        <button onClick={handleStopAll} disabled={sounds.length === 0} className="btn hover:text-danger">
          <Square className="h-3 w-3" />
          Parar todo
          <kbd className="rounded border border-line px-1 font-mono text-[10px]">Esc</kbd>
        </button>
      </PaneHeader>
      {playError && <ErrorNote>{playError}</ErrorNote>}

      {/* Grid */}
      <div ref={gridRef} className="relative flex-1 overflow-y-auto px-3 pb-3">
        {sounds.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full text-muted">
            <Music className="w-10 h-10 opacity-30 mb-3" />
            <div className="text-xs font-medium mb-1">Aún no hay sonidos</div>
            <div className="text-[10px] font-mono opacity-70">Usa «Añadir sonidos» para subir uno o varios a la vez</div>
          </div>
        ) : (
          <div className="grid gap-3 grid-cols-[repeat(auto-fill,minmax(170px,1fr))]">
            {sounds.map(s => {
              const hasTrim = s.start_ms != null || s.end_ms != null
              const color = s.color || defaultColor(s.id)
              const run = plays[s.id]
              const ready = s.duration_ms != null
              return (
                <div
                  key={s.id}
                  data-pad=""
                  onContextMenu={e => { e.preventDefault(); openMenu(s.id, e.currentTarget) }}
                  style={{ background: `linear-gradient(${color}38, ${color}14)`, borderColor: `${color}4d` }}
                  className="relative overflow-hidden rounded-lg border min-h-[110px] group"
                >
                  <button
                    onClick={() => handlePlay(s.id)}
                    disabled={!ready}
                    aria-label={`Reproducir ${s.name}`}
                    className="absolute inset-0 w-full h-full hover:bg-white/[0.06] focus-visible:ring-2 focus-visible:ring-white/60 transition-colors disabled:cursor-not-allowed"
                  />
                  <div className="relative pointer-events-none h-full p-3 pb-4 flex flex-col justify-between gap-2">
                    <div className="flex items-start justify-between gap-2">
                      {renaming?.id === s.id ? (
                        <input
                          autoFocus
                          value={renaming.value}
                          onChange={e => setRenaming({ id: s.id, value: e.target.value })}
                          onBlur={commitRename}
                          onKeyDown={e => {
                            if (e.key === 'Enter') commitRename()
                            if (e.key === 'Escape') setRenaming(null)
                          }}
                          className="pointer-events-auto flex-1 min-w-0 bg-black/40 border border-line text-[12px] text-ink font-medium px-1.5 py-0.5 rounded-md focus:outline-none focus:border-accent"
                        />
                      ) : (
                        <div className="text-[12px] font-medium text-ink break-words line-clamp-2 flex-1 min-w-0" title={`${s.name} — ${s.path}`}>
                          {s.name}
                        </div>
                      )}
                      <button
                        onClick={e => openMenu(s.id, e.currentTarget.closest('[data-pad]'))}
                        aria-label={`Opciones de ${s.name}`}
                        aria-haspopup="menu"
                        className="pointer-events-auto shrink-0 p-0.5 rounded text-ink hover:text-white hover:bg-black/30 focus-visible:ring-2 focus-visible:ring-white/60"
                      >
                        <MoreHorizontal className="w-4 h-4" />
                      </button>
                    </div>
                    <div className="flex items-end justify-between text-[10px] font-mono text-ink/80">
                      <span>
                        {!ready
                          ? <span className="italic text-muted">importando…</span>
                          : <>{hasTrim && <Scissors className="inline w-3 h-3 mr-1 -mt-0.5" />}{fmtTime(playLen(s))}</>}
                      </span>
                      {s.key && (
                        <kbd className="font-mono text-[11px] font-medium text-ink bg-black/40 border border-white/20 rounded px-1.5 py-0.5">
                          {s.key}
                        </kbd>
                      )}
                    </div>
                  </div>
                  {run && (
                    <div className="absolute left-0 bottom-0 h-1 w-full bg-black/30 pointer-events-none">
                      <div
                        key={run.n}
                        onAnimationEnd={() => setPlays(p => { const n = { ...p }; delete n[s.id]; return n })}
                        style={{ backgroundColor: color, animation: `sb-fill ${run.ms}ms linear forwards` }}
                        className="h-full"
                      />
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}

        {/* Pad menu. Positioned inside the scroll area from the pad's layout
            offsets: the root carries `zoom` (ui_scale), which made pointer
            coordinates land the menu off-screen. */}
        {menu && menuSound && (
          <div
            role="menu"
            style={{ left: menu.left, top: menu.top }}
            className="absolute z-50 w-52 rounded-lg border border-line bg-panel shadow-2xl py-1"
          >
            {menu.mode === 'main' ? (
              <>
                <button role="menuitem" autoFocus className={menuItem} onClick={() => { setRenaming({ id: menuSound.id, value: menuSound.name }); setMenu(null) }}>Renombrar</button>
                <button role="menuitem" className={menuItem} onClick={() => { openTrim(menuSound); setMenu(null) }}>Recortar</button>
                <button role="menuitem" className={menuItem} onClick={() => setMenu({ ...menu, mode: 'color' })}>Color…</button>
                <button role="menuitem" className={menuItem} onClick={() => { setCapturing(menuSound.id); setMenu(null) }}>
                  Asignar tecla{menuSound.key ? ` (${menuSound.key})` : ''}
                </button>
                <button role="menuitem" className={`${menuItem} text-danger`} onClick={() => { askRemove(menuSound); setMenu(null) }}>Quitar</button>
              </>
            ) : (
              <div className="px-3 py-2 flex flex-col gap-2">
                <div className="text-[10px] font-medium text-muted">Color</div>
                <div className="flex flex-wrap gap-1.5">
                  {PALETTE.map(c => (
                    <button
                      key={c}
                      aria-label={`Color ${c}`}
                      onClick={() => { setMeta(menuSound, menuSound.key ?? null, c); setMenu(null) }}
                      style={{ backgroundColor: c }}
                      className="w-6 h-6 rounded-md border border-white/20 focus-visible:ring-2 focus-visible:ring-white/70"
                    />
                  ))}
                </div>
                <label className="flex items-center gap-2 text-[11px] text-ink">
                  Personalizado
                  <input
                    type="color"
                    defaultValue={menuSound.color || defaultColor(menuSound.id)}
                    onChange={e => setMeta(menuSound, menuSound.key ?? null, e.target.value)}
                    className="w-8 h-6 bg-transparent border-0 p-0"
                  />
                </label>
                <button className="text-left text-[11px] text-muted hover:text-white" onClick={() => setMenu({ ...menu, mode: 'main' })}>← Volver</button>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="shrink-0 px-4 py-1.5 border-t border-line text-[10px] font-mono text-muted select-none">
        Las teclas solo funcionan con la pestaña Soundboard abierta (no son atajos globales). Clic derecho o ⋯ para editar un pad.
      </div>

      {capturing != null && (
        <div role="status" className="fixed bottom-10 left-1/2 -translate-x-1/2 z-50 rounded-md border border-accent/60 bg-pane px-4 py-2 text-xs text-ink shadow-2xl">
          Pulsa una tecla para asignarla · Retroceso la borra · Esc cancela
        </div>
      )}



      {/* Trim modal */}
      {trimming && (
        <Modal
          Icon={Scissors}
          title="Trim sound"
          detail={`full ${fmtTime(trimming.duration_ms)}`}
          onClose={() => setTrimming(null)}
          footer={
            <>
              <button onClick={clearTrim} className="btn mr-auto hover:text-danger">Clear trim</button>
              <button onClick={() => setTrimming(null)} className="btn">Cancel</button>
              <button onClick={commitTrim} className="btn-primary">Save trim</button>
            </>
          }
        >
            <div className="grid grid-cols-2 gap-3">
              <div className="flex flex-col gap-1">
                <label className="text-[10px] font-medium text-muted">Start (s)</label>
                <input
                  type="number"
                  min="0"
                  step="0.05"
                  value={trimming.start}
                  onChange={e => setTrimming({ ...trimming, start: e.target.value })}
                  placeholder="0"
                  className="field w-full font-mono"
                />
              </div>
              <div className="flex flex-col gap-1">
                <label className="text-[10px] font-medium text-muted">End (s)</label>
                <input
                  type="number"
                  min="0"
                  step="0.05"
                  value={trimming.end}
                  onChange={e => setTrimming({ ...trimming, end: e.target.value })}
                  placeholder={trimming.duration_ms != null ? (trimming.duration_ms / 1000).toFixed(2) : '∞'}
                  className="field w-full font-mono"
                />
              </div>
            </div>

            <p className="text-[10px] text-muted font-mono leading-relaxed">
              Leave a field empty to play from the natural start / to the natural end.
              Trim is applied on the fly via ffmpeg → paplay, the original file is kept.
            </p>
        </Modal>
      )}
    </div>
  )
}
