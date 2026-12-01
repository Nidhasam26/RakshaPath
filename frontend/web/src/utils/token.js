/**
 * Token Sanitization and Extraction Utilities
 * 
 * Safely extracts clean tokens from user input, query parameters, or complete URLs.
 * Prevents URL strings from being passed into REST endpoint paths or WebSocket paths.
 */

/**
 * Safely extracts a clean token string from user input or query strings.
 * 
 * Handles:
 * - Bare tokens (e.g. '09ebf0714c77609a63aa3b8275eeb10e', 'SHR-TEST-TOKEN')
 * - Full URLs with query parameter '?invite=<token>', '?token=<token>', '?code=<token>'
 * - Full URLs with path '/shared/<token>' or '/family?invite=<token>'
 * - Strips quotes, whitespace, and decodes URI components.
 * 
 * @param {string|null|undefined} rawInput
 * @returns {string} Sanitized bare token
 */
export function extractToken(rawInput) {
  if (!rawInput || typeof rawInput !== 'string') return ''
  let token = rawInput.trim()

  // Remove surrounding quotes if pasted with quotes
  if (
    (token.startsWith('"') && token.endsWith('"')) ||
    (token.startsWith("'") && token.endsWith("'"))
  ) {
    token = token.slice(1, -1).trim()
  }

  // If it looks like a URL or query string
  if (token.includes('://') || token.startsWith('/') || token.includes('?') || token.includes('=')) {
    try {
      const urlStr = token.startsWith('http://') || token.startsWith('https://')
        ? token
        : `http://localhost${token.startsWith('/') ? '' : '/'}${token}`
      const urlObj = new URL(urlStr)

      // 1. Check known query parameters
      for (const param of ['invite', 'token', 't', 'id', 'share_token', 'code']) {
        const val = urlObj.searchParams.get(param)
        if (val && val.trim()) {
          return decodeURIComponent(val.trim())
        }
      }

      // 2. Check path segments (e.g., /shared/<token>)
      const segments = urlObj.pathname.split('/').filter(Boolean)
      if (segments.length > 0) {
        const lastSegment = segments[segments.length - 1]
        const ignoredRoutes = ['family', 'shared', 'track', 'trip', 'dashboard', 'invite', 'accept']
        if (!ignoredRoutes.includes(lastSegment.toLowerCase())) {
          return decodeURIComponent(lastSegment.trim())
        }
      }
    } catch {
      // Fallback regex extraction if URL parsing fails
      const match = token.match(/[?&](?:invite|token|share_token|code)=([^&#\s]+)/i)
      if (match && match[1]) {
        return decodeURIComponent(match[1].trim())
      }
    }
  }

  // Strip leading/trailing slashes or query markers from bare token
  token = token.replace(/^[/?#]+/, '').trim()
  return token
}

/**
 * Validates whether a token string is a valid bare token identifier.
 * Returns false if the string contains URL protocols, query params, or path separators.
 * 
 * @param {string|null|undefined} token
 * @returns {boolean}
 */
export function isValidToken(token) {
  if (!token || typeof token !== 'string') return false
  const clean = token.trim()
  if (clean.length < 3 || clean.length > 128) return false
  // Reject tokens containing protocol separators, path slashes, or query chars
  if (
    clean.includes('://') ||
    clean.includes('/') ||
    clean.includes('\\') ||
    clean.includes('?') ||
    clean.includes('&') ||
    clean.includes('#')
  ) {
    return false
  }
  return true
}
