import { useCallback, useEffect, useRef, useState } from 'react'
import { useAuth } from '../context/useAuth'
import tripService from '../services/tripService'
import { USE_MOCK } from '../config/apiConfig'

export function useTripTracker(autoTickIntervalMs = 4000) {
  const { user } = useAuth()
  const userId = user?.id

  const [activeTrip, setActiveTrip] = useState(() => tripService.getActiveTrip(userId))
  const [trackerError, setTrackerError] = useState(null)
  const timerRef = useRef(null)
  const watchIdRef = useRef(null)
  const activeTripRef = useRef(activeTrip)

  // Keep activeTripRef synchronized with latest trip state
  useEffect(() => {
    activeTripRef.current = activeTrip
  }, [activeTrip])

  const refresh = useCallback(() => {
    setActiveTrip(tripService.getActiveTrip(userId))
  }, [userId])

  // Sync on window events and storage
  useEffect(() => {
    const handleTripUpdated = (e) => {
      if (!e.detail || e.detail.userId === userId || !userId) {
        refresh()
      }
    }

    const handleStorage = (e) => {
      if (e.key && e.key.includes(':active_trip')) {
        refresh()
      }
    }

    // Tab focus recovery: recalculate progress based on elapsed time if tab was backgrounded (Mock mode)
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible' && USE_MOCK) {
        const current = tripService.getActiveTrip(userId)
        if (current && current.status === 'Active' && !current.isPaused && current.lastTickAt) {
          const elapsedSec = Math.floor((Date.now() - current.lastTickAt) / 1000)
          if (elapsedSec >= 4) {
            const steps = Math.min(15, Math.floor(elapsedSec / 4))
            tripService.tickProgress(userId, steps * 4)
          }
        }
        refresh()
      }
    }

    window.addEventListener('rakshapath:trip_updated', handleTripUpdated)
    window.addEventListener('storage', handleStorage)
    document.addEventListener('visibilitychange', handleVisibilityChange)

    return () => {
      window.removeEventListener('rakshapath:trip_updated', handleTripUpdated)
      window.removeEventListener('storage', handleStorage)
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
  }, [userId, refresh])

  // Extract primitive trip lifecycle indicators to decouple effect dependencies from telemetry updates
  const tripId = activeTrip?.id || null
  const backendTripId = activeTrip?.backendId || null
  const tripStatus = activeTrip?.status || null
  const isPaused = Boolean(activeTrip?.isPaused)
  const isActive = Boolean(
    tripId &&
    (tripStatus === 'Active' || tripStatus === 'active') &&
    !isPaused
  )

  // Mock Mode: Simulated auto-tick interval progress
  useEffect(() => {
    if (!USE_MOCK) return

    if (isActive) {
      timerRef.current = setInterval(() => {
        tripService.tickProgress(userId, 4)
        refresh()
      }, autoTickIntervalMs)
    } else {
      if (timerRef.current) {
        clearInterval(timerRef.current)
        timerRef.current = null
      }
    }

    return () => {
      if (timerRef.current) {
        clearInterval(timerRef.current)
        timerRef.current = null
      }
    }
  }, [isActive, userId, autoTickIntervalMs, refresh])

  // Live Mode: Real GPS tracking via navigator.geolocation.watchPosition
  // Uses primitive dependencies [isActive, tripId, backendTripId, userId] so position updates do NOT restart the watcher
  useEffect(() => {
    if (USE_MOCK) return

    if (!isActive || !userId) {
      if (watchIdRef.current !== null && typeof navigator !== 'undefined' && navigator.geolocation?.clearWatch) {
        navigator.geolocation.clearWatch(watchIdRef.current)
        watchIdRef.current = null
      }
      return
    }

    // Ensure exactly one watcher exists per active trip
    if (typeof navigator !== 'undefined' && navigator.geolocation?.watchPosition) {
      if (watchIdRef.current === null) {
        const tripTargetId = backendTripId || tripId
        try {
          watchIdRef.current = navigator.geolocation.watchPosition(
            async (position) => {
              try {
                const lat = position?.coords?.latitude
                const lng = position?.coords?.longitude
                if (typeof lat !== 'number' || typeof lng !== 'number' || isNaN(lat) || isNaN(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
                  console.warn('Invalid GPS coordinates from device watcher:', lat, lng)
                  return
                }
                const updateRes = await tripService.recordLocationUpdate(tripTargetId, {
                  lat,
                  lng,
                  speed_mps: position.coords.speed || null,
                  recorded_at: new Date(position.timestamp || Date.now()).toISOString(),
                })
                if (updateRes) {
                  // Update telemetry in local active trip cache without stale closure
                  const current = tripService.getActiveTrip(userId) || activeTripRef.current
                  if (current) {
                    const updated = {
                      ...current,
                      last_lat: lat,
                      last_lng: lng,
                      accuracy: position.coords.accuracy || null,
                      last_accuracy: position.coords.accuracy || null,
                      last_timestamp: position.timestamp || Date.now(),
                      isDeviated: updateRes.is_deviated,
                      deviationMeters: updateRes.deviation_meters,
                      hazardsAhead: updateRes.hazards_ahead,
                      missedUpdateNotice: updateRes.missed_update_notice,
                    }
                    setActiveTrip(updated)
                  }
                }
              } catch (err) {
                console.warn('Live location update failed:', err)
              }
            },
            (geoErr) => {
              console.warn('Geolocation watch error:', geoErr)
              if (geoErr.code === 1) {
                setTrackerError('Location permission denied. Please enable GPS access.')
              } else if (geoErr.code === 2) {
                setTrackerError('GPS position unavailable on this device.')
              } else if (geoErr.code === 3) {
                setTrackerError('GPS location request timed out.')
              }
            },
            { enableHighAccuracy: true, maximumAge: 5000, timeout: 10000 }
          )
        } catch (e) {
          console.warn('Unable to initialize GPS watcher:', e)
        }
      }
    }

    return () => {
      if (watchIdRef.current !== null && typeof navigator !== 'undefined' && navigator.geolocation?.clearWatch) {
        navigator.geolocation.clearWatch(watchIdRef.current)
        watchIdRef.current = null
      }
    }
  }, [isActive, tripId, backendTripId, userId])

  const startTrip = useCallback(
    async (params) => {
      setTrackerError(null)
      try {
        if (!USE_MOCK) {
          const trip = await tripService.startTripAsync(userId, params)
          refresh()
          return trip
        }
        const trip = tripService.startTrip(userId, params)
        refresh()
        return trip
      } catch (err) {
        setTrackerError(err.message || 'Failed to start journey.')
        throw err
      }
    },
    [userId, refresh]
  )

  const pauseTrip = useCallback(async () => {
    setTrackerError(null)
    try {
      if (!USE_MOCK) {
        const trip = await tripService.pauseTripAsync(userId)
        refresh()
        return trip
      }
      const trip = tripService.pauseTrip(userId)
      refresh()
      return trip
    } catch (err) {
      setTrackerError(err.message || 'Failed to pause journey.')
      throw err
    }
  }, [userId, refresh])

  const resumeTrip = useCallback(async () => {
    setTrackerError(null)
    try {
      if (!USE_MOCK) {
        const trip = await tripService.resumeTripAsync(userId)
        refresh()
        return trip
      }
      const trip = tripService.resumeTrip(userId)
      refresh()
      return trip
    } catch (err) {
      setTrackerError(err.message || 'Failed to resume journey.')
      throw err
    }
  }, [userId, refresh])

  const endTrip = useCallback(async () => {
    setTrackerError(null)
    try {
      if (!USE_MOCK) {
        const result = await tripService.endTripAsync(userId)
        refresh()
        return result
      }
      const result = tripService.endTrip(userId)
      refresh()
      return result
    } catch (err) {
      setTrackerError(err.message || 'Failed to end journey.')
      throw err
    }
  }, [userId, refresh])

  return {
    activeTrip,
    startTrip,
    pauseTrip,
    resumeTrip,
    endTrip,
    refresh,
    error: trackerError,
  }
}

export default useTripTracker
