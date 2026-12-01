import storageService from './storageService'
import apiClient, {
  setAuthToken,
  clearAuthToken,
} from './apiClient'
import { USE_MOCK } from '../config/apiConfig'

export const SESSION_KEY = 'rakshapath_demo_session'
export const USERS_KEY = 'rakshapath_demo_users'

export function mapBackendRole(rawRole) {
  const normalized = String(rawRole || '').trim().toLowerCase()
  if (normalized === 'police' || normalized === 'operator' || normalized === 'admin') {
    return 'Police'
  }
  if (normalized === 'family') {
    return 'Family'
  }
  return 'Traveller'
}

function normalizeUser(user) {
  if (!user?.id) {
    throw new Error('Invalid user information returned by the authentication server.')
  }

  return {
    id: String(user.id),
    name: user.name || '',
    email: user.email || '',
    phone: user.phone || '',
    role: mapBackendRole(user.role),
    backendRole: user.role || 'user',
    is_active: user.is_active !== false,
    ...(user.badge_number !== undefined && {
      badge_number: user.badge_number,
    }),
    ...(user.station !== undefined && {
      station: user.station,
    }),
    ...(user.push_token !== undefined && {
      push_token: user.push_token,
    }),
    ...(user.created_at !== undefined && {
      created_at: user.created_at,
    }),
  }
}

export const authService = {
  // ====================================================
  // LIVE API METHODS
  // ====================================================

  /**
   * Login using email or phone.
   * POST /auth/login
   *
   * Supports:
   * loginRemote({ identifier, password })
   * loginRemote(emailOrPhone, password)
   */
  async loginRemote(credentialsOrIdentifier, passwordOrOptions, maybeOptions) {
    let identifier
    let password
    let signal

    if (
      typeof credentialsOrIdentifier === 'object' &&
      credentialsOrIdentifier !== null
    ) {
      identifier =
        credentialsOrIdentifier.identifier ||
        credentialsOrIdentifier.email ||
        credentialsOrIdentifier.phone ||
        ''

      password = credentialsOrIdentifier.password
      signal = passwordOrOptions?.signal
    } else {
      identifier = credentialsOrIdentifier
      password = passwordOrOptions
      signal = maybeOptions?.signal
    }

    identifier = String(identifier || '').trim()

    if (identifier.includes('@')) {
      identifier = identifier.toLowerCase()
    }

    const response = await apiClient.post(
      '/auth/login',
      { identifier, password },
      { skipAuth: true, signal }
    )

    if (!response?.access_token || !response?.user) {
      throw new Error('Invalid authentication response from server.')
    }

    const user = normalizeUser(response.user)

    setAuthToken(response.access_token)
    this.setCurrentUser(user)

    return {
      success: true,
      token: response.access_token,
      user,
    }
  },

  /**
   * Register a new account.
   * POST /auth/register
   *
   * Backend automatically returns a JWT and user.
   * Public registration cannot grant privileged roles.
   */
  async registerRemote(
    { name, email, password, phone, role } = {},
    { signal } = {}
  ) {
    const requestedRole = String(role || '').trim().toLowerCase()
    const backendRole = requestedRole === 'family' ? 'family' : 'user'

    const payload = {
      name: String(name || '').trim(),
      email: email ? email.trim().toLowerCase() : null,
      phone: phone ? phone.trim() : null,
      password,
      role: backendRole,
    }

    if (!payload.email && !payload.phone) {
      throw new Error('Please provide an email address or phone number.')
    }

    let response
    try {
      response = await apiClient.post(
        '/auth/register',
        payload,
        { skipAuth: true, signal }
      )
    } catch (error) {
      if (error?.status === 409 && !error?.data?.detail && !error?.data?.message) {
        throw new Error('An account with this email or phone number already exists.')
      }
      throw error
    }

    if (!response?.access_token || !response?.user) {
      throw new Error('Invalid registration response from server.')
    }

    const user = normalizeUser(response.user)

    setAuthToken(response.access_token)
    this.setCurrentUser(user)

    return {
      success: true,
      token: response.access_token,
      user,
    }
  },

  /**
   * Retrieve authenticated user profile.
   * GET /me
   */
  async getRemoteProfile({ signal } = {}) {
    const response = await apiClient.get('/me', { signal })
    const user = normalizeUser(response)

    this.setCurrentUser(user)

    return user
  },

  /**
   * Update authenticated user profile.
   * PUT /me
   */
  async updateRemoteProfile(updates, { signal } = {}) {
    const response = await apiClient.put('/me', updates, { signal })
    const user = normalizeUser(response)

    this.setCurrentUser(user)

    return user
  },

  // ====================================================
  // LOCAL SESSION METHODS
  // ====================================================

  getCurrentUser() {
    return storageService.get(SESSION_KEY, null)
  },

  setCurrentUser(user) {
    if (user) {
      storageService.set(SESSION_KEY, user)
    } else {
      storageService.remove(SESSION_KEY)
    }
  },

  getRegisteredUsers() {
    return storageService.get(USERS_KEY, [])
  },

  saveRegisteredUsers(users) {
    return storageService.set(USERS_KEY, users)
  },

  clearSession() {
    clearAuthToken()
    this.setCurrentUser(null)
  },

  // ====================================================
  // BACKWARD-COMPATIBLE AUTHENTICATION METHODS
  // ====================================================

  async login({ email, phone, identifier, password } = {}) {
    if (USE_MOCK) return null

    return this.loginRemote({
      identifier: identifier || email || phone,
      password,
    })
  },

  async register({ name, email, phone, password } = {}) {
    if (USE_MOCK) return null

    return this.registerRemote({
      name,
      email,
      phone,
      password,
    })
  },

  /**
   * Forgot password.
   * POST /auth/forgot-password
   *
   * Backend accepts email, phone or identifier.
   */
  async forgotPassword(value) {
    if (USE_MOCK) {
      return { success: true }
    }

    const identifier =
      typeof value === 'string'
        ? value.trim()
        : String(
          value?.identifier ||
          value?.email ||
          value?.phone ||
          ''
        ).trim()

    if (identifier.includes('@')) {
      // Normalize email identifiers.
      const normalizedIdentifier = identifier.toLowerCase()

      return apiClient.post('/auth/forgot-password', {
        identifier: normalizedIdentifier,
      })
    }

    return apiClient.post('/auth/forgot-password', {
      identifier,
    })
  },

  /**
   * Backward-compatible profile retrieval.
   */
  async getMe() {
    if (USE_MOCK) {
      return this.getCurrentUser()
    }

    return this.getRemoteProfile()
  },

  /**
   * Change account password.
   * POST /users/me/change-password
   */
  async changePasswordRemote({ currentPassword, newPassword }, { signal } = {}) {
    const response = await apiClient.post(
      '/users/me/change-password',
      {
        current_password: currentPassword,
        new_password: newPassword,
      },
      { signal }
    )
    return response
  },

  /**
   * Backward-compatible profile update.
   */
  async updateMe(data) {
    if (USE_MOCK) return null

    const user = await this.updateRemoteProfile(data)

    return {
      success: true,
      user,
    }
  },
}

export default authService