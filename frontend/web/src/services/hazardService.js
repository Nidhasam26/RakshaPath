import storageService from './storageService'
import { apiClient } from './apiClient'
import { USE_MOCK } from '../config/apiConfig'
import {
  initialSeedHazards,
  HAZARD_CATEGORIES,
  HAZARD_SEVERITIES,
  HAZARD_STATUS,
} from '../data/hazardData'

export function getUserHazardsKey(userId) {
  return userId ? `rakshapath:${userId}:user_hazards` : 'rakshapath:guest:user_hazards'
}

export function getStatusOverridesKey() {
  return 'rakshapath:global:hazard_status_overrides'
}

export const REMOTE_HAZARDS_KEY = 'rakshapath:remote_hazards'

export function mapBackendHazard(h) {
  let lat = 12.9716
  let lng = 77.5946
  const geom = h.geometry || h.location
  if (geom && geom.type === 'Point' && Array.isArray(geom.coordinates)) {
    lng = Number(geom.coordinates[0])
    lat = Number(geom.coordinates[1])
  } else if (geom && geom.type === 'Polygon' && Array.isArray(geom.coordinates) && geom.coordinates.length > 0) {
    const ring = geom.coordinates[0]
    if (ring && ring.length > 0) {
      lng = Number(ring[0][0])
      lat = Number(ring[0][1])
    }
  }

  const severityMap = { 1: 'Low', 2: 'Medium', 3: 'High', 4: 'Critical' }
  const rawSev = h.severity || 2
  const severity = typeof rawSev === 'number' ? (severityMap[rawSev] || 'Medium') : rawSev

  const category = (h.type || 'Hazard')
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (l) => l.toUpperCase())

  const title = h.description || `${category} reported on route`

  const isDemo = Boolean(
    h.source?.toLowerCase().includes('demo') ||
    h.source?.toLowerCase().includes('seed') ||
    h.source?.toLowerCase().includes('simulat') ||
    h.verification_status === 'simulated_demo'
  )
  let displaySource = 'Real-Time Ingestion Feed'
  let sourceType = 'live'
  let isVerified = false

  if (h.source === 'police_verified' || h.verification_status === 'verified_police') {
    displaySource = 'Verified Police Incident'
    sourceType = 'police'
    isVerified = true
  } else if (h.source?.includes('police') || h.verification_status === 'simulated_demo') {
    displaySource = 'Police Incident (Simulated)'
    sourceType = 'police_simulated'
    isVerified = false
  } else if (h.source === 'open_meteo' || h.verification_status === 'live_weather') {
    displaySource = 'Live Weather Alert (Open-Meteo)'
    sourceType = 'weather'
    isVerified = true
  } else if (h.source === 'tomtom' || h.verification_status === 'live_traffic') {
    displaySource = 'TomTom Real-Time Traffic'
    sourceType = 'traffic'
    isVerified = true
  } else if (h.source === 'user' || h.verification_status === 'unverified_user') {
    displaySource = 'Community User Report (Unverified)'
    sourceType = 'user'
    isVerified = false
  } else if (isDemo) {
    displaySource = 'Historical Demonstration Record (Sample)'
    sourceType = 'demo'
    isVerified = false
  } else if (h.source) {
    displaySource = h.source
  }

  return {
    id: String(h.id),
    title,
    category,
    severity,
    position: [lat, lng],
    locationName: `${lat.toFixed(4)}° N, ${lng.toFixed(4)}° E`,
    description: h.description || '',
    reportedAt: h.created_at || new Date().toISOString(),
    expiresAt: h.expires_at || null,
    status: HAZARD_STATUS.ACTIVE,
    radiusMeters: 300,
    source: displaySource,
    sourceType,
    isVerified,
    verificationStatus: h.verification_status || (isVerified ? 'verified' : isDemo ? 'simulated_demo' : 'unverified'),
    userId: 'system',
    isDemo,
  }
}

export const normalizeHazard = mapBackendHazard

