import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setUseMock } from '../config/apiConfig'
import { setAuthToken, clearAuthToken, ApiClientError } from '../services/apiClient'
import contactService, { mapRelationshipToBackendType } from '../services/contactService'
import hazardService from '../services/hazardService'
import routeService from '../services/routeService'
import tripService from '../services/tripService'
import {
  geoJsonToLeaflet,
  leafletToGeoJson,
  convertPolylineGeoJsonToLeaflet,
  convertPolylineLeafletToGeoJson,
  convertHazardSeverity,
  normalizeHazard,
} from '../utils/geoAdapters'

describe('Phase B: API Integration Test Suite', () => {
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    setUseMock(false) // Test live API integration paths
    setAuthToken('test-phase-b-token')
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
    clearAuthToken()
    setUseMock(true) // Restore mock mode
    vi.restoreAllMocks()
  })

  // =========================================================================
  // MODULE 1: EMERGENCY CONTACTS
  // =========================================================================
  describe('Module 1: Emergency Contacts API', () => {
    it('fetches emergency contacts successfully from GET /contacts', async () => {
      const mockContacts = [
        {
          id: 'c-101',
          name: 'Asha Patel',
          phone: '+919876543210',
          type: 'family',
          created_at: '2026-11-20T10:00:00Z',
        },
        {
          id: 'c-102',
          name: 'Control Room',
          phone: '112',
          type: 'police',
          created_at: '2026-11-20T10:05:00Z',
        },
      ]

      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => mockContacts,
      })

      const contacts = await contactService.getContacts()
      expect(contacts).toHaveLength(2)
      expect(contacts[0].name).toBe('Asha Patel')
      expect(contacts[0].type).toBe('family')
      expect(contacts[1].type).toBe('police')
      expect(contacts[1].relationship).toBe('police')
    })

    it('adds a new emergency contact with proper relationship-to-type mapping (POST /contacts)', async () => {
      let requestBody = null
      globalThis.fetch = vi.fn().mockImplementation((url, init) => {
        requestBody = JSON.parse(init.body)
        return Promise.resolve({
          ok: true,
          status: 201,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: async () => ({
            id: 'c-new-1',
            name: requestBody.name,
            phone: requestBody.phone,
            type: requestBody.type,
            created_at: new Date().toISOString(),
          }),
        })
      })

      // Friend -> family backend type, preserving user relationship
      const contact1 = await contactService.addContact({
        name: 'Rohan Sharma',
        phone: '+91 98765 00001',
        relationship: 'Friend',
      })

      expect(requestBody.type).toBe('family')
      expect(contact1.relationship).toBe('Friend')
      expect(contact1.name).toBe('Rohan Sharma')

      // Police officer -> police backend type
      const contact2 = await contactService.addContact({
        name: 'Inspector Vijay',
        phone: '+91 98765 00002',
        relationship: 'Police Officer',
      })

      expect(requestBody.type).toBe('police')
      expect(contact2.relationship).toBe('Police Officer')
    })

    it('updates an existing emergency contact (PUT /contacts/{id})', async () => {
      let calledUrl = ''
      let requestBody = null

      globalThis.fetch = vi.fn().mockImplementation((url, init) => {
        calledUrl = url
        requestBody = JSON.parse(init.body)
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: async () => ({
            id: 'c-update-1',
            name: requestBody.name,
            phone: requestBody.phone,
            type: requestBody.type,
            created_at: '2026-11-20T10:00:00Z',
          }),
        })
      })

      const updated = await contactService.updateContact('c-update-1', {
        name: 'Asha P. Updated',
        phone: '+91 99999 88888',
        relationship: 'Sister',
      })

      expect(calledUrl).toContain('/contacts/c-update-1')
      expect(requestBody.name).toBe('Asha P. Updated')
      expect(requestBody.type).toBe('family')
      expect(updated.relationship).toBe('Sister')
    })

    it('deletes an emergency contact (DELETE /contacts/{id})', async () => {
      let deleteCalledUrl = ''
      globalThis.fetch = vi.fn().mockImplementation((url, init) => {
        deleteCalledUrl = url
        expect(init.method).toBe('DELETE')
        return Promise.resolve({
          ok: true,
          status: 204,
          headers: new Headers(),
        })
      })

      await contactService.deleteContact('c-to-delete')
      expect(deleteCalledUrl).toContain('/contacts/c-to-delete')
    })

    it('deliberately maps relationships and prevents silent misclassification', () => {
      expect(mapRelationshipToBackendType('Sister')).toBe('family')
      expect(mapRelationshipToBackendType('Friend')).toBe('family')
      expect(mapRelationshipToBackendType('Doctor')).toBe('family')
      expect(mapRelationshipToBackendType('Police Station')).toBe('police')
      expect(mapRelationshipToBackendType('Traffic Cop')).toBe('police')
      expect(mapRelationshipToBackendType('Other', 'police')).toBe('police')
    })

    it('handles contact API validation failure (422) with clear user feedback', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 422,
        statusText: 'Unprocessable Entity',
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({
          detail: [{ loc: ['body', 'phone'], msg: 'Invalid phone format' }],
        }),
      })

      await expect(
        contactService.addContact({ name: 'Test', phone: 'invalid' })
      ).rejects.toThrow(/Invalid phone format/)
    })

    it('handles unauthorized (401) response gracefully', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 401,
        statusText: 'Unauthorized',
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({ detail: 'Invalid or expired token' }),
      })

      await expect(contactService.getContacts()).rejects.toThrow(/Invalid or expired token/)
    })
  })

  // =========================================================================
  // MODULE 2: HAZARDS AND MAP
  // =========================================================================
  describe('Module 2: Hazards API & Spatial Data Adapters', () => {
    it('fetches remote hazards with bounding box parameters (GET /hazards)', async () => {
      let requestedUrl = ''
      globalThis.fetch = vi.fn().mockImplementation((url) => {
        requestedUrl = url
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: async () => [
            {
              id: 'haz-1',
              type: 'water_logging',
              severity: 3,
              confidence: 0.95,
              source: 'open_meteo',
              description: 'Heavy waterlogging near Silk Board junction',
              geometry: {
                type: 'Point',
                coordinates: [77.6245, 12.9172], // [lon, lat]
              },
              created_at: '2026-11-26T08:00:00Z',
              expires_at: '2026-11-26T14:00:00Z',
            },
          ],
        })
      })

      const bbox = '77.5,12.8,77.7,13.0'
      const hazards = await hazardService.fetchRemoteHazards({ bbox, type: 'water_logging', min_severity: 2 })

      expect(requestedUrl).toContain('bbox=77.5%2C12.8%2C77.7%2C13.0')
      expect(requestedUrl).toContain('type=water_logging')
      expect(requestedUrl).toContain('min_severity=2')

      expect(hazards).toHaveLength(1)
      expect(hazards[0].id).toBe('haz-1')
      expect(hazards[0].category).toBe('Water Logging')
      expect(hazards[0].severity).toBe('High') // 3 -> High
      // Coordinates must be converted from [lon, lat] to Leaflet [lat, lon]
      expect(hazards[0].position).toEqual([12.9172, 77.6245])
      expect(hazards[0].status).toBe('Active')
    })

    it('converts severity integers (1-4) correctly to frontend labels', () => {
      const normalized = normalizeHazard({
        id: 'h-norm-1',
        type: 'road_closure',
        severity: 4,
        geometry: { type: 'Point', coordinates: [77.6, 12.9] },
      })
      expect(normalized.severity).toBe('Critical')
      expect(normalized.category).toBe('Road Closure')

      expect(convertHazardSeverity(1)).toBe('Low')
      expect(convertHazardSeverity(2)).toBe('Medium')
      expect(convertHazardSeverity(3)).toBe('High')
      expect(convertHazardSeverity(4)).toBe('Critical')
      // Edge cases
      expect(convertHazardSeverity('moderate')).toBe('Medium')
      expect(convertHazardSeverity('4')).toBe('Critical')
    })

    it('converts GeoJSON coordinates and Leaflet waypoints bidirectionally', () => {
      // GeoJSON [lon, lat] -> Leaflet [lat, lon]
      const geoJsonPoint = [77.6412, 12.9719]
      const leafletPoint = geoJsonToLeaflet(geoJsonPoint)
      expect(leafletPoint).toEqual([12.9719, 77.6412])

      // Leaflet [lat, lon] -> GeoJSON [lon, lat]
      const backToGeoJson = leafletToGeoJson(leafletPoint)
      expect(backToGeoJson).toEqual([77.6412, 12.9719])

      // Polyline line strings
      const geoJsonLine = [
        [77.60, 12.90],
        [77.62, 12.92],
        [77.64, 12.94],
      ]
      const waypoints = convertPolylineGeoJsonToLeaflet(geoJsonLine)
      expect(waypoints[0]).toEqual([12.90, 77.60])
      expect(waypoints[2]).toEqual([12.94, 77.64])

      const lineReversed = convertPolylineLeafletToGeoJson(waypoints)
      expect(lineReversed).toEqual(geoJsonLine)
    })

    it('handles empty hazard responses gracefully', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => [],
      })

      const hazards = await hazardService.fetchRemoteHazards()
      expect(hazards).toEqual([])
    })

    it('handles hazard API network failure with structured error', async () => {
      globalThis.fetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'))

      await expect(hazardService.fetchRemoteHazards()).rejects.toThrow(ApiClientError)
    })
  })

  // =========================================================================
  // MODULE 3: ROUTE SAFETY
  // =========================================================================
  describe('Module 3: Route Safety API', () => {
    it('sends origin and destination with lat/lon to POST /route and parses alternatives', async () => {
      let requestPayload = null
      globalThis.fetch = vi.fn().mockImplementation((url, init) => {
        expect(url).toContain('/route')
        expect(init.method).toBe('POST')
        requestPayload = JSON.parse(init.body)
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: async () => ({
            status: 'success',
            origin: requestPayload.origin,
            destination: requestPayload.destination,
            recommended_route_index: 0,
            routes: [
              {
                route_index: 0,
                distance_meters: 8400.0,
                duration_seconds: 1320.0,
                geometry: {
                  type: 'LineString',
                  coordinates: [
                    [77.6245, 12.9345],
                    [77.6300, 12.9500],
                    [77.6412, 12.9719],
                  ],
                },
                hazards: [
                  {
                    id: 'rh-1',
                    type: 'traffic_congestion',
                    severity: 2,
                    confidence: 0.8,
                    description: 'Moderate delay at junction',
                    source: 'tomtom',
                    distance_to_route_meters: 150.0,
                  },
                ],
                hazards_count: 1,
                safety_score: 9.2, // Backend 0.0 - 10.0
                is_safety_score_estimate: true,
                score_reasons: ['Avoids critical active flood hazard zones'],
                is_recommended: true,
              },
            ],
          }),
        })
      })

      const routes = await routeService.calculateRemoteRoutes({
        origin: { lat: 12.9345, lng: 77.6245 }, // Frontend { lat, lng }
        destination: { lat: 12.9719, lng: 77.6412 },
        alternatives: 3,
      })

      // Backend expects 'lon' rather than 'lng'
      expect(requestPayload.origin).toEqual({ lat: 12.9345, lon: 77.6245 })
      expect(requestPayload.destination).toEqual({ lat: 12.9719, lon: 77.6412 })

      expect(routes).toHaveLength(1)
      const r = routes[0]
      expect(r.distanceKm).toBe(8.4)
      expect(r.durationMins).toBe(22)
      // Safety score 9.2 should scale to 92%
      expect(r.safetyScore).toBe(92)
      expect(r.ratingLabel).toBe('Optimal Safety (Estimate)')
      expect(r.type).toBe('recommended')
      expect(r.waypoints).toHaveLength(3)
      expect(r.waypoints[0]).toEqual([12.9345, 77.6245]) // Leaflet [lat, lon]
    })

    it('handles route API error safely when origin equals destination', async () => {
      await expect(
        routeService.calculateRemoteRoutes({
          origin: { lat: 12.9345, lon: 77.6245 },
          destination: { lat: 12.9345, lon: 77.6245 },
        })
      ).rejects.toBeDefined()
    })

    it('handles backend service unavailable (503) error without crashing', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 503,
        statusText: 'Service Unavailable',
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({ detail: 'OpenRouteService is temporarily unreachable' }),
      })

      await expect(
        routeService.calculateRemoteRoutes({
          origin: { lat: 12.93, lon: 77.62 },
          destination: { lat: 12.97, lon: 77.64 },
        })
      ).rejects.toThrow(/OpenRouteService is temporarily unreachable/)
    })
  })

  // =========================================================================
  // MODULE 4: TRIP MANAGEMENT AND SHARING
  // =========================================================================
  describe('Module 4: Trip Management & Trip Sharing API', () => {
    it('creates a new trip on POST /trips with converted GeoJSON geometry', async () => {
      let sentPayload = null
      globalThis.fetch = vi.fn().mockImplementation((url, init) => {
        expect(url).toContain('/trips')
        expect(init.method).toBe('POST')
        sentPayload = JSON.parse(init.body)
        return Promise.resolve({
          ok: true,
          status: 201,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: async () => ({
            id: 'trip-uuid-1',
            user_id: 'user-uuid-1',
            status: 'active',
            route: sentPayload.route,
            started_at: '2026-11-26T09:00:00Z',
            last_seen_at: '2026-11-26T09:00:00Z',
          }),
        })
      })

      const mockRoute = {
        name: 'Safe Corridor',
        waypoints: [
          [12.9345, 77.6245],
          [12.9719, 77.6412],
        ],
      }

      const trip = await tripService.createRemoteTrip({
        route: mockRoute,
        destination: { lat: 12.9719, lng: 77.6412, name: 'Indiranagar' },
        origin_lat: 12.9345,
        origin_lng: 77.6245,
      })

      expect(trip.id).toBe('trip-uuid-1')
      expect(sentPayload.route.type).toBe('LineString')
      // Sent coordinates must be GeoJSON [lon, lat]
      expect(sentPayload.route.coordinates[0]).toEqual([77.6245, 12.9345])
      expect(sentPayload.route.coordinates[1]).toEqual([77.6412, 12.9719])
    })

    it('fetches trip history from GET /trips', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => [
          {
            id: 'trip-1',
            status: 'completed',
            started_at: '2026-11-25T14:00:00Z',
            ended_at: '2026-11-25T14:40:00Z',
          },
        ],
      })

      const trips = await tripService.fetchRemoteTrips({ status: 'completed' })
      expect(trips).toHaveLength(1)
      expect(trips[0].id).toBe('trip-1')
    })

    it('streams location update and handles deviation telemetry (POST /trips/{id}/locations)', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({
          trip_id: 'trip-uuid-1',
          lat: 12.9400,
          lng: 77.6300,
          recorded_at: '2026-11-26T09:10:00Z',
          is_deviated: true,
          deviation_meters: 245.5,
          hazards_ahead: [
            {
              id: 'hz-ahead-1',
              type: 'water_logging',
              severity: 3,
              distance_meters: 1200.0,
            },
          ],
          missed_update_notice: null,
        }),
      })

      const update = await tripService.recordLocationUpdate('trip-uuid-1', {
        lat: 12.9400,
        lng: 77.6300,
        speed_mps: 8.5,
      })

      expect(update.is_deviated).toBe(true)
      expect(update.deviation_meters).toBe(245.5)
      expect(update.hazards_ahead).toHaveLength(1)
    })

    it('handles pause, resume, and end trip lifecycle endpoints', async () => {
      const calls = []
      globalThis.fetch = vi.fn().mockImplementation((url, init) => {
        calls.push({ url, method: init.method })
        const status = url.includes('pause') ? 'paused' : url.includes('resume') ? 'active' : 'completed'
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: async () => ({ id: 't-123', status }),
        })
      })

      await tripService.pauseRemoteTrip('t-123')
      expect(calls[0].url).toContain('/trips/t-123/pause')

      await tripService.resumeRemoteTrip('t-123')
      expect(calls[1].url).toContain('/trips/t-123/resume')

      await tripService.endRemoteTrip('t-123')
      expect(calls[2].url).toContain('/trips/t-123/end')
    })

    it('creates and revokes live trip share links (POST & DELETE /trips/{id}/share)', async () => {
      globalThis.fetch = vi.fn().mockImplementation((url, init) => {
        if (init.method === 'POST') {
          return Promise.resolve({
            ok: true,
            status: 200,
            headers: new Headers({ 'content-type': 'application/json' }),
            json: async () => ({
              share_token: 'SHR-TEST-TOKEN-123',
              share_url: 'http://localhost:8000/shared/SHR-TEST-TOKEN-123',
              expires_at: '2026-11-27T09:00:00Z',
            }),
          })
        }
        if (init.method === 'DELETE') {
          return Promise.resolve({
            ok: true,
            status: 204,
            headers: new Headers(),
          })
        }
      })

      const shareRes = await tripService.createRemoteShareLink('t-123', { expiresInHours: 24 })
      expect(shareRes.share_token).toBe('SHR-TEST-TOKEN-123')

      await expect(tripService.revokeRemoteShareLink('t-123')).resolves.toBeNull()
    })

    it('fetches public trip telemetry without authorization (GET /shared/{token})', async () => {
      let authHeaderPresent = false
      globalThis.fetch = vi.fn().mockImplementation((url, init) => {
        authHeaderPresent = Boolean(init.headers['Authorization'])
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: async () => ({
            location: { lat: 12.95, lng: 77.63 },
            progress: 45.0,
            status: 'active',
            last_updated: '2026-11-26T09:15:00Z',
          }),
        })
      })

      const publicTelemetry = await tripService.fetchPublicSharedTrip('SHR-VALID-123')
      expect(authHeaderPresent).toBe(false) // Public endpoint must skip auth
      expect(publicTelemetry.progress).toBe(45.0)
      expect(publicTelemetry.status).toBe('active')
    })

    it('handles expired or invalid share tokens gracefully (404)', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 404,
        statusText: 'Not Found',
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({ detail: 'Shared trip link is invalid or has expired.' }),
      })

      const res = await tripService.fetchPublicSharedTrip('EXPIRED-TOKEN')
      expect(res.notFound).toBe(true)
      expect(res.isExpired).toBe(true)
    })
  })
})
