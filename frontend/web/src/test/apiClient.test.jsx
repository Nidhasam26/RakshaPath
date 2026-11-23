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
})
