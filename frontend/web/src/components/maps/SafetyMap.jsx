import { useEffect, useMemo, useState } from 'react'
import { Circle, MapContainer, Marker, Polyline, Popup, TileLayer, useMap, useMapEvents } from 'react-leaflet'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { hazardService } from '../../services/hazardService'
import { safePlacesService } from '../../services/safePlacesService'
import { SEVERITY_COLORS, HAZARD_STATUS } from '../../data/hazardData'
import {
  Building2,
  CloudRain,
  Compass,
  Crosshair,
  Eye,
  Hospital,
  Layers,
  LocateFixed,
  Maximize2,
  Minimize2,
  Navigation,
  Pill,
  RefreshCw,
  Route,
  Shield,
  ShieldAlert,
  X,
} from 'lucide-react'
import { USE_MOCK } from '../../config/apiConfig'
import { tokens } from '../../theme/tokens'

// Auto-recenter component when live user location or center prop changes
function MapRecenterHandler({ center, autoRecenter = false }) {
  const map = useMap()
  useEffect(() => {
    if (center && Array.isArray(center) && center.length === 2 && !isNaN(center[0]) && !isNaN(center[1])) {
      if (autoRecenter) {
        map.setView(center, map.getZoom(), { animate: true })
      }
    }
  }, [center, autoRecenter, map])
  return null
}

// Invalidate map size when expanded state changes to prevent grey tiles
function MapResizeInvalidator({ isExpanded }) {
  const map = useMap()
  useEffect(() => {
    const timer = setTimeout(() => {
      map.invalidateSize({ animate: true })
    }, 150)
    return () => clearTimeout(timer)
  }, [isExpanded, map])
  return null
}

// Fit route bounding box into map view
function MapFitRouteHandler({ fitTrigger, waypoints }) {
  const map = useMap()
  useEffect(() => {
    if (fitTrigger && Array.isArray(waypoints) && waypoints.length > 1) {
      try {
        const bounds = L.latLngBounds(waypoints)
        map.fitBounds(bounds, { padding: [50, 50], maxZoom: 16, animate: true })
      } catch (err) {
        console.debug('Failed to fit route bounds:', err)
      }
    }
  }, [fitTrigger, waypoints, map])
  return null
}

// Pan controller for jumping to a specific facility or coordinate
function MapPanHandler({ target, onComplete }) {
  const map = useMap()
  useEffect(() => {
    if (target && Array.isArray(target) && target.length === 2 && !isNaN(target[0]) && !isNaN(target[1])) {
      map.setView(target, Math.max(map.getZoom(), 15), { animate: true })
      if (onComplete) onComplete()
    }
  }, [target, onComplete, map])
  return null
}

// Neutral default map coordinates if GPS or route is uninitialized (Global World View)
const NEUTRAL_WORLD_CENTER = [20.0, 0.0]

function ViewportBoundsHandler({ onBoundsChange }) {
  const map = useMapEvents({
    moveend: () => {
      if (onBoundsChange) {
        const b = map.getBounds()
        onBoundsChange([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()])
      }
    },
    zoomend: () => {
      if (onBoundsChange) {
        const b = map.getBounds()
        onBoundsChange([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()])
      }
    },
  })
  return null
}

// Helper to create distinct SVG pin icons for hazards
function createHazardIcon(severity, isSelected = false) {
  const color = SEVERITY_COLORS[severity] || '#ffc66d'
  const size = isSelected ? 32 : 24
  const stroke = isSelected ? '#ffffff' : 'rgba(0,0,0,0.4)'
  const strokeWidth = isSelected ? 2.5 : 1.5

  const svgHtml = `
    <div style="position: relative; width: ${size}px; height: ${size}px; display: flex; align-items: center; justify-content: center; filter: drop-shadow(0 2px 5px rgba(0,0,0,0.5));">
      <svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="${color}" stroke="${stroke}" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round">
        <path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7z"/>
        <circle cx="12" cy="9" r="2.8" fill="#ffffff" stroke="none"/>
      </svg>
      ${severity === 'Critical' ? '<span style="position: absolute; top: -2px; right: -2px; width: 8px; height: 8px; border-radius: 50%; background: #ff3b30; border: 1.5px solid #ffffff; animation: pulse 1.5s infinite;"></span>' : ''}
    </div>
  `

  return L.divIcon({
    html: svgHtml,
    className: 'custom-hazard-pin',
    iconSize: [size, size],
    iconAnchor: [size / 2, size],
    popupAnchor: [0, -size + 4],
  })
}

// Helper to create live GPS pulse marker
function createGpsIcon(_accuracy) {
  const svgHtml = `
    <div style="position: relative; width: 22px; height: 22px; display: flex; align-items: center; justify-content: center;">
      <div style="position: absolute; width: 22px; height: 22px; border-radius: 50%; background: rgba(45, 226, 176, 0.25); animation: ping 2s cubic-bezier(0, 0, 0.2, 1) infinite;"></div>
      <div style="width: 12px; height: 12px; border-radius: 50%; background: var(--accent, #2de2b0); border: 2.5px solid #ffffff; box-shadow: 0 0 8px rgba(45, 226, 176, 0.8);"></div>
    </div>
  `
  return L.divIcon({
    html: svgHtml,
    className: 'custom-gps-pin',
    iconSize: [22, 22],
    iconAnchor: [11, 11],
    popupAnchor: [0, -11],
  })
}

// Helper to create facility pin icons (Hospital, Police, Pharmacy)
function createFacilityIcon(category, isSelected = false) {
  const cat = (category || '').toLowerCase()
  let bg = '#3b82f6'
  let symbol = '👮'
  let iconClass = 'facility-pin-police'

  if (cat.includes('hospital') || cat.includes('medical')) {
    bg = '#ef4444'
    symbol = '✚'
    iconClass = 'facility-pin-hospital'
  } else if (cat.includes('pharmacy') || cat.includes('chemist')) {
    bg = '#10b981'
    symbol = '✚'
    iconClass = 'facility-pin-pharmacy'
  }

  const size = isSelected ? 32 : 26
  const border = isSelected ? '3px solid #ffffff' : '2px solid rgba(255,255,255,0.9)'
  const shadow = isSelected ? '0 0 12px rgba(255,255,255,0.8)' : `0 3px 8px ${bg}60`

  const svgHtml = `
    <div class="${iconClass}" style="position: relative; width: ${size}px; height: ${size}px; border-radius: 50%; background: ${bg}; border: ${border}; display: flex; align-items: center; justify-content: center; box-shadow: ${shadow}; color: #ffffff; font-weight: 800; font-size: ${size * 0.48}px; transition: transform 0.15s ease;">
      <span>${symbol}</span>
    </div>
  `

  return L.divIcon({
    html: svgHtml,
    className: `custom-facility-pin ${iconClass}`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    popupAnchor: [0, -size / 2],
  })
}

