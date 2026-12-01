import { API_TIMEOUT, TOKEN_STORAGE_KEY, buildApiUrl } from '../config/apiConfig'

/**
 * Custom error class for API client failures, normalizing HTTP statuses,
 * validation details, network faults, and timeouts.
 */
export class ApiClientError extends Error {
  constructor(message, { status = 0, statusText = '', data = null, details = null, isNetworkError = false, isTimeout = false, isUnauthorized = false, isAborted = false } = {}) {
    super(message)
    this.name = 'ApiClientError'
    this.status = status
    this.statusText = statusText
    this.data = data
    this.details = details
    this.isNetworkError = isNetworkError
    this.isTimeout = isTimeout
    this.isUnauthorized = isUnauthorized
    this.isAborted = isAborted
  }
}

// In-memory token storage (primary) with sessionStorage + localStorage persistence
// so authenticated tabs, refreshes, and Vite HMR reloads always resolve the active JWT.
let inMemoryToken = null

function normalizeToken(rawToken) {
  if (!rawToken || typeof rawToken !== 'string') return null
  const cleaned = rawToken.trim().replace(/^Bearer\s+/i, '').trim()
  return cleaned || null
}

function readStoredToken() {
  try {
    if (typeof window !== 'undefined') {
      const fromSession = window.sessionStorage?.getItem(TOKEN_STORAGE_KEY)
      const normalizedSession = normalizeToken(fromSession)
      if (normalizedSession) return normalizedSession

      const fromLocal = window.localStorage?.getItem(TOKEN_STORAGE_KEY)
      const normalizedLocal = normalizeToken(fromLocal)
      if (normalizedLocal) {
        try {
          window.sessionStorage?.setItem(TOKEN_STORAGE_KEY, normalizedLocal)
        } catch {
          // Ignore storage write errors in restricted contexts
        }
        return normalizedLocal
      }
    }
  } catch {
    // Ignore storage read errors in restricted contexts
  }
  return null
}

inMemoryToken = readStoredToken()

const unauthorizedHandlers = new Set()

/**
 * Stores the authentication JWT token.
 * Keeps token in memory and mirrors to sessionStorage and localStorage so it stays
 * synchronized with the persisted user session across refreshes, tabs, and HMR reloads.
 * Never stores passwords.
 *
 * @param {string|null} token
 */
export function setAuthToken(token) {
  const normalized = normalizeToken(token)
  inMemoryToken = normalized
  try {
    if (typeof window !== 'undefined') {
      if (normalized) {
        window.sessionStorage?.setItem(TOKEN_STORAGE_KEY, normalized)
        window.localStorage?.setItem(TOKEN_STORAGE_KEY, normalized)
      } else {
        window.sessionStorage?.removeItem(TOKEN_STORAGE_KEY)
        window.localStorage?.removeItem(TOKEN_STORAGE_KEY)
      }
    }
  } catch {
    // Ignore storage write errors
  }
}

/**
 * Retrieves the currently active JWT access token, dynamically falling back to
 * Web Storage if module state was reset (e.g., new tab or Vite HMR reload).
 *
 * @returns {string|null}
 */
export function getAuthToken() {
  if (inMemoryToken) {
    return inMemoryToken
  }
  const stored = readStoredToken()
  if (stored) {
    inMemoryToken = stored
  }
  return inMemoryToken
}

/**
 * Clears the active authentication token.
 */
export function clearAuthToken() {
  setAuthToken(null)
}

/**
 * Registers an observer for 401 Unauthorized responses.
 * Used by auth providers to cleanly reset user session state without infinite redirect loops.
 * 
 * @param {() => void} handler 
 * @returns {() => void} Unsubscribe function
 */
export function onUnauthorized(handler) {
  if (typeof handler === 'function') {
    unauthorizedHandlers.add(handler)
    return () => unauthorizedHandlers.delete(handler)
  }
  return () => { }
}

