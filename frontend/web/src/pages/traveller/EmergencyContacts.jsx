import { useState, useEffect } from 'react'
import { AlertCircle, Check, Info, Pencil, Phone, Plus, RefreshCw, ShieldCheck, Star, Trash2, UserRound, Users } from 'lucide-react'
import { useContacts } from '../../hooks/useContacts'
import { validateContact } from '../../utils/contacts'
import PageHeader from '../../components/PageHeader'
import { isMockEnabled } from '../../config/apiConfig'

const emptyForm = { name: '', relationship: '', phone: '' }

function EmergencyContacts() {
  const {
    contacts,
    primaryContact,
    primaryId,
    addContact: saveContact,
    updateContact,
    removeContact,
    setPrimaryContact,
    isMaxReached,
    maxContacts,
    refreshContacts,
    isLoading,
    error: fetchError,
  } = useContacts()
  const [showForm, setShowForm] = useState(false)
  const [editingId, setEditingId] = useState(null)
  const [form, setForm] = useState(emptyForm)
  const [error, setError] = useState('')
  const [isSaving, setIsSaving] = useState(false)

  useEffect(() => {
    refreshContacts?.()
  }, [refreshContacts])

  const openAddForm = () => {
    setError('')
    if (showForm && editingId === null) {
      setShowForm(false)
      setForm(emptyForm)
      return
    }
    setEditingId(null)
    setForm(emptyForm)
    setShowForm(true)
  }

  const startEditContact = (contact) => {
    setError('')
    setEditingId(contact.id)
    setForm({
      name: contact.name || '',
      relationship: contact.relationship || '',
      phone: contact.phone || '',
    })
    setShowForm(true)
  }

  const cancelForm = () => {
    setEditingId(null)
    setForm(emptyForm)
    setError('')
    setShowForm(false)
  }

  const submitForm = async (event) => {
    event.preventDefault()
    if (isSaving) return
    setError('')

    const validation = validateContact({
      name: form.name,
      relationship: form.relationship,
      phone: form.phone,
      requirePhone: true,
    })
    if (!validation.valid) {
      setError(validation.error)
      return
    }

    setIsSaving(true)
    try {
      const result = editingId
        ? await updateContact(editingId, {
            name: form.name,
            relationship: form.relationship,
            phone: form.phone,
            requirePhone: true,
          })
        : await saveContact({
            name: form.name,
            relationship: form.relationship,
            phone: form.phone,
            requirePhone: true,
          })
      if (!result?.success) {
        setError(result?.error || 'Failed to save contact.')
        return
      }
      setEditingId(null)
      setForm(emptyForm)
      setError('')
      setShowForm(false)
    } catch (err) {
      setError(err?.message || 'An unexpected error occurred while saving contact.')
    } finally {
      setIsSaving(false)
    }
  }

  const mockMode = isMockEnabled()

  return (
    <>
      <PageHeader
        eyebrow="People you can count on"
        title="Emergency contacts"
        description={
          mockMode
            ? 'Keep trusted people close for your personal demo safety plan.'
            : 'Manage the trusted people notified during active RakshaPath safety alerts.'
        }
        action={
          <button
            type="button"
            className="btn btn-primary"
            disabled={isMaxReached && editingId === null}
            onClick={openAddForm}
          >
            <Plus size={15} /> Add contact
          </button>
        }
      />

      {fetchError && !showForm && (
        <div
          role="alert"
          className="panel panel-pad"
          style={{
            marginBottom: 17,
            borderColor: 'rgba(255, 90, 79, 0.35)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, color: 'var(--coral)', fontSize: 13 }}>
            <AlertCircle size={16} />
            {fetchError}
          </span>
          <button type="button" className="btn btn-quiet" onClick={() => refreshContacts?.()}>
            <RefreshCw size={14} /> Retry
          </button>
        </div>
      )}

      <section className="grid two" style={{ marginBottom: 17 }}>
        <article className="panel stat-card">
          <div className="stat-top">
            <span>Trusted people</span>
            <span className="stat-icon">
              <Users size={17} />
            </span>
          </div>
          <div className="stat-value">
            {contacts.length}
            <span style={{ fontSize: 13, color: 'var(--muted)' }}> / {maxContacts}</span>
          </div>
          <div className="stat-foot">{mockMode ? 'Saved to this browser' : 'Synced with your account'}</div>
        </article>
        <article className="panel stat-card">
          <div className="stat-top">
            <span>Primary contact</span>
            <span className="stat-icon" style={{ color: 'var(--accent)' }}>
              <ShieldCheck size={17} />
            </span>
          </div>
          <div className="stat-value" style={{ fontSize: 20 }}>
            {primaryContact?.name || 'Not selected'}
          </div>
          <div className="stat-foot">{mockMode ? 'Your first call in a demo plan' : 'Your primary emergency contact'}</div>
        </article>
      </section>

      {showForm && (
        <form className="panel panel-pad" onSubmit={submitForm} style={{ marginBottom: 17 }}>
          <div className="panel-head">
            <div>
              <h2>{editingId ? 'Edit trusted contact' : 'Add someone you trust'}</h2>
              <p>{mockMode ? 'Contact details stay in local browser storage.' : 'Saved securely to your RakshaPath profile.'}</p>
            </div>
            <button className="btn btn-quiet" type="button" onClick={cancelForm}>
              Cancel
            </button>
          </div>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="contact-name">Full name</label>
              <input
                className="input"
                id="contact-name"
                value={form.name}
                disabled={isSaving}
                onChange={(event) => setForm({ ...form, name: event.target.value })}
                placeholder="e.g. Asha Patel"
                required
              />
            </div>
            <div className="field">
              <label htmlFor="contact-relation">Relationship</label>
              <input
                className="input"
                id="contact-relation"
                value={form.relationship}
                disabled={isSaving}
                onChange={(event) => setForm({ ...form, relationship: event.target.value })}
                placeholder="e.g. Sister"
                required
              />
            </div>
            <div className="field">
              <label htmlFor="contact-phone">Phone number</label>
              <input
                className="input"
                id="contact-phone"
                type="tel"
                value={form.phone}
                disabled={isSaving}
                onChange={(event) => setForm({ ...form, phone: event.target.value })}
                placeholder="+91 98765 43210"
                required
              />
            </div>
          </div>
          {error && (
            <p role="alert" style={{ color: 'var(--coral)', fontSize: 11, marginTop: 10 }}>
              {error}
            </p>
          )}
          <button className="btn btn-primary" type="submit" disabled={isSaving} style={{ marginTop: 14 }}>
            {editingId ? 'Update contact' : 'Save contact'} <Check size={14} />
          </button>
        </form>
      )}

      <section className="panel panel-pad">
        <div className="panel-head">
          <div>
            <h2>People in your circle</h2>
            <p>{mockMode ? 'Choose one primary contact for your demo plan.' : 'Choose your primary emergency contact.'}</p>
          </div>
          <span className="pill">{isLoading && !contacts.length ? 'Loading...' : `${contacts.length} saved`}</span>
        </div>
        {!contacts.length ? (
          <div className="empty-state">
            <UserRound size={23} />
            <strong>{isLoading ? 'Loading your contacts...' : 'No contacts added yet'}</strong>
            <span>{isLoading ? 'Syncing with your RakshaPath workspace.' : 'Add someone you trust to get started.'}</span>
          </div>
        ) : (
          <div>
            {contacts.map((contact) => {
              const isPrimary = String(contact.id) === String(primaryId)
              return (
                <div className="row-card" key={contact.id}>
                  <span className="row-icon">
                    <UserRound size={18} />
                  </span>
                  <span className="row-main">
                    <strong>
                      {contact.name}{' '}
                      {isPrimary && (
                        <span className="pill pill-accent" style={{ marginLeft: 6 }}>
                          PRIMARY
                        </span>
                      )}
                    </strong>
                    <span>
                      {contact.relationship} · {contact.phone}
                    </span>
                  </span>
                  {contact.phone && (
                    <a
                      className="icon-btn"
                      href={`tel:${contact.phone}`}
                      title={`Call ${contact.name}`}
                      aria-label={`Call ${contact.name}`}
                    >
                      <Phone size={15} />
                    </a>
                  )}
                  {!isPrimary && (
                    <button
                      className="btn"
                      type="button"
                      onClick={() => setPrimaryContact(contact.id)}
                    >
                      <Star size={14} /> Make primary
                    </button>
                  )}
                  <button
                    className="icon-btn"
                    type="button"
                    title={`Edit ${contact.name}`}
                    aria-label={`Edit ${contact.name}`}
                    onClick={() => startEditContact(contact)}
                  >
                    <Pencil size={15} />
                  </button>
                  <button
                    className="icon-btn"
                    type="button"
                    title="Remove contact"
                    aria-label={`Remove ${contact.name}`}
                    onClick={() => removeContact(contact.id)}
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              )
            })}
          </div>
        )}
      </section>
      {mockMode && (
        <div className="notice" style={{ marginTop: 14 }}>
          <Info size={15} />
          <span>
            Demo only: these contacts are saved in this browser. RakshaPath will not send emergency messages or calls.
          </span>
        </div>
      )}
    </>
  )
}

export default EmergencyContacts
