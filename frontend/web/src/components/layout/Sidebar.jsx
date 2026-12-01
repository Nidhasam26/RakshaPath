import {
  Activity,
  Bell,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Compass,
  HeartHandshake,
  LayoutDashboard,
  LogOut,
  Map,
  Phone,
  Route,
  Settings,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Siren,
  Users,
} from 'lucide-react'
import { Link, NavLink, useNavigate } from 'react-router-dom'
import { useAuth } from '../../context/useAuth'
import { Logo } from '../common/Logo'
import { isMockEnabled } from '../../config/apiConfig'

const navigationByRole = {
  Traveller: [
    { name: 'Dashboard', path: '/dashboard', icon: LayoutDashboard },
    { name: 'Safety Mode', path: '/safety-mode', icon: ShieldCheck },
    { name: 'Safety Map', path: '/map', icon: Map },
    { name: 'Trips', path: '/trips', icon: Route },
    { name: 'Emergency Contacts', path: '/contacts', icon: Phone },
    { name: 'SOS', path: '/sos', icon: ShieldAlert },
    { name: 'Safe Places', path: '/safe-places', icon: Compass },
    { name: 'Family Sharing', path: '/family', icon: Users },
    { name: 'Notifications', path: '/notifications', icon: Bell },
  ],
  Family: [
    { name: 'Family Dashboard', path: '/dashboard', icon: LayoutDashboard },
    { name: 'Shared Trips', path: '/family', icon: Route },
    { name: 'Safety Alerts', path: '/family/alerts', icon: Bell },
    { name: 'Connected Travellers', path: '/family/travellers', icon: HeartHandshake },
    { name: 'Safety Map', path: '/map', icon: Map },
  ],
  Police: [
    { name: 'Overview', path: '/dashboard', icon: LayoutDashboard },
    { name: 'Live Incidents', path: '/police?tab=live', icon: Activity },
    { name: 'All Incidents', path: '/police?tab=all', icon: Siren },
    { name: 'Resolved Cases', path: '/police?tab=resolved', icon: ShieldCheck },
    { name: 'Incident Reports', path: '/police?tab=reports', icon: ClipboardList },
    { name: 'Analytics', path: '/police?tab=analytics', icon: Compass },
    { name: 'Incident Map', path: '/map', icon: Map },
    { name: 'Notifications', path: '/notifications', icon: Bell },
  ],
  Admin: [
    { name: 'Police Operations Dashboard', path: '/dashboard', icon: LayoutDashboard },
    { name: 'Incident Management', path: '/police', icon: Activity },
    { name: 'Account Management', path: '/admin/accounts', icon: Users },
    { name: 'Police Account Management', path: '/admin/police-accounts', icon: Shield },
    { name: 'Audit Logs', path: '/admin/audit-logs', icon: ClipboardList },
    { name: 'Analytics', path: '/police', icon: Activity },
  ],
  Operator: [
    { name: 'Police Operations Dashboard', path: '/dashboard', icon: LayoutDashboard },
    { name: 'Incident Management', path: '/police', icon: Activity },
    { name: 'Incident Map', path: '/map', icon: Map },
    { name: 'Analytics', path: '/police', icon: Activity },
    { name: 'Notifications', path: '/notifications', icon: Bell },
  ],
}

export function resolveNavigationForRole(rawRole) {
  const norm = String(rawRole || '').trim().toLowerCase()
  if (norm === 'admin') return navigationByRole.Admin
  if (norm === 'operator') return navigationByRole.Operator
  if (norm === 'police') return navigationByRole.Police
  if (norm === 'family') return navigationByRole.Family
  return navigationByRole.Traveller
}

function Sidebar({ collapsed, setCollapsed, mobileOpen, onCloseMobile }) {
  const { user, logout } = useAuth()
  const navigate = useNavigate()
  const backendRole = String(user?.backendRole || user?.role || 'Traveller').toLowerCase()
  const roleDisplay =
    backendRole === 'admin'
      ? 'Administrator'
      : backendRole === 'operator'
        ? 'Operator'
        : backendRole === 'family'
          ? 'Family Guardian'
          : user?.role || 'Traveller'
  const navigation = resolveNavigationForRole(user?.backendRole || user?.role)
  const initials =
    user?.name
      ?.split(/\s+/)
      .map((part) => part[0])
      .join('')
      .slice(0, 2)
      .toUpperCase() || 'RP'

  const handleLogout = () => {
    logout()
    navigate('/login')
  }

  const handleNavClick = () => {
    if (onCloseMobile) {
      onCloseMobile()
    }
  }

  return (
    <aside
      className={`sidebar ${collapsed ? 'is-collapsed' : ''} ${mobileOpen ? 'mobile-open' : ''}`}
      aria-label="Main navigation"
      role={mobileOpen ? 'dialog' : undefined}
      aria-modal={mobileOpen ? 'true' : undefined}
    >
      <Link to="/dashboard" className="brand" onClick={handleNavClick} aria-label="RakshaPath home">
        <span className="brand-mark">
          <Logo variant="icon" size={34} />
        </span>
        {!collapsed && (
          <span className="brand-text">
            <span className="brand-name">
              <span>Raksha</span>
              <span className="brand-accent">Path</span>
            </span>
          </span>
        )}
      </Link>
      {!collapsed && <p className="sidebar-label">Workspace</p>}
      <nav className="nav-list">
        {navigation.map(({ name, path, icon: Icon }) => (
          <NavLink
            to={path}
            end={path === '/family'}
            className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}
            key={name}
            onClick={handleNavClick}
            title={collapsed ? name : undefined}
          >
            <span className="nav-icon">
              <Icon size={18} />
            </span>
            {!collapsed && <span>{name}</span>}
          </NavLink>
        ))}
      </nav>
      <div className="sidebar-bottom">
        <NavLink
          to="/settings"
          className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}
          onClick={handleNavClick}
          title={collapsed ? 'Settings' : undefined}
        >
          <span className="nav-icon">
            <Settings size={18} />
          </span>
          {!collapsed && <span>Settings</span>}
        </NavLink>
        {!collapsed && (
          <div className="sidebar-user">
            <span className="avatar">{initials}</span>
            <span className="user-meta">
              <strong>{user?.name || 'Traveller'}</strong>
              <span>{roleDisplay}{isMockEnabled() ? ' · Demo account' : ''}</span>
            </span>
          </div>
        )}
        <button className="nav-item" type="button" onClick={handleLogout} title="Sign out">
          <span className="nav-icon">
            <LogOut size={18} />
          </span>
          {!collapsed && <span>Sign out</span>}
        </button>
        <button
          className="nav-item"
          type="button"
          onClick={() => setCollapsed(!collapsed)}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          <span className="nav-icon">
            {collapsed ? <ChevronRight size={18} /> : <ChevronLeft size={18} />}
          </span>
          {!collapsed && <span>Collapse menu</span>}
        </button>
      </div>
    </aside>
  )
}

export default Sidebar
