import React, { useState } from 'react'
import {
  Shield,
  Sliders,
  Loader2,
  AlertCircle,
} from 'lucide-react'

const INTERVAL_PRESETS = [5, 10, 15, 30, 60]
const GRACE_PRESETS = [2, 5, 10]

export function SafetyModeSettings({
  onActivate,
  isActing = false,
  error = null,
  contacts = [],
  location = null,
}) {
  const [intervalMinutes, setIntervalMinutes] = useState(15)
  const [graceMinutes, setGraceMinutes] = useState(5)
  const [escalationEnabled, setEscalationEnabled] = useState(true)
  const [selectedContacts, setSelectedContacts] = useState([])
  const [shareLiveLocation, setShareLiveLocation] = useState(false)
  const [customInterval, setCustomInterval] = useState('')
  const [isCustomMode, setIsCustomMode] = useState(false)

  const handleToggleContact = (contactId) => {
    setSelectedContacts((prev) =>
      prev.includes(contactId) ? prev.filter((id) => id !== contactId) : [...prev, contactId]
    )
  }

  const handleSubmit = (e) => {
    e.preventDefault()
    const finalInterval = isCustomMode ? Math.max(1, parseInt(customInterval, 10) || 15) : intervalMinutes

    onActivate({
      check_in_interval_minutes: finalInterval,
      grace_period_minutes: graceMinutes,
      escalation_enabled: escalationEnabled,
      escalation_contacts: selectedContacts,
      share_live_location: shareLiveLocation,
      current_lat: location?.latitude || null,
      current_lng: location?.longitude || null,
      accuracy_m: location?.accuracy || null,
    })
  }

  return (
    <form onSubmit={handleSubmit} className="panel panel-pad" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <Sliders size={18} style={{ color: 'var(--accent, #60a5fa)' }} />
        <h4 style={{ margin: 0, fontSize: 15, fontWeight: 700 }}>
          Configure Safety Mode
        </h4>
      </div>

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

      {/* Interval Selector */}
      <div>
        <label style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 8 }}>
          Check-in Interval
        </label>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {INTERVAL_PRESETS.map((m) => (
            <button
              key={m}
              type="button"
              className={`btn btn-sm ${!isCustomMode && intervalMinutes === m ? 'btn-primary' : ''}`}
              onClick={() => {
                setIntervalMinutes(m)
                setIsCustomMode(false)
              }}
              disabled={isActing}
              style={{ minWidth: 54 }}
            >
              {m}m
            </button>
          ))}
          <button
            type="button"
            className={`btn btn-sm ${isCustomMode ? 'btn-primary' : ''}`}
            onClick={() => setIsCustomMode(true)}
            disabled={isActing}
          >
            Custom
          </button>
        </div>

        {isCustomMode && (
          <div style={{ marginTop: 8 }}>
            <input
              type="number"
              className="input"
              min="1"
              max="1440"
              placeholder="Minutes (1 - 1440)"
              value={customInterval}
              onChange={(e) => setCustomInterval(e.target.value)}
              disabled={isActing}
              style={{ width: 140, fontSize: 13 }}
              required
            />
          </div>
        )}
      </div>

      {/* Grace Period */}
      <div>
        <label style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 8 }}>
          Grace Period Before Escalation
        </label>
        <div style={{ display: 'flex', gap: 8 }}>
          {GRACE_PRESETS.map((g) => (
            <button
              key={g}
              type="button"
              className={`btn btn-sm ${graceMinutes === g ? 'btn-primary' : ''}`}
              onClick={() => setGraceMinutes(g)}
              disabled={isActing}
              style={{ minWidth: 54 }}
            >
              {g}m
            </button>
          ))}
        </div>
        <p className="muted" style={{ margin: '6px 0 0', fontSize: 11 }}>
          After a check-in is due, you will have {graceMinutes} minutes to confirm before guardians are notified.
        </p>
      </div>

      {/* Escalation Toggle */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 0', borderTop: '1px solid rgba(255,255,255,0.06)' }}>
        <div>
          <div style={{ fontSize: 13, fontWeight: 600 }}>Notify Trusted Guardians</div>
          <div className="muted" style={{ fontSize: 11 }}>
            Alert family guardians if a scheduled check-in is missed.
          </div>
        </div>
        <input
          type="checkbox"
          checked={escalationEnabled}
          onChange={(e) => setEscalationEnabled(e.target.checked)}
          disabled={isActing}
          style={{ width: 18, height: 18, cursor: 'pointer' }}
          aria-label="Enable guardian escalation"
        />
      </div>

      {/* Live Location Sharing Option */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 0', borderTop: '1px solid rgba(255,255,255,0.06)' }}>
        <div>
          <div style={{ fontSize: 13, fontWeight: 600 }}>Enable Live Location Streaming</div>
          <div className="muted" style={{ fontSize: 11 }}>
            Stream device GPS updates during Safety Mode.
          </div>
        </div>
        <input
          type="checkbox"
          checked={shareLiveLocation}
          onChange={(e) => setShareLiveLocation(e.target.checked)}
          disabled={isActing}
          style={{ width: 18, height: 18, cursor: 'pointer' }}
          aria-label="Stream live location"
        />
      </div>

      {/* Submit Button */}
      <button
        type="submit"
        className="btn btn-primary"
        disabled={isActing}
        style={{
          width: '100%',
          minHeight: 46,
          fontSize: 15,
          fontWeight: 700,
          marginTop: 4,
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 8,
        }}
      >
        {isActing ? (
          <>
            <Loader2 size={18} className="animate-spin" /> Activating Safety Mode...
          </>
        ) : (
          <>
            <Shield size={18} /> Activate Safety Mode
          </>
        )}
      </button>
    </form>
  )
}

export default SafetyModeSettings
