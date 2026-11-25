import { API_BASE_URL } from '../config/apiConfig'
import { apiRequest, getAuthToken } from './apiClient'

function mapBackendIncidentToAlert(inc) {
  if (!inc) return null

  // Map backend status to screen's expected format ('New', 'In Progress', 'Acknowledged', 'Resolved')
  let displayStatus = 'New'
  if (inc.status === 'dispatched') {
    displayStatus = 'In Progress'
  } else if (inc.status === 'acknowledged') {
    displayStatus = 'Acknowledged'
  } else if (inc.status === 'resolved') {
    displayStatus = 'Resolved'
  }

  // Capitalize severity
  const severityStr = inc.severity ? inc.severity.charAt(0).toUpperCase() + inc.severity.slice(1).toLowerCase() : 'Critical'

  const history = [
    {
      action: 'Alert Triggered',
      time: inc.created_at || new Date().toISOString(),
      by: 'RakshaPath Sensor',
    },
  ]

  if (inc.dispatched_at) {
    history.push({
      action: `Unit Dispatched (${inc.dispatched_unit || 'PCR-Unit'})`,
      time: inc.dispatched_at,
      by: 'Dispatcher',
    })
  }

  if (inc.resolved_at) {
    history.push({
      action: 'Incident Resolved',
      time: inc.resolved_at,
      by: 'Field Console',
    })
  }

  return {
    id: inc.id,
    name: inc.incident_number ? `Incident ${inc.incident_number}` : 'Emergency Incident',
    location: `Coords: (${Number(inc.lat).toFixed(4)}, ${Number(inc.lng).toFixed(4)})`,
    time: inc.created_at ? new Date(inc.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'Just now',
    status: displayStatus,
    severity: severityStr,
    category: 'SOS Emergency',
    coords: [Number(inc.lat) || 12.9716, Number(inc.lng) || 77.5946],
    detail: inc.description || 'Emergency panic alert received.',
    phone: 'Verified via Emergency System',
    isSimulatedSos: inc.simulated ?? true,
    timestamp: inc.created_at || new Date().toISOString(),
    incidentNumber: inc.incident_number,
    dispatchedUnit: inc.dispatched_unit,
    history,
  }
}

export const policeService = {
  /**
   * Fetches incidents from GET /police/incidents.
   */
  async fetchIncidents({ status, severity, limit = 50, offset = 0 } = {}) {
    const params = new URLSearchParams()
    if (status) params.append('status', status)
    if (severity) params.append('severity', severity)
    params.append('limit', String(limit))
    params.append('offset', String(offset))

    const data = await apiRequest(`/police/incidents?${params.toString()}`)
    if (Array.isArray(data)) {
      return data.map(mapBackendIncidentToAlert)
    }
    return []
  },

  /**
   * Fetches incident details from GET /police/incidents/{id}.
   */
  async fetchIncidentDetail(incidentId) {
    const data = await apiRequest(`/police/incidents/${incidentId}`)
    return mapBackendIncidentToAlert(data)
  },

  /**
   * Updates incident status via PATCH /police/incidents/{id}/status.
   */
  async updateIncidentStatus(incidentId, newStatus, dispatchedUnit = null) {
    let backendStatus = 'new'
    if (newStatus === 'In Progress' || newStatus === 'dispatched') {
      backendStatus = 'dispatched'
    } else if (newStatus === 'Acknowledged' || newStatus === 'acknowledged') {
      backendStatus = 'acknowledged'
    } else if (newStatus === 'Resolved' || newStatus === 'resolved') {
      backendStatus = 'resolved'
    }

    const payload = {
      status: backendStatus,
      dispatched_unit: dispatchedUnit,
    }

    const data = await apiRequest(`/police/incidents/${incidentId}/status`, {
      method: 'PATCH',
      body: payload,
    })
    return mapBackendIncidentToAlert(data)
  },

  /**
   * Fetches analytics metrics from GET /police/analytics.
   */
  async fetchAnalytics() {
    return await apiRequest('/police/analytics')
  },

  /**
   * Establishes real-time WebSocket connection to /ws/police?token={jwt}.
   * Automatically handles reconnection if socket disconnects.
   */
  connectWebSocket(onEvent, onError) {
    const token = getAuthToken()
    if (!token) {
      console.warn('Cannot connect to /ws/police without auth token.')
      return () => {}
    }

    const wsUrl = API_BASE_URL.replace(/^http/, 'ws') + `/ws/police?token=${encodeURIComponent(token)}`
    let ws = null
    let reconnectTimeout = null
    let pingInterval = null
    let isClosedIntentionally = false

    const connect = () => {
      try {
        ws = new WebSocket(wsUrl)

        ws.onopen = () => {
          console.info('Connected to Police live WebSocket stream.')
          pingInterval = setInterval(() => {
            if (ws && ws.readyState === WebSocket.OPEN) {
              ws.send('ping')
            }
          }, 25000)
        }

        ws.onmessage = (event) => {
          try {
            if (event.data === 'pong') return
            const parsed = JSON.parse(event.data)
            if (onEvent) {
              onEvent(parsed.event, parsed.data)
            }
          } catch (e) {
            console.debug('Received non-JSON websocket message:', event.data)
          }
        }

        ws.onerror = (err) => {
          if (onError) onError(err)
        }

        ws.onclose = (event) => {
          clearInterval(pingInterval)
          if (!isClosedIntentionally && event.code !== 1008) {
            console.warn('Police WebSocket closed. Reconnecting in 3s...')
            reconnectTimeout = setTimeout(connect, 3000)
          }
        }
      } catch (err) {
        console.warn('WebSocket connection error:', err)
        reconnectTimeout = setTimeout(connect, 3000)
      }
    }

    connect()

    return () => {
      isClosedIntentionally = true
      clearInterval(pingInterval)
      clearTimeout(reconnectTimeout)
      if (ws) {
        try {
          ws.close()
        } catch (_) {}
      }
    }
  },
}

export default policeService
