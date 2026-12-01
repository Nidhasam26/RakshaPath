import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { AuthProvider } from '../context/AuthContext.jsx'
import authService from '../services/authService'
import { clearAuthToken } from '../services/apiClient'
import { setUseMock } from '../config/apiConfig'
import App from '../App'

const originalFetch = globalThis.fetch

function buildJwt(payload) {
  const header = btoa(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
  const body = btoa(JSON.stringify(payload)).replace(/=/g, '')
  return `${header}.${body}.mock-sig`
}

describe('Police Portal Authentication & Access Suite', () => {
  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
    clearAuthToken()
    authService.clearSession()
    setUseMock(false)
    vi.restoreAllMocks()
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
    localStorage.clear()
    sessionStorage.clear()
    clearAuthToken()
    setUseMock(true)
    vi.restoreAllMocks()
  })

  it('renders clearly visible Police Portal options on the login screen', () => {
    render(
      <MemoryRouter initialEntries={['/login']}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>
    )

    // Option 1: Top portal tab
    const policeTabs = screen.getAllByRole('tab', { name: /police portal/i })
    expect(policeTabs.length).toBeGreaterThan(0)

    // Option 2: Footer link
    const policeButtons = screen.getAllByRole('button', { name: /police portal/i })
    expect(policeButtons.length).toBeGreaterThan(0)
  })

  it('clicking Police Portal switches view and pre-fills police demo credentials into existing form', () => {
    render(
      <MemoryRouter initialEntries={['/login']}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>
    )

    const policeTab = screen.getAllByRole('tab', { name: /police portal/i })[0]
    fireEvent.click(policeTab)

    // Header updates to Police operations portal
    expect(screen.getByText(/police operations portal/i)).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: /police & operator login/i })).toBeInTheDocument()

    // Form inputs exist and contain police demo credentials
    const emailInput = screen.getByLabelText(/email address/i)
    const passwordInput = screen.getByLabelText(/^password$/i)
    expect(emailInput).toHaveValue('police.demo@rakshapath.local')
    expect(passwordInput).toHaveValue('DemoPolicePassword123!')

    // Existing submit button remains functional
    expect(screen.getByRole('button', { name: /continue/i })).toBeInTheDocument()
  })

  it('navigating with ?portal=police directly opens the Police Portal login form', () => {
    render(
      <MemoryRouter initialEntries={['/login?portal=police']}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>
    )

    expect(screen.getByText(/police operations portal/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/email address/i)).toHaveValue('police.demo@rakshapath.local')
    expect(screen.getByLabelText(/^password$/i)).toHaveValue('DemoPolicePassword123!')
  })

  it('authenticates police credentials against FastAPI endpoint and redirects to /police', async () => {
    const policeJwt = buildJwt({
      sub: '77777777-7777-7777-7777-777777777777',
      role: 'police',
      name: 'Inspector Sharma (Demo)',
      exp: Math.floor(Date.now() / 1000) + 3600,
    })

    let capturedLoginBody = null
    globalThis.fetch = vi.fn().mockImplementation((url, init) => {
      if (String(url).endsWith('/auth/login')) {
        capturedLoginBody = JSON.parse(init.body)
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: async () => ({
            access_token: policeJwt,
            token_type: 'bearer',
            user: {
              id: '77777777-7777-7777-7777-777777777777',
              name: 'Inspector Sharma (Demo)',
              email: 'police.demo@rakshapath.local',
              role: 'police',
              badge_number: 'KA-POL-DEMO01',
              station: 'Ashok Nagar Central Police Station',
              is_active: true,
            },
          }),
        })
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ([]),
      })
    })

    render(
      <MemoryRouter initialEntries={['/login?portal=police']}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>
    )

    // Click continue to authenticate
    fireEvent.click(screen.getByRole('button', { name: /continue/i }))

    // Submits exact demo credentials to POST /auth/login
    await waitFor(() => {
      expect(capturedLoginBody).toEqual({
        identifier: 'police.demo@rakshapath.local',
        password: 'DemoPolicePassword123!',
      })
    })

    // Arrives on Police Dashboard (/police)
    await waitFor(() => {
      expect(
        screen.getByRole('link', { name: /(?:live incidents|police dashboard)/i, current: 'page' })
      ).toBeInTheDocument()
    })
  })

  it('authenticates Traveller credentials and redirects to /dashboard', async () => {
    const travellerJwt = buildJwt({
      sub: '11111111-1111-1111-1111-111111111111',
      role: 'user',
      name: 'Priya Sharma (Demo)',
      exp: Math.floor(Date.now() / 1000) + 3600,
    })

    globalThis.fetch = vi.fn().mockImplementation((url) => {
      if (String(url).endsWith('/auth/login')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: async () => ({
            access_token: travellerJwt,
            token_type: 'bearer',
            user: {
              id: '11111111-1111-1111-1111-111111111111',
              name: 'Priya Sharma (Demo)',
              email: 'traveller.demo@rakshapath.local',
              role: 'user',
              is_active: true,
            },
          }),
        })
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ([]),
      })
    })

    render(
      <MemoryRouter initialEntries={['/login']}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>
    )

    fireEvent.change(screen.getByLabelText(/email address/i), {
      target: { value: 'traveller.demo@rakshapath.local' },
    })
    fireEvent.change(screen.getByLabelText(/^password$/i), {
      target: { value: 'DemoTravellerPassword123!' },
    })
    fireEvent.click(screen.getByRole('button', { name: /continue/i }))

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /good to see you, priya/i })).toBeInTheDocument()
    })
  })

  it('authenticates Family Guardian credentials and redirects to /family', async () => {
    const familyJwt = buildJwt({
      sub: '22222222-2222-2222-2222-222222222222',
      role: 'family',
      name: 'Rohan Sharma (Demo)',
      exp: Math.floor(Date.now() / 1000) + 3600,
    })

    globalThis.fetch = vi.fn().mockImplementation((url) => {
      if (String(url).endsWith('/auth/login')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: async () => ({
            access_token: familyJwt,
            token_type: 'bearer',
            user: {
              id: '22222222-2222-2222-2222-222222222222',
              name: 'Rohan Sharma (Demo)',
              email: 'family.demo@rakshapath.local',
              role: 'family',
              is_active: true,
            },
          }),
        })
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ([]),
      })
    })

    render(
      <MemoryRouter initialEntries={['/login']}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>
    )

    fireEvent.change(screen.getByLabelText(/email address/i), {
      target: { value: 'family.demo@rakshapath.local' },
    })
    fireEvent.change(screen.getByLabelText(/^password$/i), {
      target: { value: 'DemoFamilyPassword123!' },
    })
    fireEvent.click(screen.getByRole('button', { name: /continue/i }))

    await waitFor(() => {
      expect(
        screen.getByRole('link', { name: /shared trips/i, current: 'page' })
      ).toBeInTheDocument()
    })
  })

  it('public registration does not contain Police option', () => {
    render(
      <MemoryRouter initialEntries={['/register']}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>
    )

    // Police must NOT be available as a registered account type
    expect(screen.queryByRole('option', { name: /police/i })).not.toBeInTheDocument()
    // Visible link directing law enforcement to Police Portal instead
    expect(screen.getByRole('link', { name: /police portal/i })).toBeInTheDocument()
  })
})
