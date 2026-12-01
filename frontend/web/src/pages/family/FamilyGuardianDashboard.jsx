import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Clock3,
  HeartHandshake,
  MapPin,
  Navigation,
  Radio,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Users,
} from 'lucide-react'
import { useAuth } from '../../context/useAuth'
import PageHeader, { CardTitle } from '../../components/PageHeader'
import SafetyMap from '../../components/maps/SafetyMap'
import familyService from '../../services/familyService'
import { isMockEnabled } from '../../config/apiConfig'

function formatGreetingName(name, fallback = 'Guardian') {
  if (!name || typeof name !== 'string') return fallback
  const first = name.trim().split(/\s+/)[0]
  if (!first) return fallback
  return first.charAt(0).toUpperCase() + first.slice(1).toLowerCase()
}

function formatTimestamp(ts) {
  if (!ts) return 'No location timestamp recorded'
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ts))
  } catch {
    return String(ts)
  }
}

function LocationBadge({ status }) {
  if (status === 'live') {
    return (
      <span className="pill pill-accent" style={{ fontSize: 9 }}>
        <Radio size={10} /> LIVE LOCATION
      </span>
    )
  }
  if (status === 'last_known') {
    return (
      <span className="pill" style={{ fontSize: 9 }}>
        <Clock3 size={10} /> LAST KNOWN LOCATION
      </span>
    )
  }
  return (
    <span className="pill" style={{ fontSize: 9, opacity: 0.75 }}>
      LOCATION UNAVAILABLE
    </span>
  )
}

function Metric({ label, value, foot, icon: Icon }) {
  return (
    <article className="panel stat-card">
      <div className="stat-top">
        <span>{label}</span>
        <span className="stat-icon">
          <Icon size={17} />
        </span>
      </div>
      <div className="stat-value">{value}</div>
      <div className="stat-foot">{foot}</div>
    </article>
  )
}