function handle401() {
  clearAuthToken()
  unauthorizedHandlers.forEach((handler) => {
    try {
      handler()
    } catch (e) {
      console.error('Error executing unauthorized handler:', e)
    }
  })
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    try {
      window.dispatchEvent(new CustomEvent('rakshapath:unauthorized'))
    } catch (_) { }
  }
}

/**
 * Safely extracts user-friendly error messages from backend responses,
 * handling FastAPI Pydantic detail arrays, strings, and non-JSON fallbacks.
 */
async function parseErrorResponse(response) {
  let message = `Request failed with status ${response.status}${response.statusText ? ` (${response.statusText})` : ''}`
  let data = null
  let details = null

  try {
    const contentType = response.headers?.get('content-type') || ''
    if (contentType.includes('application/json')) {
      data = await response.json()
      if (data) {
        if (typeof data.detail === 'string') {
          message = data.detail
        } else if (Array.isArray(data.detail)) {
          // Pydantic validation error array: [{ msg: "...", loc: [...] }]
          details = data.detail
          message = data.detail
            .map((item) => (typeof item === 'string' ? item : item?.msg || JSON.stringify(item)))
            .filter(Boolean)
            .join(', ') || message
        } else if (data.detail && typeof data.detail === 'object') {
          message = data.detail.message || JSON.stringify(data.detail)
        } else if (typeof data.message === 'string') {
          message = data.message
        }
      }
    } else {
      const text = await response.text().catch(() => '')
      if (text && text.length < 200 && !text.includes('<!DOCTYPE') && !text.includes('<html')) {
        message = text.trim()
      }
    }
  } catch (_) {
    // If response parsing fails, use standard status message
  }

  // Provide clear, safe messages for standard error codes if no custom detail was supplied
  if (!data?.detail && !data?.message) {
    if (response.status === 400) message = 'Bad request. Please verify your inputs.'
    else if (response.status === 401) message = 'Session expired or invalid credentials. Please sign in again.'
    else if (response.status === 403) message = 'You do not have permission to perform this action.'
    else if (response.status === 404) message = 'The requested resource was not found.'
    else if (response.status === 409) message = 'Conflict: The resource already exists or is locked.'
    else if (response.status === 422) message = message || 'Validation failed. Please check your submission.'
    else if (response.status === 429) message = 'Too many requests. Please slow down and try again later.'
    else if (response.status === 500) message = 'An unexpected server error occurred. Please try again later.'
    else if (response.status >= 500) message = `Server error (${response.status}). Please try again later.`
  }

  return { message, data, details }
}

/**
 * Standardized API client request function for communicating with the FastAPI backend.
 * 
 * @param {string} endpoint - Relative path (e.g. '/auth/login') or absolute URL
 * @param {object} [options]
 * @param {'GET'|'POST'|'PUT'|'PATCH'|'DELETE'} [options.method='GET']
 * @param {any} [options.body=null] - Request body (JSON-serializable object or FormData)
 * @param {Record<string, string>} [options.headers={}] - Custom headers
 * @param {Record<string, any>} [options.params=null] - Query parameters
 * @param {number} [options.timeout=API_TIMEOUT] - Request timeout in milliseconds
 * @param {boolean} [options.skipAuth=false] - Whether to omit the Authorization header
 * @param {AbortSignal} [options.signal=null] - Caller-provided cancellation signal
 * @returns {Promise<any>} Parsed response data or null
 */
