import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import FamilySharing from '../pages/family/FamilySharing'
import { familyService } from '../services/familyService'
import AuthContext from '../context/authContext'
import { setUseMock } from '../config/apiConfig'

// Mock user context as Traveller
const travellerUser = {
  id: 'traveller-uuid-1234',
  name: 'Priya Sharma',
  email: 'priya@rakshapath.local',
  role: 'Traveller',
}

const mockAuthValue = {
  user: travellerUser,
  isAuthenticated: true,
  isLoading: false,
  login: vi.fn(),
  logout: vi.fn(),
  register: vi.fn(),
}

describe('Family Invitation Management & Revocation Suite', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    setUseMock(false)
    window.sessionStorage?.clear()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('renders pending invitations on load with recipient email, status, and expiration', async () => {
    const mockInvs = [
      {
        id: 'inv-uuid-001',
        invitee_email: 'guardian.one@example.com',
        status: 'pending',
        created_at: new Date(Date.now() - 3600000).toISOString(),
        expires_at: new Date(Date.now() + 7 * 86400000).toISOString(),
      },
    ]

    vi.spyOn(familyService, 'listInvitations').mockResolvedValue(mockInvs)
    vi.spyOn(familyService, 'listGuardians').mockResolvedValue([])

    render(
      <MemoryRouter>
        <AuthContext.Provider value={mockAuthValue}>
          <FamilySharing />
        </AuthContext.Provider>
      </MemoryRouter>
    )

    // Verify Pending Invitations heading
    await waitFor(() => {
      expect(screen.getByText(/Pending Invitations \(1\)/i)).toBeInTheDocument()
    })

    // Verify email, status pill, and expiration are rendered
    expect(screen.getByText('guardian.one@example.com')).toBeInTheDocument()
    expect(screen.getByText('pending')).toBeInTheDocument()
    expect(screen.getByText(/Expires:/i)).toBeInTheDocument()

    // Since it was loaded from API without session token, it shows security disclosure
    expect(screen.getByText(/One-time link hidden for security/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Revoke Invitation/i })).toBeInTheDocument()
  })

  it('displays Copy Link button when invitation was generated in current UI session', async () => {
    const invId = 'inv-uuid-session'
    const fullUrl = 'http://localhost:5173/family?invite=secret-token-xyz'

    // Pre-populate session storage as if created in current tab
    window.sessionStorage.setItem(
      'rakshapath:session_invite_links',
      JSON.stringify({ [invId]: fullUrl, 'session.guardian@example.com': fullUrl })
    )

    const mockInvs = [
      {
        id: invId,
        invitee_email: 'session.guardian@example.com',
        status: 'pending',
        created_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + 7 * 86400000).toISOString(),
      },
    ]

    vi.spyOn(familyService, 'listInvitations').mockResolvedValue(mockInvs)
    vi.spyOn(familyService, 'listGuardians').mockResolvedValue([])

    render(
      <MemoryRouter>
        <AuthContext.Provider value={mockAuthValue}>
          <FamilySharing />
        </AuthContext.Provider>
      </MemoryRouter>
    )

    await waitFor(() => {
      expect(screen.getByDisplayValue(fullUrl)).toBeInTheDocument()
    })

    const copyBtn = screen.getByRole('button', { name: /Copy invitation link for session.guardian@example.com/i })
    expect(copyBtn).toBeInTheDocument()
  })

  it('revokes a pending invitation and shows a success notification', async () => {
    let currentInvs = [
      {
        id: 'inv-to-revoke',
        invitee_email: 'to.revoke@example.com',
        status: 'pending',
        created_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + 86400000).toISOString(),
      },
    ]

    vi.spyOn(familyService, 'listInvitations').mockImplementation(async () => currentInvs)
    vi.spyOn(familyService, 'listGuardians').mockResolvedValue([])
    const revokeSpy = vi.spyOn(familyService, 'revokeInvitation').mockImplementation(async (id) => {
      currentInvs = currentInvs.filter((i) => i.id !== id)
      return { id, status: 'revoked' }
    })

    render(
      <MemoryRouter>
        <AuthContext.Provider value={mockAuthValue}>
          <FamilySharing />
        </AuthContext.Provider>
      </MemoryRouter>
    )

    await waitFor(() => {
      expect(screen.getByText('to.revoke@example.com')).toBeInTheDocument()
    })

    const revokeBtn = screen.getByRole('button', { name: /Revoke Invitation/i })
    fireEvent.click(revokeBtn)

    await waitFor(() => {
      expect(revokeSpy).toHaveBeenCalledWith('inv-to-revoke')
    })

    // Success notification banner is displayed
    await waitFor(() => {
      expect(
        screen.getByText(/Pending invitation for to.revoke@example.com was revoked/i)
      ).toBeInTheDocument()
    })

    // Item removed from pending list
    expect(screen.getByText(/Pending Invitations \(0\)/i)).toBeInTheDocument()
  })

  it('allows user to generate a new invitation for the same email after revocation', async () => {
    let invitationsList = [
      {
        id: 'existing-inv',
        invitee_email: 'dup.guardian@example.com',
        status: 'pending',
        created_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + 86400000).toISOString(),
      },
    ]

    vi.spyOn(familyService, 'listInvitations').mockImplementation(async () => invitationsList)
    vi.spyOn(familyService, 'listGuardians').mockResolvedValue([])

    // Revoke updates list
    vi.spyOn(familyService, 'revokeInvitation').mockImplementation(async (id) => {
      invitationsList = invitationsList.filter((i) => i.id !== id)
      return { id, status: 'revoked' }
    })

    // Create invitation for same email succeeds after revocation
    const createSpy = vi.spyOn(familyService, 'createInvitation').mockImplementation(async (email) => {
      const newInv = {
        id: 'new-inv-123',
        invitee_email: email,
        status: 'pending',
        invitation_token: 'new-token-456',
        invitation_url: '/family?invite=new-token-456',
        created_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + 7 * 86400000).toISOString(),
      }
      invitationsList.push(newInv)
      return newInv
    })

    render(
      <MemoryRouter>
        <AuthContext.Provider value={mockAuthValue}>
          <FamilySharing />
        </AuthContext.Provider>
      </MemoryRouter>
    )

    await waitFor(() => {
      expect(screen.getByText('dup.guardian@example.com')).toBeInTheDocument()
    })

    // 1. Revoke existing pending invitation
    fireEvent.click(screen.getByRole('button', { name: /Revoke Invitation/i }))

    await waitFor(() => {
      expect(screen.getByText(/Pending Invitations \(0\)/i)).toBeInTheDocument()
    })

    // 2. Submit new invitation for the SAME email
    const emailInput = screen.getByLabelText(/Guardian Email/i)
    fireEvent.change(emailInput, { target: { value: 'dup.guardian@example.com' } })

    const sendBtn = screen.getByRole('button', { name: /Send Guardian Invitation/i })
    fireEvent.click(sendBtn)

    await waitFor(() => {
      expect(createSpy).toHaveBeenCalledWith('dup.guardian@example.com')
    })

    // 3. New invitation created and reflected in pending list
    await waitFor(() => {
      expect(screen.getByText(/Guardian invitation created for dup.guardian@example.com/i)).toBeInTheDocument()
    })

    await waitFor(() => {
      expect(screen.getByText(/Pending Invitations \(1\)/i)).toBeInTheDocument()
    })
  })
})
