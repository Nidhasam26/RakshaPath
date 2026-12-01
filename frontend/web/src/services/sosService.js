import storageService from './storageService'
import { POLICE_ALERTS_KEY } from './mockApi'
import { demoPoliceAlerts } from '../data/demoData'
import { notificationService, NOTIFICATION_TYPES } from './notificationService'
import { isMockEnabled } from '../config/apiConfig'
import { apiRequest } from './apiClient'

export const SOS_STATUS = {
  PREPARED: 'Prepared',
  QUEUED: 'Queued',
  SENT: 'Sent (simulated)',
  DELIVERY_CONFIRMED: 'Delivery Confirmed',
  FAILED: 'Failed',
  CANCELLED: 'Cancelled',
}

export function getUserSosHistoryKey(userId) {
  return userId ? `rakshapath:${userId}:sos_history` : 'rakshapath:guest:sos_history'
}

/**
 * Maps a FastAPI SOSResponse object to the frontend SOS alert model,
 * preserving honest status lifecycle rules (never claiming Delivery Confirmed
 * unless backend explicitly confirms delivery).
 */
export function mapRemoteSosAlert(remote, clientLocation = null) {
  if (!remote) return null

  const rawStatus = String(remote.status || 'queued').toLowerCase()
  let displayStatus = SOS_STATUS.QUEUED
  if (rawStatus === 'prepared') {
    displayStatus = SOS_STATUS.PREPARED
  } else if (rawStatus === 'queued') {
    displayStatus = SOS_STATUS.QUEUED
  } else if (rawStatus === 'sent') {
    displayStatus = SOS_STATUS.SENT
  } else if (rawStatus === 'delivery_confirmed') {
    displayStatus = SOS_STATUS.DELIVERY_CONFIRMED
  } else if (rawStatus === 'failed') {
    displayStatus = SOS_STATUS.FAILED
  } else if (rawStatus === 'cancelled') {
    displayStatus = SOS_STATUS.CANCELLED
  }

  const noteStr = remote.note || ''
  const isLocUnavailable =
    remote.location_available === false ||
    (Number(remote.lat) === 0 && Number(remote.lng) === 0 && noteStr.includes('[Location unavailable]'))

  let resolvedLocation
  if (isLocUnavailable) {
    resolvedLocation = {
      available: false,
      coordsText: 'Location unavailable (no GPS coordinates attached)',
      detail: clientLocation?.detail || 'GPS permission denied or device fix unavailable.',
    }
  } else {
    const lat = Number(remote.lat)
    const lng = Number(remote.lng)
    const sourceLabel = remote.location_source === 'active_trip' ? ' (from active trip)' : ''
    resolvedLocation = {
      available: true,
      latitude: lat,
      longitude: lng,
      accuracy: clientLocation?.accuracy ?? null,
      recordedAt: clientLocation?.recordedAt || remote.created_at,
      coordsText: `${lat.toFixed(4)}° N, ${lng.toFixed(4)}° E${sourceLabel}`,
      source: remote.location_source || 'gps',
    }
  }

  const createdDate = remote.created_at ? new Date(remote.created_at) : new Date()
  const totalContacts =
    (Number(remote.contacts_notified_count) || 0) + (Number(remote.queued_contacts_count) || 0)

  return {
    id: String(remote.id),
    remoteId: String(remote.id),
    idempotencyKey: remote.idempotency_key || null,
    status: displayStatus,
    backendStatus: rawStatus,
    failureReason: remote.failure_reason || null,
    policeIncidentId: remote.police_incident_id ? String(remote.police_incident_id) : null,
    policeIncidentNumber: remote.police_incident_number || null,
    contactsNotifiedCount: Number(remote.contacts_notified_count) || 0,
    queuedContactsCount: Number(remote.queued_contacts_count) || 0,
    contactsCount: totalContacts,
    timestamp: createdDate.toISOString(),
    displayTime: `${createdDate.toLocaleDateString()} ${createdDate.toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })}`,
    cancelledAt: remote.cancelled_at || null,
    note: remote.note || null,
    isOffline: false,
    pendingBackendSync: false,
    location: resolvedLocation,
  }
}

