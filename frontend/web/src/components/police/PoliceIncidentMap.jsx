import { useMemo } from 'react'
import { MapContainer, TileLayer, CircleMarker, Popup } from 'react-leaflet'
import { Siren } from 'lucide-react'
import 'leaflet/dist/leaflet.css'
import { tokens } from '../../theme/tokens'

const SEVERITY_COLORS = {
  Critical: tokens.danger,
  High: tokens.orange,
  Medium: tokens.amber,
  Low: tokens.info,
}

const NEUTRAL_WORLD_CENTER = [20.0, 0.0]

function getIncidentCoords(item) {
  if (!item) return null
  if (Array.isArray(item.coords) && item.coords.length === 2 && !isNaN(Number(item.coords[0])) && !isNaN(Number(item.coords[1]))) {
    return [Number(item.coords[0]), Number(item.coords[1])]
  }
  if (item.lat != null && item.lng != null && !isNaN(Number(item.lat)) && !isNaN(Number(item.lng))) {
    return [Number(item.lat), Number(item.lng)]
  }
  if (item.latitude != null && item.longitude != null && !isNaN(Number(item.latitude)) && !isNaN(Number(item.longitude))) {
    return [Number(item.latitude), Number(item.longitude)]
  }
  return null
}

export function PoliceIncidentMap({ incidents = [], selectedIncidentId, onSelectIncident, height = '360px' }) {
  const mappedIncidents = useMemo(() => {
    return incidents
      .map((item) => {
        const coords = getIncidentCoords(item)
        if (!coords) return null
        return {
          ...item,
          resolvedCoords: coords,
          resolvedSeverity: item.severity || (item.category === 'Hazard Report' ? 'Medium' : 'Critical'),
        }
      })
      .filter(Boolean)
  }, [incidents])

  const mapCenter = useMemo(() => {
    if (selectedIncidentId) {
      const selected = mappedIncidents.find((i) => i.id === selectedIncidentId)
      if (selected?.resolvedCoords) return selected.resolvedCoords
    }
    if (mappedIncidents.length > 0) {
      const sumLat = mappedIncidents.reduce((sum, i) => sum + i.resolvedCoords[0], 0)
      const sumLng = mappedIncidents.reduce((sum, i) => sum + i.resolvedCoords[1], 0)
      return [sumLat / mappedIncidents.length, sumLng / mappedIncidents.length]
    }
    return NEUTRAL_WORLD_CENTER
  }, [mappedIncidents, selectedIncidentId])

  const mapZoom = mappedIncidents.length > 0 ? 12 : 2

  return (
    <div
      className="police-incident-map-frame"
      role="region"
      aria-label="Police incident map"
      style={{ position: 'relative', minHeight: height, borderRadius: 10, overflow: 'hidden' }}
    >
      <MapContainer
        center={mapCenter}
        zoom={mapZoom}
        scrollWheelZoom={false}
        aria-label="Police incident map"
        style={{ height: '100%', minHeight: height, width: '100%' }}
      >
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />

        {mappedIncidents.map((incident) => {
          const color = SEVERITY_COLORS[incident.resolvedSeverity] || '#ff4d4d'
          const isSelected = incident.id === selectedIncidentId

          return (
            <CircleMarker
              key={incident.id}
              center={incident.resolvedCoords}
              radius={isSelected ? 11 : 8}
              pathOptions={{
                color: isSelected ? '#ffffff' : color,
                fillColor: color,
                fillOpacity: 0.9,
                weight: isSelected ? 3 : 2,
              }}
              eventHandlers={{
                click: () => onSelectIncident && onSelectIncident(incident),
              }}
            >
              <Popup>
                <div style={{ minWidth: 180, maxWidth: 240, padding: 2 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                    <span
                      style={{
                        fontSize: 9,
                        fontWeight: 700,
                        padding: '1px 5px',
                        borderRadius: 4,
                        background: `${color}25`,
                        color,
                        textTransform: 'uppercase',
                      }}
                    >
                      {incident.resolvedSeverity}
                    </span>
                    <span style={{ fontSize: 10, color: 'var(--muted)' }}>{incident.status}</span>
                  </div>

                  <strong style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12 }}>
                    <Siren size={13} color={color} />
                    {incident.id}
                  </strong>
                  <div style={{ fontSize: 11, margin: '2px 0 4px', fontWeight: 600 }}>{incident.name}</div>
                  <div style={{ fontSize: 10, color: 'var(--muted)' }}>{incident.location}</div>
                  <div style={{ fontSize: 9, color: 'var(--muted)', marginTop: 4 }}>Time: {incident.time}</div>
                </div>
              </Popup>
            </CircleMarker>
          )
        })}
      </MapContainer>

      {/* Demo Badge */}
      <span
        className="badge-demo"
        style={{
          position: 'absolute',
          top: 10,
          right: 10,
          zIndex: 500,
        }}
      >
        SIMULATED INCIDENT MAP
      </span>

      {mappedIncidents.length === 0 && (
        <div
          style={{
            position: 'absolute',
            bottom: 12,
            left: 12,
            zIndex: 500,
            background: 'rgba(11, 17, 32, 0.92)',
            padding: '6px 12px',
            borderRadius: 6,
            fontSize: 11,
            color: 'var(--muted)',
            border: '1px solid var(--line)',
          }}
        >
          Location not detected — no incidents with coordinates in this view.
        </div>
      )}
    </div>
  )
}

export default PoliceIncidentMap
