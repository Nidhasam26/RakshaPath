import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import FamilySharing from '../pages/family/FamilySharing'
import SharedTripView from '../pages/family/SharedTripView'
import tripService from '../services/tripService'
import AuthContext from '../context/authContext'
import { setUseMock } from '../config/apiConfig'

const travellerUser = {
  id: 'traveller-uuid-5678',
  name: 'Ananya Roy',
  email: 'ananya@rakshapath.local',
  role: 'Traveller',
}

const familyUser = {
  id: 'family-uuid-9999',
  name: 'Sunita Roy',
  email: 'sunita@rakshapath.local',
  role: 'Family',
}

const mockTravellerAuth = {
  user: travellerUser,
  isAuthenticated: true,
  isLoading: false,
}

const mockFamilyAuth = {
  user: familyUser,
  isAuthenticated: true,
  isLoading: false,
}

describe('Location Sharing Workflow Suite', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    setUseMock(false)
    window.localStorage?.clear()
    window.sessionStorage?.clear()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('generates a location sharing link that remains visible with copy options', async () => {
    const mockPayload = {
      token: 'LIVE-SHARE-XYZ123',
      shareUrl: 'http://localhost:5173/family?share=LIVE-SHARE-XYZ123',
      directShareUrl: 'http://localhost:5173/shared/LIVE-SHARE-XYZ123',
      expiresAt: new Date(Date.now() + 6 * 3600000).toISOString(),
      travellerUserId: travellerUser.id,
      travellerName: 'Ananya Roy',
      start: 'Bengaluru Core',
      end: 'Indiranagar Hub',
      status: 'Active',
      progress: 25,
    }

    vi.spyOn(tripService, 'generateShareTokenAsync').mockResolvedValue(mockPayload)

    render(
      <MemoryRouter>
        <AuthContext.Provider value={mockTravellerAuth}>
          <FamilySharing />
        </AuthContext.Provider>
      </MemoryRouter>
    )

    // Locate generate button
    const generateBtn = screen.getByRole('button', { name: /Generate (?:Demo|Live) Share Link/i })
    expect(generateBtn).toBeInTheDocument()

    fireEvent.click(generateBtn)

    // Wait for generation to update UI
    await waitFor(() => {
      expect(screen.getByText(/ACTIVE LOCATION SHARING LINK/i)).toBeInTheDocument()
    })

    // Verify share link is visible
    expect(screen.getByText(/http:\/\/localhost:5173\/family\?share=LIVE-SHARE-XYZ123/i)).toBeInTheDocument()
    expect(screen.getByText(/http:\/\/localhost:5173\/shared\/LIVE-SHARE-XYZ123/i)).toBeInTheDocument()
    expect(screen.getByText('LIVE-SHARE-XYZ123')).toBeInTheDocument()

    // Verify Copy Link and Revoke buttons exist
    expect(screen.getByRole('button', { name: /Copy sharing link/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Revoke Sharing/i })).toBeInTheDocument()
  })

  it('revokes an active location sharing link immediately', async () => {
    // Pre-seed active sharing in localStorage
    const shareConfig = {
      isSharing: true,
      activeToken: 'ACTIVE-TOKEN-TO-REVOKE',
      shareUrl: 'http://localhost:5173/family?share=ACTIVE-TOKEN-TO-REVOKE',
      directShareUrl: 'http://localhost:5173/shared/ACTIVE-TOKEN-TO-REVOKE',
      expiresAt: new Date(Date.now() + 3600000).toISOString(),
      durationHours: 6,
    }
    window.localStorage.setItem(
      `rakshapath:${travellerUser.id}:family_share_config`,
      JSON.stringify(shareConfig)
    )

    const revokeSpy = vi.spyOn(tripService, 'revokeShareTokenAsync').mockResolvedValue(true)

    render(
      <MemoryRouter>
        <AuthContext.Provider value={mockTravellerAuth}>
          <FamilySharing />
        </AuthContext.Provider>
      </MemoryRouter>
    )

    expect(screen.getByText('ACTIVE-TOKEN-TO-REVOKE')).toBeInTheDocument()

    const revokeBtn = screen.getByRole('button', { name: /Revoke Sharing/i })
    fireEvent.click(revokeBtn)

    await waitFor(() => {
      expect(revokeSpy).toHaveBeenCalledWith(travellerUser.id, 'ACTIVE-TOKEN-TO-REVOKE')
      expect(screen.getByText(/Location sharing has been revoked immediately/i)).toBeInTheDocument()
    })

    // Active share link box should now be gone, replaced by generate button
    expect(screen.queryByText('ACTIVE-TOKEN-TO-REVOKE')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Generate (?:Demo|Live) Share Link/i })).toBeInTheDocument()
  })

  it('loads shared trip telemetry automatically when opened by a family member via query parameter', async () => {
    const mockTripData = {
      token: 'FAMILY-QUERY-TOKEN',
      status: 'Active',
      progress: 45,
      lastUpdated: new Date().toISOString(),
      location: { lat: 12.9345, lng: 77.6245 },
      start: 'Indiranagar',
      end: 'Koramangala',
      travellerName: 'Ananya Roy',
      routeName: 'Primary Safe Corridor',
    }

    vi.spyOn(tripService, 'getSharedTripByTokenAsync').mockResolvedValue(mockTripData)
    vi.spyOn(tripService, 'connectSharedTripWebSocket').mockReturnValue(() => {})

    render(
      <MemoryRouter initialEntries={['/family?share=FAMILY-QUERY-TOKEN']}>
        <AuthContext.Provider value={mockFamilyAuth}>
          <FamilySharing section="trips" />
        </AuthContext.Provider>
      </MemoryRouter>
    )

    await waitFor(() => {
      expect(screen.getByText('Indiranagar → Koramangala')).toBeInTheDocument()
      expect(screen.getByText('45%')).toBeInTheDocument()
    })

    expect(tripService.getSharedTripByTokenAsync).toHaveBeenCalledWith('FAMILY-QUERY-TOKEN')
  })

  it('displays revoked/expired notice when link is no longer valid', async () => {
    vi.spyOn(tripService, 'getSharedTripByTokenAsync').mockResolvedValue({
      notFound: true,
      isRevoked: true,
      error: 'Shared trip link is invalid or has expired.',
    })

    render(
      <MemoryRouter initialEntries={['/family?share=REVOKED-TOKEN']}>
        <AuthContext.Provider value={mockFamilyAuth}>
          <FamilySharing section="trips" />
        </AuthContext.Provider>
      </MemoryRouter>
    )

    await waitFor(() => {
      expect(screen.getByText(/Sharing Link Revoked/i)).toBeInTheDocument()
      expect(screen.getByText(/Sharing link has expired or been revoked/i)).toBeInTheDocument()
    })
  })

  it('renders public SharedTripView standalone route and displays live telemetry', async () => {
    const mockPublicTelemetry = {
      token: 'PUBLIC-TOKEN-777',
      status: 'Active',
      progress: 60,
      lastUpdated: new Date().toISOString(),
      location: { lat: 12.9719, lng: 77.6412 },
      start: 'MG Road',
      end: 'Whitefield',
      travellerName: 'Ananya Roy',
    }

    vi.spyOn(tripService, 'getSharedTripByTokenAsync').mockResolvedValue(mockPublicTelemetry)
    vi.spyOn(tripService, 'connectSharedTripWebSocket').mockReturnValue(() => {})

    render(
      <MemoryRouter initialEntries={['/shared/PUBLIC-TOKEN-777']}>
        <Routes>
          <Route path="/shared/:token" element={<SharedTripView />} />
        </Routes>
      </MemoryRouter>
    )

    await waitFor(() => {
      expect(screen.getByText(/RakshaPath Live Location Sharing/i)).toBeInTheDocument()
      expect(screen.getByText('MG Road')).toBeInTheDocument()
      expect(screen.getByText('Whitefield')).toBeInTheDocument()
      expect(screen.getByText('60%')).toBeInTheDocument()
      expect(screen.getByText(/12.97190, 77.64120/i)).toBeInTheDocument()
    })
  })

  it('renders Sharing Link Unavailable in SharedTripView when token is revoked', async () => {
    vi.spyOn(tripService, 'getSharedTripByTokenAsync').mockResolvedValue({
      notFound: true,
      isRevoked: true,
      error: 'Link revoked',
    })

    render(
      <MemoryRouter initialEntries={['/shared/REVOKED-PUBLIC-TOKEN']}>
        <Routes>
          <Route path="/shared/:token" element={<SharedTripView />} />
        </Routes>
      </MemoryRouter>
    )

    await waitFor(() => {
      expect(screen.getByText(/Sharing Link Unavailable/i)).toBeInTheDocument()
      expect(screen.getByText(/This location sharing link has expired or been revoked/i)).toBeInTheDocument()
    })
  })
})
