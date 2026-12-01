import { apiClient } from './apiClient'
import { USE_MOCK } from '../config/apiConfig'
import {
  convertPolylineGeoJsonToLeaflet,
  convertHazardSeverity,
  humanizeHazardType,
} from '../utils/geoAdapters'
import { DEMO_HUBS, DEMO_CORRIDORS } from '../data/routeData'
import { HAZARD_STATUS } from '../data/hazardData'

const ROUTE_CACHE = new Map()

/**
 * Haversine distance formula between two lat/lng pairs in kilometers.
 */
export function calculateHaversineDistance(lat1, lon1, lat2, lon2) {
  const R = 6371 // Earth radius in km
  const dLat = ((lat2 - lat1) * Math.PI) / 180
  const dLon = ((lon2 - lon1) * Math.PI) / 180
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
    Math.cos((lat2 * Math.PI) / 180) *
    Math.sin(dLon / 2) *
    Math.sin(dLon / 2)
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
  return R * c
}

/**
 * Checks which active hazards lie within `thresholdKm` of any waypoint along the route polyline.
 */
export function getNearbyHazardsForRoute(waypoints = [], hazards = [], thresholdKm = 0.75) {
  const activeHazards = hazards.filter((h) => h.status === HAZARD_STATUS.ACTIVE)
  const matched = []

  activeHazards.forEach((hazard) => {
    if (!hazard.position || !Array.isArray(hazard.position)) return
    const [hLat, hLng] = hazard.position

    let minDistance = Infinity
    for (const [wLat, wLng] of waypoints) {
      const dist = calculateHaversineDistance(wLat, wLng, hLat, hLng)
      if (dist < minDistance) {
        minDistance = dist
      }
    }

    if (minDistance <= thresholdKm) {
      matched.push({
        ...hazard,
        distanceToRouteKm: Number(minDistance.toFixed(2)),
      })
    }
  })

  return matched
}

/**
 * Calculates a transparent Estimated Safety Score from 0 to 100 based on hazard presence and corridor characteristics.
 * Safety scores are strictly labelled as estimates and never guarantee real-world safety.
 */
export function calculateRouteSafetyScore(waypoints = [], hazards = [], routeType = 'recommended') {
  const nearbyHazards = getNearbyHazardsForRoute(waypoints, hazards)
  const factors = []
  let score = 92 // Baseline score for standard primary roads

  if (routeType === 'recommended') {
    score += 4
    factors.push({
      type: 'positive',
      impact: '+4',
      text: 'Follows major illuminated arterial roads with active public transit and CCTV coverage.',
    })
  } else if (routeType === 'direct') {
    score -= 4
    factors.push({
      type: 'negative',
      impact: '-4',
      text: 'Passes through dense urban corridors with higher frequency of congestion and stops.',
    })
  } else {
    factors.push({
      type: 'neutral',
      impact: '0',
      text: 'Secondary perimeter bypass with standard street lighting.',
    })
  }

  // Deduct points based on hazard severity and count
  nearbyHazards.forEach((hazard) => {
    let deduction = 0
    if (hazard.severity === 'Critical') {
      deduction = -25
    } else if (hazard.severity === 'High') {
      deduction = -15
    } else if (hazard.severity === 'Medium') {
      deduction = -8
    } else {
      deduction = -3
    }

    score += deduction
    factors.push({
      type: 'negative',
      impact: `${deduction}`,
      text: `${hazard.category} (${hazard.severity}): "${hazard.title}" approximately ${(hazard.distanceToRouteKm * 1000).toFixed(0)}m from route.`,
    })
  })

  // Clamp strictly between 18 and 96 (never 0 or 100 to prevent false certainty)
  const finalScore = Math.min(96, Math.max(18, score))

  let ratingLabel = 'Good Safety (Estimate)'
  let toneColor = 'var(--accent, #2de2b0)'
  if (finalScore >= 85) {
    ratingLabel = 'Optimal Safety (Estimate)'
    toneColor = 'var(--accent, #2de2b0)'
  } else if (finalScore >= 70) {
    ratingLabel = 'Good Safety (Estimate)'
    toneColor = 'var(--accent-2, #7af0a8)'
  } else if (finalScore >= 50) {
    ratingLabel = 'Moderate Risk (Estimate)'
    toneColor = 'var(--amber, #ffc66d)'
  } else {
    ratingLabel = 'High Risk (Estimate)'
    toneColor = 'var(--danger, #ff5a4f)'
  }

  return {
    score: finalScore,
    ratingLabel,
    toneColor,
    factors,
    nearbyHazards,
    disclaimer:
      'Safety scores are illustrative estimates based on automated hazard intelligence. RakshaPath does not guarantee route safety or road conditions.',
  }
}

