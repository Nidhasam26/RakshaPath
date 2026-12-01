import { useEffect, useState } from 'react'
import {
  CheckCircle2,
  ClipboardList,
  Plus,
  RefreshCw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  UserX,
  Users,
} from 'lucide-react'
import { useAuth } from '../../context/useAuth'
import PageHeader, { CardTitle } from '../../components/PageHeader'
import adminService from '../../services/adminService'
import { isMockEnabled } from '../../config/apiConfig'

function formatDate(ts) {
  if (!ts) return '—'
  try {
    return new Intl.DateTimeFormat(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ts))
  } catch {
    return String(ts)
  }
}

function AdminManagement({ section = 'accounts' }) {
  const { user } = useAuth()
  const isMock = isMockEnabled()

  const [accounts, setAccounts] = useState([])
  const [auditLogs, setAuditLogs] = useState([])
  const [roleFilter, setRoleFilter] = useState(section === 'police' ? 'police' : 'all')
  const [isLoading, setIsLoading] = useState(!isMock)
  const [error, setError] = useState('')
  const [statusNotice, setStatusNotice] = useState('')

  const [policeForm, setPoliceForm] = useState({
    name: '',
    email: '',
    phone: '',
    role: 'police',
    badgeNumber: '',
    station: '',
    password: '',
  })
  const [provisionState, setProvisionState] = useState({
    submitting: false,
    error: '',
    success: '',
  })

  useEffect(() => {
    setRoleFilter(section === 'police' ? 'police' : 'all')
  }, [section])

  const loadData = async () => {
    if (isMock) return
    setIsLoading(true)
    setError('')
    try {
      if (section === 'audit') {
        const logs = await adminService.listAuditLogs({ limit: 100 })
        setAuditLogs(logs || [])
      } else {
        const effectiveRole = section === 'police' ? (roleFilter === 'operator' ? 'operator' : 'police') : roleFilter
        const list = await adminService.listAccounts({ role: effectiveRole })
        setAccounts(list || [])
      }
    } catch (err) {
      setError(err.message || 'Unable to load administrative records.')
    } finally {
      setIsLoading(false)
    }
  }

  useEffect(() => {
    loadData()
  }, [section, roleFilter, isMock])

  const handleProvisionSubmit = async (e) => {
    e.preventDefault()
    if (provisionState.submitting) return
    setProvisionState({ submitting: true, error: '', success: '' })

    if (policeForm.password.length < 8) {
      return setProvisionState({
        submitting: false,
        error: 'Initial officer password must be at least 8 characters.',
        success: '',
      })
    }
    if (policeForm.role === 'police' && !policeForm.badgeNumber.trim()) {
      return setProvisionState({
        submitting: false,
        error: 'Badge number is required when provisioning a police officer account.',
        success: '',
      })
    }

    try {
      const created = await adminService.provisionPoliceAccount(policeForm)
      setPoliceForm({
        name: '',
        email: '',
        phone: '',
        role: 'police',
        badgeNumber: '',
        station: '',
        password: '',
      })
      setProvisionState({
        submitting: false,
        error: '',
        success: `Provisioned ${created.role} account for ${created.name} (${created.email}).`,
      })
      loadData()
    } catch (err) {
      setProvisionState({
        submitting: false,
        error: err.message || 'Failed to provision police account.',
        success: '',
      })
    }
  }

  const handleToggleStatus = async (acct) => {
    setStatusNotice('')
    setError('')
    try {
      const nextActive = !acct.is_active
      await adminService.updateAccountStatus(acct.id, {
        isActive: nextActive,
        reason: nextActive ? 'Reactivated by administrator' : 'Deactivated by administrator',
      })
      setStatusNotice(
        `${acct.name} (${acct.email || acct.phone}) is now ${nextActive ? 'active' : 'deactivated'}.`
      )
      loadData()
    } catch (err) {
      setError(err.message || 'Could not update account status.')
    }
  }

  const headerConfig = {
    accounts: {
      eyebrow: 'Administration · User Directory',
      title: 'Account Management',
      description: 'Review registered Traveller, Family Guardian, Police, and Operator accounts and manage active status.',
    },
    police: {
      eyebrow: 'Administration · Law Enforcement Access',
      title: 'Police Account Management',
      description: 'Provision authorized Police Officer and Dispatch Operator accounts. Public police registration is disabled.',
    },
    audit: {
      eyebrow: 'Administration · Security Governance',
      title: 'Audit Logs',
      description: 'Immutable record of administrative account provisioning, activations, and deactivations.',
    },
  }[section] || {
    eyebrow: 'Administration',
    title: 'Account Management',
    description: 'Manage RakshaPath accounts.',
  }

  return (
    <>
      <PageHeader
        eyebrow={headerConfig.eyebrow}
        title={headerConfig.title}
        description={headerConfig.description}
        action={
          !isMock && (
            <button type="button" className="btn btn-quiet" onClick={loadData} disabled={isLoading}>
              <RefreshCw size={14} /> {isLoading ? 'Loading...' : 'Refresh'}
            </button>
          )
        }
      />

      {isMock && (
        <div className="notice" style={{ marginBottom: 16 }}>
          <ShieldAlert size={15} />
          <span>
            Administrative account provisioning and audit logs require live FastAPI backend mode (`VITE_USE_MOCK=false`).
          </span>
        </div>
      )}

      {error && (
        <div className="notice" role="alert" style={{ marginBottom: 16, borderColor: 'var(--coral)' }}>
          <ShieldAlert size={15} color="var(--coral)" />
          <span>{error}</span>
        </div>
      )}

      {statusNotice && (
        <div className="notice" role="status" style={{ marginBottom: 16, borderColor: 'var(--accent)' }}>
          <CheckCircle2 size={15} color="var(--accent)" />
          <span>{statusNotice}</span>
        </div>
      )}

      {section === 'police' && (
        <section className="grid main-split" style={{ marginBottom: 16 }}>
          <article className="panel panel-pad">
            <CardTitle
              title="Provision Police or Operator Account"
              detail="Admin-authorized onboarding with unique badge identifier"
            />
            <form onSubmit={handleProvisionSubmit} className="grid" style={{ gap: 12, marginTop: 10 }}>
              <div className="form-grid">
                <div className="field">
                  <label htmlFor="police-name">Officer full name</label>
                  <input
                    id="police-name"
                    className="input"
                    value={policeForm.name}
                    onChange={(e) => setPoliceForm((p) => ({ ...p, name: e.target.value }))}
                    placeholder="Inspector Kavita Rao"
                    required
                  />
                </div>
                <div className="field">
                  <label htmlFor="police-role">Operational role</label>
                  <select
                    id="police-role"
                    className="select"
                    value={policeForm.role}
                    onChange={(e) => setPoliceForm((p) => ({ ...p, role: e.target.value }))}
                  >
                    <option value="police">Police Officer</option>
                    <option value="operator">Dispatch Operator</option>
                  </select>
                </div>
              </div>

              <div className="form-grid">
                <div className="field">
                  <label htmlFor="police-email">Official email</label>
                  <input
                    id="police-email"
                    className="input"
                    type="email"
                    value={policeForm.email}
                    onChange={(e) => setPoliceForm((p) => ({ ...p, email: e.target.value }))}
                    placeholder="officer@police.gov.in"
                    required
                  />
                </div>
                <div className="field">
                  <label htmlFor="police-phone">Contact phone (optional)</label>
                  <input
                    id="police-phone"
                    className="input"
                    type="tel"
                    value={policeForm.phone}
                    onChange={(e) => setPoliceForm((p) => ({ ...p, phone: e.target.value }))}
                    placeholder="+91 98765 43210"
                  />
                </div>
              </div>

              <div className="form-grid">
                <div className="field">
                  <label htmlFor="police-badge">
                    Badge / Operator ID {policeForm.role === 'police' ? '(required)' : '(optional)'}
                  </label>
                  <input
                    id="police-badge"
                    className="input"
                    value={policeForm.badgeNumber}
                    onChange={(e) => setPoliceForm((p) => ({ ...p, badgeNumber: e.target.value }))}
                    placeholder="KA-BLR-104"
                    required={policeForm.role === 'police'}
                  />
                </div>
                <div className="field">
                  <label htmlFor="police-station">Station / Control room</label>
                  <input
                    id="police-station"
                    className="input"
                    value={policeForm.station}
                    onChange={(e) => setPoliceForm((p) => ({ ...p, station: e.target.value }))}
                    placeholder="Indiranagar Precinct"
                  />
                </div>
              </div>

              <div className="field">
                <label htmlFor="police-password">Initial password (min 8 characters)</label>
                <input
                  id="police-password"
                  className="input"
                  type="password"
                  minLength={8}
                  value={policeForm.password}
                  onChange={(e) => setPoliceForm((p) => ({ ...p, password: e.target.value }))}
                  placeholder="Assign strong temporary password"
                  required
                />
              </div>

              {provisionState.error && (
                <p role="alert" style={{ color: 'var(--coral)', fontSize: 11, margin: 0 }}>
                  {provisionState.error}
                </p>
              )}
              {provisionState.success && (
                <p role="status" style={{ color: 'var(--accent)', fontSize: 11, margin: 0 }}>
                  <CheckCircle2 size={13} style={{ verticalAlign: '-2px' }} /> {provisionState.success}
                </p>
              )}

              <button
                type="submit"
                className="btn btn-primary"
                disabled={provisionState.submitting || isMock}
                style={{ justifySelf: 'start' }}
              >
                <Plus size={15} /> {provisionState.submitting ? 'Provisioning...' : 'Provision Account'}
              </button>
            </form>
          </article>

          <article className="panel panel-pad">
            <CardTitle
              title="Security Policy"
              detail="Role isolation and audit controls"
            />
            <div className="grid" style={{ gap: 10, marginTop: 10 }}>
              <div className="row-card">
                <ShieldCheck size={16} color="var(--accent)" />
                <span className="row-main">
                  <strong>No Public Police Registration</strong>
                  <span>Unauthenticated attempts to register police, operator, or admin roles are rejected with HTTP 403.</span>
                </span>
              </div>
              <div className="row-card">
                <Shield size={16} color="var(--accent)" />
                <span className="row-main">
                  <strong>Immediate Revocation</strong>
                  <span>Deactivating an officer account immediately blocks login, REST API access, and live incident WebSockets.</span>
                </span>
              </div>
              <div className="row-card">
                <ClipboardList size={16} color="var(--accent)" />
                <span className="row-main">
                  <strong>Administrative Audit Trail</strong>
                  <span>Every provisioning and status change is recorded with actor ID, target ID, and timestamp.</span>
                </span>
              </div>
            </div>
          </article>
        </section>
      )}

      {section === 'audit' ? (
        <article className="panel panel-pad">
          <CardTitle
            title="Administrative Audit Records"
            detail="Chronological log of account lifecycle actions (sensitive credentials omitted)"
          />
          {auditLogs.length === 0 ? (
            <div className="empty-state" style={{ minHeight: 140 }}>
              <ClipboardList size={22} />
              <strong>No audit entries recorded yet</strong>
              <span>Provisioning and account status updates will appear here automatically.</span>
            </div>
          ) : (
            <div className="grid" style={{ gap: 8, marginTop: 12 }}>
              {auditLogs.map((log) => (
                <div key={log.id} className="row-card" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
                  <span className="row-main">
                    <strong>{log.action.replace(/_/g, ' ').toUpperCase()}</strong>
                    <span style={{ fontSize: 11 }}>
                      Actor: {log.actor_name || log.actor_email || 'Admin'} → Target:{' '}
                      {log.target_name || log.target_email || log.target_user_id}
                    </span>
                    {log.metadata && Object.keys(log.metadata).length > 0 && (
                      <span className="muted" style={{ fontSize: 10 }}>
                        {Object.entries(log.metadata)
                          .filter(([, v]) => v !== null && v !== undefined && v !== '')
                          .map(([k, v]) => `${k}: ${v}`)
                          .join(' · ')}
                      </span>
                    )}
                  </span>
                  <span className="pill" style={{ fontSize: 10 }}>
                    {formatDate(log.created_at)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </article>
      ) : (
        <article className="panel panel-pad">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginBottom: 12 }}>
            <div>
              <h2 style={{ fontSize: 15, margin: 0 }}>
                {section === 'police' ? 'Provisioned Police & Operator Accounts' : 'Registered Accounts'}
              </h2>
              <span className="muted" style={{ fontSize: 11 }}>
                Showing {accounts.length} account(s)
              </span>
            </div>

            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {(section === 'police'
                ? ['police', 'operator']
                : ['all', 'user', 'family', 'police', 'operator', 'admin']
              ).map((r) => (
                <button
                  key={r}
                  type="button"
                  className={`btn ${roleFilter === r ? 'btn-primary' : 'btn-quiet'}`}
                  style={{ fontSize: 11, minHeight: 30, padding: '4px 10px' }}
                  onClick={() => setRoleFilter(r)}
                >
                  {r.toUpperCase()}
                </button>
              ))}
            </div>
          </div>

          {accounts.length === 0 ? (
            <div className="empty-state" style={{ minHeight: 130 }}>
              <Users size={22} />
              <strong>No matching accounts found</strong>
              <span>Try selecting another role filter or provision a new account.</span>
            </div>
          ) : (
            <div className="grid" style={{ gap: 8 }}>
              {accounts.map((acct) => {
                const isSelf = String(acct.id) === String(user?.id)
                return (
                  <div
                    key={acct.id}
                    className="row-card"
                    style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}
                  >
                    <span className="row-main">
                      <strong>
                        {acct.name}{' '}
                        <span className="pill" style={{ fontSize: 9, marginLeft: 6 }}>
                          {acct.role.toUpperCase()}
                        </span>
                      </strong>
                      <span style={{ fontSize: 11 }}>
                        {acct.email || 'No email'} {acct.phone ? `· ${acct.phone}` : ''}
                        {acct.badge_number ? ` · Badge: ${acct.badge_number}` : ''}
                        {acct.station ? ` · ${acct.station}` : ''}
                      </span>
                      <span className="muted" style={{ fontSize: 10 }}>
                        Created {formatDate(acct.created_at)}
                      </span>
                    </span>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span
                        className={`pill ${acct.is_active ? 'pill-accent' : 'pill-coral'}`}
                        style={{ fontSize: 9 }}
                      >
                        {acct.is_active ? 'ACTIVE' : 'DEACTIVATED'}
                      </span>
                      {!isSelf && (
                        <button
                          type="button"
                          className="btn btn-quiet"
                          style={{
                            fontSize: 11,
                            minHeight: 30,
                            color: acct.is_active ? 'var(--coral)' : 'var(--accent)',
                          }}
                          onClick={() => handleToggleStatus(acct)}
                        >
                          {acct.is_active ? (
                            <>
                              <UserX size={13} /> Deactivate
                            </>
                          ) : (
                            <>
                              <UserCheck size={13} /> Activate
                            </>
                          )}
                        </button>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </article>
      )}
    </>
  )
}

export default AdminManagement
