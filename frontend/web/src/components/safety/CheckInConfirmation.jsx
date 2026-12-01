import React, { useState } from 'react'
import { ShieldCheck, CheckCircle2, MessageSquare, Loader2, AlertCircle } from 'lucide-react'

export function CheckInConfirmation({
  onConfirm,
  isActing = false,
  error = null,
  confirmationMessage = null,
  activeCheckIn = null,
  location = null,
}) {
  const [showNoteInput, setShowNoteInput] = useState(false)
  const [note, setNote] = useState('')

  const handleConfirm = async () => {
    await onConfirm({ note: note.trim() || null, location })
    setNote('')
    setShowNoteInput(false)
  }

  return (
    <div className="panel panel-pad" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {confirmationMessage && (
        <div
          role="status"
          style={{
            background: 'rgba(74, 222, 128, 0.12)',
            border: '1px solid rgba(74, 222, 128, 0.3)',
            borderRadius: 8,
            padding: '10px 14px',
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            color: 'var(--mint, #4ade80)',
            fontSize: 13,
          }}
        >
          <CheckCircle2 size={18} style={{ flexShrink: 0 }} />
          <span>{confirmationMessage}</span>
        </div>
      )}

      {error && (
        <div
          role="alert"
          style={{
            background: 'rgba(239, 68, 68, 0.12)',
            border: '1px solid rgba(239, 68, 68, 0.3)',
            borderRadius: 8,
            padding: '10px 14px',
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            color: 'var(--coral, #ef4444)',
            fontSize: 13,
          }}
        >
          <AlertCircle size={18} style={{ flexShrink: 0 }} />
          <span>{error}</span>
        </div>
      )}

      {showNoteInput && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <label htmlFor="check-in-note" style={{ fontSize: 11, color: 'var(--muted)' }}>
            Optional Note (shared with trusted circle)
          </label>
          <input
            id="check-in-note"
            type="text"
            className="input"
            placeholder="e.g. Boarded the cab, all fine"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={140}
            style={{ width: '100%', fontSize: 13 }}
            disabled={isActing}
          />
        </div>
      )}

      <div style={{ display: 'flex', gap: 10 }}>
        <button
          type="button"
          className="btn btn-primary"
          onClick={handleConfirm}
          disabled={isActing}
          style={{
            flex: 1,
            minHeight: 46,
            fontSize: 15,
            fontWeight: 700,
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 8,
            background: 'var(--mint, #4ade80)',
            color: '#0b1329',
          }}
          aria-label="Confirm I am safe"
        >
          {isActing ? (
            <>
              <Loader2 size={18} className="animate-spin" /> Confirming...
            </>
          ) : (
            <>
              <ShieldCheck size={20} /> I am safe
            </>
          )}
        </button>

        <button
          type="button"
          className="btn"
          onClick={() => setShowNoteInput(!showNoteInput)}
          disabled={isActing}
          title={showNoteInput ? 'Hide note' : 'Add note to check-in'}
          style={{
            padding: '0 14px',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
          aria-expanded={showNoteInput}
          aria-label="Add optional note"
        >
          <MessageSquare size={17} />
        </button>
      </div>

      <p className="muted" style={{ margin: 0, fontSize: 11, textAlign: 'center' }}>
        Confirming records your status in PostgreSQL and schedules check-in #{((activeCheckIn?.sequence || 1) + 1)}.
      </p>
    </div>
  )
}

export default CheckInConfirmation