// Helper to create route waypoint icons (Start = A, Destination = B)
function createWaypointIcon(type) {
  const isStart = type === 'start'
  const bg = isStart ? '#10b981' : '#f43f5e'
  const label = isStart ? 'A' : 'B'

  const svgHtml = `
    <div style="position: relative; width: 28px; height: 28px; border-radius: 50%; background: ${bg}; border: 2.5px solid #ffffff; display: flex; align-items: center; justify-content: center; box-shadow: 0 3px 10px rgba(0,0,0,0.5); color: #ffffff; font-weight: 900; font-size: 13px;">
      ${label}
    </div>
  `
  return L.divIcon({
    html: svgHtml,
    className: `custom-waypoint-${type}`,
    iconSize: [28, 28],
    iconAnchor: [14, 14],
    popupAnchor: [0, -14],
  })
}

// Helper to create weather risk indicator icons
function createWeatherIcon(condition = 'Clear', tempC = 24) {
  let bg = '#0284c7'
  let symbol = '☀️'
  const cond = condition.toLowerCase()

  if (cond.includes('rain') || cond.includes('drizzle')) {
    bg = '#3b82f6'
    symbol = '🌧️'
  } else if (cond.includes('fog') || cond.includes('mist')) {
    bg = '#64748b'
    symbol = '🌫️'
  } else if (cond.includes('storm') || cond.includes('thunder')) {
    bg = '#ea580c'
    symbol = '⛈️'
  } else if (cond.includes('wind')) {
    bg = '#0d9488'
    symbol = '💨'
  }

  const svgHtml = `
    <div class="custom-weather-badge" style="display: flex; align-items: center; gap: 4px; background: rgba(11, 17, 32, 0.92); backdrop-filter: blur(6px); border: 1.5px solid ${bg}; padding: 3px 7px; border-radius: 14px; box-shadow: 0 2px 8px rgba(0,0,0,0.5); font-size: 10px; font-weight: 700; color: #ffffff; white-space: nowrap;">
      <span>${symbol}</span>
      <span>${tempC ? `${Math.round(tempC)}°` : ''}</span>
    </div>
  `

  return L.divIcon({
    html: svgHtml,
    className: 'custom-weather-pin',
    iconSize: [50, 24],
    iconAnchor: [25, 12],
    popupAnchor: [0, -12],
  })
}

