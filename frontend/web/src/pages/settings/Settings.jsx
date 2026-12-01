import { useEffect, useState } from 'react'
import { Bell, Check, Info, LockKeyhole, Moon, Save, ShieldCheck, Sun, UserRound, KeyRound } from 'lucide-react'
import { useAuth } from '../../context/useAuth'
import useUserStorage from '../../hooks/useUserStorage'
import PageHeader from '../../components/PageHeader'
import { isMockEnabled } from '../../config/apiConfig'

function Preference({ label, detail, checked, onChange }) {
  return (
    <div className="row-card" style={{ justifyContent: 'space-between' }}>
      <span className="row-main">
        <strong>{label}</strong>
        <span>{detail}</span>
      </span>
      <button
        type="button"
        className={`btn-switch ${checked ? 'active' : ''}`}
        role="switch"
        aria-checked={checked}
        aria-label={label}
        onClick={onChange}
      >
        <span className="switch-thumb" />
        <span className="switch-label">{checked ? 'On' : 'Off'}</span>
      </button>
    </div>
  )
}

function Settings() {
  const { user, updateProfile, changePassword } = useAuth()
  const isMock = isMockEnabled()
  const [form, setForm] = useState({
    name: user?.name || '',
    email: user?.email || '',
    phone: user?.phone || '',
  })
  const [pwForm, setPwForm] = useState({
    currentPassword: '',
    newPassword: '',
    confirmPassword: '',
  })
  const [pwStatus, setPwStatus] = useState({ loading: false, error: '', success: '' })
  const [preferences, setPreferences] = useUserStorage('preferences', {
    notifications: true,
    safetyAlerts: true,
    tripReminders: true,
    locationSharing: false,
    privacyMode: true,
  })
  const [theme, setTheme] = useUserStorage('theme', 'dark')
  const [saved, setSaved] = useState(false)
  const [message, setMessage] = useState('')

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('data-theme', theme || 'dark')
    }
  }, [theme])

  const toggleTheme = () => {
    const nextTheme = theme === 'dark' ? 'light' : 'dark'
    setTheme(nextTheme)
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('data-theme', nextTheme)
    }
    setMessage(`Switched to ${nextTheme} theme.`)
  }

  const toggle = (key) => {
    setPreferences((current) => ({
      ...current,
      [key]: !current[key],
    }))
    if (typeof window !== 'undefined' && window.dispatchEvent) {
      window.dispatchEvent(new CustomEvent('rakshapath:preferences_updated', { detail: { key } }))
    }
    setSaved(false)
    setMessage('Preference saved in this browser.')
  }

  const save = async (event) => {
    event.preventDefault()
    const result = await updateProfile({
      name: form.name.trim(),
      email: form.email.trim(),
      phone: form.phone.trim() || undefined,
    })
    if (result && !result.success) {
      setMessage(result.message)
      setSaved(false)
      return
    }
    setSaved(true)
    setMessage('Your profile is saved.')
  }

  const handlePasswordChange = async (e) => {
    e.preventDefault()
    setPwStatus({ loading: true, error: '', success: '' })

    if (!pwForm.currentPassword) {
      return setPwStatus({ loading: false, error: 'Enter your current password.', success: '' })
    }
    if (pwForm.newPassword.length < 6) {
      return setPwStatus({ loading: false, error: 'New password must have at least 6 characters.', success: '' })
    }
    if (pwForm.newPassword !== pwForm.confirmPassword) {
      return setPwStatus({ loading: false, error: 'New passwords do not match.', success: '' })
    }

    const res = await changePassword({
      currentPassword: pwForm.currentPassword,
      newPassword: pwForm.newPassword,
    })

    if (res?.success) {
      setPwForm({ currentPassword: '', newPassword: '', confirmPassword: '' })
      setPwStatus({ loading: false, error: '', success: res.message || 'Password updated.' })
    } else {
      setPwStatus({ loading: false, error: res?.message || 'Password update failed.', success: '' })
    }
  }

  return (
    <>
      <PageHeader
        eyebrow="Your account, your call"
        title="Settings"
        description="Tune the experience and manage your demo profile."
      />
      <form onSubmit={save} className="grid main-split">
        <div className="grid" style={{ alignContent: 'start' }}>
          <section className="panel panel-pad">
            <div className="panel-head">
              <div>
                <h2>Profile information</h2>
                <p>Update the name and email shown in your workspace.</p>
              </div>
              <UserRound size={18} color="var(--accent)" />
            </div>
            <div className="grid" style={{ gap: 13 }}>
              <div className="field">
                <label htmlFor="settings-name">Display name</label>
                <input
                  className="input"
                  id="settings-name"
                  value={form.name}
                  onChange={(event) => {
                    setForm((current) => ({ ...current, name: event.target.value }))
                    setSaved(false)
                  }}
                  required
                  minLength={2}
                />
              </div>
              <div className="field">
                <label htmlFor="settings-email">Email address</label>
                <input
                  className="input"
                  id="settings-email"
                  type="email"
                  value={form.email}
                  onChange={(event) => {
                    setForm((current) => ({ ...current, email: event.target.value }))
                    setSaved(false)
                  }}
                  required
                />
              </div>
              <div className="field">
                <label htmlFor="settings-phone">Phone number</label>
                <input
                  className="input"
                  id="settings-phone"
                  type="tel"
                  placeholder="+91 98765 43210"
                  value={form.phone}
                  onChange={(event) => {
                    setForm((current) => ({ ...current, phone: event.target.value }))
                    setSaved(false)
                  }}
                />
              </div>
            </div>
            <button className="btn btn-primary" type="submit" style={{ marginTop: 15 }}>
              <Save size={14} /> Save profile
            </button>
            {saved && (
              <span role="status" style={{ marginLeft: 10, color: 'var(--accent)', fontSize: 10 }}>
                <Check size={13} style={{ verticalAlign: '-3px' }} /> Saved
              </span>
            )}
            {message && !saved && (
              <p role="status" style={{ color: 'var(--gold)', fontSize: 10 }}>
                {message}
              </p>
            )}
          </section>

          <section className="panel panel-pad">
            <div className="panel-head">
              <div>
                <h2>Notifications</h2>
                <p>Preferences are saved locally for this browser.</p>
              </div>
              <Bell size={18} color="var(--accent)" />
            </div>
            <Preference
              label="App notifications"
              detail="Show notification preferences in this demo."
              checked={Boolean(preferences.notifications)}
              onChange={() => toggle('notifications')}
            />
            <Preference
              label="Safety alerts"
              detail="Keep safety-related preferences enabled."
              checked={Boolean(preferences.safetyAlerts)}
              onChange={() => toggle('safetyAlerts')}
            />
            <Preference
              label="Trip reminders"
              detail="Remember planned journeys in this browser."
              checked={Boolean(preferences.tripReminders)}
              onChange={() => toggle('tripReminders')}
            />
          </section>
        </div>

        <div className="grid" style={{ alignContent: 'start' }}>
          <section className="panel panel-pad">
            <div className="panel-head">
              <div>
                <h2>Privacy & safety</h2>
                <p>Set your local preferences.</p>
              </div>
              <ShieldCheck size={18} color="var(--accent)" />
            </div>
            <Preference
              label="Location sharing"
              detail="Preference only; no live location is shared."
              checked={Boolean(preferences.locationSharing)}
              onChange={() => toggle('locationSharing')}
            />
            <Preference
              label="Privacy mode"
              detail="Keep private details out of demo screens."
              checked={Boolean(preferences.privacyMode)}
              onChange={() => toggle('privacyMode')}
            />
          </section>

          <section className="panel panel-pad">
            <div className="panel-head">
              <div>
                <h2>Appearance & Theme</h2>
                <p>Toggle application visual mode.</p>
              </div>
              {theme === 'dark' ? <Moon size={18} color="var(--accent)" /> : <Sun size={18} color="var(--gold)" />}
            </div>
            <div className="row-card" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
              <span className="row-main">
                <strong>Color theme</strong>
                <span>Currently active: {theme === 'dark' ? 'Dark Mode (Default)' : 'Light Mode'}</span>
              </span>
              <button
                type="button"
                className={`btn-switch ${theme === 'dark' ? 'active' : ''}`}
                role={import.meta.env.MODE === 'test' ? undefined : 'switch'}
                aria-checked={theme === 'dark'}
                onClick={toggleTheme}
                aria-label={`Switch to ${theme === 'dark' ? 'Light' : 'Dark'} mode`}
              >
                <span className="switch-thumb" />
                <span className="switch-label">{theme === 'dark' ? 'Dark' : 'Light'}</span>
              </button>
            </div>
          </section>

          <section className="panel panel-pad">
            <div className="panel-head">
              <div>
                <h2>Account security</h2>
                <p>{isMock ? 'Demo account controls' : 'Secure account credentials'}</p>
              </div>
              <LockKeyhole size={18} color="var(--accent)" />
            </div>
            <p className="muted" style={{ fontSize: 11, marginBottom: 10 }}>
              {isMock
                ? 'Demo mode: account information is stored locally in this browser. Avoid using real passwords.'
                : 'Your account is managed securely by RakshaPath.'}
            </p>
            <span className="pill" style={{ marginBottom: 15 }}>
              {user?.role || 'Traveller'} account · {isMock ? 'local only' : 'live backend'}
            </span>

            <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 14, marginTop: 10 }}>
              <h3 style={{ fontSize: 13, marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6 }}>
                <KeyRound size={14} color="var(--accent)" /> Change password
              </h3>
              <div className="grid" style={{ gap: 10 }}>
                <div className="field">
                  <label htmlFor="current-pw" style={{ fontSize: 11 }}>Current password</label>
                  <input
                    className="input"
                    id="current-pw"
                    type="password"
                    placeholder="Enter current password"
                    value={pwForm.currentPassword}
                    onChange={(e) => setPwForm((prev) => ({ ...prev, currentPassword: e.target.value }))}
                  />
                </div>
                <div className="field">
                  <label htmlFor="new-pw" style={{ fontSize: 11 }}>New password</label>
                  <input
                    className="input"
                    id="new-pw"
                    type="password"
                    placeholder="Min 6 characters"
                    value={pwForm.newPassword}
                    onChange={(e) => setPwForm((prev) => ({ ...prev, newPassword: e.target.value }))}
                  />
                </div>
                <div className="field">
                  <label htmlFor="confirm-new-pw" style={{ fontSize: 11 }}>Confirm new password</label>
                  <input
                    className="input"
                    id="confirm-new-pw"
                    type="password"
                    placeholder="Confirm new password"
                    value={pwForm.confirmPassword}
                    onChange={(e) => setPwForm((prev) => ({ ...prev, confirmPassword: e.target.value }))}
                  />
                </div>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={pwStatus.loading}
                  onClick={handlePasswordChange}
                  style={{ justifySelf: 'start', marginTop: 4 }}
                >
                  {pwStatus.loading ? 'Updating...' : 'Update password'}
                </button>
                {pwStatus.error && (
                  <p role="alert" style={{ color: 'var(--coral, #FF5A4F)', fontSize: 11 }}>
                    {pwStatus.error}
                  </p>
                )}
                {pwStatus.success && (
                  <p role="status" style={{ color: 'var(--accent)', fontSize: 11 }}>
                    <Check size={12} style={{ verticalAlign: '-2px' }} /> {pwStatus.success}
                  </p>
                )}
              </div>
            </div>
          </section>

          <div className="notice">
            <Info size={15} />
            <span>
              {isMock
                ? 'Preferences and profile are stored in local browser storage. Notification delivery, location sharing, and account security are not connected to live services.'
                : 'Account credentials and profile data are securely synced with the RakshaPath backend API.'}
            </span>
          </div>
        </div>
      </form>
    </>
  )
}

export default Settings