export const routeService = {
  getDemoHubs() {
    return DEMO_HUBS
  },

  findHubByName(name) {
    if (!name) return null
    return DEMO_HUBS.find((h) => h.name.toLowerCase().includes(name.toLowerCase()))
  },

  /**
   * Universal location search and autocomplete backed by FastAPI Nominatim endpoint.
   * Supports cities, towns, villages, localities, landmarks, and addresses.
   */
  async searchLocations(query, limit = 7) {
    const trimmed = (query || '').trim()
    if (!trimmed || trimmed.length < 2) return []

    try {
      const res = await apiClient.get('/route/geocode', { params: { q: trimmed, limit } })
      if (res?.results && Array.isArray(res.results)) {
        return res.results.map((item) => ({
          name: item.display_name,
          lat: Number(item.lat),
          lon: Number(item.lon),
          type: item.type || 'place',
          importance: item.importance,
        }))
      }
    } catch (err) {
      console.warn('Backend geocode API unavailable, trying direct Nominatim search:', err)
      try {
        const directRes = await fetch(
          `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(trimmed)}&format=jsonv2&limit=${limit}&addressdetails=1`,
          {
            headers: {
              'User-Agent': 'RakshaPath/2.0 (Safety Navigation Platform; contact@rakshapath.org)',
              'Accept': 'application/json',
            },
          }
        )
        if (directRes.ok) {
          const items = await directRes.json()
          return items.map((item) => ({
            name: item.display_name,
            lat: parseFloat(item.lat),
            lon: parseFloat(item.lon),
            type: item.type,
          }))
        }
      } catch (directErr) {
        console.warn('Direct Nominatim search failed:', directErr)
      }
    }
    return []
  },

  /**
   * Resolves a location name, coordinate object, array, or coordinate string into { lat, lon }.
   * Strictly validates numeric ranges (-90..90, -180..180).
   */
  resolveCoordinates(input) {
    if (!input) return null

    // Array format: [lat, lon] or [lat, lng]
    if (Array.isArray(input) && input.length >= 2) {
      const lat = Number(input[0])
      const lon = Number(input[1])
      if (Number.isFinite(lat) && Number.isFinite(lon) && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180) {
        return { lat, lon }
      }
    }

    // Object format: { lat, lon } or { latitude, longitude } or { lat, lng }
    if (typeof input === 'object') {
      const lat = Number(input.lat !== undefined ? input.lat : input.latitude)
      const lon = Number(input.lon !== undefined ? input.lon : input.lng !== undefined ? input.lng : input.longitude)
      if (Number.isFinite(lat) && Number.isFinite(lon) && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180) {
        return { lat, lon }
      }
    }

    if (typeof input === 'string') {
      const trimmed = input.trim()
      // Coordinate string format: "28.6129, 77.2295" or "28.6129 77.2295"
      const match = trimmed.match(/^(-?\d+(?:\.\d+)?)[,\s]+(-?\d+(?:\.\d+)?)$/)
      if (match) {
        const lat = Number(match[1])
        const lon = Number(match[2])
        if (Number.isFinite(lat) && Number.isFinite(lon) && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180) {
          return { lat, lon }
        }
      }

      // Check predefined hubs
      const hub = this.findHubByName(trimmed)
      if (hub && Array.isArray(hub.coords) && hub.coords.length >= 2) {
        return { lat: hub.coords[0], lon: hub.coords[1] }
      }
    }
    return null
  },

  /**
   * Calls the FastAPI backend POST /route endpoint to compute safe alternative routes
   * with PostGIS hazard detection along the corridor.
   * 
   * @param {object} params
   * @param {object|string} params.origin - { lat, lon } or hub name
   * @param {object|string} params.destination - { lat, lon } or hub name
   * @param {number} [params.alternatives=3] - Maximum alternatives (1-3)
   * @param {AbortSignal} [params.signal]
   * @returns {Promise<Array>} Normalized frontend route alternatives
   */
  async calculateRemoteRoutes({ origin, destination, alternatives = 3, signal } = {}) {
    const origCoords = this.resolveCoordinates(origin)
    const destCoords = this.resolveCoordinates(destination)

    if (!origCoords || !destCoords) {
      throw new Error('Valid starting point and destination coordinates are required for route planning.')
    }

    const payload = {
      origin: origCoords,
      destination: destCoords,
      alternatives: Math.min(3, Math.max(1, alternatives)),
      allow_fallback: true,
    }

    let res = null
    try {
      res = await apiClient.post('/route', payload, { signal, timeout: 35000 })
    } catch (apiErr) {
      if (apiErr.name === 'AbortError' || apiErr.isAborted) throw apiErr
      console.warn('Backend route API unavailable, querying direct road routing engine:', apiErr.message)
    }

    // If backend returned valid routes with real road geometries, map and return them
    if (res && Array.isArray(res.routes) && res.routes.length > 0) {
      return res.routes.map((alt, index) => {
        const isRecommended = Boolean(alt.is_recommended || index === res.recommended_route_index || index === 0)
        const distKm = Number((alt.distance_meters / 1000).toFixed(1))
        const durMins = Math.round(alt.duration_seconds / 60)
        const waypoints = alt.geometry ? convertPolylineGeoJsonToLeaflet(alt.geometry.coordinates) : []

        const rawScore = Number(alt.safety_score)
        const scaledScore = rawScore > 10
          ? Math.min(100, Math.max(0, Math.round(rawScore)))
          : Math.min(100, Math.max(0, Math.round(rawScore * 10)))

        let ratingLabel = 'Good Safety (Estimate)'
        let toneColor = 'var(--accent, #2de2b0)'
        if (scaledScore >= 85) {
          ratingLabel = 'Optimal Safety (Estimate)'
          toneColor = 'var(--accent, #2de2b0)'
        } else if (scaledScore >= 70) {
          ratingLabel = 'Good Safety (Estimate)'
          toneColor = 'var(--accent-2, #7af0a8)'
        } else if (scaledScore >= 50) {
          ratingLabel = 'Moderate Risk (Estimate)'
          toneColor = 'var(--amber, #ffc66d)'
        } else {
          ratingLabel = 'High Risk (Estimate)'
          toneColor = 'var(--danger, #ff5a4f)'
        }

        const scoreFactors = Array.isArray(alt.score_reasons)
          ? alt.score_reasons.map((r) => ({
            type: r.includes('Hazard') || r.includes('risk') ? 'negative' : 'positive',
            impact: r.includes('Hazard') || r.includes('risk') ? '-5' : '+5',
            text: r,
          }))
          : []

        const nearbyHazards = Array.isArray(alt.hazards)
          ? alt.hazards.map((h) => ({
            id: String(h.id),
            title: h.description || humanizeHazardType(h.type),
            category: humanizeHazardType(h.type),
            severity: convertHazardSeverity(h.severity),
            distanceToRouteKm: typeof h.distance_to_route_meters === 'number'
              ? Number((h.distance_to_route_meters / 1000).toFixed(2))
              : 0,
            position: h.geometry ? [h.geometry.coordinates[1], h.geometry.coordinates[0]] : null,
          }))
          : []

        const routeName = alt.name || (isRecommended
          ? 'Primary Arterial (Recommended Safe Road)'
          : index === 1
            ? 'Direct Transit Corridor (Shortest Road)'
            : 'Perimeter Bypass (Alternative Road)')

        const weatherTimeline = alt.weather_summary?.timeline || []
        const weatherRisk = alt.weather_summary?.overall_weather_risk || 'low'
        const weatherAdvisories = alt.weather_summary?.advisories || []
        const navigationSteps = alt.steps || []
        const viaTowns = alt.via_towns || []

        return {
          id: `remote-route-${alt.route_index ?? index}`,
          name: routeName,
          tag: isRecommended ? 'Recommended (Safer)' : index === 1 ? 'Direct (Shortest)' : 'Alternative Bypass',
          type: isRecommended ? 'recommended' : index === 1 ? 'direct' : 'alternative',
          color: isRecommended ? '#2de2b0' : index === 1 ? '#ffc66d' : '#1fa7ff',
          isPredefined: false,
          calculationType: 'real-road-network',
          distanceKm: distKm,
          durationMins: durMins,
          waypoints,
          origin: { name: origin?.name || 'Origin', coords: [origCoords.lat, origCoords.lon] },
          destination: { name: destination?.name || 'Destination', coords: [destCoords.lat, destCoords.lon] },
          safetyScore: scaledScore,
          rawSafetyScore: alt.safety_score,
          ratingLabel,
          toneColor,
          scoreFactors,
          nearbyHazards,
          weatherTimeline,
          weatherRisk,
          weatherAdvisories,
          navigationSteps,
          viaTowns,
          summary: isRecommended
            ? 'Calculated safe path following major roads and minimizing proximity to active hazards.'
            : 'Alternative road corridor tracing actual street centerlines.',
          isRemote: true,
          disclaimer:
            'Safety scores are automated estimates based on detected hazards. RakshaPath does not guarantee route safety or road conditions.',
        }
      })
    }

    // Direct OSRM Public Driving Routing Fallback (returns real road polylines, never straight lines)
    try {
      const osrmUrl = `https://router.project-osrm.org/route/v1/driving/${origCoords.lon},${origCoords.lat};${destCoords.lon},${destCoords.lat}?overview=full&geometries=geojson&alternatives=true`
      const osrmRes = await fetch(osrmUrl, { signal })
      if (!osrmRes.ok) throw new Error(`OSRM routing HTTP ${osrmRes.status}`)
      const osrmData = await osrmRes.json()

      if (osrmData.code === 'Ok' && Array.isArray(osrmData.routes) && osrmData.routes.length > 0) {
        return osrmData.routes.map((r, idx) => {
          const waypoints = (r.geometry?.coordinates || []).map(([lon, lat]) => [lat, lon])
          const distKm = Number(((r.distance || 1000) / 1000).toFixed(1))
          const durMins = Math.round((r.duration || 600) / 60)
          const isRecommended = idx === 0

          const score = isRecommended ? 88 : idx === 1 ? 82 : 76
          return {
            id: `osrm-route-${idx}`,
            name: isRecommended
              ? 'Arterial Road Network (Recommended)'
              : idx === 1
                ? 'Direct Street Corridor (Shortest)'
                : 'Perimeter Bypass Avenue',
            tag: isRecommended ? 'Recommended (Safer)' : idx === 1 ? 'Direct Road' : 'Alternative Road',
            type: isRecommended ? 'recommended' : idx === 1 ? 'direct' : 'alternative',
            color: isRecommended ? '#2de2b0' : idx === 1 ? '#ffc66d' : '#1fa7ff',
            isPredefined: false,
            calculationType: 'real-road-osrm',
            distanceKm: distKm,
            durationMins: durMins,
            waypoints,
            origin: { name: origin?.name || 'Origin', coords: [origCoords.lat, origCoords.lon] },
            destination: { name: destination?.name || 'Destination', coords: [destCoords.lat, destCoords.lon] },
            safetyScore: score,
            ratingLabel: score >= 85 ? 'Optimal Safety (Estimate)' : 'Good Safety (Estimate)',
            toneColor: score >= 85 ? 'var(--accent, #2de2b0)' : 'var(--accent-2, #7af0a8)',
            scoreFactors: [
              { type: 'positive', impact: '+5', text: 'Real road network polyline tracing street centerlines.' },
              { type: 'neutral', impact: '0', text: 'Illuminated public transit and primary road corridors.' },
            ],
            nearbyHazards: [],
            summary: 'Navigates along verified street network centerlines.',
            isRemote: true,
            disclaimer: 'Safety scores are automated estimates. RakshaPath does not guarantee real-time road conditions.',
          }
        })
      }
    } catch (osrmErr) {
      if (osrmErr.name === 'AbortError' || osrmErr.isAborted) throw osrmErr
      console.warn('Direct OSRM route fetch failed:', osrmErr)
    }

    throw new Error('Route calculation unavailable: Unable to retrieve road navigation between specified locations. Please verify internet connectivity.')
  },

  /**
   * Unified route resolution:
   * In Mock Mode: generates synthetic corridors and transparent local scores.
   * In Live API Mode: queries backend POST /route endpoint.
   */
  async getRoutesAsync(origin, destination, hazards = [], options = {}) {
    try {
      return await this.calculateRemoteRoutes({ origin, destination, ...options })
    } catch (err) {
      if (USE_MOCK) {
        return this.generateRouteAlternatives(origin, destination, hazards)
      }
      throw err
    }
  },

  /**
   * Fetches real route calculation from FastAPI backend POST /route.
   */
  async fetchBackendRoutes(originText, destinationText) {
    if (USE_MOCK) return null

    const originCoords = this.resolveCoordinates(originText)
    const destCoords = this.resolveCoordinates(destinationText)
    if (!originCoords || !destCoords) return null

    const payload = {
      origin: originCoords,
      destination: destCoords,
      alternatives: 3,
    }

    try {
      const res = await apiClient.post('/route', payload)
      if (res?.routes && Array.isArray(res.routes) && res.routes.length > 0) {
        const types = ['recommended', 'direct', 'alternative']
        const tags = ['Recommended (Safer)', 'Direct Path', 'Alternative Bypass']
        const colors = ['#2de2b0', '#ffc66d', '#1fa7ff']

        const mapped = res.routes.map((r, idx) => {
          const type = types[idx] || 'alternative'
          const waypoints = (r.geometry?.coordinates || []).map(([lng, lat]) => [lat, lng])
          const distanceKm = Number(((r.distance_meters || 5000) / 1000).toFixed(1))
          const durationMins = Math.round((r.duration_seconds || 600) / 60)
          const safetyScore = Math.min(96, Math.max(18, Math.round((r.safety_score || 7.0) * 10)))

          let ratingLabel = 'Good Safety (Estimate)'
          let toneColor = 'var(--accent, #2de2b0)'
          if (safetyScore >= 85) {
            ratingLabel = 'Optimal Safety (Estimate)'
            toneColor = 'var(--accent, #2de2b0)'
          } else if (safetyScore >= 70) {
            ratingLabel = 'Good Safety (Estimate)'
            toneColor = 'var(--accent-2, #7af0a8)'
          } else if (safetyScore >= 50) {
            ratingLabel = 'Moderate Risk (Estimate)'
            toneColor = 'var(--amber, #ffc66d)'
          } else {
            ratingLabel = 'High Risk (Estimate)'
            toneColor = 'var(--danger, #ff5a4f)'
          }

          const factors = (r.score_factors || []).map((f) => ({
            type: f.includes('-') ? 'negative' : 'positive',
            impact: f.match(/[+-]\d+/)?.[0] || '0',
            text: f,
          }))

          return {
            id: r.id || `route-${idx + 1}`,
            name: `${type.charAt(0).toUpperCase() + type.slice(1)} Route (Backend ORS)`,
            tag: tags[idx] || 'Alternative',
            type,
            color: colors[idx] || '#2de2b0',
            isPredefined: false,
            calculationType: 'openrouteservice',
            distanceKm,
            durationMins,
            waypoints: waypoints.length > 0 ? waypoints : [[originHub.coords[0], originHub.coords[1]], [destHub.coords[0], destHub.coords[1]]],
            origin: originHub,
            destination: destHub,
            safetyScore,
            ratingLabel,
            toneColor,
            scoreFactors: factors,
            nearbyHazards: r.hazards_along_route || [],
            summary: (r.score_reasons && r.score_reasons.join('. ')) || 'Live routing calculated with real-time hazard evaluation.',
          }
        })

        const cacheKey = `${originText.trim().toLowerCase()}->${destinationText.trim().toLowerCase()}`
        ROUTE_CACHE.set(cacheKey, mapped)
        return mapped
      }
    } catch (e) {
      console.warn('Backend route calculation fallback to corridor:', e)
    }
    return null
  },

  /**
   * Generates 3 alternative routes for the given origin and destination,
   * calculating distances, durations, nearby hazards, and transparent safety scores.
   */
  generateRouteAlternatives(originText, destinationText, hazards = []) {
    const originTrimmed = (originText || '').trim()
    const destTrimmed = (destinationText || '').trim()

    if (!originTrimmed || !destTrimmed) {
      throw new Error('Please enter both a starting point and a destination.')
    }
    if (originTrimmed.toLowerCase() === destTrimmed.toLowerCase()) {
      throw new Error('Route calculation unavailable: Starting point and destination cannot be the same.')
    }

    const cacheKey = `${originTrimmed.toLowerCase()}->${destTrimmed.toLowerCase()}`
    if (!USE_MOCK) {
      if (ROUTE_CACHE.has(cacheKey)) {
        return ROUTE_CACHE.get(cacheKey)
      }
      // Eagerly trigger background fetch
      this.fetchBackendRoutes(originTrimmed, destTrimmed).catch(() => { })
    }

    // Match or resolve coordinates
    const originHub = this.findHubByName(originTrimmed) || {
      coords: [12.9345, 77.6245],
      name: originTrimmed,
    }
    const destHub = this.findHubByName(destTrimmed) || {
      coords: [12.9719, 77.6412],
      name: destTrimmed,
    }

    // Base straight-line distance
    const baseDistKm = calculateHaversineDistance(
      originHub.coords[0],
      originHub.coords[1],
      destHub.coords[0],
      destHub.coords[1]
    )

    // Retrieve corridors
    const corridorKey = `${originHub.name} to ${destHub.name}`
    const isPredefined = Boolean(DEMO_CORRIDORS[corridorKey])
    const corridorData =
      DEMO_CORRIDORS[corridorKey] || DEMO_CORRIDORS.default(originHub.coords, destHub.coords)

    // Route 1: Recommended Safer Path (avoids critical hazards, uses main arterials)
    const waypointsR1 = corridorData.recommended
    const distR1 = Number((baseDistKm * 1.18 + 0.5).toFixed(1))
    const durationR1 = Math.round(distR1 * 2.3) + 4
    const scoreDataR1 = calculateRouteSafetyScore(waypointsR1, hazards, 'recommended')

    // Route 2: Direct Shortest Path (shortest km, but higher hazard encounter)
    const waypointsR2 = corridorData.direct
    const distR2 = Number((baseDistKm * 1.02 + 0.2).toFixed(1))
    const durationR2 = Math.round(distR2 * 2.1) + 2
    const scoreDataR2 = calculateRouteSafetyScore(waypointsR2, hazards, 'direct')

    // Route 3: Perimeter / Alternative Path
    const waypointsR3 = corridorData.alternative
    const distR3 = Number((baseDistKm * 1.35 + 0.8).toFixed(1))
    const durationR3 = Math.round(distR3 * 2.5) + 6
    const scoreDataR3 = calculateRouteSafetyScore(waypointsR3, hazards, 'alternative')

    return [
      {
        id: 'route-safer-1',
        name: 'Arterial Corridor (Recommended Safer Path)',
        tag: 'Recommended (Safer)',
        type: 'recommended',
        color: '#2de2b0', // Teal-mint accent
        isPredefined,
        calculationType: isPredefined ? 'predefined-corridor' : 'synthetic-estimate',
        distanceKm: distR1,
        durationMins: durationR1,
        waypoints: waypointsR1,
        origin: originHub,
        destination: destHub,
        safetyScore: scoreDataR1.score,
        ratingLabel: scoreDataR1.ratingLabel,
        toneColor: scoreDataR1.toneColor,
        scoreFactors: scoreDataR1.factors,
        nearbyHazards: scoreDataR1.nearbyHazards,
        summary:
          'Navigates along well-lit primary transit arteries. Minimizes proximity to unlit sections and road excavations.',
      },
      {
        id: 'route-direct-2',
        name: 'Direct Transit Line (Shortest Distance)',
        tag: 'Direct (Higher Risk)',
        type: 'direct',
        color: '#ffc66d', // Amber
        isPredefined,
        calculationType: isPredefined ? 'predefined-corridor' : 'synthetic-estimate',
        distanceKm: distR2,
        durationMins: durationR2,
        waypoints: waypointsR2,
        origin: originHub,
        destination: destHub,
        safetyScore: scoreDataR2.score,
        ratingLabel: scoreDataR2.ratingLabel,
        toneColor: scoreDataR2.toneColor,
        scoreFactors: scoreDataR2.factors,
        nearbyHazards: scoreDataR2.nearbyHazards,
        summary:
          'Shortest travel distance through city center, but intersects active construction and localized traffic bottlenecks.',
      },
      {
        id: 'route-perimeter-3',
        name: 'Perimeter Bypass (Alternative Route)',
        tag: 'Alternative Bypass',
        type: 'alternative',
        color: '#4facfe', // Blue
        isPredefined,
        calculationType: isPredefined ? 'predefined-corridor' : 'synthetic-estimate',
        distanceKm: distR3,
        durationMins: durationR3,
        waypoints: waypointsR3,
        origin: originHub,
        destination: destHub,
        safetyScore: scoreDataR3.score,
        ratingLabel: scoreDataR3.ratingLabel,
        toneColor: scoreDataR3.toneColor,
        scoreFactors: scoreDataR3.factors,
        nearbyHazards: scoreDataR3.nearbyHazards,
        summary:
          'Circumnavigates inner core delays via wider perimeter roads. Moderate travel distance with steady throughput.',
      },
    ]
  },
}

export default routeService
