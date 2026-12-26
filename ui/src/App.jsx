import React, { useState, useEffect } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { AlertCircle } from 'lucide-react'
import './App.css'
import Matrix from './components/Matrix'
import Mixer from './components/mixer/Mixer'
import Profiles from './components/Profiles'
import Settings from './components/Settings'
import Soundboard from './components/Soundboard'
import Sidebar, { TAB_IDS } from './components/Sidebar'

export default function App() {
  // `?tab=mixer` opens straight onto a tab. Harmless in the packaged app,
  // and it lets the mocked dev server (AUDIBIAN_UI_MOCK=1) be screenshotted
  // on a specific tab without clicking through the UI.
  const [activeTab, setActiveTab] = useState(() => {
    const wanted = new URLSearchParams(window.location.search).get('tab')
    return TAB_IDS.includes(wanted) ? wanted : 'matrix'
  })
  const [graph, setGraph] = useState({ nodes: [], ports: [], links: [] })
  const [pwConnected, setPwConnected] = useState(true)
  const [uiScale, setUiScale] = useState(1.0)

  const applyScale = (scale) => {
    document.documentElement.style.zoom = scale
    setUiScale(scale)
  }

  useEffect(() => {
    invoke('get_app_config').then(cfg => {
      if (cfg.ui_scale) applyScale(cfg.ui_scale)
    }).catch(() => {})

    invoke('get_graph').then(g => {
      setGraph({
        nodes: Object.values(g.nodes || {}),
        ports: Object.values(g.ports || {}),
        links: Object.values(g.links || {}),
      })
    }).catch(console.error)

    const subs = Promise.all([

      listen('pw-node-added', e => {
        setGraph(prev => {
          const nodes = prev.nodes.filter(n => n.id !== e.payload.id)
          nodes.push(e.payload)
          return { ...prev, nodes }
        })
      }),

      listen('pw-node-removed', e => {
        const id = e.payload
        setGraph(prev => ({
          nodes: prev.nodes.filter(n => n.id !== id),
          ports: prev.ports.filter(p => p.node_id !== id),
          links: prev.links.filter(l => l.output_node_id !== id && l.input_node_id !== id),
        }))
      }),

      listen('pw-port-added', e => {
        setGraph(prev => {
          const ports = prev.ports.filter(p => p.id !== e.payload.id)
          ports.push(e.payload)
          return { ...prev, ports }
        })
      }),

      listen('pw-port-removed', e => {
        const id = e.payload
        setGraph(prev => ({
          ...prev,
          ports: prev.ports.filter(p => p.id !== id),
          links: prev.links.filter(l => l.output_port_id !== id && l.input_port_id !== id),
        }))
      }),

      listen('pw-link-added', e => {
        setGraph(prev => {
          const links = prev.links.filter(l => l.id !== e.payload.id)
          links.push(e.payload)
          return { ...prev, links }
        })
      }),

      listen('pw-link-removed', e => {
        const id = e.payload
        setGraph(prev => ({
          ...prev,
          links: prev.links.filter(l => l.id !== id),
        }))
      }),

      listen('pw-disconnected', () => {
        setPwConnected(false)
      }),

      listen('pw-node-volume', e => {
        const { node_id, volume, muted } = e.payload
        setGraph(prev => ({
          ...prev,
          nodes: prev.nodes.map(n => n.id === node_id ? { ...n, volume, muted } : n),
        }))
      }),

      // The backend emits this 3 s after launch when a startup profile is set.
      // Nothing consumed it, so the setting silently did nothing.
      listen('default-profile', e => {
        invoke('apply_profile_cmd', { name: e.payload })
          .then(() => {
            localStorage.setItem('audibian.activeProfile', e.payload)
            window.dispatchEvent(new CustomEvent('audibian:active-profile', { detail: e.payload }))
          })
          .catch(console.error)
      }),
    ])

    return () => { subs.then(us => us.forEach(u => u())) }
  }, [])

  // Return the promise: Matrix persists the expected link set only once the
  // graph change actually went through.
  const handleCreateLink = (outputPortId, inputPortId) =>
    invoke('create_link', { outputPortId, inputPortId })

  const handleDestroyLink = (linkId) => invoke('destroy_link', { linkId })

  return (
    <div className="flex h-full w-full flex-col gap-2 overflow-hidden bg-win p-2 font-sans text-ink select-none">
      {!pwConnected && (
        <div role="alert" className="flex shrink-0 items-center justify-center gap-2 rounded-md border border-danger/40 bg-danger/10 px-4 py-1.5 text-xs text-danger">
          <AlertCircle className="w-4 h-4" />
          PipeWire desconectado: el grafo de audio no está disponible
        </div>
      )}

      <div className="flex min-h-0 flex-1 gap-2">
        <Sidebar activeTab={activeTab} onSelect={setActiveTab} graph={graph} pwConnected={pwConnected} />

        <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-lg border border-line bg-pane">
          {activeTab === 'matrix' && (
            <Matrix
              graph={graph}
              onCreateLink={handleCreateLink}
              onDestroyLink={handleDestroyLink}
            />
          )}
          {activeTab === 'mixer' && <Mixer graph={graph} />}
          {activeTab === 'soundboard' && <Soundboard />}
          {activeTab === 'profiles' && <Profiles />}
          {activeTab === 'settings' && (
            <Settings uiScale={uiScale} onScaleChange={applyScale} />
          )}
        </main>
      </div>
    </div>
  )
}
