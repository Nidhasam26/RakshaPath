import { useState, useEffect, lazy, Suspense } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Check,
  ClipboardList,
  Clock3,
  Compass,
  Download,
  FileText,
  Filter,
  History,
  Layers,
  MapPin,
  Printer,
  Radio,
  RefreshCw,
  RotateCcw,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Siren,
  Users,
  X,
} from 'lucide-react'
import useLocalStorage from '../../hooks/useLocalStorage'
import PageHeader from '../../components/PageHeader'
import { demoPoliceAlerts } from '../../data/demoData'
import policeService, { mapBackendIncidentToAlert } from '../../services/policeService'
import { isMockEnabled } from '../../config/apiConfig'

const PoliceAnalyticsCharts = lazy(() => import('../../components/police/PoliceAnalyticsCharts'))
const PoliceIncidentMap = lazy(() => import('../../components/police/PoliceIncidentMap'))

const SEVERITY_COLORS = {
  Critical: '#ff4d4d',
  High: '#ff8c42',
  Medium: '#ffc66d',
  Low: '#4facfe',
}

function mapRawPoliceStatus(rawStatus) {
  const norm = String(rawStatus || '').toLowerCase()
  if (norm === 'acknowledged') return 'Acknowledged'
  if (norm === 'dispatched' || norm === 'in_progress') return 'In Progress'
  if (norm === 'under_investigation') return 'Under Investigation'
  if (norm === 'resolved') return 'Resolved'
  if (norm === 'reopened') return 'Reopened'
  return 'New'
}

function getStatusBadgeClass(status) {
  switch (status) {
    case 'New':
    case 'Open':
      return 'pill-coral'
    case 'Acknowledged':
      return 'pill-quiet'
    case 'Under Investigation':
      return 'pill-accent'
    case 'In Progress':
      return 'pill-quiet'
    case 'Resolved':
      return 'pill-accent'
    case 'Reopened':
      return 'pill-coral'
    default:
      return 'pill-quiet'
  }
}

function getTravellerStatusPill(status) {
  switch (status) {
    case 'SOS Active':
      return { bg: 'rgba(255, 77, 77, 0.2)', color: '#ff4d4d', border: '1px solid rgba(255,77,77,0.4)', icon: ShieldAlert }
    case 'Incident Open':
      return { bg: 'rgba(255, 140, 66, 0.2)', color: '#ff8c42', border: '1px solid rgba(255,140,66,0.4)', icon: Siren }
    case 'Location Sharing Active':
      return { bg: 'rgba(79, 172, 254, 0.2)', color: '#4facfe', border: '1px solid rgba(79,172,254,0.4)', icon: Radio }
    case 'Location Unavailable':
      return { bg: 'rgba(150, 150, 150, 0.15)', color: '#999', border: '1px solid rgba(150,150,150,0.3)', icon: AlertTriangle }
    case 'No Active Alert':
    default:
      return { bg: 'rgba(45, 226, 176, 0.15)', color: '#2de2b0', border: '1px solid rgba(45,226,176,0.3)', icon: ShieldCheck }
  }
}

