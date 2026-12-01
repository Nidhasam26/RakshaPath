import { useEffect, useState } from 'react'
import { useParams, Link } from 'react-router-dom'
import {
  Navigation,
  Radio,
  Clock3,
  XCircle,
  ShieldCheck,
  ArrowRight,
  ExternalLink,
} from 'lucide-react'
import tripService from '../../services/tripService'
import { extractToken, isValidToken } from '../../utils/token'
import RakshaPathLogo from '../../components/common/RakshaPathLogo'

export default function SharedTripView() {
  const { token: routeToken } = useParams()
  const cleanToken = extractToken(routeToken)

  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [tripData, setTripData] = useState(null)
  const [wsConnected, setWsConnected] = useState(false)

  useEffect(() => {
    let isCancelled = false
    let wsCleanup = null
    let pollInterval = null

    if (!cleanToken || !isValidToken(cleanToken)) {
      setLoading(false)
      setError('Invalid sharing link or token format.')
      return
    }

    const loadInitialTrip = async () => {
      setLoading(true)
      setError(null)
      try {
        const data = await tripService.getSharedTripByTokenAsync(cleanToken)
        if (isCancelled) return

        if (!data || data.notFound || data.isRevoked || data.isExpired) {
          setError('This location sharing link has expired or been revoked by the traveller.')
          setTripData(null)
          setLoading(false)
          return
        }

        setTripData(data)
        setLoading(false)
      } catch (err) {
        if (isCancelled) return
        setError(err.message || 'Unable to load shared trip telemetry.')
        setLoading(false)
      }
    }

    loadInitialTrip()

    // Connect real-time WebSocket stream
    wsCleanup = tripService.connectSharedTripWebSocket(
      cleanToken,
      (event, data) => {
        if (isCancelled) return
        setWsConnected(true)
        setLastPing(new Date().toLocaleTimeString())

        if (event === 'initial_state' || event === 'location_update' || event === 'trip_status_changed') {
          if (data) {
            setTripData((prev) => ({
              ...(prev || {}),
              token: cleanToken,
              status: data.status ? (data.status.charAt(0).toUpperCase() + data.status.slice(1)) : (prev?.status || 'Active'),
              progress: Math.round(data.progress ?? prev?.progress ?? 0),
              lastUpdated: data.last_updated || data.recorded_at || new Date().toISOString(),
              location: data.location || (data.lat && data.lng ? { lat: data.lat, lng: data.lng } : prev?.location),
            }))
          }
        } else if (event === 'trip_ended') {
          setTripData((prev) => ({
            ...(prev || {}),
            status: 'Completed',
            lastUpdated: new Date().toISOString(),
          }))
        }
      },
      (wsErr) => {
        if (isCancelled) return
        console.debug('Shared Trip WS stream closed/notice:', wsErr)
        setWsConnected(false)
        // If WebSocket was closed with policy violation (revoked), verify with REST
        tripService.getSharedTripByTokenAsync(cleanToken).then((res) => {
          if (res?.notFound || res?.isRevoked || res?.isExpired) {
            setError('This location sharing link has expired or been revoked by the traveller.')
            setTripData(null)
          }
        }).catch(() => {})
      }
    )

    // Fallback polling every 6s
    pollInterval = setInterval(async () => {
      if (isCancelled) return
      try {
        const res = await tripService.getSharedTripByTokenAsync(cleanToken)
        if (res?.notFound || res?.isRevoked || res?.isExpired) {
          setError('This location sharing link has expired or been revoked by the traveller.')
          setTripData(null)
        } else if (res) {
          setTripData(res)
        }
      } catch {}
    }, 6000)

    return () => {
      isCancelled = true
      if (wsCleanup) wsCleanup()
      if (pollInterval) clearInterval(pollInterval)
    }
  }, [cleanToken])

  const lat = tripData?.location?.lat
  const lng = tripData?.location?.lng
  const isEnRoute = tripData?.status === 'Active' || tripData?.status === 'In_progress'

  return (
    <div
      style={{
        minHeight: '100vh',
        background: 'var(--bg, #0b0f15)',
        color: 'var(--text, #e2e8f0)',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      {/* Top Header */}
      <header
        style={{
          borderBottom: '1px solid var(--line, rgba(255, 255, 255, 0.08))',
          padding: '14px 24px',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          background: 'rgba(15, 22, 32, 0.8)',
          backdropFilter: 'blur(8px)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <RakshaPathLogo size={28} />
          <div>
            <h1 style={{ fontSize: 16, fontWeight: 700, margin: 0, letterSpacing: -0.2 }}>
              RakshaPath Live Location Sharing
            </h1>
            <span style={{ fontSize: 11, color: 'var(--muted, #94a3b8)' }}>
              Secure real-time journey telemetry
            </span>
          </div>
        </div>

        <Link
          to="/login"
          style={{
            fontSize: 12,
            color: 'var(--accent, #2de2b0)',
            textDecoration: 'none',
            display: 'flex',
            alignItems: 'center',
            gap: 4,
          }}
        >
          Sign in to Portal <ExternalLink size={12} />
        </Link>
      </header>

      {/* Main Container */}
      <main
        style={{
          flex: 1,
          maxWidth: 720,
          width: '100%',
          margin: '0 auto',
          padding: '24px 16px',
          display: 'flex',
          flexDirection: 'column',
          gap: 16,
        }}
      >
        {loading ? (
          <div
            style={{
              padding: 40,
              textAlign: 'center',
              borderRadius: 12,
              background: 'var(--panel, #121924)',
              border: '1px solid var(--line, rgba(255,255,255,0.08))',
            }}
          >
            <Navigation size={28} style={{ animation: 'spin 1.5s linear infinite', color: 'var(--accent, #2de2b0)' }} />
            <p style={{ marginTop: 12, fontSize: 13, color: 'var(--muted, #94a3b8)' }}>
              Connecting to live trip telemetry...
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
                Sharing Link Unavailable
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
        ) : tripData ? (
          <>
            {/* Live Status Pill & Header */}
            <div
              style={{
                borderRadius: 12,
                background: 'var(--panel, #121924)',
                border: '1px solid var(--line, rgba(255,255,255,0.08))',
                padding: 20,
                display: 'flex',
                flexDirection: 'column',
                gap: 16,
              }}
            >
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
                      background: isEnRoute ? 'rgba(45, 226, 176, 0.12)' : 'rgba(255, 198, 109, 0.12)',
                      color: isEnRoute ? 'var(--mint, #2de2b0)' : 'var(--amber, #ffc66d)',
                      border: `1px solid ${isEnRoute ? 'rgba(45, 226, 176, 0.3)' : 'rgba(255, 198, 109, 0.3)'}`,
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
                    {tripData.status ? tripData.status.toUpperCase() : 'ACTIVE'}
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
                      <Radio size={11} /> Live Stream Active
                    </span>
                  )}
                </div>

                <span style={{ fontSize: 11, color: 'var(--muted, #94a3b8)', display: 'flex', alignItems: 'center', gap: 4 }}>
                  <Clock3 size={11} /> Updated: {new Date(tripData.lastUpdated || Date.now()).toLocaleTimeString()}
                </span>
              </div>

              {/* Journey Route Details */}
              <div
                style={{
                  padding: '14px 16px',
                  borderRadius: 8,
                  background: 'rgba(255, 255, 255, 0.03)',
                  border: '1px solid rgba(255, 255, 255, 0.05)',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 12,
                }}
              >
                <div
                  style={{
                    width: 36,
                    height: 36,
                    borderRadius: '50%',
                    background: 'rgba(45, 226, 176, 0.1)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: 'var(--accent, #2de2b0)',
                    flexShrink: 0,
                  }}
                >
                  <Navigation size={18} />
                </div>
                <div style={{ flex: 1 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <strong style={{ fontSize: 14 }}>{tripData.start || 'Origin'}</strong>
                    <ArrowRight size={13} style={{ color: 'var(--muted, #94a3b8)' }} />
                    <strong style={{ fontSize: 14 }}>{tripData.end || 'Destination'}</strong>
                  </div>
                  <span style={{ fontSize: 11, color: 'var(--muted, #94a3b8)' }}>
                    {tripData.routeName || 'Live Corridor'} · {tripData.travellerName || 'Traveller'}
                  </span>
                </div>
              </div>

              {/* Journey Progress */}
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, marginBottom: 6 }}>
                  <span style={{ color: 'var(--muted, #94a3b8)' }}>Route Progress</span>
                  <strong>{tripData.progress ?? 0}%</strong>
                </div>
                <div
                  style={{
                    height: 6,
                    borderRadius: 3,
                    background: 'rgba(255, 255, 255, 0.1)',
                    overflow: 'hidden',
                  }}
                >
                  <div
                    style={{
                      height: '100%',
                      width: `${Math.min(100, Math.max(0, tripData.progress ?? 0))}%`,
                      background: 'var(--accent, #2de2b0)',
                      transition: 'width 0.4s ease',
                    }}
                  />
                </div>
              </div>

              {/* Coordinates & Telemetry */}
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
                  gap: 10,
                  marginTop: 4,
                }}
              >
                <div
                  style={{
                    padding: 12,
                    borderRadius: 8,
                    background: 'rgba(255, 255, 255, 0.02)',
                    border: '1px solid rgba(255, 255, 255, 0.05)',
                  }}
                >
                  <span style={{ fontSize: 10, color: 'var(--muted, #94a3b8)', display: 'block', marginBottom: 4 }}>
                    CURRENT GPS COORDINATES
                  </span>
                  <code style={{ fontSize: 13, fontWeight: 700, color: 'var(--accent, #2de2b0)' }}>
                    {lat !== undefined && lng !== undefined
                      ? `${Number(lat).toFixed(5)}, ${Number(lng).toFixed(5)}`
                      : 'Acquiring GPS fix...'}
                  </code>
                </div>

                <div
                  style={{
                    padding: 12,
                    borderRadius: 8,
                    background: 'rgba(255, 255, 255, 0.02)',
                    border: '1px solid rgba(255, 255, 255, 0.05)',
                  }}
                >
                  <span style={{ fontSize: 10, color: 'var(--muted, #94a3b8)', display: 'block', marginBottom: 4 }}>
                    LAST LOCATION SYNC
                  </span>
                  <span style={{ fontSize: 12, fontWeight: 600 }}>
                    {tripData.lastUpdated
                      ? new Intl.DateTimeFormat(undefined, {
                          hour: 'numeric',
                          minute: 'numeric',
                          second: 'numeric',
                        }).format(new Date(tripData.lastUpdated))
                      : 'Live'}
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
                <strong>Privacy Protected:</strong> This link transmits only anonymized journey progress and GPS coordinates.
                Account credentials, contacts, and personal information are strictly concealed.
              </span>
            </div>
          </>
        ) : null}
      </main>
    </div>
  )
}
