import apiClient from './apiClient'
import { isMockEnabled } from '../config/apiConfig'

export const adminService = {
  async provisionPoliceAccount({ name, email, phone, password, role = 'police', badgeNumber, station }) {
    if (isMockEnabled()) {
      throw new Error('Police account provisioning requires live backend mode.')
    }
    return apiClient.post('/admin/police-accounts', {
      name: String(name || '').trim(),
      email: String(email || '').trim().toLowerCase(),
      phone: phone ? String(phone).trim() : null,
      password,
      role,
      badge_number: badgeNumber ? String(badgeNumber).trim().toUpperCase() : null,
      station: station ? String(station).trim() : null,
    })
  },

  async listAccounts({ role, limit = 50, offset = 0 } = {}) {
    if (isMockEnabled()) return []
    const params = new URLSearchParams()
    if (role && role !== 'all') params.set('role', role)
    params.set('limit', String(limit))
    params.set('offset', String(offset))
    return apiClient.get(`/admin/accounts?${params.toString()}`)
  },

  async updateAccountStatus(accountId, { isActive, reason }) {
    if (isMockEnabled()) {
      throw new Error('Account status management requires live backend mode.')
    }
    return apiClient.patch(`/admin/accounts/${accountId}/status`, {
      is_active: Boolean(isActive),
      reason: reason ? String(reason).trim() : null,
    })
  },

  async listAuditLogs({ limit = 50, offset = 0 } = {}) {
    if (isMockEnabled()) return []
    return apiClient.get(`/admin/audit-logs?limit=${limit}&offset=${offset}`)
  },
}

export default adminService
