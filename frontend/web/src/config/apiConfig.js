/**
 * RakshaPath Centralized API & Environment Configuration
 * 
 * Manages backend endpoint resolution, request timeouts, and demo/mock mode toggles.
 * Never exposes backend secrets, database connection strings, or private keys.
 */

const DEFAULT_DEV_API_URL = 'http://localhost:8001'
const DEFAULT_TIMEOUT_MS = 15000
export const TOKEN_STORAGE_KEY = 'rakshapath_jwt_token'

/**
 * Normalizes and validates the API base URL.
 * Removes trailing slashes and checks for valid protocol.
 */
export function normalizeApiUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') {
    return ''
  }
  const trimmed = rawUrl.trim()
  return trimmed.replace(/\/+$/, '')
}

/**
 * Validates the configured API URL format.
 */
export function validateApiUrl(url) {
  if (!url) return { valid: false, error: 'API base URL is empty or undefined.' }
  // Allow relative URLs starting with '/'
  if (url.startsWith('/')) {
    return { valid: true, url }
  }
  try {
    const parsed = new URL(url)
    if (!['http:', 'https:'].includes(parsed.protocol)) {
      return { valid: false, error: `Invalid protocol "${parsed.protocol}". Expected http: or https:.` }
    }
    return { valid: true, url }
  } catch (err) {
    return { valid: false, error: `Malformed URL format: ${err.message}` }
  }
}

// Resolve raw environment variables
const envBaseUrl = import.meta.env?.VITE_API_BASE_URL
const isProd = Boolean(import.meta.env?.PROD)
const isTest = Boolean(import.meta.env?.MODE === 'test')

let resolvedBaseUrl = normalizeApiUrl(envBaseUrl)

// Provide appropriate fallback in non-production environments
if (!resolvedBaseUrl) {
  if (!isProd) {
    resolvedBaseUrl = DEFAULT_DEV_API_URL
  } else {
    // In production, fallback to relative path to allow reverse-proxying through same origin
    resolvedBaseUrl = ''
  }
}

const validation = validateApiUrl(resolvedBaseUrl)
if (!validation.valid && !isTest) {
  console.warn(`[RakshaPath Config Warning] ${validation.error} Falling back to default: ${DEFAULT_DEV_API_URL}`)
  resolvedBaseUrl = DEFAULT_DEV_API_URL
}

/**
 * Validated Base URL for all backend API calls.
 */
export const API_BASE_URL = resolvedBaseUrl

/**
 * Demo / Mock mode toggle.
 * When true, services operate in local demo / LocalStorage simulation mode.
 * When false, services communicate with the FastAPI backend.
 * Defaults to true for backward compatibility unless explicitly set to 'false' in .env.
 */
let mockMode = import.meta.env?.VITE_USE_MOCK === 'false' ? false : true
export let USE_MOCK = mockMode

export function setUseMock(enabled) {
  USE_MOCK = Boolean(enabled)
}

export function isMockEnabled() {
  return USE_MOCK
}

/**
 * Default request timeout in milliseconds.
 */
export const API_TIMEOUT = Number(import.meta.env?.VITE_API_TIMEOUT) || DEFAULT_TIMEOUT_MS

/**
 * Builds a clean, fully-qualified or relative endpoint URL with serialized query parameters.
 * 
 * @param {string} endpoint - Path or full URL (e.g., '/auth/login' or 'https://api.example.com/v1')
 * @param {Record<string, any>} [params] - Query parameter key-value pairs
 * @returns {string} Formatted request URL
 */
export function buildApiUrl(endpoint, params) {
  if (!endpoint) return API_BASE_URL || '/'

  let url
  if (endpoint.startsWith('http://') || endpoint.startsWith('https://')) {
    url = endpoint
  } else {
    const cleanEndpoint = endpoint.startsWith('/') ? endpoint : `/${endpoint}`
    url = `${API_BASE_URL}${cleanEndpoint}`
  }

  if (params && typeof params === 'object') {
    const searchParams = new URLSearchParams()
    Object.entries(params).forEach(([key, val]) => {
      if (val !== undefined && val !== null && val !== '') {
        if (Array.isArray(val)) {
          val.forEach((item) => searchParams.append(key, String(item)))
        } else {
          searchParams.append(key, String(val))
        }
      }
    })
    const qs = searchParams.toString()
    if (qs) {
      url += (url.includes('?') ? '&' : '?') + qs
    }
  }

  return url
}

/**
 * Constructs a fully qualified WebSocket URL (ws:// or wss://) appropriate for the environment.
 * 
 * 1. Checks VITE_WS_BASE_URL first.
 * 2. If API_BASE_URL starts with http:// or https://:
 *    - http:// -> ws://
 *    - https:// -> wss://
 * 3. If API_BASE_URL is relative/empty or running in a browser:
 *    - Uses window.location.host
 *    - If window.location.protocol === 'https:', uses wss://, otherwise ws://
 * 4. Serializes query params.
 */
export function buildWebSocketUrl(endpoint, params) {
  const cleanEndpoint = endpoint ? (endpoint.startsWith('/') ? endpoint : `/${endpoint}`) : ''
  const envWsUrl = import.meta.env?.VITE_WS_BASE_URL

  let baseWsUrl = ''
  if (envWsUrl && typeof envWsUrl === 'string' && envWsUrl.trim()) {
    baseWsUrl = envWsUrl.trim().replace(/\/+$/, '')
  } else if (API_BASE_URL && (API_BASE_URL.startsWith('http://') || API_BASE_URL.startsWith('https://'))) {
    baseWsUrl = API_BASE_URL.replace(/^http:\/\//i, 'ws://').replace(/^https:\/\//i, 'wss://')
  } else if (typeof window !== 'undefined' && window.location?.host) {
    const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
    baseWsUrl = `${wsProto}//${window.location.host}`
  } else {
    baseWsUrl = 'ws://localhost:8001'
  }

  let url = `${baseWsUrl}${cleanEndpoint}`
  if (params && typeof params === 'object') {
    const searchParams = new URLSearchParams()
    Object.entries(params).forEach(([key, val]) => {
      if (val !== undefined && val !== null && val !== '') {
        searchParams.append(key, String(val))
      }
    })
    const qs = searchParams.toString()
    if (qs) {
      url += (url.includes('?') ? '&' : '?') + qs
    }
  }

  return url
}

export const apiConfig = {
  API_BASE_URL,
  USE_MOCK,
  setUseMock,
  isMockEnabled,
  API_TIMEOUT,
  TOKEN_STORAGE_KEY,
  buildApiUrl,
  buildWebSocketUrl,
  normalizeApiUrl,
  validateApiUrl,
}

export default apiConfig
