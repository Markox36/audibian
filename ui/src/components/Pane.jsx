import React from 'react'
import { X } from 'lucide-react'

export function PaneHeader({ Icon, title, detail, children }) {
  return (
    <header className="flex min-h-11 shrink-0 flex-wrap items-center gap-2 px-3 py-2 select-none">
      <span className="tile glass"><Icon className="h-3.5 w-3.5" /></span>
      <h1 className="text-[13px] font-medium text-ink">{title}</h1>
      <span className="min-w-0 truncate text-xs text-muted">{detail}</span>
      <div className="ml-auto flex flex-wrap items-center gap-1.5">{children}</div>
    </header>
  )
}

export function ErrorNote({ children }) {
  return (
    <div role="alert" className="mx-3 mb-2 rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger">
      {children}
    </div>
  )
}

export function Modal({ Icon, title, detail, onClose, footer, children }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="flex w-full max-w-sm flex-col gap-4 rounded-lg border border-line-strong bg-panel p-4 shadow-2xl"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-center gap-2">
          <span className="tile glass"><Icon className="h-3.5 w-3.5" /></span>
          <h2 className="text-[13px] font-medium text-ink">{title}</h2>
          <span className="ml-auto text-xs text-muted">{detail}</span>
          <button onClick={onClose} aria-label="Cerrar" className="icon-btn"><X className="h-4 w-4" /></button>
        </div>
        {children}
        <div className="flex items-center justify-end gap-2">{footer}</div>
      </div>
    </div>
  )
}
