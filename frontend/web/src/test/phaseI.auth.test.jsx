import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import App from '../App'
import { AuthProvider } from '../context/AuthContext.jsx'
import { setUseMock } from '../config/apiConfig'
import { getAuthToken, setAuthToken, clearAuthToken } from '../services/apiClient'
import authService, { mapBackendRole } from '../services/authService'
import { validateIndianMobile } from '../utils/validation'

function buildJwt(payloadObj) {
  const header = btoa(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
  const payload = btoa(JSON.stringify(payloadObj))
  return `${header}.${payload}.signature`
}

describe('Phase 1 Production Auth Verification: Live Mode Contracts & Security Guards', () => {
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
    clearAuthToken()
    setUseMock(false) // Enforce real live-API mode (mock auth disabled)
    delete window.__TEST_ENABLE_ME_PROBE__
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
    clearAuthToken()
    localStorage.clear()
    sessionStorage.clear()
    delete window.__TEST_ENABLE_ME_PROBE__
    setUseMock(true)
    vi.restoreAllMocks()
  })

  it('maps backend lowercase roles (user, police, operator, admin) to frontend ProtectedRoute roles', () => {
    expect(mapBackendRole('user')).toBe('Traveller')
    expect(mapBackendRole('')).toBe('Traveller')
    expect(mapBackendRole('family')).toBe('Family')
    expect(mapBackendRole('police')).toBe('Police')
    expect(mapBackendRole('operator')).toBe('Police')
    expect(mapBackendRole('admin')).toBe('Police')
  })

  it('validates registration inputs and submits live POST /auth/register, granting Traveller route access when backend returns role="user"', async () => {
    const validJwt = buildJwt({ sub: '44444444-4444-4444-4444-444444444444', role: 'user', exp: Math.floor(Date.now() / 1000) + 3600 })
    let capturedBody = null

    globalThis.fetch = vi.fn().mockImplementation((url, init) => {
      if (String(url).endsWith('/auth/register')) {
        capturedBody = JSON.parse(init.body)
        return Promise.resolve({
          ok: true,
          status: 201,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: async () => ({
            access_token: validJwt,
            token_type: 'bearer',
            user: {
              id: '44444444-4444-4444-4444-444444444444',
              name: 'Test Traveller',
              email: 'qa.traveller@rakshapath.org',
              phone: '9876543210',
              role: 'user',
              created_at: '2026-11-27T08:30:00Z',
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
      <MemoryRouter initialEntries={['/register']}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>
    )

    // Demo workspace role selector must NOT be shown in live API mode
    expect(screen.queryByLabelText(/workspace role/i)).not.toBeInTheDocument()

    // Phone field renders with expected attributes and order (Name -> Email -> Phone -> Password -> Confirm Password)
    const phoneInput = screen.getByLabelText(/phone number/i)
    expect(phoneInput).toBeInTheDocument()
    expect(phoneInput).toHaveAttribute('type', 'tel')
    expect(phoneInput).toHaveAttribute('inputmode', 'tel')
    expect(phoneInput).toHaveAttribute('autocomplete', 'tel')
    expect(phoneInput).toHaveAttribute('placeholder', 'Enter your phone number')

    const formInputs = Array.from(document.querySelectorAll('form.auth-form input')).map((el) => el.id)
    expect(formInputs).toEqual([
      'register-name',
      'register-email',
      'register-phone',
      'register-password',
      'confirm-password',
    ])

    // 1. Short name validation
    fireEvent.change(screen.getByLabelText(/full name/i), { target: { value: 'A' } })
    fireEvent.click(screen.getByRole('button', { name: /create account/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/at least two characters/i)

    // 2. Invalid email validation
    fireEvent.change(screen.getByLabelText(/full name/i), { target: { value: 'Test Traveller' } })
    fireEvent.change(screen.getByLabelText(/email address/i), { target: { value: 'invalid-email' } })
    fireEvent.click(screen.getByRole('button', { name: /create account/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/valid email address/i)

    // 3. Phone number required validation
    fireEvent.change(screen.getByLabelText(/email address/i), { target: { value: 'QA.Traveller@rakshapath.org' } })
    fireEvent.click(screen.getByRole('button', { name: /create account/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/phone number is required/i)

    // 4. Invalid phone numbers rejected (letters, wrong length, invalid prefix)
    fireEvent.change(phoneInput, { target: { value: '98765abcde' } })
    fireEvent.click(screen.getByRole('button', { name: /create account/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/letters or invalid characters/i)

    fireEvent.change(phoneInput, { target: { value: '98765' } })
    fireEvent.click(screen.getByRole('button', { name: /create account/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/exactly 10 digits/i)

    fireEvent.change(phoneInput, { target: { value: '1234567890' } })
    fireEvent.click(screen.getByRole('button', { name: /create account/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/valid 10-digit indian mobile number/i)

    // 5. Mismatched password validation (with formatted valid Indian mobile number)
    fireEvent.change(phoneInput, { target: { value: '+91 98765 43210' } })
    fireEvent.change(screen.getByLabelText(/^password$/i), { target: { value: 'ValidSecret99!' } })
    fireEvent.change(screen.getByLabelText(/confirm password/i), { target: { value: 'Mismatch99!' } })
    fireEvent.click(screen.getByRole('button', { name: /create account/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/passwords do not match/i)

    // 6. Valid registration -> hits POST /auth/register with normalized 10-digit phone -> lands on Dashboard
    fireEvent.change(screen.getByLabelText(/confirm password/i), { target: { value: 'ValidSecret99!' } })
    fireEvent.click(screen.getByRole('button', { name: /create account/i }))

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /good to see you, test/i })).toBeInTheDocument()
    })

    expect(capturedBody).toEqual({
      name: 'Test Traveller',
      email: 'qa.traveller@rakshapath.org',
      phone: '9876543210',
      password: 'ValidSecret99!',
      role: 'user',
    })
    expect(getAuthToken()).toBe(validJwt)
    expect(authService.getCurrentUser().phone).toBe('9876543210')
    expect(authService.getCurrentUser().role).toBe('Traveller')
    expect(authService.getCurrentUser().backendRole).toBe('user')
    // Floating SOS button renders because role mapped cleanly from 'user' -> 'Traveller'
    expect(screen.getByRole('link', { name: /activate emergency sos/i })).toBeInTheDocument()
  })

  it('validates Indian mobile numbers and blocks letter keypresses on phone input', () => {
    expect(validateIndianMobile('9876543210')).toEqual({ valid: true, normalized: '9876543210', error: '' })
    expect(validateIndianMobile('98765 43210')).toEqual({ valid: true, normalized: '9876543210', error: '' })
    expect(validateIndianMobile('+91 98765-43210')).toEqual({ valid: true, normalized: '9876543210', error: '' })
    expect(validateIndianMobile('(789) 012-3456')).toEqual({ valid: true, normalized: '7890123456', error: '' })

    expect(validateIndianMobile('')).toMatchObject({ valid: false, error: 'Phone number is required.' })
    expect(validateIndianMobile('98765abcde')).toMatchObject({ valid: false })
    expect(validateIndianMobile('987654321')).toMatchObject({ valid: false, error: 'Phone number must contain exactly 10 digits.' })
    expect(validateIndianMobile('98765432109')).toMatchObject({ valid: false, error: 'Phone number must contain exactly 10 digits.' })
    expect(validateIndianMobile('5123456789')).toMatchObject({ valid: false, error: 'Enter a valid 10-digit Indian mobile number.' })
    expect(validateIndianMobile('+1 555 123 4567')).toMatchObject({ valid: false })

    render(
      <MemoryRouter initialEntries={['/register']}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>
    )
    const phoneInput = screen.getByLabelText(/phone number/i)
    const letterAllowed = fireEvent.keyDown(phoneInput, { key: 'a' })
    const digitAllowed = fireEvent.keyDown(phoneInput, { key: '9' })
    expect(letterAllowed).toBe(false)
    expect(digitAllowed).toBe(true)
  })

  it('surfaces backend 400, 409 duplicate, and 422 validation errors clearly during registration without mock fallback', async () => {
    globalThis.fetch = vi.fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 400,
        statusText: 'Bad Request',
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({ detail: 'An account with this email already exists.' }),
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 409,
        statusText: 'Conflict',
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({}),
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 422,
        statusText: 'Unprocessable Entity',
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({
          detail: [{ loc: ['body', 'phone'], msg: 'Invalid phone number format' }],
        }),
      })

    render(
      <MemoryRouter initialEntries={['/register']}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>
    )

    fireEvent.change(screen.getByLabelText(/full name/i), { target: { value: 'Duplicate User' } })
    fireEvent.change(screen.getByLabelText(/email address/i), { target: { value: 'existing@rakshapath.org' } })
    fireEvent.change(screen.getByLabelText(/phone number/i), { target: { value: '9876543210' } })
    fireEvent.change(screen.getByLabelText(/^password$/i), { target: { value: 'ValidSecret99!' } })
    fireEvent.change(screen.getByLabelText(/confirm password/i), { target: { value: 'ValidSecret99!' } })

    // 1. 400 duplicate email
    fireEvent.click(screen.getByRole('button', { name: /create account/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/an account with this email already exists/i)

    // 2. 409 duplicate conflict
    fireEvent.click(screen.getByRole('button', { name: /create account/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/an account with this email or phone number already exists/i)

    // 3. 422 Pydantic validation error
    fireEvent.click(screen.getByRole('button', { name: /create account/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/invalid phone number format/i)

    expect(getAuthToken()).toBeNull()
    expect(JSON.parse(localStorage.getItem('rakshapath_demo_users') || '[]')).toHaveLength(0)
  })

  it('validates login inputs, hides demo role buttons in live mode, handles 401 errors, and authenticates email or phone', async () => {
    const validJwt = buildJwt({ sub: '55555555-5555-5555-5555-555555555555', role: 'user', exp: Math.floor(Date.now() / 1000) + 3600 })

    // First attempt: wrong password -> 401
    globalThis.fetch = vi.fn().mockResolvedValueOnce({
      ok: false,
      status: 401,
      statusText: 'Unauthorized',
      headers: new Headers({ 'content-type': 'application/json' }),
      json: async () => ({ detail: 'Invalid credentials.' }),
    })

    render(
      <MemoryRouter initialEntries={['/login']}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>
    )

    // Demo role provisioning buttons must NOT appear in live mode
    expect(screen.queryByText(/instant access with pre-configured demonstration roles/i)).not.toBeInTheDocument()

    // Empty fields validation
    fireEvent.click(screen.getByRole('button', { name: /continue/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/valid email address/i)

    fireEvent.change(screen.getByLabelText(/email address/i), { target: { value: 'user@rakshapath.org' } })
    fireEvent.click(screen.getByRole('button', { name: /continue/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/enter your password/i)

    // Wrong password -> backend 401
    fireEvent.change(screen.getByLabelText(/^password$/i), { target: { value: 'WrongPass!' } })
    fireEvent.click(screen.getByRole('button', { name: /continue/i }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/invalid credentials/i)
    expect(getAuthToken()).toBeNull()

    // Valid phone login -> 200 OK (normalizes +91 98765 43210 -> 9876543210 matching registered format)
    let capturedLoginBody = null
    globalThis.fetch = vi.fn().mockImplementation((url, init) => {
      if (String(url).endsWith('/auth/login')) {
        capturedLoginBody = JSON.parse(init.body)
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: async () => ({
            access_token: validJwt,
            token_type: 'bearer',
            user: {
              id: '55555555-5555-5555-5555-555555555555',
              name: 'Phone User',
              email: 'phoneuser@rakshapath.org',
              phone: '9876543210',
              role: 'user',
              created_at: '2026-11-27T08:35:00Z',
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

    fireEvent.change(screen.getByLabelText(/email address/i), { target: { value: '+91 98765 43210' } })
    fireEvent.change(screen.getByLabelText(/^password$/i), { target: { value: 'CorrectPass99!' } })
    fireEvent.click(screen.getByRole('button', { name: /continue/i }))

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /good to see you, phone/i })).toBeInTheDocument()
    })
    expect(capturedLoginBody).toEqual({
      identifier: '9876543210',
      password: 'CorrectPass99!',
    })
    expect(getAuthToken()).toBe(validJwt)
  })

  it('rejects stale LocalStorage demo sessions and expired JWTs, preventing unauthenticated dashboard access', async () => {
    // Case A: Stale LocalStorage demo session with NO JWT in sessionStorage
    localStorage.setItem(
      'rakshapath_demo_session',
      JSON.stringify({ id: 'demo-ghost-1', name: 'Stale Demo', email: 'stale@demo', role: 'Traveller' })
    )

    const { unmount } = render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>
    )

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /sign in to your space/i })).toBeInTheDocument()
    })
    expect(localStorage.getItem('rakshapath_demo_session')).toBeNull()
    unmount()

    // Case B: Expired JWT in sessionStorage + user in localStorage
    const expiredJwt = buildJwt({ sub: 'exp-user-1', exp: Math.floor(Date.now() / 1000) - 600 })
    setAuthToken(expiredJwt)
    localStorage.setItem(
      'rakshapath_demo_session',
      JSON.stringify({ id: 'exp-user-1', name: 'Expired User', email: 'exp@rakshapath.org', role: 'Traveller' })
    )

    render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>
    )

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /sign in to your space/i })).toBeInTheDocument()
    })
    expect(getAuthToken()).toBeNull()
    expect(localStorage.getItem('rakshapath_demo_session')).toBeNull()
  })

  it('persists live session across page reload when JWT + /me are valid, and clears session on /me 401 or logout', async () => {
    window.__TEST_ENABLE_ME_PROBE__ = true
    const validJwt = buildJwt({ sub: '77777777-7777-7777-7777-777777777777', role: 'user', exp: Math.floor(Date.now() / 1000) + 3600 })
    setAuthToken(validJwt)
    localStorage.setItem(
      'rakshapath_demo_session',
      JSON.stringify({ id: '77777777-7777-7777-7777-777777777777', name: 'Persisted User', email: 'persist@rakshapath.org', role: 'Traveller' })
    )

    globalThis.fetch = vi.fn().mockImplementation((url) => {
      if (String(url).endsWith('/me')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          headers: new Headers({ 'content-type': 'application/json' }),
          json: async () => ({
            id: '77777777-7777-7777-7777-777777777777',
            name: 'Persisted User',
            email: 'persist@rakshapath.org',
            role: 'user',
            created_at: '2026-11-27T08:40:00Z',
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

    const { unmount } = render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>
    )

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /good to see you, persisted/i })).toBeInTheDocument()
    })

    // Click Sign out in Sidebar -> clears JWT and session -> redirects to /login
    fireEvent.click(screen.getByRole('button', { name: /sign out/i }))

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /sign in to your space/i })).toBeInTheDocument()
    })
    expect(getAuthToken()).toBeNull()
    expect(sessionStorage.getItem('rakshapath_jwt_token')).toBeNull()
    expect(localStorage.getItem('rakshapath_demo_session')).toBeNull()
    unmount()

    // Remounting /dashboard after logout must remain logged out on /login
    render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>
    )

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /sign in to your space/i })).toBeInTheDocument()
    })
  })

  it('recovers JWT from localStorage across tabs/HMR, attaches Authorization: Bearer header on Contacts CRUD without infinite loops, and handles 401', async () => {
    const validJwt = buildJwt({
      sub: '88888888-8888-8888-8888-888888888888',
      role: 'user',
      exp: Math.floor(Date.now() / 1000) + 3600,
    })

    // Simulate opening /contacts in a new browser tab where sessionStorage & in-memory token are empty
    // while localStorage holds both the persisted JWT and user session.
    clearAuthToken()
    sessionStorage.clear()
    localStorage.setItem('rakshapath_jwt_token', `Bearer ${validJwt}`)
    localStorage.setItem(
      'rakshapath_demo_session',
      JSON.stringify({
        id: '88888888-8888-8888-8888-888888888888',
        name: 'Contacts Owner',
        email: 'owner@rakshapath.org',
        role: 'Traveller',
      })
    )

    let dbContacts = [
      {
        id: 'c-101',
        user_id: '88888888-8888-8888-8888-888888888888',
        name: 'Asha Patel',
        phone: '+91 98765 43210',
        type: 'family',
        relationship: 'Sister',
        created_at: '2026-11-27T12:00:00Z',
      },
    ]
    const contactsCalls = []

    globalThis.fetch = vi.fn().mockImplementation((url, init = {}) => {
      const urlStr = String(url)
      if (urlStr.includes('/contacts')) {
        contactsCalls.push({
          method: init.method || 'GET',
          url: urlStr,
          auth: init.headers?.Authorization,
          body: init.body ? JSON.parse(init.body) : null,
        })

        if ((init.method || 'GET') === 'GET') {
          return Promise.resolve({
            ok: true,
            status: 200,
            headers: new Headers({ 'content-type': 'application/json' }),
            json: async () => [...dbContacts],
          })
        }

        if (init.method === 'POST') {
          const payload = JSON.parse(init.body)
          const created = {
            id: 'c-102',
            user_id: '88888888-8888-8888-8888-888888888888',
            name: payload.name,
            phone: payload.phone,
            type: payload.type,
            relationship: payload.relationship,
            created_at: '2026-11-27T12:01:00Z',
          }
          dbContacts.push(created)
          return Promise.resolve({
            ok: true,
            status: 201,
            headers: new Headers({ 'content-type': 'application/json' }),
            json: async () => created,
          })
        }

        if (init.method === 'PUT') {
          const payload = JSON.parse(init.body)
          const id = urlStr.split('/').pop()
          dbContacts = dbContacts.map((c) =>
            c.id === id
              ? { ...c, name: payload.name, phone: payload.phone, type: payload.type, relationship: payload.relationship }
              : c
          )
          const updated = dbContacts.find((c) => c.id === id)
          return Promise.resolve({
            ok: true,
            status: 200,
            headers: new Headers({ 'content-type': 'application/json' }),
            json: async () => updated,
          })
        }

        if (init.method === 'DELETE') {
          const id = urlStr.split('/').pop()
          dbContacts = dbContacts.filter((c) => c.id !== id)
          return Promise.resolve({
            ok: true,
            status: 204,
            headers: new Headers(),
          })
        }
      }

      return Promise.resolve({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ([]),
      })
    })

    const { unmount } = render(
      <MemoryRouter initialEntries={['/contacts']}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>
    )

    // 1. Fetch contacts with normalized Authorization: Bearer <jwt> (no duplicate 'Bearer Bearer')
    await waitFor(() => {
      expect(screen.getAllByText('Asha Patel').length).toBeGreaterThanOrEqual(1)
    })
    expect(contactsCalls).toHaveLength(1)
    expect(contactsCalls[0].method).toBe('GET')
    expect(contactsCalls[0].auth).toBe(`Bearer ${validJwt}`)

    // 2. Add contact
    fireEvent.click(screen.getByRole('button', { name: /add contact/i }))
    fireEvent.change(screen.getByLabelText(/full name/i), { target: { value: 'Rohan Nair' } })
    fireEvent.change(screen.getByLabelText(/relationship/i), { target: { value: 'Brother' } })
    fireEvent.change(screen.getByLabelText(/phone number/i), { target: { value: '+91 98111 22333' } })
    fireEvent.click(screen.getByRole('button', { name: /save contact/i }))

    await waitFor(() => {
      expect(screen.getByText('Rohan Nair')).toBeInTheDocument()
    })
    expect(contactsCalls[1]).toMatchObject({
      method: 'POST',
      auth: `Bearer ${validJwt}`,
      body: {
        name: 'Rohan Nair',
        phone: '+91 98111 22333',
        type: 'family',
        relationship: 'Brother',
      },
    })

    // 3. Edit contact
    fireEvent.click(screen.getByRole('button', { name: /edit rohan nair/i }))
    fireEvent.change(screen.getByLabelText(/full name/i), { target: { value: 'Rohan K. Nair' } })
    fireEvent.change(screen.getByLabelText(/relationship/i), { target: { value: 'Guardian' } })
    fireEvent.click(screen.getByRole('button', { name: /update contact/i }))

    await waitFor(() => {
      expect(screen.getByText('Rohan K. Nair')).toBeInTheDocument()
      expect(screen.getByText(/Guardian · \+91 98111 22333/i)).toBeInTheDocument()
    })
    expect(contactsCalls[2]).toMatchObject({
      method: 'PUT',
      auth: `Bearer ${validJwt}`,
      body: {
        name: 'Rohan K. Nair',
        relationship: 'Guardian',
      },
    })

    // 4. Delete contact
    fireEvent.click(screen.getByRole('button', { name: /remove rohan k\. nair/i }))
    await waitFor(() => {
      expect(screen.queryByText('Rohan K. Nair')).not.toBeInTheDocument()
    })
    expect(contactsCalls[3]).toMatchObject({
      method: 'DELETE',
      auth: `Bearer ${validJwt}`,
    })

    unmount()

    // 5. Authentication failure (401 on GET /contacts) clears session & redirects to /login
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 401,
      statusText: 'Unauthorized',
      headers: new Headers({ 'content-type': 'application/json' }),
      json: async () => ({ detail: 'Invalid or expired access token.' }),
    })

    render(
      <MemoryRouter initialEntries={['/contacts']}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>
    )

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /sign in to your space/i })).toBeInTheDocument()
    })
    expect(getAuthToken()).toBeNull()
    expect(localStorage.getItem('rakshapath_jwt_token')).toBeNull()
    expect(sessionStorage.getItem('rakshapath_jwt_token')).toBeNull()
  })
})
