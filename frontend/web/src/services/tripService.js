import storageService from './storageService'
import { routeService } from './routeService'
import { hazardService } from './hazardService'
import { notificationService, NOTIFICATION_TYPES } from './notificationService'
import { apiClient } from './apiClient'
import { USE_MOCK, buildWebSocketUrl } from '../config/apiConfig'
import { extractToken, isValidToken } from '../utils/token'
import {
  convertPolylineGeoJsonToLeaflet,
  convertPolylineLeafletToGeoJson,
} from '../utils/geoAdapters'

export const SHARED_REGISTRY_KEY = 'rakshapath:shared_trip_registry'
export const LEGACY_SHARED_REGISTRY_KEY = 'rakshapath_shared_trips_registry'

/**
 * Non-destructive migration and retrieval of the shared trip registry.
 * Safely preserves any pre-existing shares from legacy key format.
 */
export function getSharedRegistry() {
  const current = storageService.get(SHARED_REGISTRY_KEY, null)
  const legacy = storageService.get(LEGACY_SHARED_REGISTRY_KEY, null)

  if (legacy && typeof legacy === 'object' && Object.keys(legacy).length > 0) {
    const merged = { ...(legacy || {}), ...(current || {}) }
    storageService.set(SHARED_REGISTRY_KEY, merged)
    storageService.remove(LEGACY_SHARED_REGISTRY_KEY)
    return merged
  }

  return current || {}
}

export function getUserActiveTripKey(userId) {
  return userId ? `rakshapath:${userId}:active_trip` : 'rakshapath:guest:active_trip'
}

export function getUserTripsKey(userId) {
  return userId ? `rakshapath:${userId}:trips` : 'rakshapath:guest:trips'
}

export function getUserFamilyShareConfigKey(userId) {
  return userId ? `rakshapath:${userId}:family_share_config` : 'rakshapath:guest:family_share_config'
}