export const sosService = {
  mapRemoteSosAlert,

  getHistory(userId) {
    const key = getUserSosHistoryKey(userId)
    return storageService.get(key, [])
  },

  /**
   * Adds or updates a user SOS history record in user-namespaced storage.
   * Deduplicates by alert id or idempotencyKey so retries never create duplicate entries.
   */
  addHistoryItem(userId, item) {
    const key = getUserSosHistoryKey(userId)
    const current = this.getHistory(userId)
    const existingIndex = current.findIndex(
      (h) =>
        h.id === item.id ||
        (item.idempotencyKey && h.idempotencyKey && h.idempotencyKey === item.idempotencyKey)
    )

    let updated
    if (existingIndex >= 0) {
      updated = [...current]
      updated[existingIndex] = { ...updated[existingIndex], ...item }
    } else {
      updated = [item, ...current]
    }

    storageService.set(key, updated)
    return updated
  },

  /**
   * Triggers a real authenticated backend SOS alert via POST /sos.
   */
  async triggerRemoteSos({
    lat = null,
    lng = null,
    accuracy = null,
    recordedAt = null,
    note = '',
    channel = 'online',
    idempotencyKey = null,
  } = {}) {
    const hasCoords =
      typeof lat === 'number' &&
      typeof lng === 'number' &&
      Number.isFinite(lat) &&
      Number.isFinite(lng)

    const headers = {}
    if (idempotencyKey) {
      headers['X-Idempotency-Key'] = idempotencyKey
    }

    return await apiRequest('/sos', {
      method: 'POST',
      headers,
      body: {
        lat: hasCoords ? lat : null,
        lng: hasCoords ? lng : null,
        ...(typeof accuracy === 'number' && Number.isFinite(accuracy) && { accuracy_m: accuracy }),
        ...(recordedAt && { recorded_at: recordedAt }),
        note: note || 'Emergency distress trigger',
        channel,
        ...(idempotencyKey && { idempotency_key: idempotencyKey }),
      },
    })
  },

  /**
   * Retries pending contact notifications for an existing backend SOS alert via POST /sos/{id}/retry.
   * Falls back to GET /sos/{id} if running against an un-reloaded backend instance.
   */
  async retryRemoteSos(sosId) {
    try {
      return await apiRequest(`/sos/${sosId}/retry`, {
        method: 'POST',
      })
    } catch (err) {
      if (err?.status === 404) {
        return await apiRequest(`/sos/${sosId}`)
      }
      throw err
    }
  },

  /**
   * Cancels an active backend SOS alert via POST /sos/{id}/cancel.
   */
  async cancelRemoteSos(sosId, reason = 'Cancelled by user') {
    return await apiRequest(`/sos/${sosId}/cancel`, {
      method: 'POST',
      body: { reason },
    })
  },

  /**
   * Fetches real user SOS history from GET /sos and caches in user storage.
   */
  async fetchRemoteHistory(userId) {
    if (isMockEnabled()) {
      return this.getHistory(userId)
    }
    const data = await apiRequest('/sos')
    if (Array.isArray(data)) {
      const mapped = data.map((item) => mapRemoteSosAlert(item))
      if (userId) {
        storageService.set(getUserSosHistoryKey(userId), mapped)
      }
      return mapped
    }
    return []
  },

  /**
   * Fetches single SOS detail from GET /sos/{id}.
   */
  async fetchRemoteSosDetail(sosId) {
    const data = await apiRequest(`/sos/${sosId}`)
    return mapRemoteSosAlert(data)
  },

  clearHistory(userId) {
    const key = getUserSosHistoryKey(userId)
    storageService.set(key, [])
  },

  /**
   * Dispatches the simulated SOS alert into the shared Police Dashboard store (mock mode only).
   * Ensures idempotency and privacy safeguards.
   */
  dispatchToPoliceFeed(alert, user) {
    if (!isMockEnabled()) return null

    const currentAlerts = storageService.get(POLICE_ALERTS_KEY, demoPoliceAlerts)
    const alertId = alert.id || `SOS-${Date.now().toString().slice(-4)}`
    const existingIndex = currentAlerts.findIndex((a) => a.id === alertId)

    const incidentData = {
      id: alertId,
      name: user?.name || 'Traveller (Demo)',
      location: alert.location?.address || alert.location?.coordsText || 'Coordinates shared (Demo)',
      time: 'Just now',
      status: 'New',
      severity: alert.severity || 'Critical',
      category: 'SOS Emergency',
      coords: alert.location?.coordinates || null,
      hasCoordinates: Boolean(alert.location?.coordinates),
      detail: `Simulated SOS alert triggered (${alert.status || 'Sent (simulated)'}). ${alert.contactsCount || 0} emergency contacts queued for demo notification.`,
      phone: '+91 98765 43210 (Demo Contact)',
      isSimulatedSos: true,
      timestamp: alert.timestamp || new Date().toISOString(),
      history: [
        {
          action: 'Alert Triggered (Demo)',
          time: new Date().toISOString(),
          by: user?.name || 'Traveller',
        },
      ],
    }

    let updated
    if (existingIndex >= 0) {
      updated = [...currentAlerts]
      updated[existingIndex] = { ...updated[existingIndex], ...incidentData }
    } else {
      updated = [incidentData, ...currentAlerts]
    }

    storageService.set(POLICE_ALERTS_KEY, updated)

    notificationService.addNotification(user?.id, {
      type: NOTIFICATION_TYPES.SOS,
      title: 'Emergency SOS Alert Queued',
      message: `Emergency SOS status: ${alert.status || 'Sent (simulated)'}. Dispatched to Police feed.`,
      severity: 'Critical',
    })

    return incidentData
  },
}

export default sosService
