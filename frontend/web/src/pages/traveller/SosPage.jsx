import { useCallback, useEffect, useId, useRef, useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  History,
  Loader2,
  MapPin,
  Phone,
  Radio,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Smartphone,
  Trash2,
  Users,
  Volume2,
  VolumeX,
  WifiOff,
  XCircle,
} from 'lucide-react'
import { Link } from 'react-router-dom'
import { useAuth } from '../../context/useAuth'
import { useContacts } from '../../hooks/useContacts'
import { useGeolocation } from '../../hooks/useGeolocation'
import { useNetworkStatus } from '../../hooks/useNetworkStatus'
import { sosService, SOS_STATUS, mapRemoteSosAlert } from '../../services/sosService'
import { notificationService } from '../../services/notificationService'
import { isMockEnabled } from '../../config/apiConfig'
import { sirenPlayer } from '../../utils/sirenAudio'
import { FakeCallModal } from '../../components/emergency/FakeCallModal'
import { SafetyCheckInModal } from '../../components/emergency/SafetyCheckInModal'
import { SuspiciousSituationModal } from '../../components/emergency/SuspiciousSituationModal'

function formatTimeStamp(date = new Date()) {
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

export function SosPage({ defaultCountdownSeconds = 5 }) {
  const { user } = useAuth()
  const { contacts, refreshContacts } = useContacts()
  const { isOnline } = useNetworkStatus()
  const { location, error: geoError, loading: geoLoading, requestLocation } = useGeolocation()
  const mockMode = isMockEnabled()

  // Configurable countdown duration (defaults to 5 seconds)
  const [configuredCountdown, setConfiguredCountdown] = useState(defaultCountdownSeconds)
  const [countdown, setCountdown] = useState(defaultCountdownSeconds)
  // SOS Lifecycle states: 'idle' | 'counting' | 'cancelled' | 'active'
  const [sosState, setSosState] = useState('idle')
  const [confirmBypass, setConfirmBypass] = useState(false)

  const [activeAlert, setActiveAlert] = useState(null)
  const [alertTimeline, setAlertTimeline] = useState([])
  const [history, setHistory] = useState(() => sosService.getHistory(user?.id))
  const [isSubmittingSos, setIsSubmittingSos] = useState(false)
  const [isCancellingRemote, setIsCancellingRemote] = useState(false)
  const [transmissionError, setTransmissionError] = useState(null)

  // Auxiliary emergency modal states
  const [isSirenOn, setIsSirenOn] = useState(() => sirenPlayer.getStatus())
  const [showFakeCall, setShowFakeCall] = useState(false)
  const [showCheckIn, setShowCheckIn] = useState(false)
  const [showSuspicious, setShowSuspicious] = useState(false)
  const [shakeSimulated, setShakeSimulated] = useState(false)

  const countdownLiveId = useId()
  const timeoutsRef = useRef([])
  const isSubmittingRef = useRef(false)
  const activeIdempotencyKeyRef = useRef(null)
  const latestGeoRef = useRef({ location, geoError })

  useEffect(() => {
    latestGeoRef.current = { location, geoError }
  }, [location, geoError])

  // Safe timeout helper that tracks IDs and ensures cleanup on unmount
  const safeSetTimeout = useCallback((fn, delay) => {
    const id = setTimeout(() => {
      timeoutsRef.current = timeoutsRef.current.filter((t) => t !== id)
      fn()
    }, delay)
    timeoutsRef.current.push(id)
    return id
  }, [])

  // Sync user SOS history (remote PostgreSQL in live mode, localStorage in mock mode)
  const refreshHistory = useCallback(async () => {
    if (mockMode) {
      setHistory(sosService.getHistory(user?.id))
      return
    }
    try {
      const remoteList = await sosService.fetchRemoteHistory(user?.id)
      setHistory(remoteList)
    } catch {
      setHistory(sosService.getHistory(user?.id))
    }
  }, [mockMode, user?.id])

  // Load real contacts and SOS history when opening /sos in live mode
  useEffect(() => {
    if (mockMode) {
      setHistory(sosService.getHistory(user?.id))
      return
    }
    refreshContacts?.()
    refreshHistory()
  }, [mockMode, refreshContacts, refreshHistory, user?.id])

  // Execute real backend SOS transmission (shared by initial trigger and offline/error retry)
  const transmitLiveSos = useCallback(
    async ({ idempotencyKey, resolvedLoc, resolvedGeoErr, isRetry = false }) => {
      const hasValidCoords =
        resolvedLoc &&
        typeof resolvedLoc.latitude === 'number' &&
        typeof resolvedLoc.longitude === 'number' &&
        Number.isFinite(resolvedLoc.latitude) &&
        Number.isFinite(resolvedLoc.longitude)

      const noteParts = ['Emergency SOS activated via RakshaPath Web']
      if (!hasValidCoords) {
        noteParts.push(`[Location unavailable: ${resolvedGeoErr || 'No GPS fix available'}]`)
      }

      const remote = await sosService.triggerRemoteSos({
        lat: hasValidCoords ? resolvedLoc.latitude : null,
        lng: hasValidCoords ? resolvedLoc.longitude : null,
        accuracy: hasValidCoords ? resolvedLoc.accuracy : null,
        recordedAt: hasValidCoords ? resolvedLoc.recordedAt : null,
        note: noteParts.join(' '),
        channel: 'online',
        idempotencyKey,
      })

      const mapped = mapRemoteSosAlert(remote, {
        accuracy: hasValidCoords ? resolvedLoc.accuracy : null,
        recordedAt: hasValidCoords ? resolvedLoc.recordedAt : null,
        detail: resolvedGeoErr || 'GPS coordinates were not available when SOS was triggered.',
      })

      const eventTime = formatTimeStamp()
      const backendRaw = String(remote.status || 'queued').toLowerCase()

      if (backendRaw === 'queued') {
        const queuedReason =
          remote.failure_reason ||
          (contacts.length > 0
            ? 'SMS provider not configured; contact notifications queued on server.'
            : 'No emergency contacts configured; incident logged with Police console.')
        setAlertTimeline((prev) => [
          ...prev,
          {
            status: SOS_STATUS.QUEUED,
            time: eventTime,
            detail: `${isRetry ? 'Retry synchronized' : 'Accepted by RakshaPath backend'} (SOS ID: ${remote.id}${remote.police_incident_number ? ` · Incident ${remote.police_incident_number}` : ''}). ${queuedReason}`,
          },
        ])
      } else if (backendRaw === 'sent' || backendRaw === 'delivery_confirmed') {
        setAlertTimeline((prev) => [
          ...prev,
          {
            status: SOS_STATUS.QUEUED,
            time: eventTime,
            detail: `Accepted by RakshaPath backend (SOS ID: ${remote.id}${remote.police_incident_number ? ` · Incident ${remote.police_incident_number}` : ''}).`,
          },
          {
            status:
              backendRaw === 'delivery_confirmed'
                ? SOS_STATUS.DELIVERY_CONFIRMED
                : SOS_STATUS.SENT,
            time: eventTime,
            detail: `Backend dispatched notifications to ${remote.contacts_notified_count || 0} emergency contact(s) and Police incident feed.`,
          },
        ])
      } else if (backendRaw === 'failed') {
        setAlertTimeline((prev) => [
          ...prev,
          {
            status: SOS_STATUS.FAILED,
            time: eventTime,
            detail: remote.failure_reason || 'Contact notification delivery failed; Police incident recorded.',
          },
        ])
      }

      setActiveAlert({
        ...mapped,
        contactsCount: mapped.contactsCount || contacts.length,
      })
      setTransmissionError(null)
      await refreshHistory()
      notificationService.fetchRemoteNotifications(user?.id).catch(() => {})
      return mapped
    },
    [contacts.length, refreshHistory, user?.id]
  )

  // Confirm and dispatch SOS alert
  const handleConfirmSos = useCallback(async () => {
    if (isSubmittingRef.current) return
    isSubmittingRef.current = true

    setSosState('active')
    setTransmissionError(null)
    sirenPlayer.start().catch(() => {})
    const now = new Date()

    const idempotencyKey =
      activeIdempotencyKeyRef.current ||
      `sos-${globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`}`
    activeIdempotencyKeyRef.current = idempotencyKey

    // Step 1: Prepared
    const initialTimeline = [
      {
        status: SOS_STATUS.PREPARED,
        time: formatTimeStamp(now),
        detail: mockMode
          ? 'Emergency payload packaged with contact details and device telemetry.'
          : `Emergency payload prepared (${contacts.length} configured contact${contacts.length === 1 ? '' : 's'}). Acquiring telemetry & contacting backend...`,
      },
    ]
    setAlertTimeline(initialTimeline)

    // =========================================================================
    // MOCK / DEMO MODE FLOW (preserves existing deterministic simulation)
    // =========================================================================
    if (mockMode) {
      const alertId = `SOS-${Date.now().toString().slice(-4)}`
      const isTestEnv = typeof import.meta !== 'undefined' && import.meta.env?.MODE === 'test'
      const step2Delay = isTestEnv ? 10 : 800
      const step3Delay = isTestEnv ? 15 : 1200

      safeSetTimeout(() => {
        const queuedTime = formatTimeStamp()
        setAlertTimeline((prev) => [
          ...prev,
          {
            status: SOS_STATUS.QUEUED,
            time: queuedTime,
            detail: isOnline
              ? 'Alert queued in browser transmission pipeline.'
              : 'Device is offline. Alert is safely queued locally in browser memory.',
          },
        ])

        const queuedAlert = {
          id: alertId,
          idempotencyKey,
          status: SOS_STATUS.QUEUED,
          timestamp: new Date().toISOString(),
          displayTime: `${now.toLocaleDateString()} ${queuedTime}`,
          contactsCount: contacts.length || 3,
          isOffline: !isOnline,
          location: location
            ? {
                available: true,
                coordsText: location.coordsText,
                latitude: location.latitude,
                longitude: location.longitude,
                accuracy: location.accuracy,
              }
            : {
                available: false,
                coordsText: 'Location unavailable (Demo)',
                detail: geoError || 'No GPS coordinates attached.',
              },
        }

        setActiveAlert(queuedAlert)
        sosService.addHistoryItem(user?.id, queuedAlert)
        sosService.dispatchToPoliceFeed(queuedAlert, user)
        sosService.notifyAuthorizedFamily?.(queuedAlert, user)
        setHistory(sosService.getHistory(user?.id))

        if (isOnline) {
          safeSetTimeout(() => {
            const sentTime = formatTimeStamp()
            setAlertTimeline((prev) => [
              ...prev,
              {
                status: SOS_STATUS.SENT,
                time: sentTime,
                detail: 'Simulated alert broadcast to trusted contacts and police monitor feed.',
              },
            ])

            const sentAlert = {
              ...queuedAlert,
              status: SOS_STATUS.SENT,
              displayTime: `${now.toLocaleDateString()} ${sentTime}`,
              isOffline: false,
            }

            setActiveAlert(sentAlert)
            sosService.addHistoryItem(user?.id, sentAlert)
            sosService.dispatchToPoliceFeed(sentAlert, user)
            sosService.notifyAuthorizedFamily?.(sentAlert, user)
            setHistory(sosService.getHistory(user?.id))
            isSubmittingRef.current = false
          }, step3Delay)
        } else {
          isSubmittingRef.current = false
        }
      }, step2Delay)
      return
    }

    // =========================================================================
    // LIVE PRODUCTION BACKEND FLOW (FastAPI + PostgreSQL)
    // =========================================================================
    setIsSubmittingSos(true)
    try {
      let resolvedLoc = latestGeoRef.current.location
      let resolvedGeoErr = latestGeoRef.current.geoError

      if (!resolvedLoc && !resolvedGeoErr) {
        const geoRes = await requestLocation()
        if (geoRes?.success && geoRes.location) {
          resolvedLoc = geoRes.location
        } else if (geoRes?.error) {
          resolvedGeoErr = geoRes.error
        }
      }

      // Offline handling: queue locally without faking backend submission
      if (!isOnline) {
        const queuedTime = formatTimeStamp()
        const offlineAlert = {
          id: idempotencyKey,
          remoteId: null,
          idempotencyKey,
          status: SOS_STATUS.QUEUED,
          backendStatus: 'offline_queued',
          timestamp: new Date().toISOString(),
          displayTime: `${now.toLocaleDateString()} ${queuedTime}`,
          contactsCount: contacts.length,
          isOffline: true,
          pendingBackendSync: true,
          location: resolvedLoc
            ? {
                available: true,
                coordsText: resolvedLoc.coordsText,
                latitude: resolvedLoc.latitude,
                longitude: resolvedLoc.longitude,
                accuracy: resolvedLoc.accuracy,
                recordedAt: resolvedLoc.recordedAt,
              }
            : {
                available: false,
                coordsText: 'Location unavailable (no GPS coordinates attached)',
                detail: resolvedGeoErr || 'No GPS fix available.',
              },
        }
        setAlertTimeline((prev) => [
          ...prev,
          {
            status: SOS_STATUS.QUEUED,
            time: queuedTime,
            detail: 'Device is offline. SOS alert is queued locally and will be sent to the server when retried online.',
          },
        ])
        setActiveAlert(offlineAlert)
        sosService.addHistoryItem(user?.id, offlineAlert)
        setHistory(sosService.getHistory(user?.id))
        return
      }

      await transmitLiveSos({
        idempotencyKey,
        resolvedLoc,
        resolvedGeoErr,
        isRetry: false,
      })
    } catch (err) {
      const failTime = formatTimeStamp()
      const errMsg = err?.message || 'Unable to reach emergency server.'
      const resolvedLoc = latestGeoRef.current.location
      const resolvedGeoErr = latestGeoRef.current.geoError

      const retryableAlert = {
        id: idempotencyKey,
        remoteId: null,
        idempotencyKey,
        status: SOS_STATUS.QUEUED,
        backendStatus: 'network_retry_pending',
        failureReason: errMsg,
        timestamp: new Date().toISOString(),
        displayTime: `${now.toLocaleDateString()} ${failTime}`,
        contactsCount: contacts.length,
        isOffline: !isOnline,
        pendingBackendSync: true,
        location: resolvedLoc
          ? {
              available: true,
              coordsText: resolvedLoc.coordsText,
              latitude: resolvedLoc.latitude,
              longitude: resolvedLoc.longitude,
              accuracy: resolvedLoc.accuracy,
              recordedAt: resolvedLoc.recordedAt,
            }
          : {
              available: false,
              coordsText: 'Location unavailable (no GPS coordinates attached)',
              detail: resolvedGeoErr || 'No GPS fix available.',
            },
      }
      setTransmissionError(errMsg)
      setAlertTimeline((prev) => [
        ...prev,
        {
          status: SOS_STATUS.QUEUED,
          time: failTime,
          detail: `Backend transmission failed (${errMsg}). Alert is queued locally — use Retry Transmission to resend safely.`,
        },
      ])
      setActiveAlert(retryableAlert)
      sosService.addHistoryItem(user?.id, retryableAlert)
      setHistory(sosService.getHistory(user?.id))
    } finally {
      setIsSubmittingSos(false)
      isSubmittingRef.current = false
    }
  }, [
    contacts.length,
    geoError,
    isOnline,
    location,
    mockMode,
    requestLocation,
    safeSetTimeout,
    transmitLiveSos,
    user,
  ])

  // Countdown timer effect
  useEffect(() => {
    let timer = null
    if (sosState === 'counting') {
      if (countdown > 0) {
        timer = setTimeout(() => {
          setCountdown((prev) => prev - 1)
        }, 1000)
      } else {
        timer = setTimeout(() => {
          handleConfirmSos()
        }, 0)
      }
    }
    return () => {
      if (timer) clearTimeout(timer)
    }
  }, [sosState, countdown, handleConfirmSos])

  // Ensure all active timeouts and siren audio are cleanly stopped on unmount
  useEffect(() => {
    const unsubscribe = sirenPlayer.subscribe((active) => {
      setIsSirenOn(active)
    })
    return () => {
      unsubscribe()
      timeoutsRef.current.forEach(clearTimeout)
      timeoutsRef.current = []
      sirenPlayer.stop()
    }
  }, [])

  // Start countdown & sound emergency siren
  const handleStartCountdown = () => {
    if (isSubmittingRef.current || isSubmittingSos) return
    activeIdempotencyKeyRef.current = `sos-${
      globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    }`
    setTransmissionError(null)
    setCountdown(configuredCountdown)
    setConfirmBypass(false)
    setSosState('counting')
    sirenPlayer.start().catch(() => {})
    requestLocation().catch(() => {})
  }

  // Cancel countdown before trigger: immediately stops siren
  const handleCancelCountdown = () => {
    activeIdempotencyKeyRef.current = null
    setSosState('cancelled')
    setConfirmBypass(false)
    setCountdown(configuredCountdown)
    sirenPlayer.stop()
  }

  // Reset view back to idle (does not delete backend records)
  const handleResetSos = () => {
    sirenPlayer.stop()
    activeIdempotencyKeyRef.current = null
    isSubmittingRef.current = false
    setTransmissionError(null)
    setSosState('idle')
  }

  // Cancel an active backend SOS alert (POST /sos/{id}/cancel)
  const handleCancelActiveRemoteSos = async () => {
    if (!activeAlert?.remoteId || isCancellingRemote) return
    setIsCancellingRemote(true)
    setTransmissionError(null)
    try {
      const cancelled = await sosService.cancelRemoteSos(
        activeAlert.remoteId,
        'Cancelled by user from SOS console'
      )
      const mapped = mapRemoteSosAlert(cancelled, activeAlert.location)
      setActiveAlert(mapped)
      setAlertTimeline((prev) => [
        ...prev,
        {
          status: SOS_STATUS.CANCELLED,
          time: formatTimeStamp(),
          detail: 'SOS alert cancelled on backend and linked Police incident marked Resolved.',
        },
      ])
      sirenPlayer.stop()
      await refreshHistory()
    } catch (err) {
      setTransmissionError(err?.message || 'Unable to cancel SOS alert on server.')
    } finally {
      setIsCancellingRemote(false)
    }
  }

  // Retry transmission (handles offline recovery and backend retry queue with idempotency)
  const handleRetryTransmission = async () => {
    if (!activeAlert || isSubmittingRef.current || isSubmittingSos) return
    const retryTime = formatTimeStamp()

    if (!isOnline) {
      setAlertTimeline((prev) => [
        ...prev,
        {
          status: SOS_STATUS.QUEUED,
          time: retryTime,
          detail: 'Transmission retried while offline; alert remains queued locally.',
        },
      ])
      return
    }

    if (mockMode) {
      setAlertTimeline((prev) => [
        ...prev,
        {
          status: SOS_STATUS.SENT,
          time: retryTime,
          detail: 'Network connection active. Simulated alert transmission complete.',
        },
      ])

      const updatedAlert = {
        ...activeAlert,
        status: SOS_STATUS.SENT,
        isOffline: false,
        displayTime: `${new Date().toLocaleDateString()} ${retryTime}`,
      }

      setActiveAlert(updatedAlert)
      sosService.addHistoryItem(user?.id, updatedAlert)
      sosService.dispatchToPoliceFeed(updatedAlert, user)
      sosService.notifyAuthorizedFamily?.(updatedAlert, user)
      setHistory(sosService.getHistory(user?.id))
      return
    }

    isSubmittingRef.current = true
    setIsSubmittingSos(true)
    setTransmissionError(null)

    try {
      // Case A: Initial POST /sos had not reached backend yet (offline or network failure)
      if (activeAlert.pendingBackendSync || !activeAlert.remoteId) {
        const key = activeAlert.idempotencyKey || activeIdempotencyKeyRef.current
        await transmitLiveSos({
          idempotencyKey: key,
          resolvedLoc: activeAlert.location?.available ? activeAlert.location : latestGeoRef.current.location,
          resolvedGeoErr: activeAlert.location?.detail || latestGeoRef.current.geoError,
          isRetry: true,
        })
        return
      }

      // Case B: SOS is already persisted in PostgreSQL; retry pending contact notifications
      const retried = await sosService.retryRemoteSos(activeAlert.remoteId)
      const mapped = mapRemoteSosAlert(retried, activeAlert.location)
      setActiveAlert({
        ...mapped,
        contactsCount: mapped.contactsCount || contacts.length,
      })
      setAlertTimeline((prev) => [
        ...prev,
        {
          status: mapped.status,
          time: retryTime,
          detail:
            retried.status === 'sent'
              ? `Retry succeeded: ${retried.contacts_notified_count || 0} emergency contact(s) notified.`
              : retried.failure_reason || 'Notification dispatch remains queued on backend.',
        },
      ])
      await refreshHistory()
    } catch (err) {
      const msg = err?.message || 'Retry attempt failed.'
      setTransmissionError(msg)
      setAlertTimeline((prev) => [
        ...prev,
        {
          status: SOS_STATUS.QUEUED,
          time: retryTime,
          detail: `Retry failed (${msg}). Alert remains queued.`,
        },
      ])
    } finally {
      setIsSubmittingSos(false)
      isSubmittingRef.current = false
    }
  }

  // Toggle demonstration siren
  const handleToggleSiren = () => {
    if (sirenPlayer.getStatus()) {
      sirenPlayer.stop()
    } else {
      sirenPlayer.start().catch(() => {})
    }
  }

  // Clear local user history cache
  const handleClearHistory = () => {
    sosService.clearHistory(user?.id)
    if (mockMode) {
      setHistory([])
    } else {
      refreshHistory()
    }
  }

  // Simulated shake trigger
  const handleSimulateShake = () => {
    setShakeSimulated(true)
    handleStartCountdown()
    setTimeout(() => setShakeSimulated(false), 3000)
  }

  const activePillLabel = (() => {
    if (isSubmittingSos && !activeAlert) return 'TRANSMITTING SOS TO SERVER...'
    if (!activeAlert) return 'PREPARING ALERT'
    if (activeAlert.status === SOS_STATUS.CANCELLED) return 'SOS ALERT CANCELLED'
    if (activeAlert.pendingBackendSync) {
      return activeAlert.isOffline ? 'ALERT QUEUED (OFFLINE)' : 'QUEUED FOR RETRY (NETWORK ERROR)'
    }
    if (!mockMode && activeAlert.backendStatus === 'queued') {
      return 'BACKEND RECORDED · SMS QUEUED'
    }
    if (activeAlert.status === SOS_STATUS.DELIVERY_CONFIRMED) {
      return 'DELIVERY CONFIRMED'
    }
    if (activeAlert.status === SOS_STATUS.SENT) {
      return 'SIMULATED ALERT TRANSMITTED'
    }
    if (activeAlert.status === SOS_STATUS.FAILED) {
      return 'NOTIFICATION DELIVERY FAILED'
    }
    return 'ALERT QUEUED (OFFLINE)'
  })()

  return (
    <div className="sos-page" style={{ maxWidth: 960, margin: '0 auto' }}>
      {/* Modals */}
      {showFakeCall && <FakeCallModal onClose={() => setShowFakeCall(false)} />}
      {showCheckIn && <SafetyCheckInModal onClose={() => setShowCheckIn(false)} />}
      {showSuspicious && <SuspiciousSituationModal onClose={() => setShowSuspicious(false)} />}

      {/* Screen reader live announcement */}
      <div id={countdownLiveId} aria-live="polite" className="sr-only" role="status">
        {sosState === 'counting' && `SOS countdown: ${countdown} seconds remaining. Press Cancel to abort.`}
        {sosState === 'cancelled' && 'SOS countdown was cancelled.'}
        {sosState === 'active' && 'SOS simulation active. Emergency alert prepared.'}
      </div>

      {/* Honest Emergency & Provider Notice */}
      <div
        role="alert"
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          flexWrap: 'wrap',
          padding: '12px 18px',
          borderRadius: 8,
          background: 'rgba(255, 90, 79, 0.12)',
          border: '1px solid var(--danger)',
          color: 'var(--danger)',
          marginBottom: 20,
          fontSize: 13,
        }}
      >
        <ShieldAlert size={20} style={{ flexShrink: 0 }} />
        <div style={{ flex: '1 1 200px', minWidth: 0 }}>
          <strong>
            {mockMode
              ? 'DEMONSTRATION SIMULATION ONLY · NO LIVE 112 DISPATCH'
              : 'NO LIVE 112 EMERGENCY DISPATCH · BROWSER GPS REQUIRES ACTIVE PAGE'}
          </strong>
          <p style={{ margin: '3px 0 0', fontSize: 11, opacity: 0.9 }}>
            {mockMode
              ? 'This application does NOT contact emergency services or send real SMS messages. In a real emergency, call 112 directly.'
              : 'SOS alerts are saved to RakshaPath and visible on the internal Police Console (simulated dispatch), with SMS queued unless Twilio credentials are configured. Browser GPS stops if the browser closes or device locks. In an immediate life-threatening emergency, call 112.'}
          </p>
        </div>
        <a
          href="tel:112"
          className="btn btn-danger"
          style={{ whiteSpace: 'nowrap', textDecoration: 'none', padding: '8px 14px', fontSize: 12, minHeight: 44 }}
        >
          <Phone size={14} /> Call 112
        </a>
      </div>

      {/* Offline warning banner if disconnected */}
      {!isOnline && (
        <div
          role="status"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            padding: '10px 16px',
            borderRadius: 8,
            background: 'rgba(255, 198, 109, 0.15)',
            border: '1px solid var(--amber)',
            color: 'var(--amber)',
            marginBottom: 20,
            fontSize: 12,
          }}
        >
          <WifiOff size={16} />
          <span>
            <strong>Offline mode detected:</strong> You are currently disconnected. SOS alerts will be queued locally and can be safely retried once network connectivity returns.
          </span>
        </div>
      )}

      {/* Location permission / unavailability notice */}
      {geoError && sosState !== 'idle' && (
        <div
          role="status"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            padding: '10px 16px',
            borderRadius: 8,
            background: 'rgba(255, 198, 109, 0.12)',
            border: '1px solid var(--amber)',
            color: 'var(--amber)',
            marginBottom: 20,
            fontSize: 12,
          }}
        >
          <AlertTriangle size={16} style={{ flexShrink: 0 }} />
          <span>{geoError}</span>
        </div>
      )}

      {/* Main SOS Trigger & Countdown Section */}
      <section className="panel panel-pad" style={{ textAlign: 'center', marginBottom: 24, padding: '36px 20px' }}>
        {sosState === 'idle' && (
          <div>
            <div style={{ maxWidth: 520, margin: '0 auto 16px' }}>
              <span className="pill pill-coral" style={{ marginBottom: 12 }}>
                {mockMode ? 'EMERGENCY ACTIVATION · DEMO' : 'EMERGENCY SOS CONSOLE'}
              </span>
              <h1 style={{ fontSize: 28, margin: '8px 0 6px' }}>Activate Emergency SOS</h1>
              <p className="muted" style={{ fontSize: 13 }}>
                Press the button below to start the emergency countdown. You can cancel before the alert is sent.
              </p>
            </div>

            {/* Configurable Countdown Duration Controls */}
            <div
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexWrap: 'wrap',
                gap: 8,
                margin: '0 auto 24px',
                padding: '6px 14px',
                borderRadius: 20,
                background: 'rgba(255, 255, 255, 0.04)',
                border: '1px solid var(--line, rgba(255,255,255,0.08))',
              }}
            >
              <span className="muted" style={{ fontSize: 11, fontWeight: 600 }}>Countdown duration:</span>
              {[3, 5, 10].map((secs) => (
                <button
                  key={secs}
                  type="button"
                  className={`btn ${configuredCountdown === secs ? 'btn-toggle-active' : 'btn-quiet'}`}
                  style={{ minHeight: 28, padding: '2px 10px', fontSize: 11, borderRadius: 14 }}
                  onClick={() => {
                    setConfiguredCountdown(secs)
                    setCountdown(secs)
                  }}
                  aria-label={`${secs} seconds countdown${secs === 5 ? ' (default)' : ''}`}
                >
                  {secs}s{secs === 5 ? ' (Default)' : ''}
                </button>
              ))}
            </div>

            <div>
              <button
                type="button"
                className="btn btn-danger"
                disabled={isSubmittingSos}
                onClick={handleStartCountdown}
                aria-label="Start Emergency SOS Countdown"
                style={{
                  width: 180,
                  height: 180,
                  borderRadius: '50%',
                  fontSize: 22,
                  fontWeight: 800,
                  letterSpacing: '0.06em',
                  margin: '12px auto',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 8,
                  boxShadow: '0 0 0 12px rgba(255, 90, 79, 0.2), 0 12px 36px rgba(255, 90, 79, 0.4)',
                  cursor: 'pointer',
                  transition: 'transform 0.15s ease',
                }}
              >
                <ShieldAlert size={48} />
                <span>SOS</span>
              </button>
            </div>
            <p className="muted" style={{ fontSize: 11, marginTop: 16 }}>
              Tap once to begin {configuredCountdown}-second countdown
            </p>
          </div>
        )}

        {sosState === 'counting' && (
          <div aria-live="polite">
            <span className="pill pill-coral" style={{ marginBottom: 12 }}>
              SOS COUNTDOWN IN PROGRESS
            </span>
            <h2 style={{ fontSize: 26, margin: '8px 0' }}>
              {mockMode ? 'Sending simulated alert in...' : 'Transmitting emergency SOS in...'}
            </h2>
            {geoLoading && (
              <p className="muted" style={{ fontSize: 12, margin: '4px 0 0' }}>
                Requesting high-accuracy device GPS fix...
              </p>
            )}

            {/* Countdown circular display */}
            <div
              style={{
                width: 160,
                height: 160,
                borderRadius: '50%',
                border: '6px solid var(--danger)',
                margin: '24px auto',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                background: 'rgba(255, 90, 79, 0.08)',
              }}
            >
              <span style={{ fontSize: 56, fontWeight: 900, color: 'var(--danger)' }}>
                {countdown}
              </span>
              <span style={{ fontSize: 11, letterSpacing: '0.1em', textTransform: 'uppercase', color: 'var(--muted)' }}>
                seconds
              </span>
            </div>

            {/* Action buttons: prominent cancel + guarded immediate dispatch */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14, alignItems: 'center', marginTop: 20 }}>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', justifyContent: 'center' }}>
                <button
                  type="button"
                  className="btn btn-quiet"
                  onClick={handleCancelCountdown}
                  style={{ minHeight: 48, padding: '0 32px', fontSize: 16, fontWeight: 700 }}
                >
                  Cancel SOS
                </button>
                {isSirenOn && (
                  <button
                    type="button"
                    className="btn btn-quiet"
                    onClick={handleToggleSiren}
                    style={{ minHeight: 48, padding: '0 20px', fontSize: 14, display: 'inline-flex', alignItems: 'center', gap: 6 }}
                    aria-label="Silence siren audio"
                  >
                    <VolumeX size={16} /> Silence Siren
                  </button>
                )}
              </div>

              {!confirmBypass ? (
                <button
                  type="button"
                  className="btn btn-quiet"
                  onClick={() => setConfirmBypass(true)}
                  style={{ fontSize: 12, opacity: 0.8 }}
                  aria-label="Skip countdown demo shortcut"
                >
                  {mockMode ? 'Skip countdown (Demo testing shortcut)' : 'Send immediately (skip countdown)'}
                </button>
              ) : (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    justifyContent: 'center',
                    gap: 10,
                    padding: '8px 14px',
                    borderRadius: 8,
                    background: 'rgba(255, 107, 107, 0.12)',
                    border: '1px solid var(--coral)',
                  }}
                >
                  <span style={{ fontSize: 12, color: 'var(--coral)' }}>Confirm immediate test dispatch?</span>
                  <button
                    type="button"
                    className="btn btn-danger"
                    disabled={isSubmittingSos}
                    style={{ minHeight: 34, padding: '4px 14px', fontSize: 12 }}
                    onClick={() => {
                      setConfirmBypass(false)
                      handleConfirmSos()
                    }}
                  >
                    Dispatch now (Demo)
                  </button>
                  <button
                    type="button"
                    className="btn btn-quiet"
                    style={{ minHeight: 34, padding: '4px 10px', fontSize: 12 }}
                    onClick={() => setConfirmBypass(false)}
                  >
                    Back
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {sosState === 'cancelled' && (
          <div style={{ padding: '16px 0' }}>
            <div
              style={{
                width: 68,
                height: 68,
                borderRadius: '50%',
                background: 'rgba(255, 255, 255, 0.08)',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                marginBottom: 12,
              }}
            >
              <RotateCcw size={32} color="var(--accent)" />
            </div>
            <h2 style={{ fontSize: 22, margin: '0 0 6px' }}>SOS Countdown Cancelled</h2>
            <p className="muted" style={{ fontSize: 13, marginBottom: 20 }}>
              No emergency alert was prepared or transmitted.
            </p>
            <button type="button" className="btn btn-primary" onClick={handleResetSos}>
              Return to SOS Home
            </button>
          </div>
        )}

        {sosState === 'active' && (
          <div style={{ textAlign: 'left' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16, flexWrap: 'wrap', gap: 10 }}>
              <span
                className={`pill ${
                  activeAlert?.status === SOS_STATUS.SENT || activeAlert?.status === SOS_STATUS.DELIVERY_CONFIRMED
                    ? 'pill-coral'
                    : 'pill-accent'
                }`}
              >
                {activePillLabel}
              </span>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className={`btn ${isSirenOn ? 'btn-danger' : 'btn-quiet'}`}
                  onClick={handleToggleSiren}
                  style={{ fontSize: 12, minHeight: 34, display: 'inline-flex', alignItems: 'center', gap: 6 }}
                  aria-label={isSirenOn ? 'Stop Siren' : 'Start Siren'}
                >
                  {isSirenOn ? (
                    <>
                      <VolumeX size={14} /> Stop Siren
                    </>
                  ) : (
                    <>
                      <Volume2 size={14} /> Start Siren
                    </>
                  )}
                </button>
                <button
                  type="button"
                  className="btn btn-quiet"
                  onClick={handleResetSos}
                  style={{ fontSize: 12, minHeight: 34 }}
                >
                  {mockMode ? 'Reset SOS Demo' : 'Return to SOS Console'}
                </button>
              </div>
            </div>

            <h2 style={{ fontSize: 22, margin: '0 0 8px' }}>
              {mockMode ? 'Emergency Alert Lifecycle (Simulated)' : 'Emergency SOS Status & Telemetry'}
            </h2>
            <p className="muted" style={{ fontSize: 12, marginBottom: 14 }}>
              Status lifecycle: Prepared → Queued → Sent (simulated).
            </p>

            {/* Backend SOS & Police Incident Identifiers (Live Mode) */}
            {!mockMode && activeAlert?.remoteId && (
              <div
                style={{
                  padding: '10px 14px',
                  borderRadius: 8,
                  background: 'rgba(45, 226, 176, 0.08)',
                  border: '1px solid rgba(45, 226, 176, 0.25)',
                  marginBottom: 16,
                  fontSize: 12,
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: '6px 18px',
                  alignItems: 'center',
                }}
              >
                <span>
                  <strong>SOS ID:</strong>{' '}
                  <code style={{ fontFamily: 'monospace' }} data-testid="backend-sos-id">
                    {activeAlert.remoteId}
                  </code>
                </span>
                {activeAlert.policeIncidentNumber && (
                  <span>
                    <strong>Police Incident:</strong>{' '}
                    <code style={{ fontFamily: 'monospace' }} data-testid="police-incident-number">
                      {activeAlert.policeIncidentNumber}
                    </code>
                  </span>
                )}
                <span>
                  <strong>Backend Status:</strong>{' '}
                  <span style={{ textTransform: 'uppercase', fontWeight: 700 }}>{activeAlert.backendStatus}</span>
                </span>
              </div>
            )}

            {/* Loading state while awaiting FastAPI */}
            {isSubmittingSos && (
              <div
                role="status"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  padding: '10px 14px',
                  borderRadius: 8,
                  background: 'rgba(255,255,255,0.04)',
                  marginBottom: 16,
                  fontSize: 12,
                }}
              >
                <Loader2 size={16} />
                <span>Communicating with RakshaPath emergency server...</span>
              </div>
            )}

            {/* Error state banner */}
            {transmissionError && (
              <div
                role="alert"
                style={{
                  padding: '10px 14px',
                  borderRadius: 8,
                  background: 'rgba(255, 90, 79, 0.12)',
                  border: '1px solid var(--danger)',
                  color: 'var(--danger)',
                  marginBottom: 16,
                  fontSize: 12,
                }}
              >
                <strong>Transmission error:</strong> {transmissionError}
              </div>
            )}

            {/* Timeline */}
            <div style={{ display: 'grid', gap: 12, marginBottom: 24 }}>
              {alertTimeline.map((item, idx) => (
                <div
                  key={idx}
                  style={{
                    display: 'flex',
                    gap: 14,
                    padding: '12px 16px',
                    borderRadius: 8,
                    background: 'var(--panel-alt, rgba(255, 255, 255, 0.03))',
                    borderLeft: `4px solid ${
                      item.status === SOS_STATUS.SENT || item.status === SOS_STATUS.DELIVERY_CONFIRMED
                        ? 'var(--accent)'
                        : item.status === SOS_STATUS.FAILED || item.status === SOS_STATUS.CANCELLED
                          ? 'var(--danger)'
                          : 'var(--amber)'
                    }`,
                  }}
                >
                  <span
                    style={{
                      color:
                        item.status === SOS_STATUS.SENT || item.status === SOS_STATUS.DELIVERY_CONFIRMED
                          ? 'var(--accent)'
                          : item.status === SOS_STATUS.FAILED || item.status === SOS_STATUS.CANCELLED
                            ? 'var(--danger)'
                            : 'var(--amber)',
                      marginTop: 2,
                    }}
                  >
                    <CheckCircle2 size={18} />
                  </span>
                  <div style={{ flex: 1 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <strong style={{ fontSize: 14 }}>Status: {item.status}</strong>
                      <span className="muted" style={{ fontSize: 11 }}>{item.time}</span>
                    </div>
                    <p className="muted" style={{ fontSize: 12, margin: '4px 0 0' }}>
                      {item.detail}
                    </p>
                  </div>
                </div>
              ))}
            </div>

            {/* Location & Contacts summary */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 14, marginBottom: 20 }}>
              <div className="panel panel-pad" style={{ background: 'rgba(255,255,255,0.02)' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                  <MapPin size={16} color="var(--accent)" />
                  <strong>Transmitted Location</strong>
                </div>
                <p style={{ fontSize: 13, margin: '0 0 4px' }}>
                  {activeAlert?.location?.coordsText ||
                    (geoLoading ? 'Acquiring GPS coordinates...' : 'Location unavailable')}
                </p>
                {activeAlert?.location?.accuracy != null && (
                  <span className="muted" style={{ fontSize: 11, display: 'block' }}>
                    Accuracy: ±{activeAlert.location.accuracy} meters
                  </span>
                )}
                {!activeAlert?.location?.available && activeAlert?.location?.detail && (
                  <span className="muted" style={{ fontSize: 11, display: 'block' }}>
                    {activeAlert.location.detail}
                  </span>
                )}
              </div>

              <div className="panel panel-pad" style={{ background: 'rgba(255,255,255,0.02)' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                  <Users size={16} color="var(--accent)" />
                  <strong>{mockMode ? 'Simulated Recipients' : 'Emergency Recipients & SMS Status'}</strong>
                </div>
                <p style={{ fontSize: 13, margin: '0 0 4px' }}>
                  {mockMode
                    ? contacts.length
                      ? `${contacts.length} Trusted Contacts`
                      : '3 Demo Emergency Contacts'
                    : contacts.length > 0
                      ? `${contacts.length} Trusted Contact${contacts.length === 1 ? '' : 's'} Linked`
                      : '0 Emergency Contacts Configured'}
                </p>
                <span className="muted" style={{ fontSize: 11 }}>
                  {mockMode
                    ? isOnline
                      ? 'Police Dashboard feed notified'
                      : 'Queued locally; police feed updated upon reconnection'
                    : activeAlert?.pendingBackendSync
                      ? 'Queued locally until backend connection succeeds'
                      : activeAlert?.backendStatus === 'sent'
                        ? `${activeAlert.contactsNotifiedCount} SMS dispatched · Police Console notified`
                        : activeAlert?.failureReason ||
                          'Police Console notified (simulated feed); SMS queued pending Twilio configuration'}
                </span>
              </div>
            </div>

            {/* Action buttons */}
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              {activeAlert?.status !== SOS_STATUS.CANCELLED && (
                <button
                  type="button"
                  className="btn"
                  disabled={isSubmittingSos}
                  onClick={handleRetryTransmission}
                  style={{ minHeight: 44 }}
                >
                  <RefreshCw size={14} />{' '}
                  {mockMode ? 'Retry Transmission (Demo)' : 'Retry Transmission'}
                </button>
              )}
              {!mockMode && activeAlert?.remoteId && activeAlert?.status !== SOS_STATUS.CANCELLED && (
                <button
                  type="button"
                  className="btn btn-quiet"
                  disabled={isCancellingRemote}
                  onClick={handleCancelActiveRemoteSos}
                  style={{ minHeight: 44 }}
                >
                  <XCircle size={14} />{' '}
                  {isCancellingRemote ? 'Cancelling SOS...' : 'Cancel Active SOS'}
                </button>
              )}
              <a href="tel:112" className="btn btn-danger" style={{ minHeight: 44, display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <Phone size={14} /> Call 112 (Phone Dialler)
              </a>
            </div>
          </div>
        )}
      </section>

      {/* Emergency Assistance Tools Grid */}
      <section style={{ marginBottom: 24 }}>
        <h3 style={{ fontSize: 18, marginBottom: 12 }}>Emergency Assistance Tools</h3>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 14 }}>
          {/* Siren */}
          <article className="panel panel-pad" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                <strong>Audible Siren</strong>
                <span className={`pill ${isSirenOn ? 'pill-coral' : 'pill-quiet'}`}>
                  {isSirenOn ? 'ACTIVE' : 'OFF'}
                </span>
              </div>
              <p className="muted" style={{ fontSize: 12, margin: '0 0 16px' }}>
                High-decibel oscillating tone to draw immediate bystander attention.
              </p>
            </div>
            <button
              type="button"
              className={`btn ${isSirenOn ? 'btn-danger' : 'btn-primary'}`}
              onClick={handleToggleSiren}
              style={{ width: '100%', minHeight: 44 }}
            >
              {isSirenOn ? (
                <>
                  <VolumeX size={16} /> Stop Siren
                </>
              ) : (
                <>
                  <Volume2 size={16} /> Start Siren
                </>
              )}
            </button>
          </article>

          {/* Fake Call */}
          <article className="panel panel-pad" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                <strong>Fake Phone Call</strong>
                <span className="pill pill-accent">DISCREET</span>
              </div>
              <p className="muted" style={{ fontSize: 12, margin: '0 0 16px' }}>
                Simulate an incoming phone call to excuse yourself from uncomfortable situations.
              </p>
            </div>
            <button
              type="button"
              className="btn btn-quiet"
              onClick={() => setShowFakeCall(true)}
              style={{ width: '100%', minHeight: 44 }}
            >
              <Phone size={16} /> Trigger Fake Call
            </button>
          </article>

          {/* Safety Check-in */}
          <article className="panel panel-pad" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                <strong>Safety Check-In</strong>
                <span className="pill pill-accent">TIMER</span>
              </div>
              <p className="muted" style={{ fontSize: 12, margin: '0 0 16px' }}>
                Set a countdown timer. If you do not mark "I am safe", your circle is alerted.
              </p>
            </div>
            <button
              type="button"
              className="btn btn-quiet"
              onClick={() => setShowCheckIn(true)}
              style={{ width: '100%', minHeight: 44 }}
            >
              <Clock size={16} /> Start Check-In Timer
            </button>
          </article>

          {/* Suspicious Situation */}
          <article className="panel panel-pad" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                <strong>Following Me Mode</strong>
                <span className="pill pill-coral">SAFETY</span>
              </div>
              <p className="muted" style={{ fontSize: 12, margin: '0 0 16px' }}>
                Strobe screen flash, stealth dark mode, and quick emergency access.
              </p>
            </div>
            <button
              type="button"
              className="btn btn-quiet"
              onClick={() => setShowSuspicious(true)}
              style={{ width: '100%', minHeight: 44 }}
            >
              <ShieldAlert size={16} /> Open Safety Helper
            </button>
          </article>
        </div>
      </section>

      {/* Hardware Triggers Explanation (FR-72) */}
      <section className="panel panel-pad" style={{ marginBottom: 24 }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 14 }}>
          <div
            style={{
              width: 44,
              height: 44,
              borderRadius: 8,
              background: 'rgba(100, 226, 186, 0.12)',
              color: 'var(--mint)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <Smartphone size={22} />
          </div>
          <div style={{ flex: 1 }}>
            <strong style={{ fontSize: 15 }}>Hardware Triggers: Shake & Volume Button SOS</strong>
            <p className="muted" style={{ fontSize: 12, margin: '4px 0 12px' }}>
              In the native RakshaPath Android application, emergency SOS can be activated discretely without unlocking your device by shaking vigorously or pressing the power/volume button 4 times in rapid succession. Web browsers cannot run background GPS or hardware button listeners while closed or locked.
            </p>
            <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-quiet"
                onClick={handleSimulateShake}
                style={{ fontSize: 12, minHeight: 38 }}
              >
                <Radio size={14} /> Simulate Shake Event (Demo)
              </button>
              {shakeSimulated && (
                <span className="pill pill-coral" style={{ fontSize: 11 }}>
                  Shake gesture detected! Triggering countdown...
                </span>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* User SOS History Section (FR-68) */}
      <section className="panel panel-pad" style={{ marginBottom: 24 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <History size={18} color="var(--accent)" />
            <h3 style={{ fontSize: 17, margin: 0 }}>Your SOS History</h3>
          </div>
          {history.length > 0 && mockMode && (
            <button
              type="button"
              className="btn btn-quiet"
              onClick={handleClearHistory}
              style={{ fontSize: 11, padding: '4px 10px', minHeight: 32 }}
              title="Clear history for current user"
            >
              <Trash2 size={13} /> Clear History
            </button>
          )}
        </div>

        {history.length === 0 ? (
          <div className="empty-state" style={{ minHeight: 90, textAlign: 'center', padding: '20px 0' }}>
            <span className="muted" style={{ fontSize: 12 }}>
              No previous emergency alerts recorded for this account ({user?.email || 'User'}).
            </span>
          </div>
        ) : (
          <div style={{ display: 'grid', gap: 10 }}>
            {history.map((item, index) => (
              <div
                key={item.id || index}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: 8,
                  padding: '12px 14px',
                  borderRadius: 6,
                  background: 'rgba(255, 255, 255, 0.02)',
                  border: '1px solid rgba(255, 255, 255, 0.06)',
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <strong style={{ fontSize: 13, fontFamily: mockMode ? 'inherit' : 'monospace' }}>
                      {item.policeIncidentNumber || item.id}
                    </strong>
                    <span
                      className={`pill ${
                        item.status === SOS_STATUS.SENT || item.status === SOS_STATUS.DELIVERY_CONFIRMED
                          ? 'pill-coral'
                          : 'pill-accent'
                      }`}
                      style={{ fontSize: 10, padding: '2px 6px' }}
                    >
                      {item.status}
                    </span>
                  </div>
                  <p className="muted" style={{ fontSize: 11, margin: '3px 0 0' }}>
                    {item.location?.coordsText || 'Location unavailable'} ·{' '}
                    {mockMode
                      ? `${item.contactsCount || 3} contacts alerted`
                      : item.backendStatus === 'sent'
                        ? `${item.contactsNotifiedCount || 0} contacts notified`
                        : `${item.queuedContactsCount ?? item.contactsCount ?? 0} contact(s) queued`}
                  </p>
                </div>
                <span className="muted" style={{ fontSize: 11 }}>
                  {item.displayTime || new Date(item.timestamp).toLocaleTimeString()}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Emergency Contacts Quick Link */}
      <section className="notice" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <Users size={16} />
          <span>
            {contacts.length} emergency contact{contacts.length === 1 ? '' : 's'} currently configured for this account.
          </span>
        </div>
        <Link to="/contacts" className="btn btn-quiet" style={{ fontSize: 11, textDecoration: 'none' }}>
          Manage Contacts
        </Link>
      </section>
    </div>
  )
}

export default SosPage