export const tripService = {
  // ----------------------------------------------------
  // Backend Live API Integration Methods
  // ----------------------------------------------------

  /**
   * Creates a new live trip record on the FastAPI backend (POST /trips).
   * Validates real origin and destination coordinates; rejects missing or invalid coordinates without defaulting to Bengaluru.
   * Converts Leaflet waypoints [[lat, lng], ...] to GeoJSON [[lon, lat], ...].
   */
  async createRemoteTrip({ route, destination, origin_lat, origin_lng }, { signal } = {}) {
    const numOrigLat = Number(origin_lat)
    const numOrigLng = Number(origin_lng)
    const numDestLat = Number(destination?.lat)
    const numDestLng = Number(destination?.lng)

    if (
      origin_lat === undefined || origin_lat === null ||
      origin_lng === undefined || origin_lng === null ||
      destination?.lat === undefined || destination?.lat === null ||
      destination?.lng === undefined || destination?.lng === null ||
      isNaN(numOrigLat) || isNaN(numOrigLng) ||
      isNaN(numDestLat) || isNaN(numDestLng) ||
      numOrigLat < -90 || numOrigLat > 90 ||
      numOrigLng < -180 || numOrigLng > 180 ||
      numDestLat < -90 || numDestLat > 90 ||
      numDestLng < -180 || numDestLng > 180
    ) {
      throw new Error('Valid origin and destination coordinates are required to start a trip.')
    }

    let geoJsonCoords = []
    if (route && Array.isArray(route.waypoints) && route.waypoints.length > 0) {
      geoJsonCoords = convertPolylineLeafletToGeoJson(route.waypoints)
    } else if (route && route.geometry && Array.isArray(route.geometry.coordinates)) {
      geoJsonCoords = route.geometry.coordinates
    } else {
      // Direct origin to destination line
      geoJsonCoords = [
        [numOrigLng, numOrigLat],
        [numDestLng, numDestLat],
      ]
    }

    const payload = {
      route: {
        type: 'LineString',
        coordinates: geoJsonCoords,
      },
      destination: {
        lat: numDestLat,
        lng: numDestLng,
        name: destination?.name || 'Destination',
      },
      origin_lat: numOrigLat,
      origin_lng: numOrigLng,
    }

    return apiClient.post('/trips', payload, { signal })
  },

  /**
   * Fetches user's trip history from FastAPI backend (GET /trips).
   */
  async fetchRemoteTrips({ status, signal } = {}) {
    const params = status ? { status } : undefined
    return apiClient.get('/trips', { params, signal })
  },

  /**
   * Fetches details of a specific trip by UUID from FastAPI backend (GET /trips/{id}).
   */
  async getRemoteTripById(tripId, { signal } = {}) {
    if (!tripId) throw new Error('Trip ID is required.')
    return apiClient.get(`/trips/${tripId}`, { signal })
  },

  /**
   * Streams a GPS update to the backend (POST /trips/{id}/locations).
   * Checks for route deviation (>200m) and proactive 5km hazards ahead.
   */
  async recordLocationUpdate(tripId, { lat, lng, speed_mps = null, recorded_at = null }, { signal } = {}) {
    if (!tripId) throw new Error('Trip ID is required for location recording.')
    const numLat = Number(lat)
    const numLng = Number(lng)
    if (isNaN(numLat) || isNaN(numLng) || numLat < -90 || numLat > 90 || numLng < -180 || numLng > 180) {
      throw new Error(`Invalid GPS coordinates: lat=${lat}, lng=${lng}`)
    }
    const payload = {
      lat: numLat,
      lng: numLng,
      speed_mps: speed_mps !== null && !isNaN(Number(speed_mps)) ? Number(speed_mps) : null,
      recorded_at: recorded_at || new Date().toISOString(),
    }
    return apiClient.post(`/trips/${tripId}/locations`, payload, { signal })
  },

  /**
   * Pauses an active trip on backend (POST /trips/{id}/pause).
   */
  async pauseRemoteTrip(tripId, { signal } = {}) {
    if (!tripId) throw new Error('Trip ID is required.')
    return apiClient.post(`/trips/${tripId}/pause`, null, { signal })
  },

  /**
   * Resumes a paused trip on backend (POST /trips/{id}/resume).
   */
  async resumeRemoteTrip(tripId, { signal } = {}) {
    if (!tripId) throw new Error('Trip ID is required.')
    return apiClient.post(`/trips/${tripId}/resume`, null, { signal })
  },

  /**
   * Completes an active trip on backend (POST /trips/{id}/end).
   */
  async endRemoteTrip(tripId, { signal } = {}) {
    if (!tripId) throw new Error('Trip ID is required.')
    return apiClient.post(`/trips/${tripId}/end`, null, { signal })
  },

  /**
   * Creates an expiring private share token for a trip (POST /trips/{id}/share).
   */
  async createRemoteShareLink(tripId, { expiresInHours = 24, signal } = {}) {
    if (!tripId) throw new Error('Trip ID is required for sharing.')
    return apiClient.post(
      `/trips/${tripId}/share`,
      null,
      { params: { expires_in_hours: expiresInHours }, signal }
    )
  },

  /**
   * Revokes an active trip share link on backend (DELETE /trips/{id}/share).
   */
  async revokeRemoteShareLink(tripId, { signal } = {}) {
    if (!tripId) throw new Error('Trip ID is required.')
    return apiClient.delete(`/trips/${tripId}/share`, { signal })
  },

  /**
   * Retrieves public trip telemetry via share token (GET /shared/{token}).
   * Public unauthenticated endpoint.
   */
  async fetchPublicSharedTrip(token, { signal } = {}) {
    const cleanToken = extractToken(token)
    if (!cleanToken || !isValidToken(cleanToken)) return { notFound: true, error: 'Invalid share token' }
    try {
      const data = await apiClient.get(`/shared/${encodeURIComponent(cleanToken)}`, { skipAuth: true, signal })
      return data
    } catch (err) {
      if (err.status === 404) {
        return { notFound: true, isExpired: true, error: err.message }
      }
      throw err
    }
  },

  /**
   * Establishes real-time WebSocket connection to /ws/shared/{token}.
   * Unauthenticated endpoint for authorized Family members tracking a shared trip.
   * Automatically handles reconnection if socket disconnects with backoff & limit.
   */
  connectSharedTripWebSocket(token, onEvent, onError) {
    const cleanToken = extractToken(token)
    if (!cleanToken || !isValidToken(cleanToken)) {
      if (onError) onError(new Error('Invalid token for shared trip WebSocket'))
      return () => {}
    }

    const wsUrl = buildWebSocketUrl(`/ws/shared/${encodeURIComponent(cleanToken)}`)
    let ws = null
    let reconnectTimeout = null
    let pingInterval = null
    let isClosedIntentionally = false
    let retryCount = 0
    const MAX_RETRIES = 3

    const connect = () => {
      if (isClosedIntentionally) return
      try {
        ws = new WebSocket(wsUrl)

        ws.onopen = () => {
          retryCount = 0
          console.info('Connected to live Shared Trip WebSocket stream.')
          pingInterval = setInterval(() => {
            if (ws && ws.readyState === WebSocket.OPEN) {
              ws.send('ping')
            }
          }, 25000)
        }

        ws.onmessage = (event) => {
          try {
            if (event.data === 'pong' || event.data === '{"type":"pong"}') return
            const parsed = JSON.parse(event.data)
            if (onEvent) {
              onEvent(parsed.event, parsed.data)
            }
          } catch (e) {
            console.debug('Received non-JSON shared websocket message:', event.data)
          }
        }

        ws.onerror = (err) => {
          if (onError) onError(err)
        }

        ws.onclose = (event) => {
          if (pingInterval) clearInterval(pingInterval)
          if (isClosedIntentionally || event.code === 1008 || event.code === 1003) {
            console.warn(`Shared Trip WebSocket closed with code ${event.code}. Reconnect aborted.`)
            if (onError && event.code === 1008) {
              onError(new Error('WebSocket closed: unauthorized or invalid token (code 1008).'))
            }
            return
          }

          if (retryCount < MAX_RETRIES) {
            retryCount++
            const delay = Math.min(1000 * Math.pow(2, retryCount - 1), 8000)
            console.warn(`Shared Trip WebSocket closed. Retry ${retryCount}/${MAX_RETRIES} in ${delay}ms...`)
            reconnectTimeout = setTimeout(connect, delay)
          } else {
            console.warn(`Shared Trip WebSocket reached max retries (${MAX_RETRIES}). Reconnect stopped.`)
            if (onError) {
              onError(new Error('Shared Trip WebSocket maximum reconnection attempts reached.'))
            }
          }
        }
      } catch (err) {
        console.warn('Shared Trip WebSocket connection error:', err)
        if (onError) onError(err)
      }
    }

    connect()

    return () => {
      isClosedIntentionally = true
      if (reconnectTimeout) clearTimeout(reconnectTimeout)
      if (pingInterval) clearInterval(pingInterval)
      if (ws) {
        try {
          ws.close()
        } catch (_) {}
      }
    }
  },

  // ----------------------------------------------------
  // Unified Lifecycle Methods (Mock & Live API)
  // ----------------------------------------------------

  /**
   * Starts a new journey. Enforces maximum 1 active trip per user.
   * Works synchronously in mock mode, or asynchronously with backend integration.
   */
  async startTripAsync(userId, options = {}) {
    if (USE_MOCK) {
      return this.startTrip(userId, options)
    }

    const { start, end, route, distanceKm, durationMins } = options
    const existing = this.getActiveTrip(userId)
    if (existing && (existing.status === 'Active' || existing.status === 'Paused')) {
      throw new Error(
        'An active trip is already in progress. Please pause or end the ongoing journey before starting a new one.'
      )
    }

    if (!start || !end) {
      throw new Error('Starting point and destination are required to start a trip.')
    }

    const origCoords = routeService.resolveCoordinates(start)
    const destCoords = routeService.resolveCoordinates(end)

    if (!origCoords || !destCoords) {
      throw new Error(
        'Valid starting point and destination coordinates are required for route planning. Please specify valid locations or GPS coordinates.'
      )
    }

    let activeRoute = route
    if (!activeRoute) {
      const generated = await routeService.getRoutesAsync(start, end)
      activeRoute = generated[0]
    }

    const remoteTrip = await this.createRemoteTrip({
      route: activeRoute,
      destination: {
        lat: destCoords.lat,
        lng: destCoords.lon,
        name: typeof end === 'string' ? end.trim() : 'Destination',
      },
      origin_lat: origCoords.lat,
      origin_lng: origCoords.lon,
    })

    const distKm = Number(distanceKm || activeRoute.distanceKm) || 12.4
    const durMins = Number(durationMins || activeRoute.durationMins) || 28

    const activeTrip = {
      id: String(remoteTrip.id),
      backendId: String(remoteTrip.id),
      start: start.trim(),
      end: end.trim(),
      destination: end.trim(),
      route: {
        id: activeRoute.id || 'route-safer-1',
        name: activeRoute.name || 'Safer Corridor',
        type: activeRoute.type || 'recommended',
        distanceKm: distKm,
        durationMins: durMins,
        waypoints: activeRoute.waypoints || (remoteTrip.route ? convertPolylineGeoJsonToLeaflet(remoteTrip.route.coordinates) : []),
        isPredefined: Boolean(activeRoute.isPredefined),
      },
      isPredefined: Boolean(activeRoute.isPredefined),
      progress: 0,
      totalDistanceKm: distKm,
      totalDurationMins: durMins,
      remainingKm: distKm,
      remainingMins: durMins,
      status: 'Active',
      isPaused: false,
      startedAt: remoteTrip.started_at || new Date().toISOString(),
      lastTickAt: Date.now(),
      warnings: [],
      warningTriggered: false,
      isRemote: true,
    }

    storageService.set(getUserActiveTripKey(userId), activeTrip)

    notificationService.addNotification(userId, {
      type: NOTIFICATION_TYPES.TRIP,
      title: 'Journey Started',
      message: `Trip to ${end} has begun along ${activeTrip.route.name}.`,
      severity: 'Low',
    })

    if (typeof window !== 'undefined' && window.dispatchEvent) {
      window.dispatchEvent(new CustomEvent('rakshapath:trip_updated', { detail: { userId } }))
    }

    return activeTrip
  },

  /**
   * Retrieves active ongoing trip for a user.
   */
  getActiveTrip(userId) {
    const key = getUserActiveTripKey(userId)
    const trip = storageService.get(key, null)
    return trip && typeof trip === 'object' && trip.id ? trip : null
  },

  /**
   * Retrieves all user trips from scoped storage.
   */
  getUserTrips(userId) {
    const list = storageService.get(getUserTripsKey(userId), [])
    return Array.isArray(list) ? list : []
  },

  /**
   * Starts a new journey (Synchronous mock fallback for backward compatibility).
   */
  startTrip(userId, options = {}) {
    const { plannedTripId, start, end, route, distanceKm, durationMins } = options
    const existing = this.getActiveTrip(userId)
    if (existing && (existing.status === 'Active' || existing.status === 'Paused')) {
      throw new Error(
        'An active trip is already in progress. Please pause or end the ongoing journey before starting a new one.'
      )
    }

    if (!start || !end) {
      throw new Error('Starting point and destination are required to start a trip.')
    }

    // Resolve route
    let activeRoute = route
    if (!activeRoute) {
      const generated = routeService.generateRouteAlternatives(start, end)
      activeRoute = generated[0]
    }

    const distKm = Number(distanceKm || activeRoute.distanceKm) || 12.4
    const durMins = Number(durationMins || activeRoute.durationMins) || 28

    const activeTrip = {
      id: `TRIP-ACT-${Date.now().toString().slice(-5)}`,
      plannedTripId: plannedTripId || null,
      start: start.trim(),
      end: end.trim(),
      destination: end.trim(),
      route: {
        id: activeRoute.id || 'route-safer-1',
        name: activeRoute.name || 'Safer Corridor',
        type: activeRoute.type || 'recommended',
        distanceKm: distKm,
        durationMins: durMins,
        waypoints: activeRoute.waypoints || [],
        isPredefined: Boolean(activeRoute.isPredefined),
      },
      isPredefined: Boolean(activeRoute.isPredefined),
      progress: 0,
      totalDistanceKm: distKm,
      totalDurationMins: durMins,
      remainingKm: distKm,
      remainingMins: durMins,
      status: 'Active',
      isPaused: false,
      startedAt: new Date().toISOString(),
      lastTickAt: Date.now(),
      warnings: [],
      warningTriggered: false,
    }

    storageService.set(getUserActiveTripKey(userId), activeTrip)

    // Sync to backend POST /trips when live API enabled
    if (!USE_MOCK) {
      const waypoints = activeRoute.waypoints || []
      const origCoords = routeService.resolveCoordinates(start)
      const destCoords = routeService.resolveCoordinates(end)
      const originCoord = origCoords ? [origCoords.lat, origCoords.lon] : (waypoints[0] || null)
      const destCoord = destCoords ? [destCoords.lat, destCoords.lon] : (waypoints[waypoints.length - 1] || null)

      if (originCoord && destCoord) {
        const geoCoords = waypoints.length >= 2
          ? waypoints.map(([lat, lng]) => [lng, lat])
          : [[originCoord[1], originCoord[0]], [destCoord[1], destCoord[0]]]

        apiClient.post('/trips', {
          route: {
            type: 'LineString',
            coordinates: geoCoords,
          },
          destination: {
            lat: destCoord[0],
            lng: destCoord[1],
            name: typeof end === 'string' ? end.trim() : 'Destination',
          },
          origin_lat: originCoord[0],
          origin_lng: originCoord[1],
        }).then((res) => {
          if (res?.id) {
            const current = this.getActiveTrip(userId)
            if (current) {
              current.backendTripId = res.id
              storageService.set(getUserActiveTripKey(userId), current)
            }
          }
        }).catch((e) => console.warn('Backend trip start notice:', e))
      }
    }

    notificationService.addNotification(userId, {
      type: NOTIFICATION_TYPES.TRIP,
      title: 'Journey Started',
      message: `Simulated trip to ${end} has begun along ${activeTrip.route.name}.`,
      severity: 'Low',
    })

    this.syncActiveTripToSharedRegistry(userId, activeTrip)

    if (typeof window !== 'undefined' && window.dispatchEvent) {
      window.dispatchEvent(new CustomEvent('rakshapath:trip_updated', { detail: { userId } }))
    }

    return activeTrip
  },

  /**
   * Advances simulated movement progress (0–100%).
   */
  tickProgress(userId, deltaPercent = 5) {
    const trip = this.getActiveTrip(userId)
    if (!trip || trip.status !== 'Active' || trip.isPaused) return null

    const nextProgress = Math.min(100, Math.round(trip.progress + deltaPercent))
    const ratio = (100 - nextProgress) / 100
    const remainingKm = Number((trip.totalDistanceKm * ratio).toFixed(1))
    const remainingMins = Math.max(0, Math.round(trip.totalDurationMins * ratio))

    let warningTriggered = trip.warningTriggered
    const warnings = [...trip.warnings]
    let hazardAlert = trip.hazardAlert || null

    // Simulated 5 km Proactive Hazard Warning
    if (remainingKm <= 5.5 && remainingKm >= 1.0 && !warningTriggered) {
      const hazards = hazardService.getAllHazards(userId)
      const nearbyHazards = hazards.filter(
        (h) => h.status?.toLowerCase() === 'active' && (h.severity === 'Critical' || h.severity === 'High' || h.severity === 'Medium')
      )
      const targetHazard = nearbyHazards[0] || hazards[0]

      const warningText = targetHazard
        ? `Simulated route advisory: "${targetHazard.title}" approximately ${remainingKm} km ahead on path.`
        : `Simulated route advisory: Approaching monitored urban corridor in ~${remainingKm} km.`

      warnings.push(warningText)
      warningTriggered = true
      hazardAlert = targetHazard ? { hazard: targetHazard, distanceKm: remainingKm } : null

      notificationService.addNotification(userId, {
        type: NOTIFICATION_TYPES.HAZARD,
        title: 'Simulated 5 km Route Advisory',
        message: warningText,
        severity: 'High',
      })
    }

    const updatedTrip = {
      ...trip,
      progress: nextProgress,
      remainingKm,
      remainingMins,
      lastTickAt: Date.now(),
      warningTriggered,
      warnings,
      hazardAlert,
    }

    // Auto-complete if 100%
    if (nextProgress >= 100) {
      return this.endTrip(userId)
    }

    storageService.set(getUserActiveTripKey(userId), updatedTrip)
    this.syncActiveTripToSharedRegistry(userId, updatedTrip)

    if (typeof window !== 'undefined' && window.dispatchEvent) {
      window.dispatchEvent(new CustomEvent('rakshapath:trip_updated', { detail: { userId } }))
    }

    return updatedTrip
  },

  /**
   * Pauses active journey.
   */
  async pauseTripAsync(userId) {
    const trip = this.getActiveTrip(userId)
    if (!trip) return null

    if (!USE_MOCK && trip.backendId) {
      try {
        await this.pauseRemoteTrip(trip.backendId)
      } catch (err) {
        console.warn('Failed to pause trip on backend:', err)
      }
    }
    return this.pauseTrip(userId)
  },

  pauseTrip(userId) {
    const trip = this.getActiveTrip(userId)
    if (!trip) return null

    const updated = { ...trip, status: 'Paused', isPaused: true }
    storageService.set(getUserActiveTripKey(userId), updated)
    this.syncActiveTripToSharedRegistry(userId, updated)

    if (!USE_MOCK && trip.backendTripId) {
      apiClient.post(`/trips/${trip.backendTripId}/pause`).catch(() => { })
    }

    notificationService.addNotification(userId, {
      type: NOTIFICATION_TYPES.TRIP,
      title: 'Journey Paused',
      message: `Trip to ${trip.end} is paused at ${trip.progress}% progress.`,
      severity: 'Low',
    })

    if (typeof window !== 'undefined' && window.dispatchEvent) {
      window.dispatchEvent(new CustomEvent('rakshapath:trip_updated', { detail: { userId } }))
    }

    return updated
  },

  /**
   * Resumes active journey.
   */
  async resumeTripAsync(userId) {
    const trip = this.getActiveTrip(userId)
    if (!trip) return null

    if (!USE_MOCK && trip.backendId) {
      try {
        await this.resumeRemoteTrip(trip.backendId)
      } catch (err) {
        console.warn('Failed to resume trip on backend:', err)
      }
    }
    return this.resumeTrip(userId)
  },

  resumeTrip(userId) {
    const trip = this.getActiveTrip(userId)
    if (!trip) return null

    const updated = { ...trip, status: 'Active', isPaused: false, lastTickAt: Date.now() }
    storageService.set(getUserActiveTripKey(userId), updated)
    this.syncActiveTripToSharedRegistry(userId, updated)

    if (!USE_MOCK && trip.backendTripId) {
      apiClient.post(`/trips/${trip.backendTripId}/resume`).catch(() => { })
    }

    notificationService.addNotification(userId, {
      type: NOTIFICATION_TYPES.TRIP,
      title: 'Journey Resumed',
      message: `Trip to ${trip.end} has resumed at ${trip.progress}% progress.`,
      severity: 'Low',
    })

    if (typeof window !== 'undefined' && window.dispatchEvent) {
      window.dispatchEvent(new CustomEvent('rakshapath:trip_updated', { detail: { userId } }))
    }

    return updated
  },

  /**
   * Ends and archives the ongoing trip.
   */
  async endTripAsync(userId) {
    const trip = this.getActiveTrip(userId)
    if (!trip) return null

    if (!USE_MOCK && trip.backendId) {
      try {
        await this.endRemoteTrip(trip.backendId)
      } catch (err) {
        console.warn('Failed to end trip on backend:', err)
      }
    }
    return this.endTrip(userId)
  },

  endTrip(userId) {
    const trip = this.getActiveTrip(userId)
    if (!trip) return null

    // 1. Archive to user trips history
    const tripsKey = getUserTripsKey(userId)
    const currentTrips = storageService.get(tripsKey, [])

    const completedRecord = {
      id: trip.plannedTripId || trip.id,
      start: trip.start,
      end: trip.end,
      destination: trip.end,
      date: new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date()),
      status: 'Completed',
      distanceKm: trip.totalDistanceKm,
      durationMins: trip.totalDurationMins,
      completedAt: new Date().toISOString(),
    }

    const updatedTrips = [
      completedRecord,
      ...currentTrips.filter((t) => t.id !== completedRecord.id),
    ]
    storageService.set(tripsKey, updatedTrips)

    // 2. Clear active trip
    if (!USE_MOCK && trip.backendTripId) {
      apiClient.post(`/trips/${trip.backendTripId}/end`).catch(() => { })
    }
    storageService.set(getUserActiveTripKey(userId), null)

    // 3. Mark completed in shared registry
    const registry = getSharedRegistry()
    const shareConfig = storageService.get(getUserFamilyShareConfigKey(userId), {})
    if (shareConfig?.activeToken && registry[shareConfig.activeToken]) {
      registry[shareConfig.activeToken] = {
        ...registry[shareConfig.activeToken],
        status: 'Completed',
        progress: 100,
        remainingKm: 0,
        remainingMins: 0,
        lastUpdated: new Date().toISOString(),
      }
      storageService.set(SHARED_REGISTRY_KEY, registry)
    }

    // 4. Log notification
    notificationService.addNotification(userId, {
      type: NOTIFICATION_TYPES.TRIP,
      title: 'Journey Completed',
      message: `Journey to ${trip.end} has been safely completed and archived to My Trips.`,
      severity: 'Low',
    })

    if (typeof window !== 'undefined' && window.dispatchEvent) {
      window.dispatchEvent(new CustomEvent('rakshapath:trip_updated', { detail: { userId } }))
    }

    return completedRecord
  },

  // ----------------------------------------------------
  // Controlled Family Sharing Registry Methods
  // ----------------------------------------------------

  /**
   * Generates a controlled share token with expiry (2h, 6h, 24h).
   */
  async generateShareTokenAsync(userId, options = {}) {
    if (USE_MOCK) {
      return this.generateShareToken(userId, options)
    }

    let activeTrip = this.getActiveTrip(userId)
    const hours = options.durationHours || 24

    // If no active trip stored locally, check if user has an active trip on backend
    if (!activeTrip && !USE_MOCK) {
      try {
        const remoteTrips = await this.fetchRemoteTrips({ status: 'active' })
        if (Array.isArray(remoteTrips) && remoteTrips.length > 0) {
          const t = remoteTrips[0]
          activeTrip = {
            id: String(t.id),
            backendId: String(t.id),
            backendTripId: String(t.id),
            start: t.origin_lat && t.origin_lng ? `${Number(t.origin_lat).toFixed(4)}, ${Number(t.origin_lng).toFixed(4)}` : 'Current Location',
            end: t.destination_name || 'Destination',
            status: 'Active',
            progress: 0,
            remainingKm: 12.4,
            remainingMins: 28,
            route: { name: 'Live Corridor' },
            startedAt: t.started_at,
          }
          storageService.set(getUserActiveTripKey(userId), activeTrip)
        }
      } catch (err) {
        console.warn('Notice querying active backend trips:', err)
      }
    }

    // Require an active journey before generating a location sharing link
    if (!activeTrip || (activeTrip.status !== 'Active' && activeTrip.status !== 'active')) {
      throw new Error(
        'An active journey is required to generate a location sharing link. Please start a journey on the Safety Map or My Trips page first.'
      )
    }

    const tripId = activeTrip?.backendId || activeTrip?.backendTripId || activeTrip?.id
    if (!tripId) {
      throw new Error('Unable to identify active trip ID for sharing.')
    }

    const remoteShare = await this.createRemoteShareLink(tripId, { expiresInHours: hours })
    const token = remoteShare.share_token
    const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:5173'
    const shareUrl = remoteShare.share_url || `${origin}/family?share=${token}`
    const directShareUrl = remoteShare.share_url && remoteShare.share_url.startsWith('http')
      ? remoteShare.share_url
      : `${origin}/shared/${token}`

    const config = {
      isSharing: true,
      activeToken: token,
      shareUrl,
      directShareUrl,
      expiresAt: remoteShare.expires_at,
      durationHours: hours,
      privacyMode: Boolean(options.privacyMode),
      tripId,
    }
    storageService.set(getUserFamilyShareConfigKey(userId), config)

    // Also register in shared registry for instant local cache lookups
    const reg = getSharedRegistry()
    reg[token] = {
      token,
      shareUrl,
      directShareUrl,
      travellerUserId: userId,
      travellerName: options.travellerName || 'Live Traveller',
      start: activeTrip.start || 'Origin',
      end: activeTrip.end || 'Destination',
      routeName: activeTrip.route?.name || 'Live GPS Track',
      progress: activeTrip.progress || 0,
      remainingKm: activeTrip.remainingKm || 0,
      remainingMins: activeTrip.remainingMins || 0,
      status: activeTrip.status || 'Active',
      lastUpdated: new Date().toISOString(),
      expiresAt: remoteShare.expires_at,
      isRevoked: false,
    }
    storageService.set(SHARED_REGISTRY_KEY, reg)

    notificationService.addNotification(userId, {
      type: NOTIFICATION_TYPES.FAMILY,
      title: 'Family Sharing Active',
      message: `Live location sharing link created (active for ${hours} hours).`,
      severity: 'Low',
    })

    return {
      token,
      shareUrl,
      directShareUrl,
      expiresAt: remoteShare.expires_at,
      travellerUserId: userId,
      travellerName: options.travellerName || 'Live Traveller',
      start: activeTrip.start,
      end: activeTrip.end,
      status: activeTrip.status,
      progress: activeTrip.progress,
    }
  },

  generateShareToken(userId, { durationHours = 6, travellerName = 'Demo Traveller', privacyMode = false } = {}) {
    const randomHex = Math.random().toString(36).slice(2, 6).toUpperCase()
    const token = `SHR-${Date.now().toString(36).toUpperCase()}-${randomHex}`
    const expiresAt = new Date(Date.now() + durationHours * 3600 * 1000).toISOString()
    const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:5173'
    const shareUrl = `${origin}/family?share=${token}`
    const directShareUrl = `${origin}/shared/${token}`

    let displayName = travellerName.trim()
    if (privacyMode && displayName.includes(' ')) {
      const parts = displayName.split(/\s+/)
      displayName = `${parts[0]} ${parts[1][0]}.`
    }

    const activeTrip = this.getActiveTrip(userId)

    const payload = {
      token,
      shareUrl,
      directShareUrl,
      travellerUserId: userId,
      travellerName: displayName,
      start: activeTrip?.start || 'Origin',
      end: activeTrip?.end || 'Destination',
      routeName: activeTrip?.route?.name || 'Safer Corridor',
      progress: activeTrip?.progress || 0,
      remainingKm: activeTrip?.remainingKm || 0,
      remainingMins: activeTrip?.remainingMins || 0,
      status: activeTrip?.status || 'Idle',
      lastUpdated: new Date().toISOString(),
      expiresAt,
      isRevoked: false,
      isMissedUpdate: false,
      isDemoSimulation: true,
    }

    const registry = getSharedRegistry()
    registry[token] = payload
    storageService.set(SHARED_REGISTRY_KEY, registry)

    const config = {
      isSharing: true,
      activeToken: token,
      shareUrl,
      directShareUrl,
      expiresAt,
      durationHours,
      privacyMode,
    }
    storageService.set(getUserFamilyShareConfigKey(userId), config)

    // Call backend POST /trips/{id}/share if connected
    const tripId = activeTrip?.backendTripId || activeTrip?.backendId || activeTrip?.id
    if (!USE_MOCK && tripId) {
      apiClient.post(`/trips/${tripId}/share?expires_in_hours=${durationHours}`)
        .then((shareRes) => {
          if (shareRes?.share_token) {
            const reg = getSharedRegistry()
            reg[shareRes.share_token] = {
              ...payload,
              token: shareRes.share_token,
              shareUrl: `${origin}/family?share=${shareRes.share_token}`,
              directShareUrl: `${origin}/shared/${shareRes.share_token}`,
              expiresAt: shareRes.expires_at || expiresAt,
            }
            storageService.set(SHARED_REGISTRY_KEY, reg)
          }
        })
        .catch((e) => console.warn('Backend trip share creation notice:', e))
    }

    notificationService.addNotification(userId, {
      type: NOTIFICATION_TYPES.FAMILY,
      title: 'Family Sharing Active',
      message: `Demo share link created (expires in ${durationHours} hours).`,
      severity: 'Low',
    })

    return payload
  },

  /**
   * Immediately revokes a share token.
   */
  async revokeShareTokenAsync(userId, token) {
    const activeTrip = this.getActiveTrip(userId)
    const config = storageService.get(getUserFamilyShareConfigKey(userId), {})
    const tripId = activeTrip?.backendId || activeTrip?.backendTripId || activeTrip?.id || config?.tripId
    if (!USE_MOCK && tripId) {
      try {
        await this.revokeRemoteShareLink(tripId)
      } catch (err) {
        console.warn('Backend revoke share failed:', err)
      }
    }
    return this.revokeShareToken(userId, token)
  },

  revokeShareToken(userId, token) {
    const registry = getSharedRegistry()
    if (token && registry[token]) {
      registry[token] = {
        ...registry[token],
        isRevoked: true,
        lastUpdated: new Date().toISOString(),
      }
      storageService.set(SHARED_REGISTRY_KEY, registry)
    }

    storageService.set(getUserFamilyShareConfigKey(userId), {
      isSharing: false,
      activeToken: null,
      shareUrl: null,
      directShareUrl: null,
      expiresAt: null,
    })

    const activeTrip = this.getActiveTrip(userId)
    const config = storageService.get(getUserFamilyShareConfigKey(userId), {})
    const tripId = activeTrip?.backendId || activeTrip?.backendTripId || activeTrip?.id || config?.tripId
    if (!USE_MOCK && tripId) {
      apiClient.delete(`/trips/${tripId}/share`).catch(() => { })
    }

    notificationService.addNotification(userId, {
      type: NOTIFICATION_TYPES.FAMILY,
      title: 'Sharing Revoked',
      message: 'Family journey sharing has been revoked immediately.',
      severity: 'Low',
    })

    if (typeof window !== 'undefined' && window.dispatchEvent) {
      window.dispatchEvent(new CustomEvent('rakshapath:family_share_updated', { detail: { userId, revoked: true } }))
    }

    return true
  },

  /**
   * Retrieves sanitized trip telemetry for a share token.
   */
  async getSharedTripByTokenAsync(token) {
    const cleanToken = extractToken(token)
    if (!cleanToken || !isValidToken(cleanToken)) {
      return { notFound: true, error: 'Invalid share token' }
    }
    if (USE_MOCK) {
      return this.getSharedTripByToken(cleanToken)
    }
    const remote = await this.fetchPublicSharedTrip(cleanToken)
    if (!remote || remote.notFound) {
      return remote || { notFound: true }
    }
    const reg = getSharedRegistry()
    const cached = reg[cleanToken] || {}
    const mapped = {
      ...cached,
      token: cleanToken,
      travellerName: cached.travellerName || 'Live Traveller',
      status: remote.status ? (remote.status.charAt(0).toUpperCase() + remote.status.slice(1)) : 'Active',
      progress: Math.round(remote.progress ?? 0),
      lastUpdated: remote.last_updated || new Date().toISOString(),
      location: remote.location || null,
      start: cached.start || 'Journey Origin',
      end: cached.end || 'Destination',
      routeName: cached.routeName || 'Live GPS Track',
      remainingKm: cached.remainingKm ?? 0,
      remainingMins: cached.remainingMins ?? 0,
    }
    reg[cleanToken] = mapped
    storageService.set(SHARED_REGISTRY_KEY, reg)
    return mapped
  },

  getSharedTripByToken(token) {
    const cleanToken = extractToken(token)
    if (!cleanToken || !isValidToken(cleanToken)) return null

    if (!USE_MOCK) {
      apiClient.get(`/shared/${encodeURIComponent(cleanToken)}`, { skipAuth: true })
        .then((remote) => {
          if (remote) {
            const reg = getSharedRegistry()
            reg[cleanToken] = {
              ...(reg[cleanToken] || {}),
              token: cleanToken,
              status: remote.status ? (remote.status.charAt(0).toUpperCase() + remote.status.slice(1)) : 'Active',
              progress: remote.progress ?? 0,
              lastUpdated: remote.last_updated || new Date().toISOString(),
              location: remote.location || null,
            }
            storageService.set(SHARED_REGISTRY_KEY, reg)
          }
        }).catch(() => { })
    }

    const registry = getSharedRegistry()
    const record = registry[cleanToken]

    if (!record) return { notFound: true }

    const isExpired = new Date(record.expiresAt).getTime() < Date.now()
    if (record.isRevoked || isExpired) {
      return {
        ...record,
        isRevoked: record.isRevoked || false,
        isExpired,
        status: record.isRevoked ? 'Revoked' : 'Expired',
      }
    }

    return record
  },

  /**
   * Simulates a calm 15-minute missed-update condition without auto-escalation.
   */
  simulateMissedUpdate(token) {
    const registry = getSharedRegistry()
    if (!token || !registry[token]) return null

    const updated = {
      ...registry[token],
      isMissedUpdate: true,
      lastUpdated: new Date(Date.now() - 16 * 60 * 1000).toISOString(),
    }
    registry[token] = updated
    storageService.set(SHARED_REGISTRY_KEY, registry)

    if (typeof window !== 'undefined' && window.dispatchEvent) {
      window.dispatchEvent(new CustomEvent('rakshapath:family_share_updated', { detail: { token } }))
    }

    return updated
  },

  /**
   * Synchronizes active trip progress to shared registry if sharing is active.
   */
  syncActiveTripToSharedRegistry(userId, activeTrip) {
    const config = storageService.get(getUserFamilyShareConfigKey(userId), null)
    if (!config?.isSharing || !config?.activeToken) return

    const registry = getSharedRegistry()
    if (!registry[config.activeToken]) return

    registry[config.activeToken] = {
      ...registry[config.activeToken],
      start: activeTrip.start,
      end: activeTrip.end,
      routeName: activeTrip.route?.name || 'Safer Corridor',
      progress: activeTrip.progress,
      remainingKm: activeTrip.remainingKm,
      remainingMins: activeTrip.remainingMins,
      status: activeTrip.status,
      lastUpdated: new Date().toISOString(),
    }
    storageService.set(SHARED_REGISTRY_KEY, registry)

    if (typeof window !== 'undefined' && window.dispatchEvent) {
      window.dispatchEvent(new CustomEvent('rakshapath:family_share_updated', { detail: { token: config.activeToken } }))
    }
  },
}

export default tripService
