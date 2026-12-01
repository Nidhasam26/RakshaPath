import { useEffect, useState, useRef } from 'react'
import {
  AlertCircle,
  AlertTriangle,
  ArrowUpDown,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cloud,
  CloudLightning,
  CloudRain,
  Compass,
  Footprints,
  Info,
  Loader2,
  LocateFixed,
  MapPin,
  Navigation,
  Play,
  Route,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sun,
  Wind,
} from 'lucide-react'
import { routeService } from '../../services/routeService'
import { SEVERITY_COLORS } from '../../data/hazardData'
import { USE_MOCK } from '../../config/apiConfig'

export function RoutePlanner({
  hazards = [],
  onSelectRoute,
  selectedRouteId,
  onRoutesCalculated,
  userLocation = null,
  onStartJourney = null,
}) {
  const [origin, setOrigin] = useState('')
  const [destination, setDestination] = useState('')
  const [originCoords, setOriginCoords] = useState(null)
  const [destCoords, setDestCoords] = useState(null)

  // Autocomplete states
  const [originSuggestions, setOriginSuggestions] = useState([])
  const [destSuggestions, setDestSuggestions] = useState([])
  const [isSearchingOrigin, setIsSearchingOrigin] = useState(false)
  const [isSearchingDest, setIsSearchingDest] = useState(false)
  const [showOriginDropdown, setShowOriginDropdown] = useState(false)
  const [showDestDropdown, setShowDestDropdown] = useState(false)

  // Route calculation & UI states
  const [isLoadingRoutes, setIsLoadingRoutes] = useState(false)
  const [isStartingTrip, setIsStartingTrip] = useState(false)
  const [tripStartSuccess, setTripStartSuccess] = useState('')
  const [routes, setRoutes] = useState([])
  const [error, setError] = useState(null)
  const [expandedSection, setExpandedSection] = useState('factors') // 'factors' | 'weather' | 'steps'

  const originTimerRef = useRef(null)
  const destTimerRef = useRef(null)

  // Initialize origin to actual device GPS if provided and origin is not set yet
  useEffect(() => {
    if (userLocation?.latitude && userLocation?.longitude && !origin) {
      setOrigin(`${userLocation.latitude.toFixed(4)}, ${userLocation.longitude.toFixed(4)}`)
      setOriginCoords({ lat: userLocation.latitude, lon: userLocation.longitude })
    }
  }, [userLocation])

  const handleUseCurrentLocation = () => {
    if (userLocation?.latitude && userLocation?.longitude) {
      setOrigin(`${userLocation.latitude.toFixed(4)}, ${userLocation.longitude.toFixed(4)} (My GPS)`)
      setOriginCoords({ lat: userLocation.latitude, lon: userLocation.longitude })
      setShowOriginDropdown(false)
      setError(null)
    } else {
      setError('Device GPS location is not currently available. Please ensure browser location permission is enabled.')
    }
  }

  // Live location autocomplete search for Origin
  const handleOriginChange = (val) => {
    setOrigin(val)
    setOriginCoords(null)
    if (originTimerRef.current) clearTimeout(originTimerRef.current)

    if (val.trim().length >= 2) {
      setIsSearchingOrigin(true)
      originTimerRef.current = setTimeout(async () => {
        try {
          const suggestions = await routeService.searchLocations(val)
          setOriginSuggestions(suggestions)
          setShowOriginDropdown(true)
        } catch {
          setOriginSuggestions([])
        } finally {
          setIsSearchingOrigin(false)
        }
      }, 400)
    } else {
      setOriginSuggestions([])
      setShowOriginDropdown(false)
      setIsSearchingOrigin(false)
    }
  }

  // Live location autocomplete search for Destination
  const handleDestChange = (val) => {
    setDestination(val)
    setDestCoords(null)
    if (destTimerRef.current) clearTimeout(destTimerRef.current)

    if (val.trim().length >= 2) {
      setIsSearchingDest(true)
      destTimerRef.current = setTimeout(async () => {
        try {
          const suggestions = await routeService.searchLocations(val)
          setDestSuggestions(suggestions)
          setShowDestDropdown(true)
        } catch {
          setDestSuggestions([])
        } finally {
          setIsSearchingDest(false)
        }
      }, 400)
    } else {
      setDestSuggestions([])
      setShowDestDropdown(false)
      setIsSearchingDest(false)
    }
  }

  const handleSelectOriginSuggestion = (item) => {
    setOrigin(item.name)
    setOriginCoords({ lat: item.lat, lon: item.lon })
    setShowOriginDropdown(false)
  }

  const handleSelectDestSuggestion = (item) => {
    setDestination(item.name)
    setDestCoords({ lat: item.lat, lon: item.lon })
    setShowDestDropdown(false)
  }

  // Swap origin and destination
  const handleSwap = () => {
    const prevOrigin = origin
    const prevOriginCoords = originCoords
    setOrigin(destination)
    setOriginCoords(destCoords)
    setDestination(prevOrigin)
    setDestCoords(prevOriginCoords)
  }

  // Handle route search / recalculate
  const handleSearch = async (e) => {
    if (e) e.preventDefault()
    if (!origin.trim()) {
      setError('Please provide a starting point or select "Use My GPS".')
      return
    }
    if (!destination.trim()) {
      setError('Please enter a destination.')
      return
    }

    setError(null)
    setIsLoadingRoutes(true)
    setShowOriginDropdown(false)
    setShowDestDropdown(false)

    try {
      const origParam = originCoords || origin
      const destParam = destCoords || destination
      const generated = await routeService.getRoutesAsync(origParam, destParam, hazards)
      setRoutes(generated)
      if (onRoutesCalculated) {
        onRoutesCalculated(generated)
      }
      if (generated.length > 0 && onSelectRoute) {
        onSelectRoute(generated[0])
      }
    } catch (err) {
      setError(err.message || 'Route calculation unavailable. Please verify coordinates and connectivity.')
      setRoutes([])
    } finally {
      setIsLoadingRoutes(false)
    }
  }

  const activeRoute = routes.find((r) => r.id === selectedRouteId) || routes[0]

  return (
    <div className="route-planner" style={{ display: 'grid', gap: 16 }}>
      {/* Route Parameters Form */}
      <div className="panel panel-pad" style={{ borderRadius: 10 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Compass size={18} color="var(--accent, #2de2b0)" />
            <h3 style={{ fontSize: 16, margin: 0, fontWeight: 700, color: '#ffffff' }}>
              Route Safety Intelligence · Universal Navigation
            </h3>
          </div>
          <span
            className="pill pill-accent"
            style={{ fontSize: 10, letterSpacing: '0.04em', fontWeight: 600 }}
          >
            UNIVERSAL ROAD ENGINE
          </span>
        </div>

        <p className="muted" style={{ fontSize: 12, margin: '0 0 14px', lineHeight: 1.5 }}>
          Plan real road journeys globally across cities, towns, and highways with corridor hazard analysis and multi-point weather risk forecasts.
        </p>

        {error && (
          <div
            className="notice"
            role="alert"
            style={{
              marginBottom: 14,
              borderColor: 'var(--coral, #ff5a4f)',
              color: 'var(--coral, #ff5a4f)',
              background: 'rgba(255, 90, 79, 0.08)',
              padding: '10px 14px',
              borderRadius: 8,
              fontSize: 12,
            }}
          >
            <AlertCircle size={15} style={{ flexShrink: 0 }} />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSearch} style={{ display: 'grid', gap: 12 }}>
          {/* Starting Point Input with Autocomplete */}
          <div style={{ position: 'relative' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 5 }}>
              <label htmlFor="origin-input" style={{ fontSize: 11, fontWeight: 600, color: 'var(--muted)' }}>
                Starting Point (City, Address, or GPS)
              </label>
              {userLocation && (
                <button
                  type="button"
                  onClick={handleUseCurrentLocation}
                  className="btn btn-quiet"
                  style={{
                    fontSize: 10,
                    padding: '2px 8px',
                    minHeight: 22,
                    color: 'var(--accent, #2de2b0)',
                    borderColor: 'rgba(45, 226, 176, 0.3)',
                    background: 'rgba(45, 226, 176, 0.06)',
                  }}
                  title="Use my device GPS coordinates as starting point"
                >
                  <LocateFixed size={11} /> Use My GPS
                </button>
              )}
            </div>
            <div style={{ position: 'relative' }}>
              <input
                id="origin-input"
                type="text"
                className="input"
                autoComplete="off"
                placeholder="Search starting city, town, or address (e.g. Udupi)..."
                value={origin}
                onChange={(e) => handleOriginChange(e.target.value)}
                onFocus={() => originSuggestions.length > 0 && setShowOriginDropdown(true)}
                style={{ width: '100%', paddingRight: 32 }}
              />
              <span style={{ position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--accent)' }}>
                {isSearchingOrigin ? <Loader2 size={14} className="spin" /> : <MapPin size={14} />}
              </span>
            </div>

            {/* Origin Autocomplete Suggestions Dropdown */}
            {showOriginDropdown && originSuggestions.length > 0 && (
              <div
                style={{
                  position: 'absolute',
                  top: '100%',
                  left: 0,
                  right: 0,
                  zIndex: 100,
                  marginTop: 4,
                  background: '#161b22',
                  border: '1px solid var(--line)',
                  borderRadius: 8,
                  boxShadow: '0 8px 24px rgba(0,0,0,0.5)',
                  maxHeight: 210,
                  overflowY: 'auto',
                }}
              >
                {originSuggestions.map((item, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => handleSelectOriginSuggestion(item)}
                    style={{
                      width: '100%',
                      textAlign: 'left',
                      padding: '8px 12px',
                      background: 'none',
                      border: 'none',
                      borderBottom: '1px solid rgba(255,255,255,0.05)',
                      color: '#e6edf3',
                      cursor: 'pointer',
                      fontSize: 12,
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                    }}
                    onMouseEnter={(e) => (e.currentTarget.style.background = 'rgba(255,255,255,0.05)')}
                    onMouseLeave={(e) => (e.currentTarget.style.background = 'none')}
                  >
                    <MapPin size={13} color="var(--accent)" style={{ flexShrink: 0 }} />
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {item.name}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Reverse / Swap Button */}
          <div style={{ display: 'flex', justifyContent: 'center', margin: '-4px 0' }}>
            <button
              type="button"
              className="btn btn-quiet reverse-btn"
              onClick={handleSwap}
              title="Reverse origin and destination"
              aria-label="Reverse route"
              style={{
                width: 32,
                height: 32,
                padding: 0,
                borderRadius: '50%',
                background: 'rgba(255, 255, 255, 0.04)',
                border: '1px solid var(--line)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <ArrowUpDown size={14} />
            </button>
          </div>

          {/* Destination Input with Autocomplete */}
          <div style={{ position: 'relative' }}>
            <label htmlFor="destination-input" style={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'var(--muted)', marginBottom: 5 }}>
              Destination (City, Landmark, or Address)
            </label>
            <div style={{ position: 'relative' }}>
              <input
                id="destination-input"
                type="text"
                className="input"
                autoComplete="off"
                placeholder="Search destination city, town, or landmark (e.g. Mumbai)..."
                value={destination}
                onChange={(e) => handleDestChange(e.target.value)}
                onFocus={() => destSuggestions.length > 0 && setShowDestDropdown(true)}
                style={{ width: '100%', paddingRight: 32 }}
              />
              <span style={{ position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)', color: '#38bdf8' }}>
                {isSearchingDest ? <Loader2 size={14} className="spin" /> : <Navigation size={14} />}
              </span>
            </div>

            {/* Destination Autocomplete Suggestions Dropdown */}
            {showDestDropdown && destSuggestions.length > 0 && (
              <div
                style={{
                  position: 'absolute',
                  top: '100%',
                  left: 0,
                  right: 0,
                  zIndex: 100,
                  marginTop: 4,
                  background: '#161b22',
                  border: '1px solid var(--line)',
                  borderRadius: 8,
                  boxShadow: '0 8px 24px rgba(0,0,0,0.5)',
                  maxHeight: 210,
                  overflowY: 'auto',
                }}
              >
                {destSuggestions.map((item, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => handleSelectDestSuggestion(item)}
                    style={{
                      width: '100%',
                      textAlign: 'left',
                      padding: '8px 12px',
                      background: 'none',
                      border: 'none',
                      borderBottom: '1px solid rgba(255,255,255,0.05)',
                      color: '#e6edf3',
                      cursor: 'pointer',
                      fontSize: 12,
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                    }}
                    onMouseEnter={(e) => (e.currentTarget.style.background = 'rgba(255,255,255,0.05)')}
                    onMouseLeave={(e) => (e.currentTarget.style.background = 'none')}
                  >
                    <Navigation size={13} color="#38bdf8" style={{ flexShrink: 0 }} />
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {item.name}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Quick preset destination suggestions */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 2 }}>
            <span className="muted" style={{ fontSize: 10, alignSelf: 'center', marginRight: 4 }}>
              Try Global Corridors:
            </span>
            {['London', 'Manchester', 'New York', 'Washington DC', 'Udupi', 'Mumbai', 'Paris', 'Lyon'].map((city) => (
              <button
                key={city}
                type="button"
                className="btn btn-quiet"
                style={{
                  fontSize: 10,
                  padding: '2px 9px',
                  minHeight: 24,
                  borderRadius: 12,
                  background: 'rgba(255, 255, 255, 0.03)',
                  borderColor: 'var(--line)',
                }}
                onClick={() => {
                  setDestination(city)
                  setDestCoords(null)
                  setShowDestDropdown(false)
                }}
              >
                {city}
              </button>
            ))}
          </div>

          <button
            type="submit"
            className="btn btn-primary"
            disabled={isLoadingRoutes}
            style={{
              width: '100%',
              marginTop: 6,
              minHeight: 44,
              fontSize: 13,
              fontWeight: 600,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
            }}
          >
            {isLoadingRoutes ? (
              <>
                <Loader2 size={16} className="spin" /> Calculating road routes & corridor weather...
              </>
            ) : (
              <>
                <Route size={16} /> Calculate Safe Routes
              </>
            )}
          </button>
        </form>
      </div>

      {/* Route Options Comparison Cards */}
      {routes.length > 0 && (
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
            <h4
              style={{
                fontSize: 13,
                margin: 0,
                textTransform: 'uppercase',
                letterSpacing: '0.06em',
                color: 'var(--muted)',
                fontWeight: 700,
              }}
            >
              Route Alternatives ({routes.length})
            </h4>
            <span className="muted" style={{ fontSize: 11 }}>
              Select a route to view on map & inspect weather
            </span>
          </div>

          <div style={{ display: 'grid', gap: 10 }}>
            {routes.map((route) => {
              const isSelected = route.id === (activeRoute?.id || routes[0].id)
              return (
                <div
                  key={route.id}
                  onClick={() => onSelectRoute && onSelectRoute(route)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      if (onSelectRoute) onSelectRoute(route)
                    }
                  }}
                  className="panel panel-pad"
                  style={{
                    cursor: 'pointer',
                    borderRadius: 10,
                    border: isSelected
                      ? `2px solid ${route.color || 'var(--accent)'}`
                      : '1px solid var(--line)',
                    background: isSelected ? 'rgba(45, 226, 176, 0.05)' : 'rgba(255, 255, 255, 0.01)',
                    boxShadow: isSelected ? '0 0 15px rgba(45, 226, 176, 0.15)' : undefined,
                    transition: 'all 0.18s ease',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10, marginBottom: 8 }}>
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span
                          style={{
                            width: 10,
                            height: 10,
                            borderRadius: '50%',
                            background: route.color || 'var(--accent)',
                            display: 'inline-block',
                            flexShrink: 0,
                          }}
                        />
                        <strong style={{ fontSize: 14, color: '#ffffff' }}>{route.name}</strong>
                      </div>
                      <span
                        className={`pill ${route.type === 'recommended' ? 'pill-accent' : 'pill-quiet'}`}
                        style={{ fontSize: 10, marginTop: 5, display: 'inline-block' }}
                      >
                        {route.tag}
                      </span>
                    </div>

                    {/* Estimated Safety Score Badge */}
                    <div
                      style={{
                        textAlign: 'right',
                        padding: '6px 12px',
                        borderRadius: 8,
                        background: 'rgba(255, 255, 255, 0.03)',
                        border: `1px solid ${route.toneColor || 'var(--accent)'}`,
                        flexShrink: 0,
                      }}
                    >
                      <div style={{ fontSize: 18, fontWeight: 800, color: route.toneColor || 'var(--accent)' }}>
                        {route.safetyScore}
                        <span style={{ fontSize: 11, fontWeight: 500, color: 'var(--muted)' }}> / 100</span>
                      </div>
                      <span style={{ fontSize: 10, color: route.toneColor || 'var(--accent)', fontWeight: 600 }}>
                        {route.ratingLabel}
                      </span>
                    </div>
                  </div>

                  {/* Distance, Duration and Hazard Summary */}
                  <div
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      gap: 14,
                      fontSize: 12,
                      marginTop: 8,
                      color: 'var(--muted)',
                      borderTop: '1px solid rgba(255, 255, 255, 0.05)',
                      paddingTop: 8,
                    }}
                  >
                    <span>
                      <strong style={{ color: '#ffffff' }}>{route.distanceKm}</strong> km
                    </span>
                    <span>
                      <strong style={{ color: '#ffffff' }}>
                        {Math.floor(route.durationMins / 60) > 0 ? `${Math.floor(route.durationMins / 60)}h ` : ''}
                        {route.durationMins % 60}m
                      </strong>
                    </span>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      <AlertTriangle
                        size={13}
                        style={{ color: route.nearbyHazards?.length ? 'var(--coral, #ff5a4f)' : 'var(--accent, #2de2b0)' }}
                      />
                      <strong style={{ color: '#ffffff' }}>{route.nearbyHazards?.length || 0}</strong> hazards
                    </span>
                    {route.weatherRisk && (
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                        <Cloud size={13} style={{ color: route.weatherRisk === 'severe' ? 'var(--coral)' : route.weatherRisk === 'high' ? 'var(--amber)' : 'var(--accent)' }} />
                        <span style={{ textTransform: 'capitalize' }}>Weather: {route.weatherRisk} risk</span>
                      </span>
                    )}
                  </div>

                  {/* Via towns if available */}
                  {route.viaTowns && route.viaTowns.length > 0 && (
                    <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 6 }}>
                      Via: {route.viaTowns.join(' → ')}
                    </div>
                  )}

                  <p className="muted" style={{ fontSize: 11, margin: '8px 0 0', lineHeight: 1.4 }}>
                    {route.summary}
                  </p>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* Selected Route Breakdown Tabs: Safety Factors, Weather Intelligence & Navigation Steps */}
      {activeRoute && (
        <article className="panel panel-pad" style={{ marginTop: 2, borderRadius: 10 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <h4 style={{ fontSize: 14, margin: 0, fontWeight: 700, color: '#ffffff' }}>
              Route Safety & Intelligence Breakdown
            </h4>
            <span className="pill pill-accent" style={{ fontSize: 10 }}>
              {activeRoute.name}
            </span>
          </div>

          {/* Section Navigation Tabs */}
          <div style={{ display: 'flex', gap: 6, marginBottom: 14, borderBottom: '1px solid var(--line)', paddingBottom: 8 }}>
            <button
              type="button"
              className={`btn ${expandedSection === 'factors' ? 'btn-secondary' : 'btn-quiet'}`}
              style={{ fontSize: 11, padding: '4px 10px', minHeight: 28 }}
              onClick={() => setExpandedSection('factors')}
            >
              <ShieldCheck size={13} /> Safety & Hazards ({activeRoute.nearbyHazards?.length || 0})
            </button>
            <button
              type="button"
              className={`btn ${expandedSection === 'weather' ? 'btn-secondary' : 'btn-quiet'}`}
              style={{ fontSize: 11, padding: '4px 10px', minHeight: 28 }}
              onClick={() => setExpandedSection('weather')}
            >
              <CloudRain size={13} /> Corridor Weather ({activeRoute.weatherTimeline?.length || 0})
            </button>
            {activeRoute.navigationSteps && activeRoute.navigationSteps.length > 0 && (
              <button
                type="button"
                className={`btn ${expandedSection === 'steps' ? 'btn-secondary' : 'btn-quiet'}`}
                style={{ fontSize: 11, padding: '4px 10px', minHeight: 28 }}
                onClick={() => setExpandedSection('steps')}
              >
                <Footprints size={13} /> Navigation Steps ({activeRoute.navigationSteps.length})
              </button>
            )}
          </div>

          {/* Tab 1: Safety & Hazards Breakdown */}
          {expandedSection === 'factors' && (
            <div
              style={{
                padding: '12px 14px',
                borderRadius: 8,
                background: 'rgba(255, 255, 255, 0.02)',
                border: '1px solid var(--line)',
                marginBottom: 14,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
                <Shield size={20} style={{ color: activeRoute.toneColor || 'var(--accent)' }} />
                <div>
                  <strong style={{ fontSize: 15, color: '#ffffff' }}>
                    {activeRoute.safetyScore} / 100 · {activeRoute.ratingLabel}
                  </strong>
                  <span className="muted" style={{ display: 'block', fontSize: 11 }}>
                    Estimated Safety Score — based on available real-time information, road classification, and corridor hazard proximity.
                  </span>
                </div>
              </div>

              {/* Factor explanations */}
              <div style={{ marginTop: 10, display: 'grid', gap: 7 }}>
                {activeRoute.scoreFactors?.map((f, i) => (
                  <div
                    key={i}
                    style={{
                      display: 'flex',
                      alignItems: 'flex-start',
                      gap: 8,
                      fontSize: 12,
                      padding: '6px 10px',
                      borderRadius: 6,
                      background: f.type === 'positive' ? 'rgba(45, 226, 176, 0.06)' : 'rgba(255, 90, 79, 0.06)',
                    }}
                  >
                    <span
                      style={{
                        fontWeight: 700,
                        color: f.type === 'positive' ? 'var(--accent)' : 'var(--coral)',
                        minWidth: 26,
                      }}
                    >
                      {f.impact}
                    </span>
                    <span>{f.text}</span>
                  </div>
                ))}
              </div>

              {/* Nearby Hazards along Route List */}
              <div style={{ marginTop: 14 }}>
                <h5 style={{ fontSize: 12, margin: '0 0 8px', color: 'var(--muted)', fontWeight: 600 }}>
                  Hazards Detected Near Route ({activeRoute.nearbyHazards?.length || 0})
                </h5>
                {activeRoute.nearbyHazards?.length === 0 ? (
                  <div className="empty-state" style={{ minHeight: 48, padding: 8, borderRadius: 8 }}>
                    <CheckCircle2 size={16} color="var(--accent)" />
                    <span style={{ fontSize: 12 }}>No reported hazards found along this route corridor.</span>
                  </div>
                ) : (
                  <div style={{ display: 'grid', gap: 6 }}>
                    {activeRoute.nearbyHazards.map((h) => (
                      <div
                        key={h.id}
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          padding: '8px 12px',
                          borderRadius: 6,
                          background: 'rgba(255, 255, 255, 0.02)',
                          border: '1px solid rgba(255, 255, 255, 0.05)',
                        }}
                      >
                        <div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            <span
                              style={{
                                width: 8,
                                height: 8,
                                borderRadius: '50%',
                                background: SEVERITY_COLORS[h.severity] || 'var(--coral)',
                              }}
                            />
                            <strong style={{ fontSize: 12 }}>{h.title}</strong>
                            <span
                              className={`pill ${h.severity === 'Critical' ? 'pill-coral' : h.severity === 'High' ? 'pill-orange' : 'pill-accent'}`}
                              style={{ fontSize: 9, padding: '1px 5px' }}
                            >
                              {h.severity}
                            </span>
                          </div>
                          <span className="muted" style={{ fontSize: 10 }}>
                            {h.category} {h.locationName ? `· ${h.locationName}` : ''}
                          </span>
                        </div>
                        <span className="muted" style={{ fontSize: 10 }}>
                          ~{(h.distanceToRouteKm * 1000).toFixed(0)}m from road
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Tab 2: Corridor Weather Timeline */}
          {expandedSection === 'weather' && (
            <div style={{ display: 'grid', gap: 10, marginBottom: 14 }}>
              {activeRoute.weatherAdvisories && activeRoute.weatherAdvisories.length > 0 && (
                <div
                  className="notice"
                  style={{
                    borderColor: activeRoute.weatherRisk === 'severe' ? 'var(--coral)' : 'var(--accent)',
                    background: 'rgba(255,255,255,0.02)',
                  }}
                >
                  <CloudLightning size={16} color={activeRoute.weatherRisk === 'severe' ? 'var(--coral)' : 'var(--accent)'} />
                  <div>
                    <strong style={{ display: 'block', fontSize: 12 }}>Route Weather Advisories:</strong>
                    {activeRoute.weatherAdvisories.map((adv, idx) => (
                      <span key={idx} style={{ display: 'block', fontSize: 11, color: 'var(--muted)' }}>
                        • {adv}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {activeRoute.weatherTimeline && activeRoute.weatherTimeline.length > 0 ? (
                <div style={{ display: 'grid', gap: 6 }}>
                  {activeRoute.weatherTimeline.map((wp, idx) => (
                    <div
                      key={idx}
                      style={{
                        padding: '10px 12px',
                        borderRadius: 8,
                        background: 'rgba(255, 255, 255, 0.02)',
                        border: '1px solid var(--line)',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                      }}
                    >
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <span style={{ fontWeight: 600, fontSize: 13, color: '#ffffff' }}>
                            {wp.location_name || `km ${wp.distance_along_route_km}`}
                          </span>
                          <span className={`pill ${wp.risk_level === 'severe' ? 'pill-coral' : wp.risk_level === 'high' ? 'pill-orange' : 'pill-quiet'}`} style={{ fontSize: 9 }}>
                            {wp.risk_level} risk
                          </span>
                        </div>
                        <span className="muted" style={{ fontSize: 11, display: 'block', marginTop: 2 }}>
                          {wp.weather_description} · Estimated arrival: +{Math.round(wp.estimated_arrival_offset_seconds / 60)} mins
                        </span>
                        {wp.risk_summary && (
                          <span style={{ fontSize: 10, color: 'var(--coral)', display: 'block', marginTop: 2 }}>
                            {wp.risk_summary}
                          </span>
                        )}
                      </div>

                      <div style={{ textAlign: 'right' }}>
                        <div style={{ fontSize: 16, fontWeight: 700, color: '#ffffff' }}>
                          {wp.temperature_c.toFixed(1)}°C
                        </div>
                        <div style={{ fontSize: 10, color: 'var(--muted)', display: 'flex', alignItems: 'center', gap: 4, justifyContent: 'flex-end' }}>
                          <Wind size={10} /> {wp.wind_speed_kmh.toFixed(0)} km/h
                          {wp.precipitation_mm > 0 && ` · ${wp.precipitation_mm}mm rain`}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="empty-state" style={{ minHeight: 50, padding: 10, borderRadius: 8 }}>
                  <Cloud size={16} />
                  <span>Weather intelligence timeline currently unavailable for this corridor.</span>
                </div>
              )}
            </div>
          )}

          {/* Tab 3: Navigation Steps */}
          {expandedSection === 'steps' && activeRoute.navigationSteps && (
            <div style={{ maxHeight: 260, overflowY: 'auto', display: 'grid', gap: 6, marginBottom: 14 }}>
              {activeRoute.navigationSteps.map((step, idx) => (
                <div
                  key={idx}
                  style={{
                    padding: '8px 12px',
                    borderRadius: 6,
                    background: 'rgba(255, 255, 255, 0.02)',
                    border: '1px solid rgba(255, 255, 255, 0.04)',
                    fontSize: 12,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                  }}
                >
                  <span style={{ color: 'var(--accent)', fontWeight: 700, minWidth: 20 }}>{idx + 1}.</span>
                  <div style={{ flex: 1 }}>
                    <div style={{ color: '#ffffff' }}>{step.instruction}</div>
                    <span className="muted" style={{ fontSize: 10 }}>
                      {(step.distance_meters / 1000).toFixed(1)} km · approx {Math.round(step.duration_seconds / 60)} mins
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Start Journey Action Button */}
          {onStartJourney && (
            <div style={{ marginTop: 14 }}>
              <button
                type="button"
                className="btn btn-primary"
                style={{
                  width: '100%',
                  minHeight: 44,
                  fontSize: 13,
                  fontWeight: 600,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 8,
                }}
                disabled={isStartingTrip}
                onClick={async () => {
                  setError(null)
                  setTripStartSuccess('')
                  setIsStartingTrip(true)
                  try {
                    await onStartJourney({
                      start: origin,
                      end: destination,
                      route: activeRoute,
                    })
                    setTripStartSuccess(`Journey along "${activeRoute.name}" started successfully! Live location monitoring activated.`)
                  } catch (err) {
                    setError(err.message || 'Could not start journey.')
                  } finally {
                    setIsStartingTrip(false)
                  }
                }}
              >
                {isStartingTrip ? (
                  <>
                    <Loader2 size={16} className="spin" /> Starting journey & tracking...
                  </>
                ) : (
                  <>
                    <Play size={16} /> Start This Journey
                  </>
                )}
              </button>

              {tripStartSuccess && (
                <div
                  className="notice"
                  role="status"
                  style={{
                    marginTop: 8,
                    borderColor: 'var(--accent)',
                    color: 'var(--accent)',
                    background: 'rgba(45, 226, 176, 0.08)',
                    padding: '8px 12px',
                    borderRadius: 8,
                  }}
                >
                  <CheckCircle2 size={14} />
                  <span>{tripStartSuccess}</span>
                </div>
              )}
            </div>
          )}

          {/* Safety Score Transparent Disclaimer */}
          <div
            className="notice"
            style={{
              marginTop: 14,
              padding: '8px 12px',
              borderRadius: 8,
              fontSize: 11,
              borderColor: 'rgba(255, 255, 255, 0.08)',
            }}
          >
            <Info size={14} style={{ flexShrink: 0 }} />
            <span>
              <strong>Estimated Safety Score notice:</strong> Evaluated based on available real-time information, road classification, and corridor hazard proximity. RakshaPath does not guarantee route safety or emergency responder availability.
            </span>
          </div>
        </article>
      )}
    </div>
  )
}

export default RoutePlanner
