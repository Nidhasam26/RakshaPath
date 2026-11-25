import storageService from './storageService'
import { POLICE_ALERTS_KEY } from './mockApi'
import { demoPoliceAlerts } from '../data/demoData'
import { notificationService, NOTIFICATION_TYPES } from './notificationService'
import { USE_MOCK } from '../config/apiConfig'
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

export const sosService = {
  getHistory(userId) {
    const key = getUserSosHistoryKey(userId)
    return storageService.get(key, [])
  },

  /**
   * Adds or updates a user SOS history record.
   * If an item with the same ID already exists (e.g. status update or retry),
   * it updates the existing entry to prevent duplicate history records.
   */
  addHistoryItem(userId, item) {
    const key = getUserSosHistoryKey(userId)
    const current = this.getHistory(userId)
    const existingIndex = current.findIndex((h) => h.id === item.id)

    let updated
    if (existingIndex >= 0) {
      updated = [...current]
      updated[existingIndex] = { ...updated[existingIndex], ...item }
    } else {
      updated = [item, ...current]
    }

    storageService.set(key, updated)

    // When live backend is enabled, send real SOS alert to FastAPI
    if (!USE_MOCK && (item.status === SOS_STATUS.QUEUED || item.status === SOS_STATUS.PREPARED)) {
      this.triggerRemoteSos({
        lat: item.location?.latitude,
        lng: item.location?.longitude,
        note: item.location?.coordsText || item.detail || 'Emergency SOS',
      }).then((remoteAlert) => {
        if (remoteAlert) {
          const fresh = this.getHistory(userId)
          const idx = fresh.findIndex((h) => h.id === item.id)
          if (idx >= 0) {
            fresh[idx] = {
              ...fresh[idx],
              remoteId: remoteAlert.id,
              policeIncidentNumber: remoteAlert.police_incident_number,
              backendStatus: remoteAlert.status,
              failureReason: remoteAlert.failure_reason,
            }
            storageService.set(key, fresh)
          }
        }
      }).catch((err) => {
        console.warn('Could not dispatch real SOS to backend:', err)
      })
    }

    return updated
  },

  /**
   * Triggers real backend SOS alert via POST /sos.
   */
  async triggerRemoteSos({ lat, lng, note, channel = 'online' } = {}) {
    try {
      const res = await apiRequest('/sos', {
        method: 'POST',
        body: {
          lat: typeof lat === 'number' ? lat : null,
          lng: typeof lng === 'number' ? lng : null,
          note: note || 'Emergency distress trigger',
          channel,
        },
      })
      return res
    } catch (err) {
      console.error('Remote SOS trigger error:', err)
      throw err
    }
  },

  /**
   * Cancels real backend SOS alert via POST /sos/{id}/cancel.
   */
  async cancelRemoteSos(sosId, reason = 'Cancelled by user') {
    try {
      return await apiRequest(`/sos/${sosId}/cancel`, {
        method: 'POST',
        body: { reason },
      })
    } catch (err) {
      console.error('Remote SOS cancel error:', err)
      throw err
    }
  },

  /**
   * Fetches real user SOS history from GET /sos.
   */
  async fetchRemoteHistory() {
    try {
      return await apiRequest('/sos')
    } catch (err) {
      console.warn('Could not fetch remote SOS history:', err)
      return []
    }
  },

  clearHistory(userId) {
    const key = getUserSosHistoryKey(userId)
    storageService.set(key, [])
  },

  /**
   * Dispatches the simulated SOS alert into the shared Police Dashboard store.
   * Ensures idempotency: updates existing incident if alert ID already exists,
   * avoiding duplicate alerts upon retries.
   * Protects private user credentials by only sharing necessary simulated data.
   */
  dispatchToPoliceFeed(alert, user) {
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
      coords: alert.location?.coordinates || [12.9345, 77.6245],
      detail: `Simulated SOS alert triggered (${alert.status || 'Sent (simulated)'}). ${alert.contactsCount || 0} emergency contacts queued for demo notification.`,
      // Privacy safeguard: do not expose private user account email or raw keys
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

    // Notify user of SOS dispatch status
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
