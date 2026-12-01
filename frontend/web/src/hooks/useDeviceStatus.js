import { useState, useEffect, useCallback, useRef } from 'react'
import { apiClient } from '../services/apiClient'

/**
 * Hook providing real-time, non-fabricated device and infrastructure connectivity telemetry:
 * 1. Internet Network: online | offline
 * 2. Backend API: connected | unavailable | checking (probes /health)
 * 3. Battery: real hardware telemetry via navigator.getBattery(), or honest "Battery status unavailable" fallback
 */
export function useDeviceStatus({ pollBackendIntervalMs = 20000 } = {}) {
  // 1. Internet Network
  const [isOnline, setIsOnline] = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true))

  // 2. Backend Health
  const [backendStatus, setBackendStatus] = useState('checking') // 'connected' | 'unavailable' | 'checking'
  const [backendLatencyMs, setBackendLatencyMs] = useState(null)
  const [lastBackendSuccess, setLastBackendSuccess] = useState(null)

  // 3. Battery Status
  const [batteryStatus, setBatteryStatus] = useState({
    supported: false,
    level: null,
    isCharging: null,
    label: 'Battery status unavailable',
  })

  // Backend Health Probe
  const checkBackendHealth = useCallback(async () => {
    const startTs = Date.now()
    try {
      const res = await apiClient.get('/health', { timeout: 6000 })
      const latency = Date.now() - startTs
      if (res && (res.status === 'ok' || res.status === 'online')) {
        setBackendStatus('connected')
        setBackendLatencyMs(latency)
        setLastBackendSuccess(new Date().toISOString())
        return { ok: true, latency }
      } else {
        setBackendStatus('unavailable')
        return { ok: false, latency }
      }
    } catch {
      setBackendStatus('unavailable')
      setBackendLatencyMs(null)
      return { ok: false, latency: null }
    }
  }, [])

  // Listen to network changes
  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true)
      checkBackendHealth()
    }
    const handleOffline = () => {
      setIsOnline(false)
      setBackendStatus('unavailable')
    }

    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)

    return () => {
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
    }
  }, [checkBackendHealth])

  // Periodic Backend Ping
  useEffect(() => {
    checkBackendHealth()
    if (!pollBackendIntervalMs || pollBackendIntervalMs <= 0) return

    const interval = setInterval(() => {
      if (navigator.onLine) {
        checkBackendHealth()
      }
    }, pollBackendIntervalMs)

    return () => clearInterval(interval)
  }, [checkBackendHealth, pollBackendIntervalMs])

  // Battery Status API (strictly if exposed by browser)
  useEffect(() => {
    let batteryInstance = null

    if (typeof navigator !== 'undefined' && typeof navigator.getBattery === 'function') {
      navigator
        .getBattery()
        .then((battery) => {
          batteryInstance = battery

          const updateBattery = () => {
            const pct = Math.round((battery.level || 0) * 100)
            setBatteryStatus({
              supported: true,
              level: pct,
              isCharging: Boolean(battery.charging),
              label: `${pct}% ${battery.charging ? '(Charging)' : ''}`.trim(),
            })
          }

          updateBattery()
          battery.addEventListener('levelchange', updateBattery)
          battery.addEventListener('chargingchange', updateBattery)
        })
        .catch(() => {
          setBatteryStatus({
            supported: false,
            level: null,
            isCharging: null,
            label: 'Battery status unavailable',
          })
        })
    } else {
      setBatteryStatus({
        supported: false,
        level: null,
        isCharging: null,
        label: 'Battery status unavailable',
      })
    }

    return () => {
      if (batteryInstance) {
        try {
          batteryInstance.removeEventListener('levelchange', () => {})
          batteryInstance.removeEventListener('chargingchange', () => {})
        } catch {
          // ignore
        }
      }
    }
  }, [])

  return {
    isOnline,
    backendStatus,
    backendLatencyMs,
    lastBackendSuccess,
    batteryStatus,
    checkBackendHealth,
  }
}

export default useDeviceStatus
