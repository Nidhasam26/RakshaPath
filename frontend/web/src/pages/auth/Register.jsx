import { useState } from 'react'
import { Link, useNavigate, useLocation } from 'react-router-dom'
import { ArrowRight, LockKeyhole, Mail, Phone, ShieldCheck, UserRound } from 'lucide-react'
import { useAuth } from '../../context/useAuth'
import AuthShell from '../../components/auth/AuthShell'
import { Logo } from '../../components/common/Logo'
import { isMockEnabled } from '../../config/apiConfig'
import { validateIndianMobile } from '../../utils/validation'

function Register({ onNavigate }) {
  const { register } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const urlInvite = new URLSearchParams(location.search).get('invite')
  const [form, setForm] = useState({
    name: '',
    email: '',
    phone: '',
    password: '',
    confirmPassword: '',
    role: urlInvite ? 'Family' : 'Traveller',
  })
  const [error, setError] = useState('')
  const [errorField, setErrorField] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)

  const update = (key) => (event) => {
    setForm((current) => ({ ...current, [key]: event.target.value }))
    setError('')
    setErrorField('')
  }

  const handlePhoneKeyDown = (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return
    if (event.key.length === 1 && !/[0-9+\s()-]/.test(event.key)) {
      event.preventDefault()
    }
  }

  const submit = async (event) => {
    event.preventDefault()
    if (isSubmitting) return

    const name = form.name.trim()
    const email = form.email.trim().toLowerCase()

    if (name.length < 2) {
      setErrorField('name')
      return setError('Enter a name with at least two characters.')
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setErrorField('email')
      return setError('Enter a valid email address.')
    }

    const phoneValidation = validateIndianMobile(form.phone)
    if (!phoneValidation.valid) {
      setErrorField('phone')
      return setError(phoneValidation.error)
    }

    if (form.password.length < 6) {
      setErrorField('password')
      return setError('Your password needs at least six characters.')
    }
    if (form.password !== form.confirmPassword) {
      setErrorField('confirmPassword')
      return setError('Those passwords do not match.')
    }

    setIsSubmitting(true)
    setError('')
    setErrorField('')

    try {
      const result = await register({
        name,
        email,
        phone: phoneValidation.normalized,
        password: form.password,
        role: form.role,
      })

      if (!result.success) {
        const msg = result.message || 'Registration failed.'
        if (/phone/i.test(msg)) setErrorField('phone')
        else if (/email/i.test(msg)) setErrorField('email')
        setError(msg)
      } else {
        const destination = urlInvite
          ? `/family?invite=${encodeURIComponent(urlInvite)}`
          : location.state?.from?.pathname || (form.role === 'Family' ? '/family' : '/dashboard')
        navigate(destination, { replace: true })
      }
    } catch (err) {
      setError(err.message || 'Unable to create account right now.')
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <AuthShell eyebrow="Start with a little more clarity">
      <div className="auth-brand-header">
        <Logo variant="full" size={190} />
      </div>
      <div className="auth-eyebrow">
        <ShieldCheck size={13} /> CREATE YOUR ACCOUNT
      </div>
      <h2 className="auth-title">Your journey, considered.</h2>
      <p className="auth-lead">
        {isMockEnabled()
          ? 'Set up your local demo workspace in a moment.'
          : 'Create your RakshaPath safety workspace.'}
      </p>
      <form onSubmit={submit} className="grid auth-form" style={{ gap: 14 }} noValidate>
        <div className="field">
          <label htmlFor="register-name">Full name</label>
          <div className="auth-input-wrapper">
            <UserRound
              size={16}
              className="auth-input-icon"
            />
            <input
              className="input auth-input"
              id="register-name"
              value={form.name}
              disabled={isSubmitting}
              aria-invalid={errorField === 'name' ? 'true' : undefined}
              onChange={update('name')}
              placeholder="Your name"
              autoComplete="name"
              required
            />
          </div>
        </div>
        <div className="field">
          <label htmlFor="register-email">Email address</label>
          <div className="auth-input-wrapper">
            <Mail
              size={16}
              className="auth-input-icon"
            />
            <input
              className="input auth-input"
              id="register-email"
              type="email"
              value={form.email}
              disabled={isSubmitting}
              aria-invalid={errorField === 'email' ? 'true' : undefined}
              onChange={update('email')}
              placeholder="you@example.com"
              autoComplete="email"
              required
            />
          </div>
        </div>
        <div className="field">
          <label htmlFor="register-phone">Phone number</label>
          <div className="auth-input-wrapper">
            <Phone
              size={16}
              className="auth-input-icon"
            />
            <input
              className="input auth-input"
              id="register-phone"
              type="tel"
              inputMode="tel"
              value={form.phone}
              disabled={isSubmitting}
              aria-invalid={errorField === 'phone' ? 'true' : undefined}
              onChange={update('phone')}
              onKeyDown={handlePhoneKeyDown}
              placeholder="Enter your phone number"
              autoComplete="tel"
              maxLength={18}
              required
            />
          </div>
        </div>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="register-password">Password</label>
            <div className="auth-input-wrapper">
              <LockKeyhole
                size={16}
                className="auth-input-icon"
              />
              <input
                className="input auth-input"
                id="register-password"
                type="password"
                value={form.password}
                disabled={isSubmitting}
                aria-invalid={errorField === 'password' ? 'true' : undefined}
                onChange={update('password')}
                placeholder="At least 6 chars"
                autoComplete="new-password"
                required
              />
            </div>
          </div>
          <div className="field">
            <label htmlFor="confirm-password">Confirm password</label>
            <input
              className="input auth-input"
              style={{ paddingLeft: 14 }}
              id="confirm-password"
              type="password"
              value={form.confirmPassword}
              disabled={isSubmitting}
              aria-invalid={errorField === 'confirmPassword' ? 'true' : undefined}
              onChange={update('confirmPassword')}
              placeholder="Repeat password"
              autoComplete="new-password"
              required
            />
          </div>
        </div>
        {isMockEnabled() ? (
          <div className="field">
            <label htmlFor="register-role">Workspace role</label>
            <select
              className="select auth-select"
              id="register-role"
              value={form.role}
              disabled={isSubmitting}
              onChange={update('role')}
            >
              <option value="Traveller">Traveller</option>
              <option value="Family">Family member</option>
              <option value="Police">Police demo operator</option>
            </select>
          </div>
        ) : (
          <div className="field">
            <label htmlFor="register-account-type">Account type</label>
            <select
              className="select auth-select"
              id="register-account-type"
              value={form.role}
              disabled={isSubmitting}
              onChange={update('role')}
            >
              <option value="Traveller">Traveller</option>
              <option value="Family">Family Guardian</option>
            </select>
          </div>
        )}
        {error && (
          <p role="alert" className="auth-error-message">
            {error}
          </p>
        )}
        <button className="btn btn-primary auth-submit-btn" type="submit" disabled={isSubmitting}>
          {isSubmitting ? 'Creating account...' : (
            <>
              Create account <ArrowRight size={15} />
            </>
          )}
        </button>
      </form>
      <div className="auth-footer">
        <div>
          <span className="auth-footer-text">Already have an account?</span>{' '}
          <Link to="/login" className="auth-accent-link" onClick={() => onNavigate?.('Login')}>
            Sign in
          </Link>
        </div>
        <div style={{ marginTop: 10, paddingTop: 10, borderTop: '1px solid rgba(255, 255, 255, 0.06)' }}>
          <span className="auth-footer-text">Law enforcement officer or operator?</span>{' '}
          <Link to="/login?portal=police" className="auth-accent-link">
            Police Portal
          </Link>
        </div>
      </div>
    </AuthShell>
  )
}

export default Register