function FamilyGuardianDashboard() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const isMock = isMockEnabled()
  const greetingName = formatGreetingName(user?.name, 'Guardian')

  const [travellers, setTravellers] = useState([])
  const [sharedTrips, setSharedTrips] = useState([])
  const [alerts, setAlerts] = useState([])
  const [pendingInvites, setPendingInvites] = useState([])
  const [isLoading, setIsLoading] = useState(!isMock)
  const [error, setError] = useState('')

  const loadGuardianData = async () => {
    if (isMock) return
    setIsLoading(true)
    setError('')
    try {
      const [connectedRes, tripsRes, alertsRes, invitesRes] = await Promise.all([
        familyService.listConnectedTravellers(),
        familyService.getFamilySharedTrips(),
        familyService.getSafetyAlerts(),
        familyService.listInvitations().catch(() => []),
      ])
      setTravellers(connectedRes || [])
      setSharedTrips(tripsRes || [])
      setAlerts(alertsRes || [])
      setPendingInvites((invitesRes || []).filter((inv) => inv.status === 'pending'))
    } catch (err) {
      setError(err.message || 'Unable to load guardian monitoring data.')
    } finally {
      setIsLoading(false)
    }
  }

  useEffect(() => {
    loadGuardianData()
  }, [isMock, user?.id])

  const sosAlertsCount = alerts.filter((a) => a.alert_type === 'sos').length

  return (
    <>
      <PageHeader
        eyebrow="Family Guardian · Overview"
        title={`Good to see you, ${greetingName}.`}
        description={
          isMock
            ? 'Monitor shared loved-one journeys in local demonstration mode.'
            : 'Monitor explicitly authorized trips, last reported locations, and safety alerts from connected travellers.'
        }
        action={
          !isMock && (
            <button
              type="button"
              className="btn btn-quiet"
              onClick={loadGuardianData}
              disabled={isLoading}
            >
              <RefreshCw size={14} /> {isLoading ? 'Refreshing...' : 'Refresh'}
            </button>
          )
        }
      />

      {error && (
        <div className="notice" role="alert" style={{ marginBottom: 14, borderColor: 'var(--coral)' }}>
          <AlertTriangle size={15} color="var(--coral)" />
          <span>{error}</span>
        </div>
      )}

      {pendingInvites.length > 0 && (
        <div
          className="panel panel-pad"
          style={{
            marginBottom: 16,
            borderColor: 'var(--accent)',
            background: 'rgba(100, 226, 186, 0.06)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 10,
          }}
        >
          <div>
            <strong style={{ fontSize: 13 }}>
              {pendingInvites.length} Pending Guardian Invitation{pendingInvites.length > 1 ? 's' : ''}
            </strong>
            <p className="muted" style={{ fontSize: 11, margin: '3px 0 0' }}>
              Enter the secure invitation token shared by {pendingInvites[0].traveller_name || 'your traveller'} to establish access.
            </p>
          </div>
          <button type="button" className="btn btn-primary" onClick={() => navigate('/family')}>
            Accept Invitation <ArrowRight size={14} />
          </button>
        </div>
      )}

      <section className="grid stats" aria-label="Guardian overview">
        <Metric
          label="Connected travellers"
          value={isMock ? 'Demo' : travellers.length}
          foot={isMock ? 'Local demo circle' : travellers.length ? 'Active guardian links' : 'Accept an invite to connect'}
          icon={Users}
        />
        <Metric
          label="Shared active trips"
          value={isMock ? 0 : sharedTrips.length}
          foot={isMock ? 'Controlled token monitoring' : sharedTrips.length ? 'Explicitly shared with you' : 'No active trips right now'}
          icon={Navigation}
        />
        <Metric
          label="Safety alerts"
          value={isMock ? 0 : alerts.length}
          foot={sosAlertsCount > 0 ? `${sosAlertsCount} SOS alert(s) active` : 'Authorized alerts only'}
          icon={sosAlertsCount > 0 ? ShieldAlert : ShieldCheck}
        />
        <Metric
          label="Access scope"
          value={<span style={{ color: 'var(--accent)' }}>Read-only</span>}
          foot={isMock ? 'Browser demo session' : 'Backend-enforced permissions'}
          icon={HeartHandshake}
        />
      </section>

      <section className="grid main-split" style={{ marginTop: 16 }}>
        <div className="grid" style={{ alignContent: 'start', gap: 16 }}>
          <article className="panel panel-pad">
            <CardTitle
              title={isMock ? 'Family Guardian Portal' : 'Authorized Shared Trips'}
              detail={isMock ? 'Read-only preview for general situational awareness' : 'Only journeys explicitly shared by connected travellers appear here'}
              action={
                <button className="btn btn-quiet" type="button" onClick={() => navigate('/family')}>
                  {isMock ? 'Open family tracking monitor' : 'Open Shared Trips'} <ArrowRight size={14} />
                </button>
              }
            />

            {isMock ? (
              <div className="empty-state" style={{ minHeight: 130 }}>
                <HeartHandshake size={22} />
                <strong>Demo Guardian Workspace</strong>
                <span>Open Shared Trips to enter a local demonstration share token.</span>
              </div>
            ) : isLoading ? (
              <p className="muted" style={{ fontSize: 12 }}>Loading authorized trips...</p>
            ) : sharedTrips.length === 0 ? (
              <div className="empty-state" style={{ minHeight: 130 }}>
                <Navigation size={22} />
                <strong>No shared active trips</strong>
                <span>
                  {travellers.length === 0
                    ? 'Connect with a traveller via a secure guardian invitation to view their shared journeys.'
                    : 'Your connected travellers do not have any active shared trips at the moment.'}
                </span>
              </div>
            ) : (
              <div className="grid" style={{ gap: 10 }}>
                {sharedTrips.map((trip) => (
                  <div
                    key={trip.trip_id}
                    className="row-card"
                    style={{
                      flexDirection: 'column',
                      alignItems: 'stretch',
                      gap: 8,
                      borderLeft: trip.active_sos
                        ? '3px solid var(--coral)'
                        : '3px solid var(--accent)',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                      <div>
                        <strong style={{ fontSize: 13 }}>{trip.traveller_name}</strong>
                        <span className="muted" style={{ display: 'block', fontSize: 11 }}>
                          Destination: {trip.destination_name || 'Authorized route (no destination label)'}
                        </span>
                      </div>
                      <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                        <span className="pill pill-accent" style={{ fontSize: 9 }}>
                          {String(trip.status || 'active').toUpperCase()}
                        </span>
                        <LocationBadge status={trip.location_status} />
                        {trip.active_sos && (
                          <span className="pill pill-coral" style={{ fontSize: 9 }}>
                            SOS ALERT
                          </span>
                        )}
                      </div>
                    </div>

                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14, fontSize: 11 }} className="muted">
                      <span>
                        <MapPin size={12} style={{ verticalAlign: '-2px' }} />{' '}
                        {trip.last_lat !== null && trip.last_lng !== null
                          ? `${trip.location_status === 'live' ? 'Live' : 'Last known'}: ${trip.last_lat.toFixed(5)}, ${trip.last_lng.toFixed(5)}`
                          : 'Coordinates not reported or not authorized'}
                      </span>
                      <span>
                        <Clock3 size={12} style={{ verticalAlign: '-2px' }} /> Updated: {formatTimestamp(trip.last_seen_at)}
                      </span>
                      {trip.origin_lat !== null && trip.origin_lng !== null && (
                        <span>
                          Origin: {trip.origin_lat.toFixed(4)}, {trip.origin_lng.toFixed(4)}
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </article>

          {!isMock && (
            <article className="panel panel-pad">
              <CardTitle
                title="Situational Map Reference"
                detail="Regional hazard advisories (never displays fabricated traveller GPS)"
              />
              <SafetyMap />
            </article>
          )}
        </div>

        <div className="grid" style={{ alignContent: 'start', gap: 16 }}>
          <article className="panel panel-pad">
            <CardTitle
              title="Connected Travellers"
              detail="Verified guardian relationships"
              action={
                <button className="btn btn-quiet" type="button" onClick={() => navigate('/family/travellers')}>
                  Manage <ArrowRight size={14} />
                </button>
              }
            />
            {travellers.length === 0 ? (
              <div className="empty-state" style={{ minHeight: 105 }}>
                <Users size={20} />
                <strong>No connected travellers yet</strong>
                <span style={{ fontSize: 11 }}>Accept a traveller&apos;s guardian invitation on the Connected Travellers page.</span>
              </div>
            ) : (
              <div className="grid" style={{ gap: 8 }}>
                {travellers.map((rel) => (
                  <div key={rel.id} className="row-card">
                    <span className="row-icon">
                      <HeartHandshake size={16} />
                    </span>
                    <span className="row-main">
                      <strong>{rel.traveller_name || 'Connected Traveller'}</strong>
                      <span style={{ fontSize: 10 }}>
                        {[
                          rel.can_view_trips && 'Trips',
                          rel.can_view_live_location && 'Location',
                          rel.can_receive_sos && 'SOS',
                        ]
                          .filter(Boolean)
                          .join(' · ') || 'Limited access'}
                      </span>
                    </span>
                    <span className="pill pill-accent" style={{ fontSize: 9 }}>ACTIVE</span>
                  </div>
                ))}
              </div>
            )}
          </article>

          <article className="panel panel-pad">
            <CardTitle
              title="Safety & SOS Alerts"
              detail="Authorized alerts for connected travellers"
              action={
                <button className="btn btn-quiet" type="button" onClick={() => navigate('/family/alerts')}>
                  View All <ArrowRight size={14} />
                </button>
              }
            />
            {alerts.length === 0 ? (
              <div className="empty-state" style={{ minHeight: 105 }}>
                <ShieldCheck size={20} />
                <strong>No active safety alerts</strong>
                <span style={{ fontSize: 11 }}>SOS alerts and route deviations from authorized travellers appear here.</span>
              </div>
            ) : (
              <div className="grid" style={{ gap: 8 }}>
                {alerts.slice(0, 5).map((alert) => (
                  <div
                    key={alert.id}
                    className="row-card"
                    style={{
                      borderLeft:
                        alert.alert_type === 'sos' ? '3px solid var(--coral)' : '3px solid var(--gold)',
                    }}
                  >
                    <span className="row-main">
                      <strong>{alert.traveller_name}</strong>
                      <span style={{ fontSize: 11 }}>{alert.message}</span>
                      <span className="muted" style={{ fontSize: 10 }}>
                        {formatTimestamp(alert.created_at)}
                        {alert.lat !== null && alert.lng !== null
                          ? ` · Last known: ${alert.lat.toFixed(4)}, ${alert.lng.toFixed(4)}`
                          : ' · No GPS coordinates reported'}
                      </span>
                    </span>
                  </div>
                ))}
              </div>
            )}
          </article>

          <div className="notice">
            <Activity size={15} />
            <span>
              {isMock
                ? 'Demo mode: no live backend relationships are queried in browser-only mode.'
                : 'Privacy enforced by RakshaPath: you only see travellers who explicitly invited your account, and revoking access immediately stops sharing.'}
            </span>
          </div>
        </div>
      </section>
    </>
  )
}

export default FamilyGuardianDashboard
