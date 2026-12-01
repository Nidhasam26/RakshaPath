import { useState, useCallback, useEffect, useRef } from 'react'

export function useGeolocation({ autoWatch = false, enableHighAccuracy = true } = {}) {
  const [location, setLocation] = useState(null)
  const [error, setError] = useState(null)
  const [loading, setLoading] = useState(false)
  const [permissionState, setPermissionState] = useState('prompt') // 'prompt' | 'granted' | 'denied' | 'unsupported'
  const watchIdRef = useRef(null)

  // Query browser permissions if supported
  useEffect(() => {
    if (typeof navigator !== 'undefined' && navigator.permissions?.query) {
      navigator.permissions
        .query({ name: 'geolocation' })
        .then((perm) => {
          setPermissionState(perm.state)
          perm.onchange = () => {
            setPermissionState(perm.state)
            if (perm.state === 'denied') {
              setError('Location permission was denied. Please enable GPS access in your browser settings.')
            }
          }
        })
        .catch(() => {
          // Fallback if query({ name: 'geolocation' }) is not supported in the environment
        })
    }
  }, [])

  const parsePosition = useCallback((position) => {
    const lat = position?.coords?.latitude
    const lng = position?.coords?.longitude
    if (
      typeof lat !== 'number' ||
      typeof lng !== 'number' ||
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      lat < -90 ||
      lat > 90 ||
      lng < -180 ||
      lng > 180
    ) {
      return { success: false, error: 'Invalid GPS coordinates received from device.' }
    }

    const rawAcc = position?.coords?.accuracy
    const accuracy = typeof rawAcc === 'number' && Number.isFinite(rawAcc) && rawAcc >= 0
      ? Math.round(rawAcc)
      : null
    const tsMs = position?.timestamp || Date.now()

    return {
      success: true,
      location: {
        latitude: lat,
        longitude: lng,
        accuracy,
        speed: typeof position?.coords?.speed === 'number' ? position.coords.speed : null,
        heading: typeof position?.coords?.heading === 'number' ? position.coords.heading : null,
        coordsText: `${lat.toFixed(4)}° N, ${lng.toFixed(4)}° E`,
        timestamp: tsMs,
        recordedAt: new Date(tsMs).toISOString(),
      },
    }
  }, [])

  const handleGeoError = useCallback((geoError) => {
    let message = 'Location unavailable.'
    if (geoError.code === geoError.PERMISSION_DENIED || geoError.code === 1) {
      message = 'Location permission was denied. Please enable location access to display your live position.'
      setPermissionState('denied')
    } else if (geoError.code === geoError.POSITION_UNAVAILABLE || geoError.code === 2) {
      message = 'Position information is currently unavailable on this device.'
    } else if (geoError.code === geoError.TIMEOUT || geoError.code === 3) {
      message = 'The location request timed out. Click refresh to retry.'
    }
    setError(message)
    setLoading(false)
    return message
  }, [])

  const requestLocation = useCallback(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      const msg = 'Geolocation is not supported by this browser.'
      setError(msg)
      setPermissionState('unsupported')
      return Promise.resolve({ success: false, error: msg })
    }

    setLoading(true)
    setError(null)

    return new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(
        (position) => {
          const res = parsePosition(position)
          if (!res.success) {
            setError(res.error)
            setLoading(false)
            resolve(res)
            return
          }
          setLocation(res.location)
          setPermissionState('granted')
          setError(null)
          setLoading(false)
          resolve(res)
        },
        (geoError) => {
          const msg = handleGeoError(geoError)
          resolve({ success: false, error: msg })
        },
        { timeout: 10000, enableHighAccuracy, maximumAge: 5000 }
      )
    })
  }, [enableHighAccuracy, handleGeoError, parsePosition])

  const startWatching = useCallback(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation?.watchPosition) {
      setError('Geolocation watch is not supported by this browser.')
      return
    }

    if (watchIdRef.current !== null) return

    setLoading(true)
    setError(null)

    try {
      watchIdRef.current = navigator.geolocation.watchPosition(
        (position) => {
          const res = parsePosition(position)
          if (res.success) {
            setLocation(res.location)
            setPermissionState('granted')
            setError(null)
          } else {
            setError(res.error)
          }
          setLoading(false)
        },
        (geoError) => {
          handleGeoError(geoError)
        },
        { timeout: 15000, enableHighAccuracy, maximumAge: 3000 }
      )
    } catch (e) {
      setError(e.message || 'Failed to start GPS location watch.')
      setLoading(false)
    }
  }, [enableHighAccuracy, handleGeoError, parsePosition])

  const stopWatching = useCallback(() => {
    if (watchIdRef.current !== null && typeof navigator !== 'undefined' && navigator.geolocation?.clearWatch) {
      navigator.geolocation.clearWatch(watchIdRef.current)
      watchIdRef.current = null
    }
  }, [])

  useEffect(() => {
    if (autoWatch) {
      startWatching()
    }
    return () => {
      stopWatching()
    }
  }, [autoWatch, startWatching, stopWatching])

  return {
    location,
    error,
    loading,
    permissionState,
    requestLocation,
    startWatching,
    stopWatching,
    isWatching: watchIdRef.current !== null,
  }
}

export default useGeolocation
