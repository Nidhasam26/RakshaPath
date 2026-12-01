import React from 'react'
import { Clock, AlertTriangle, AlertCircle } from 'lucide-react'

export function CheckInCountdown({
  activeCheckIn = null,
  secondsRemaining = 0,
  isInGracePeriod = false,
  isEscalated = false,
}) {
  const formatTime = (secs) => {
    const mins = Math.floor(Math.max(0, secs) / 60)
    const rem = Math.max(0, secs) % 60
    return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`
  }

  const formatDeadline = (isoString) => {
    if (!isoString) return ''
    try {
      const d = new Date(isoString)
      return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
    } catch {
      return ''
    }
  }

  // Grace countdown if in grace period
  const getGraceRemainingSecs = () => {
    if (!activeCheckIn?.grace_deadline) return 0
    const graceTs = new Date(activeCheckIn.grace_deadline).getTime()
    return Math.max(0, Math.floor((graceTs - Date.now()) / 1000))
  }

  const graceSecs = getGraceRemainingSecs()

  return (
    <div
      className="panel panel-pad"
      style={{
        textAlign: 'center',
        position: 'relative',
        background: isEscalated
          ? 'rgba(239, 68, 68, 0.08)'
          : isInGracePeriod
            ? 'rgba(245, 158, 11, 0.08)'
            : 'var(--panel-bg, rgba(15, 23, 42, 0.6))',
        border: isEscalated
          ? '1px solid rgba(239, 68, 68, 0.3)'
          : isInGracePeriod
            ? '1px solid rgba(245, 158, 11, 0.3)'
            : '1px solid var(--border-color, rgba(255, 255, 255, 0.08))',
      }}
    >
      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
        <Clock size={14} className="muted" />
        <span style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--muted)' }}>
          {isEscalated
            ? 'Check-In Missed · Escalated'
            : isInGracePeriod
              ? 'Grace Period Active'
              : 'Next Safety Check-In'}
        </span>
      </div>

      {isEscalated ? (
        <div style={{ padding: '8px 0' }}>
          <div
            style={{
              color: 'var(--coral, #ef4444)',
              fontSize: 16,
              fontWeight: 700,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
              marginBottom: 6,
            }}
          >
            <AlertCircle size={20} /> Escalation Initiated
          </div>
          <p style={{ fontSize: 13, color: 'var(--coral, #ef4444)', margin: '0 auto', maxWidth: 360 }}>
            Scheduled check-in deadline and grace period expired without confirmation. Escalation alerts have been sent to authorized family guardians.
          </p>
          <div style={{ marginTop: 8, fontSize: 11, color: 'var(--muted)' }}>
            Confirming below will resolve the missed state and reschedule your monitoring.
          </div>
        </div>
      ) : isInGracePeriod ? (
        <div style={{ padding: '6px 0' }}>
          <div
            style={{
              fontSize: 42,
              fontWeight: 800,
              fontVariantNumeric: 'tabular-nums',
              letterSpacing: '-0.03em',
              color: 'var(--gold, #f59e0b)',
              margin: '6px 0',
            }}
            aria-live="polite"
          >
            {formatTime(graceSecs)}
          </div>
          <div
            style={{
              fontSize: 12,
              color: 'var(--gold, #f59e0b)',
              fontWeight: 600,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6,
            }}
          >
            <AlertTriangle size={14} /> Check-in deadline passed. Grace period countdown running.
          </div>
          <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 4 }}>
            Tap &quot;I am safe&quot; before this grace timer expires to prevent guardian alerts.
          </div>
        </div>
      ) : (
        <div style={{ padding: '4px 0' }}>
          <div
            style={{
              fontSize: 48,
              fontWeight: 800,
              fontVariantNumeric: 'tabular-nums',
              letterSpacing: '-0.04em',
              color: secondsRemaining <= 60 ? 'var(--gold, #f59e0b)' : 'var(--mint, #4ade80)',
              margin: '4px 0',
            }}
            aria-live="polite"
          >
            {formatTime(secondsRemaining)}
          </div>
          <div style={{ fontSize: 12, color: 'var(--muted)' }}>
            Check-in #{activeCheckIn?.sequence || 1} due at {formatDeadline(activeCheckIn?.deadline)}
          </div>
        </div>
      )}

      <div
        style={{
          marginTop: 12,
          paddingTop: 8,
          borderTop: '1px solid rgba(255,255,255,0.06)',
          fontSize: 10,
          color: 'var(--muted)',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
        }}
      >
        <span>Grace: {activeCheckIn?.grace_minutes || 5}m</span>
        <span>Authoritative Server Sync Active</span>
      </div>
    </div>
  )
}

export default CheckInCountdown
