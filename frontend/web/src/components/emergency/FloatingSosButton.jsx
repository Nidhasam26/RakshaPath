import { Siren } from 'lucide-react'
import { Link, useLocation } from 'react-router-dom'
import { useAuth } from '../../context/useAuth'

export function FloatingSosButton() {
  const { user } = useAuth()
  const location = useLocation()

  // Only show for travellers, and hide if already on the SOS page
  const isTraveller = !user?.role || user.role === 'Traveller'
  if (!isTraveller || location.pathname === '/sos') {
    return null
  }

  return (
    <aside aria-label="Quick emergency access" className="floating-sos-aside">
      <Link
        to="/sos"
        className="floating-sos-btn"
        aria-label="Activate Emergency SOS (Demo)"
        title="Activate Emergency SOS (Demo)"
      >
        <span className="floating-sos-icon" aria-hidden="true">
          <Siren size={15} />
        </span>
        <span className="floating-sos-label">SOS · EMERGENCY</span>
      </Link>
    </aside>
  )
}

export default FloatingSosButton
