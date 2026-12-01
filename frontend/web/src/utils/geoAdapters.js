/**
 * RakshaPath Geo & Data Adapters
 * 
 * Provides unified coordinate and severity conversions between
 * PostGIS GeoJSON ([longitude, latitude]) and React Leaflet ([latitude, longitude]).
 */

/**
 * Converts GeoJSON [longitude, latitude] to Leaflet [latitude, longitude].
 * 
 * @param {[number, number]} coord - [lon, lat]
 * @returns {[number, number]} [lat, lng]
 */
export function geoJsonToLeaflet(coord) {
  if (!Array.isArray(coord) || coord.length < 2) return [0, 0]
  const [lon, lat] = coord
  return [Number(lat), Number(lon)]
}

/**
 * Converts Leaflet [latitude, longitude] to GeoJSON [longitude, latitude].
 * 
 * @param {[number, number]} coord - [lat, lng]
 * @returns {[number, number]} [lon, lat]
 */
export function leafletToGeoJson(coord) {
  if (!Array.isArray(coord) || coord.length < 2) return [0, 0]
  const [lat, lng] = coord
  return [Number(lng), Number(lat)]
}

/**
 * Converts a GeoJSON LineString coordinates array ([[lon, lat], ...]) to Leaflet waypoints ([[lat, lng], ...]).
 * 
 * @param {Array<[number, number]>} coordinates - GeoJSON line coordinates
 * @returns {Array<[number, number]>} Leaflet waypoints
 */
export function convertPolylineGeoJsonToLeaflet(coordinates) {
  if (!Array.isArray(coordinates)) return []
  return coordinates.map((pt) => geoJsonToLeaflet(pt))
}

/**
 * Converts Leaflet waypoints ([[lat, lng], ...]) to a GeoJSON LineString coordinates array ([[lon, lat], ...]).
 * 
 * @param {Array<[number, number]>} waypoints - Leaflet waypoints
 * @returns {Array<[number, number]>} GeoJSON line coordinates
 */
export function convertPolylineLeafletToGeoJson(waypoints) {
  if (!Array.isArray(waypoints)) return []
  return waypoints.map((pt) => leafletToGeoJson(pt))
}

/**
 * Converts integer severity (1-4) from FastAPI backend into frontend display labels.
 * 1 -> 'Low'
 * 2 -> 'Medium'
 * 3 -> 'High'
 * 4 -> 'Critical'
 * 
 * @param {number|string} severity - Backend integer severity or existing string
 * @returns {'Low' | 'Medium' | 'High' | 'Critical'}
 */
export function convertHazardSeverity(severity) {
  if (typeof severity === 'string') {
    const s = severity.trim().toLowerCase()
    if (s === 'critical' || s === '4') return 'Critical'
    if (s === 'high' || s === '3') return 'High'
    if (s === 'medium' || s === 'moderate' || s === '2') return 'Medium'
    return 'Low'
  }
  const num = Number(severity)
  switch (num) {
    case 4:
      return 'Critical'
    case 3:
      return 'High'
    case 2:
      return 'Medium'
    case 1:
    default:
      return 'Low'
  }
}

/**
 * Converts backend snake_case hazard types to human-readable title/category.
 * 
 * @param {string} type - e.g. 'water_logging', 'traffic_congestion', 'accident'
 * @returns {string} Humanized title/category
 */
export function humanizeHazardType(type) {
  if (!type || typeof type !== 'string') return 'General Hazard'
  const mapping = {
    water_logging: 'Water Logging',
    traffic_congestion: 'Traffic Congestion',
    accident: 'Accident Reported',
    road_closure: 'Road Closure',
    severe_weather: 'Severe Weather',
    construction: 'Construction',
    poor_lighting: 'Poor Lighting',
    isolated_stretch: 'Isolated Stretch',
  }
  return mapping[type.toLowerCase()] || type.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
}

/**
 * Normalizes a backend HazardResponse into the frontend hazard format.
 * 
 * @param {object} hazard - Backend HazardResponse object
 * @returns {object} Frontend hazard object
 */
export function normalizeHazard(hazard) {
  if (!hazard || typeof hazard !== 'object') return null

  // Extract coordinates from GeoJSON geometry or location
  let position = [0, 0]
  const geom = hazard.geometry || hazard.location
  if (geom && Array.isArray(geom.coordinates)) {
    position = geoJsonToLeaflet(geom.coordinates)
  } else if (Array.isArray(hazard.position)) {
    position = hazard.position
  }

  const category = humanizeHazardType(hazard.type)
  const severity = convertHazardSeverity(hazard.severity)
  const isExpired = hazard.archived_at != null || (hazard.expires_at && new Date(hazard.expires_at).getTime() < Date.now())

  return {
    id: String(hazard.id),
    title: hazard.title || category,
    category,
    severity,
    position,
    description: hazard.description || `Reported ${category} along corridor.`,
    status: isExpired ? 'Expired' : 'Active',
    confidence: typeof hazard.confidence === 'number' ? hazard.confidence : 1.0,
    source: hazard.source || 'RakshaPath Live API',
    createdAt: hazard.created_at || new Date().toISOString(),
    expiresAt: hazard.expires_at || null,
    archivedAt: hazard.archived_at || null,
    isRemote: true,
  }
}
