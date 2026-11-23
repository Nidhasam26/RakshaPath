import { API_BASE_URL } from '../config/apiConfig'

const TOKEN_SESSION_KEY = 'rakshapath_jwt_token'

// In-memory token storage (primary) with sessionStorage fallback for page refresh resilience
let inMemoryToken = null

try {
  if (typeof window !== 'undefined' && window.sessionStorage) {
    inMemoryToken = window.sessionStorage.getItem(TOKEN_SESSION_KEY) || null
  }
} catch (_) {}

let unauthorizedHandlers = new Set()

export function setAuthToken(token) {
  inMemoryToken = token
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      if (token) {
        window.sessionStorage.setItem(TOKEN_SESSION_KEY, token)
      } else {
        window.sessionStorage.removeItem(TOKEN_SESSION_KEY)
      }
    }
  } catch (_) {}
}

export function getAuthToken() {
  return inMemoryToken
}

export function clearAuthToken() {
  setAuthToken(null)
}

export function onUnauthorized(handler) {
  unauthorizedHandlers.add(handler)
  return () => unauthorizedHandlers.delete(handler)
}

function handle401() {
  clearAuthToken()
  unauthorizedHandlers.forEach((handler) => {
    try {
      handler()
    } catch (e) {
      console.error('Error in unauthorized handler:', e)
    }
  })
  if (typeof window !== 'undefined' && window.dispatchEvent) {
    window.dispatchEvent(new CustomEvent('rakshapath:unauthorized'))
  }
}

/**
 * Standardized API client for communicating with the FastAPI backend.
 */
export async function apiRequest(endpoint, { method = 'GET', body = null, headers = {}, timeout = 15000, skipAuth = false } = {}) {
  const url = endpoint.startsWith('http') ? endpoint : `${API_BASE_URL}${endpoint.startsWith('/') ? '' : '/'}${endpoint}`

  const requestHeaders = {
    Accept: 'application/json',
    ...headers,
  }

  if (body && !(body instanceof FormData) && !requestHeaders['Content-Type']) {
    requestHeaders['Content-Type'] = 'application/json'
  }

  const token = getAuthToken()
  if (token && !skipAuth) {
    requestHeaders['Authorization'] = `Bearer ${token}`
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeout)

  try {
    const response = await fetch(url, {
      method,
      headers: requestHeaders,
      body: body ? (body instanceof FormData ? body : JSON.stringify(body)) : undefined,
      signal: controller.signal,
    })

    clearTimeout(timer)

    if (response.status === 401) {
      handle401()
      const errorJson = await response.json().catch(() => ({}))
      const error = new Error(errorJson.detail || 'Session expired. Please sign in again.')
      error.status = 401
      error.isUnauthorized = true
      throw error
    }

    if (!response.ok) {
      let errorMessage = `Request failed with status ${response.status}`
      try {
        const errorJson = await response.json()
        if (typeof errorJson.detail === 'string') {
          errorMessage = errorJson.detail
        } else if (Array.isArray(errorJson.detail)) {
          errorMessage = errorJson.detail.map((d) => d.msg || JSON.stringify(d)).join(', ')
        } else if (errorJson.message) {
          errorMessage = errorJson.message
        }
      } catch (_) {}

      const error = new Error(errorMessage)
      error.status = response.status
      throw error
    }

    if (response.status === 204) {
      return null
    }

    return await response.json()
  } catch (error) {
    clearTimeout(timer)
    if (error.name === 'AbortError') {
      const timeoutError = new Error('Request timed out. Please check your connection and retry.')
      timeoutError.status = 408
      throw timeoutError
    }
    throw error
  }
}

export const apiClient = {
  get: (endpoint, options) => apiRequest(endpoint, { ...options, method: 'GET' }),
  post: (endpoint, body, options) => apiRequest(endpoint, { ...options, method: 'POST', body }),
  put: (endpoint, body, options) => apiRequest(endpoint, { ...options, method: 'PUT', body }),
  delete: (endpoint, options) => apiRequest(endpoint, { ...options, method: 'DELETE' }),
  setAuthToken,
  getAuthToken,
  clearAuthToken,
  onUnauthorized,
}

export default apiClient
