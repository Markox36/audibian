import React, { useState, useEffect } from 'react'
import { Settings } from 'lucide-react'
import { Modal } from '../Pane'
import { ACCENT, DESIGNER_COLORS } from './theme'


function ConfigModal({ modal, onSave, onCancel }) {
  const [localModal, setLocalModal] = useState(modal)
  useEffect(() => { setLocalModal(modal) }, [modal])
  if (!localModal) return null
  return (
    <Modal
      Icon={Settings}
      title="Configure strip"
      onClose={onCancel}
      footer={
        <>
          <button onClick={onCancel} className="btn">Cancel</button>
          <button onClick={() => onSave(localModal)} className="btn-primary">Save</button>
        </>
      }
    >
      <label className="flex flex-col gap-1.5 text-xs text-muted">
        Title
        <input
          type="text"
          value={localModal.name}
          onChange={e => setLocalModal({ ...localModal, name: e.target.value })}
          className="field"
        />
      </label>
      <div className="flex flex-col gap-1.5 text-xs text-muted">
        Color
        <div className="flex items-center gap-3 flex-wrap">
          <input
            type="color"
            aria-label="Custom color"
            value={localModal.color || ACCENT}
            onChange={e => setLocalModal({ ...localModal, color: e.target.value })}
            className="h-7 w-12 bg-transparent border border-line rounded-md cursor-pointer p-0.5"
          />
          <div className="flex gap-1.5 ml-auto">
            {DESIGNER_COLORS.map(c => {
              const isActive = (localModal.color || '').toLowerCase() === c.toLowerCase()
              return (
                <button
                  key={c}
                  aria-label={`Color ${c}`}
                  aria-pressed={isActive}
                  onClick={() => setLocalModal({ ...localModal, color: c })}
                  style={{ backgroundColor: c }}
                  className={`w-6 h-6 rounded-full border-2 ${isActive ? 'border-ink' : 'border-transparent'}`}
                />
              )
            })}
          </div>
        </div>
      </div>
    </Modal>
  )
}

export { ConfigModal }
