import React from 'react'
import {
  Shield,
  ShieldCheck,
} from 'lucide-react'

export function SafetyModeStatus({
  session = null,
  isActive = false,
}) {
  const formatTime = (isoString) => {
    if (!isoString) return 'N/A'
    try {
      const d = new Date(isoString)
      return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    } catch {
      return isoString
    }
  }

  const formatElapsed = (startedAt) => {
    if (!startedAt) return ''
    try {
      const diffMs = Date.now() - new Date(startedAt).getTime()
      const diffMins = Math.floor(diffMs / 60000)
      if (diffMins < 60) return `${diffMins}m`
      const hrs = Math.floor(diffMins / 60)
      const rem = diffMins % 60
      return `${hrs}h ${rem}m`
    } catch {
      return ''
    }
  }

  return (
    <div
      className="panel panel-pad"
      style={{
        borderLeft: isActive ? '4px solid var(--mint, #4ade80)' : '4px solid var(--muted, #64748b)',
        display: 'flex',
        flexDirection: 'column',
        gap: 12,
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div
            style={{
              width: 38,
              height: 38,
              borderRadius: '50%',
              background: isActive ? 'rgba(74, 222, 128, 0.15)' : 'rgba(148, 163, 184, 0.12)',
              color: isActive ? 'var(--mint, #4ade80)' : 'var(--muted)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            {isActive ? <ShieldCheck size={22} /> : <Shield size={22} />}
          </div>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>
                {isActive ? 'Safety Mode Active' : 'Safety Mode Inactive'}
              </h3>
              <span className={`pill ${isActive ? 'pill-accent' : 'pill-muted'}`}>
                {isActive ? 'MONITORING ON' : 'STANDBY'}
              </span>
            </div>
            <p className="muted" style={{ margin: '2px 0 0', fontSize: 12 }}>
              {isActive
                ? `Protected session running since ${formatTime(session?.started_at)} (${formatElapsed(session?.started_at)} active)`
                : 'Activate to enable scheduled check-in timers and trusted guardian escalation'}
            </p>
          </div>
        </div>
      </div>

      {isActive && session && (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))',
            gap: 10,
            paddingTop: 8,
            borderTop: '1px solid rgba(255,255,255,0.06)',
            fontSize: 12,
          }}
        >
          <div>
            <span className="muted" style={{ display: 'block', fontSize: 11 }}>
              Check-in Interval
            </span>
            <span style={{ fontWeight: 600 }}>{session.check_in_interval_minutes} minutes</span>
          </div>

          <div>
            <span className="muted" style={{ display: 'block', fontSize: 11 }}>
              Grace Period
            </span>
            <span style={{ fontWeight: 600 }}>{session.grace_period_minutes} minutes</span>
          </div>

          <div>
            <span className="muted" style={{ display: 'block', fontSize: 11 }}>
              Escalation Contacts
            </span>
            <span style={{ fontWeight: 600 }}>
              {session.escalation_enabled
                ? `${session.escalation_contacts?.length || 0} configured`
                : 'Disabled'}
            </span>
          </div>

          <div>
            <span className="muted" style={{ display: 'block', fontSize: 11 }}>
              Associated Journey
            </span>
            <span style={{ fontWeight: 600 }}>{session.trip_id ? 'Active trip linked' : 'None (Independent)'}</span>
          </div>
        </div>
      )}
    </div>
  )
}

export default SafetyModeStatus
