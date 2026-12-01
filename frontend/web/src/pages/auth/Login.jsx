import { useState } from 'react'
import { Link, useNavigate, useLocation } from 'react-router-dom'
import { ArrowRight, Eye, EyeOff, LockKeyhole, Mail, Shield, ShieldCheck, User, Users } from 'lucide-react'
import { useAuth } from '../../context/useAuth'
import AuthShell from '../../components/auth/AuthShell'
import { Logo } from '../../components/common/Logo'
import { DEMO_ACCOUNTS } from '../../constants/demoUsers'
import { isMockEnabled } from '../../config/apiConfig'
import { validateIndianMobile } from '../../utils/validation'

const ROLE_ICONS = {
  Traveller: User,
  Family: Users,
  Police: Shield,
}

function Login({ onNavigate }) {
  const { login, register, users } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const searchParams = new URLSearchParams(location.search)
  const initialPortal =
    searchParams.get('portal') === 'police' || searchParams.get('role') === 'police'
      ? 'police'
      : 'standard'
  const [portal, setPortal] = useState(initialPortal)
  const [email, setEmail] = useState(initialPortal === 'police' ? 'police.demo@rakshapath.local' : '')
  const [password, setPassword] = useState(initialPortal === 'police' ? 'DemoPolicePassword123!' : '')
  const [showPassword, setShowPassword] = useState(false)
  const [error, setError] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [activeRole, setActiveRole] = useState(null)

  const handlePortalChange = (targetPortal) => {
    setPortal(targetPortal)
    setError('')
    if (targetPortal === 'police') {
      setEmail('police.demo@rakshapath.local')
      setPassword('DemoPolicePassword123!')
    } else {
      if (email === 'police.demo@rakshapath.local') {
        setEmail('')
        setPassword('')
      }
    }
  }

  const submit = async (event) => {
    event.preventDefault()
    if (isSubmitting) return

    const rawIdentifier = email.trim()
    const isPhoneCandidate = /^\+?[0-9\s()-]{7,20}$/.test(rawIdentifier)
    const indianMobile = isPhoneCandidate ? validateIndianMobile(rawIdentifier) : null
    const normalizedIdentifier = rawIdentifier.includes('@')
      ? rawIdentifier.toLowerCase()
      : indianMobile?.valid
        ? indianMobile.normalized
        : isPhoneCandidate
          ? rawIdentifier.replace(/[\s()-]/g, '')
          : rawIdentifier

    if (!rawIdentifier || (!isPhoneCandidate && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedIdentifier))) {
      return setError('Enter a valid email address.')
    }
    if (!password) {
      return setError('Enter your password.')
    }

    setIsSubmitting(true)
    setError('')

    try {
      const result = await login({ identifier: normalizedIdentifier, email: normalizedIdentifier, password })
      if (!result.success) {
        setError(result.message)
      } else {
        const userRole = result.user?.role
        const defaultDestination =
          userRole === 'Police' ? '/police' : userRole === 'Family' ? '/family' : '/dashboard'
        
        // Ensure requested redirect in location.state is authorized for this role
        const rawRequestedPath = location.state?.from?.pathname
        let destination = defaultDestination
        if (rawRequestedPath && rawRequestedPath !== '/login' && rawRequestedPath !== '/register') {
          const isPoliceOps = userRole === 'Police' || userRole === 'Admin' || userRole === 'Operator'
          if (rawRequestedPath.startsWith('/police') || rawRequestedPath.startsWith('/admin')) {
            if (isPoliceOps) {
              destination = rawRequestedPath
            }
          } else {
            destination = rawRequestedPath
          }
        }
        navigate(destination, { replace: true })
      }
    } catch (err) {
      setError(err.message || 'Unable to authenticate in this environment.')
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleDemoSignIn = async (account) => {
    if (isSubmitting) return

    setIsSubmitting(true)
    setActiveRole(account.role)
    setError('')

    try {
      // In live backend mode, authenticate directly via backend API
      if (!isMockEnabled()) {
        const loginResult = await login({
          identifier: account.email,
          email: account.email,
          password: account.password,
        })
        if (!loginResult.success) {
          setError(loginResult.message || 'Unable to authenticate demo account.')
          return
        }
        navigate(account.destination, { replace: true })
        return
      }

      // 1. Look for an existing seeded demo account in memory or storage
      const existingAccount =
        users.find((u) => u.email === account.email.trim().toLowerCase()) ||
        (() => {
          try {
            const stored = JSON.parse(localStorage.getItem('rakshapath_demo_users') || '[]')
            return stored.find((u) => u.email === account.email.trim().toLowerCase())
          } catch {
            return null
          }
        })()

      // 2. If it does not exist, provision via standard PBKDF2 registration path
      if (!existingAccount) {
        const regResult = await register({
          name: account.name,
          email: account.email,
          password: account.password,
          role: account.role,
        })

        if (!regResult.success) {
          setError(regResult.message || 'Unable to provision demo account.')
          return
        }
      } else {
        // 3. If account exists, authenticate through standard login function
        const loginResult = await login({
          email: account.email,
          password: account.password,
        })

        if (!loginResult.success) {
          setError(loginResult.message || 'Unable to authenticate demo account.')
          return
        }
      }

      // 4. Navigate to the verified role dashboard
      navigate(account.destination, { replace: true })
    } catch (err) {
      setError(err.message || 'Authentication error encountered.')
    } finally {
      setIsSubmitting(false)
      setActiveRole(null)
    }
  }

  return (
    <AuthShell>
      <div className="auth-brand-header">
        <Logo variant="full" size={190} />
      </div>

      {/* Portal Selection Tabs (Standard vs Police Portal) */}
      <div
        className="auth-portal-selector"
        role="tablist"
        aria-label="Login portal selection"
        style={{
          display: 'flex',
          gap: 6,
          marginBottom: 20,
          background: 'rgba(255, 255, 255, 0.04)',
          padding: 4,
          borderRadius: 10,
          border: '1px solid var(--line)',
        }}
      >
        <button
          type="button"
          role="tab"
          aria-selected={portal !== 'police'}
          className={`btn ${portal !== 'police' ? 'btn-secondary' : 'btn-quiet'}`}
          style={{
            flex: 1,
            minHeight: 36,
            fontSize: 12,
            padding: '4px 10px',
            borderColor: portal !== 'police' ? 'var(--accent)' : 'transparent',
          }}
          onClick={() => handlePortalChange('standard')}
        >
          <User size={13} style={{ marginRight: 5, verticalAlign: '-1px' }} />
          Standard Login
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={portal === 'police'}
          className={`btn ${portal === 'police' ? 'btn-secondary' : 'btn-quiet'}`}
          style={{
            flex: 1,
            minHeight: 36,
            fontSize: 12,
            padding: '4px 10px',
            borderColor: portal === 'police' ? 'var(--accent)' : 'transparent',
            color: portal === 'police' ? 'var(--accent)' : undefined,
          }}
          onClick={() => handlePortalChange('police')}
        >
          <Shield size={13} style={{ marginRight: 5, verticalAlign: '-1px' }} />
          Police Portal
        </button>
      </div>

      <div className="auth-eyebrow">
        {portal === 'police' ? (
          <>
            <Shield size={13} /> POLICE OPERATIONS PORTAL
          </>
        ) : (
          <>
            <ShieldCheck size={13} /> WELCOME BACK
          </>
        )}
      </div>

      <h2 className="auth-title">
        {portal === 'police' ? 'Police & Operator Login' : 'Sign in to your space.'}
      </h2>
      <p className="auth-lead">
        {portal === 'police'
          ? 'Authorized personnel access for SOS triage, incident dispatch, and emergency operations.'
          : 'Pick up right where your journey begins.'}
      </p>

      {portal === 'police' && (
        <div
          className="police-demo-helper"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            padding: '8px 12px',
            borderRadius: 8,
            background: 'rgba(45, 226, 176, 0.06)',
            border: '1px solid rgba(45, 226, 176, 0.2)',
            fontSize: 12,
            marginBottom: 16,
          }}
        >
          <div style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>
            <span style={{ color: 'var(--text-muted)' }}>Demo: </span>
            <strong style={{ color: 'var(--text)' }}>police.demo@rakshapath.local</strong>
          </div>
          <button
            type="button"
            className="btn btn-quiet"
            style={{ fontSize: 11, padding: '3px 8px', minHeight: 26, flexShrink: 0 }}
            onClick={() => {
              setEmail('police.demo@rakshapath.local')
              setPassword('DemoPolicePassword123!')
              setError('')
            }}
          >
            Use Demo Login
          </button>
        </div>
      )}

      <form onSubmit={submit} className="grid auth-form" style={{ gap: 16 }} noValidate>
        <div className="field">
          <label htmlFor="login-email">Email address</label>
          <div className="auth-input-wrapper">
            <Mail size={16} className="auth-input-icon" />
            <input
              className="input auth-input"
              id="login-email"
              type="text"
              inputMode="email"
              value={email}
              disabled={isSubmitting}
              onChange={(event) => {
                setEmail(event.target.value)
                setError('')
              }}
              placeholder="you@example.com"
              autoComplete="username"
              required
            />
          </div>
        </div>

        <div className="field">
          <div className="auth-field-header">
            <label htmlFor="login-password">Password</label>
            <Link
              to="/forgot-password"
              className="auth-secondary-link"
              onClick={() => onNavigate?.('Forgot Password')}
            >
              Forgot password?
            </Link>
          </div>
          <div className="auth-input-wrapper">
            <LockKeyhole size={16} className="auth-input-icon" />
            <input
              className="input auth-input auth-password-input"
              id="login-password"
              type={showPassword ? 'text' : 'password'}
              value={password}
              disabled={isSubmitting}
              onChange={(event) => {
                setPassword(event.target.value)
                setError('')
              }}
              placeholder="Enter your password"
              autoComplete="current-password"
              required
            />
            <button
              className="auth-password-toggle"
              type="button"
              disabled={isSubmitting}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              onClick={() => setShowPassword((shown) => !shown)}
            >
              {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
          </div>
        </div>

        {error && (
          <p role="alert" className="auth-error-message">
            {error}
          </p>
        )}

        <button
          className="btn btn-primary auth-submit-btn"
          type="submit"
          disabled={isSubmitting}
        >
          {isSubmitting && !activeRole ? 'Continuing...' : (
            <>
              Continue <ArrowRight size={15} />
            </>
          )}
        </button>
      </form>

      {/* Demo Accounts Section (FR-100 - enabled only in mock/demo mode) */}
      {isMockEnabled() && (
        <div className="demo-accounts-section">
          <div className="demo-accounts-divider">
            <span>Demo accounts</span>
          </div>
          <p className="demo-accounts-hint">
            Instant access with pre-configured demonstration roles:
          </p>
          <div className="demo-accounts-grid">
            {DEMO_ACCOUNTS.map((account) => {
              const Icon = ROLE_ICONS[account.role] || User
              return (
                <button
                  key={account.role}
                  type="button"
                  className="demo-account-btn"
                  aria-label={account.accessibleName}
                  disabled={isSubmitting}
                  onClick={() => handleDemoSignIn(account)}
                >
                  <Icon size={16} aria-hidden="true" className="demo-chip-icon" />
                  <span>
                    {isSubmitting && activeRole === account.role
                      ? 'Signing in...'
                      : account.label}
                  </span>
                </button>
              )
            })}
          </div>
        </div>
      )}

      <div className="auth-footer">
        <div>
          <span className="auth-footer-text">New to RakshaPath?</span>{' '}
          <Link
            to="/register"
            className="auth-accent-link"
            onClick={() => onNavigate?.('Register')}
          >
            Create an account
          </Link>
        </div>
        <div style={{ marginTop: 12, paddingTop: 10, borderTop: '1px solid rgba(255, 255, 255, 0.06)' }}>
          {portal === 'police' ? (
            <button
              type="button"
              className="auth-accent-link"
              style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, font: 'inherit' }}
              onClick={() => handlePortalChange('standard')}
            >
              ← Back to Traveller & Family Login
            </button>
          ) : (
            <>
              <span className="auth-footer-text">Law enforcement officer or operator?</span>{' '}
              <button
                type="button"
                className="auth-accent-link"
                style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, font: 'inherit' }}
                onClick={() => handlePortalChange('police')}
              >
                Police Portal
              </button>
            </>
          )}
        </div>
      </div>
    </AuthShell>
  )
}

export default Login
