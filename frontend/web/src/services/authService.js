import storageService from './storageService'
import { apiClient } from './apiClient'
import { USE_MOCK } from '../config/apiConfig'

export const SESSION_KEY = 'rakshapath_demo_session'
export const USERS_KEY = 'rakshapath_demo_users'

export const authService = {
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
    apiClient.clearAuthToken()
    storageService.remove(SESSION_KEY)
  },

  /**
   * Real API Login: POST /auth/login
   */
  async login({ email, password, phone }) {
    if (USE_MOCK) return null

    const payload = { password }
    if (email) payload.email = email.trim().toLowerCase()
    if (phone) payload.phone = phone.trim()
    if (!payload.email && !payload.phone) payload.identifier = email || phone

    const res = await apiClient.post('/auth/login', payload)
    if (res?.access_token) {
      apiClient.setAuthToken(res.access_token)
      const user = {
        id: res.user?.id || 'user',
        name: res.user?.name || 'User',
        email: res.user?.email || email || '',
        phone: res.user?.phone || phone || '',
        role: res.user?.role || 'user',
      }
      this.setCurrentUser(user)
      return { success: true, user, token: res.access_token }
    }
    throw new Error('Invalid response from auth server.')
  },

  /**
   * Real API Register: POST /auth/register
   */
  async register({ name, email, password, phone, role = 'user' }) {
    if (USE_MOCK) return null

    const payload = {
      name: name.trim(),
      password,
      role: 'user', // Public registration role is always 'user' for safety
    }
    if (email) payload.email = email.trim().toLowerCase()
    if (phone) payload.phone = phone.trim()

    const res = await apiClient.post('/auth/register', payload)
    const registeredUser = {
      id: res.id,
      name: res.name,
      email: res.email || '',
      phone: res.phone || '',
      role: res.role || 'user',
    }

    // Auto-login after successful registration
    try {
      const loginRes = await this.login({ email, phone, password })
      return { success: true, user: loginRes.user }
    } catch (_) {
      this.setCurrentUser(registeredUser)
      return { success: true, user: registeredUser }
    }
  },

  /**
   * Real API Forgot Password: POST /auth/forgot-password
   */
  async forgotPassword(email) {
    if (USE_MOCK) return { success: true }
    return await apiClient.post('/auth/forgot-password', { email: email.trim().toLowerCase() })
  },

  /**
   * Real API Get Profile: GET /auth/me
   */
  async getMe() {
    if (USE_MOCK) return this.getCurrentUser()
    const res = await apiClient.get('/auth/me')
    const user = {
      id: res.id,
      name: res.name,
      email: res.email || '',
      phone: res.phone || '',
      role: res.role || 'user',
    }
    this.setCurrentUser(user)
    return user
  },

  /**
   * Real API Update Profile: PUT /auth/me
   */
  async updateMe(data) {
    if (USE_MOCK) return null
    const res = await apiClient.put('/auth/me', data)
    const user = {
      id: res.id,
      name: res.name,
      email: res.email || '',
      phone: res.phone || '',
      role: res.role || 'user',
    }
    this.setCurrentUser(user)
    return { success: true, user }
  },
}

export default authService
