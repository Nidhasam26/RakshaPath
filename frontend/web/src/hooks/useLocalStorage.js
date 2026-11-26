import { useEffect, useState, useRef } from 'react'
import { USE_MOCK } from '../config/apiConfig'
import policeService from '../services/policeService'

function useLocalStorage(key, initialValue) {
  const [value, setValue] = useState(() => {
    try {
      const storedValue = localStorage.getItem(key)

      return storedValue !== null
        ? JSON.parse(storedValue)
        : initialValue
    } catch (error) {
      console.error('Error reading localStorage:', error)
      return initialValue
    }
  })

  const prevValueRef = useRef(value)

  // Sync with live Police backend when active and key matches
  useEffect(() => {
    if (key !== 'rakshapath_police_alerts' || USE_MOCK) return

    let isMounted = true

    // 1. Initial fetch from GET /police/incidents
    policeService.fetchIncidents()
      .then((remoteIncidents) => {
        if (isMounted && Array.isArray(remoteIncidents) && remoteIncidents.length > 0) {
          setValue(remoteIncidents)
        }
      })
      .catch((err) => {
        console.warn('Could not load remote police incidents:', err)
      })

    // 2. Real-time WebSocket connection to /ws/police with auto-reconnection
    const disconnectWs = policeService.connectWebSocket((event, data) => {
      if (!isMounted || !data) return

      if (event === 'incident_created') {
        const newAlert = {
          id: data.id,
          name: data.incident_number ? `Incident ${data.incident_number}` : 'Emergency SOS',
          location: `Coords: (${Number(data.lat).toFixed(4)}, ${Number(data.lng).toFixed(4)})`,
          time: 'Just now',
          status: 'New',
          severity: data.severity ? data.severity.charAt(0).toUpperCase() + data.severity.slice(1).toLowerCase() : 'Critical',
          category: 'SOS Emergency',
          coords: [Number(data.lat) || 12.9716, Number(data.lng) || 77.5946],
          detail: data.description || 'Emergency panic alert received.',
          phone: 'Verified via Emergency System',
          isSimulatedSos: data.simulated ?? true,
          timestamp: data.created_at || new Date().toISOString(),
          incidentNumber: data.incident_number,
          history: [{ action: 'Alert Triggered', time: new Date().toISOString(), by: 'System' }],
        }
        setValue((prev) => [newAlert, ...prev.filter((item) => item.id !== data.id)])
      } else if (event === 'incident_updated') {
        let displayStatus = 'New'
        if (data.status === 'dispatched') displayStatus = 'In Progress'
        else if (data.status === 'acknowledged') displayStatus = 'Acknowledged'
        else if (data.status === 'resolved') displayStatus = 'Resolved'

        setValue((prev) =>
          prev.map((item) => {
            if (item.id === data.id || item.incidentNumber === data.incident_number) {
              return {
                ...item,
                status: displayStatus,
                dispatchedUnit: data.dispatched_unit || item.dispatchedUnit,
                history: [
                  ...(Array.isArray(item.history) ? item.history : []),
                  { action: `Status changed to ${displayStatus}`, time: new Date().toISOString(), by: 'Operator' },
                ],
              }
            }
            return item
          })
        )
      }
    })

    return () => {
      isMounted = false
      disconnectWs()
    }
  }, [key])

  // Detect status change updates to sync back to backend via PATCH /police/incidents/{id}/status
  useEffect(() => {
    if (key === 'rakshapath_police_alerts' && !USE_MOCK && Array.isArray(value) && Array.isArray(prevValueRef.current)) {
      for (const currItem of value) {
        const prevItem = prevValueRef.current.find((p) => p.id === currItem.id)
        if (prevItem && prevItem.status !== currItem.status) {
          policeService.updateIncidentStatus(currItem.id, currItem.status).catch((err) => {
            console.warn(`Could not sync incident status for ${currItem.id}:`, err)
          })
        }
      }
    }
    prevValueRef.current = value
  }, [key, value])

  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(value))
    } catch (error) {
      console.error('Error saving to localStorage:', error)
    }
  }, [key, value])

  return [value, setValue]
}

export default useLocalStorage