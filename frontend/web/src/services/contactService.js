import { apiClient } from './apiClient'
import { USE_MOCK } from '../config/apiConfig'

/**
 * Maps granular relationship strings to backend ContactType ("family" | "police").
 * 
 * @param {string} relationship 
 * @param {string} [fallbackType='family'] 
 * @returns {"family"|"police"}
 */
export function mapRelationshipToBackendType(relationship, fallbackType = 'family') {
  if (!relationship && fallbackType) return fallbackType
  const lower = String(relationship || '').toLowerCase()
  if (
    lower.includes('police') ||
    lower.includes('cop') ||
    lower.includes('patrol') ||
    lower.includes('control room') ||
    lower.includes('inspector')
  ) {
    return 'police'
  }
  if (fallbackType === 'police') return 'police'
  return 'family'
}

export const contactService = {
  mapRelationshipToBackendType,

  async getContacts() {
    if (USE_MOCK) return null
    const res = await apiClient.get('/contacts')
    if (Array.isArray(res)) {
      return res.map((c) => ({
        id: c.id,
        name: c.name,
        type: c.type || mapRelationshipToBackendType(c.relationship, 'family'),
        relationship: c.relationship || c.type || 'family',
        phone: c.phone || '',
        isPrimary: Boolean(c.is_primary),
      }))
    }
    return []
  },

  async addContact({ name, relationship, phone, isPrimary = false, type }) {
    if (USE_MOCK) return null
    const contactType = type || mapRelationshipToBackendType(relationship, type)
    const res = await apiClient.post('/contacts', {
      name: name.trim(),
      phone: phone.trim(),
      type: contactType,
      relationship: relationship ? relationship.trim() : null,
      is_primary: Boolean(isPrimary),
    })
    return {
      id: res.id,
      name: res.name,
      type: res.type || contactType,
      relationship: res.relationship || relationship,
      phone: res.phone || phone,
      isPrimary: Boolean(res.is_primary),
    }
  },

  async updateContact(contactId, { name, relationship, phone, isPrimary, type } = {}) {
    if (USE_MOCK) return null
    const contactType = type || mapRelationshipToBackendType(relationship, type)
    const res = await apiClient.put(`/contacts/${contactId}`, {
      ...(name !== undefined && { name: name.trim() }),
      ...(phone !== undefined && { phone: phone.trim() }),
      type: contactType,
      ...(relationship !== undefined && { relationship: relationship ? relationship.trim() : null }),
      ...(isPrimary !== undefined && { is_primary: Boolean(isPrimary) }),
    })
    return {
      id: res.id,
      name: res.name,
      type: res.type || contactType,
      relationship: res.relationship || relationship,
      phone: res.phone || phone,
      isPrimary: Boolean(res.is_primary),
    }
  },

  async deleteContact(contactId) {
    if (USE_MOCK) return null
    await apiClient.delete(`/contacts/${contactId}`)
    return true
  },
}

export default contactService
