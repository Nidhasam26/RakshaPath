import { buildWebSocketUrl } from '../config/apiConfig'
import { apiRequest, getAuthToken } from './apiClient'

export function mapBackendIncidentToAlert(inc) {
  if (!inc) return null

  // Map backend status to screen's expected format ('New', 'In Progress', 'Acknowledged', 'Under Investigation', 'Resolved', 'Reopened')
  let displayStatus = 'New'
  if (inc.status === 'dispatched' || inc.status === 'in_progress') {
    displayStatus = 'In Progress'
  } else if (inc.status === 'acknowledged') {
    displayStatus = 'Acknowledged'
  } else if (inc.status === 'under_investigation') {
    displayStatus = 'Under Investigation'
  } else if (inc.status === 'resolved') {
    displayStatus = 'Resolved'
  } else if (inc.status === 'reopened') {
    displayStatus = 'Reopened'
  }

  // Capitalize severity
  const severityStr = inc.severity
    ? inc.severity.charAt(0).toUpperCase() + inc.severity.slice(1).toLowerCase()
    : 'Critical'

  const descStr = inc.description || ''
  const isLocUnavailable =
    inc.location_available === false ||
    (Number(inc.lat) === 0 && Number(inc.lng) === 0 && descStr.includes('Location: Unavailable'))

  let history = []
  if (Array.isArray(inc.events) && inc.events.length > 0) {
    history = inc.events.map((evt) => ({
      id: evt.id,
      action: evt.details?.action || evt.event_type?.replace(/_/g, ' ') || 'Incident Event',
      time: evt.created_at,
      by: evt.actor_name || 'System',
      details: evt.details || {},
      status: evt.details?.status || displayStatus,
      note: evt.details?.notes || evt.details?.reason || evt.details?.summary || '',
    }))
  } else {
    history = [
      {
        action: 'Alert Triggered',
        time: inc.created_at || new Date().toISOString(),
        by: 'RakshaPath SOS Service',
      },
    ]

    if (inc.acknowledged_at) {
      history.push({
        action: `Acknowledged${inc.acknowledged_by ? ` by ${inc.acknowledged_by}` : ''}`,
        time: inc.acknowledged_at,
        by: inc.acknowledged_by || 'Police Operator',
      })
    }

    if (inc.dispatched_at || inc.assigned_at) {
      history.push({
        action: `Assigned / In Progress (${inc.assigned_officer || inc.dispatched_unit || 'Field Unit'})`,
        time: inc.assigned_at || inc.dispatched_at,
        by: 'Dispatcher',
      })
    }

    if (inc.investigated_at) {
      history.push({
        action: 'Under Investigation',
        time: inc.investigated_at,
        by: inc.assigned_officer || 'Investigating Officer',
        note: inc.investigation_notes || '',
      })
    }

    if (inc.resolved_at) {
      history.push({
        action: `Incident Resolved${inc.resolved_by ? ` by ${inc.resolved_by}` : ''}`,
        time: inc.resolved_at,
        by: inc.resolved_by || 'Field Console',
        note: inc.resolution_notes || '',
      })
    }

    if (inc.reopened_at) {
      history.push({
        action: `Incident Reopened${inc.reopened_by ? ` by ${inc.reopened_by}` : ''}`,
        time: inc.reopened_at,
        by: inc.reopened_by || 'Supervisor',
      })
    }
  }

  return {
    id: String(inc.id),
    sosId: inc.sos_id ? String(inc.sos_id) : null,
    name: inc.incident_number ? `Incident ${inc.incident_number}` : 'Emergency Incident',
    location: isLocUnavailable
      ? 'Location unavailable (GPS not provided)'
      : `Coords: (${Number(inc.lat).toFixed(4)}, ${Number(inc.lng).toFixed(4)})`,
    hasCoordinates: !isLocUnavailable,
    time: inc.created_at
      ? new Date(inc.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      : 'Just now',
    status: displayStatus,
    severity: severityStr,
    category: 'SOS Emergency',
    coords: isLocUnavailable ? null : [Number(inc.lat), Number(inc.lng)],
    detail: descStr || 'Emergency panic alert received.',
    phone: 'Verified via Emergency System',
    isSimulatedSos: inc.simulated ?? true,
    timestamp: inc.created_at || new Date().toISOString(),
    incidentNumber: inc.incident_number,
    incidentType: inc.incident_type || 'sos',
    dispatchedUnit: inc.dispatched_unit,
    assignedOfficer: inc.assigned_officer,
    acknowledgedBy: inc.acknowledged_by,
    investigationNotes: inc.investigation_notes,
    resolutionNotes: inc.resolution_notes,
    resolvedBy: inc.resolved_by,
    investigatedAt: inc.investigated_at,
    reopenedAt: inc.reopened_at,
    reopenedBy: inc.reopened_by,
    travellerName: inc.traveller_name,
    travellerEmail: inc.traveller_email,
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
   * Fetches the platform-wide traveller safety overview and active statistics.
   */
  async fetchTravellersOverview() {
    return await apiRequest('/police/travellers-overview')
  },

  /**
   * Fetches the full chronological timeline of events for an incident.
   */
  async fetchIncidentTimeline(incidentId) {
    return await apiRequest(`/police/incidents/${incidentId}/timeline`)
  },

  /**
   * Explicitly acknowledges an incident via POST /police/incidents/{id}/acknowledge.
   */
  async acknowledgeIncident(incidentId) {
    const data = await apiRequest(`/police/incidents/${incidentId}/acknowledge`, {
      method: 'POST',
    })
    return mapBackendIncidentToAlert(data)
  },

  /**
   * Assigns an officer to an incident via POST /police/incidents/{id}/assign.
   */
  async assignIncident(incidentId, assignedOfficer) {
    const data = await apiRequest(`/police/incidents/${incidentId}/assign`, {
      method: 'POST',
      body: { assigned_officer: assignedOfficer },
    })
    return mapBackendIncidentToAlert(data)
  },

  /**
   * Records investigation findings and transitions incident to 'under_investigation'.
   */
  async investigateIncident(incidentId, { investigation_notes, assigned_officer } = {}) {
    const data = await apiRequest(`/police/incidents/${incidentId}/investigate`, {
      method: 'POST',
      body: { investigation_notes, assigned_officer },
    })
    return mapBackendIncidentToAlert(data)
  },

  /**
   * Resolves an incident with resolution notes and closes any associated active SOS.
   */
  async resolveIncident(incidentId, { resolution_notes, resolved_by } = {}) {
    const data = await apiRequest(`/police/incidents/${incidentId}/resolve`, {
      method: 'POST',
      body: { resolution_notes, resolved_by },
    })
    return mapBackendIncidentToAlert(data)
  },

  /**
   * Reopens a previously resolved incident with a documented reason.
   */
  async reopenIncident(incidentId, { reopen_reason, reopened_by } = {}) {
    const data = await apiRequest(`/police/incidents/${incidentId}/reopen`, {
      method: 'POST',
      body: { reopen_reason, reopened_by },
    })
    return mapBackendIncidentToAlert(data)
  },

  /**
   * Fetches the formal Incident Resolution Report.
   */
  async fetchIncidentReport(incidentId) {
    return await apiRequest(`/police/incidents/${incidentId}/report`)
  },

  /**
   * Updates incident status via PATCH /police/incidents/{id}/status.
   */
  async updateIncidentStatus(incidentId, newStatus, dispatchedUnit = null) {
    let backendStatus = 'new'
    const lower = String(newStatus).toLowerCase()
    if (lower === 'in progress' || lower === 'dispatched') {
      backendStatus = 'dispatched'
    } else if (lower === 'acknowledged') {
      backendStatus = 'acknowledged'
    } else if (lower === 'under investigation' || lower === 'under_investigation') {
      backendStatus = 'under_investigation'
    } else if (lower === 'resolved') {
      backendStatus = 'resolved'
    } else if (lower === 'reopened') {
      backendStatus = 'reopened'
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

    const wsUrl = buildWebSocketUrl('/ws/police', { token })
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
