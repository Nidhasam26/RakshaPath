import apiClient from './apiClient'
import storageService from './storageService'
import { isMockEnabled, buildWebSocketUrl } from '../config/apiConfig'
import { extractToken, isValidToken } from '../utils/token'

export const LIVE_SHARE_CONFIG_KEY = 'rakshapath:live_location_share_config'
export const MOCK_LIVE_SHARES_KEY = 'rakshapath:mock_live_location_shares'

export const liveLocationService = {
  /**
   * Starts a new independent live location sharing session.
   * Does NOT require an active journey or route coordinates.
   */
  async createLiveShareSessionAsync({ durationHours = 6, signal } = {}) {
    const hours = Number(durationHours) || 6
    if (isMockEnabled()) {
      const mockToken = `live-loc-${Date.now().toString(36)}-${Math.random().toString(36).substring(2, 8)}`
      const expiresAt = new Date(Date.now() + hours * 3600 * 1000).toISOString()
      const session = {
        session_id: `mock-sess-${Date.now()}`,
        share_token: mockToken,
        share_url: `/shared-live/${mockToken}`,
        expires_at: expiresAt,
        is_active: true,
      }
      storageService.set(LIVE_SHARE_CONFIG_KEY, session)
      const mockDb = storageService.get(MOCK_LIVE_SHARES_KEY, {})
      mockDb[mockToken] = {
        sessionId: session.session_id,
        travellerName: 'Live Traveller',
        status: 'Active',
        location: null,
        expiresAt,
        isRevoked: false,
        createdAt: new Date().toISOString(),
      }
      storageService.set(MOCK_LIVE_SHARES_KEY, mockDb)
      return session
    }

    const res = await apiClient.post(
      '/location-share/session',
      { duration_hours: hours },
      { signal }
    )

    // Persist current session config locally
    if (res?.share_token) {
      storageService.set(LIVE_SHARE_CONFIG_KEY, {
        session_id: res.session_id,
        share_token: res.share_token,
        share_url: res.share_url || `/shared-live/${res.share_token}`,
        expires_at: res.expires_at,
        is_active: true,
      })
    }
    return res
  },

  /**
   * Posts current GPS coordinates to the active live sharing session.
   */
  async sendLiveLocationAsync({ lat, lng, accuracy_m = null, speed_mps = null, signal } = {}) {
    const numLat = Number(lat)
    const numLng = Number(lng)
    if (isNaN(numLat) || isNaN(numLng) || numLat < -90 || numLat > 90 || numLng < -180 || numLng > 180) {
      throw new Error(`Invalid GPS coordinates: lat=${lat}, lng=${lng}`)
    }

    const payload = {
      lat: numLat,
      lng: numLng,
      accuracy_m: accuracy_m !== null && !isNaN(Number(accuracy_m)) ? Number(accuracy_m) : null,
      speed_mps: speed_mps !== null && !isNaN(Number(speed_mps)) ? Number(speed_mps) : null,
    }

    if (isMockEnabled()) {
      const config = storageService.get(LIVE_SHARE_CONFIG_KEY, null)
      if (config?.share_token) {
        const mockDb = storageService.get(MOCK_LIVE_SHARES_KEY, {})
        if (mockDb[config.share_token]) {
          mockDb[config.share_token].location = {
            lat: payload.lat,
            lng: payload.lng,
            accuracy_m: payload.accuracy_m,
            speed_mps: payload.speed_mps,
          }
          mockDb[config.share_token].lastUpdated = new Date().toISOString()
          storageService.set(MOCK_LIVE_SHARES_KEY, mockDb)
        }
      }
      return { status: 'recorded', ...payload }
    }

    return apiClient.post('/location-share/locations', payload, { signal })
  },

  /**
   * Revokes and immediately terminates the active live sharing session.
   */
  async stopLiveShareSessionAsync({ signal } = {}) {
    if (isMockEnabled()) {
      const config = storageService.get(LIVE_SHARE_CONFIG_KEY, null)
      if (config?.share_token) {
        const mockDb = storageService.get(MOCK_LIVE_SHARES_KEY, {})
        if (mockDb[config.share_token]) {
          mockDb[config.share_token].isRevoked = true
          mockDb[config.share_token].status = 'Revoked'
          storageService.set(MOCK_LIVE_SHARES_KEY, mockDb)
        }
      }
      storageService.remove(LIVE_SHARE_CONFIG_KEY)
      return { status: 'revoked', message: 'Live location sharing session ended successfully.' }
    }

    try {
      const res = await apiClient.delete('/location-share/session', { signal })
      storageService.remove(LIVE_SHARE_CONFIG_KEY)
      return res
    } catch (err) {
      storageService.remove(LIVE_SHARE_CONFIG_KEY)
      throw err
    }
  },

  /**
   * Retrieves sanitized live location telemetry for a public share token.
   * Public unauthenticated endpoint (skipAuth: true).
   */
  async getSharedLiveLocationAsync(token, { signal } = {}) {
    const cleanToken = extractToken(token)
    if (!cleanToken || !isValidToken(cleanToken)) {
      return { notFound: true, error: 'Invalid share token' }
    }

    if (isMockEnabled()) {
      const mockDb = storageService.get(MOCK_LIVE_SHARES_KEY, {})
      const record = mockDb[cleanToken]
      if (!record) return { notFound: true, error: 'Session not found' }
      const isExpired = new Date(record.expiresAt).getTime() < Date.now()
      if (record.isRevoked || isExpired) {
        return {
          ...record,
          isRevoked: record.isRevoked || false,
          isExpired,
          status: record.isRevoked ? 'Revoked' : 'Expired',
        }
      }
      return {
        session_id: record.sessionId,
        traveller_name: record.travellerName,
        status: record.status,
        last_updated: record.lastUpdated || record.createdAt,
        location: record.location,
        expires_at: record.expiresAt,
      }
    }

    try {
      return await apiClient.get(`/shared-live/${encodeURIComponent(cleanToken)}`, {
        skipAuth: true,
        signal,
      })
    } catch (err) {
      if (err.status === 404) {
        return { notFound: true, isExpired: true, error: err.message || 'Session not found or expired.' }
      }
      throw err
    }
  },

  /**
   * Establishes real-time WebSocket connection to /ws/shared-live/{token}.
   * Unauthenticated endpoint for authorized Family members tracking live location.
   */
  connectSharedLiveWebSocket(token, onEvent, onError) {
    const cleanToken = extractToken(token)
    if (!cleanToken || !isValidToken(cleanToken)) {
      if (onError) onError(new Error('Invalid token for live share WebSocket'))
      return () => {}
    }

    const wsUrl = buildWebSocketUrl(`/ws/shared-live/${encodeURIComponent(cleanToken)}`)
    let ws = null
    let reconnectTimeout = null
    let pingInterval = null
    let isClosedIntentionally = false
    let reconnectAttempts = 0
    const maxReconnectAttempts = 5

    function connect() {
      if (isClosedIntentionally) return
      try {
        ws = new WebSocket(wsUrl)
      } catch (err) {
        if (onError) onError(err)
        return
      }

      ws.onopen = () => {
        reconnectAttempts = 0
        if (onEvent) onEvent('connected', { status: 'connected' })

        // 25s keepalive ping
        pingInterval = setInterval(() => {
          if (ws && ws.readyState === WebSocket.OPEN) {
            try {
              ws.send(JSON.stringify({ type: 'ping' }))
            } catch {
              // ignore
            }
          }
        }, 25000)
      }

      ws.onmessage = (event) => {
        try {
          const payload = JSON.parse(event.data)
          if (payload.type === 'pong') return
          const eventType = payload.event || 'location_update'
          const data = payload.data || payload
          if (onEvent) onEvent(eventType, data)
        } catch {
          // Non-JSON frames
        }
      }

      ws.onerror = (err) => {
        if (onError) onError(err)
      }

      ws.onclose = (event) => {
        if (pingInterval) {
          clearInterval(pingInterval)
          pingInterval = null
        }
        if (onEvent) onEvent('disconnected', { code: event.code, reason: event.reason })

        // Code 1008 is Policy Violation (e.g. session revoked or expired)
        if (event.code === 1008 || event.code === 4404) {
          isClosedIntentionally = true
          if (onError) onError(new Error('Live sharing session has been revoked or expired.'))
          return
        }

        if (!isClosedIntentionally && reconnectAttempts < maxReconnectAttempts) {
          reconnectAttempts++
          const delay = Math.min(1000 * Math.pow(2, reconnectAttempts), 10000)
          reconnectTimeout = setTimeout(connect, delay)
        }
      }
    }

    connect()

    return () => {
      isClosedIntentionally = true
      if (pingInterval) clearInterval(pingInterval)
      if (reconnectTimeout) clearTimeout(reconnectTimeout)
      if (ws) {
        try {
          ws.close()
        } catch {
          // ignore
        }
      }
    }
  },
}

export default liveLocationService
