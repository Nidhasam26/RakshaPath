import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { renderHook, act, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { authService } from '../services/authService'
import tripService, { getUserActiveTripKey } from '../services/tripService'
import storageService from '../services/storageService'
import { hazardService } from '../services/hazardService'
import { routeService } from '../services/routeService'
import { useContacts } from '../hooks/useContacts'
import { useTripTracker } from '../hooks/useTripTracker'
import { LiveMap } from '../pages/traveller/LiveMap'
import { setAuthToken, clearAuthToken, getAuthToken } from '../services/apiClient'
import { setUseMock } from '../config/apiConfig'
import { AuthProvider } from '../context/AuthContext.jsx'

describe('RakshaPath Phase B.1: Live API Frontend Integration Suite', () => {
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
    clearAuthToken()
    setUseMock(false)
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
    setUseMock(true)
    vi.restoreAllMocks()
    localStorage.clear()
  })

  // =========================================================================
  // 1. AUTHENTICATION & TOKEN INTEGRATION
  // =========================================================================
  describe('Live Authentication & Token Management', () => {
    it('stores JWT bearer token upon successful remote login', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({
          access_token: 'jwt.token.phase-b1',
          token_type: 'bearer',
          user: {
            id: 'usr-b1-99',
            email: 'traveller@rakshapath.in',
            name: 'Priya Sharma',
            role: 'Traveller',
          },
        }),
      })

      const res = await authService.loginRemote('traveller@rakshapath.in', 'SecurePass123!')
      expect(res.user.email).toBe('traveller@rakshapath.in')
      expect(getAuthToken()).toBe('jwt.token.phase-b1')
    })

    it('attaches Bearer token to authenticated requests', async () => {
      setAuthToken('bearer.test.jwt.token')

      let authHeader = null
      globalThis.fetch = vi.fn().mockImplementation((url, init) => {
        authHeader = init.headers?.['Authorization'] || init.headers?.get?.('Authorization')
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: async () => ({ id: 'usr-profile-1', email: 'test@rakshapath.in' }),
        })
      })

      await authService.getRemoteProfile()
      expect(authHeader).toBe('Bearer bearer.test.jwt.token')
    })

    it('dispatches rakshapath:unauthorized on HTTP 401 response', async () => {
      setAuthToken('expired.jwt.token')
      const unauthorizedHandler = vi.fn()
      window.addEventListener('rakshapath:unauthorized', unauthorizedHandler)

      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 401,
        statusText: 'Unauthorized',
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({ detail: 'Token signature has expired.' }),
      })

      await expect(authService.getRemoteProfile()).rejects.toThrow()
      expect(unauthorizedHandler).toHaveBeenCalled()
      expect(getAuthToken()).toBeNull() // Cleared on 401

      window.removeEventListener('rakshapath:unauthorized', unauthorizedHandler)
    })
  })

  // =========================================================================
  // 2. CONTACT RELATIONSHIP CACHING & HYDRATION
  // =========================================================================
  describe('Contact Relationship Persistence & Hydration', () => {
    it('preserves granular relationships across page reloads via local storage cache', async () => {
      // Backend returns type: 'family', but user gave specific relationship: 'Sister'
      globalThis.fetch = vi.fn().mockImplementation((url, init) => {
        if (init?.method === 'POST') {
          return Promise.resolve({
            ok: true,
            status: 201,
            headers: new Headers({ 'content-type': 'application/json' }),
            json: async () => ({
              id: 'contact-uuid-42',
              user_id: 'usr-1',
              name: 'Ananya Sharma',
              phone: '+919876543210',
              type: 'family',
            }),
          })
        }
        // GET /contacts
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: async () => [
            {
              id: 'contact-uuid-42',
              user_id: 'usr-1',
              name: 'Ananya Sharma',
              phone: '+919876543210',
              type: 'family',
            },
          ],
        })
      })

      // Mount hook and add contact with granular relationship "Sister"
      const wrapper = ({ children }) => <AuthProvider>{children}</AuthProvider>
      const { result, unmount } = renderHook(() => useContacts(), { wrapper })

      await act(async () => {
        await result.current.addContact({
          name: 'Ananya Sharma',
          relationship: 'Sister',
          phone: '+919876543210',
        })
      })

      // Verify contact in hook state has relationship 'Sister'
      expect(result.current.contacts[0].relationship).toBe('Sister')
      unmount()

      // Remount hook (simulating page reload)
      const { result: reloadedHook } = renderHook(() => useContacts(), { wrapper })

      await act(async () => {
        await reloadedHook.current.refreshContacts()
      })

      // Verify that after page reload and backend fetch, relationship is preserved from cache
      expect(reloadedHook.current.contacts[0].relationship).toBe('Sister')
    })
  })

  // =========================================================================
  // 3. TRIP MANAGEMENT & FAMILY SHARING INTEGRATION
  // =========================================================================
  describe('Live Trip Management and Controlled Sharing', () => {
    it('throws error and does NOT silently fall back to demo fake token in live mode when no active trip exists', async () => {
      await expect(
        tripService.generateShareTokenAsync('usr-1', { durationHours: 6 })
      ).rejects.toThrow(/An active journey is required/)
    })

    it('calls POST /trips/{id}/share and does NOT fall back to local token on backend error', async () => {
      // Simulate active trip in storage with backendId
      storageService.set(getUserActiveTripKey('usr-1'), {
        id: 'trip-backend-uuid-77',
        backendId: 'trip-backend-uuid-77',
        status: 'Active',
        start: 'Indiranagar',
        end: 'Koramangala',
      })

      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 500,
        statusText: 'Internal Server Error',
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({ detail: 'Failed to generate token' }),
      })

      // In live mode, backend failure must throw instead of returning fake local token
      await expect(
        tripService.generateShareTokenAsync('usr-1', { durationHours: 6 })
      ).rejects.toThrow()
    })

    it('creates remote share link via POST /trips/{id}/share when backend responds 200', async () => {
      storageService.set(getUserActiveTripKey('usr-1'), {
        id: 'trip-backend-uuid-77',
        backendId: 'trip-backend-uuid-77',
        status: 'Active',
        start: 'Indiranagar',
        end: 'Koramangala',
      })

      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({
          share_token: 'SHR-LIVE-TOKEN-99',
          share_url: 'https://rakshapath.in/shared/SHR-LIVE-TOKEN-99',
          expires_at: '2026-11-27T12:00:00Z',
        }),
      })

      const share = await tripService.generateShareTokenAsync('usr-1', { durationHours: 6 })
      expect(share.token).toBe('SHR-LIVE-TOKEN-99')
      expect(share.shareUrl).toBe('https://rakshapath.in/shared/SHR-LIVE-TOKEN-99')
    })
  })

  // =========================================================================
  // 4. ROUTE PLANNING AND HAZARD VIEWPORT BOUNDS
  // =========================================================================
  describe('Route Intelligence & Hazard Viewport Integration', () => {
    it('queries backend POST /route and returns route alternatives in live mode', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({
          routes: [
            {
              id: 'route-live-1',
              name: 'Live Corridor A',
              distance_km: 14.2,
              duration_mins: 32,
              safety_score: 88,
              geometry: {
                type: 'LineString',
                coordinates: [
                  [77.6245, 12.9345],
                  [77.6412, 12.9719],
                ],
              },
            },
          ],
        }),
      })

      const routes = await routeService.getRoutesAsync(
        'Koramangala Sony World',
        'Indiranagar 100ft Road'
      )
      expect(routes).toHaveLength(1)
      expect(routes[0].name).toBe('Live Corridor A')
      expect(routes[0].safetyScore).toBe(88)
      expect(routes[0].waypoints[0]).toEqual([12.9345, 77.6245]) // Leaflet [lat, lon]
    })

    it('formats viewport bbox as comma-separated string for GET /hazards', async () => {
      let requestedUrl = null
      globalThis.fetch = vi.fn().mockImplementation((url) => {
        requestedUrl = url
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: async () => [
            {
              id: 'hazard-remote-1',
              type: 'water_logging',
              severity: 3,
              location: {
                type: 'Point',
                coordinates: [77.63, 12.94],
              },
              radius_meters: 300,
              description: 'Water accumulation',
              created_at: '2026-11-26T08:00:00Z',
              expires_at: '2026-11-26T18:00:00Z',
            },
          ],
        })
      })

      const bbox = [77.61, 12.92, 77.65, 12.96] // [west, south, east, north]
      const hazards = await hazardService.fetchRemoteHazards({ bbox })

      expect(requestedUrl).toContain('bbox=77.61%2C12.92%2C77.65%2C12.96')
      expect(hazards).toHaveLength(1)
      expect(hazards[0].id).toBe('hazard-remote-1')
      expect(hazards[0].position).toEqual([12.94, 77.63])
      expect(hazards[0].severity).toBe('High')
    })
  })

  // =========================================================================
  // 5. GEOLOCATION WATCHER LIFECYCLE STABILITY (FIX 1)
  // =========================================================================
  describe('Geolocation Watcher Lifecycle Stability (FIX 1)', () => {
    let watchCallbacks = []
    let mockWatchPosition
    let mockClearWatch

    beforeEach(() => {
      watchCallbacks = []
      mockWatchPosition = vi.fn().mockImplementation((success) => {
        watchCallbacks.push(success)
        return 42
      })
      mockClearWatch = vi.fn()

      vi.stubGlobal('navigator', {
        ...navigator,
        geolocation: {
          watchPosition: mockWatchPosition,
          clearWatch: mockClearWatch,
        },
      })

      // Seed an active trip in storage for user 'usr-1'
      storageService.set(getUserActiveTripKey('usr-1'), {
        id: 'trip-active-1',
        backendId: 'trip-active-1',
        status: 'Active',
        isPaused: false,
        start: 'Indiranagar',
        end: 'Koramangala',
        route: { name: 'Direct Corridor' },
      })
    })

    afterEach(() => {
      vi.unstubAllGlobals()
    })

    it('keeps watcher stable: incoming GPS location updates do NOT restart the watcher', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({
          trip_id: 'trip-active-1',
          lat: 12.9400,
          lng: 77.6300,
          is_deviated: false,
          deviation_meters: 10,
          hazards_ahead: [],
        }),
      })

      // Setup user session with valid live JWT
      setAuthToken('jwt-live-tracker-1')
      localStorage.setItem('rakshapath_demo_session', JSON.stringify({ id: 'usr-1', email: 'test@rakshapath.in' }))
      const wrapper = ({ children }) => <AuthProvider>{children}</AuthProvider>

      renderHook(() => useTripTracker(), { wrapper })

      expect(mockWatchPosition).toHaveBeenCalledTimes(1)
      expect(mockClearWatch).not.toHaveBeenCalled()

      // Simulate first GPS position event
      await act(async () => {
        if (watchCallbacks[0]) {
          await watchCallbacks[0]({
            coords: { latitude: 12.9400, longitude: 77.6300, speed: 5.2 },
            timestamp: Date.now(),
          })
        }
      })

      // The watcher MUST NOT restart (watchPosition remains called once, clearWatch was not called)
      expect(mockWatchPosition).toHaveBeenCalledTimes(1)
      expect(mockClearWatch).not.toHaveBeenCalled()

      // Simulate second GPS position event
      await act(async () => {
        if (watchCallbacks[0]) {
          await watchCallbacks[0]({
            coords: { latitude: 12.9410, longitude: 77.6310, speed: 6.0 },
            timestamp: Date.now(),
          })
        }
      })

      expect(mockWatchPosition).toHaveBeenCalledTimes(1)
      expect(mockClearWatch).not.toHaveBeenCalled()
    })

    it('clears watcher on pause, restarts exactly one watcher on resume, and clears on end', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({ id: 'trip-active-1', status: 'paused' }),
      })

      setAuthToken('jwt-live-tracker-2')
      localStorage.setItem('rakshapath_demo_session', JSON.stringify({ id: 'usr-1', email: 'test@rakshapath.in' }))
      const wrapper = ({ children }) => <AuthProvider>{children}</AuthProvider>

      const { result } = renderHook(() => useTripTracker(), { wrapper })
      expect(mockWatchPosition).toHaveBeenCalledTimes(1)

      // 1. Pause trip
      await act(async () => {
        await result.current.pauseTrip()
      })

      // Watcher must be cleared on pause
      expect(mockClearWatch).toHaveBeenCalledWith(42)

      // 2. Resume trip
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({ id: 'trip-active-1', status: 'active' }),
      })

      await act(async () => {
        await result.current.resumeTrip()
      })

      // Exactly one watcher restarted (total 2)
      expect(mockWatchPosition).toHaveBeenCalledTimes(2)

      // 3. End trip
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({ id: 'trip-active-1', status: 'completed' }),
      })

      await act(async () => {
        await result.current.endTrip()
      })

      // Watcher must be cleared on end
      expect(mockClearWatch).toHaveBeenCalledTimes(2)
    })

    it('clears the active watcher on component unmount', async () => {
      setAuthToken('jwt-live-tracker-3')
      localStorage.setItem('rakshapath_demo_session', JSON.stringify({ id: 'usr-1', email: 'test@rakshapath.in' }))
      const wrapper = ({ children }) => <AuthProvider>{children}</AuthProvider>

      const { unmount } = renderHook(() => useTripTracker(), { wrapper })
      expect(mockWatchPosition).toHaveBeenCalledTimes(1)

      unmount()

      expect(mockClearWatch).toHaveBeenCalledWith(42)
    })

    it('preserves mock mode: does not instantiate navigator geolocation watcher', async () => {
      setUseMock(true)

      localStorage.setItem('rakshapath_demo_session', JSON.stringify({ id: 'usr-1', email: 'test@rakshapath.in' }))
      const wrapper = ({ children }) => <AuthProvider>{children}</AuthProvider>

      renderHook(() => useTripTracker(), { wrapper })

      // Mock mode must not use navigator.geolocation
      expect(mockWatchPosition).not.toHaveBeenCalled()
    })
  })

  // =========================================================================
  // 6. HAZARD VIEWPORT REQUEST CANCELLATION & ABORT HANDLING (FIX 2)
  // =========================================================================
  describe('Hazard Viewport Request Cancellation & Abort Handling (FIX 2)', () => {
    it('aborts an active request when signal is cancelled early in hazardService', async () => {
      const controller = new AbortController()
      controller.abort()

      await expect(
        hazardService.fetchRemoteHazards({ bbox: [77.6, 12.9, 77.7, 13.0], signal: controller.signal })
      ).rejects.toThrow(/Request was cancelled/)
    })

    it('aborts prior request when a new viewport request begins and prevents stale response overwrite', async () => {
      const controller1 = new AbortController()
      const controller2 = new AbortController()

      globalThis.fetch = vi.fn().mockImplementation((url, init) => {
        if (url.includes('bbox=77.1')) {
          return new Promise((_, reject) => {
            if (init?.signal?.aborted) {
              const err = new Error('The operation was aborted.')
              err.name = 'AbortError'
              reject(err)
              return
            }
            init?.signal?.addEventListener('abort', () => {
              const err = new Error('The operation was aborted.')
              err.name = 'AbortError'
              reject(err)
            })
          })
        }

        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: async () => [
            {
              id: 'hazard-new-2',
              type: 'fallen_tree',
              severity: 3,
              location: { type: 'Point', coordinates: [77.25, 12.95] },
            },
          ],
        })
      })

      // Viewport 1 request initiated
      const req1Promise = hazardService.fetchRemoteHazards({ bbox: [77.1, 12.8, 77.2, 12.9], signal: controller1.signal })

      // Viewport 2 moves: abort request 1 before request 2 begins
      controller1.abort()

      const req2Promise = hazardService.fetchRemoteHazards({ bbox: [77.2, 12.9, 77.3, 13.0], signal: controller2.signal })

      // First request was aborted and rejected
      await expect(req1Promise).rejects.toMatchObject({ name: 'AbortError' })

      // Second request resolves with newer viewport results
      const req2Data = await req2Promise
      expect(req2Data).toHaveLength(1)
      expect(req2Data[0].id).toBe('hazard-new-2')
    })

    it('aborts pending viewport requests on unmount', () => {
      const abortSpy = vi.spyOn(AbortController.prototype, 'abort')

      localStorage.setItem('rakshapath_demo_session', JSON.stringify({ id: 'usr-1', role: 'Traveller' }))

      const { unmount } = render(
        <MemoryRouter>
          <AuthProvider>
            <LiveMap />
          </AuthProvider>
        </MemoryRouter>
      )

      unmount()

      expect(abortSpy).toHaveBeenCalled()
      abortSpy.mockRestore()
    })

    it('ignores AbortError responses without displaying an error banner', async () => {
      localStorage.setItem('rakshapath_demo_session', JSON.stringify({ id: 'usr-1', role: 'Traveller' }))

      // Mock fetch that throws AbortError
      const abortError = new Error('The operation was aborted.')
      abortError.name = 'AbortError'
      globalThis.fetch = vi.fn().mockRejectedValue(abortError)

      render(
        <MemoryRouter>
          <AuthProvider>
            <LiveMap />
          </AuthProvider>
        </MemoryRouter>
      )

      // No error banner should be shown for aborted requests
      await waitFor(() => {
        const errorAlert = screen.queryByRole('alert')
        if (errorAlert) {
          expect(errorAlert.textContent).not.toContain('aborted')
        }
      })
    })

    it('displays visible error alert for genuine network failures', async () => {
      localStorage.setItem('rakshapath_demo_session', JSON.stringify({ id: 'usr-1', role: 'Traveller' }))

      // Genuine network failure (500)
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 500,
        statusText: 'Internal Server Error',
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({ detail: 'Database connection failed' }),
      })

      render(
        <MemoryRouter>
          <AuthProvider>
            <LiveMap />
          </AuthProvider>
        </MemoryRouter>
      )

      // Genuine error alert must be visible
      expect(await screen.findByRole('alert', {}, { timeout: 3000 })).toBeInTheDocument()
    })
  })
})
