import { describe, it, expect, beforeEach, vi } from 'vitest'
import { apiClient, setAuthToken, getAuthToken, clearAuthToken, onUnauthorized } from '../services/apiClient'
import { contactService } from '../services/contactService'
import { hazardService, REMOTE_HAZARDS_KEY } from '../services/hazardService'
import storageService from '../services/storageService'

describe('Web API Client & Mappers Unit Tests', () => {
  beforeEach(() => {
    clearAuthToken()
    vi.restoreAllMocks()
    storageService.remove(REMOTE_HAZARDS_KEY)
  })

  describe('JWT Token Management & Headers', () => {
    it('stores and retrieves token in memory and sessionStorage', () => {
      expect(getAuthToken()).toBeNull()
      setAuthToken('mock-jwt-token-123')
      expect(getAuthToken()).toBe('mock-jwt-token-123')
      clearAuthToken()
      expect(getAuthToken()).toBeNull()
    })

    it('attaches Authorization Bearer header when token exists', async () => {
      setAuthToken('bearer-token-abc')
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ status: 'success' }),
      })
      globalThis.fetch = mockFetch

      const data = await apiClient.get('/test-endpoint')
      expect(mockFetch).toHaveBeenCalledTimes(1)
      const callHeaders = mockFetch.mock.calls[0][1].headers
      expect(callHeaders['Authorization']).toBe('Bearer bearer-token-abc')
      expect(callHeaders['Accept']).toBe('application/json')
      expect(data).toEqual({ status: 'success' })
    })

    it('triggers onUnauthorized and clears token on 401 response', async () => {
      setAuthToken('expired-token')
      const unauthorizedSpy = vi.fn()
      onUnauthorized(unauthorizedSpy)

      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 401,
        json: async () => ({ detail: 'Token expired' }),
      })

      await expect(apiClient.get('/protected-endpoint')).rejects.toThrow('Token expired')
      expect(unauthorizedSpy).toHaveBeenCalled()
      expect(getAuthToken()).toBeNull()
    })

    it('formats FastAPI detail arrays into readable error messages', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 422,
        json: async () => ({
          detail: [
            { msg: 'Field required: phone' },
            { msg: 'Password too short' },
          ],
        }),
      })

      await expect(apiClient.post('/auth/register', {})).rejects.toThrow(
        'Field required: phone, Password too short'
      )
    })
  })

  describe('Contact Mapper Tests', () => {
    it('maps backend ContactResponse to frontend contact shape', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => [
          {
            id: 'c-uuid-1',
            name: 'Emergency Officer',
            phone: '+919876543210',
            relationship: 'police',
            is_primary: true,
          },
        ],
      })

      const contacts = await contactService.getContacts()
      expect(contacts).toHaveLength(1)
      expect(contacts[0].id).toBe('c-uuid-1')
      expect(contacts[0].name).toBe('Emergency Officer')
      expect(contacts[0].relationship).toBe('police')
      expect(contacts[0].isPrimary).toBe(true)
    })
  })

  describe('Hazard Geometry & Severity Mappers', () => {
    it('correctly maps GeoJSON [lng, lat] to [lat, lng] and severity integers', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => [
          {
            id: 'haz-99',
            type: 'water_logging',
            severity: 4,
            geometry: {
              type: 'Point',
              coordinates: [77.6250, 12.9150], // [lng, lat]
            },
            description: 'Underpass completely submerged',
            created_at: '2026-11-22T10:00:00Z',
          },
        ],
      })

      const hazards = await hazardService.fetchRemoteHazards()
      expect(hazards).toHaveLength(1)
      const h = hazards[0]
      expect(h.id).toBe('haz-99')
      expect(h.position).toEqual([12.9150, 77.6250]) // Flipped to [lat, lng]
      expect(h.severity).toBe('Critical') // 4 -> Critical
      expect(h.category).toBe('Water Logging')
      expect(h.status).toBe('Active')
    })
  })

  describe('SOS & Police Dashboard Mappers', () => {
    it('dispatches remote SOS and records honest backend status', async () => {
      const { sosService } = await import('../services/sosService')
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 201,
        json: async () => ({
          id: 'sos-uuid-1',
          user_id: 'user-uuid-1',
          lat: 12.9716,
          lng: 77.5946,
          status: 'queued',
          failure_reason: 'Twilio is not configured; SMS dispatch queued',
          police_incident_number: 'POL-SOS-20261125-999',
          contacts_notified_count: 0,
          created_at: '2026-11-25T00:00:00Z',
        }),
      })

      const alert = await sosService.triggerRemoteSos({ lat: 12.9716, lng: 77.5946 })
      expect(alert.id).toBe('sos-uuid-1')
      expect(alert.status).toBe('queued')
      expect(alert.failure_reason).toContain('Twilio is not configured')
      expect(alert.police_incident_number).toBe('POL-SOS-20261125-999')
    })

    it('maps police incidents with simulated flag and status conversion', async () => {
      const { policeService } = await import('../services/policeService')
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => [
          {
            id: 'pol-inc-1',
            incident_number: 'POL-SOS-100',
            lat: 12.9345,
            lng: 77.6245,
            severity: 'critical',
            status: 'dispatched',
            description: 'SOS trigger panic alert',
            simulated: true,
            dispatched_unit: 'PCR-Van-01',
            created_at: '2026-11-25T00:10:00Z',
          },
        ],
      })

      const alerts = await policeService.fetchIncidents()
      expect(alerts).toHaveLength(1)
      const a = alerts[0]
      expect(a.id).toBe('pol-inc-1')
      expect(a.name).toBe('Incident POL-SOS-100')
      expect(a.status).toBe('In Progress') // 'dispatched' -> 'In Progress'
      expect(a.severity).toBe('Critical')
      expect(a.isSimulatedSos).toBe(true)
      expect(a.coords).toEqual([12.9345, 77.6245])
    })
  })

  describe('Nearby Places Mappers', () => {
    it('maps OpenStreetMap places and respects honest open status', async () => {
      const { safePlacesService } = await import('../services/safePlacesService')
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          places: [
            {
              id: 'osm-1',
              name: 'Apollo Hospital',
              type: 'hospital',
              lat: 12.972,
              lng: 77.595,
              distance_meters: 500,
              address: 'MG Road',
              phone: '112',
              opening_hours: '24/7',
              is_open: true,
            },
          ],
        }),
      })

      const places = await safePlacesService.fetchNearbySafePlaces({ lat: 12.9716, lng: 77.5946 })
      const hospital = places.find((p) => p.id === 'osm-1')
      expect(hospital).toBeDefined()
      expect(hospital.name).toBe('Apollo Hospital')
      expect(hospital.category).toBe('Hospital')
      expect(hospital.open24Hours).toBe(true)
      expect(hospital.coordinates).toEqual([12.972, 77.595])
    })
  })
})
