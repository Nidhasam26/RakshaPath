import React, { useState, useEffect } from 'react'
import {
  Power,
  History,
} from 'lucide-react'
import { useSafetyMode } from '../../hooks/useSafetyMode'
import { useGeolocation } from '../../hooks/useGeolocation'
import { useContacts } from '../../hooks/useContacts'
import DeviceConnectivityStatus from '../system/DeviceConnectivityStatus'
import SafetyModeStatus from './SafetyModeStatus'
import CheckInCountdown from './CheckInCountdown'
import CheckInConfirmation from './CheckInConfirmation'
import SafetyModeSettings from './SafetyModeSettings'

export function SafetyModePanel() {
  const {
    session,
    activeCheckIn,
    isActive,
    isActing,
    error,
    confirmationMessage,
    secondsRemaining,
    isOverdue,
    isInGracePeriod,
    isEscalated,
    activate,
    confirmCheckIn,
    stop,
    streamLocation,
  } = useSafetyMode()

  const {
    location: geoLoc,
    error: geoError,
    loading: geoLoading,
    permissionState,
    requestLocation,
  } = useGeolocation({ autoWatch: true })

  const { contacts } = useContacts()
  const [showStopConfirm, setShowStopConfirm] = useState(false)

  // Stream live GPS coordinates periodically when Safety Mode is active
  useEffect(() => {
    if (isActive && geoLoc?.latitude && geoLoc?.longitude) {
      streamLocation({
        lat: geoLoc.latitude,
        lng: geoLoc.longitude,
        accuracy_m: geoLoc.accuracy,
        speed_mps: geoLoc.speed,
      })
    }
  }, [isActive, geoLoc?.latitude, geoLoc?.longitude, streamLocation])

  const handleStop = async () => {
    await stop()
    setShowStopConfirm(false)
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* 1. Device and System Connectivity Status */}
      <DeviceConnectivityStatus
        location={geoLoc}
        geoError={geoError}
        permissionState={permissionState}
        onRequestGps={requestLocation}
        isRefreshingGps={geoLoading}
      />

      {/* 2. Safety Mode Status Overview */}
      <SafetyModeStatus
        session={session}
        isActive={isActive}
        activeCheckIn={activeCheckIn}
      />

      {/* 3. Active Mode vs Inactive Setup Flow */}
      {isActive ? (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 16 }}>
          {/* Check-In Countdown & Status */}
          <CheckInCountdown
            activeCheckIn={activeCheckIn}
            secondsRemaining={secondsRemaining}
            isInGracePeriod={isInGracePeriod}
            isEscalated={isEscalated}
            isOverdue={isOverdue}
          />

          {/* Check-In Confirmation Action */}
          <CheckInConfirmation
            onConfirm={confirmCheckIn}
            isActing={isActing}
            error={error}
            confirmationMessage={confirmationMessage}
            activeCheckIn={activeCheckIn}
            location={geoLoc}
          />
        </div>
      ) : (
        /* Configuration and Activation Form */
        <SafetyModeSettings
          onActivate={activate}
          isActing={isActing}
          error={error}
          contacts={contacts}
          location={geoLoc}
        />
      )}

      {/* 4. Stop Action & Escalation Controls when active */}
      {isActive && (
        <div className="panel panel-pad" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
          <div>
            <div style={{ fontSize: 13, fontWeight: 600 }}>Active Protection Session</div>
            <div className="muted" style={{ fontSize: 11 }}>
              Stopping Safety Mode disables check-in timers and terminates monitoring.
            </div>
          </div>

          <div>
            {showStopConfirm ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ fontSize: 12, color: 'var(--coral, #ef4444)' }}>Confirm stop?</span>
                <button
                  type="button"
                  className="btn btn-sm btn-danger"
                  onClick={handleStop}
                  disabled={isActing}
                >
                  Yes, Stop
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setShowStopConfirm(false)}
                  disabled={isActing}
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setShowStopConfirm(true)}
                disabled={isActing}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  color: 'var(--coral, #ef4444)',
                  borderColor: 'rgba(239, 68, 68, 0.3)',
                }}
              >
                <Power size={14} /> Stop Safety Mode
              </button>
            )}
          </div>
        </div>
      )}

      {/* 5. Session Audit Log when active */}
      {isActive && session?.recent_events && session.recent_events.length > 0 && (
        <div className="panel panel-pad">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
            <History size={16} className="muted" />
            <h4 style={{ margin: 0, fontSize: 13, fontWeight: 700 }}>Session Event History</h4>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {session.recent_events.slice(0, 5).map((evt) => (
              <div
                key={evt.id}
                style={{
                  fontSize: 12,
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  padding: '4px 0',
                  borderBottom: '1px solid rgba(255,255,255,0.04)',
                }}
              >
                <span>{evt.details || evt.event_type}</span>
                <span className="muted" style={{ fontSize: 10 }}>
                  {new Date(evt.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

export default SafetyModePanel
