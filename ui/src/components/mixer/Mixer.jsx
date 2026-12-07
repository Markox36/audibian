import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { Plus, Sparkles, X, Activity } from 'lucide-react'
import { COLLAPSED_WIDTH, CREAM, FAINT, GREEN, GRID_TEMPLATE, PANEL_BG, RAIL_TEXT, RAIL_WIDTH, STRIP_BG, STRIP_WIDTH, autoColor } from './theme'
import { CollapsedStrip } from './CollapsedStrip'
import { ConfigModal } from './ConfigModal'
import { HeaderRail } from './HeaderRail'
import { InputStrip } from './InputStrip'
import { MasterStrip } from './MasterStrip'
import { MidiStrip } from './MidiStrip'
import { FxFooter } from './FxFooter'
import { PluginFooter } from './PluginFooter'
import { ReturnStrip } from './ReturnStrip'


export default function Mixer({ graph }) {
  const [config, setConfig] = useState({
    input_channels: [],
    return_channels: [],
    midi_channels: [],
    sends: [],
    master_sink: null,
    master_pan: 0,
    global_scale: 1.0,
  })
  const [loading, setLoading] = useState(true)
  // No peak state here on purpose: meter levels bypass React entirely and are
  // written to the DOM by meterStore.js. Putting them in state re-rendered the
  // whole mixer at display rate. See meterStore.js.
  const [faderValues, setFaderValues] = useState({})
  const [error, setError] = useState('')
  // Key of the fader being dragged right now: its value must not be
  // overwritten by a config reload mid-gesture.
  const draggingKeyRef = useRef(null)
  const [modal, setModal] = useState(null)
  const [newInputDialog, setNewInputDialog] = useState(null)
  const [newReturnDialog, setNewReturnDialog] = useState(null)
  const [soloSet, setSoloSet] = useState(new Set())
  const [draggedInfo, setDraggedInfo] = useState(null)
  const [dragOverId, setDragOverId] = useState(null)
  const [selectedMidiId, setSelectedMidiId] = useState(null)
  // Input strip whose effects panel is open. Shares the bottom slot with the MIDI plugin footer.
  const [selectedFxId, setSelectedFxId] = useState(null)
  const [loadedMidiIds, setLoadedMidiIds] = useState(new Set())
  // Collapsed strips, by `in-|midi-|ret-` key. Kept in localStorage so the
  // compact view survives a restart; it is a view preference, not audio state.
  const [collapsed, setCollapsed] = useState(() => {
    try { return new Set(JSON.parse(localStorage.getItem('mixer.collapsed') || '[]')) }
    catch { return new Set() }
  })
  const toggleCollapsed = useCallback((key) => {
    setCollapsed(prev => {
      const next = new Set(prev)
      if (!next.delete(key)) next.add(key)
      localStorage.setItem('mixer.collapsed', JSON.stringify([...next]))
      return next
    })
  }, [])
  const refreshLoadedMidi = () => {
    invoke('midi_loaded_channel_ids').then(ids => setLoadedMidiIds(new Set(ids))).catch(console.error)
  }

  const loadConfig = () => {
    invoke('get_mixer_config').then(cfg => {
      setConfig(cfg)
      setFaderValues(prev => {
        // Always take the backend's value, so external changes (pavucontrol,
        // an applied profile) land in the UI. The dragged fader is the one
        // exception: the pointer owns it until the drag ends.
        const next = { ...prev }
        const put = (k, fader) => {
          if (k !== draggingKeyRef.current && typeof fader === 'number') next[k] = fader * 100
        }
        for (const c of cfg.input_channels || []) put(`in-${c.id}`, c.fader)
        for (const r of cfg.return_channels || []) put(`ret-${r.id}`, r.fader)
        for (const m of cfg.midi_channels || []) put(`midi-${m.id}`, m.fader)
        put('master', cfg.master_fader)
        return next
      })
      setLoading(false)
    }).catch(console.error)
    invoke('get_solo_set').then(keys => setSoloSet(new Set(keys))).catch(console.error)
    refreshLoadedMidi()
  }

  // A strip rejected by the backend leaves the UI showing a value that never
  // took: show it and resync from the backend.
  const handleError = useCallback((e) => {
    setError(String(e))
    loadConfig()
  }, [])

  const onFaderDrag = useCallback((key, active) => {
    draggingKeyRef.current = active ? key : null
  }, [])

  useEffect(() => {
    loadConfig()
    // Launching an app floods these events; one reload per burst is enough.
    let timer = 0
    const reload = () => {
      clearTimeout(timer)
      timer = setTimeout(loadConfig, 150)
    }
    const subs = Promise.all([
      listen('pw-node-added', reload),
      listen('pw-node-removed', reload),
    ])
    return () => {
      clearTimeout(timer)
      subs.then(us => us.forEach(u => u()))
    }
  }, [])

  const sinkNodes = useMemo(() => graph.nodes.filter(n => n.media_class === 'Audio/Sink'), [graph.nodes])
  const captureNodes = useMemo(
    () => graph.nodes.filter(n => n.media_class === 'Audio/Source' || n.media_class?.startsWith('Audio/Source/')),
    [graph.nodes]
  )

  const getFader = (key, def = 100) => faderValues[key] ?? def
  const setFader = useCallback((key, val) => {
    setFaderValues(p => ({ ...p, [key]: val }))
  }, [])

  const openNewInputDialog = () => setNewInputDialog(`Canal ${config.input_channels.length + 1}`)
  const confirmAddInput = async () => {
    const name = newInputDialog.trim() || 'Canal'
    setNewInputDialog(null)
    await invoke('add_input_channel', { name }).catch(console.error)
    loadConfig()
  }
  const openNewReturnDialog = () => setNewReturnDialog(`Return ${String.fromCharCode(65 + config.return_channels.length % 26)}`)
  const confirmAddReturn = async () => {
    const name = newReturnDialog.trim() || 'Return'
    setNewReturnDialog(null)
    await invoke('add_return_channel', { name }).catch(console.error)
    loadConfig()
  }
  const removeInput = useCallback(async (id) => {
    await invoke('remove_input_channel', { id }).catch(console.error)
    loadConfig()
  }, [])
  const removeReturn = useCallback(async (id) => {
    await invoke('remove_return_channel', { id }).catch(console.error)
    loadConfig()
  }, [])
  const handleMonoToggle = useCallback(async (id, mono) => {
    await invoke('set_input_mono', { id, mono }).catch(console.error)
    loadConfig()
  }, [])
  // The send toggle creates/removes a loopback module, so reload once it is
  // done instead of waiting for the graph events to trigger it.
  const handleToggleSend = useCallback(async (inputId, returnId, active) => {
    await invoke('toggle_send', { inputId, returnId, active }).catch(handleError)
    loadConfig()
  }, [handleError])
  // The knob already sent the level to the backend; keep the local copy in step.
  const handleSendLevel = useCallback((inputId, returnId, level) => {
    setConfig(c => ({
      ...c,
      sends: c.sends.map(s => s.input_channel_id === inputId && s.return_channel_id === returnId ? { ...s, level } : s),
    }))
  }, [])

  // Mirrors `draggedInfo` so the dragover handler can read it without a state
  // updater (React may run those twice).
  const draggedInfoRef = useRef(null)
  const handleDragStart = useCallback((e, id, isInput) => {
    e.dataTransfer.setData('channelId', id)
    e.dataTransfer.setData('isInput', isInput ? '1' : '0')
    draggedInfoRef.current = { id, isInput }
    setDraggedInfo({ id, isInput })
  }, [])
  const handleDragEnd = useCallback(() => { draggedInfoRef.current = null; setDraggedInfo(null); setDragOverId(null) }, [])
  const handleDragOver = useCallback((e, id, isInput) => {
    e.preventDefault()
    const curr = draggedInfoRef.current
    if (curr && curr.isInput === isInput && curr.id !== id) setDragOverId(id)
  }, [])
  const handleDragLeave = useCallback((e, id) => {
    setDragOverId(curr => (curr === id ? null : curr))
  }, [])
  const handleDrop = useCallback(async (e, targetId, targetIsInput) => {
    const draggedId = parseInt(e.dataTransfer.getData('channelId'))
    const draggedIsInput = e.dataTransfer.getData('isInput') === '1'
    draggedInfoRef.current = null
    setDraggedInfo(null); setDragOverId(null)
    if (draggedId === targetId || draggedIsInput !== targetIsInput) return
    let inputOrder = config.input_channels.slice().sort((a, b) => a.order - b.order).map(c => c.id)
    let returnOrder = config.return_channels.slice().sort((a, b) => a.order - b.order).map(r => r.id)
    const swap = (arr, idA, idB) => {
      const ia = arr.indexOf(idA), ib = arr.indexOf(idB)
      if (ia === -1 || ib === -1) return arr
      const next = [...arr]; next[ia] = idB; next[ib] = idA; return next
    }
    if (targetIsInput) inputOrder = swap(inputOrder, draggedId, targetId)
    else returnOrder = swap(returnOrder, draggedId, targetId)
    await invoke('reorder_channels', { inputOrder, returnOrder }).catch(console.error)
    loadConfig()
  }, [config.input_channels, config.return_channels])

  const saveModal = async (updated) => {
    if (updated.isInput) await invoke('update_input_channel_name', { id: updated.id, name: updated.name }).catch(console.error)
    else await invoke('update_return_channel_name', { id: updated.id, name: updated.name }).catch(console.error)
    await invoke('set_channel_color', { id: updated.id, isInput: updated.isInput, color: updated.color }).catch(console.error)
    setModal(null); loadConfig()
  }

  const handleSoloToggle = useCallback((id, isInput) => {
    const key = `${isInput ? 'in' : 'ret'}-${id}`
    const willActivate = !soloSet.has(key)
    const next = new Set(soloSet)
    if (willActivate) next.add(key); else next.delete(key)
    setSoloSet(next)
    invoke('set_strip_solo', { id, isInput, solo: willActivate })
      .then(() => loadConfig())
      .catch(e => { setSoloSet(soloSet); handleError(e) })
  }, [soloSet, handleError])

  const handleMidiSoloToggle = useCallback((id) => {
    const key = `midi-${id}`
    const willActivate = !soloSet.has(key)
    const next = new Set(soloSet)
    if (willActivate) next.add(key); else next.delete(key)
    setSoloSet(next)
    invoke('midi_channel_set_solo', { id, solo: willActivate })
      .then(() => loadConfig())
      .catch(e => { setSoloSet(soloSet); handleError(e) })
  }, [soloSet, handleError])

  const handleMidiRemove = useCallback((id) => {
    invoke('midi_channel_remove', { id }).then(() => {
      setSelectedMidiId(sel => sel === id ? null : sel)
      loadConfig()
    }).catch(console.error)
  }, [])

  const sortedInputs = useMemo(() => config.input_channels.slice().sort((a, b) => a.order - b.order), [config.input_channels])
  const sortedReturns = useMemo(() => config.return_channels.slice().sort((a, b) => a.order - b.order), [config.return_channels])
  const sortedMidi = useMemo(() => (config.midi_channels || []).slice().sort((a, b) => a.order - b.order), [config.midi_channels])
  const selectedMidiChannel = sortedMidi.find(c => c.id === selectedMidiId) || null
  const selectedFxChannel = config.input_channels.find(c => c.id === selectedFxId) || null
  const selectFx = useCallback((id) => {
    setSelectedMidiId(null)
    setSelectedFxId(sel => sel === id ? null : id)
  }, [])
  // The footer owns the live params; this keeps the config copy in step so
  // reselecting the strip does not bring back stale ones.
  const onFxSaved = useCallback((id, fx) => {
    setConfig(c => ({ ...c, input_channels: c.input_channels.map(ch => ch.id === id ? { ...ch, fx } : ch) }))
  }, [])

  if (loading) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-8" style={{ backgroundColor: PANEL_BG }}>
        <div className="flex items-center gap-2">
          <Sparkles className="w-5 h-5 animate-spin" style={{ color: GREEN }} />
          <span className="text-xs font-semibold uppercase tracking-wider font-mono" style={{ color: CREAM }}>Initializing Mixer…</span>
        </div>
      </div>
    )
  }

  return (
    <div className="flex-1 flex flex-col h-full overflow-hidden" style={{ backgroundColor: PANEL_BG, color: CREAM }}>

      {/* ─── Control Bar ─── */}
      <div className="flex flex-wrap items-center justify-between px-3 sm:px-4 py-1.5 gap-2 sm:gap-3 min-h-[42px] shrink-0 text-xs select-none border-b border-white/[0.05]">
        <div className="flex items-center gap-3 shrink-0">
          <Activity className="w-3.5 h-3.5" style={{ color: GREEN }} />
          <span className="text-[10px] font-black tracking-[0.22em] uppercase" style={{ color: CREAM }}>Mixer</span>
          <span className="text-[9px] font-mono" style={{ color: RAIL_TEXT }}>
            {sortedInputs.length} in · {sortedMidi.length} midi · {sortedReturns.length} ret
          </span>
        </div>
        <div className="flex items-center gap-2 sm:gap-3 flex-wrap">
          <button
            onClick={openNewInputDialog}
            className="text-[9px] font-bold uppercase tracking-wider py-1 px-2.5 rounded-md flex items-center gap-1.5"
            style={{ backgroundColor: STRIP_BG, color: CREAM, border: `1px solid ${FAINT}` }}
          >
            <Plus className="w-3 h-3" style={{ color: GREEN }} />
            Input
          </button>
          <button
            onClick={() => invoke('midi_channel_add', { name: `MIDI ${sortedMidi.length + 1}` }).then(loadConfig).catch(console.error)}
            className="text-[9px] font-bold uppercase tracking-wider py-1 px-2.5 rounded-md flex items-center gap-1.5"
            style={{ backgroundColor: STRIP_BG, color: CREAM, border: `1px solid ${FAINT}` }}
          >
            <Plus className="w-3 h-3" style={{ color: GREEN }} />
            MIDI
          </button>
          <button
            onClick={openNewReturnDialog}
            className="text-[9px] font-bold uppercase tracking-wider py-1 px-2.5 rounded-md flex items-center gap-1.5"
            style={{ backgroundColor: STRIP_BG, color: CREAM, border: `1px solid ${FAINT}` }}
          >
            <Plus className="w-3 h-3" style={{ color: GREEN }} />
            Return
          </button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="mx-4 mt-2 rounded-sm border border-[#ff6b6e]/40 bg-[#ff6b6e]/10 px-3 py-2 text-[10px] text-[#ff9b9d]"
        >
          {error}
        </div>
      )}

      {/* ─── Mixer: inputs | returns | master ───
          Three regions, each its own grid over the same row template, so the
          rows line up across them. Width priority runs right to left: master
          is never squeezed, returns shrink only once the inputs have nothing
          left to give, and the input block scrolls rather than crush strips. */}
      <div
        className="flex-1 flex min-h-0"
        style={{ backgroundColor: PANEL_BG, padding: '0.75em 1em 1em 1em', gap: 8, containerType: 'inline-size' }}
      >
        <div className="flex-1 min-w-0 overflow-x-auto overflow-y-hidden">
          <div
            className="h-full"
            style={{
              display: 'grid',
              gridTemplateRows: GRID_TEMPLATE,
              gridAutoFlow: 'column',
              gridTemplateColumns: [
                RAIL_WIDTH,
                ...sortedInputs.map(ch => collapsed.has(`in-${ch.id}`) ? COLLAPSED_WIDTH : STRIP_WIDTH),
                ...sortedMidi.map(ch => collapsed.has(`midi-${ch.id}`) ? COLLAPSED_WIDTH : STRIP_WIDTH),
              ].join(' '),
              rowGap: 4,
              columnGap: 8,
              // Never below the strips' own width: the region scrolls instead
              // of squeezing them, which keeps the controls reachable.
              minWidth: 'max-content',
            }}
          >
            <HeaderRail />

            {sortedInputs.map(ch => collapsed.has(`in-${ch.id}`) ? (
              <CollapsedStrip
                key={ch.id}
                name={ch.name}
                accent={ch.color || autoColor(ch.id)}
                nodeName={ch.sink_name}
                onExpand={() => toggleCollapsed(`in-${ch.id}`)}
              />
            ) : (
              <InputStrip
                key={ch.id}
                ch={ch}
                returnChannels={sortedReturns}
                sends={config.sends}
                captureNodes={captureNodes}
                faderVal={getFader(`in-${ch.id}`)}
                setFader={setFader}
                onRemoveInput={removeInput}
                onOpenModal={setModal}
                onCollapse={() => toggleCollapsed(`in-${ch.id}`)}
                onDragStart={handleDragStart}
                onDragOver={handleDragOver}
                onDragLeave={handleDragLeave}
                onDragEnd={handleDragEnd}
                onDrop={handleDrop}
                isDragging={draggedInfo && draggedInfo.id === ch.id && draggedInfo.isInput === true}
                isDragOverTarget={dragOverId === ch.id}
                soloActive={soloSet.has(`in-${ch.id}`)}
                onSoloToggle={handleSoloToggle}
                onMonoToggle={handleMonoToggle}
                onToggleSend={handleToggleSend}
                onSendLevel={handleSendLevel}
                onError={handleError}
                onFaderDrag={onFaderDrag}
                fxSelected={selectedFxId === ch.id}
                onSelectFx={selectFx}
              />
            ))}

            {sortedMidi.map(ch => collapsed.has(`midi-${ch.id}`) ? (
              <CollapsedStrip
                key={ch.id}
                name={ch.name}
                accent={ch.color || autoColor(ch.id + 90)}
                nodeName={ch.sink_name}
                onExpand={() => toggleCollapsed(`midi-${ch.id}`)}
              />
            ) : (
              <MidiStrip
                key={ch.id}
                ch={ch}
                returnChannels={sortedReturns}
                sends={config.sends}
                onToggleSend={handleToggleSend}
                onSendLevel={handleSendLevel}
                loaded={loadedMidiIds.has(ch.id)}
                selected={selectedMidiId === ch.id}
                onSelect={() => { setSelectedFxId(null); setSelectedMidiId(sel => sel === ch.id ? null : ch.id) }}
                faderVal={getFader(`midi-${ch.id}`)}
                setFader={setFader}
                onRemove={handleMidiRemove}
                onCollapse={() => toggleCollapsed(`midi-${ch.id}`)}
                soloActive={soloSet.has(`midi-${ch.id}`)}
                onSoloToggle={handleMidiSoloToggle}
                onError={handleError}
                onFaderDrag={onFaderDrag}
              />
            ))}
          </div>
        </div>

        {/* Divider between the input block and the return/master block. */}
        <div className="relative shrink-0" style={{ width: 17 }} aria-hidden="true">
          <div
            className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2"
            style={{
              background:
                'linear-gradient(to bottom, transparent, rgba(255,255,255,0.26) 10%, rgba(255,255,255,0.26) 90%, transparent)',
              boxShadow: '1px 0 0 rgba(0,0,0,0.6)',
            }}
          />
          <div
            className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 whitespace-nowrap text-[8px] font-bold uppercase tracking-[0.2em]"
            style={{
              color: RAIL_TEXT,
              opacity: 0.75,
              writingMode: 'vertical-rl',
              transform: 'translate(-50%, -50%) rotate(180deg)',
              backgroundColor: PANEL_BG,
              padding: '6px 1px',
            }}
          >
            Returns
          </div>
        </div>

        {/* `0 1 auto`: gives ground only after the inputs have hit zero. */}
        <div className="min-w-0 overflow-x-auto overflow-y-hidden" style={{ flex: '0 1 auto' }}>
          <div
            className="h-full"
            style={{
              display: 'grid',
              gridTemplateRows: GRID_TEMPLATE,
              gridAutoFlow: 'column',
              gridTemplateColumns: sortedReturns
                .map(ret => collapsed.has(`ret-${ret.id}`) ? COLLAPSED_WIDTH : STRIP_WIDTH)
                .join(' '),
              rowGap: 4,
              columnGap: 8,
              minWidth: 'max-content',
            }}
          >
            {sortedReturns.map((ret, idx) => collapsed.has(`ret-${ret.id}`) ? (
              <CollapsedStrip
                key={ret.id}
                name={ret.name}
                accent={ret.color || autoColor(ret.id + 180)}
                nodeName={ret.sink_name}
                onExpand={() => toggleCollapsed(`ret-${ret.id}`)}
              />
            ) : (
              <ReturnStrip
                key={ret.id}
                ret={ret}
                faderVal={getFader(`ret-${ret.id}`)}
                setFader={setFader}
                onRemoveReturn={removeReturn}
                onOpenModal={setModal}
                onCollapse={() => toggleCollapsed(`ret-${ret.id}`)}
                onDragStart={handleDragStart}
                onDragOver={handleDragOver}
                onDragLeave={handleDragLeave}
                onDragEnd={handleDragEnd}
                onDrop={handleDrop}
                isDragging={draggedInfo && draggedInfo.id === ret.id && draggedInfo.isInput === false}
                isDragOverTarget={dragOverId === ret.id}
                soloActive={soloSet.has(`ret-${ret.id}`)}
                onSoloToggle={handleSoloToggle}
                letter={String.fromCharCode(65 + idx)}
                onError={handleError}
                onFaderDrag={onFaderDrag}
              />
            ))}
          </div>
        </div>

        <div
          className="shrink-0"
          style={{
            display: 'grid',
            gridTemplateRows: GRID_TEMPLATE,
            gridTemplateColumns: STRIP_WIDTH,
            rowGap: 4,
          }}
        >
          <MasterStrip
            masterSink={config.master_sink}
            masterMuted={config.master_muted}
            masterPan={config.master_pan}
            sinkNodes={sinkNodes}
            faderVal={getFader('master')}
            setFader={setFader}
            onError={handleError}
            onFaderDrag={onFaderDrag}
          />
        </div>
      </div>

      {selectedFxChannel && (
        <FxFooter
          channel={selectedFxChannel}
          onClose={() => setSelectedFxId(null)}
          onSaved={onFxSaved}
          onError={handleError}
        />
      )}

      <PluginFooter
        channel={selectedMidiChannel}
        loaded={selectedMidiChannel ? loadedMidiIds.has(selectedMidiChannel.id) : false}
        onClose={() => setSelectedMidiId(null)}
        onRefresh={() => { loadConfig() }}
      />

      {/* Modals */}
      {modal && <ConfigModal modal={modal} onSave={saveModal} onCancel={() => setModal(null)} />}

      {newInputDialog !== null && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4" onClick={() => setNewInputDialog(null)}>
          <div className="bg-[#1a1a1a] border border-white/[0.08] rounded-lg shadow-2xl max-w-sm w-full flex flex-col gap-4 p-4" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-white/[0.08] pb-2">
              <div className="flex items-center gap-2">
                <Plus className="w-4 h-4" style={{ color: GREEN }} />
                <span className="text-[11px] font-extrabold uppercase tracking-wider" style={{ color: CREAM }}>New Input</span>
              </div>
              <button onClick={() => setNewInputDialog(null)} className="text-neutral-500 hover:text-neutral-200">
                <X className="w-4 h-4" />
              </button>
            </div>
            <input
              type="text"
              value={newInputDialog}
              onChange={e => setNewInputDialog(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') confirmAddInput(); if (e.key === 'Escape') setNewInputDialog(null) }}
              autoFocus
              className="bg-black/40 border border-white/[0.08] text-xs rounded-md py-1.5 px-3 focus:outline-none focus:ring-1 focus:ring-[#3ecf8e] w-full"
              style={{ color: CREAM }}
            />
            <div className="flex items-center justify-end gap-2 border-t border-white/[0.08] pt-3">
              <button onClick={() => setNewInputDialog(null)} className="bg-white/[0.05] border border-white/[0.08] text-xs font-semibold py-1.5 px-4 rounded-md" style={{ color: CREAM }}>Cancel</button>
              <button onClick={confirmAddInput} className="text-xs font-bold py-1.5 px-4 rounded-md" style={{ backgroundColor: GREEN, color: 'black' }}>Create</button>
            </div>
          </div>
        </div>
      )}

      {newReturnDialog !== null && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4" onClick={() => setNewReturnDialog(null)}>
          <div className="bg-[#1a1a1a] border border-white/[0.08] rounded-lg shadow-2xl max-w-sm w-full flex flex-col gap-4 p-4" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-white/[0.08] pb-2">
              <div className="flex items-center gap-2">
                <Plus className="w-4 h-4" style={{ color: GREEN }} />
                <span className="text-[11px] font-extrabold uppercase tracking-wider" style={{ color: CREAM }}>New Return</span>
              </div>
              <button onClick={() => setNewReturnDialog(null)} className="text-neutral-500 hover:text-neutral-200">
                <X className="w-4 h-4" />
              </button>
            </div>
            <input
              type="text"
              value={newReturnDialog}
              onChange={e => setNewReturnDialog(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') confirmAddReturn(); if (e.key === 'Escape') setNewReturnDialog(null) }}
              autoFocus
              className="bg-black/40 border border-white/[0.08] text-xs rounded-md py-1.5 px-3 focus:outline-none focus:ring-1 focus:ring-[#3ecf8e] w-full"
              style={{ color: CREAM }}
            />
            <div className="flex items-center justify-end gap-2 border-t border-white/[0.08] pt-3">
              <button onClick={() => setNewReturnDialog(null)} className="bg-white/[0.05] border border-white/[0.08] text-xs font-semibold py-1.5 px-4 rounded-md" style={{ color: CREAM }}>Cancel</button>
              <button onClick={confirmAddReturn} className="text-xs font-bold py-1.5 px-4 rounded-md" style={{ backgroundColor: GREEN, color: 'black' }}>Create</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
