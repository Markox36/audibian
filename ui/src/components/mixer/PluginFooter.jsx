import React, { useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { Play, Power, Monitor, EyeOff, Trash2, X, FolderOpen, Sparkles } from 'lucide-react'
import { ACCENT, INK, LINE, MUTED, PANE_BG } from './theme'

// Device-chain footer for the selected MIDI channel — same idea as
// Ableton Live's bottom panel: pick a channel, its plugin slot shows up
// here instead of a separate tab/modal.
function PluginFooter({ channel, loaded, onClose, onRefresh }) {
  const [browsing, setBrowsing] = useState(false)
  const [scanPaths, setScanPaths] = useState([])
  const [manualPath, setManualPath] = useState('')

  if (!channel) return null
  const plugin = channel.plugins?.[0]

  const openBrowse = async () => {
    const paths = await invoke('midi_plugin_scan').catch(() => [])
    setScanPaths(paths)
    setBrowsing(true)
  }

  const addPlugin = async (path) => {
    const p = (path || '').trim()
    if (!p) return
    await invoke('midi_plugin_add', {
      channelId: channel.id,
      format: 'VST3',
      identifier: p,
      name: null,
    }).catch(console.error)
    setBrowsing(false)
    setManualPath('')
    onRefresh()
  }

  const removePlugin = async () => {
    if (!plugin) return
    await invoke('midi_plugin_unload', { channelId: channel.id }).catch(() => {})
    await invoke('midi_plugin_remove', { channelId: channel.id, pluginId: plugin.id }).catch(console.error)
    onRefresh()
  }

  return (
    <div
      className="shrink-0 border-t flex flex-col"
      style={{ backgroundColor: PANE_BG, borderColor: LINE, height: 130 }}
    >
      <div className="flex items-center justify-between px-3 pt-2">
        <div className="flex items-center gap-2 text-[11px] font-medium" style={{ color: INK }}>
          <Sparkles className="w-3.5 h-3.5" style={{ color: channel.color || ACCENT }} />
          {channel.name}
        </div>
        <button onClick={onClose} className="hover:text-white transition-colors" style={{ color: MUTED }}>
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 flex items-center px-4 gap-4 overflow-x-auto">
        {!plugin ? (
          browsing ? (
            <div className="flex items-center gap-2 w-full">
              <select
                onChange={e => e.target.value && addPlugin(e.target.value)}
                defaultValue=""
                className="field max-w-md"
              >
                <option value="" disabled>
                  {scanPaths.length ? `${scanPaths.length} found in default VST3 paths…` : 'Nothing found in default VST3 paths'}
                </option>
                {scanPaths.map(p => <option key={p} value={p}>{p}</option>)}
              </select>
              <span className="text-[10px]" style={{ color: MUTED }}>or</span>
              <input
                value={manualPath}
                onChange={e => setManualPath(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') addPlugin(manualPath) }}
                placeholder="/path/to/plugin.vst3"
                className="field flex-1 font-mono"
              />
              <button
                onClick={() => addPlugin(manualPath)}
                className="btn-primary"
              >
                Add
              </button>
              <button
                onClick={() => setBrowsing(false)}
                className="btn"
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              onClick={openBrowse}
              className="flex items-center gap-2 text-xs font-medium py-2 px-4 rounded-md border border-dashed"
              style={{ color: MUTED, borderColor: LINE }}
            >
              <FolderOpen className="w-4 h-4" />
              Add Plugin (VST3)
            </button>
          )
        ) : (
          <>
            <div className="flex flex-col gap-0.5 min-w-0">
              <span className="text-xs font-medium truncate" style={{ color: INK }}>{plugin.name}</span>
              <span className="text-[10px] font-mono truncate max-w-xs" style={{ color: MUTED }} title={plugin.identifier}>
                {plugin.identifier}
              </span>
            </div>

            <div className="h-8 w-px shrink-0" style={{ backgroundColor: LINE }} />

            <button
              onClick={() => invoke(loaded ? 'midi_plugin_unload' : 'midi_plugin_load', { channelId: channel.id }).then(onRefresh).catch(console.error)}
              className={loaded ? 'btn' : 'btn-primary'}
            >
              <Power className="w-3.5 h-3.5" />
              {loaded ? 'Unload' : 'Load'}
            </button>

            <button
              onClick={() => invoke('midi_plugin_test_note', { channelId: channel.id }).catch(console.error)}
              disabled={!loaded}
              className="btn"
              title="Play a test note"
            >
              <Play className="w-3.5 h-3.5" />
              Test Note
            </button>

            <button
              onClick={() => invoke('midi_plugin_show_native_gui', { channelId: channel.id, pluginId: plugin.id }).catch(console.error)}
              disabled={!loaded}
              className="btn"
              title="Open the plugin's native window"
            >
              <Monitor className="w-3.5 h-3.5" />
              GUI
            </button>
            <button
              onClick={() => invoke('midi_plugin_hide_native_gui', { channelId: channel.id, pluginId: plugin.id }).catch(console.error)}
              disabled={!loaded}
              className="btn px-1.5"
              title="Close the plugin window"
            >
              <EyeOff className="w-3.5 h-3.5" />
            </button>

            <button
              onClick={removePlugin}
              className="btn ml-auto px-1.5 hover:text-danger"
              title="Remove plugin"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </>
        )}
      </div>
    </div>
  )
}

export { PluginFooter }
