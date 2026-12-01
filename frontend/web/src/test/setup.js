import '@testing-library/jest-dom/vitest'
import { configure } from '@testing-library/react'
import { setUseMock } from '../config/apiConfig'

configure({ asyncUtilTimeout: 8000 })

// ResizeObserver mock for JSDOM
if (typeof window !== 'undefined' && !window.ResizeObserver) {
  window.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
}

// Clean up localStorage and reset mock mode between test runs
beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  setUseMock(true)
})
