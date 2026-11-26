import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest'
import {
  apiClient,
  apiRequest,
  setAuthToken,
  getAuthToken,
  clearAuthToken,
  onUnauthorized,
  ApiClientError,
} from '../services/apiClient'
import {
  API_BASE_URL,
  API_TIMEOUT,
  USE_MOCK,
  setUseMock,
  normalizeApiUrl,
  validateApiUrl,
  buildApiUrl,
} from '../config/apiConfig'
import { contactService } from '../services/contactService'
import { hazardService, REMOTE_HAZARDS_KEY } from '../services/hazardService'
import storageService from '../services/storageService'

describe('RakshaPath API Client & Centralized Configuration Unit Tests', () => {
  beforeEach(() => {
    clearAuthToken()
    vi.restoreAllMocks()
    storageService.remove(REMOTE_HAZARDS_KEY)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe('1. Centralized Environment Configuration', () => {
    it('normalizes base URLs by trimming whitespace and trailing slashes', () => {
      expect(normalizeApiUrl('http://localhost:8000/')).toBe('http://localhost:8000')
      expect(normalizeApiUrl('  https://api.rakshapath.in///  ')).toBe('https://api.rakshapath.in')
      expect(normalizeApiUrl('')).toBe('')
      expect(normalizeApiUrl(null)).toBe('')
    })

    it('validates URL protocols properly', () => {
      expect(validateApiUrl('http://localhost:8000').valid).toBe(true)
      expect(validateApiUrl('https://api.rakshapath.in').valid).toBe(true)
      expect(validateApiUrl('/api/v1').valid).toBe(true) // Relative path
      expect(validateApiUrl('ftp://invalid.com').valid).toBe(false)
      expect(validateApiUrl('not-a-url').valid).toBe(false)
    })

    it('exports standard base configuration parameters', () => {
      expect(typeof API_BASE_URL).toBe('string')
      expect(typeof USE_MOCK).toBe('boolean')
      expect(typeof API_TIMEOUT).toBe('number')
      expect(API_TIMEOUT).toBeGreaterThan(0)
    })

    it('builds URLs with query parameters correctly', () => {
      const url1 = buildApiUrl('/hazards', { lat: 12.9716, lng: 77.5946, active: true })
      expect(url1).toContain('/hazards?lat=12.9716&lng=77.5946&active=true')

      // Query array handling
      const url2 = buildApiUrl('/hazards', { type: ['flood', 'accident'] })
      expect(url2).toContain('type=flood&type=accident')

      // Merging with existing query strings
      const url3 = buildApiUrl('/hazards?status=active', { limit: 10 })
      expect(url3).toContain('status=active&limit=10')

      // Preserves full absolute URLs
      const fullUrl = buildApiUrl('https://custom.api.org/v1/ping', { q: 'test' })
      expect(fullUrl).toBe('https://custom.api.org/v1/ping?q=test')
    })
  })

  describe('2. Core API Client HTTP Methods', () => {
    it('exports apiRequest as core request handler', () => {
      expect(typeof apiRequest).toBe('function')
    })

    it('executes successful GET requests and parses JSON response', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({ status: 'healthy', version: '5.4' }),
      })
      globalThis.fetch = mockFetch

      const res = await apiClient.get('/health')
      expect(mockFetch).toHaveBeenCalledTimes(1)
      const [url, init] = mockFetch.mock.calls[0]
      expect(url).toContain('/health')
      expect(init.method).toBe('GET')
      expect(init.headers['Accept']).toBe('application/json')
      expect(res).toEqual({ status: 'healthy', version: '5.4' })
    })

    it('executes successful POST requests with JSON payload', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 201,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({ id: 'usr-123', name: 'Aarav' }),
      })
      globalThis.fetch = mockFetch

      const payload = { name: 'Aarav', email: 'aarav@example.com' }
      const res = await apiClient.post('/auth/register', payload)

      expect(mockFetch).toHaveBeenCalledTimes(1)
      const [url, init] = mockFetch.mock.calls[0]
      expect(url).toContain('/auth/register')
      expect(init.method).toBe('POST')
      expect(init.headers['Content-Type']).toBe('application/json')
      expect(JSON.parse(init.body)).toEqual(payload)
      expect(res).toEqual({ id: 'usr-123', name: 'Aarav' })
    })

    it('executes PUT and PATCH requests correctly', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({ updated: true }),
      })
      globalThis.fetch = mockFetch

      await apiClient.put('/me', { name: 'New Name' })
      expect(mockFetch.mock.calls[0][1].method).toBe('PUT')
      expect(JSON.parse(mockFetch.mock.calls[0][1].body)).toEqual({ name: 'New Name' })

      await apiClient.patch('/settings', { darkMode: true })
      expect(mockFetch.mock.calls[1][1].method).toBe('PATCH')
      expect(JSON.parse(mockFetch.mock.calls[1][1].body)).toEqual({ darkMode: true })
    })

    it('executes DELETE requests correctly', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({ success: true }),
      })
      globalThis.fetch = mockFetch

      await apiClient.delete('/contacts/c-123')
      expect(mockFetch.mock.calls[0][1].method).toBe('DELETE')
    })

    it('handles HTTP 204 No Content responses returning null', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 204,
        headers: new Headers(),
      })

      const res = await apiClient.delete('/items/item-1')
      expect(res).toBeNull()
    })

    it('handles empty response bodies gracefully returning null', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-length': '0' }),
      })

      const res = await apiClient.get('/ping')
      expect(res).toBeNull()
    })
  })

  describe('3. JWT Authentication & Security', () => {
    it('manages token storage in memory and sessionStorage', () => {
      expect(getAuthToken()).toBeNull()
      setAuthToken('jwt-sample-token-999')
      expect(getAuthToken()).toBe('jwt-sample-token-999')
      expect(window.sessionStorage.getItem('rakshapath_jwt_token')).toBe('jwt-sample-token-999')

      clearAuthToken()
      expect(getAuthToken()).toBeNull()
      expect(window.sessionStorage.getItem('rakshapath_jwt_token')).toBeNull()
    })

    it('attaches Authorization header when token is present', async () => {
      setAuthToken('auth-bearer-token-xyz')
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({ authenticated: true }),
      })
      globalThis.fetch = mockFetch

      await apiClient.get('/me')
      const headers = mockFetch.mock.calls[0][1].headers
      expect(headers['Authorization']).toBe('Bearer auth-bearer-token-xyz')
    })

    it('omits Authorization header when skipAuth is true', async () => {
      setAuthToken('auth-bearer-token-xyz')
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({ public: true }),
      })
      globalThis.fetch = mockFetch

      await apiClient.get('/public-info', { skipAuth: true })
      const headers = mockFetch.mock.calls[0][1].headers
      expect(headers['Authorization']).toBeUndefined()
    })

    it('handles unauthenticated requests when no token exists without throwing', async () => {
      clearAuthToken()
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({ unauthenticated: true }),
      })
      globalThis.fetch = mockFetch

      await apiClient.get('/open-route')
      const headers = mockFetch.mock.calls[0][1].headers
      expect(headers['Authorization']).toBeUndefined()
    })

    it('clears token, notifies listeners, and throws on 401 Unauthorized', async () => {
      setAuthToken('stale-jwt-token')
      const listenerSpy = vi.fn()
      const unsubscribe = onUnauthorized(listenerSpy)

      const windowEventSpy = vi.fn()
      window.addEventListener('rakshapath:unauthorized', windowEventSpy)

      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 401,
        statusText: 'Unauthorized',
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({ detail: 'Token has expired' }),
      })

      await expect(apiClient.get('/protected-resource')).rejects.toThrow('Token has expired')
      expect(getAuthToken()).toBeNull()
      expect(listenerSpy).toHaveBeenCalledTimes(1)
      expect(windowEventSpy).toHaveBeenCalledTimes(1)

      window.removeEventListener('rakshapath:unauthorized', windowEventSpy)
      unsubscribe()
    })
  })

  describe('4. Query Parameters & FormData Handling', () => {
    it('appends query parameters from options.params', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => [],
      })
      globalThis.fetch = mockFetch

      await apiClient.get('/hazards', {
        params: { lat: 12.97, lng: 77.59, radius: 5 },
      })

      const calledUrl = mockFetch.mock.calls[0][0]
      expect(calledUrl).toContain('/hazards?lat=12.97&lng=77.59&radius=5')
    })

    it('handles FormData requests without overriding multipart Content-Type header', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({ uploaded: true }),
      })
      globalThis.fetch = mockFetch

      const formData = new FormData()
      formData.append('title', 'Road hazard')

      await apiClient.post('/hazards/upload', formData)

      const [, init] = mockFetch.mock.calls[0]
      expect(init.body).toBe(formData)
      // Must not manually specify application/json or multipart/form-data so browser calculates boundary
      expect(init.headers['Content-Type']).toBeUndefined()
    })
  })

  describe('5. Error Handling & Validation', () => {
    it('formats FastAPI Pydantic validation array into clean messages', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 422,
        statusText: 'Unprocessable Entity',
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({
          detail: [
            { loc: ['body', 'email'], msg: 'Valid email is required' },
            { loc: ['body', 'password'], msg: 'Password must have 8+ characters' },
          ],
        }),
      })

      try {
        await apiClient.post('/auth/register', {})
        expect.unreachable('Should have thrown an error')
      } catch (err) {
        expect(err).toBeInstanceOf(ApiClientError)
        expect(err.status).toBe(422)
        expect(err.message).toBe('Valid email is required, Password must have 8+ characters')
        expect(err.details).toHaveLength(2)
      }
    })

    it('handles standard HTTP status codes (400, 403, 404, 409, 429, 500)', async () => {
      const testCases = [
        { status: 400, expected: 'Bad request. Please verify your inputs.' },
        { status: 403, expected: 'You do not have permission to perform this action.' },
        { status: 404, expected: 'The requested resource was not found.' },
        { status: 409, expected: 'Conflict: The resource already exists or is locked.' },
        { status: 429, expected: 'Too many requests. Please slow down and try again later.' },
        { status: 500, expected: 'An unexpected server error occurred. Please try again later.' },
      ]

      for (const tc of testCases) {
        globalThis.fetch = vi.fn().mockResolvedValue({
          ok: false,
          status: tc.status,
          statusText: 'Error',
          headers: new Headers({ 'content-type': 'application/json' }),
          json: async () => ({}),
        })

        await expect(apiClient.get(`/test-${tc.status}`)).rejects.toMatchObject({
          status: tc.status,
          message: tc.expected,
        })
      }
    })

    it('handles non-JSON or HTML 502/504 proxy responses safely without crashing', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 502,
        statusText: 'Bad Gateway',
        headers: new Headers({ 'content-type': 'text/html' }),
        text: async () => '<html><body>502 Bad Gateway Nginx</body></html>',
      })

      try {
        await apiClient.get('/api/endpoint')
        expect.unreachable('Should have thrown')
      } catch (err) {
        expect(err.status).toBe(502)
        expect(err.message).toContain('502')
        expect(err.message).not.toContain('<html>') // Stack/HTML hidden
      }
    })

    it('handles network failure (TypeError: Failed to fetch) with structured error', async () => {
      globalThis.fetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'))

      try {
        await apiClient.get('/unreachable-network')
        expect.unreachable('Should have thrown')
      } catch (err) {
        expect(err).toBeInstanceOf(ApiClientError)
        expect(err.isNetworkError).toBe(true)
        expect(err.status).toBe(0)
        expect(err.message).toContain('Unable to connect to the server')
      }
    })

    it('handles request timeout and throws 408 ApiClientError', async () => {
      // Mock fetch that hangs until signal is aborted
      globalThis.fetch = vi.fn().mockImplementation((_url, init) => {
        return new Promise((_, reject) => {
          if (init?.signal) {
            init.signal.addEventListener('abort', () => {
              const abortErr = new Error('The user aborted a request.')
              abortErr.name = 'AbortError'
              reject(abortErr)
            })
          }
        })
      })

      // Short 50ms timeout for test
      const promise = apiClient.get('/slow-endpoint', { timeout: 50 })
      await expect(promise).rejects.toMatchObject({
        status: 408,
        isTimeout: true,
        message: 'Request timed out. Please check your connection and retry.',
      })
    })

    it('supports request cancellation via caller AbortController', async () => {
      const controller = new AbortController()

      globalThis.fetch = vi.fn().mockImplementation((_url, init) => {
        return new Promise((_, reject) => {
          init.signal.addEventListener('abort', () => {
            const abortErr = new Error('The operation was aborted.')
            abortErr.name = 'AbortError'
            reject(abortErr)
          })
        })
      })

      const requestPromise = apiClient.get('/cancellable', { signal: controller.signal })
      // Abort immediately
      controller.abort()

      await expect(requestPromise).rejects.toMatchObject({
        name: 'AbortError',
        isAborted: true,
        message: 'Request was cancelled.',
      })
    })
  })

  describe('6. Existing Service Integration & Data Mappers', () => {
    beforeEach(() => {
      setUseMock(false)
    })

    afterEach(() => {
      setUseMock(true)
    })

    it('maps backend ContactResponse to frontend contact shape', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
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

    it('correctly maps GeoJSON [lng, lat] to [lat, lng] and severity integers in hazardService', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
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
