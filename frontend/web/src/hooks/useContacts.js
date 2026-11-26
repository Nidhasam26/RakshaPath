import { useEffect } from 'react'
import useUserStorage from './useUserStorage'
import { MAX_CONTACTS, canAddContact, validateContact } from '../utils/contacts'
import contactService from '../services/contactService'
import { USE_MOCK } from '../config/apiConfig'

export function useContacts() {
  const [contacts, setContacts] = useUserStorage('contacts', [])
  const [primaryId, setPrimaryId] = useUserStorage('primaryId', null)

  useEffect(() => {
    if (!USE_MOCK) {
      let isMounted = true
      contactService.getContacts().then((remote) => {
        if (isMounted && Array.isArray(remote)) {
          setContacts(remote)
          const primary = remote.find((c) => c.isPrimary)
          if (primary) {
            setPrimaryId(primary.id)
          } else if (remote.length > 0 && !primaryId) {
            setPrimaryId(remote[0].id)
          }
        }
      }).catch((e) => console.error('Failed to fetch remote contacts:', e))
      return () => { isMounted = false }
    }
  }, [])

  const primaryContact = contacts.find((contact) => String(contact.id) === String(primaryId)) || null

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

    if (!USE_MOCK) {
      try {
        const isFirst = contacts.length === 0
        const created = await contactService.addContact({
          name,
          relationship,
          phone,
          isPrimary: isFirst,
        })
        setContacts((current) => [...current, created])
        if (isFirst || !primaryId) {
          setPrimaryId(created.id)
        }
        return {
          success: true,
          contact: created,
        }
      } catch (err) {
        return {
          success: false,
          error: err.message || 'Failed to save contact to backend.',
        }
      }
    }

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

  const removeContact = async (id) => {
    if (!USE_MOCK) {
      try {
        await contactService.deleteContact(id)
      } catch (err) {
        console.error('Failed to delete remote contact:', err)
      }
    }
    const remaining = contacts.filter((contact) => String(contact.id) !== String(id))
    setContacts(remaining)
    if (String(primaryId) === String(id)) {
      setPrimaryId(remaining[0]?.id ?? null)
    }
  }

  const setPrimaryContact = (id) => {
    setPrimaryId(id)
  }

  return {
    contacts,
    setContacts,
    primaryId,
    primaryContact,
    setPrimaryContact,
    addContact,
    removeContact,
    canAddMore: canAddContact(contacts),
    isMaxReached: contacts.length >= MAX_CONTACTS,
    maxContacts: MAX_CONTACTS,
  }
}

export default useContacts
