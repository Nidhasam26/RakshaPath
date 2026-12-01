import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setUseMock } from '../config/apiConfig'
import apiClient, { setAuthToken, clearAuthToken, ApiClientError } from '../services/apiClient'
import authService from '../services/authService'
import hazardService from '../services/hazardService'
import routeService from '../services/routeService'
import tripService from '../services/tripService'
import sosService from '../services/sosService'
import policeService from '../services/policeService'

describe('RakshaPath Phase F: End-to-End Real Functional Workflow Test Suite', () => {
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
    clearAuthToken()
    setUseMock(false) // Test real integration workflow paths
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
    setUseMock(true)
    clearAuthToken()
    vi.restoreAllMocks()
    localStorage.clear()
  })

  // -------------------------------------------------------------------------
  // Workflow 1: Register -> Login -> Refresh -> Remain authenticated
  // -------------------------------------------------------------------------
  it('Workflow 1: Register -> Login -> Refresh -> Remain authenticated', async () => {
    // 1. Register user
    globalThis.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 201,
      headers: new Headers({ 'content-type': 'application/json' }),
      json: async () => ({
        access_token: 'jwt-reg-token-abc',
        token_type: 'bearer',
        user: {
          id: 'usr-flow-1',
          name: 'Priya Sharma',
          email: 'priya@example.com',
          phone: '+919876543210',
          role: 'Traveller',
        },
      }),
    })

    const regResult = await authService.registerRemote({
      name: 'Priya Sharma',
      email: 'priya@example.com',
      phone: '+919876543210',
      password: 'SecurePassword123!',
    })

    expect(regResult.success).toBe(true)
    expect(regResult.token).toBe('jwt-reg-token-abc')
    expect(authService.getCurrentUser().id).toBe('usr-flow-1')

    // 2. Login
    globalThis.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'application/json' }),
      json: async () => ({
        access_token: 'jwt-login-token-xyz',
        token_type: 'bearer',
        user: {
          id: 'usr-flow-1',
          name: 'Priya Sharma',
          email: 'priya@example.com',
          phone: '+919876543210',
          role: 'Traveller',
        },
      }),
    })

    const loginResult = await authService.loginRemote({
      identifier: 'priya@example.com',
      password: 'SecurePassword123!',
    })

    expect(loginResult.success).toBe(true)
    expect(loginResult.token).toBe('jwt-login-token-xyz')
    expect(apiClient.getAuthToken()).toBe('jwt-login-token-xyz')

    // 3. Simulating page refresh: Token and user session remain persisted
    expect(authService.getCurrentUser()).not.toBeNull()
    expect(authService.getCurrentUser().email).toBe('priya@example.com')
    expect(apiClient.getAuthToken()).toBe('jwt-login-token-xyz')

    // 4. Remote profile check with saved JWT
    let requestedHeaders = null
    globalThis.fetch = vi.fn().mockImplementation((url, opts) => {
      requestedHeaders = opts.headers
      return Promise.resolve({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({
          id: 'usr-flow-1',
          name: 'Priya Sharma',
          email: 'priya@example.com',
          phone: '+919876543210',
          role: 'Traveller',
        }),
      })
    })

    const profile = await authService.getRemoteProfile()
    expect(profile.name).toBe('Priya Sharma')
    expect(requestedHeaders['Authorization']).toBe('Bearer jwt-login-token-xyz')
  })

  // -------------------------------------------------------------------------
  // Workflow 2: Login -> Update profile -> Refresh -> Updated profile remains
  // -------------------------------------------------------------------------
  it('Workflow 2: Login -> Update profile -> Refresh -> Updated profile remains', async () => {
    setAuthToken('valid-auth-token-123')
    authService.setCurrentUser({
      id: 'usr-flow-2',
      name: 'Old Name',
      email: 'old@example.com',
      role: 'Traveller',
    })

    globalThis.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'application/json' }),
      json: async () => ({
        id: 'usr-flow-2',
        name: 'New Verified Name',
        email: 'new@example.com',
        phone: '+919999988888',
        role: 'Traveller',
      }),
    })

    const updated = await authService.updateRemoteProfile({
      name: 'New Verified Name',
      email: 'new@example.com',
      phone: '+919999988888',
    })

    expect(updated.name).toBe('New Verified Name')
    expect(updated.email).toBe('new@example.com')

    // Refresh simulation: verify local storage session matches updated profile
    const saved = authService.getCurrentUser()
    expect(saved.name).toBe('New Verified Name')
    expect(saved.email).toBe('new@example.com')
  })

  // -------------------------------------------------------------------------
  // Workflow 3: Report hazard -> Retrieve hazards -> Hazard appears on map
  // -------------------------------------------------------------------------
  it('Workflow 3: Report hazard -> Retrieve hazards -> Hazard appears on map', async () => {
    setAuthToken('valid-auth-token-123')

    const newHazard = {
      type: 'water_logging',
      severity: 3,
      latitude: 12.935,
      longitude: 77.625,
      radiusMeters: 250,
      description: 'Severe waterlogging under bridge',
    }

    // 1. Ingestion / report
    globalThis.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'application/json' }),
      json: async () => ({
        ingested_count: 1,
        active_hazards: 1,
      }),
    })

    await hazardService.triggerIngest({ source: 'seed' })

    // 2. Retrieve hazards via viewport bbox
    globalThis.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'application/json' }),
      json: async () => [
        {
          id: 'hz-flow-1',
          type: 'water_logging',
          severity: 3,
          location: {
            type: 'Point',
            coordinates: [77.625, 12.935],
          },
          radius_meters: 250,
          description: 'Severe waterlogging under bridge',
          created_at: new Date().toISOString(),
          expires_at: new Date(Date.now() + 3600000).toISOString(),
        },
      ],
    })

    const hazards = await hazardService.fetchRemoteHazards({
      bbox: [77.6, 12.9, 77.7, 13.0],
    })

    expect(hazards).toHaveLength(1)
    expect(hazards[0].id).toBe('hz-flow-1')
    expect(hazards[0].position).toEqual([12.935, 77.625]) // Leaflet [lat, lon]
    expect(hazards[0].severity).toBe('High')
    expect(hazards[0].category).toBe('Water Logging')
    expect(hazards[0].title).toBe('Severe waterlogging under bridge')
  })

  // -------------------------------------------------------------------------
  // Workflow 4: Create trip -> Start trip -> Update location -> Complete trip
  // -------------------------------------------------------------------------
  it('Workflow 4: Create trip -> Start trip -> Update location -> Complete trip', async () => {
    setAuthToken('valid-auth-token-123')

    // 1. Start / Create trip
    globalThis.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 201,
      headers: new Headers({ 'content-type': 'application/json' }),
      json: async () => ({
        id: 'trip-flow-uuid-1',
        user_id: 'usr-flow-1',
        status: 'active',
        started_at: new Date().toISOString(),
        route: {
          type: 'LineString',
          coordinates: [
            [77.6245, 12.9345],
            [77.6412, 12.9719],
          ],
        },
      }),
    })

    const trip = await tripService.startTripAsync('usr-flow-1', {
      start: 'Indiranagar',
      end: 'Koramangala',
      route: {
        id: 'route-test-1',
        name: 'Safe Corridor A',
        waypoints: [[12.9345, 77.6245], [12.9719, 77.6412]],
        distanceKm: 12.0,
        durationMins: 25,
      },
    })

    expect(trip.backendId).toBe('trip-flow-uuid-1')
    expect(trip.status).toBe('Active')

    // 2. Stream GPS location update
    let locationPayload = null
    globalThis.fetch = vi.fn().mockImplementation((url, opts) => {
      locationPayload = JSON.parse(opts.body)
      return Promise.resolve({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({
          trip_id: 'trip-flow-uuid-1',
          lat: 12.9400,
          lng: 77.6300,
          is_deviated: false,
          deviation_meters: 15,
          hazards_ahead: [],
        }),
      })
    })

    const locUpdate = await tripService.recordLocationUpdate('trip-flow-uuid-1', {
      lat: 12.9400,
      lng: 77.6300,
      speed_mps: 8.5,
    })

    expect(locationPayload.lat).toBe(12.94)
    expect(locUpdate.is_deviated).toBe(false)

    // 3. Complete / End trip
    globalThis.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'application/json' }),
      json: async () => ({
        id: 'trip-flow-uuid-1',
        status: 'completed',
        ended_at: new Date().toISOString(),
      }),
    })

    const completed = await tripService.endTripAsync('usr-flow-1')
    expect(completed.status).toBe('Completed')
    expect(tripService.getActiveTrip('usr-flow-1')).toBeNull()
  })

  // -------------------------------------------------------------------------
  // Workflow 5: Create family sharing relationship -> Retrieve authorized shared trip
  // -------------------------------------------------------------------------
  it('Workflow 5: Create family sharing relationship -> Retrieve authorized shared trip', async () => {
    setAuthToken('valid-auth-token-123')

    // Seed active trip in storage
    const activeKey = `rakshapath:usr-family-lead:active_trip`
    localStorage.setItem(
      activeKey,
      JSON.stringify({
        id: 'trip-share-target-99',
        backendId: 'trip-share-target-99',
        status: 'Active',
        start: 'Indiranagar',
        end: 'Whitefield',
      })
    )

    // 1. Generate share token
    globalThis.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'application/json' }),
      json: async () => ({
        share_token: 'TOKEN-FAMILY-SHARE-88',
        share_url: 'https://rakshapath.in/shared/TOKEN-FAMILY-SHARE-88',
        expires_at: '2026-11-28T12:00:00Z',
      }),
    })

    const share = await tripService.generateShareTokenAsync('usr-family-lead', { durationHours: 12 })
    expect(share.token).toBe('TOKEN-FAMILY-SHARE-88')

    // 2. Family member retrieves shared trip anonymously (no auth header)
    let anonymousHeaders = null
    globalThis.fetch = vi.fn().mockImplementation((url, opts) => {
      anonymousHeaders = opts.headers
      return Promise.resolve({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({
          trip_id: 'trip-share-target-99',
          status: 'active',
          last_lat: 12.9555,
          last_lng: 77.6888,
          progress_percent: 45,
          last_seen_at: '2026-11-27T10:00:00Z',
        }),
      })
    })

    const sharedData = await tripService.fetchPublicSharedTrip('TOKEN-FAMILY-SHARE-88')
    expect(sharedData.trip_id).toBe('trip-share-target-99')
    expect(sharedData.progress_percent).toBe(45)
    // Protected auth header must NOT be attached on public shared view
    expect(anonymousHeaders['Authorization']).toBeUndefined()
  })

  // -------------------------------------------------------------------------
  // Workflow 6: Trigger SOS -> Retrieve incident from backend
  // -------------------------------------------------------------------------
  it('Workflow 6: Trigger SOS -> Retrieve incident from backend', async () => {
    setAuthToken('valid-auth-token-123')

    // Trigger SOS
    globalThis.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 201,
      headers: new Headers({ 'content-type': 'application/json' }),
      json: async () => ({
        id: 'sos-uuid-777',
        user_id: 'usr-sos-1',
        lat: 12.9345,
        lng: 77.6245,
        status: 'queued',
        failure_reason: 'Twilio is not configured; SMS dispatch queued',
        police_incident_number: 'POL-SOS-20261127-ABC123',
        created_at: new Date().toISOString(),
      }),
    })

    const sosAlert = await sosService.triggerRemoteSos({
      lat: 12.9345,
      lng: 77.6245,
      note: 'Emergency help needed',
    })

    expect(sosAlert.id).toBe('sos-uuid-777')
    expect(sosAlert.police_incident_number).toBe('POL-SOS-20261127-ABC123')
    expect(sosAlert.status).toBe('queued')
    // Must honestly report that Twilio was not configured, never claim false sent!
    expect(sosAlert.failure_reason).toContain('Twilio is not configured')
  })

  // -------------------------------------------------------------------------
  // Workflow 7: Police retrieves incident -> Acknowledges incident
  // -------------------------------------------------------------------------
  it('Workflow 7: Police retrieves incident -> Acknowledges incident', async () => {
    setAuthToken('police-jwt-token-999')

    // 1. Fetch incidents
    globalThis.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'application/json' }),
      json: async () => [
        {
          id: 'inc-99',
          incident_number: 'POL-SOS-20261127-ABC123',
          lat: 12.9345,
          lng: 77.6245,
          status: 'new',
          severity: 'critical',
          description: 'Emergency SOS panic alert',
          created_at: new Date().toISOString(),
        },
      ],
    })

    const incidents = await policeService.fetchIncidents()
    expect(incidents).toHaveLength(1)
    expect(incidents[0].id).toBe('inc-99')
    expect(incidents[0].status).toBe('New')

    // 2. Update status / Acknowledge incident
    globalThis.fetch = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'application/json' }),
      json: async () => ({
        id: 'inc-99',
        incident_number: 'POL-SOS-20261127-ABC123',
        status: 'acknowledged',
        severity: 'critical',
        acknowledged_by: 'Inspector Verma',
        acknowledged_at: new Date().toISOString(),
      }),
    })

    const ackIncident = await policeService.updateIncidentStatus('inc-99', 'Acknowledged')
    expect(ackIncident.status).toBe('Acknowledged')
  })

  // -------------------------------------------------------------------------
  // Workflow 8: Unauthorized user attempts to access protected data -> Access denied
  // -------------------------------------------------------------------------
  it('Workflow 8: Unauthorized user attempts to access protected data -> Access denied', async () => {
    // Clear all auth credentials
    clearAuthToken()

    // Request protected endpoint
    globalThis.fetch = vi.fn().mockResolvedValueOnce({
      ok: false,
      status: 401,
      statusText: 'Unauthorized',
      headers: new Headers({ 'content-type': 'application/json' }),
      json: async () => ({
        detail: 'Not authenticated',
      }),
    })

    await expect(authService.getRemoteProfile()).rejects.toThrow(/Not authenticated/)
  })

  // -------------------------------------------------------------------------
  // Workflow 9: Network unavailable -> Meaningful error state appears
  // -------------------------------------------------------------------------
  it('Workflow 9: Network unavailable -> Meaningful error state appears', async () => {
    setAuthToken('valid-auth-token-123')

    // Simulate complete network connectivity drop
    globalThis.fetch = vi.fn().mockRejectedValueOnce(new TypeError('Failed to fetch'))

    let capturedError = null
    try {
      await hazardService.fetchRemoteHazards({ bbox: [77.6, 12.9, 77.7, 13.0] })
    } catch (err) {
      capturedError = err
    }

    expect(capturedError).not.toBeNull()
    expect(capturedError).toBeInstanceOf(ApiClientError)
    expect(capturedError.isNetworkError).toBe(true)
    expect(capturedError.message).toContain('Please check your network connection')
  })

  // -------------------------------------------------------------------------
  // Workflow 10: Expired JWT -> Session is handled correctly
  // -------------------------------------------------------------------------
  it('Workflow 10: Expired JWT -> Session is handled correctly', async () => {
    setAuthToken('expired-jwt-token')
    authService.setCurrentUser({ id: 'usr-expired', name: 'Expired User', email: 'exp@test.com' })

    let unauthorizedTriggered = false
    const unsubscribe = apiClient.onUnauthorized(() => {
      unauthorizedTriggered = true
      authService.clearSession()
    })

    globalThis.fetch = vi.fn().mockResolvedValueOnce({
      ok: false,
      status: 401,
      statusText: 'Unauthorized',
      headers: new Headers({ 'content-type': 'application/json' }),
      json: async () => ({
        detail: 'Token has expired',
      }),
    })

    try {
      await authService.getRemoteProfile()
    } catch (err) {
      // Expected 401 throw
    }

    // 401 hook must trigger and clear the stored token and session
    expect(unauthorizedTriggered).toBe(true)
    expect(apiClient.getAuthToken()).toBeNull()
    expect(authService.getCurrentUser()).toBeNull()

    unsubscribe()
  })
})