export async function apiRequest(endpoint, {
  method = 'GET',
  body = null,
  headers = {},
  params = null,
  timeout = API_TIMEOUT,
  skipAuth = false,
  signal = null,
} = {}) {
  const url = buildApiUrl(endpoint, params)

  const requestHeaders = {
    Accept: 'application/json',
    ...headers,
  }

  // Handle request body formatting
  let serializedBody
  if (body !== null && body !== undefined) {
    if (body instanceof FormData) {
      // Let browser/fetch set boundary automatically; do not override Content-Type
      delete requestHeaders['Content-Type']
      serializedBody = body
    } else if (typeof body === 'object' || Array.isArray(body)) {
      if (!requestHeaders['Content-Type']) {
        requestHeaders['Content-Type'] = 'application/json'
      }
      serializedBody = JSON.stringify(body)
    } else {
      serializedBody = String(body)
    }
  }

  // Attach JWT Authorization header if available and not skipped
  const token = getAuthToken()
  if (token && !skipAuth && !requestHeaders['Authorization']) {
    requestHeaders['Authorization'] = `Bearer ${token}`
  }

  // Setup abort controller for timeout and caller cancellation
  const controller = new AbortController()
  let isTimedOut = false

  const timer = setTimeout(() => {
    isTimedOut = true
    controller.abort()
  }, timeout)

  // Link caller signal if provided
  let onCallerAbort
  if (signal) {
    if (signal.aborted) {
      controller.abort()
    } else {
      onCallerAbort = () => controller.abort()
      signal.addEventListener('abort', onCallerAbort, { once: true })
    }
  }

  try {
    const response = await fetch(url, {
      method: method.toUpperCase(),
      headers: requestHeaders,
      body: serializedBody,
      signal: controller.signal,
    })

    clearTimeout(timer)
    if (signal && onCallerAbort) {
      signal.removeEventListener('abort', onCallerAbort)
    }

    // Handle 401 Unauthorized
    if (response.status === 401) {
      handle401()
      const { message, data, details } = await parseErrorResponse(response)
      throw new ApiClientError(message, {
        status: 401,
        statusText: response.statusText,
        data,
        details,
        isUnauthorized: true,
      })
    }

    // Handle other non-2xx HTTP errors
    if (!response.ok) {
      const { message, data, details } = await parseErrorResponse(response)
      throw new ApiClientError(message, {
        status: response.status,
        statusText: response.statusText,
        data,
        details,
      })
    }

    // Handle HTTP 204 No Content, HTTP 205 Reset Content, or empty responses
    if (response.status === 204 || response.status === 205) {
      return null
    }

    const contentLength = response.headers?.get('content-length')
    if (contentLength === '0') {
      return null
    }

    // Parse JSON response safely
    return await response.json().catch(() => null)
  } catch (error) {
    clearTimeout(timer)
    if (signal && onCallerAbort) {
      signal.removeEventListener('abort', onCallerAbort)
    }

    // Pass through already structured ApiClientErrors
    if (error instanceof ApiClientError) {
      throw error
    }

    // Handle request timeouts
    if (isTimedOut) {
      throw new ApiClientError('Request timed out. Please check your connection and retry.', {
        status: 408,
        statusText: 'Request Timeout',
        isTimeout: true,
      })
    }

    // Handle caller abort
    if (signal?.aborted || error.name === 'AbortError') {
      const abortError = new ApiClientError('Request was cancelled.', {
        status: 0,
        statusText: 'Aborted',
        isAborted: true,
      })
      abortError.name = 'AbortError'
      throw abortError
    }

    // Handle network errors (offline, connection refused, DNS failure)
    const isNetwork = error.name === 'TypeError' || error.message?.includes('fetch') || error.code === 'ECONNREFUSED'
    throw new ApiClientError(
      isNetwork
        ? 'Unable to connect to the server. Please check your network connection.'
        : error.message || 'An unexpected error occurred during the request.',
      {
        status: 0,
        statusText: 'Network Error',
        isNetworkError: isNetwork,
      }
    )
  }
}

/**
 * Reusable HTTP API Client interface.
 */
export const apiClient = {
  get: (endpoint, options) => apiRequest(endpoint, { ...options, method: 'GET' }),
  post: (endpoint, body, options) => apiRequest(endpoint, { ...options, method: 'POST', body }),
  put: (endpoint, body, options) => apiRequest(endpoint, { ...options, method: 'PUT', body }),
  patch: (endpoint, body, options) => apiRequest(endpoint, { ...options, method: 'PATCH', body }),
  delete: (endpoint, options) => apiRequest(endpoint, { ...options, method: 'DELETE' }),
  request: (endpoint, options) => apiRequest(endpoint, options),
  setAuthToken,
  getAuthToken,
  clearAuthToken,
  onUnauthorized,
}

export default apiClient
