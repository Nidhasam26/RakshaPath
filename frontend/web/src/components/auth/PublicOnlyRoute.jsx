import { Navigate, useLocation } from 'react-router-dom'
import { useAuth } from '../../context/useAuth'

export function PublicOnlyRoute({ children }) {
  const { isAuthenticated, user } = useAuth()
  const location = useLocation()

  if (isAuthenticated && user) {
    const isPoliceOps = user.role === 'Police' || user.role === 'Admin' || user.role === 'Operator'
    const roleDefault = isPoliceOps ? '/police' : user.role === 'Family' ? '/family' : '/dashboard'
    
    const requestedPath = location.state?.from?.pathname
    let destination = roleDefault
    if (requestedPath && requestedPath !== '/login' && requestedPath !== '/register') {
      if (requestedPath.startsWith('/police') || requestedPath.startsWith('/admin')) {
        if (isPoliceOps) {
          destination = requestedPath
        }
      } else {
        destination = requestedPath
      }
    }
    return <Navigate to={destination} replace />
  }

  return children
}

export default PublicOnlyRoute
