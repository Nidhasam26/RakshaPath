import { useCallback, useEffect, useRef, useState } from 'react'
import useUserStorage from './useUserStorage'
import { MAX_CONTACTS, canAddContact, validateContact } from '../utils/contacts'
import contactService from '../services/contactService'
import { isMockEnabled } from '../config/apiConfig'
import { getAuthToken } from '../services/apiClient'
import { useAuth } from '../context/useAuth'

export function useContacts() {
  const { user } = useAuth()
  const userId = user?.id || null
  const [contacts, setContacts] = useUserStorage('contacts', [])
  const [primaryId, setPrimaryId] = useUserStorage('primaryId', null)
  const [relationshipMap, setRelationshipMap] = useUserStorage('relationshipMap', {})
  const [isLoading, setIsLoading] = useState(false)
  const [fetchError, setFetchError] = useState(null)

  const stateRef = useRef({
    contacts,
    relationshipMap,
    primaryId,
    setContacts,
    setPrimaryId,
  })

  useEffect(() => {
    stateRef.current = {
      contacts,
      relationshipMap,
      primaryId,
      setContacts,
      setPrimaryId,
    }
  }, [contacts, relationshipMap, primaryId, setContacts, setPrimaryId])

  const primaryContact =
    contacts.find((contact) => String(contact.id) === String(primaryId)) ||
    contacts[0] ||
    null

  const fetchContacts = useCallback(async () => {
    if (isMockEnabled()) return stateRef.current.contacts

    const token = getAuthToken()
    if (!token) {
      setFetchError('Your session has expired. Please sign in again.')
      return []
    }

    setIsLoading(true)
    setFetchError(null)
    try {
      const remote = await contactService.getContacts()
      if (Array.isArray(remote)) {
        const relMap = stateRef.current.relationshipMap || {}
        const hydrated = remote.map((c) => ({
          ...c,
          relationship: c.relationship || relMap[c.id] || c.type || 'family',
        }))
        stateRef.current.setContacts(hydrated)

        const currentPrimary = stateRef.current.primaryId
        if (hydrated.length === 0) {
          if (currentPrimary !== null) {
            stateRef.current.setPrimaryId(null)
          }
        } else if (!currentPrimary || !hydrated.some((c) => String(c.id) === String(currentPrimary))) {
          const flaggedPrimary = hydrated.find((c) => c.isPrimary) || hydrated[0]
          stateRef.current.setPrimaryId(flaggedPrimary.id)
        }

        return hydrated
      }
      return stateRef.current.contacts
    } catch (err) {
      setFetchError(err.message || 'Failed to fetch contacts.')
      return stateRef.current.contacts
    } finally {
      setIsLoading(false)
    }
  }, [userId])

  const addContact = async ({ name, relationship, phone = '', requirePhone = true }) => {
    if (!canAddContact(contacts)) {
      return {
        success: false,
        error: `You can save up to ${MAX_CONTACTS} trusted contacts.`,
      }
    }

    const validation = validateContact({ name, relationship, phone, requirePhone })
    if (!validation.valid) {
      return {
        success: false,
        error: validation.error,
      }
    }

    if (!isMockEnabled()) {
      try {
        setFetchError(null)
        const isFirst = contacts.length === 0
        const created = await contactService.addContact({
          name,
          relationship,
          phone,
          isPrimary: isFirst,
        })
        const withRel = {
          ...created,
          relationship: created.relationship || relationship.trim(),
        }
        setRelationshipMap((prev) => ({ ...(prev || {}), [created.id]: withRel.relationship }))
        setContacts((current) => [...current, withRel])
        if (isFirst || !primaryId) {
          setPrimaryId(created.id)
        }
        return {
          success: true,
          contact: withRel,
        }
      } catch (err) {
        const msg = err.message || 'Failed to save contact to backend.'
        setFetchError(msg)
        return {
          success: false,
          error: msg,
        }
      }
    }

    // Mock Mode fallback
    const newContact = {
      id: globalThis.crypto?.randomUUID?.() || String(Date.now()),
      name: name.trim(),
      relationship: relationship.trim(),
      phone: phone.trim(),
    }

    setContacts((current) => [...current, newContact])
    if (!primaryId) {
      setPrimaryId(newContact.id)
    }

    return {
      success: true,
      contact: newContact,
    }
  }

  const updateContact = async (id, { name, relationship, phone = '', requirePhone = true }) => {
    const validation = validateContact({ name, relationship, phone, requirePhone })
    if (!validation.valid) {
      return {
        success: false,
        error: validation.error,
      }
    }

    if (!isMockEnabled()) {
      try {
        setFetchError(null)
        const updated = await contactService.updateContact(id, {
          name,
          relationship,
          phone,
          isPrimary: String(primaryId) === String(id),
        })
        const withRel = {
          ...updated,
          relationship: updated.relationship || relationship.trim(),
        }
        setRelationshipMap((prev) => ({ ...(prev || {}), [id]: withRel.relationship }))
        setContacts((current) =>
          current.map((contact) => (String(contact.id) === String(id) ? withRel : contact))
        )
        return {
          success: true,
          contact: withRel,
        }
      } catch (err) {
        const msg = err.message || 'Failed to update contact.'
        setFetchError(msg)
        return {
          success: false,
          error: msg,
        }
      }
    }

    const updatedLocal = {
      id,
      name: name.trim(),
      relationship: relationship.trim(),
      phone: phone.trim(),
    }
    setContacts((current) =>
      current.map((contact) => (String(contact.id) === String(id) ? { ...contact, ...updatedLocal } : contact))
    )
    return {
      success: true,
      contact: updatedLocal,
    }
  }

  const removeContact = async (id) => {
    if (!isMockEnabled()) {
      try {
        setFetchError(null)
        await contactService.deleteContact(id)
      } catch (err) {
        const msg = err.message || 'Failed to delete contact.'
        setFetchError(msg)
        return {
          success: false,
          error: msg,
        }
      }
    }
    const remaining = contacts.filter((contact) => String(contact.id) !== String(id))
    setContacts(remaining)
    setRelationshipMap((prev) => {
      const next = { ...(prev || {}) }
      delete next[id]
      return next
    })
    if (String(primaryId) === String(id)) {
      setPrimaryId(remaining[0]?.id ?? null)
    }
    return { success: true }
  }

  const setPrimaryContact = (id) => {
    setPrimaryId(id)
  }

  const effectivePrimaryId = primaryContact?.id ?? primaryId

  return {
    contacts,
    setContacts,
    primaryId: effectivePrimaryId,
    primaryContact,
    setPrimaryContact,
    addContact,
    updateContact,
    removeContact,
    canAddMore: canAddContact(contacts),
    isMaxReached: contacts.length >= MAX_CONTACTS,
    maxContacts: MAX_CONTACTS,
    isLoading,
    error: fetchError,
    refreshContacts: fetchContacts,
  }
}

export default useContacts
