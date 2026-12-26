import React, { useState, useEffect } from 'react'
import { invoke } from '@tauri-apps/api/core'

const ACTIVE_KEY = 'audibian.activeProfile'
const readProfile = () => {
  try { return localStorage.getItem(ACTIVE_KEY) } catch { return null }
}

export default function Status({ graph, pwConnected, folded }) {
  const [profile, setProfile] = useState(readProfile)
  const [pw, setPw] = useState(null) // null = unavailable

  useEffect(() => {
    const onProfile = (e) => setProfile(e.detail || null)
    window.addEventListener('audibian:active-profile', onProfile)
    return () => window.removeEventListener('audibian:active-profile', onProfile)
  }, [])

  useEffect(() => {
    let alive = true
    const poll = () => invoke('get_pw_status')
      .then(s => { if (alive) setPw(s) })
      .catch(() => { if (alive) setPw(null) })
    poll()
    const id = setInterval(poll, 5000)
    return () => { alive = false; clearInterval(id) }
  }, [])

  const sinks = graph.nodes.filter(n => n.media_class === 'Audio/Sink').length
  const q = Number(pw?.quantum)
  const r = Number(pw?.rate)
  const ok = Number.isFinite(q) && Number.isFinite(r) && q > 0 && r > 0
  const state = pwConnected ? 'PipeWire conectado' : 'PipeWire desconectado'
  const latency = ok ? `${q} muestras · ${((q / r) * 1000).toFixed(1)} ms` : 'Latencia —'
  const dot = <span className={`h-[7px] w-[7px] shrink-0 rounded-full ${pwConnected ? 'bg-live' : 'bg-danger'}`} />

  if (folded) {
    return (
      <div role="img" aria-label={state} title={`${state}\nPerfil: ${profile || '—'}\n${latency}`} className="flex h-6 items-center justify-center">
        {dot}
      </div>
    )
  }

  return (
    <footer className="flex shrink-0 flex-col gap-1 px-2 pb-1 text-xs text-muted">
      <span className="flex items-center gap-2 text-ink">{dot}{state}</span>
      <span className="truncate" title={profile || undefined}>Perfil: {profile || '—'}</span>
      <span className="tabular-nums">{sinks} salidas · {graph.links.length} enlaces</span>
      <span className="tabular-nums">{latency}</span>
    </footer>
  )
}
