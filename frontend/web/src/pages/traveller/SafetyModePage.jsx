import React from 'react'
import { ArrowLeft } from 'lucide-react'
import { Link } from 'react-router-dom'
import PageHeader from '../../components/PageHeader'
import SafetyModePanel from '../../components/safety/SafetyModePanel'

export function SafetyModePage() {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <PageHeader
        title="Safety Mode"
        subtitle="Independent Personal Protection, GPS Telemetry & Authoritative Check-Ins"
        badge="TRAVEL SAFETY"
        actions={
          <Link to="/dashboard" className="btn btn-sm" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <ArrowLeft size={14} /> Back to Dashboard
          </Link>
        }
      />

      <SafetyModePanel />
    </div>
  )
}

export default SafetyModePage
