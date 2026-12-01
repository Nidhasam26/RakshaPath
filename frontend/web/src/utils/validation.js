/**
 * Shared validation utilities for RakshaPath.
 */

/**
 * Validates a phone number:
 * - Allows optional leading '+'
 * - Allows digits, spaces, and hyphens
 * - Must contain between 7 and 15 digits in total
 */
export function isValidPhone(phone) {
  if (typeof phone !== 'string') return false
  const trimmed = phone.trim()
  if (!trimmed) return false

  // Only allow +, digits, spaces, and hyphens
  if (!/^\+?[\d\s-]{7,25}$/.test(trimmed)) return false

  // Count raw digits
  const digits = (trimmed.match(/\d/g) || []).length
  return digits >= 7 && digits <= 15
}

/**
 * Validates and normalizes an Indian mobile phone number for account registration:
 * - Required (non-empty)
 * - Rejects letters and invalid symbols
 * - Strips spaces, hyphens, parentheses, and optional leading '+91' country code
 * - Requires exactly 10 digits starting with 6, 7, 8, or 9
 *
 * @param {string} phone
 * @returns {{ valid: boolean, normalized: string, error: string }}
 */
export function validateIndianMobile(phone) {
  const trimmed = typeof phone === 'string' ? phone.trim() : ''
  if (!trimmed) {
    return {
      valid: false,
      normalized: '',
      error: 'Phone number is required.',
    }
  }

  // Reject letters and any characters outside digits, spaces, hyphens, parentheses, and leading '+'
  if (!/^[0-9+\s()-]+$/.test(trimmed) || trimmed.indexOf('+') > 0) {
    return {
      valid: false,
      normalized: '',
      error: 'Phone number must not contain letters or invalid characters.',
    }
  }

  // Remove spaces and formatting characters
  let cleaned = trimmed.replace(/[\s()-]/g, '')

  // Allow optional +91 country code prefix when followed by digits
  if (cleaned.startsWith('+91')) {
    cleaned = cleaned.slice(3)
  } else if (cleaned.startsWith('+')) {
    return {
      valid: false,
      normalized: '',
      error: 'Enter a valid 10-digit Indian mobile number.',
    }
  }

  if (!/^\d+$/.test(cleaned)) {
    return {
      valid: false,
      normalized: '',
      error: 'Phone number must not contain letters or invalid characters.',
    }
  }

  if (cleaned.length !== 10) {
    return {
      valid: false,
      normalized: '',
      error: 'Phone number must contain exactly 10 digits.',
    }
  }

  if (!/^[6-9]\d{9}$/.test(cleaned)) {
    return {
      valid: false,
      normalized: '',
      error: 'Enter a valid 10-digit Indian mobile number.',
    }
  }

  return {
    valid: true,
    normalized: cleaned,
    error: '',
  }
}

/**
 * Validates that text is non-empty after trimming.
 */
export function isNonEmptyText(text) {
  return typeof text === 'string' && text.trim().length > 0
}