export const hazardService = {
  /**
   * Fetches real-time active hazards from FastAPI backend and caches them locally.
   * Supports optional PostGIS bounding box ("min_lon,min_lat,max_lon,max_lat"),
   * hazard type, minimum severity level (1-4), and abort signal.
   * 
   * @param {object} [options]
   * @param {string|Array<number>} [options.bbox]
   * @param {string} [options.type]
   * @param {number} [options.min_severity]
   * @param {AbortSignal} [options.signal]
   * @returns {Promise<Array>} Normalized frontend hazard objects
   */
  async fetchRemoteHazards({ bbox, lat, lon, radius_km, type, min_severity, signal } = {}) {
    if (USE_MOCK) return []

    if (signal?.aborted) {
      const abortErr = new Error('Request was cancelled.')
      abortErr.name = 'AbortError'
      abortErr.isAborted = true
      throw abortErr
    }

    const params = { active_only: true }
    if (bbox) params.bbox = Array.isArray(bbox) ? bbox.join(',') : bbox
    if (lat !== undefined && lon !== undefined) {
      params.lat = lat
      params.lon = lon
      if (radius_km) params.radius_km = radius_km
    }
    if (type) params.type = type
    if (min_severity) params.min_severity = min_severity

    const data = await apiClient.get('/hazards', { params, signal })
    if (!Array.isArray(data)) return []
    const mapped = data.map(mapBackendHazard).filter(Boolean)
    storageService.set(REMOTE_HAZARDS_KEY, mapped)
    return mapped
  },

  /**
   * Triggers hazard ingestion on the backend (POST /hazards/ingest).
   */
  async triggerIngest({ source, bbox, signal } = {}) {
    return apiClient.post('/hazards/ingest', null, {
      params: {
        ...(source && { source }),
        ...(bbox && { bbox: Array.isArray(bbox) ? bbox.join(',') : bbox }),
      },
      signal,
    })
  },

  /**
   * Gets cached remote backend hazards.
   */
  getRemoteHazards() {
    const list = storageService.get(REMOTE_HAZARDS_KEY, null)
    if (Array.isArray(list)) {
      return list
    }
    // Eagerly trigger background fetch
    this.fetchRemoteHazards().catch(() => { })
    return []
  },

  /**
   * Fetches a single hazard detail by ID from the backend.
   * 
   * @param {string} id
   * @param {object} [options]
   * @param {AbortSignal} [options.signal]
   * @returns {Promise<object|null>}
   */
  async getRemoteHazardById(id, { signal } = {}) {
    if (!id) throw new Error('Hazard ID is required.')
    const data = await apiClient.get(`/hazards/${id}`, { signal })
    return data ? mapBackendHazard(data) : null
  },

  /**
   * Returns default seeded hazards with status dynamically updated for expiration (Mock Mode).
   */
  getSeedHazards() {
    const rawOverrides = storageService.get(getStatusOverridesKey(), {})
    const overrides = rawOverrides && typeof rawOverrides === 'object' ? rawOverrides : {}
    const now = Date.now()

    return initialSeedHazards.map((item) => {
      let status = overrides[item.id] || item.status
      if (status === HAZARD_STATUS.ACTIVE && item.expiresAt && new Date(item.expiresAt).getTime() < now) {
        status = HAZARD_STATUS.EXPIRED
      }
      return {
        ...item,
        status,
      }
    })
  },

  /**
   * Retrieves user-reported hazards from isolated LocalStorage (Mock Mode).
   * Defensively filters out malformed or corrupt entries.
   */
  getUserHazards(userId) {
    const key = getUserHazardsKey(userId)
    const rawReports = storageService.get(key, [])
    const userReports = Array.isArray(rawReports) ? rawReports : []
    const now = Date.now()

    return userReports
      .filter(
        (item) =>
          item &&
          typeof item === 'object' &&
          Array.isArray(item.position) &&
          item.position.length >= 2 &&
          typeof item.position[0] === 'number' &&
          typeof item.position[1] === 'number' &&
          !isNaN(item.position[0]) &&
          !isNaN(item.position[1])
      )
      .map((item) => {
        let status = item.status || HAZARD_STATUS.ACTIVE
        if (status === HAZARD_STATUS.ACTIVE && item.expiresAt && new Date(item.expiresAt).getTime() < now) {
          status = HAZARD_STATUS.EXPIRED
        }
        return {
          ...item,
          status,
        }
      })
  },

  /**
   * Combines seeded hazards and user-submitted hazards for the given account.
   */
  getAllHazards(userId) {
    const baseHazards = USE_MOCK ? this.getSeedHazards() : this.getRemoteHazards()
    const userHazards = this.getUserHazards(userId)
    return [...userHazards, ...baseHazards]
  },

  /**
   * Asynchronously fetches all active hazards (remote hazards in live mode, seed hazards in mock mode, combined with user reports).
   * 
   * @param {string} userId
   * @param {object} [options]
   * @param {AbortSignal} [options.signal]
   * @returns {Promise<Array>}
   */
  async getAllHazardsAsync(userId, { signal } = {}) {
    if (USE_MOCK) {
      return this.getAllHazards(userId)
    }
    const remote = await this.fetchRemoteHazards({ signal })
    const userHazards = this.getUserHazards(userId)
    return [...userHazards, ...remote]
  },

  /**
   * Validates and records a new hazard report scoped to the user account.
   */
  addReport(userId, data) {
    // 1. Validation
    if (!data.title || !data.title.trim()) {
      throw new Error('Hazard title is required.')
    }
    if (!data.category || !HAZARD_CATEGORIES.includes(data.category)) {
      throw new Error('A valid hazard category must be selected.')
    }
    if (!data.severity || !Object.values(HAZARD_SEVERITIES).includes(data.severity)) {
      throw new Error('A valid severity level (Low, Medium, High, Critical) must be chosen.')
    }
    if (!data.description || !data.description.trim()) {
      throw new Error('Please provide an informative description of the hazard.')
    }
    if (
      !data.position ||
      !Array.isArray(data.position) ||
      data.position.length !== 2 ||
      typeof data.position[0] !== 'number' ||
      typeof data.position[1] !== 'number'
    ) {
      throw new Error('Valid geographic coordinates (latitude and longitude) are required.')
    }

    // 2. Duplicate detection: prevent identical title and position reported in last 10 minutes
    const existing = this.getUserHazards(userId)
    const isDuplicate = existing.some(
      (h) =>
        h.title.toLowerCase().trim() === data.title.toLowerCase().trim() &&
        Math.abs(h.position[0] - data.position[0]) < 0.0005 &&
        Math.abs(h.position[1] - data.position[1]) < 0.0005 &&
        Date.now() - new Date(h.reportedAt).getTime() < 10 * 60 * 1000
    )
    if (isDuplicate) {
      throw new Error('A similar hazard report was recently submitted. Duplicate reports are prevented.')
    }

    // 3. Packaging
    const now = new Date()
    const durationHours = Number(data.durationHours) || 6
    const expiresAt = new Date(now.getTime() + durationHours * 3600 * 1000).toISOString()

    const newReport = {
      id: data.id || `HAZ-USER-${Date.now().toString().slice(-5)}`,
      title: data.title.trim(),
      category: data.category,
      severity: data.severity,
      position: [Number(data.position[0].toFixed(5)), Number(data.position[1].toFixed(5))],
      locationName: data.locationName || `${data.position[0].toFixed(4)}° N, ${data.position[1].toFixed(4)}° E`,
      description: data.description.trim(),
      reportedAt: now.toISOString(),
      expiresAt,
      status: HAZARD_STATUS.ACTIVE,
      radiusMeters: Number(data.radiusMeters) || 300,
      source: 'User Report (Demo)',
      userId: userId || 'guest',
      isDemo: true,
    }

    const updatedUserReports = [newReport, ...existing]
    storageService.set(getUserHazardsKey(userId), updatedUserReports)
    return newReport
  },

  /**
   * Updates hazard status (Active, Resolved, Expired).
   */
  updateHazardStatus(userId, hazardId, newStatus) {
    if (!Object.values(HAZARD_STATUS).includes(newStatus)) {
      throw new Error(`Invalid status: ${newStatus}`)
    }

    // Check if it belongs to user-reported hazards
    const key = getUserHazardsKey(userId)
    const userReports = storageService.get(key, [])
    const userIdx = userReports.findIndex((h) => h.id === hazardId)

    if (userIdx >= 0) {
      const updated = [...userReports]
      updated[userIdx] = { ...updated[userIdx], status: newStatus }
      storageService.set(key, updated)
      return updated[userIdx]
    }

    // Otherwise record in global demo status overrides
    const overridesKey = getStatusOverridesKey()
    const overrides = storageService.get(overridesKey, {})
    overrides[hazardId] = newStatus
    storageService.set(overridesKey, overrides)
    return { id: hazardId, status: newStatus }
  },

  /**
   * Filters a list of hazards by category, severity, status, and search query.
   */
  filterHazards(hazards = [], filters = {}) {
    return hazards.filter((hazard) => {
      if (filters.category && filters.category !== 'All' && hazard.category !== filters.category) {
        return false
      }
      if (filters.severity && filters.severity !== 'All' && hazard.severity !== filters.severity) {
        return false
      }
      if (filters.status && filters.status !== 'All' && hazard.status !== filters.status) {
        return false
      }
      if (filters.search && filters.search.trim()) {
        const q = filters.search.toLowerCase().trim()
        const titleMatch = hazard.title?.toLowerCase().includes(q)
        const descMatch = hazard.description?.toLowerCase().includes(q)
        const locMatch = hazard.locationName?.toLowerCase().includes(q)
        const catMatch = hazard.category?.toLowerCase().includes(q)
        if (!titleMatch && !descMatch && !locMatch && !catMatch) {
          return false
        }
      }
      return true
    })
  },
}

export default hazardService
