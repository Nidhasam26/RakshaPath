import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  Filter,
  LocateFixed,
  MapPin,
  Plus,
  RefreshCw,
  Route,
  Search,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react'
import PageHeader from '../../components/PageHeader'
import SafetyMap from '../../components/maps/SafetyMap'
import HazardReportModal from '../../components/maps/HazardReportModal'
import RoutePlanner from '../../components/navigation/RoutePlanner'
import { useAuth } from '../../context/useAuth'
import { useGeolocation } from '../../hooks/useGeolocation'
import { useTripTracker } from '../../hooks/useTripTracker'
import { hazardService } from '../../services/hazardService'
import { USE_MOCK } from '../../config/apiConfig'
import { HAZARD_CATEGORIES, SEVERITY_COLORS, HAZARD_STATUS } from '../../data/hazardData'

export function LiveMap() {
  const { user } = useAuth()
  const { startTrip } = useTripTracker()
  const {
    location: geoLoc,
    error: geoError,
    loading: geoLoading,
    permissionState,
    requestLocation,
    startWatching,
    isWatching,
  } = useGeolocation({ autoWatch: true })

  // Auto-request location on mount if not already watching
  useEffect(() => {
    if (!geoLoc && !geoLoading && permissionState !== 'denied') {
      requestLocation()
    }
  }, [])

  // Role permissions
  const isFamily = user?.role === 'Family'
  const isPolice = user?.role === 'Police'
  const canReportHazard = user?.role === 'Traveller' || isPolice

  // Hazards state for current user
  const [hazards, setHazards] = useState(() => (USE_MOCK ? hazardService.getAllHazards(user?.id) : []))
  const [hazardError, setHazardError] = useState(null)
  const [_isLoadingHazards, setIsLoadingHazards] = useState(!USE_MOCK)
  const [selectedHazard, setSelectedHazard] = useState(null)
  const [showReportModal, setShowReportModal] = useState(false)

  // Route state
  const [activeRoutes, setActiveRoutes] = useState([])
  const [selectedRoute, setSelectedRoute] = useState(null)

  // View mode tab: 'routes' | 'hazards'
  const [viewMode, setViewMode] = useState('routes')

  // Hazard directory filter states
  const [categoryFilter, setCategoryFilter] = useState('All')
  const [severityFilter, setSeverityFilter] = useState('All')
  const [statusFilter, setStatusFilter] = useState('All')
  const [searchQuery, setSearchQuery] = useState('')

  const boundsTimerRef = useRef(null)
  const boundsAbortControllerRef = useRef(null)
  const hazardsAbortControllerRef = useRef(null)

  // Sync hazards
  const refreshHazards = useCallback((signal) => {
    if (USE_MOCK) {
      setHazards(hazardService.getAllHazards(user?.id))
      setHazardError(null)
    } else {
      setIsLoadingHazards(true)
      setHazardError(null)
      hazardService
        .getAllHazardsAsync(user?.id, { signal })
        .then((data) => {
          setHazards(data)
          setIsLoadingHazards(false)
        })
        .catch((err) => {
          if (err.name === 'AbortError' || err.isAborted || signal?.aborted) return
          setHazardError(err.message || 'Failed to load hazards from server.')
          setIsLoadingHazards(false)
        })
    }
  }, [user])

  useEffect(() => {
    if (!USE_MOCK) {
      const controller = new AbortController()
      hazardsAbortControllerRef.current = controller
      refreshHazards(controller.signal)
    }

    return () => {
      if (boundsTimerRef.current) clearTimeout(boundsTimerRef.current)
      if (boundsAbortControllerRef.current) {
        boundsAbortControllerRef.current.abort()
        boundsAbortControllerRef.current = null
      }
      if (hazardsAbortControllerRef.current) {
        hazardsAbortControllerRef.current.abort()
        hazardsAbortControllerRef.current = null
      }
    }
  }, [refreshHazards])

  const handleBoundsChange = useCallback((bbox) => {
    if (USE_MOCK) return
    if (boundsTimerRef.current) clearTimeout(boundsTimerRef.current)

    boundsTimerRef.current = setTimeout(async () => {
      // Abort previous in-flight request before starting a new viewport query
      if (boundsAbortControllerRef.current) {
        boundsAbortControllerRef.current.abort()
      }

      const controller = new AbortController()
      boundsAbortControllerRef.current = controller

      try {
        const data = await hazardService.fetchRemoteHazards({ bbox, signal: controller.signal })
        // Prevent stale responses from updating hazard state if aborted
        if (controller.signal.aborted) return

        if (Array.isArray(data)) {
          setHazards(data)
          setHazardError(null)
        }
      } catch (err) {
        // Ignore AbortError / cancelled requests without displaying an error banner
        if (err.name === 'AbortError' || err.isAborted || controller.signal.aborted) {
          return
        }
        setHazardError(err.message || 'Failed to load hazards for viewport.')
      } finally {
        if (boundsAbortControllerRef.current === controller) {
          boundsAbortControllerRef.current = null
        }
      }
    }, 300)
  }, [])

  // Handle new hazard report submission
  const handleAddHazard = (data) => {
    if (!canReportHazard) {
      return
    }
    const created = hazardService.addReport(user?.id, data)
    refreshHazards()
    setSelectedHazard(created)
  }

  // Handle resolving a hazard report
  const handleResolveHazard = (hazardId) => {
    if (isFamily) return
    hazardService.updateHazardStatus(user?.id, hazardId, HAZARD_STATUS.RESOLVED)
    refreshHazards()
  }

  // Filtered hazards for directory list
  const filteredHazards = useMemo(() => {
    return hazardService.filterHazards(hazards, {
      category: categoryFilter,
      severity: severityFilter,
      status: statusFilter,
      search: searchQuery,
    })
  }, [hazards, categoryFilter, severityFilter, statusFilter, searchQuery])

  // Statistics
  const activeHazardsCount = hazards.filter((h) => h.status === HAZARD_STATUS.ACTIVE).length
  const criticalCount = hazards.filter(
    (h) => h.status === HAZARD_STATUS.ACTIVE && (h.severity === 'Critical' || h.severity === 'High')
  ).length
  const userReportsCount = hazardService.getUserHazards(user?.id).length

  return (
    <div className="live-map-page">
      {/* Hazard Report Modal */}
      {showReportModal && (
        <HazardReportModal
          onClose={() => setShowReportModal(false)}
          onSubmit={handleAddHazard}
          defaultCoordinates={
            geoLoc ? [geoLoc.latitude, geoLoc.longitude] : null
          }
        />
      )}

      <PageHeader
        eyebrow="Explore the area"
        title="Safety map"
        description="A clear view of sample locations, reported hazards, and route safety intelligence."
        action={
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            {canReportHazard && (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setShowReportModal(true)}
                style={{ fontSize: 12, minHeight: 36 }}
                aria-label="Report Hazard (Demo)"
              >
                <Plus size={14} /> Report Hazard
              </button>
            )}
            <span className={isFamily ? 'pill pill-quiet' : (hazards.some((h) => h.isDemo) ? 'badge-demo' : 'pill pill-accent')}>
              {isFamily
                ? 'READ-ONLY (FAMILY)'
                : hazards.some((h) => h.isDemo)
                  ? 'DEMO FIXTURES'
                  : 'LIVE HAZARD MONITORING'}
            </span>
          </div>
        }
      />

      {/* Overview Metric Cards */}
      <section className="grid three" style={{ marginBottom: 16 }}>
        <article className="panel stat-card">
          <div className="stat-top">
            <span>Active Hazards</span>
            <span className="stat-icon" style={{ color: 'var(--amber, #ffc66d)' }}>
              <AlertTriangle size={17} />
            </span>
          </div>
          <div className="stat-value">{activeHazardsCount}</div>
          <div className="stat-foot">
            {hazards.some((h) => h.isDemo) ? 'Simulated observations' : 'Active road & incident reports'}
          </div>
        </article>

        <article className="panel stat-card">
          <div className="stat-top">
            <span>High & Critical Risks</span>
            <span className="stat-icon" style={{ color: 'var(--danger)' }}>
              <ShieldAlert size={17} />
            </span>
          </div>
          <div className="stat-value">{criticalCount}</div>
          <div className="stat-foot">Corridors flagged for caution</div>
        </article>

        <article className="panel stat-card">
          <div className="stat-top">
            <span>{isFamily ? 'Account Mode' : 'Your Submitted Reports'}</span>
            <span className="stat-icon" style={{ color: 'var(--accent, #2de2b0)' }}>
              <ShieldCheck size={17} />
            </span>
          </div>
          <div className="stat-value">{isFamily ? 'Read-only' : userReportsCount}</div>
          <div className="stat-foot">{isFamily ? 'Family monitoring access' : 'Saved locally on this device'}</div>
        </article>
      </section>

      {/* GPS Status Banner */}
      <div
        className="panel"
        style={{
          padding: '10px 16px',
          marginBottom: 16,
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          background: geoLoc ? 'rgba(45, 226, 176, 0.05)' : (geoError ? 'rgba(255, 107, 107, 0.05)' : undefined),
          borderLeft: geoLoc ? '4px solid var(--accent)' : (geoError ? '4px solid var(--coral)' : undefined),
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <LocateFixed
            size={18}
            color={geoLoc ? 'var(--accent)' : (geoError ? 'var(--coral)' : 'var(--muted)')}
            className={geoLoading ? 'spin' : ''}
          />
          <div>
            <div style={{ fontSize: 13, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 8 }}>
              {geoLoc ? (
                <>
                  <span>Live GPS Position: {geoLoc.coordsText}</span>
                  {geoLoc.accuracy && (
                    <span className="pill pill-accent" style={{ fontSize: 10 }}>
                      Accuracy: ±{geoLoc.accuracy}m
                    </span>
                  )}
                  {isWatching && (
                    <span className="pill pill-quiet" style={{ fontSize: 10 }}>
                      Continuous Watch
                    </span>
                  )}
                </>
              ) : geoLoading ? (
                <span>Acquiring device GPS position...</span>
              ) : geoError ? (
                <span style={{ color: 'var(--coral)' }}>GPS Unavailable: {geoError}</span>
              ) : (
                <span>Device location ready. Click below to request GPS.</span>
              )}
            </div>
            {geoLoc?.recordedAt && (
              <span className="muted" style={{ fontSize: 11 }}>
                Last updated at {new Date(geoLoc.recordedAt).toLocaleTimeString()}
              </span>
            )}
          </div>
        </div>

        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <button
            type="button"
            className="btn btn-quiet"
            onClick={() => requestLocation()}
            disabled={geoLoading}
            style={{ fontSize: 11, minHeight: 32 }}
          >
            <RefreshCw size={12} className={geoLoading ? 'spin' : ''} />
            {geoLoading ? 'Locating...' : 'Refresh Location'}
          </button>
        </div>
      </div>

      {/* Hazard Fetch Error Notice */}
      {hazardError && (
        <div
          className="notice"
          role="alert"
          style={{ marginBottom: 16, borderColor: 'var(--coral)', color: 'var(--coral)' }}
        >
          <AlertTriangle size={15} />
          <span>{hazardError}</span>
        </div>
      )}

      {/* View Switcher Tabs */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: 8,
          borderBottom: '1px solid var(--line)',
          paddingBottom: 10,
          marginBottom: 16,
        }}
        role="tablist"
        aria-label="Safety map sections"
      >
        <button
          type="button"
          role="tab"
          aria-selected={viewMode === 'routes'}
          className={`btn ${viewMode === 'routes' ? 'btn-secondary' : 'btn-quiet'}`}
          onClick={() => setViewMode('routes')}
          style={{ minHeight: 40 }}
        >
          <Route size={16} /> Route Safety & Comparison
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={viewMode === 'hazards'}
          className={`btn ${viewMode === 'hazards' ? 'btn-secondary' : 'btn-quiet'}`}
          onClick={() => setViewMode('hazards')}
          style={{ minHeight: 40 }}
        >
          <AlertTriangle size={16} /> Hazard Directory & Filters ({hazards.length})
        </button>
      </div>

      {/* View Mode 1: Route Safety & Comparison */}
      {viewMode === 'routes' && (
        <div className="grid main-split" style={{ alignItems: 'start', gap: 16 }}>
          {/* Left Column: Interactive Safety Map with Route Overlay */}
          <div className="panel panel-pad" style={{ borderRadius: 10 }}>
            <div className="panel-head" style={{ marginBottom: 12 }}>
              <div>
                <h2 style={{ fontSize: 16, fontWeight: 700, margin: 0, color: '#ffffff' }}>Interactive Safety & Road Map</h2>
                <p style={{ fontSize: 12, color: 'var(--muted)', margin: '4px 0 0' }}>
                  Real road network routing with live GPS and PostGIS spatial hazard proximity.
                </p>
              </div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                {selectedRoute && (
                  <span className="pill pill-accent" style={{ fontSize: 10 }}>
                    Active: {selectedRoute.name}
                  </span>
                )}
                {hazards.length === 0 && (
                  <span className="pill" style={{ fontSize: 10, background: 'rgba(255,255,255,0.05)' }}>
                    No hazard reports available for this area
                  </span>
                )}
              </div>
            </div>

            <SafetyMap
              hazards={hazards}
              selectedHazard={selectedHazard}
              onSelectHazard={(h) => setSelectedHazard(h)}
              routes={activeRoutes}
              selectedRouteId={selectedRoute?.id}
              onSelectRoute={(r) => setSelectedRoute(r)}
              onBoundsChange={handleBoundsChange}
              userLocation={geoLoc}
              onRefreshLocation={requestLocation}
              isLocating={geoLoading}
              height="520px"
            />
          </div>

          {/* Right Column: Route Planner & Comparison Panel */}
          <div style={{ minWidth: 0 }}>
            <RoutePlanner
              hazards={hazards}
              userLocation={geoLoc}
              onStartJourney={startTrip}
              onSelectRoute={(r) => setSelectedRoute(r)}
              selectedRouteId={selectedRoute?.id}
              onRoutesCalculated={(calcRoutes) => {
                setActiveRoutes(calcRoutes)
                if (calcRoutes.length > 0) {
                  setSelectedRoute(calcRoutes[0])
                }
              }}
            />
          </div>
        </div>
      )}

      {/* View Mode 2: Hazard Directory & Interactive Filter Panel */}
      {viewMode === 'hazards' && (
        <div className="grid main-split" style={{ alignItems: 'start', gap: 16 }}>
          {/* Left Column: Safety Map */}
          <div className="panel panel-pad">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <div>
                <h3 style={{ fontSize: 16, margin: 0 }}>Hazard Map Explorer</h3>
                <span className="muted" style={{ fontSize: 11 }}>
                  Inspect reported safety conditions, infrastructure delays, and community advisories.
                </span>
              </div>
              <button
                type="button"
                className="btn btn-quiet"
                onClick={refreshHazards}
                title="Refresh hazard feeds"
                aria-label="Refresh hazard feeds"
                style={{ fontSize: 11, padding: '4px 8px' }}
              >
                <RefreshCw size={12} /> Refresh
              </button>
            </div>

            <SafetyMap
              hazards={filteredHazards}
              selectedHazard={selectedHazard}
              onSelectHazard={(h) => setSelectedHazard(h)}
              onBoundsChange={handleBoundsChange}
              userLocation={geoLoc}
              onRefreshLocation={requestLocation}
              isLocating={geoLoading}
              height="500px"
            />
          </div>

          {/* Right Column: Hazard Filter and Directory */}
          <div style={{ display: 'grid', gap: 14 }}>
            <div className="panel panel-pad">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Filter size={16} color="var(--accent)" />
                  <h4 style={{ fontSize: 15, margin: 0 }}>Filter Safety Hazards</h4>
                </div>
                <button
                  type="button"
                  className="btn btn-quiet"
                  style={{ fontSize: 11, padding: '2px 8px' }}
                  onClick={() => {
                    setCategoryFilter('All')
                    setSeverityFilter('All')
                    setStatusFilter('All')
                    setSearchQuery('')
                  }}
                >
                  Reset Filters
                </button>
              </div>

              {/* Search Bar */}
              <div style={{ position: 'relative', marginBottom: 12 }}>
                <Search
                  size={15}
                  style={{ position: 'absolute', left: 10, top: 12, color: 'var(--muted)' }}
                />
                <input
                  type="text"
                  className="input"
                  placeholder="Search hazard title, location, or keyword..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  style={{ paddingLeft: 32 }}
                />
              </div>

              {/* Category, Severity, and Status dropdowns */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 10 }}>
                <div>
                  <label htmlFor="filter-cat" style={{ display: 'block', fontSize: 11, fontWeight: 600, marginBottom: 4 }}>
                    Category
                  </label>
                  <select
                    id="filter-cat"
                    className="input"
                    value={categoryFilter}
                    onChange={(e) => setCategoryFilter(e.target.value)}
                    style={{ fontSize: 12, background: 'var(--panel)', color: 'inherit' }}
                  >
                    <option value="All">All Categories</option>
                    {HAZARD_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="filter-sev" style={{ display: 'block', fontSize: 11, fontWeight: 600, marginBottom: 4 }}>
                    Severity
                  </label>
                  <select
                    id="filter-sev"
                    className="input"
                    value={severityFilter}
                    onChange={(e) => setSeverityFilter(e.target.value)}
                    style={{ fontSize: 12, background: 'var(--panel)', color: 'inherit' }}
                  >
                    <option value="All">All Severities</option>
                    <option value="Critical">Critical</option>
                    <option value="High">High</option>
                    <option value="Medium">Medium</option>
                    <option value="Low">Low</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="filter-stat" style={{ display: 'block', fontSize: 11, fontWeight: 600, marginBottom: 4 }}>
                    Status
                  </label>
                  <select
                    id="filter-stat"
                    className="input"
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value)}
                    style={{ fontSize: 12, background: 'var(--panel)', color: 'inherit' }}
                  >
                    <option value="All">All Statuses</option>
                    <option value="Active">Active</option>
                    <option value="Resolved">Resolved</option>
                    <option value="Expired">Expired</option>
                  </select>
                </div>
              </div>
            </div>

            {/* Filtered Hazards List */}
            <div className="panel panel-pad">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                <h4 style={{ fontSize: 14, margin: 0 }}>
                  Reported Incidents ({filteredHazards.length})
                </h4>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => setShowReportModal(true)}
                  style={{ fontSize: 11, padding: '4px 10px' }}
                >
                  <Plus size={13} /> Report Hazard
                </button>
              </div>

              {filteredHazards.length === 0 ? (
                <div className="empty-state" style={{ minHeight: 120 }}>
                  <ShieldCheck size={24} color="var(--accent)" />
                  <strong>No matching hazards found</strong>
                  <span style={{ fontSize: 11 }}>Try resetting filters or expanding your search query.</span>
                </div>
              ) : (
                <div style={{ display: 'grid', gap: 10, maxHeight: 420, overflowY: 'auto' }}>
                  {filteredHazards.map((h) => {
                    const isSelected = selectedHazard?.id === h.id
                    const color = SEVERITY_COLORS[h.severity] || 'var(--coral)'
                    const isUserReport = (h.userId === user?.id || isPolice) && !isFamily

                    return (
                      <div
                        key={h.id}
                        onClick={() => setSelectedHazard(h)}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') setSelectedHazard(h)
                        }}
                        style={{
                          padding: '10px 14px',
                          borderRadius: 8,
                          background: isSelected ? 'rgba(45, 226, 176, 0.05)' : 'rgba(255, 255, 255, 0.02)',
                          border: isSelected ? '1px solid var(--accent)' : '1px solid var(--line)',
                          cursor: 'pointer',
                          transition: 'border-color 0.15s ease',
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <span
                              style={{
                                width: 8,
                                height: 8,
                                borderRadius: '50%',
                                background: color,
                                flexShrink: 0,
                              }}
                            />
                            <strong style={{ fontSize: 13 }}>{h.title}</strong>
                          </div>
                          <span
                            className={`pill ${h.severity === 'Critical'
                              ? 'pill-coral'
                              : h.severity === 'High'
                                ? 'pill-orange'
                                : 'pill-accent'
                              }`}
                            style={{ fontSize: 9, padding: '1px 6px', flexShrink: 0 }}
                          >
                            {h.severity}
                          </span>
                        </div>

                        <p className="muted" style={{ fontSize: 11, margin: '4px 0 6px', lineHeight: 1.4 }}>
                          {h.description}
                        </p>

                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 10, color: 'var(--muted)' }}>
                          <span>
                            {h.category} · {h.locationName}
                          </span>
                          <span>Status: {h.status}</span>
                        </div>

                        {/* Owner action: resolve user-reported hazard */}
                        {isUserReport && h.status === HAZARD_STATUS.ACTIVE && (
                          <div style={{ marginTop: 8, textAlign: 'right' }}>
                            <button
                              type="button"
                              className="btn btn-quiet"
                              style={{ fontSize: 10, padding: '2px 8px', minHeight: 24 }}
                              onClick={(e) => {
                                e.stopPropagation()
                                handleResolveHazard(h.id)
                              }}
                            >
                              <CheckCircle2 size={12} color="var(--accent)" /> Mark as Resolved
                            </button>
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Safety & Real-Time Intelligence Notice */}
      <div className="notice" style={{ marginTop: 18 }}>
        <AlertTriangle size={15} />
        <span>
          {USE_MOCK ? (
            <>
              <strong>Demonstration Mode:</strong> Displaying simulated mock fixtures and offline test data. Connect live backend for real-time police incident feeds and road weather hazards.
            </>
          ) : (
            <>
              <strong>Platform Safety Advisory:</strong> Road routing is calculated using verified street networks, active police incident dispatches, and real-time weather alerts. Safety scores are automated situational estimates; always observe on-road signs and local authorities.
            </>
          )}
        </span>
      </div>
    </div>
  )
}

export default LiveMap
