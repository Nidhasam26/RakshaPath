import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import App from '../App'
import { AuthProvider } from '../context/AuthContext.jsx'
import { setUseMock } from '../config/apiConfig'
import { setAuthToken, clearAuthToken } from '../services/apiClient'
import authService from '../services/authService'
import { sirenPlayer } from '../utils/sirenAudio'

function buildJwt(payloadObj) {
  const header = btoa(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
  const payload = btoa(JSON.stringify(payloadObj))
  return `${header}.${payload}.signature`
}

describe('SOS Emergency System — Live Production Mode Integration Suite', () => {
  const originalFetch = globalThis.fetch
  const originalWebSocket = globalThis.WebSocket

  const travellerId = '11111111-2222-3333-4444-555555555555'
  const policeId = '99999999-8888-7777-6666-555555555555'

  function seedLiveSession(userObj) {
    const token = buildJwt({
      sub: userObj.id,
      role: userObj.backendRole || 'user',
      exp: Math.floor(Date.now() / 1000) + 3600,
    })
    setAuthToken(token)
    authService.setCurrentUser(userObj)
    return token
  }

  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
    clearAuthToken()
    sirenPlayer.stop()
    setUseMock(false)
    delete window.__TEST_ENABLE_ME_PROBE__
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
    globalThis.WebSocket = originalWebSocket
    sirenPlayer.stop()
    clearAuthToken()
    localStorage.clear()
    sessionStorage.clear()
    setUseMock(true)
    vi.restoreAllMocks()
  })

  it('activates live SOS with real GPS coordinates + accuracy, displays backend SOS UUID & Police Incident ID, links authenticated contacts, and supports cancellation', async () => {
    const token = seedLiveSession({
      id: travellerId,
      name: 'Kavya Menon',
      email: 'kavya@rakshapath.org',
      phone: '9876543210',
      role: 'Traveller',
      backendRole: 'user',
    })

    vi.stubGlobal('navigator', {
      ...navigator,
      onLine: true,
      geolocation: {
        getCurrentPosition: vi.fn((success) => {
          success({
            coords: { latitude: 12.9716, longitude: 77.5946, accuracy: 12.4 },
            timestamp: Date.now(),
          })
        }),
      },
    })

    const sosId = 'aaaa1111-bbbb-2222-cccc-333333333333'
    const incId = 'dddd4444-eeee-5555-ffff-666666666666'
    let capturedSosPost = null
    let capturedSosHeaders = null
    let sosRecord = null

    globalThis.fetch = vi.fn().mockImplementation((url, init = {}) => {
      const urlStr = String(url)
      if (urlStr.endsWith('/contacts')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: async () => [
            {
              id: 'c-1',
              user_id: travellerId,
              name: 'Nikhil Menon',
              phone: '+91 98111 22333',
              type: 'family',
              relationship: 'Brother',
              created_at: '2026-11-27T10:00:00Z',
            },
          ],
        })
      }

      if (urlStr.endsWith('/sos') && (init.method || 'GET') === 'GET') {
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: async () => (sosRecord ? [sosRecord] : []),
        })
      }

      if (urlStr.endsWith('/sos') && init.method === 'POST') {
        capturedSosPost = JSON.parse(init.body)
        capturedSosHeaders = init.headers
        sosRecord = {
          id: sosId,
          user_id: travellerId,
          trip_id: null,
          lat: capturedSosPost.lat,
          lng: capturedSosPost.lng,
          location_available: true,
          location_source: 'gps',
          channel: 'online',
          status: 'queued',
          failure_reason: 'Twilio is not configured; SMS dispatch queued',
          twilio_message_sid: null,
          contacts_notified_count: 0,
          queued_contacts_count: 1,
          created_at: '2026-11-27T13:30:00Z',
          cancelled_at: null,
          closed_at: null,
          note: capturedSosPost.note,
          idempotency_key: capturedSosPost.idempotency_key,
          police_incident_id: incId,
          police_incident_number: 'POL-SOS-20261127-AB12CD',
        }
        return Promise.resolve({
          ok: true,
          status: 201,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: async () => sosRecord,
        })
      }

      if (urlStr.endsWith(`/sos/${sosId}/cancel`) && init.method === 'POST') {
        sosRecord = {
          ...sosRecord,
          status: 'cancelled',
          cancelled_at: '2026-11-27T13:31:00Z',
        }
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: async () => sosRecord,
        })
      }

      return Promise.resolve({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => [],
      })
    })

    render(
      <MemoryRouter initialEntries={['/sos']}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>
    )

    // Loaded 1 authenticated contact from GET /contacts
    await waitFor(() => {
      expect(screen.getByText(/1 emergency contact currently configured/i)).toBeInTheDocument()
    })

    // Trigger SOS with 2-step immediate confirmation guard
    fireEvent.click(screen.getByRole('button', { name: /start emergency sos countdown/i }))
    fireEvent.click(screen.getByRole('button', { name: /skip countdown demo shortcut/i }))
    fireEvent.click(screen.getByRole('button', { name: /dispatch now \(demo\)/i }))

    // Verify backend SOS UUID, Police Incident Number, and honest Queued status (never claiming 'Delivered')
    expect(await screen.findByTestId('backend-sos-id')).toHaveTextContent(sosId)
    expect(screen.getByTestId('police-incident-number')).toHaveTextContent('POL-SOS-20261127-AB12CD')
    expect(screen.getAllByText(/twilio is not configured; sms dispatch queued/i).length).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByText(/12.9716° n, 77.5946° e/i)[0]).toBeInTheDocument()
    expect(screen.getByText(/accuracy: ±12 meters/i)).toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/\bDelivered\b/i)

    expect(capturedSosHeaders.Authorization).toBe(`Bearer ${token}`)
    expect(capturedSosHeaders['X-Idempotency-Key']).toMatch(/^sos-/)
    expect(capturedSosPost).toMatchObject({
      lat: 12.9716,
      lng: 77.5946,
      accuracy_m: 12,
      channel: 'online',
      idempotency_key: capturedSosHeaders['X-Idempotency-Key'],
    })

    // Cancel active SOS -> hits POST /sos/{id}/cancel
    fireEvent.click(screen.getByRole('button', { name: /cancel active sos/i }))
    await waitFor(() => {
      expect(screen.getByText(/sos alert cancelled on backend/i)).toBeInTheDocument()
    })
  })

  it('handles GPS permission denial / missing coordinates honestly without inventing coordinates', async () => {
    seedLiveSession({
      id: travellerId,
      name: 'Kavya Menon',
      email: 'kavya@rakshapath.org',
      role: 'Traveller',
      backendRole: 'user',
    })

    vi.stubGlobal('navigator', {
      ...navigator,
      onLine: true,
      geolocation: {
        getCurrentPosition: vi.fn((_success, error) => {
          error({ code: 1, PERMISSION_DENIED: 1, message: 'Permission denied' })
        }),
      },
    })

    let capturedPayload = null
    globalThis.fetch = vi.fn().mockImplementation((url, init = {}) => {
      const urlStr = String(url)
      if (urlStr.endsWith('/sos') && init.method === 'POST') {
        capturedPayload = JSON.parse(init.body)
        return Promise.resolve({
          ok: true,
          status: 201,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: async () => ({
            id: 'eeee1111-2222-3333-4444-555555555555',
            user_id: travellerId,
            lat: 0,
            lng: 0,
            location_available: false,
            location_source: 'unavailable',
            channel: 'online',
            status: 'queued',
            failure_reason: 'Twilio is not configured; SMS dispatch queued',
            contacts_notified_count: 0,
            queued_contacts_count: 0,
            created_at: '2026-11-27T13:35:00Z',
            note: '[Location unavailable] Emergency SOS activated via RakshaPath Web',
            idempotency_key: capturedPayload.idempotency_key,
            police_incident_id: 'ffff1111-2222-3333-4444-555555555555',
            police_incident_number: 'POL-SOS-20261127-NOGPS1',
          }),
        })
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => [],
      })
    })

    render(
      <MemoryRouter initialEntries={['/sos']}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>
    )

    fireEvent.click(screen.getByRole('button', { name: /start emergency sos countdown/i }))
    fireEvent.click(screen.getByRole('button', { name: /skip countdown demo shortcut/i }))
    fireEvent.click(screen.getByRole('button', { name: /dispatch now \(demo\)/i }))

    expect(await screen.findByTestId('backend-sos-id')).toHaveTextContent('eeee1111-2222-3333-4444-555555555555')
    expect(capturedPayload.lat).toBeNull()
    expect(capturedPayload.lng).toBeNull()
    expect(screen.getAllByText(/location unavailable \(no gps coordinates attached\)/i)[0]).toBeInTheDocument()
    expect(screen.getAllByText(/location permission was denied/i).length).toBeGreaterThanOrEqual(1)
  })

  it('handles network failure during SOS activation, prevents duplicate submissions, and retries safely with identical idempotency key', async () => {
    seedLiveSession({
      id: travellerId,
      name: 'Kavya Menon',
      email: 'kavya@rakshapath.org',
      role: 'Traveller',
      backendRole: 'user',
    })

    vi.stubGlobal('navigator', {
      ...navigator,
      onLine: true,
      geolocation: {
        getCurrentPosition: vi.fn((success) => {
          success({ coords: { latitude: 12.95, longitude: 77.62, accuracy: 20 }, timestamp: Date.now() })
        }),
      },
    })

    const sosSubmissions = []
    let failNext = true

    globalThis.fetch = vi.fn().mockImplementation((url, init = {}) => {
      const urlStr = String(url)
      if (urlStr.endsWith('/sos') && init.method === 'POST') {
        const body = JSON.parse(init.body)
        sosSubmissions.push(body)
        if (failNext) {
          failNext = false
          return Promise.reject(new TypeError('Failed to fetch'))
        }
        return Promise.resolve({
          ok: true,
          status: 201,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: async () => ({
            id: '77771111-2222-3333-4444-555555555555',
            user_id: travellerId,
            lat: 12.95,
            lng: 77.62,
            location_available: true,
            location_source: 'gps',
            channel: 'online',
            status: 'sent',
            contacts_notified_count: 2,
            queued_contacts_count: 0,
            created_at: '2026-11-27T13:40:00Z',
            idempotency_key: body.idempotency_key,
            police_incident_id: '88881111-2222-3333-4444-555555555555',
            police_incident_number: 'POL-SOS-20261127-RETRY1',
          }),
        })
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => [],
      })
    })

    render(
      <MemoryRouter initialEntries={['/sos']}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>
    )

    fireEvent.click(screen.getByRole('button', { name: /start emergency sos countdown/i }))
    fireEvent.click(screen.getByRole('button', { name: /skip countdown demo shortcut/i }))
    const dispatchBtn = screen.getByRole('button', { name: /dispatch now \(demo\)/i })
    // Rapid double-click must only submit once due to submission lock
    fireEvent.click(dispatchBtn)
    fireEvent.click(dispatchBtn)

    expect(await screen.findByText(/queued for retry \(network error\)/i)).toBeInTheDocument()
    expect(sosSubmissions).toHaveLength(1)

    // Retry transmission -> reuses exact same idempotency_key -> succeeds and reaches Sent (simulated)
    fireEvent.click(screen.getByRole('button', { name: /retry transmission/i }))
    expect(await screen.findByTestId('backend-sos-id')).toHaveTextContent('77771111-2222-3333-4444-555555555555')
    expect(screen.getByText(/status: sent \(simulated\)/i)).toBeInTheDocument()
    expect(sosSubmissions).toHaveLength(2)
    expect(sosSubmissions[0].idempotency_key).toBe(sosSubmissions[1].idempotency_key)
  })

  it('displays real backend SOS incidents on PoliceDashboard, processes WebSocket incident_created & incident_updated events, updates status via PATCH, and blocks unauthorized Traveller role', async () => {
    // 1. Unauthorized Traveller attempting to open /police is blocked and redirected to /dashboard
    seedLiveSession({
      id: travellerId,
      name: 'Kavya Menon',
      email: 'kavya@rakshapath.org',
      role: 'Traveller',
      backendRole: 'user',
    })

    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'application/json' }),
      json: async () => [],
    })

    const { unmount } = render(
      <MemoryRouter initialEntries={['/police']}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>
    )

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/restricted to Police accounts/i)
    })
    unmount()

    // 2. Authorized Police Operator opens /police, receives live incidents + WebSocket stream, and updates status
    const policeToken = seedLiveSession({
      id: policeId,
      name: 'Inspector Arjun',
      email: 'arjun@police.gov.in',
      role: 'Police',
      backendRole: 'police',
    })

    let wsInstance = null
    globalThis.WebSocket = class MockWebSocket {
      static OPEN = 1
      constructor(url) {
        this.url = url
        this.readyState = 1
        wsInstance = this
        setTimeout(() => this.onopen?.(), 0)
      }
      send() {}
      close() {}
    }

    let patchedStatusBody = null
    let patchedAuthHeader = null

    globalThis.fetch = vi.fn().mockImplementation((url, init = {}) => {
      const urlStr = String(url)
      if (urlStr.includes('/police/incidents') && (init.method || 'GET') === 'GET') {
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: async () => [
            {
              id: 'inc-live-1',
              sos_id: 'sos-live-1',
              user_id: travellerId,
              incident_number: 'POL-SOS-20261127-LIVE01',
              lat: 12.9716,
              lng: 77.5946,
              severity: 'critical',
              status: 'new',
              description: 'EMERGENCY SOS: User Kavya Menon (9876543210) triggered panic distress alert.',
              simulated: true,
              created_at: '2026-11-27T13:45:00Z',
              updated_at: '2026-11-27T13:45:00Z',
            },
          ],
        })
      }

      if (urlStr.endsWith('/police/incidents/inc-live-1/status') && init.method === 'PATCH') {
        patchedStatusBody = JSON.parse(init.body)
        patchedAuthHeader = init.headers?.Authorization
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: async () => ({
            id: 'inc-live-1',
            sos_id: 'sos-live-1',
            user_id: travellerId,
            incident_number: 'POL-SOS-20261127-LIVE01',
            lat: 12.9716,
            lng: 77.5946,
            severity: 'critical',
            status: 'acknowledged',
            acknowledged_at: '2026-11-27T13:46:00Z',
            acknowledged_by: 'Inspector Arjun',
            description: 'EMERGENCY SOS: User Kavya Menon (9876543210) triggered panic distress alert.',
            simulated: true,
            created_at: '2026-11-27T13:45:00Z',
            updated_at: '2026-11-27T13:46:00Z',
          }),
        })
      }

      return Promise.resolve({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => [],
      })
    })

    render(
      <MemoryRouter initialEntries={['/police']}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>
    )

    // Real backend incident rendered (and hardcoded demoPoliceAlerts are NOT shown!)
    expect((await screen.findAllByText(/POL-SOS-20261127-LIVE01/i)).length).toBeGreaterThanOrEqual(1)
    expect(screen.queryByText(/INC-1042/i)).not.toBeInTheDocument()

    // Acknowledge via PATCH /police/incidents/inc-live-1/status
    fireEvent.click(screen.getByRole('button', { name: /^acknowledge$/i }))
    await waitFor(() => {
      expect(patchedStatusBody).toEqual({ status: 'acknowledged', dispatched_unit: null })
    })
    expect(patchedAuthHeader).toBe(`Bearer ${policeToken}`)

    // Push a live WebSocket incident_created event + incident_updated cancellation event
    expect(wsInstance).not.toBeNull()
    wsInstance.onmessage?.({
      data: JSON.stringify({
        event: 'incident_created',
        data: {
          id: 'inc-live-2',
          sos_id: 'sos-live-2',
          incident_number: 'POL-SOS-20261127-WSNEW2',
          lat: 0,
          lng: 0,
          location_available: false,
          severity: 'critical',
          status: 'new',
          description: 'EMERGENCY SOS: Location: Unavailable',
          simulated: true,
          created_at: '2026-11-27T13:47:00Z',
        },
      }),
    })

    expect((await screen.findAllByText(/POL-SOS-20261127-WSNEW2/i)).length).toBeGreaterThanOrEqual(1)

    // Simulate WebSocket incident_updated when traveller cancels SOS
    wsInstance.onmessage?.({
      data: JSON.stringify({
        event: 'incident_updated',
        data: {
          id: 'inc-live-2',
          sos_id: 'sos-live-2',
          incident_number: 'POL-SOS-20261127-WSNEW2',
          status: 'resolved',
          cancelled: true,
          updated_at: '2026-11-27T13:48:00Z',
        },
      }),
    })

    // Select WSNEW2 row and verify Resolved status + Location unavailable
    fireEvent.click(screen.getAllByText(/POL-SOS-20261127-WSNEW2/i)[0])
    await waitFor(() => {
      expect(screen.getAllByText(/location unavailable \(gps not provided\)/i).length).toBeGreaterThanOrEqual(1)
      expect(screen.getByText(/sos cancelled by traveller/i)).toBeInTheDocument()
    })
  })
})
