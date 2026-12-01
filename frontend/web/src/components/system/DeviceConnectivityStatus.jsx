import React from 'react'
import {
  Wifi,
  WifiOff,
  Server,
  ServerOff,
  Crosshair,
  LocateFixed,
  Battery,
  BatteryCharging,
  BatteryWarning,
  RefreshCw,
} from 'lucide-react'
import { useDeviceStatus } from '../../hooks/useDeviceStatus'

export function DeviceConnectivityStatus({
  location = null,
  geoError = null,
  permissionState = 'prompt',
  onRequestGps = null,
  isRefreshingGps = false,
  compact = false,
}) {
  const {
    isOnline,
    backendStatus,
    backendLatencyMs,
    batteryStatus,
    checkBackendHealth,
  } = useDeviceStatus()

  // GPS formatting
  const hasGps = Boolean(location?.latitude && location?.longitude)
  const gpsAgeSecs = location?.timestamp ? Math.max(0, Math.floor((Date.now() - location.timestamp) / 1000)) : null

  const formatGpsAge = (secs) => {
    if (secs === null) return 'No updates yet'
    if (secs < 10) return 'Just now'
    if (secs < 60) return `${secs}s ago`
    const mins = Math.floor(secs / 60)
    return `${mins}m ago`
  }

  if (compact) {
    return (
      <div
        role="region"
        aria-label="System Connectivity Status"
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: 8,
          alignItems: 'center',
          fontSize: 12,
        }}
      >
        {/* Network */}
        <span
          className={`pill ${isOnline ? 'pill-accent' : 'pill-coral'}`}
          title={isOnline ? 'Internet connection is active' : 'Device is offline'}
        >
          {isOnline ? <Wifi size={13} style={{ marginRight: 4 }} /> : <WifiOff size={13} style={{ marginRight: 4 }} />}
          {isOnline ? 'Online' : 'Offline'}
        </span>

        {/* Backend API */}
        <span
          className={`pill ${backendStatus === 'connected' ? 'pill-accent' : 'pill-coral'}`}
          title={`Backend API: ${backendStatus}`}
        >
          {backendStatus === 'connected' ? (
            <Server size={13} style={{ marginRight: 4 }} />
          ) : (
            <ServerOff size={13} style={{ marginRight: 4 }} />
          )}
          {backendStatus === 'connected' ? `API OK${backendLatencyMs ? ` (${backendLatencyMs}ms)` : ''}` : 'API Offline'}
        </span>

        {/* GPS */}
        <span
          className={`pill ${hasGps ? 'pill-accent' : permissionState === 'denied' ? 'pill-coral' : 'pill-muted'}`}
          title={hasGps ? `GPS Live (±${location.accuracy || 10}m)` : geoError || 'GPS not active'}
        >
          <Crosshair size={13} style={{ marginRight: 4 }} />
          {hasGps
            ? `GPS Live${location.accuracy ? ` (±${location.accuracy}m)` : ''}`
            : permissionState === 'denied'
              ? 'GPS Denied'
              : 'GPS Off'}
        </span>

        {/* Battery */}
        <span className="pill pill-muted" title={batteryStatus.label}>
          {batteryStatus.isCharging ? (
            <BatteryCharging size={13} style={{ marginRight: 4, color: 'var(--mint)' }} />
          ) : (
            <Battery size={13} style={{ marginRight: 4 }} />
          )}
          {batteryStatus.supported ? `${batteryStatus.level}%` : 'Battery N/A'}
        </span>
      </div>
    )
  }

  return (
    <div
      role="region"
      aria-label="Device and System Connectivity Monitor"
      className="panel panel-pad"
      style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
        gap: 14,
      }}
    >
      {/* 1. Internet Network */}
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
        <div
          style={{
            width: 36,
            height: 36,
            borderRadius: 8,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: isOnline ? 'rgba(74, 222, 128, 0.12)' : 'rgba(239, 68, 68, 0.12)',
            color: isOnline ? 'var(--mint, #4ade80)' : 'var(--coral, #ef4444)',
            flexShrink: 0,
          }}
        >
          {isOnline ? <Wifi size={18} /> : <WifiOff size={18} />}
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--muted)' }}>
            Internet Network
          </div>
          <div style={{ fontWeight: 600, fontSize: 14, marginTop: 2 }}>
            {isOnline ? 'Connected' : 'Offline'}
          </div>
          <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 2 }}>
            {isOnline ? 'Browser reports network access' : 'No connection detected'}
          </div>
        </div>
      </div>

      {/* 2. Backend API */}
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
        <div
          style={{
            width: 36,
            height: 36,
            borderRadius: 8,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: backendStatus === 'connected' ? 'rgba(74, 222, 128, 0.12)' : 'rgba(239, 68, 68, 0.12)',
            color: backendStatus === 'connected' ? 'var(--mint, #4ade80)' : 'var(--coral, #ef4444)',
            flexShrink: 0,
          }}
        >
          {backendStatus === 'connected' ? <Server size={18} /> : <ServerOff size={18} />}
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--muted)' }}>
            Backend API (Port 8001)
          </div>
          <div style={{ fontWeight: 600, fontSize: 14, marginTop: 2, display: 'flex', alignItems: 'center', gap: 6 }}>
            <span>
              {backendStatus === 'connected'
                ? 'Reachable'
                : backendStatus === 'checking'
                  ? 'Checking...'
                  : 'Unavailable'}
            </span>
            {backendLatencyMs && (
              <span style={{ fontSize: 11, color: 'var(--muted)', fontWeight: 400 }}>
                ({backendLatencyMs}ms)
              </span>
            )}
          </div>
          <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 2 }}>
            <button
              type="button"
              onClick={checkBackendHealth}
              style={{
                background: 'none',
                border: 0,
                padding: 0,
                color: 'var(--accent, #60a5fa)',
                cursor: 'pointer',
                fontSize: 11,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
              }}
            >
              <RefreshCw size={10} /> Test API Reachability
            </button>
          </div>
        </div>
      </div>

      {/* 3. Device GPS Telemetry */}
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
        <div
          style={{
            width: 36,
            height: 36,
            borderRadius: 8,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: hasGps
              ? 'rgba(74, 222, 128, 0.12)'
              : permissionState === 'denied'
                ? 'rgba(239, 68, 68, 0.12)'
                : 'rgba(148, 163, 184, 0.12)',
            color: hasGps
              ? 'var(--mint, #4ade80)'
              : permissionState === 'denied'
                ? 'var(--coral, #ef4444)'
                : 'var(--muted)',
            flexShrink: 0,
          }}
        >
          <Crosshair size={18} />
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--muted)' }}>
            Device GPS Status
          </div>
          <div style={{ fontWeight: 600, fontSize: 14, marginTop: 2 }}>
            {hasGps
              ? `Live${location.accuracy ? ` (±${location.accuracy}m)` : ''}`
              : permissionState === 'denied'
                ? 'Permission Denied'
                : 'GPS Inactive'}
          </div>
          <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 2 }}>
            {hasGps ? (
              <span>Last fix: {formatGpsAge(gpsAgeSecs)}</span>
            ) : onRequestGps ? (
              <button
                type="button"
                onClick={onRequestGps}
                disabled={isRefreshingGps}
                style={{
                  background: 'none',
                  border: 0,
                  padding: 0,
                  color: 'var(--accent, #60a5fa)',
                  cursor: 'pointer',
                  fontSize: 11,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                }}
              >
                <LocateFixed size={10} /> {isRefreshingGps ? 'Locating...' : 'Enable GPS'}
              </button>
            ) : (
              geoError || 'Awaiting location'
            )}
          </div>
        </div>
      </div>

      {/* 4. Battery Status */}
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
        <div
          style={{
            width: 36,
            height: 36,
            borderRadius: 8,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: batteryStatus.supported
              ? batteryStatus.level <= 20
                ? 'rgba(239, 68, 68, 0.12)'
                : 'rgba(74, 222, 128, 0.12)'
              : 'rgba(148, 163, 184, 0.12)',
            color: batteryStatus.supported
              ? batteryStatus.level <= 20
                ? 'var(--coral, #ef4444)'
                : 'var(--mint, #4ade80)'
              : 'var(--muted)',
            flexShrink: 0,
          }}
        >
          {batteryStatus.isCharging ? (
            <BatteryCharging size={18} />
          ) : batteryStatus.level !== null && batteryStatus.level <= 20 ? (
            <BatteryWarning size={18} />
          ) : (
            <Battery size={18} />
          )}
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--muted)' }}>
            Device Battery
          </div>
          <div style={{ fontWeight: 600, fontSize: 14, marginTop: 2 }}>
            {batteryStatus.supported ? `${batteryStatus.level}%` : 'Unavailable'}
          </div>
          <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 2 }}>
            {batteryStatus.supported
              ? batteryStatus.isCharging
                ? 'Charging connected'
                : 'Discharging'
              : 'Battery status unavailable on this device'}
          </div>
        </div>
      </div>
    </div>
  )
}

export default DeviceConnectivityStatus