export function SafetyMap({
  hazards: propHazards,
  selectedHazard,
  onSelectHazard,
  routes = [],
  selectedRouteId,
  onSelectRoute,
  onBoundsChange,
  userLocation,
  onRefreshLocation,
  isLocating = false,
  center,
  zoom = 13,
  showLegend = true,
  showFilters = true,
  height = '480px',
  // Phase 4 Props
  facilities: propFacilities,
  onSelectDestination,
  initialBaseMap = 'streets',
  defaultShowHospitals = false,
  defaultShowPolice = false,
  defaultShowPharmacies = false,
  defaultShowWeather = true,
}) {
  const allAvailableHazards = useMemo(() => {
    if (propHazards !== undefined && propHazards !== null) return propHazards
    return USE_MOCK ? hazardService.getAllHazards() : []
  }, [propHazards])

  // Base Map Layer: 'streets' (OSM) vs 'satellite' (ESRI World Imagery)
  const [baseMap, setBaseMap] = useState(initialBaseMap)

  // Layer Toggles
  const [showHazards, setShowHazards] = useState(true)
  const [showHospitals, setShowHospitals] = useState(defaultShowHospitals)
  const [showPolice, setShowPolice] = useState(defaultShowPolice)
  const [showPharmacies, setShowPharmacies] = useState(defaultShowPharmacies)
  const [showRouteLayer, setShowRouteLayer] = useState(true)
  const [showGpsLayer, setShowGpsLayer] = useState(true)
  const [showWeatherLayer, setShowWeatherLayer] = useState(defaultShowWeather)

  useEffect(() => {
    setShowHospitals(defaultShowHospitals)
  }, [defaultShowHospitals])

  useEffect(() => {
    setShowPolice(defaultShowPolice)
  }, [defaultShowPolice])

  useEffect(() => {
    setShowPharmacies(defaultShowPharmacies)
  }, [defaultShowPharmacies])

  useEffect(() => {
    setShowWeatherLayer(defaultShowWeather)
  }, [defaultShowWeather])

  // Filter & full-screen states
  const [selectedSeverities, setSelectedSeverities] = useState(['Low', 'Medium', 'High', 'Critical'])
  const [showRadiusCircles, setShowRadiusCircles] = useState(true)
  const [legendOpen, setLegendOpen] = useState(false)
  const [layersMenuOpen, setLayersMenuOpen] = useState(false)
  const [autoFollowGps, setAutoFollowGps] = useState(false)
  const [isExpanded, setIsExpanded] = useState(false)
  const [fitTrigger, setFitTrigger] = useState(0)

  // Nearby Facilities Management
  const [fetchedFacilities, setFetchedFacilities] = useState([])
  const facilities = propFacilities || fetchedFacilities
  const [isFetchingFacilities, setIsFetchingFacilities] = useState(false)
  const [facilityFetchError, setFacilityFetchError] = useState(null)
  const [facilitiesPanelOpen, setFacilitiesPanelOpen] = useState(false)
  const [facilityFilter, setFacilityFilter] = useState('ALL')
  const [selectedFacility, setSelectedFacility] = useState(null)
  const [panTarget, setPanTarget] = useState(null)

  // Escape key handler for full-screen mode
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && isExpanded) {
        setIsExpanded(false)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isExpanded])

  // Visible hazards based on severity filter and hazard layer toggle
  const visibleHazards = useMemo(() => {
    if (!showHazards) return []
    return allAvailableHazards.filter((h) => {
      if (!h || !Array.isArray(h.position) || h.position.length < 2 || isNaN(h.position[0]) || isNaN(h.position[1])) {
        return false
      }
      if (h.status === HAZARD_STATUS.EXPIRED) return false
      return selectedSeverities.includes(h.severity)
    })
  }, [allAvailableHazards, selectedSeverities, showHazards])

  const validRoutes = useMemo(() => {
    if (!showRouteLayer) return []
    return (routes || []).filter(
      (r) => r && Array.isArray(r.waypoints) && r.waypoints.length > 0
    )
  }, [routes, showRouteLayer])

  const activeRoute = routes.find((r) => r.id === selectedRouteId) || routes[0]

  const userCoords = useMemo(() => {
    if (!showGpsLayer) return null
    if (Array.isArray(userLocation) && userLocation.length === 2 && !isNaN(userLocation[0]) && !isNaN(userLocation[1])) {
      return userLocation
    }
    if (userLocation?.latitude && userLocation?.longitude) {
      return [userLocation.latitude, userLocation.longitude]
    }
    return null
  }, [userLocation, showGpsLayer])

  // Honest uncentered detection: when GPS is unavailable, no active route, and no explicit center
  const hasUserCoords = Boolean(userCoords)
  const hasRouteWaypoints = Boolean(activeRoute?.waypoints && activeRoute.waypoints.length > 0)
  const hasExplicitCenter = Boolean(center && Array.isArray(center) && center.length === 2 && !isNaN(center[0]) && !isNaN(center[1]))
  const isUncentered = !hasUserCoords && !hasRouteWaypoints && !hasExplicitCenter

  const mapCenter = useMemo(() => {
    if (autoFollowGps && userCoords) return userCoords
    if (hasExplicitCenter) return center
    if (hasRouteWaypoints) return activeRoute.waypoints[0]
    if (hasUserCoords) return userCoords
    return NEUTRAL_WORLD_CENTER
  }, [autoFollowGps, userCoords, hasExplicitCenter, center, hasRouteWaypoints, hasUserCoords, activeRoute])

  const effectiveZoom = isUncentered ? 2 : zoom

  // Trigger facility fetch when facility layers are toggled ON and no propFacilities
  const anyFacilityLayerActive = showHospitals || showPolice || showPharmacies

  useEffect(() => {
    if (!anyFacilityLayerActive || propFacilities) return

    // Query anchor: user GPS or route start or explicit center
    const anchor = userCoords || (activeRoute?.waypoints?.[0]) || (hasExplicitCenter ? center : null)
    if (!anchor || anchor.length < 2 || isNaN(anchor[0]) || isNaN(anchor[1])) return

    let isMounted = true
    setIsFetchingFacilities(true)
    setFacilityFetchError(null)

    safePlacesService
      .fetchNearbySafePlaces({ lat: anchor[0], lng: anchor[1], radius: 5000 })
      .then((data) => {
        if (isMounted) {
          setFetchedFacilities(Array.isArray(data) ? data : [])
          setIsFetchingFacilities(false)
        }
      })
      .catch((err) => {
        if (isMounted) {
          console.warn('Failed to fetch nearby facilities:', err)
          setFacilityFetchError('Unable to load nearby facilities.')
          setIsFetchingFacilities(false)
        }
      })

    return () => {
      isMounted = false
    }
  }, [anyFacilityLayerActive, userCoords, activeRoute, center, hasExplicitCenter, propFacilities])

  // Filter facilities based on active toggles
  const visibleFacilities = useMemo(() => {
    if (!anyFacilityLayerActive) return []
    return facilities.filter((f) => {
      const coords = f.coordinates || f.coords
      if (!coords || !Array.isArray(coords) || coords.length < 2 || isNaN(coords[0]) || isNaN(coords[1])) {
        return false
      }
      const cat = (f.category || '').toLowerCase()
      if (cat.includes('hospital') || cat.includes('medical')) return showHospitals
      if (cat.includes('police') || cat.includes('station')) return showPolice
      if (cat.includes('pharmacy') || cat.includes('chemist')) return showPharmacies
      return false
    })
  }, [facilities, anyFacilityLayerActive, showHospitals, showPolice, showPharmacies])

  // Facilities filtered for panel display
  const panelFilteredFacilities = useMemo(() => {
    return visibleFacilities.filter((f) => {
      if (facilityFilter === 'ALL') return true
      const cat = (f.category || '').toLowerCase()
      if (facilityFilter === 'HOSPITAL') return cat.includes('hospital') || cat.includes('medical')
      if (facilityFilter === 'POLICE') return cat.includes('police') || cat.includes('station')
      if (facilityFilter === 'PHARMACY') return cat.includes('pharmacy') || cat.includes('chemist')
      return true
    })
  }, [visibleFacilities, facilityFilter])

  // Weather points along route
  const routeWeatherPoints = useMemo(() => {
    if (!showWeatherLayer || !activeRoute || !activeRoute.waypoints || activeRoute.waypoints.length < 2) {
      return []
    }
    if (activeRoute.weatherPoints && Array.isArray(activeRoute.weatherPoints)) {
      return activeRoute.weatherPoints
    }
    // Generate representative midpoint weather point if route weather data is available
    if (activeRoute.weather || activeRoute.weather_summary || activeRoute.weatherCondition) {
      const midIndex = Math.floor(activeRoute.waypoints.length / 2)
      return [
        {
          id: `weather-${activeRoute.id}-mid`,
          position: activeRoute.waypoints[midIndex],
          condition: activeRoute.weatherCondition || (activeRoute.weather && activeRoute.weather.condition) || 'Clear',
          tempC: activeRoute.tempC || (activeRoute.weather && activeRoute.weather.tempC) || 24,
          advisory: activeRoute.weatherAdvisory || 'Standard road condition along corridor.',
        },
      ]
    }
    return []
  }, [showWeatherLayer, activeRoute])

  const toggleSeverity = (sev) => {
    setSelectedSeverities((prev) =>
      prev.includes(sev) ? prev.filter((s) => s !== sev) : [...prev, sev]
    )
  }

  // Trigger fit route
  const handleFitRoute = () => {
    setFitTrigger((prev) => prev + 1)
  }

  const handlePanToFacility = (facility) => {
    const coords = facility.coordinates || facility.coords
    if (coords && coords.length === 2) {
      setSelectedFacility(facility)
      setPanTarget(coords)
    }
  }

  return (
    <div
      className={`safety-map-wrapper ${isExpanded ? 'safety-map-fullscreen' : ''}`}
      style={
        isExpanded
          ? {
              position: 'fixed',
              top: 0,
              left: 0,
              width: '100vw',
              height: '100vh',
              zIndex: 99999,
              background: '#090d16',
              display: 'flex',
              flexDirection: 'column',
              padding: 0,
              margin: 0,
            }
          : { position: 'relative' }
      }
    >
      {/* Filters & Layer Control Bar */}
      {showFilters && (
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 8,
            alignItems: 'center',
            marginBottom: isExpanded ? 0 : 10,
            padding: isExpanded ? '10px 16px' : 0,
            background: isExpanded ? 'rgba(11, 17, 32, 0.95)' : undefined,
            borderBottom: isExpanded ? '1px solid var(--line)' : undefined,
            justifyContent: 'space-between',
            zIndex: 10,
          }}
          role="group"
          aria-label="Map filters and layers"
        >
          {/* Severity Filters */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
            <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--muted)', marginRight: 2 }}>
              Severity Filter:
            </span>
            {['Critical', 'High', 'Medium', 'Low'].map((sev) => {
              const active = selectedSeverities.includes(sev)
              const color = SEVERITY_COLORS[sev]
              return (
                <button
                  type="button"
                  key={sev}
                  className={`pill ${active ? 'pill-accent' : ''}`}
                  style={{
                    fontSize: 11,
                    padding: '3px 9px',
                    borderColor: active ? color : 'var(--line)',
                    color: active ? '#ffffff' : 'var(--muted)',
                    background: active ? `${color}25` : 'rgba(255, 255, 255, 0.03)',
                    cursor: 'pointer',
                    transition: 'all 0.15s ease',
                  }}
                  aria-pressed={active}
                  onClick={() => toggleSeverity(sev)}
                >
                  <span
                    style={{
                      width: 7,
                      height: 7,
                      borderRadius: '50%',
                      background: color,
                      display: 'inline-block',
                      marginRight: 5,
                    }}
                  />
                  {sev}
                </button>
              )
            })}
          </div>

          {/* Quick Layer & View Controls */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
            {/* Base Map Switcher: Streets vs Satellite */}
            <div
              style={{
                display: 'inline-flex',
                borderRadius: 6,
                border: '1px solid var(--line)',
                overflow: 'hidden',
                background: 'rgba(255, 255, 255, 0.03)',
              }}
              role="group"
              aria-label="Base map selector"
            >
              <button
                type="button"
                className={`btn ${baseMap === 'streets' ? 'btn-primary' : 'btn-quiet'}`}
                style={{
                  fontSize: 10,
                  padding: '3px 8px',
                  minHeight: 26,
                  borderRadius: 0,
                  fontWeight: baseMap === 'streets' ? 700 : 500,
                }}
                onClick={() => setBaseMap('streets')}
                aria-label="Switch base map to streets"
                aria-pressed={baseMap === 'streets'}
              >
                Streets
              </button>
              <button
                type="button"
                className={`btn ${baseMap === 'satellite' ? 'btn-primary' : 'btn-quiet'}`}
                style={{
                  fontSize: 10,
                  padding: '3px 8px',
                  minHeight: 26,
                  borderRadius: 0,
                  fontWeight: baseMap === 'satellite' ? 700 : 500,
                }}
                onClick={() => setBaseMap('satellite')}
                aria-label="Switch base map to satellite"
                aria-pressed={baseMap === 'satellite'}
              >
                Satellite
              </button>
            </div>

            {/* Layers Toggle Drawer Button */}
            <button
              type="button"
              className={`pill ${layersMenuOpen ? 'pill-accent' : ''}`}
              style={{ fontSize: 10, padding: '3px 8px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 5 }}
              onClick={() => setLayersMenuOpen((prev) => !prev)}
              aria-expanded={layersMenuOpen}
              aria-label="Toggle map layers menu"
            >
              <Layers size={11} />
              <span>Layers</span>
            </button>

            {/* Nearby Emergency Facilities Drawer Toggle */}
            <button
              type="button"
              className={`pill ${facilitiesPanelOpen ? 'pill-accent' : ''}`}
              style={{
                fontSize: 10,
                padding: '3px 8px',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: 5,
                background: anyFacilityLayerActive ? 'rgba(59, 130, 246, 0.15)' : undefined,
                borderColor: anyFacilityLayerActive ? '#3b82f6' : undefined,
              }}
              onClick={() => setFacilitiesPanelOpen((prev) => !prev)}
              aria-expanded={facilitiesPanelOpen}
              aria-label="Toggle nearby facilities panel"
            >
              <Building2 size={11} color={anyFacilityLayerActive ? '#3b82f6' : undefined} />
              <span>Facilities ({visibleFacilities.length})</span>
            </button>

            {/* Impact Radii Toggle */}
            <button
              type="button"
              className={`pill ${showRadiusCircles ? 'pill-accent' : ''}`}
              style={{ fontSize: 10, padding: '3px 8px', cursor: 'pointer' }}
              onClick={() => setShowRadiusCircles((prev) => !prev)}
              title="Toggle hazard impact radii circles"
              aria-label="Toggle hazard impact radii"
            >
              <Eye size={11} /> {showRadiusCircles ? 'Radii' : 'No Radii'}
            </button>

            <span
              className="pill"
              aria-live="polite"
              style={{
                fontSize: 10,
                background: visibleHazards.length === 0 ? 'rgba(255, 255, 255, 0.04)' : undefined,
              }}
            >
              {visibleHazards.length} hazards
            </span>
          </div>
        </div>
      )}

      {/* Popover / Bar for Individual Layer Toggles */}
      {layersMenuOpen && (
        <div
          role="region"
          aria-label="Layer toggles"
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 8,
            alignItems: 'center',
            padding: '8px 12px',
            marginBottom: 10,
            background: 'rgba(11, 17, 32, 0.95)',
            border: '1px solid var(--line)',
            borderRadius: 8,
            fontSize: 11,
          }}
        >
          <span style={{ fontWeight: 600, color: 'var(--muted)', marginRight: 4 }}>Layers:</span>

          <button
            type="button"
            className={`pill ${showHazards ? 'pill-accent' : ''}`}
            style={{ fontSize: 10, padding: '3px 8px', cursor: 'pointer' }}
            onClick={() => setShowHazards((prev) => !prev)}
            aria-label="Toggle hazards layer"
            aria-pressed={showHazards}
          >
            <ShieldAlert size={11} /> Hazards
          </button>

          <button
            type="button"
            className={`pill ${showHospitals ? 'pill-accent' : ''}`}
            style={{
              fontSize: 10,
              padding: '3px 8px',
              cursor: 'pointer',
              borderColor: showHospitals ? '#ef4444' : undefined,
              color: showHospitals ? '#ffffff' : undefined,
            }}
            onClick={() => setShowHospitals((prev) => !prev)}
            aria-label="Toggle hospitals layer"
            aria-pressed={showHospitals}
          >
            <Hospital size={11} color={showHospitals ? '#ef4444' : undefined} /> Hospitals
          </button>

          <button
            type="button"
            className={`pill ${showPolice ? 'pill-accent' : ''}`}
            style={{
              fontSize: 10,
              padding: '3px 8px',
              cursor: 'pointer',
              borderColor: showPolice ? '#3b82f6' : undefined,
              color: showPolice ? '#ffffff' : undefined,
            }}
            onClick={() => setShowPolice((prev) => !prev)}
            aria-label="Toggle police stations layer"
            aria-pressed={showPolice}
          >
            <Shield size={11} color={showPolice ? '#3b82f6' : undefined} /> Police
          </button>

          <button
            type="button"
            className={`pill ${showPharmacies ? 'pill-accent' : ''}`}
            style={{
              fontSize: 10,
              padding: '3px 8px',
              cursor: 'pointer',
              borderColor: showPharmacies ? '#10b981' : undefined,
              color: showPharmacies ? '#ffffff' : undefined,
            }}
            onClick={() => setShowPharmacies((prev) => !prev)}
            aria-label="Toggle pharmacies layer"
            aria-pressed={showPharmacies}
          >
            <Pill size={11} color={showPharmacies ? '#10b981' : undefined} /> Pharmacies
          </button>

          <button
            type="button"
            className={`pill ${showRouteLayer ? 'pill-accent' : ''}`}
            style={{ fontSize: 10, padding: '3px 8px', cursor: 'pointer' }}
            onClick={() => setShowRouteLayer((prev) => !prev)}
            aria-label="Toggle route layer"
            aria-pressed={showRouteLayer}
          >
            <Route size={11} /> Route Path
          </button>

          <button
            type="button"
            className={`pill ${showGpsLayer ? 'pill-accent' : ''}`}
            style={{ fontSize: 10, padding: '3px 8px', cursor: 'pointer' }}
            onClick={() => setShowGpsLayer((prev) => !prev)}
            aria-label="Toggle GPS layer"
            aria-pressed={showGpsLayer}
          >
            <LocateFixed size={11} /> Live GPS
          </button>

          <button
            type="button"
            className={`pill ${showWeatherLayer ? 'pill-accent' : ''}`}
            style={{ fontSize: 10, padding: '3px 8px', cursor: 'pointer' }}
            onClick={() => setShowWeatherLayer((prev) => !prev)}
            aria-label="Toggle weather layer"
            aria-pressed={showWeatherLayer}
          >
            <CloudRain size={11} /> Weather
          </button>
        </div>
      )}

      {/* Leaflet Map Frame */}
      <div
        className="map-frame"
        role="region"
        aria-label="RakshaPath Safety Navigation Map (Illustrative Safety Map)"
        style={{
          position: 'relative',
          flex: isExpanded ? 1 : 'none',
          height: isExpanded ? '100%' : height,
          minHeight: isExpanded ? '100%' : height,
          borderRadius: isExpanded ? 0 : 10,
          overflow: 'hidden',
          border: isExpanded ? 'none' : '1px solid var(--line)',
        }}
      >
        <span style={{ display: 'none' }}>demo safety map</span>
        <MapContainer
          center={mapCenter}
          zoom={effectiveZoom}
          scrollWheelZoom={true}
          aria-label="RakshaPath Safety Navigation Map"
          style={{ height: '100%', width: '100%' }}
        >
          <ViewportBoundsHandler onBoundsChange={onBoundsChange} />
          <MapRecenterHandler center={userCoords} autoRecenter={autoFollowGps} />
          <MapResizeInvalidator isExpanded={isExpanded} />
          <MapFitRouteHandler fitTrigger={fitTrigger} waypoints={activeRoute?.waypoints} />
          <MapPanHandler target={panTarget} onComplete={() => setPanTarget(null)} />

          {/* Base Map Tile Layers: Standard OpenStreetMap vs ESRI World Imagery Satellite */}
          {baseMap === 'satellite' ? (
            <TileLayer
              key="esri-satellite"
              attribution="Tiles &copy; Esri &mdash; Source: Esri, i-cubed, USDA, USGS, AEX, GeoEye, Getmapping, Aerogrid, IGN, IGP, UPR-EGP, and the GIS User Community"
              url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
              maxZoom={19}
              eventHandlers={{
                tileerror: (err) => console.warn('Satellite tile failed to load:', err),
              }}
            />
          ) : (
            <TileLayer
              key="osm-streets"
              attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
              url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
              maxZoom={19}
              eventHandlers={{
                tileerror: (err) => console.warn('Streets tile failed to load:', err),
              }}
            />
          )}

          {/* User Live GPS Marker */}
          {showGpsLayer && userCoords && (
            <>
              <Marker position={userCoords} icon={createGpsIcon(userLocation?.accuracy)}>
                <Popup>
                  <div style={{ padding: 4, minWidth: 160 }}>
                    <strong style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'var(--accent)' }}>
                      <Crosshair size={14} />
                      {userLocation?.accuracy ? `Live GPS Location` : 'Current Device Position'}
                    </strong>
                    <div style={{ fontSize: 11, color: '#8e9aa8', marginTop: 3 }}>
                      {userCoords[0].toFixed(5)}° N, {userCoords[1].toFixed(5)}° E
                    </div>
                    {userLocation?.accuracy && (
                      <div style={{ fontSize: 10, color: 'var(--accent)', marginTop: 3, fontWeight: 600 }}>
                        Estimated Accuracy: ±{Math.round(userLocation.accuracy)}m
                      </div>
                    )}
                    {userLocation?.timestamp && (
                      <div style={{ fontSize: 10, color: '#64748b', marginTop: 2 }}>
                        Acquired {new Date(userLocation.timestamp).toLocaleTimeString()}
                      </div>
                    )}
                  </div>
                </Popup>
              </Marker>

              {/* GPS Accuracy Radius (subtle, non-intrusive) */}
              <Circle
                center={userCoords}
                radius={userLocation?.accuracy ? Math.min(Math.max(userLocation.accuracy, 15), 500) : 50}
                pathOptions={{
                  color: 'var(--accent, #2de2b0)',
                  fillColor: 'var(--accent, #2de2b0)',
                  fillOpacity: 0.07,
                  weight: 1,
                  dashArray: '3, 5',
                }}
              />
            </>
          )}

          {/* Route Polylines: Primary route (prominent teal) vs Alternatives (muted gray/dashed) */}
          {showRouteLayer &&
            validRoutes.map((route) => {
              const isSelected = route.id === (activeRoute?.id || selectedRouteId)
              if (!route.waypoints || route.waypoints.length < 2) return null

              return (
                <Polyline
                  key={route.id}
                  positions={route.waypoints}
                  pathOptions={{
                    color: isSelected ? (route.color || '#2de2b0') : '#64748b',
                    weight: isSelected ? 6 : 4,
                    opacity: isSelected ? 0.95 : 0.55,
                    dashArray: isSelected ? undefined : '5, 8',
                  }}
                  eventHandlers={{
                    click: () => onSelectRoute && onSelectRoute(route),
                  }}
                >
                  <Popup>
                    <div style={{ padding: 4, minWidth: 200 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                        <span
                          style={{
                            width: 8,
                            height: 8,
                            borderRadius: '50%',
                            background: isSelected ? '#2de2b0' : '#64748b',
                          }}
                        />
                        <strong>{route.name}</strong>
                      </div>
                      <div style={{ fontSize: 11, color: '#94a3b8', lineHeight: 1.5 }}>
                        <div>
                          <strong>Distance:</strong> {route.distanceKm} km · <strong>Duration:</strong> ~{route.durationMins} mins
                        </div>
                        <div>
                          <strong>Estimated Safety:</strong>{' '}
                          <span style={{ color: route.toneColor || 'var(--accent)', fontWeight: 700 }}>
                            {route.safetyScore}/100 ({route.ratingLabel})
                          </span>
                        </div>
                        <div style={{ fontSize: 10, color: '#64748b', marginTop: 4 }}>
                          {route.calculationType === 'real-road-network' || route.calculationType === 'real-road-osrm'
                            ? 'Real road network polyline tracing actual street centerlines.'
                            : 'Navigation corridor.'}
                        </div>
                        {!isSelected && onSelectRoute && (
                          <button
                            type="button"
                            className="btn btn-primary"
                            style={{ fontSize: 10, padding: '3px 8px', marginTop: 6, width: '100%' }}
                            onClick={() => onSelectRoute(route)}
                          >
                            Select this route
                          </button>
                        )}
                      </div>
                    </div>
                  </Popup>
                </Polyline>
              )
            })}

          {/* Route Waypoint Markers: Start (A) and Destination (B) */}
          {showRouteLayer && activeRoute?.waypoints && activeRoute.waypoints.length > 1 && (
            <>
              <Marker
                position={activeRoute.waypoints[0]}
                icon={createWaypointIcon('start')}
              >
                <Popup>
                  <div style={{ padding: 3, fontSize: 11 }}>
                    <strong style={{ color: '#10b981' }}>Journey Origin (A)</strong>
                    <div style={{ color: 'var(--muted)', marginTop: 2 }}>
                      {activeRoute.startName || 'Starting Point'}
                    </div>
                  </div>
                </Popup>
              </Marker>

              <Marker
                position={activeRoute.waypoints[activeRoute.waypoints.length - 1]}
                icon={createWaypointIcon('destination')}
              >
                <Popup>
                  <div style={{ padding: 3, fontSize: 11 }}>
                    <strong style={{ color: '#f43f5e' }}>Journey Destination (B)</strong>
                    <div style={{ color: 'var(--muted)', marginTop: 2 }}>
                      {activeRoute.destinationName || 'Destination Point'}
                    </div>
                  </div>
                </Popup>
              </Marker>
            </>
          )}

          {/* Route Weather Risk Markers */}
          {showWeatherLayer &&
            routeWeatherPoints.map((wp) => (
              <Marker
                key={wp.id}
                position={wp.position}
                icon={createWeatherIcon(wp.condition, wp.tempC)}
              >
                <Popup>
                  <div style={{ minWidth: 170, padding: 3, fontSize: 11 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, marginBottom: 3 }}>
                      <CloudRain size={13} color="var(--accent)" />
                      <span>{wp.condition} · {wp.tempC}°C</span>
                    </div>
                    <div style={{ color: 'var(--muted)', fontSize: 10, lineHeight: 1.4 }}>
                      {wp.advisory}
                    </div>
                  </div>
                </Popup>
              </Marker>
            ))}

          {/* Hazard Proximity Radius Circles */}
          {showHazards &&
            showRadiusCircles &&
            visibleHazards
              .filter((h) => h.severity === 'Critical' || h.severity === 'High')
              .map((h) => {
                const color = SEVERITY_COLORS[h.severity] || '#ff4d4d'
                return (
                  <Circle
                    key={`radius-${h.id}`}
                    center={h.position}
                    radius={h.radiusMeters || 350}
                    pathOptions={{
                      color,
                      fillColor: color,
                      fillOpacity: 0.07,
                      weight: 1,
                      dashArray: '3, 5',
                    }}
                  />
                )
              })}

          {/* Distinct Hazard Markers */}
          {showHazards &&
            visibleHazards.map((hazard) => {
              const isSelected = selectedHazard?.id === hazard.id
              const color = SEVERITY_COLORS[hazard.severity] || '#ffc66d'

              return (
                <Marker
                  key={hazard.id}
                  position={hazard.position}
                  icon={createHazardIcon(hazard.severity, isSelected)}
                  eventHandlers={{
                    click: () => onSelectHazard && onSelectHazard(hazard),
                  }}
                >
                  <Popup>
                    <div style={{ minWidth: 210, maxWidth: 280, padding: 3 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, marginBottom: 5 }}>
                        <span
                          style={{
                            fontSize: 9,
                            fontWeight: 700,
                            padding: '2px 6px',
                            borderRadius: 4,
                            background: `${color}25`,
                            color,
                            textTransform: 'uppercase',
                          }}
                        >
                          {hazard.severity} Severity
                        </span>
                        <span style={{ fontSize: 10, color: '#8e9aa8' }}>{hazard.category}</span>
                      </div>

                      <strong style={{ display: 'block', fontSize: 13, marginBottom: 4, color: '#ffffff' }}>
                        {hazard.title}
                      </strong>
                      <p style={{ margin: '0 0 6px', fontSize: 11, color: '#cbd5e1', lineHeight: 1.4 }}>
                        {hazard.description}
                      </p>

                      <div style={{ fontSize: 10, color: '#8e9aa8', borderTop: '1px solid rgba(255,255,255,0.08)', paddingTop: 5 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                          <span
                            style={{
                              width: 6,
                              height: 6,
                              borderRadius: '50%',
                              background: hazard.sourceType === 'police' ? '#38bdf8' : hazard.sourceType === 'weather' ? '#a78bfa' : hazard.isDemo ? '#f59e0b' : '#10b981',
                            }}
                          />
                          <span>Source: <strong>{hazard.source || 'Verified Feed'}</strong></span>
                        </div>
                        {hazard.locationName && <div style={{ marginTop: 2 }}>Location: {hazard.locationName}</div>}
                      </div>
                    </div>
                  </Popup>
                </Marker>
              )
            })}

          {/* Nearby Emergency Facilities Markers */}
          {visibleFacilities.map((facility) => {
            const coords = facility.coordinates || facility.coords
            const isSelected = selectedFacility?.id === facility.id

            return (
              <Marker
                key={`facility-${facility.id}`}
                position={coords}
                icon={createFacilityIcon(facility.category, isSelected)}
                eventHandlers={{
                  click: () => setSelectedFacility(facility),
                }}
              >
                <Popup>
                  <div style={{ minWidth: 200, maxWidth: 260, padding: 3 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                      <span
                        style={{
                          fontSize: 9,
                          fontWeight: 700,
                          padding: '2px 6px',
                          borderRadius: 4,
                          background: facility.category === 'Hospital' ? 'rgba(239, 68, 68, 0.2)' : facility.category === 'Police' ? 'rgba(59, 130, 246, 0.2)' : 'rgba(16, 185, 129, 0.2)',
                          color: facility.category === 'Hospital' ? '#ef4444' : facility.category === 'Police' ? '#3b82f6' : '#10b981',
                          textTransform: 'uppercase',
                        }}
                      >
                        {facility.category}
                      </span>
                      {facility.open24Hours && (
                        <span style={{ fontSize: 9, color: 'var(--accent)', fontWeight: 600 }}>24/7 Verified</span>
                      )}
                    </div>

                    <strong style={{ display: 'block', fontSize: 12, marginBottom: 3, color: '#ffffff' }}>
                      {facility.name}
                    </strong>

                    <div style={{ fontSize: 11, color: '#94a3b8', lineHeight: 1.4 }}>
                      {facility.address && <div>{facility.address}</div>}
                      {facility.distance && (
                        <div style={{ color: 'var(--accent)', fontWeight: 600, marginTop: 2 }}>
                          Distance: {facility.distance}
                        </div>
                      )}
                      {facility.phone && (
                        <div style={{ marginTop: 2 }}>Phone: {facility.phone}</div>
                      )}
                    </div>

                    {onSelectDestination && (
                      <button
                        type="button"
                        className="btn btn-primary"
                        style={{ fontSize: 10, padding: '4px 8px', marginTop: 6, width: '100%' }}
                        onClick={() => onSelectDestination(facility)}
                      >
                        Navigate Here
                      </button>
                    )}
                  </div>
                </Popup>
              </Marker>
            )
          })}
        </MapContainer>

        {/* Honest Uncentered Location Notification */}
        {isUncentered && (
          <div
            className="uncentered-location-notice"
            style={{
              position: 'absolute',
              top: 12,
              left: '50%',
              transform: 'translateX(-50%)',
              zIndex: 500,
              background: 'rgba(11, 17, 32, 0.94)',
              backdropFilter: 'blur(8px)',
              padding: '8px 16px',
              borderRadius: 8,
              border: '1px solid var(--line)',
              fontSize: 12,
              color: 'var(--muted)',
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              boxShadow: '0 4px 16px rgba(0,0,0,0.5)',
              whiteSpace: 'nowrap',
            }}
          >
            <Compass size={14} color="var(--accent)" />
            <span>Location not detected — enable GPS or search for a location</span>
            {onRefreshLocation && (
              <button
                type="button"
                className="btn btn-quiet"
                style={{ fontSize: 10, padding: '3px 8px', minHeight: 24 }}
                onClick={onRefreshLocation}
                disabled={isLocating}
              >
                <RefreshCw size={10} className={isLocating ? 'spin' : ''} /> Enable GPS
              </button>
            )}
          </div>
        )}

        {/* Floating Consolidated Quick Action Toolbar (top-right) */}
        <div
          style={{
            position: 'absolute',
            top: 12,
            right: 12,
            zIndex: 500,
            display: 'flex',
            flexDirection: 'column',
            gap: 7,
          }}
        >
          {/* Full-Screen Expand / Collapse Toggle */}
          <button
            type="button"
            className="btn btn-quiet"
            style={{
              background: isExpanded ? 'var(--accent, #2de2b0)' : 'rgba(11, 17, 32, 0.92)',
              color: isExpanded ? '#000000' : '#ffffff',
              backdropFilter: 'blur(8px)',
              padding: '7px 11px',
              fontSize: 11,
              fontWeight: 600,
              minHeight: 32,
              boxShadow: '0 3px 12px rgba(0,0,0,0.4)',
              border: '1px solid var(--line)',
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              cursor: 'pointer',
              transition: 'all 0.15s ease',
            }}
            onClick={() => setIsExpanded((prev) => !prev)}
            title={isExpanded ? 'Exit full-screen map (Esc)' : 'Expand map to full screen'}
            aria-label={isExpanded ? 'Exit full-screen map' : 'Expand map to full screen'}
          >
            {isExpanded ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
            <span>{isExpanded ? 'Exit Full Screen' : 'Expand Map'}</span>
          </button>

          {/* Fit Route Button (active if routes present) */}
          {validRoutes.length > 0 && (
            <button
              type="button"
              className="btn btn-quiet"
              style={{
                background: 'rgba(11, 17, 32, 0.92)',
                backdropFilter: 'blur(8px)',
                padding: '6px 10px',
                fontSize: 11,
                minHeight: 32,
                boxShadow: '0 2px 8px rgba(0,0,0,0.3)',
                border: '1px solid var(--line)',
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                cursor: 'pointer',
              }}
              onClick={handleFitRoute}
              title="Fit map view to route bounds"
              aria-label="Fit route on map"
            >
              <Navigation size={12} color="var(--accent)" />
              <span>Fit Route</span>
            </button>
          )}

          {/* GPS Refresh Button */}
          {onRefreshLocation && (
            <button
              type="button"
              className="btn btn-quiet"
              style={{
                background: 'rgba(11, 17, 32, 0.92)',
                backdropFilter: 'blur(8px)',
                padding: '6px 10px',
                fontSize: 11,
                minHeight: 32,
                boxShadow: '0 2px 8px rgba(0,0,0,0.3)',
                border: '1px solid var(--line)',
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                cursor: 'pointer',
              }}
              onClick={onRefreshLocation}
              disabled={isLocating}
              title="Refresh device GPS coordinates"
              aria-label="Refresh current location"
            >
              <RefreshCw size={12} className={isLocating ? 'spin' : ''} />
              <span>{isLocating ? 'Locating...' : 'Refresh GPS'}</span>
            </button>
          )}

          {/* Follow / Center GPS Button */}
          {userCoords && (
            <button
              type="button"
              className={`btn ${autoFollowGps ? 'btn-primary' : 'btn-quiet'}`}
              style={{
                background: autoFollowGps ? undefined : 'rgba(11, 17, 32, 0.92)',
                backdropFilter: 'blur(8px)',
                padding: '6px 10px',
                fontSize: 11,
                minHeight: 32,
                boxShadow: '0 2px 8px rgba(0,0,0,0.3)',
                border: '1px solid var(--line)',
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                cursor: 'pointer',
              }}
              onClick={() => setAutoFollowGps((prev) => !prev)}
              title={autoFollowGps ? 'Auto-following GPS location' : 'Center on GPS location'}
              aria-label="Center on GPS location"
            >
              <LocateFixed size={12} />
              <span>{autoFollowGps ? 'Following' : 'Center GPS'}</span>
            </button>
          )}
        </div>

        {/* Live GPS Accuracy Indicator Pill */}
        {userLocation?.accuracy && (
          <div
            style={{
              position: 'absolute',
              bottom: 12,
              right: 12,
              zIndex: 500,
              background: 'rgba(11, 17, 32, 0.92)',
              backdropFilter: 'blur(8px)',
              padding: '5px 12px',
              borderRadius: 20,
              border: '1px solid var(--line)',
              fontSize: 10,
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              color: userLocation.accuracy < 30 ? 'var(--accent)' : 'var(--amber)',
            }}
          >
            <span
              style={{
                width: 6,
                height: 6,
                borderRadius: '50%',
                background: userLocation.accuracy < 30 ? 'var(--accent)' : 'var(--amber)',
              }}
            />
            GPS Accuracy: ±{Math.round(userLocation.accuracy)}m
          </div>
        )}

        {/* Collapsible Nearby Facilities Drawer Panel (Docked Bottom-Right) */}
        {facilitiesPanelOpen && (
          <aside
            role="region"
            aria-label="Nearby facilities panel"
            style={{
              position: 'absolute',
              bottom: 12,
              right: 12,
              width: 320,
              maxHeight: '75%',
              zIndex: 600,
              background: 'rgba(11, 17, 32, 0.96)',
              backdropFilter: 'blur(12px)',
              borderRadius: 10,
              border: '1px solid var(--line)',
              display: 'flex',
              flexDirection: 'column',
              boxShadow: '0 8px 30px rgba(0,0,0,0.7)',
              overflow: 'hidden',
            }}
          >
            {/* Header */}
            <div
              style={{
                padding: '10px 14px',
                borderBottom: '1px solid var(--line)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <strong style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: '#ffffff' }}>
                <Building2 size={14} color="var(--accent)" /> Nearby Facilities ({visibleFacilities.length})
              </strong>
              <button
                type="button"
                className="btn btn-quiet"
                style={{ padding: 4, minHeight: 'auto', border: 'none' }}
                onClick={() => setFacilitiesPanelOpen(false)}
                aria-label="Close facilities panel"
              >
                <X size={14} />
              </button>
            </div>

            {/* Filter Tabs */}
            <div
              style={{
                display: 'flex',
                gap: 4,
                padding: '6px 10px',
                borderBottom: '1px solid var(--line)',
                background: 'rgba(255, 255, 255, 0.02)',
              }}
            >
              {['ALL', 'HOSPITAL', 'POLICE', 'PHARMACY'].map((tab) => (
                <button
                  type="button"
                  key={tab}
                  className={`pill ${facilityFilter === tab ? 'pill-accent' : ''}`}
                  style={{ fontSize: 9, padding: '2px 7px', cursor: 'pointer' }}
                  onClick={() => setFacilityFilter(tab)}
                >
                  {tab === 'ALL' ? 'All' : tab === 'HOSPITAL' ? 'Hospitals' : tab === 'POLICE' ? 'Police' : 'Pharmacies'}
                </button>
              ))}
            </div>

            {/* Facility List */}
            <div style={{ flex: 1, overflowY: 'auto', padding: 8, display: 'grid', gap: 6 }}>
              {isFetchingFacilities && (
                <div style={{ padding: 16, textAlign: 'center', fontSize: 11, color: 'var(--muted)' }}>
                  Searching verified facilities via Overpass...
                </div>
              )}

              {facilityFetchError && (
                <div style={{ padding: 10, textAlign: 'center', fontSize: 11, color: 'var(--coral)' }}>
                  {facilityFetchError}
                </div>
              )}

              {!isFetchingFacilities && panelFilteredFacilities.length === 0 && (
                <div style={{ padding: 16, textAlign: 'center', fontSize: 11, color: 'var(--muted)' }}>
                  {anyFacilityLayerActive
                    ? 'No facilities found within search area.'
                    : 'Toggle Hospital, Police, or Pharmacy layer to discover facilities.'}
                </div>
              )}

              {panelFilteredFacilities.map((fac) => (
                <div
                  key={fac.id}
                  style={{
                    padding: '8px 10px',
                    borderRadius: 6,
                    border: '1px solid var(--line)',
                    background: selectedFacility?.id === fac.id ? 'rgba(45, 226, 176, 0.08)' : 'rgba(255, 255, 255, 0.02)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 3,
                    cursor: 'pointer',
                    transition: 'all 0.15s ease',
                  }}
                  onClick={() => handlePanToFacility(fac)}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span
                      style={{
                        fontSize: 9,
                        fontWeight: 700,
                        padding: '1px 5px',
                        borderRadius: 3,
                        background: fac.category === 'Hospital' ? 'rgba(239, 68, 68, 0.2)' : fac.category === 'Police' ? 'rgba(59, 130, 246, 0.2)' : 'rgba(16, 185, 129, 0.2)',
                        color: fac.category === 'Hospital' ? '#ef4444' : fac.category === 'Police' ? '#3b82f6' : '#10b981',
                        textTransform: 'uppercase',
                      }}
                    >
                      {fac.category}
                    </span>
                    {fac.distance && (
                      <span style={{ fontSize: 10, color: 'var(--accent)', fontWeight: 600 }}>{fac.distance}</span>
                    )}
                  </div>
                  <strong style={{ fontSize: 11, color: '#ffffff' }}>{fac.name}</strong>
                  {fac.address && <span style={{ fontSize: 10, color: 'var(--muted)' }}>{fac.address}</span>}
                  {fac.phone && <span style={{ fontSize: 9, color: 'var(--muted)' }}>Phone: {fac.phone}</span>}
                </div>
              ))}
            </div>
          </aside>
        )}

        {/* Modern Interactive Collapsible Legend Dock */}
        {showLegend && (
          <aside
            role="region"
            aria-label="Map Legend"
            style={{
              position: 'absolute',
              bottom: 12,
              left: 12,
              zIndex: 500,
              background: 'rgba(11, 17, 32, 0.94)',
              backdropFilter: 'blur(10px)',
              padding: legendOpen ? '12px 16px' : '7px 12px',
              borderRadius: 8,
              border: '1px solid var(--line)',
              fontSize: 11,
              maxWidth: 260,
              boxShadow: '0 4px 16px rgba(0,0,0,0.5)',
            }}
          >
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 14,
                cursor: 'pointer',
              }}
              onClick={() => setLegendOpen((prev) => !prev)}
            >
              <strong style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: '#ffffff' }}>
                <Layers size={13} color="var(--accent)" /> Navigation Legend
              </strong>
              <span className="muted" style={{ fontSize: 9 }}>
                {legendOpen ? 'Hide' : 'Show'}
              </span>
            </div>

            {legendOpen && (
              <div style={{ marginTop: 10, display: 'grid', gap: 6 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ width: 9, height: 9, borderRadius: '50%', background: tokens.accent, border: '1.5px solid #fff' }} />
                  <span>Your GPS Position</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ width: 8, height: 8, borderRadius: '50%', background: SEVERITY_COLORS.Critical }} />
                  <span>Critical Hazard (High Risk)</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ width: 8, height: 8, borderRadius: '50%', background: SEVERITY_COLORS.High }} />
                  <span>High Hazard (Caution)</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ width: 8, height: 8, borderRadius: '50%', background: SEVERITY_COLORS.Medium }} />
                  <span>Medium / Roadwork</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ width: 8, height: 8, borderRadius: '50%', background: SEVERITY_COLORS.Low }} />
                  <span>Low / Traffic Congestion</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, borderTop: '1px solid var(--line)', paddingTop: 5 }}>
                  <span style={{ width: 8, height: 8, borderRadius: '50%', background: '#ef4444' }} />
                  <span>Hospital / Emergency</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ width: 8, height: 8, borderRadius: '50%', background: '#3b82f6' }} />
                  <span>Police Station</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ width: 8, height: 8, borderRadius: '50%', background: '#10b981' }} />
                  <span>24/7 Pharmacy</span>
                </div>
                {validRoutes.length > 0 && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, borderTop: '1px solid var(--line)', paddingTop: 5 }}>
                    <span style={{ width: 16, height: 3, background: 'var(--accent)', borderRadius: 2 }} />
                    <span>Real Road Network Polyline</span>
                  </div>
                )}
                <div style={{ display: 'grid', gap: 2, borderTop: '1px solid var(--line)', paddingTop: 5, fontSize: 9, color: 'var(--muted)' }}>
                  <div>• <strong>Police:</strong> Verified incident dispatch</div>
                  <div>• <strong>Weather:</strong> Live Open-Meteo alerts</div>
                  <div>• <strong>Overpass:</strong> Verified OSM facility nodes</div>
                </div>
              </div>
            )}
          </aside>
        )}
      </div>
    </div>
  )
}

export default SafetyMap
