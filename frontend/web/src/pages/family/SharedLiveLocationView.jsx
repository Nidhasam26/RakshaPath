import { useEffect, useState } from 'react'
import { useParams, Link } from 'react-router-dom'
import {
  Navigation,
  Radio,
  Clock3,
  XCircle,
  ShieldCheck,
  Compass,
  MapPin,
  Activity,
  CheckCircle2,
} from 'lucide-react'
import liveLocationService from '../../services/liveLocationService'
import { extractToken, isValidToken } from '../../utils/token'
import RakshaPathLogo from '../../components/common/RakshaPathLogo'

export default function SharedLiveLocationView() {
  const { token: routeToken } = useParams()
  const cleanToken = extractToken(routeToken)

  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [sessionData, setSessionData] = useState(null)
  const [wsConnected, setWsConnected] = useState(false)
  const [lastPing, setLastPing] = useState(null)

  useEffect(() => {
    let isCancelled = false
    let wsCleanup = null
    let pollInterval = null

    if (!cleanToken || !isValidToken(cleanToken)) {
      setLoading(false)
      setError('Invalid sharing link or token format.')
      return
    }

    const loadInitialSession = async () => {
      setLoading(true)
      setError(null)
      try {
        const data = await liveLocationService.getSharedLiveLocationAsync(cleanToken)
        if (isCancelled) return

        if (!data || data.notFound || data.isRevoked || data.isExpired) {
          setError('This live location sharing link has expired or been revoked by the traveller.')
          setSessionData(null)
          setLoading(false)
          return
        }

        setSessionData(data)
        setLoading(false)
      } catch (err) {
        if (isCancelled) return
        setError(err.message || 'Unable to load live location telemetry.')
        setLoading(false)
      }
    }

    loadInitialSession()

    // Real-time WebSocket connection to /ws/shared-live/{token}
    wsCleanup = liveLocationService.connectSharedLiveWebSocket(
      cleanToken,
      (event, data) => {
        if (isCancelled) return
        setWsConnected(true)
        setLastPing(new Date().toLocaleTimeString())

        if (event === 'initial_state' || event === 'location_update' || event === 'live_location_updated') {
          if (data) {
            setSessionData((prev) => ({
              ...(prev || {}),
              traveller_name: data.traveller_name || prev?.traveller_name || 'Live Traveller',
              status: data.status ? (data.status.charAt(0).toUpperCase() + data.status.slice(1)) : (prev?.status || 'Active'),
              last_updated: data.last_updated || data.recorded_at || new Date().toISOString(),
              location: data.location || (data.lat !== undefined && data.lng !== undefined ? {
                lat: data.lat,
                lng: data.lng,
                accuracy_m: data.accuracy_m ?? prev?.location?.accuracy_m ?? null,
                speed_mps: data.speed_mps ?? prev?.location?.speed_mps ?? null,
              } : prev?.location),
              expires_at: data.expires_at || prev?.expires_at,
            }))
          }
        } else if (event === 'session_revoked' || event === 'session_ended') {
          setError('This live location sharing link has expired or been revoked by the traveller.')
          setSessionData(null)
          setWsConnected(false)
        }
      },
      (wsErr) => {
        if (isCancelled) return
        setWsConnected(false)
        // Verify with REST endpoint
        liveLocationService.getSharedLiveLocationAsync(cleanToken).then((res) => {
          if (res?.notFound || res?.isRevoked || res?.isExpired) {
            setError('This live location sharing link has expired or been revoked by the traveller.')
            setSessionData(null)
          }
        }).catch(() => {})
      }
    )

    // Polling fallback every 6 seconds
    pollInterval = setInterval(async () => {
      if (isCancelled) return
      try {
        const res = await liveLocationService.getSharedLiveLocationAsync(cleanToken)
        if (res?.notFound || res?.isRevoked || res?.isExpired) {
          setError('This live location sharing link has expired or been revoked by the traveller.')
          setSessionData(null)
        } else if (res) {
          setSessionData(res)
        }
      } catch {}
    }, 6000)

    return () => {
      isCancelled = true
      if (wsCleanup) wsCleanup()
      if (pollInterval) clearInterval(pollInterval)
    }
  }, [cleanToken])

  const location = sessionData?.location
  const lat = location?.lat !== undefined ? location.lat : sessionData?.current_lat
  const lng = location?.lng !== undefined ? location.lng : sessionData?.current_lng
  const accuracy = location?.accuracy_m !== undefined ? location.accuracy_m : sessionData?.accuracy_m
  const rawSpeed = location?.speed_mps !== undefined ? location.speed_mps : sessionData?.speed_mps
  const speedKmh = rawSpeed !== null && rawSpeed !== undefined ? Math.round(Number(rawSpeed) * 3.6) : null

  return (
    <div
      style={{
        minHeight: '100vh',
        background: 'var(--bg, #0a0e14)',
        color: 'var(--text, #f1f5f9)',
        fontFamily: 'Inter, system-ui, -apple-system, sans-serif',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      {/* Top Header */}
      <header
        style={{
          borderBottom: '1px solid var(--line, rgba(255,255,255,0.08))',
          background: 'var(--panel, #121924)',
          padding: '14px 24px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <RakshaPathLogo size={24} />
          <div>
            <div style={{ fontWeight: 700, fontSize: 15, letterSpacing: -0.3, display: 'flex', alignItems: 'center', gap: 8 }}>
              RakshaPath
              <span
                style={{
                  fontSize: 10,
                  fontWeight: 600,
                  padding: '2px 8px',
                  borderRadius: 10,
                  background: 'rgba(45, 226, 176, 0.12)',
                  color: 'var(--mint, #2de2b0)',
                  border: '1px solid rgba(45, 226, 176, 0.3)',
                }}
              >
                LIVE LOCATION
              </span>
            </div>
            <div style={{ fontSize: 11, color: 'var(--muted, #94a3b8)' }}>
              Independent Device Location Sharing
            </div>
          </div>
        </div>

        <Link
          to="/login"
          style={{
            fontSize: 12,
            color: 'var(--accent, #2de2b0)',
            textDecoration: 'none',
            fontWeight: 600,
          }}
        >
          Sign In
        </Link>
      </header>

      {/* Main Content Area */}
      <main
        style={{
          flex: 1,
          maxWidth: 720,
          width: '100%',
          margin: '0 auto',
          padding: '28px 20px',
          display: 'flex',
          flexDirection: 'column',
          gap: 20,
        }}
      >
        {loading ? (
          <div
            style={{
              padding: 48,
              textAlign: 'center',
              borderRadius: 12,
              background: 'var(--panel, #121924)',
              border: '1px solid var(--line, rgba(255,255,255,0.08))',
            }}
          >
            <Radio
              size={36}
              style={{
                color: 'var(--accent, #2de2b0)',
                animation: 'pulse 1.8s infinite',
              }}
            />
            <p style={{ marginTop: 12, fontSize: 13, color: 'var(--muted, #94a3b8)' }}>
              Connecting to real-time live location stream...
            </p>
          </div>
        ) : error ? (
          <div
            role="alert"
            style={{
              padding: 24,
              borderRadius: 12,
              background: 'rgba(255, 107, 107, 0.08)',
              border: '1px solid rgba(255, 107, 107, 0.3)',
              display: 'flex',
              gap: 16,
              alignItems: 'flex-start',
            }}
          >
            <XCircle size={24} style={{ color: 'var(--coral, #ff6b6b)', flexShrink: 0, marginTop: 2 }} />
            <div>
              <h2 style={{ fontSize: 15, fontWeight: 600, margin: '0 0 6px 0', color: 'var(--coral, #ff6b6b)' }}>
                Live Sharing Link Unavailable
              </h2>
              <p style={{ fontSize: 13, margin: '0 0 14px 0', color: 'var(--text, #e2e8f0)', lineHeight: 1.5 }}>
                {error}
              </p>
              <Link
                to="/"
                style={{
                  fontSize: 12,
                  color: 'var(--accent, #2de2b0)',
                  fontWeight: 600,
                  textDecoration: 'none',
                }}
              >
                ← Return to RakshaPath
              </Link>
            </div>
          </div>
        ) : sessionData ? (
          <>
            {/* Live Telemetry Card */}
            <div
              style={{
                borderRadius: 12,
                background: 'var(--panel, #121924)',
                border: '1px solid var(--line, rgba(255,255,255,0.08))',
                padding: 20,
                display: 'flex',
                flexDirection: 'column',
                gap: 18,
              }}
            >
              {/* Status Header */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 6,
                      fontSize: 11,
                      fontWeight: 600,
                      padding: '3px 10px',
                      borderRadius: 12,
                      background: 'rgba(45, 226, 176, 0.12)',
                      color: 'var(--mint, #2de2b0)',
                      border: '1px solid rgba(45, 226, 176, 0.3)',
                    }}
                  >
                    <span
                      style={{
                        width: 7,
                        height: 7,
                        borderRadius: '50%',
                        background: 'currentColor',
                      }}
                    />
                    {sessionData.status ? sessionData.status.toUpperCase() : 'ACTIVE'}
                  </span>

                  {wsConnected && (
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 5,
                        fontSize: 10,
                        color: 'var(--mint, #2de2b0)',
                      }}
                    >
                      <Radio size={11} /> Real-time Stream Active
                    </span>
                  )}
                </div>

                <span style={{ fontSize: 11, color: 'var(--muted, #94a3b8)', display: 'flex', alignItems: 'center', gap: 4 }}>
                  <Clock3 size={11} /> Last Sync:{' '}
                  {sessionData.last_updated
                    ? new Intl.DateTimeFormat(undefined, {
                        hour: 'numeric',
                        minute: 'numeric',
                        second: 'numeric',
                      }).format(new Date(sessionData.last_updated))
                    : 'Awaiting sync'}
                </span>
              </div>

              {/* Traveller Profile Title */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 12,
                  padding: '12px 16px',
                  borderRadius: 8,
                  background: 'rgba(255, 255, 255, 0.02)',
                  border: '1px solid rgba(255, 255, 255, 0.05)',
                }}
              >
                <div
                  style={{
                    width: 36,
                    height: 36,
                    borderRadius: '50%',
                    background: 'linear-gradient(135deg, rgba(45,226,176,0.2), rgba(30,136,229,0.2))',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: 'var(--accent, #2de2b0)',
                  }}
                >
                  <MapPin size={18} />
                </div>
                <div>
                  <div style={{ fontSize: 14, fontWeight: 700 }}>
                    {sessionData.traveller_name || 'Live Traveller'}
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--muted, #94a3b8)' }}>
                    Streaming device GPS location (No journey required)
                  </div>
                </div>
              </div>

              {/* Coordinates Grid */}
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
                  gap: 12,
                }}
              >
                <div
                  style={{
                    padding: 14,
                    borderRadius: 8,
                    background: 'rgba(255, 255, 255, 0.02)',
                    border: '1px solid rgba(255, 255, 255, 0.05)',
                  }}
                >
                  <span style={{ fontSize: 10, color: 'var(--muted, #94a3b8)', display: 'block', marginBottom: 4 }}>
                    DEVICE GPS FIX
                  </span>
                  <code style={{ fontSize: 13, fontWeight: 700, color: 'var(--accent, #2de2b0)' }}>
                    {lat !== undefined && lng !== undefined
                      ? `${Number(lat).toFixed(5)}, ${Number(lng).toFixed(5)}`
                      : 'Acquiring GPS fix...'}
                  </code>
                </div>

                <div
                  style={{
                    padding: 14,
                    borderRadius: 8,
                    background: 'rgba(255, 255, 255, 0.02)',
                    border: '1px solid rgba(255, 255, 255, 0.05)',
                  }}
                >
                  <span style={{ fontSize: 10, color: 'var(--muted, #94a3b8)', display: 'block', marginBottom: 4 }}>
                    GPS ACCURACY
                  </span>
                  <span style={{ fontSize: 13, fontWeight: 600 }}>
                    {accuracy ? `±${Math.round(accuracy)} meters` : 'High Accuracy GPS'}
                  </span>
                </div>

                {speedKmh !== null && (
                  <div
                    style={{
                      padding: 14,
                      borderRadius: 8,
                      background: 'rgba(255, 255, 255, 0.02)',
                      border: '1px solid rgba(255, 255, 255, 0.05)',
                    }}
                  >
                    <span style={{ fontSize: 10, color: 'var(--muted, #94a3b8)', display: 'block', marginBottom: 4 }}>
                      MOVEMENT SPEED
                    </span>
                    <span style={{ fontSize: 13, fontWeight: 600 }}>
                      {speedKmh} km/h
                    </span>
                  </div>
                )}

                <div
                  style={{
                    padding: 14,
                    borderRadius: 8,
                    background: 'rgba(255, 255, 255, 0.02)',
                    border: '1px solid rgba(255, 255, 255, 0.05)',
                  }}
                >
                  <span style={{ fontSize: 10, color: 'var(--muted, #94a3b8)', display: 'block', marginBottom: 4 }}>
                    SHARING EXPIRATION
                  </span>
                  <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--muted, #94a3b8)' }}>
                    {sessionData.expires_at
                      ? new Date(sessionData.expires_at).toLocaleString()
                      : 'Active'}
                  </span>
                </div>
              </div>
            </div>

            {/* Privacy & Security Guarantee */}
            <div
              style={{
                borderRadius: 8,
                padding: '12px 16px',
                background: 'rgba(45, 226, 176, 0.04)',
                border: '1px solid rgba(45, 226, 176, 0.15)',
                display: 'flex',
                gap: 10,
                alignItems: 'center',
              }}
            >
              <ShieldCheck size={18} style={{ color: 'var(--accent, #2de2b0)', flexShrink: 0 }} />
              <span style={{ fontSize: 11, color: 'var(--muted, #94a3b8)', lineHeight: 1.4 }}>
                <strong>Privacy Guaranteed:</strong> This live stream conveys only the traveller's device GPS coordinates.
                No personal password, contacts, or journey history are disclosed.
              </span>
            </div>
          </>
        ) : null}
      </main>
    </div>
  )
}
