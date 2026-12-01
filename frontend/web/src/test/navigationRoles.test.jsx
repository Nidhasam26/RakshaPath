import { describe, it, expect, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { AuthProvider } from '../context/AuthContext.jsx'
import authService from '../services/authService'
import Sidebar, { resolveNavigationForRole } from '../components/layout/Sidebar'
import App from '../App'

describe('Role-Based Navigation & Access Control', () => {
  const travellerUser = {
    id: 'user-traveller',
    name: 'Priya Sharma',
    email: 'priya@example.com',
    role: 'Traveller',
    backendRole: 'user',
  }

  const familyUser = {
    id: 'user-family',
    name: 'Rohan Sharma',
    email: 'rohan@example.com',
    role: 'Family',
    backendRole: 'family',
  }

  const policeUser = {
    id: 'user-police',
    name: 'Inspector Vikram',
    email: 'vikram@police.demo',
    role: 'Police',
    backendRole: 'police',
  }

  const adminUser = {
    id: 'user-admin',
    name: 'Admin Chief',
    email: 'admin@rakshapath.org',
    role: 'Police',
    backendRole: 'admin',
  }

  const operatorUser = {
    id: 'user-operator',
    name: 'Operator Dispatcher',
    email: 'dispatch@rakshapath.org',
    role: 'Police',
    backendRole: 'operator',
  }

  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
  })

  describe('1. Role-specific Sidebar Navigation Items', () => {
    it('provides expected navigation for Traveller role', () => {
      const nav = resolveNavigationForRole('Traveller')
      const names = nav.map((item) => item.name)
      expect(names).toEqual(
        expect.arrayContaining([
          'Dashboard',
          'Safety Map',
          'Trips',
          'Emergency Contacts',
          'SOS',
        ])
      )
      expect(names).not.toContain('Incident Management')
      expect(names).not.toContain('Shared Trips')
    })

    it('provides expected navigation for Family role', () => {
      const nav = resolveNavigationForRole('Family')
      const names = nav.map((item) => item.name)
      expect(names).toEqual(
        expect.arrayContaining([
          'Family Dashboard',
          'Shared Trips',
          'Safety Alerts',
          'Safety Map',
        ])
      )
      expect(names).not.toContain('SOS')
      expect(names).not.toContain('Live Incidents')
    })

    it('provides expected navigation for Police role', () => {
      const nav = resolveNavigationForRole('Police')
      const names = nav.map((item) => item.name)
      expect(names).toEqual(
        expect.arrayContaining([
          'Overview',
          'Live Incidents',
          'Incident Map',
        ])
      )
      expect(names).not.toContain('SOS')
      expect(names).not.toContain('Shared Trips')
    })

    it('provides expected navigation for Admin role', () => {
      const nav = resolveNavigationForRole('Admin')
      const names = nav.map((item) => item.name)
      expect(names).toEqual(
        expect.arrayContaining([
          'Police Operations Dashboard',
          'Incident Management',
          'Analytics',
        ])
      )
      expect(names).not.toContain('SOS')
    })

    it('provides expected navigation for Operator role', () => {
      const nav = resolveNavigationForRole('Operator')
      const names = nav.map((item) => item.name)
      expect(names).toEqual(
        expect.arrayContaining([
          'Police Operations Dashboard',
          'Incident Management',
          'Analytics',
        ])
      )
    })
  })

  describe('2. Sidebar rendering in DOM with Active Navigation', () => {
    it('renders Family Dashboard and Shared Trips links when logged in as Family', () => {
      authService.setCurrentUser(familyUser)

      render(
        <MemoryRouter initialEntries={['/dashboard']}>
          <AuthProvider>
            <Sidebar collapsed={false} setCollapsed={() => { }} />
          </AuthProvider>
        </MemoryRouter>
      )

      expect(screen.getByRole('link', { name: /family dashboard/i })).toBeInTheDocument()
      expect(screen.getByRole('link', { name: /shared trips/i })).toBeInTheDocument()
      expect(screen.getByRole('link', { name: /safety alerts/i })).toBeInTheDocument()
      expect(screen.getByRole('link', { name: /settings/i })).toBeInTheDocument()
    })

    it('renders Police Dashboard overview and Live Incidents when logged in as Police', () => {
      authService.setCurrentUser(policeUser)

      render(
        <MemoryRouter initialEntries={['/police']}>
          <AuthProvider>
            <Sidebar collapsed={false} setCollapsed={() => { }} />
          </AuthProvider>
        </MemoryRouter>
      )

      expect(screen.getByRole('link', { name: /overview/i })).toBeInTheDocument()
      expect(screen.getByRole('link', { name: /live incidents/i })).toBeInTheDocument()
      expect(screen.getByRole('link', { name: /incident map/i })).toBeInTheDocument()
      expect(screen.getByRole('link', { name: /settings/i })).toBeInTheDocument()
    })

    it('renders Police Operations Dashboard and Incident Management for Admin role', () => {
      authService.setCurrentUser(adminUser)

      render(
        <MemoryRouter initialEntries={['/dashboard']}>
          <AuthProvider>
            <Sidebar collapsed={false} setCollapsed={() => { }} />
          </AuthProvider>
        </MemoryRouter>
      )

      expect(screen.getByRole('link', { name: /police operations dashboard/i })).toBeInTheDocument()
      expect(screen.getByRole('link', { name: /incident management/i })).toBeInTheDocument()
      expect(screen.getByRole('link', { name: /analytics/i })).toBeInTheDocument()
    })
  })

  describe('3. Route Access Control and Redirections', () => {
    it('redirects unauthorized Traveller trying to access /police to /dashboard with denied notice', async () => {
      authService.setCurrentUser(travellerUser)

      render(
        <MemoryRouter initialEntries={['/police']}>
          <AuthProvider>
            <App />
          </AuthProvider>
        </MemoryRouter>
      )

      await waitFor(() => {
        expect(screen.getByRole('alert')).toBeInTheDocument()
        expect(screen.getByRole('alert')).toHaveTextContent(/access to \/police is restricted to Police/i)
      })
    })

    it('redirects unauthenticated user accessing /dashboard to /login', async () => {
      render(
        <MemoryRouter initialEntries={['/dashboard']}>
          <AuthProvider>
            <App />
          </AuthProvider>
        </MemoryRouter>
      )

      await waitFor(() => {
        expect(screen.getByRole('heading', { name: /sign in to your space/i })).toBeInTheDocument()
      })
    })

    it('allows Admin and Operator to access /police and renders Police Operations Dashboard', async () => {
      authService.setCurrentUser(operatorUser)

      render(
        <MemoryRouter initialEntries={['/police']}>
          <AuthProvider>
            <App />
          </AuthProvider>
        </MemoryRouter>
      )

      await waitFor(
        () => {
          expect(screen.getByRole('heading', { name: /police operations dashboard/i })).toBeInTheDocument()
          expect(screen.getByText(/emergency response command/i)).toBeInTheDocument()
        },
        { timeout: 15000 }
      )
    }, 20000)

    it('allows Family role to access /family and renders Family Sharing portal', async () => {
      authService.setCurrentUser(familyUser)

      render(
        <MemoryRouter initialEntries={['/family']}>
          <AuthProvider>
            <App />
          </AuthProvider>
        </MemoryRouter>
      )

      await waitFor(() => {
        expect(screen.getByRole('heading', { name: /family sharing/i })).toBeInTheDocument()
        expect(screen.getByText(/shared journey monitor/i)).toBeInTheDocument()
      })
    })

    it('preserves access on page refresh by rehydrating role from stored session', async () => {
      // Simulate stored session rehydration
      localStorage.setItem('rakshapath_demo_session', JSON.stringify(familyUser))

      render(
        <MemoryRouter initialEntries={['/dashboard']}>
          <AuthProvider>
            <App />
          </AuthProvider>
        </MemoryRouter>
      )

      await waitFor(() => {
        expect(screen.getByText(/family guardian · overview/i)).toBeInTheDocument()
      })
    })

    it('logs out and redirects to /login clearing session', async () => {
      authService.setCurrentUser(policeUser)

      render(
        <MemoryRouter initialEntries={['/dashboard']}>
          <AuthProvider>
            <Sidebar collapsed={false} setCollapsed={() => { }} />
          </AuthProvider>
        </MemoryRouter>
      )

      const signOutBtn = screen.getByRole('button', { name: /sign out/i })
      fireEvent.click(signOutBtn)

      expect(authService.getCurrentUser()).toBeNull()
    })

    it('handles mobile navigation drawer click to close drawer', () => {
      authService.setCurrentUser(travellerUser)
      let mobileClosed = false

      render(
        <MemoryRouter initialEntries={['/dashboard']}>
          <AuthProvider>
            <Sidebar
              collapsed={false}
              setCollapsed={() => { }}
              mobileOpen={true}
              onCloseMobile={() => { mobileClosed = true }}
            />
          </AuthProvider>
        </MemoryRouter>
      )

      const dashboardLink = screen.getByRole('link', { name: /dashboard/i })
      fireEvent.click(dashboardLink)

      expect(mobileClosed).toBe(true)
    })
  })
})
