import { describe, it, expect } from 'vitest'
import { extractToken, isValidToken } from '../utils/token'

describe('Token Extraction & Validation Utilities', () => {
  it('extracts bare tokens directly', () => {
    expect(extractToken('09ebf0714c77609a63aa3b8275eeb10e')).toBe('09ebf0714c77609a63aa3b8275eeb10e')
    expect(extractToken('SHR-DEMO-123')).toBe('SHR-DEMO-123')
    expect(extractToken('  token123  ')).toBe('token123')
  })

  it('extracts tokens from full browser invitation URLs', () => {
    expect(
      extractToken('http://localhost:5173/family?invite=09ebf0714c77609a63aa3b8275eeb10e')
    ).toBe('09ebf0714c77609a63aa3b8275eeb10e')

    expect(
      extractToken('https://rakshapath.in/family?invite=test-token-xyz&other=123')
    ).toBe('test-token-xyz')

    expect(
      extractToken('/family?invite=my-token-456')
    ).toBe('my-token-456')
  })

  it('extracts tokens from shared trip URLs', () => {
    expect(
      extractToken('http://localhost:5173/shared/SHR-LIVE-TOKEN-99')
    ).toBe('SHR-LIVE-TOKEN-99')

    expect(
      extractToken('/shared/SHR-LIVE-TOKEN-99')
    ).toBe('SHR-LIVE-TOKEN-99')

    expect(
      extractToken('http://localhost:8001/shared/abc123token')
    ).toBe('abc123token')
  })

  it('handles quotes and whitespace safely', () => {
    expect(extractToken('"token-in-quotes"')).toBe('token-in-quotes')
    expect(extractToken("'single-quotes'")).toBe('single-quotes')
    expect(extractToken('')).toBe('')
    expect(extractToken(null)).toBe('')
    expect(extractToken(undefined)).toBe('')
  })

  it('validates tokens correctly with isValidToken', () => {
    expect(isValidToken('09ebf0714c77609a63aa3b8275eeb10e')).toBe(true)
    expect(isValidToken('SHR-DEMO-123')).toBe(true)
    expect(isValidToken('http://localhost:5173/family?invite=xyz')).toBe(false)
    expect(isValidToken('/shared/token')).toBe(false)
    expect(isValidToken('has/slash')).toBe(false)
    expect(isValidToken('has?query')).toBe(false)
    expect(isValidToken('')).toBe(false)
    expect(isValidToken(null)).toBe(false)
    expect(isValidToken('a')).toBe(false) // too short
  })
})
