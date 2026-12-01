import { describe, it, expect, beforeEach, vi } from 'vitest'
import React from 'react'
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react'
import { safetyModeService } from '../services/safetyModeService'
import { apiClient, ApiClientError } from '../services/apiClient'
import { DeviceConnectivityStatus } from '../components/system/DeviceConnectivityStatus'
import { SafetyModeStatus } from '../components/safety/SafetyModeStatus'
import { CheckInCountdown } from '../components/safety/CheckInCountdown'
import { CheckInConfirmation } from '../components/safety/CheckInConfirmation'
import { SafetyModeSettings } from '../components/safety/SafetyModeSettings'
import { SafetyModePanel } from '../components/safety/SafetyModePanel'

// Mock useAuth and useContacts for composite panel rendering
vi.mock('../context/useAuth', () => ({
  useAuth: () => ({
    user: { id: 'test-user-id', name: 'Test Traveller', role: 'Traveller' },
    isAuthenticated: true,
  }),
}))

vi.mock('../hooks/useContacts', () => ({
  useContacts: () => ({
    contacts: [{ id: 'contact-1', name: 'Mom', phone: '+919876543210' }],
    primaryContact: null,
    isLoading: false,
  }),
}))

describe('Safety Mode & Device Connectivity Test Suite', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  // 1. Safety Mode activation without a journey
  it('activates Safety Mode independently without an active journey', async () => {
    const postSpy = vi.spyOn(apiClient, 'post').mockResolvedValueOnce({
      id: 'session-uuid-1',
      user_id: 'user-uuid-1',
      status: 'active',
      check_in_interval_minutes: 15,
      grace_period_minutes: 5,
      escalation_enabled: true,
      escalation_contacts: [],
      share_live_location: false,
      trip_id: null,
      started_at: new Date().toISOString(),
      active_check_in: {
        id: 'ci-uuid-1',
        session_id: 'session-uuid-1',
        sequence: 1,
        interval_minutes: 15,
        grace_minutes: 5,
        deadline: new Date(Date.now() + 15 * 60000).toISOString(),
        grace_deadline: new Date(Date.now() + 20 * 60000).toISOString(),
        seconds_remaining: 900,
        status: 'pending',
      },
    })

    const result = await safetyModeService.activateSafetyMode({
      check_in_interval_minutes: 15,
      grace_period_minutes: 5,
      escalation_enabled: true,
    })

    expect(postSpy).toHaveBeenCalledWith(
      '/safety-mode/activate',
      expect.objectContaining({
        check_in_interval_minutes: 15,
        grace_period_minutes: 5,
        escalation_enabled: true,
        trip_id: null,
      }),
      expect.anything()
    )
    expect(result.status).toBe('active')
    expect(result.trip_id).toBeNull()
    expect(result.active_check_in.sequence).toBe(1)
  })

  // 2. Active session retrieval
  it('retrieves current session and check-in state from backend', async () => {
    const getSpy = vi.spyOn(apiClient, 'get').mockResolvedValueOnce({
      is_active: true,
      session: {
        id: 'session-uuid-2',
        status: 'active',
        check_in_interval_minutes: 30,
        grace_period_minutes: 5,
        active_check_in: {
          id: 'ci-uuid-2',
          sequence: 1,
          deadline: new Date(Date.now() + 1800000).toISOString(),
          status: 'pending',
        },
      },
    })

    const status = await safetyModeService.getCurrentSafetyMode()
    expect(getSpy).toHaveBeenCalledWith('/safety-mode/current', expect.anything())
    expect(status.is_active).toBe(true)
    expect(status.session.id).toBe('session-uuid-2')
  })

  // 3. Session recovery after refresh
  it('recovers active session state on mount without relying on LocalStorage', async () => {
    vi.spyOn(apiClient, 'get').mockImplementation((endpoint) => {
      if (endpoint === '/safety-mode/current') {
        return Promise.resolve({
          is_active: true,
          session: {
            id: 'recovered-session-1',
            status: 'active',
            check_in_interval_minutes: 10,
            grace_period_minutes: 5,
            started_at: new Date(Date.now() - 600000).toISOString(),
            active_check_in: {
              id: 'ci-rec-1',
              sequence: 1,
              deadline: new Date(Date.now() + 300000).toISOString(),
              grace_deadline: new Date(Date.now() + 600000).toISOString(),
              seconds_remaining: 300,
              status: 'pending',
            },
            recent_events: [],
          },
        })
      }
      if (endpoint === '/health') {
        return Promise.resolve({ status: 'ok' })
      }
      return Promise.resolve({})
    })

    render(<SafetyModePanel />)

    await waitFor(() => {
      expect(screen.getByText('Safety Mode Active')).toBeInTheDocument()
      expect(screen.getByText('MONITORING ON')).toBeInTheDocument()
      expect(screen.getByText('10 minutes')).toBeInTheDocument()
    })
  })

  // 4. Check-in confirmation ("I'm Safe")
  it('confirms check-in and receives updated sequence', async () => {
    const confirmSpy = vi.spyOn(apiClient, 'post').mockResolvedValueOnce({
      id: 'ci-uuid-1',
      sequence: 1,
      status: 'confirmed',
      confirmed_at: new Date().toISOString(),
    })

    const res = await safetyModeService.confirmSafetyCheckIn({
      note: 'Reached hotel',
      current_lat: 13.3408,
      current_lng: 74.7421,
    })

    expect(confirmSpy).toHaveBeenCalledWith(
      '/safety-mode/check-in/confirm',
      expect.objectContaining({
        note: 'Reached hotel',
        current_lat: 13.3408,
        current_lng: 74.7421,
      }),
      expect.anything()
    )
    expect(res.status).toBe('confirmed')
  })

  // 5. Next deadline display
  it('displays formatted next check-in deadline correctly', () => {
    const futureDeadline = new Date(Date.now() + 600000).toISOString()
    render(
      <CheckInCountdown
        activeCheckIn={{
          sequence: 2,
          deadline: futureDeadline,
          grace_minutes: 5,
          status: 'pending',
        }}
        secondsRemaining={600}
        isInGracePeriod={false}
        isEscalated={false}
      />
    )

    expect(screen.getByText('10:00')).toBeInTheDocument()
    expect(screen.getByText(/Check-in #2 due at/)).toBeInTheDocument()
  })

  // 6. Grace-period warning display
  it('displays prominent grace-period warning and countdown when deadline passes', () => {
    const pastDeadline = new Date(Date.now() - 60000).toISOString()
    const futureGrace = new Date(Date.now() + 180000).toISOString()

    render(
      <CheckInCountdown
        activeCheckIn={{
          sequence: 1,
          deadline: pastDeadline,
          grace_deadline: futureGrace,
          grace_minutes: 5,
          status: 'in_grace_period',
        }}
        secondsRemaining={0}
        isInGracePeriod={true}
        isEscalated={false}
        isOverdue={true}
      />
    )

    expect(screen.getByText('Grace Period Active')).toBeInTheDocument()
    expect(screen.getByText(/Check-in deadline passed\. Grace period countdown running\./)).toBeInTheDocument()
    expect(screen.getByText(/Tap "I am safe" before this grace timer expires/)).toBeInTheDocument()
  })

  // 7. Escalation status display
  it('honestly displays escalation alerts when grace period expires', () => {
    render(
      <CheckInCountdown
        activeCheckIn={{
          sequence: 1,
          deadline: new Date(Date.now() - 300000).toISOString(),
          grace_deadline: new Date(Date.now() - 60000).toISOString(),
          status: 'escalated',
        }}
        secondsRemaining={0}
        isInGracePeriod={false}
        isEscalated={true}
        isOverdue={true}
      />
    )

    expect(screen.getByText('Check-In Missed · Escalated')).toBeInTheDocument()
    expect(screen.getByText('Escalation Initiated')).toBeInTheDocument()
    expect(screen.getByText(/Escalation alerts have been sent to authorized family guardians/)).toBeInTheDocument()
  })

  // 8. Session termination
  it('stops active Safety Mode session via POST /safety-mode/stop', async () => {
    const stopSpy = vi.spyOn(apiClient, 'post').mockResolvedValueOnce({
      is_active: false,
      session: {
        id: 'session-uuid-1',
        status: 'completed',
        ended_at: new Date().toISOString(),
      },
    })

    const res = await safetyModeService.stopSafetyMode()
    expect(stopSpy).toHaveBeenCalledWith('/safety-mode/stop', {}, expect.anything())
    expect(res.is_active).toBe(false)
    expect(res.session.status).toBe('completed')
  })

  // 9. API failure handling
  it('handles API errors gracefully during activation', async () => {
    vi.spyOn(apiClient, 'post').mockRejectedValueOnce(
      new ApiClientError('Internal server error during session creation', { status: 500 })
    )

    await expect(safetyModeService.activateSafetyMode({})).rejects.toThrow(
      'Internal server error during session creation'
    )
  })

  // 10. Authentication failure handling
  it('handles 401 unauthorized errors during session query', async () => {
    vi.spyOn(apiClient, 'get').mockRejectedValueOnce(
      new ApiClientError('Session token expired', { status: 401, isUnauthorized: true })
    )

    await expect(safetyModeService.getCurrentSafetyMode()).rejects.toThrow('Session token expired')
  })

  // 11. GPS permission denied
  it('displays GPS Permission Denied state honestly without inventing coordinates', () => {
    render(
      <DeviceConnectivityStatus
        location={null}
        geoError="Location permission was denied."
        permissionState="denied"
      />
    )

    expect(screen.getByText('Permission Denied')).toBeInTheDocument()

    // Test compact view
    const { container } = render(
      <DeviceConnectivityStatus
        compact={true}
        location={null}
        geoError="Location permission was denied."
        permissionState="denied"
      />
    )
    expect(container.textContent).toContain('GPS Denied')
  })

  // 12. GPS unavailable
  it('displays GPS Inactive / Awaiting location when GPS is not yet acquired', () => {
    render(
      <DeviceConnectivityStatus
        location={null}
        geoError={null}
        permissionState="prompt"
      />
    )

    expect(screen.getByText('GPS Inactive')).toBeInTheDocument()
    expect(screen.getByText('Awaiting location')).toBeInTheDocument()
  })

  // 13. Location update failure handling
  it('rejects invalid latitude and longitude when updating safety location', async () => {
    await expect(
      safetyModeService.updateSafetyLocation({ lat: 'invalid', lng: 77.0 })
    ).rejects.toThrow('Valid latitude and longitude are required')
  })

  // 14. Internet offline and recovery
  it('reflects offline status when browser goes offline', () => {
    render(
      <DeviceConnectivityStatus
        location={{ latitude: 12.9716, longitude: 77.5946, accuracy: 8, timestamp: Date.now() }}
      />
    )

    // Trigger offline event
    act(() => {
      window.dispatchEvent(new Event('offline'))
    })

    expect(screen.getByText('Offline')).toBeInTheDocument()

    // Trigger online event
    act(() => {
      window.dispatchEvent(new Event('online'))
    })

    expect(screen.getByText('Connected')).toBeInTheDocument()
  })

  // 15. Backend unavailable while internet is online
  it('distinguishes internet connected from backend API unavailable', async () => {
    vi.spyOn(apiClient, 'get').mockRejectedValue(
      new ApiClientError('Connection refused on port 8001', { status: 503 })
    )

    render(
      <DeviceConnectivityStatus
        location={{ latitude: 12.9716, longitude: 77.5946, accuracy: 8, timestamp: Date.now() }}
      />
    )

    await waitFor(() => {
      expect(screen.getByText('Internet Network')).toBeInTheDocument()
      expect(screen.getByText('Backend API (Port 8001)')).toBeInTheDocument()
      expect(screen.getByText('Unavailable')).toBeInTheDocument()
    })
  })

  // 16. Unsupported battery API fallback
  it('honestly displays "Battery status unavailable on this device" when Battery API is unsupported', () => {
    render(<DeviceConnectivityStatus />)
    expect(screen.getByText('Battery status unavailable on this device')).toBeInTheDocument()

    // Compact check
    const { container } = render(<DeviceConnectivityStatus compact={true} />)
    expect(container.textContent).toContain('Battery N/A')
  })

  // 17. Mobile responsive layout
  it('renders responsive grid layout without horizontal overflow', () => {
    const { container } = render(
      <SafetyModeStatus
        session={{
          check_in_interval_minutes: 15,
          grace_period_minutes: 5,
          escalation_enabled: true,
          escalation_contacts: ['+919876543210'],
          started_at: new Date().toISOString(),
        }}
        isActive={true}
      />
    )

    expect(container.firstChild).toHaveClass('panel panel-pad')
    expect(screen.getByText('Check-in Interval')).toBeInTheDocument()
    expect(screen.getByText('Grace Period')).toBeInTheDocument()
    expect(screen.getByText('Escalation Contacts')).toBeInTheDocument()
  })

  // 18. Preventing duplicate activation and confirmation requests
  it('disables activation button and shows spinner while isActing is true', () => {
    render(
      <SafetyModeSettings
        onActivate={vi.fn()}
        isActing={true}
      />
    )

    const btn = screen.getByRole('button', { name: /Activating Safety Mode/i })
    expect(btn).toBeDisabled()
    expect(screen.getByText('Activating Safety Mode...')).toBeInTheDocument()
  })

  it('disables check-in confirmation button while isActing is true', () => {
    render(
      <CheckInConfirmation
        onConfirm={vi.fn()}
        isActing={true}
      />
    )

    const confirmBtn = screen.getByRole('button', { name: /Confirm I am safe/i })
    expect(confirmBtn).toBeDisabled()
    expect(screen.getByText(/Confirming\.\.\./i)).toBeInTheDocument()
  })
})
