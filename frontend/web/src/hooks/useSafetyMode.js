import { useState, useEffect, useCallback, useRef } from 'react'
import { safetyModeService } from '../services/safetyModeService'

/**
 * Hook orchestrating Safety Mode session lifecycle, check-in countdown,
 * authoritative deadline synchronization, and GPS streaming.
 */
export function useSafetyMode({ autoFetch = true, syncIntervalMs = 15000 } = {}) {
  const [session, setSession] = useState(null)
  const [activeCheckIn, setActiveCheckIn] = useState(null)
  const [isActive, setIsActive] = useState(false)
  const [isLoading, setIsLoading] = useState(autoFetch)
  const [isActing, setIsActing] = useState(false)
  const [error, setError] = useState(null)
  const [confirmationMessage, setConfirmationMessage] = useState(null)

  // Informational countdown seconds derived from backend deadline
  const [secondsRemaining, setSecondsRemaining] = useState(0)
  const lastSyncRef = useRef(0)

  // Calculate remaining seconds from authoritative deadline
  const updateCountdownFromCheckIn = useCallback((ci) => {
    if (!ci || !ci.deadline) {
      setSecondsRemaining(0)
      return
    }
    const deadlineTs = new Date(ci.deadline).getTime()
    const nowTs = Date.now()
    const diffSecs = Math.max(0, Math.floor((deadlineTs - nowTs) / 1000))
    setSecondsRemaining(diffSecs)
  }, [])

  // Authoritative fetch from backend
  const fetchCurrentSession = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setIsLoading(true)
    setError(null)
    try {
      const res = await safetyModeService.getCurrentSafetyMode()
      if (res?.is_active && res?.session) {
        setSession(res.session)
        setIsActive(true)
        setActiveCheckIn(res.session.active_check_in || null)
        updateCountdownFromCheckIn(res.session.active_check_in)
      } else {
        setSession(null)
        setIsActive(false)
        setActiveCheckIn(null)
        setSecondsRemaining(0)
      }
      lastSyncRef.current = Date.now()
      return res
    } catch (err) {
      if (!silent) {
        setError(err.message || 'Failed to retrieve active Safety Mode session.')
      }
      return null
    } finally {
      if (!silent) setIsLoading(false)
    }
  }, [updateCountdownFromCheckIn])

  // Mount recovery
  useEffect(() => {
    if (autoFetch) {
      fetchCurrentSession()
    }
  }, [autoFetch, fetchCurrentSession])

  // 1-second informational countdown ticker
  useEffect(() => {
    if (!isActive || !activeCheckIn || activeCheckIn.status === 'confirmed' || activeCheckIn.status === 'cancelled') {
      return
    }

    const timer = setInterval(() => {
      setSecondsRemaining((current) => {
        if (current <= 1) {
          // Deadline reached on client: trigger background sync with authoritative backend
          fetchCurrentSession({ silent: true })
          return 0
        }
        return current - 1
      })
    }, 1000)

    return () => clearInterval(timer)
  }, [isActive, activeCheckIn, fetchCurrentSession])

  // Periodic background resync with authoritative server state
  useEffect(() => {
    if (!isActive || !syncIntervalMs || syncIntervalMs <= 0) return

    const poller = setInterval(() => {
      fetchCurrentSession({ silent: true })
    }, syncIntervalMs)

    return () => clearInterval(poller)
  }, [isActive, syncIntervalMs, fetchCurrentSession])

  // Activate Safety Mode
  const activate = useCallback(async (config = {}) => {
    if (isActing) return null
    setIsActing(true)
    setError(null)
    setConfirmationMessage(null)

    try {
      const resSession = await safetyModeService.activateSafetyMode(config)
      setSession(resSession)
      setIsActive(true)
      setActiveCheckIn(resSession.active_check_in || null)
      updateCountdownFromCheckIn(resSession.active_check_in)
      return { success: true, session: resSession }
    } catch (err) {
      const msg = err.message || 'Failed to activate Safety Mode.'
      setError(msg)
      return { success: false, error: msg }
    } finally {
      setIsActing(false)
    }
  }, [isActing, updateCountdownFromCheckIn])

  // Confirm Check-in ("I am safe")
  const confirmCheckIn = useCallback(async ({ note = null, location = null } = {}) => {
    if (isActing) return null
    setIsActing(true)
    setError(null)

    try {
      const confirmedCi = await safetyModeService.confirmSafetyCheckIn({
        note,
        current_lat: location?.latitude || null,
        current_lng: location?.longitude || null,
        accuracy_m: location?.accuracy || null,
      })
      setConfirmationMessage('Check-in confirmed. You marked yourself as safe.')

      // Resync full session to fetch newly scheduled check-in
      await fetchCurrentSession({ silent: true })
      return { success: true, checkIn: confirmedCi }
    } catch (err) {
      const msg = err.message || 'Failed to confirm safety check-in.'
      setError(msg)
      return { success: false, error: msg }
    } finally {
      setIsActing(false)
    }
  }, [isActing, fetchCurrentSession])

  // Stop Safety Mode
  const stop = useCallback(async () => {
    if (isActing) return null
    setIsActing(true)
    setError(null)

    try {
      const res = await safetyModeService.stopSafetyMode()
      setSession(null)
      setIsActive(false)
      setActiveCheckIn(null)
      setSecondsRemaining(0)
      setConfirmationMessage('Safety Mode has been deactivated.')
      return { success: true, res }
    } catch (err) {
      const msg = err.message || 'Failed to stop Safety Mode.'
      setError(msg)
      return { success: false, error: msg }
    } finally {
      setIsActing(false)
    }
  }, [isActing])

  // Stream GPS location
  const streamLocation = useCallback(async ({ lat, lng, accuracy_m = null, speed_mps = null }) => {
    if (!isActive) return null
    try {
      return await safetyModeService.updateSafetyLocation({ lat, lng, accuracy_m, speed_mps })
    } catch (err) {
      console.debug('Failed to sync location for safety mode:', err.message)
      return null
    }
  }, [isActive])

  // Computed state helpers
  const isOverdue = secondsRemaining === 0 && Boolean(activeCheckIn?.deadline)
  const isInGracePeriod = activeCheckIn?.status === 'in_grace_period' || (isOverdue && activeCheckIn?.status === 'pending')
  const isEscalated = activeCheckIn?.status === 'escalated'

  return {
    session,
    activeCheckIn,
    isActive,
    isLoading,
    isActing,
    error,
    confirmationMessage,
    clearError: () => setError(null),
    clearConfirmation: () => setConfirmationMessage(null),
    secondsRemaining,
    isOverdue,
    isInGracePeriod,
    isEscalated,
    fetchCurrentSession,
    activate,
    confirmCheckIn,
    stop,
    streamLocation,
  }
}

export default useSafetyMode
