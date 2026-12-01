import apiClient from './apiClient'
import { isMockEnabled } from '../config/apiConfig'
import { extractToken } from '../utils/token'
import storageService from './storageService'

const MOCK_INVITATIONS_KEY = 'rakshapath:mock_family_invitations'

export const familyService = {
  async createInvitation(emailOrOptions, durationDays = 7) {
    let payload
    if (typeof emailOrOptions === 'object' && emailOrOptions !== null) {
      payload = {
        invitee_email: String(emailOrOptions.inviteeEmail || emailOrOptions.invitee_email || '').trim().toLowerCase(),
        duration_days: emailOrOptions.durationDays ?? emailOrOptions.duration_days ?? 7,
        can_view_live_location: emailOrOptions.canViewLiveLocation ?? emailOrOptions.can_view_live_location ?? true,
        can_view_trips: emailOrOptions.canViewTrips ?? emailOrOptions.can_view_trips ?? true,
        can_receive_sos: emailOrOptions.canReceiveSos ?? emailOrOptions.can_receive_sos ?? true,
      }
    } else {
      payload = {
        invitee_email: String(emailOrOptions || '').trim().toLowerCase(),
        duration_days: durationDays,
        can_view_live_location: true,
        can_view_trips: true,
        can_receive_sos: true,
      }
    }

    if (isMockEnabled()) {
      const mockToken = `mock-invite-${Date.now()}`
      const inv = {
        id: `mock-inv-${Date.now()}`,
        invitee_email: payload.invitee_email,
        status: 'pending',
        can_view_live_location: payload.can_view_live_location,
        can_view_trips: payload.can_view_trips,
        can_receive_sos: payload.can_receive_sos,
        delivery_status: 'manual_link',
        expires_at: new Date(Date.now() + payload.duration_days * 86400000).toISOString(),
        created_at: new Date().toISOString(),
        invitation_token: mockToken,
        invitation_url: `/family?invite=${mockToken}`,
      }
      const existing = storageService.get(MOCK_INVITATIONS_KEY, [])
      // Check duplicate pending in mock mode
      const hasPending = existing.some(
        (i) => i.invitee_email.toLowerCase() === payload.invitee_email.toLowerCase() && i.status === 'pending'
      )
      if (hasPending) {
        throw new Error('A pending invitation already exists for this email address. Revoke it first if you wish to issue a new one.')
      }
      existing.unshift(inv)
      storageService.set(MOCK_INVITATIONS_KEY, existing)
      return inv
    }
    return apiClient.post('/family/invitations', payload)
  },

  async listInvitations() {
    if (isMockEnabled()) {
      return storageService.get(MOCK_INVITATIONS_KEY, [])
    }
    return apiClient.get('/family/invitations')
  },

  async revokeInvitation(invitationId) {
    if (isMockEnabled()) {
      const existing = storageService.get(MOCK_INVITATIONS_KEY, [])
      const updated = existing.map((i) => (i.id === invitationId ? { ...i, status: 'revoked' } : i))
      storageService.set(MOCK_INVITATIONS_KEY, updated)
      return { id: invitationId, status: 'revoked' }
    }
    return apiClient.post(`/family/invitations/${invitationId}/revoke`)
  },

  async acceptInvitation(token) {
    const cleanToken = extractToken(token)
    if (isMockEnabled()) {
      return {
        id: `mock-rel-${Date.now()}`,
        status: 'active',
        can_view_live_location: true,
        can_view_trips: true,
        can_receive_sos: true,
      }
    }
    return apiClient.post('/family/invitations/accept', { token: cleanToken })
  },

  async listGuardians() {
    if (isMockEnabled()) return []
    return apiClient.get('/family/guardians')
  },

  async listConnectedTravellers() {
    if (isMockEnabled()) return []
    return apiClient.get('/family/connected-travellers')
  },

  async updateRelationshipPermissions(relationshipId, permissions) {
    if (isMockEnabled()) return { id: relationshipId, ...permissions }
    return apiClient.patch(`/family/relationships/${relationshipId}`, permissions)
  },

  async revokeRelationship(relationshipId) {
    if (isMockEnabled()) return { id: relationshipId, status: 'revoked' }
    return apiClient.delete(`/family/relationships/${relationshipId}`)
  },

  async getFamilySharedTrips() {
    if (isMockEnabled()) return []
    return apiClient.get('/family/shared-trips')
  },

  async getFamilySharedTripDetail(tripId) {
    if (isMockEnabled()) return null
    return apiClient.get(`/family/shared-trips/${tripId}`)
  },

  async getSafetyAlerts() {
    if (isMockEnabled()) return []
    return apiClient.get('/family/alerts')
  },
}

export default familyService
