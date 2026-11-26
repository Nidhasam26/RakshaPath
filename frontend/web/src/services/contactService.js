import { apiClient } from './apiClient'
import { USE_MOCK } from '../config/apiConfig'

export const contactService = {
  async getContacts() {
    if (USE_MOCK) return null
    const res = await apiClient.get('/contacts')
    if (Array.isArray(res)) {
      return res.map((c) => ({
        id: c.id,
        name: c.name,
        relationship: c.relationship || 'family',
        phone: c.phone || '',
        isPrimary: Boolean(c.is_primary),
      }))
    }
    return []
  },

  async addContact({ name, relationship, phone, isPrimary = false }) {
    if (USE_MOCK) return null
    const res = await apiClient.post('/contacts', {
      name: name.trim(),
      phone: phone.trim(),
      relationship: relationship.trim(),
      is_primary: Boolean(isPrimary),
    })
    return {
      id: res.id,
      name: res.name,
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