function PoliceDashboard({ overview: propOverview = false }) {
  const mockMode = isMockEnabled()
  const [searchParams, setSearchParams] = useSearchParams()
  const tabParam = searchParams.get('tab') || searchParams.get('view') || (propOverview ? 'overview' : 'live')

  const [mockAlerts, setMockAlerts] = useLocalStorage('rakshapath_police_alerts', demoPoliceAlerts)
  const [liveAlerts, setLiveAlerts] = useState([])
  const alerts = mockMode ? mockAlerts : liveAlerts
  const setAlerts = mockMode ? setMockAlerts : setLiveAlerts

  const [isLoading, setIsLoading] = useState(!mockMode)
  const [error, setError] = useState(null)
  const [statusFilter, setStatusFilter] = useState('All')
  const [severityFilter, setSeverityFilter] = useState('All')
  const [categoryFilter, setCategoryFilter] = useState('All')
  const [selectedId, setSelectedId] = useState(mockMode ? mockAlerts[0]?.id : null)

  // Platform overview & stats
  const [travellersOverview, setTravellersOverview] = useState(null)
  const [overviewLoading, setOverviewLoading] = useState(false)
  const [travellerSearch, setTravellerSearch] = useState('')

  // Incident action forms state
  const [investigationNotesInput, setInvestigationNotesInput] = useState('')
  const [showInvestigationForm, setShowInvestigationForm] = useState(false)
  const [resolutionNotesInput, setResolutionNotesInput] = useState('')
  const [showResolutionForm, setShowResolutionForm] = useState(false)
  const [reopenReasonInput, setReopenReasonInput] = useState('')
  const [showReopenForm, setShowReopenForm] = useState(false)
  const [actionInProgress, setActionInProgress] = useState(false)

  // Incident Resolution Report modal state
  const [reportModalData, setReportModalData] = useState(null)
  const [reportLoading, setReportLoading] = useState(false)

  const loadOverviewData = async () => {
    if (mockMode) return
    setOverviewLoading(true)
    try {
      const data = await policeService.fetchTravellersOverview()
      setTravellersOverview(data)
    } catch (err) {
      console.warn('Failed to load traveller safety overview:', err)
    } finally {
      setOverviewLoading(false)
    }
  }

  const loadIncidents = async (selectFirst = false) => {
    if (mockMode) return
    setIsLoading(true)
    setError(null)
    try {
      const remoteAlerts = await policeService.fetchIncidents()
      if (Array.isArray(remoteAlerts)) {
        setLiveAlerts(remoteAlerts)
        if (selectFirst && remoteAlerts[0]) {
          setSelectedId(remoteAlerts[0].id)
        }
      }
    } catch (err) {
      setError(err.message || 'Failed to fetch police incidents.')
    } finally {
      setIsLoading(false)
    }
  }

  useEffect(() => {
    if (mockMode) return undefined

    let isMounted = true
    loadIncidents(true)
    loadOverviewData()

    const disconnect = policeService.connectWebSocket((event, data) => {
      if (!isMounted || !data) return
      if (event === 'incident_created') {
        const mapped = mapBackendIncidentToAlert(data)
        if (!mapped) return
        setLiveAlerts((prev) => {
          if (prev.some((a) => a.id === mapped.id)) return prev
          return [mapped, ...prev]
        })
        setSelectedId((prev) => prev || mapped.id)
        loadOverviewData()
      } else if (event === 'incident_updated' || event === 'status_changed') {
        setLiveAlerts((prev) =>
          prev.map((item) => {
            const matchesId = data.id && String(item.id) === String(data.id)
            const matchesSos = data.sos_id && item.sosId && String(item.sosId) === String(data.sos_id)
            if (!matchesId && !matchesSos) return item
            const displayStatus = mapRawPoliceStatus(data.status)
            const historyEntry = {
              action: data.cancelled
                ? 'SOS Cancelled by Traveller (Auto-Resolved)'
                : `Status updated to ${displayStatus}`,
              time: data.updated_at || new Date().toISOString(),
              by: data.acknowledged_by || data.assigned_officer || 'Live Dispatch Stream',
            }
            return {
              ...item,
              status: displayStatus,
              history: [...(Array.isArray(item.history) ? item.history : []), historyEntry],
            }
          })
        )
        loadOverviewData()
      }
    })

    return () => {
      isMounted = false
      disconnect()
    }
  }, [mockMode])

  // Change tab helper
  const handleTabSelect = (tabKey) => {
    setSearchParams({ tab: tabKey })
    setShowInvestigationForm(false)
    setShowResolutionForm(false)
    setShowReopenForm(false)
  }

  // Active / Tab-based alert filtering
  const visible = alerts.filter((item) => {
    // Tab filter
    if (tabParam === 'live' && item.status === 'Resolved') return false
    if (tabParam === 'resolved' && item.status !== 'Resolved') return false

    // Secondary filters
    const itemSeverity = item.severity || (item.category === 'Hazard Report' ? 'Medium' : 'Critical')
    const itemCategory = item.category || (item.id?.startsWith('sos-') || item.name?.includes('SOS') ? 'SOS Emergency' : 'General')

    if (statusFilter !== 'All' && item.status !== statusFilter) return false
    if (severityFilter !== 'All' && itemSeverity !== severityFilter) return false
    if (categoryFilter !== 'All' && itemCategory !== categoryFilter) return false
    return true
  })

  const selected = visible.find((item) => item.id === selectedId) || visible[0] || alerts[0]

  // Status and Incident Action Handlers
  const handleAcknowledge = async (incidentId) => {
    setActionInProgress(true)
    setError(null)
    try {
      if (!mockMode) {
        const updated = await policeService.acknowledgeIncident(incidentId)
        setLiveAlerts((items) => items.map((i) => (i.id === incidentId ? updated : i)))
        await loadOverviewData()
      } else {
        setAlerts((items) =>
          items.map((item) =>
            item.id === incidentId
              ? {
                  ...item,
                  status: 'Acknowledged',
                  history: [
                    ...(item.history || []),
                    { action: 'Acknowledged', time: new Date().toISOString(), by: 'Police Operator' },
                  ],
                }
              : item
          )
        )
      }
    } catch (err) {
      setError(err.message || 'Failed to acknowledge incident.')
    } finally {
      setActionInProgress(false)
    }
  }

  const handleInvestigate = async (incidentId) => {
    if (!investigationNotesInput.trim()) {
      setError('Please provide investigation findings or initial notes.')
      return
    }
    setActionInProgress(true)
    setError(null)
    try {
      if (!mockMode) {
        const updated = await policeService.investigateIncident(incidentId, {
          investigation_notes: investigationNotesInput.trim(),
        })
        setLiveAlerts((items) => items.map((i) => (i.id === incidentId ? updated : i)))
        setShowInvestigationForm(false)
        setInvestigationNotesInput('')
        await loadOverviewData()
      } else {
        setAlerts((items) =>
          items.map((item) =>
            item.id === incidentId
              ? {
                  ...item,
                  status: 'Under Investigation',
                  investigationNotes: investigationNotesInput.trim(),
                  history: [
                    ...(item.history || []),
                    {
                      action: 'Under Investigation',
                      time: new Date().toISOString(),
                      by: 'Investigating Officer',
                      note: investigationNotesInput.trim(),
                    },
                  ],
                }
              : item
          )
        )
        setShowInvestigationForm(false)
        setInvestigationNotesInput('')
      }
    } catch (err) {
      setError(err.message || 'Failed to record investigation notes.')
    } finally {
      setActionInProgress(false)
    }
  }

  const handleDispatchProgress = async (incidentId) => {
    setActionInProgress(true)
    setError(null)
    try {
      if (!mockMode) {
        const updated = await policeService.updateIncidentStatus(incidentId, 'In Progress')
        setLiveAlerts((items) => items.map((i) => (i.id === incidentId ? updated : i)))
        await loadOverviewData()
      } else {
        setAlerts((items) =>
          items.map((item) =>
            item.id === incidentId
              ? {
                  ...item,
                  status: 'In Progress',
                  history: [
                    ...(item.history || []),
                    { action: 'Dispatched / In Progress', time: new Date().toISOString(), by: 'Dispatcher' },
                  ],
                }
              : item
          )
        )
      }
    } catch (err) {
      setError(err.message || 'Failed to update incident to in-progress.')
    } finally {
      setActionInProgress(false)
    }
  }

  const handleResolve = async (incidentId) => {
    const notesToUse = resolutionNotesInput.trim() || 'Incident resolved by field console.'
    if (!mockMode && !resolutionNotesInput.trim() && !showResolutionForm) {
      setShowResolutionForm(true)
      return
    }
    setActionInProgress(true)
    setError(null)
    try {
      if (!mockMode) {
        const updated = await policeService.resolveIncident(incidentId, {
          resolution_notes: notesToUse,
        })
        setLiveAlerts((items) => items.map((i) => (i.id === incidentId ? updated : i)))
        setShowResolutionForm(false)
        setResolutionNotesInput('')
        await loadOverviewData()
      } else {
        setAlerts((items) =>
          items.map((item) =>
            item.id === incidentId
              ? {
                  ...item,
                  status: 'Resolved',
                  resolutionNotes: notesToUse,
                  history: [
                    ...(item.history || []),
                    {
                      action: 'Incident Resolved',
                      status: 'Resolved',
                      time: new Date().toISOString(),
                      by: 'Field Console',
                      note: notesToUse,
                    },
                  ],
                }
              : item
          )
        )
        setShowResolutionForm(false)
        setResolutionNotesInput('')
      }
    } catch (err) {
      setError(err.message || 'Failed to resolve incident.')
    } finally {
      setActionInProgress(false)
    }
  }

  const handleReopen = async (incidentId) => {
    if (!reopenReasonInput.trim()) {
      setError('Please provide a reason to reopen this incident.')
      return
    }
    setActionInProgress(true)
    setError(null)
    try {
      if (!mockMode) {
        const updated = await policeService.reopenIncident(incidentId, {
          reopen_reason: reopenReasonInput.trim(),
        })
        setLiveAlerts((items) => items.map((i) => (i.id === incidentId ? updated : i)))
        setShowReopenForm(false)
        setReopenReasonInput('')
        await loadOverviewData()
      } else {
        setAlerts((items) =>
          items.map((item) =>
            item.id === incidentId
              ? {
                  ...item,
                  status: 'Reopened',
                  history: [
                    ...(item.history || []),
                    {
                      action: 'Incident Reopened',
                      time: new Date().toISOString(),
                      by: 'Supervisor',
                      note: reopenReasonInput.trim(),
                    },
                  ],
                }
              : item
          )
        )
        setShowReopenForm(false)
        setReopenReasonInput('')
      }
    } catch (err) {
      setError(err.message || 'Failed to reopen incident.')
    } finally {
      setActionInProgress(false)
    }
  }

  const handleViewReport = async (incidentId) => {
    setReportLoading(true)
    setError(null)
    try {
      if (!mockMode) {
        const report = await policeService.fetchIncidentReport(incidentId)
        setReportModalData(report)
      } else {
        const inc = alerts.find((a) => String(a.id) === String(incidentId))
        setReportModalData({
          incident_id: inc?.id || incidentId,
          incident_number: inc?.incidentNumber || 'RP-SIM-001',
          incident_type: 'sos',
          status: inc?.status || 'Resolved',
          severity: inc?.severity || 'Critical',
          created_at: inc?.timestamp || new Date().toISOString(),
          resolved_at: inc?.resolvedAt || new Date().toISOString(),
          duration_minutes: 18.5,
          traveller: {
            name: inc?.name || 'Demo Traveller',
            email: 'traveller@rakshapath.local',
            phone: inc?.phone || 'Verified',
          },
          timeline: inc?.history || [],
          investigation_notes: inc?.investigationNotes || 'Routine triage conducted.',
          resolution_notes: inc?.resolutionNotes || 'Situation stabilized and verified.',
          resolved_by: inc?.resolvedBy || 'Police Operator',
        })
      }
    } catch (err) {
      setError(err.message || 'Failed to retrieve incident resolution report.')
    } finally {
      setReportLoading(false)
    }
  }

  const handleDownloadReportJson = () => {
    if (!reportModalData) return
    const blob = new Blob([JSON.stringify(reportModalData, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `Incident_Report_${reportModalData.incident_number || reportModalData.incident_id}.json`
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(url)
  }

  // Filtered travellers list for table
  const rawTravellers = travellersOverview?.traveller_safety_list || travellersOverview?.travellers || []
  const filteredTravellers = rawTravellers.filter((t) => {
    if (!travellerSearch.trim()) return true
    const term = travellerSearch.toLowerCase()
    const safetyStatus = t.status || t.safety_status || ''
    return (
      (t.name && t.name.toLowerCase().includes(term)) ||
      (t.email && t.email.toLowerCase().includes(term)) ||
      safetyStatus.toLowerCase().includes(term)
    )
  })

  // Compute platform metrics from backend response or fallback to local alert data
  const stats = travellersOverview
    ? {
        total_travellers:
          travellersOverview.total_registered_travellers ??
          travellersOverview.stats?.total_travellers ??
          rawTravellers.length,
        active_journeys: travellersOverview.active_journeys ?? 0,
        active_sos: travellersOverview.active_sos_incidents ?? 0,
        open_incidents: travellersOverview.open_incidents ?? 0,
        resolved_incidents: travellersOverview.resolved_incidents ?? 0,
        active_live_location_shares: travellersOverview.active_location_shares ?? 0,
      }
    : {
        total_travellers: rawTravellers.length || 1,
        active_journeys: 0,
        active_sos: alerts.filter((a) => a.status === 'New' || a.status === 'Open').length,
        open_incidents: alerts.filter((a) => a.status !== 'Resolved').length,
        resolved_incidents: alerts.filter((a) => a.status === 'Resolved').length,
        active_live_location_shares: 0,
      }

  const selectedSeverity = selected?.severity || (selected?.category === 'Hazard Report' ? 'Medium' : 'Critical')
  const selectedHistory = Array.isArray(selected?.history) ? selected.history : []

  return (
    <>
      <PageHeader
        eyebrow="Emergency Response Command · Authorized Law Enforcement Portal"
        title="Police Operations Dashboard"
        description="Real-time incident triage, verified platform traveller safety monitoring, and authorized emergency response."
        action={
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <button
              type="button"
              className="btn btn-secondary"
              style={{ fontSize: 11, padding: '4px 10px' }}
              onClick={() => {
                loadIncidents()
                loadOverviewData()
              }}
              title="Refresh Telemetry"
            >
              <RefreshCw size={12} className={isLoading || overviewLoading ? 'spin' : ''} /> Refresh
            </button>
            <span className="badge-demo" style={{ background: 'rgba(45,226,176,0.15)', color: 'var(--accent)', borderColor: 'rgba(45,226,176,0.3)' }}>
              <Radio size={12} /> {mockMode ? 'SIMULATED FEED' : 'SECURE FEED'}
            </span>
          </div>
        }
      />

      {error && (
        <div
          role="alert"
          className="panel panel-pad"
          style={{ marginBottom: 16, borderColor: 'rgba(255, 90, 79, 0.4)', background: 'rgba(255, 90, 79, 0.08)', color: '#ff6b6b', fontSize: 13, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}
        >
          <span>{error}</span>
          <button type="button" className="btn-link" onClick={() => setError(null)} style={{ color: '#ff6b6b' }}>
            <X size={15} />
          </button>
        </div>
      )}

      {/* Main Operations Navigation Tabs */}
      <section className="panel" style={{ padding: '6px 12px', marginBottom: 16, display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', background: 'rgba(255,255,255,0.015)' }}>
        {[
          { key: 'overview', label: 'Overview', icon: LayoutDashboardIcon },
          { key: 'live', label: 'Live Incidents', icon: Activity, count: stats.open_incidents },
          { key: 'all', label: 'All Incidents', icon: Siren, count: alerts.length },
          { key: 'resolved', label: 'Resolved Cases', icon: ShieldCheck, count: stats.resolved_incidents },
          { key: 'reports', label: 'Incident Reports', icon: ClipboardList },
          { key: 'analytics', label: 'Analytics', icon: Compass },
        ].map(({ key, label, icon: Icon, count }) => {
          const isActive = tabParam === key
          return (
            <button
              key={key}
              type="button"
              className={`tab ${isActive ? 'active' : ''}`}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                padding: '6px 14px',
                fontSize: 12,
                borderRadius: 6,
                cursor: 'pointer',
              }}
              onClick={() => handleTabSelect(key)}
            >
              <Icon size={14} />
              <span>{label}</span>
              {typeof count === 'number' && (
                <span
                  style={{
                    fontSize: 10,
                    fontWeight: 700,
                    padding: '1px 6px',
                    borderRadius: 10,
                    background: isActive ? 'var(--accent)' : 'rgba(255,255,255,0.08)',
                    color: isActive ? '#0d1117' : 'var(--text-color)',
                  }}
                >
                  {count}
                </span>
              )}
            </button>
          )
        })}
      </section>

      {/* Real Platform Statistics Cards */}
      <section className="grid stats" style={{ marginBottom: 16 }}>
        {[
          ['Total Travellers', stats.total_travellers, Users, 'Registered on platform'],
          ['Active Journeys', stats.active_journeys, Activity, 'Currently in transit'],
          ['Active SOS', stats.active_sos, ShieldAlert, stats.active_sos > 0 ? 'CRITICAL DISPATCH REQUIRED' : 'No emergency distress', stats.active_sos > 0 ? '#ff4d4d' : undefined],
          ['Open Incidents', stats.open_incidents, Siren, 'Awaiting resolution'],
          ['Resolved Cases', stats.resolved_incidents, ShieldCheck, 'Successfully closed'],
          ['Active Live Shares', stats.active_live_location_shares, Radio, 'Family / Police active feeds'],
        ].map(([label, value, Icon, note, highlightColor]) => (
          <article className="panel stat-card" key={label} style={highlightColor ? { borderColor: highlightColor, background: 'rgba(255,77,77,0.04)' } : undefined}>
            <div className="stat-top">
              <span>{label}</span>
              <span className="stat-icon" style={highlightColor ? { color: highlightColor } : undefined}>
                <Icon size={17} />
              </span>
            </div>
            <div className="stat-value" style={highlightColor ? { color: highlightColor } : undefined}>
              {value}
            </div>
            <div className="stat-foot" style={highlightColor ? { color: highlightColor, fontWeight: 600 } : undefined}>
              {note}
            </div>
          </article>
        ))}
      </section>

      {/* OVERVIEW TAB: Traveller Safety Overview Table */}
      {(tabParam === 'overview' || propOverview) && (
        <section className="panel panel-pad" style={{ marginBottom: 16 }}>
          <div className="panel-head" style={{ marginBottom: 14 }}>
            <div>
              <h2 style={{ fontSize: 16, margin: 0, display: 'flex', alignItems: 'center', gap: 6 }}>
                <Users size={16} /> Traveller Safety Overview
              </h2>
              <p className="muted" style={{ fontSize: 12, margin: '3px 0 0' }}>
                Platform-wide registered traveller status directory. Unrestricted tracking is prohibited; explicit statuses reflect verified safety telemetry.
              </p>
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <div style={{ position: 'relative' }}>
                <Search size={13} style={{ position: 'absolute', left: 8, top: '50%', transform: 'translateY(-50%)', color: 'var(--muted)' }} />
                <input
                  type="text"
                  placeholder="Filter travellers..."
                  value={travellerSearch}
                  onChange={(e) => setTravellerSearch(e.target.value)}
                  style={{
                    fontSize: 11,
                    padding: '4px 8px 4px 26px',
                    borderRadius: 4,
                    border: '1px solid var(--line)',
                    background: 'rgba(255,255,255,0.03)',
                    color: 'var(--text-color)',
                  }}
                />
              </div>
              <span className="pill pill-quiet" style={{ fontSize: 10 }}>
                {filteredTravellers.length} travellers
              </span>
            </div>
          </div>

          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12, textAlign: 'left' }}>
              <thead>
                <tr style={{ borderBottom: '1px solid var(--line)', color: 'var(--muted)', fontSize: 11 }}>
                  <th style={{ padding: '8px 10px' }}>TRAVELLER</th>
                  <th style={{ padding: '8px 10px' }}>EMAIL</th>
                  <th style={{ padding: '8px 10px' }}>SAFETY STATUS</th>
                  <th style={{ padding: '8px 10px' }}>ACTIVE JOURNEY</th>
                  <th style={{ padding: '8px 10px' }}>LIVE LOCATION SHARING</th>
                  <th style={{ padding: '8px 10px' }}>LAST ACTIVITY</th>
                </tr>
              </thead>
              <tbody>
                {filteredTravellers.length === 0 ? (
                  <tr>
                    <td colSpan={6} style={{ padding: '24px 10px', textAlign: 'center', color: 'var(--muted)' }}>
                      No traveller records found.
                    </td>
                  </tr>
                ) : (
                  filteredTravellers.map((t, idx) => {
                    const travStatus = t.status || t.safety_status || 'No Active Alert'
                    const pillMeta = getTravellerStatusPill(travStatus)
                    const StatusIcon = pillMeta.icon
                    const hasActiveJourney = t.has_active_trip || Boolean(t.active_journey)
                    const journeyDest = t.active_journey?.destination || (t.has_active_trip ? 'Active Journey' : 'None')
                    return (
                      <tr key={t.user_id || t.id || idx} style={{ borderBottom: '1px solid rgba(255,255,255,0.04)' }}>
                        <td style={{ padding: '8px 10px', fontWeight: 600 }}>{t.name}</td>
                        <td style={{ padding: '8px 10px', color: 'var(--muted)', fontFamily: 'monospace', fontSize: 11 }}>
                          {t.email}
                        </td>
                        <td style={{ padding: '8px 10px' }}>
                          <span
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 5,
                              padding: '2px 8px',
                              borderRadius: 4,
                              background: pillMeta.bg,
                              color: pillMeta.color,
                              border: pillMeta.border,
                              fontSize: 10,
                              fontWeight: 700,
                              textTransform: 'uppercase',
                              letterSpacing: '0.02em',
                            }}
                          >
                            <StatusIcon size={11} /> {travStatus}
                          </span>
                        </td>
                        <td style={{ padding: '8px 10px' }}>
                          {hasActiveJourney ? (
                            <span style={{ fontSize: 11, color: 'var(--accent)' }}>
                              {journeyDest}
                            </span>
                          ) : (
                            <span style={{ fontSize: 11, color: 'var(--muted)' }}>None</span>
                          )}
                        </td>
                        <td style={{ padding: '8px 10px' }}>
                          {t.has_live_share || t.has_active_share ? (
                            <span className="pill pill-accent" style={{ fontSize: 9 }}>
                              ACTIVE SHARE
                            </span>
                          ) : (
                            <span style={{ fontSize: 11, color: 'var(--muted)' }}>Inactive</span>
                          )}
                        </td>
                        <td style={{ padding: '8px 10px', fontSize: 11, color: 'var(--muted)' }}>
                          {t.last_updated_at || t.last_seen
                            ? new Date(t.last_updated_at || t.last_seen).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                            : 'Verified Active'}
                        </td>
                      </tr>
                    )
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* ANALYTICS TAB */}
      {tabParam === 'analytics' && (
        <section style={{ marginBottom: 16 }}>
          <Suspense fallback={<div className="panel panel-pad" style={{ minHeight: 200, display: 'flex', alignItems: 'center', justifyContent: 'center' }}><span className="muted">Loading incident analytics...</span></div>}>
            <PoliceAnalyticsCharts incidents={alerts} />
          </Suspense>
        </section>
      )}

      {/* GIS MAP OVERVIEW (Shown on Overview and Live tabs) */}
      {(tabParam === 'overview' || tabParam === 'live') && (
        <section className="panel panel-pad" style={{ marginBottom: 16 }}>
          <div className="panel-head" style={{ marginBottom: 12 }}>
            <div>
              <h3 style={{ fontSize: 16, margin: 0, display: 'flex', alignItems: 'center', gap: 6 }}>
                <Layers size={16} /> Incident GIS Overview
              </h3>
              <p className="muted" style={{ fontSize: 11, margin: '3px 0 0' }}>
                Geographic distribution of verified incidents and active emergency signals.
              </p>
            </div>
            <span className="pill pill-quiet" style={{ fontSize: 10 }}>
              {visible.length} plotted in view
            </span>
          </div>
          <Suspense fallback={<div style={{ minHeight: 340, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(255,255,255,0.02)', borderRadius: 10 }}><span className="muted">Loading incident map...</span></div>}>
            <PoliceIncidentMap
              incidents={visible}
              selectedIncidentId={selected?.id}
              onSelectIncident={(incident) => setSelectedId(incident.id)}
              height="340px"
            />
          </Suspense>
        </section>
      )}

      {/* Incident Queue & Detail Split */}
      <section className="grid main-split">
        {/* Incident Queue Panel */}
        <article className="panel panel-pad">
          <div className="panel-head">
            <div>
              <h2 style={{ fontSize: 16, margin: 0 }}>
                {tabParam === 'resolved'
                  ? 'Resolved Cases'
                  : tabParam === 'reports'
                  ? 'Incident Reports Archive'
                  : 'Assistance & Incident Queue'}
              </h2>
              <p style={{ fontSize: 12, margin: '3px 0 0' }}>
                Select an incident to view full timeline audit trail, review officer notes, or execute triage actions.
              </p>
            </div>

            {/* Status filters */}
            {tabParam !== 'resolved' && (
              <div className="tabs">
                {['All', 'New', 'Acknowledged', 'In Progress', 'Resolved'].map((item) => (
                  <button
                    className={`tab ${statusFilter === item ? 'active' : ''}`}
                    key={item}
                    type="button"
                    onClick={() => setStatusFilter(item)}
                  >
                    {item}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Secondary Filters */}
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: 8,
              alignItems: 'center',
              padding: '8px 10px',
              background: 'rgba(255,255,255,0.02)',
              borderRadius: 8,
              marginBottom: 12,
              border: '1px solid var(--line)',
            }}
          >
            <span style={{ fontSize: 11, color: 'var(--muted)', display: 'flex', alignItems: 'center', gap: 4 }}>
              <Filter size={12} /> Filters:
            </span>

            <select
              aria-label="Filter by severity"
              value={severityFilter}
              onChange={(e) => setSeverityFilter(e.target.value)}
              style={{
                fontSize: 11,
                padding: '3px 8px',
                background: 'var(--card-bg, #111722)',
                border: '1px solid var(--line)',
                borderRadius: 4,
                color: 'var(--text-color, #e6edf3)',
              }}
            >
              <option value="All">All Severities</option>
              <option value="Critical">Critical</option>
              <option value="High">High</option>
              <option value="Medium">Medium</option>
              <option value="Low">Low</option>
            </select>

            <select
              aria-label="Filter by category"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              style={{
                fontSize: 11,
                padding: '3px 8px',
                background: 'var(--card-bg, #111722)',
                border: '1px solid var(--line)',
                borderRadius: 4,
                color: 'var(--text-color, #e6edf3)',
              }}
            >
              <option value="All">All Categories</option>
              <option value="SOS Emergency">SOS Emergency</option>
              <option value="Community Hazard">Community Hazard</option>
              <option value="General">General Assistance</option>
            </select>

            {(statusFilter !== 'All' || severityFilter !== 'All' || categoryFilter !== 'All') && (
              <button
                type="button"
                className="btn-link"
                style={{ fontSize: 10, color: 'var(--coral)', marginLeft: 'auto' }}
                onClick={() => {
                  setStatusFilter('All')
                  setSeverityFilter('All')
                  setCategoryFilter('All')
                }}
              >
                Reset filters
              </button>
            )}
          </div>

          {/* Incident List Rows */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {!visible.length ? (
              <div className="empty-state">
                <ShieldCheck size={21} />
                <strong>No records matching current view</strong>
                <span className="muted" style={{ fontSize: 11 }}>
                  All clear or try adjusting active status and severity filters.
                </span>
              </div>
            ) : (
              visible.map((alert) => {
                const sev = alert.severity || (alert.category === 'Hazard Report' ? 'Medium' : 'Critical')
                const sevColor = SEVERITY_COLORS[sev] || '#ff4d4d'

                return (
                  <button
                    className="row-card"
                    key={alert.id}
                    onClick={() => {
                      setSelectedId(alert.id)
                      setShowInvestigationForm(false)
                      setShowResolutionForm(false)
                      setShowReopenForm(false)
                    }}
                    type="button"
                    style={{
                      width: '100%',
                      border: 0,
                      borderBottom: '1px solid var(--line)',
                      background: selected?.id === alert.id ? 'rgba(45,226,176,.07)' : 'transparent',
                      textAlign: 'left',
                      padding: '8px 10px',
                      borderRadius: 10,
                      cursor: 'pointer',
                    }}
                  >
                    <span
                      className="row-icon"
                      style={{
                        color: alert.status === 'New' || alert.status === 'Open' ? 'var(--coral)' : 'var(--accent)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      <Siren size={17} />
                    </span>

                    <span className="row-main" style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <strong>{alert.name}</strong>
                        <span
                          style={{
                            fontSize: 9,
                            fontWeight: 700,
                            padding: '1px 5px',
                            borderRadius: 4,
                            background: `${sevColor}20`,
                            color: sevColor,
                            textTransform: 'uppercase',
                          }}
                        >
                          {sev}
                        </span>
                        {alert.incidentType && (
                          <span style={{ fontSize: 9, color: 'var(--muted)', textTransform: 'uppercase' }}>
                            ({alert.incidentType})
                          </span>
                        )}
                      </div>
                      <span style={{ fontSize: 11, color: 'var(--muted)', display: 'block', textOverflow: 'ellipsis', overflow: 'hidden', whiteSpace: 'nowrap' }}>
                        {alert.location} · {alert.time}
                      </span>
                    </span>

                    <span className={`pill ${getStatusBadgeClass(alert.status)}`} style={{ fontSize: 10 }}>
                      {alert.status}
                    </span>
                  </button>
                )
              })
            )}
          </div>
        </article>

        {/* Selected Incident Detail Panel */}
        <article className="panel panel-pad" aria-live="polite">
          {selected ? (
            <>
              <div className="panel-head" style={{ marginBottom: 12 }}>
                <div>
                  <h2 style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 17 }}>
                    <ShieldAlert size={18} color={SEVERITY_COLORS[selectedSeverity]} /> Incident Detail
                  </h2>
                  <p style={{ fontFamily: 'monospace', fontSize: 11, margin: '2px 0 0' }}>
                    {selected.id}
                  </p>
                </div>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <span
                    style={{
                      fontSize: 10,
                      fontWeight: 700,
                      padding: '2px 8px',
                      borderRadius: 4,
                      background: `${SEVERITY_COLORS[selectedSeverity]}25`,
                      color: SEVERITY_COLORS[selectedSeverity],
                      textTransform: 'uppercase',
                    }}
                  >
                    {selectedSeverity}
                  </span>
                  <span className={`pill ${getStatusBadgeClass(selected.status)}`}>
                    {selected.status}
                  </span>
                </div>
              </div>

              {/* Category, Type & Coordinates */}
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8, flexWrap: 'wrap' }}>
                <span className="pill pill-quiet" style={{ fontSize: 9 }}>
                  CATEGORY: {selected.category || 'SOS Emergency'}
                </span>
                <span className="pill pill-quiet" style={{ fontSize: 9 }}>
                  TRIGGER: {selected.incidentType || 'SOS Alert'}
                </span>
                <span className="eyebrow" style={{ margin: 0, fontSize: 10 }}>
                  <MapPin size={11} /> VERIFIED INCIDENT TELEMETRY
                </span>
              </div>

              <h3 style={{ margin: '6px 0 2px', fontSize: 15 }}>{selected.location}</h3>
              <div style={{ fontSize: 11, fontFamily: 'monospace', color: 'var(--muted)', marginBottom: 8 }}>
                Coordinates:{' '}
                {selected.hasCoordinates === false
                  ? 'Location Unavailable (GPS coordinates not attached)'
                  : Array.isArray(selected.coords)
                    ? `[${selected.coords[0].toFixed(5)}, ${selected.coords[1].toFixed(5)}]`
                    : 'Location Unavailable'}
              </div>

              <p className="muted" style={{ margin: 0, fontSize: 12, lineHeight: 1.4 }}>
                {selected.detail}
              </p>

              {/* Traveller & Contact Info */}
              <div className="row-card" style={{ marginTop: 12, padding: '8px 12px' }}>
                <span className="row-icon">
                  <Users size={17} />
                </span>
                <span className="row-main">
                  <strong>{selected.travellerName || selected.name}</strong>
                  <span style={{ fontSize: 11, display: 'block', color: 'var(--muted)' }}>
                    {selected.travellerEmail ? `Email: ${selected.travellerEmail}` : selected.phone || 'Verified via emergency credentials'}
                  </span>
                </span>
                <span className="pill" style={{ fontSize: 10 }}>{selected.time}</span>
              </div>

              {/* Existing Officer Notes if any */}
              {selected.investigationNotes && (
                <div style={{ marginTop: 12, padding: '8px 10px', background: 'rgba(79, 172, 254, 0.08)', borderRadius: 6, borderLeft: '3px solid #4facfe' }}>
                  <div style={{ fontSize: 10, fontWeight: 700, color: '#4facfe', textTransform: 'uppercase' }}>
                    Investigation Findings
                  </div>
                  <div style={{ fontSize: 12, marginTop: 3 }}>{selected.investigationNotes}</div>
                </div>
              )}

              {selected.resolutionNotes && (
                <div style={{ marginTop: 12, padding: '8px 10px', background: 'rgba(45, 226, 176, 0.08)', borderRadius: 6, borderLeft: '3px solid #2de2b0' }}>
                  <div style={{ fontSize: 10, fontWeight: 700, color: '#2de2b0', textTransform: 'uppercase' }}>
                    Resolution Summary {selected.resolvedBy ? `(By ${selected.resolvedBy})` : ''}
                  </div>
                  <div style={{ fontSize: 12, marginTop: 3 }}>{selected.resolutionNotes}</div>
                </div>
              )}

              {/* Triage Action Lifecycle Buttons */}
              <div style={{ marginTop: 16 }}>
                <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--muted)', marginBottom: 8, textTransform: 'uppercase' }}>
                  Incident Triage & Investigation Lifecycle
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 8 }}>
                  {/* Acknowledge */}
                  <button
                    className="btn btn-primary"
                    type="button"
                    disabled={actionInProgress || (selected.status !== 'New' && selected.status !== 'Open')}
                    onClick={() => handleAcknowledge(selected.id)}
                  >
                    <Check size={14} /> Acknowledge
                  </button>

                  {/* Investigate */}
                  <button
                    className="btn"
                    type="button"
                    disabled={actionInProgress || selected.status === 'Resolved'}
                    onClick={() => {
                      setShowInvestigationForm(!showInvestigationForm)
                      setShowResolutionForm(false)
                      setShowReopenForm(false)
                    }}
                  >
                    <Activity size={14} /> Investigate
                  </button>

                  {/* Dispatch / In Progress */}
                  <button
                    className="btn"
                    type="button"
                    disabled={actionInProgress || selected.status === 'In Progress' || selected.status === 'Resolved'}
                    onClick={() => handleDispatchProgress(selected.id)}
                  >
                    <Clock3 size={14} /> In Progress
                  </button>

                  {/* Resolve */}
                  <button
                    className="btn btn-secondary"
                    type="button"
                    disabled={actionInProgress || selected.status === 'Resolved'}
                    onClick={() => handleResolve(selected.id)}
                  >
                    <ShieldCheck size={14} /> Resolve Incident
                  </button>

                  {/* Reopen (if resolved) */}
                  {selected.status === 'Resolved' && (
                    <button
                      className="btn"
                      type="button"
                      disabled={actionInProgress}
                      onClick={() => {
                        setShowReopenForm(!showReopenForm)
                        setShowInvestigationForm(false)
                        setShowResolutionForm(false)
                      }}
                    >
                      <RotateCcw size={14} /> Reopen Case
                    </button>
                  )}

                  {/* View Formal Report */}
                  <button
                    className="btn btn-secondary"
                    type="button"
                    disabled={reportLoading}
                    onClick={() => handleViewReport(selected.id)}
                  >
                    <FileText size={14} /> Incident Report
                  </button>
                </div>

                {/* Inline Investigation Form */}
                {showInvestigationForm && (
                  <div style={{ marginTop: 12, padding: 12, background: 'rgba(255,255,255,0.02)', borderRadius: 8, border: '1px solid var(--line)' }}>
                    <label style={{ fontSize: 11, fontWeight: 600, display: 'block', marginBottom: 4 }}>
                      Document Investigation Findings & Officer Notes:
                    </label>
                    <textarea
                      rows={3}
                      style={{ width: '100%', fontSize: 12, padding: 8, borderRadius: 6, border: '1px solid var(--line)', background: 'var(--card-bg, #111722)', color: 'var(--text-color)' }}
                      placeholder="e.g. Dispatched Unit Alpha-4 to location. Traveller verified safe; perimeter assessed..."
                      value={investigationNotesInput}
                      onChange={(e) => setInvestigationNotesInput(e.target.value)}
                    />
                    <div style={{ display: 'flex', gap: 8, marginTop: 8, justifyContent: 'flex-end' }}>
                      <button type="button" className="btn btn-secondary" onClick={() => setShowInvestigationForm(false)}>
                        Cancel
                      </button>
                      <button type="button" className="btn btn-primary" disabled={actionInProgress} onClick={() => handleInvestigate(selected.id)}>
                        Save Investigation Notes
                      </button>
                    </div>
                  </div>
                )}

                {/* Inline Resolution Form */}
                {showResolutionForm && (
                  <div style={{ marginTop: 12, padding: 12, background: 'rgba(45, 226, 176, 0.04)', borderRadius: 8, border: '1px solid rgba(45, 226, 176, 0.3)' }}>
                    <label style={{ fontSize: 11, fontWeight: 600, display: 'block', marginBottom: 4, color: '#2de2b0' }}>
                      Document Final Resolution Report (Closes Active SOS & Incident):
                    </label>
                    <textarea
                      rows={3}
                      style={{ width: '100%', fontSize: 12, padding: 8, borderRadius: 6, border: '1px solid var(--line)', background: 'var(--card-bg, #111722)', color: 'var(--text-color)' }}
                      placeholder="e.g. Officer arrived at scene. Traveller accompanied safely to destination. Incident verified resolved."
                      value={resolutionNotesInput}
                      onChange={(e) => setResolutionNotesInput(e.target.value)}
                    />
                    <div style={{ display: 'flex', gap: 8, marginTop: 8, justifyContent: 'flex-end' }}>
                      <button type="button" className="btn btn-secondary" onClick={() => setShowResolutionForm(false)}>
                        Cancel
                      </button>
                      <button type="button" className="btn btn-primary" disabled={actionInProgress} onClick={() => handleResolve(selected.id)}>
                        Confirm Resolution
                      </button>
                    </div>
                  </div>
                )}

                {/* Inline Reopen Form */}
                {showReopenForm && (
                  <div style={{ marginTop: 12, padding: 12, background: 'rgba(255, 77, 77, 0.04)', borderRadius: 8, border: '1px solid rgba(255, 77, 77, 0.3)' }}>
                    <label style={{ fontSize: 11, fontWeight: 600, display: 'block', marginBottom: 4, color: '#ff6b6b' }}>
                      Reason for Reopening Resolved Incident:
                    </label>
                    <textarea
                      rows={2}
                      style={{ width: '100%', fontSize: 12, padding: 8, borderRadius: 6, border: '1px solid var(--line)', background: 'var(--card-bg, #111722)', color: 'var(--text-color)' }}
                      placeholder="e.g. Supplementary distress call received from guardian; requesting re-verification."
                      value={reopenReasonInput}
                      onChange={(e) => setReopenReasonInput(e.target.value)}
                    />
                    <div style={{ display: 'flex', gap: 8, marginTop: 8, justifyContent: 'flex-end' }}>
                      <button type="button" className="btn btn-secondary" onClick={() => setShowReopenForm(false)}>
                        Cancel
                      </button>
                      <button type="button" className="btn btn-primary" disabled={actionInProgress} onClick={() => handleReopen(selected.id)}>
                        Reopen Incident
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Chronological Incident Timeline Audit Trail */}
              <div style={{ marginTop: 20, borderTop: '1px solid var(--line)', paddingTop: 14 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 600, marginBottom: 8 }}>
                  <History size={13} />
                  <span>Audit Trail & Response Log</span>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 180, overflowY: 'auto' }}>
                  {selectedHistory.length === 0 ? (
                    <div style={{ fontSize: 11, color: 'var(--muted)', fontStyle: 'italic', padding: '4px 0' }}>
                      Initial incident recorded at {selected.time || 'origin'}. No triage actions logged yet.
                    </div>
                  ) : (
                    selectedHistory.map((h, idx) => {
                      const entryTitle = h.action || h.status || 'Status Updated'
                      const rawTime = h.time || h.timestamp
                      const timeStr = rawTime
                        ? new Date(rawTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
                        : ''
                      const entryNote = h.note || (h.details?.notes) || (h.details?.reason) || (h.by ? `Recorded by ${h.by}` : '')
                      return (
                        <div
                          key={idx}
                          style={{
                            fontSize: 11,
                            padding: '6px 8px',
                            background: 'rgba(255,255,255,0.02)',
                            borderRadius: 6,
                            borderLeft: '3px solid var(--accent)',
                          }}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--muted)', fontSize: 10 }}>
                            <span style={{ fontWeight: 600, color: 'var(--text-color, #e6edf3)' }}>{entryTitle}</span>
                            <span>{timeStr}</span>
                          </div>
                          {entryNote && <div style={{ marginTop: 2, color: 'var(--muted)' }}>{entryNote}</div>}
                        </div>
                      )
                    })
                  )}
                </div>
              </div>
            </>
          ) : (
            <div className="empty-state">Select an incident to inspect details</div>
          )}
        </article>
      </section>

      {/* Incident Resolution Report Modal */}
      {reportModalData && (
        <div
          role="dialog"
          aria-modal="true"
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0, 0, 0, 0.75)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 1000,
            padding: 16,
          }}
        >
          <div
            className="panel panel-pad"
            style={{
              maxWidth: 680,
              width: '100%',
              maxHeight: '90vh',
              overflowY: 'auto',
              background: '#0d1117',
              border: '1px solid var(--line)',
              borderRadius: 12,
              position: 'relative',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid var(--line)', paddingBottom: 12, marginBottom: 16 }}>
              <div>
                <span className="eyebrow" style={{ margin: 0, fontSize: 10, color: 'var(--accent)' }}>
                  OFFICIAL POLICE RESOLUTION REPORT
                </span>
                <h2 style={{ fontSize: 18, margin: '4px 0 0' }}>
                  Incident Ref #{reportModalData.incident_number || reportModalData.incident_id}
                </h2>
              </div>
              <button
                type="button"
                className="btn-link"
                onClick={() => setReportModalData(null)}
                style={{ color: 'var(--muted)' }}
              >
                <X size={18} />
              </button>
            </div>

            <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12, marginBottom: 16 }}>
              <div style={{ padding: 10, background: 'rgba(255,255,255,0.02)', borderRadius: 6 }}>
                <span style={{ fontSize: 10, color: 'var(--muted)', textTransform: 'uppercase' }}>Status</span>
                <div style={{ fontWeight: 600, fontSize: 14 }}>{reportModalData.status}</div>
              </div>
              <div style={{ padding: 10, background: 'rgba(255,255,255,0.02)', borderRadius: 6 }}>
                <span style={{ fontSize: 10, color: 'var(--muted)', textTransform: 'uppercase' }}>Severity</span>
                <div style={{ fontWeight: 600, fontSize: 14, color: SEVERITY_COLORS[reportModalData.severity] || 'inherit' }}>
                  {reportModalData.severity}
                </div>
              </div>
              <div style={{ padding: 10, background: 'rgba(255,255,255,0.02)', borderRadius: 6 }}>
                <span style={{ fontSize: 10, color: 'var(--muted)', textTransform: 'uppercase' }}>Response Duration</span>
                <div style={{ fontWeight: 600, fontSize: 14 }}>
                  {typeof reportModalData.duration_minutes === 'number' ? `${reportModalData.duration_minutes.toFixed(1)} mins` : 'Under Triage'}
                </div>
              </div>
            </div>

            {/* Traveller info */}
            <div style={{ marginBottom: 16 }}>
              <h4 style={{ fontSize: 12, textTransform: 'uppercase', color: 'var(--muted)', marginBottom: 6 }}>
                Subject / Traveller Telemetry
              </h4>
              <div style={{ padding: 10, background: 'rgba(255,255,255,0.02)', borderRadius: 6, fontSize: 12 }}>
                <div><strong>Name:</strong> {reportModalData.traveller?.name || 'Verified Traveller'}</div>
                <div><strong>Email:</strong> {reportModalData.traveller?.email || 'N/A'}</div>
                <div><strong>Phone:</strong> {reportModalData.traveller?.phone || 'Verified on platform'}</div>
              </div>
            </div>

            {/* Notes */}
            <div style={{ marginBottom: 16 }}>
              <h4 style={{ fontSize: 12, textTransform: 'uppercase', color: 'var(--muted)', marginBottom: 6 }}>
                Investigation & Resolution Notes
              </h4>
              <div style={{ padding: 10, background: 'rgba(255,255,255,0.02)', borderRadius: 6, fontSize: 12 }}>
                <div style={{ marginBottom: 6 }}>
                  <strong>Investigation Findings:</strong> {reportModalData.investigation_notes || 'Triage completed according to emergency response protocol.'}
                </div>
                <div>
                  <strong>Final Resolution:</strong> {reportModalData.resolution_notes || 'Incident concluded and marked resolved.'}
                </div>
                {reportModalData.resolved_by && (
                  <div style={{ marginTop: 4, color: 'var(--muted)', fontSize: 11 }}>
                    Closed by: {reportModalData.resolved_by}
                  </div>
                )}
              </div>
            </div>

            {/* Chronological Timeline */}
            <div style={{ marginBottom: 20 }}>
              <h4 style={{ fontSize: 12, textTransform: 'uppercase', color: 'var(--muted)', marginBottom: 6 }}>
                Chronological Incident Timeline
              </h4>
              <div style={{ maxHeight: 160, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6 }}>
                {(reportModalData.timeline || []).map((evt, idx) => (
                  <div key={idx} style={{ padding: '6px 8px', background: 'rgba(255,255,255,0.03)', borderRadius: 4, fontSize: 11 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--muted)', fontSize: 10 }}>
                      <span style={{ fontWeight: 600, color: 'var(--text-color)' }}>
                        {evt.action || evt.event_type?.replace(/_/g, ' ') || 'Event'}
                      </span>
                      <span>{evt.time || evt.created_at ? new Date(evt.time || evt.created_at).toLocaleString() : ''}</span>
                    </div>
                    {evt.details && (
                      <div style={{ color: 'var(--muted)', marginTop: 2 }}>
                        {evt.details.notes || evt.details.reason || evt.details.action || (evt.actor_name ? `Actor: ${evt.actor_name}` : '')}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>

            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', borderTop: '1px solid var(--line)', paddingTop: 14 }}>
              <button type="button" className="btn btn-secondary" onClick={handleDownloadReportJson}>
                <Download size={14} /> Download JSON
              </button>
              <button type="button" className="btn btn-primary" onClick={() => window.print()}>
                <Printer size={14} /> Print Report
              </button>
              <button type="button" className="btn" onClick={() => setReportModalData(null)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Safety & Demo notice */}
      <div className="notice" style={{ marginTop: 15 }}>
        <Shield size={15} color="var(--accent)" />
        <span>
          <strong>Authorized Safety Operations:</strong> Police telemetry accesses verified distress signals and traveller-shared feeds. Unrestricted surveillance of unaffected travellers without active incidents is strictly prohibited by platform privacy architecture.
        </span>
      </div>
    </>
  )
}

function LayoutDashboardIcon(props) {
  return <Layers {...props} />
}

export default PoliceDashboard
