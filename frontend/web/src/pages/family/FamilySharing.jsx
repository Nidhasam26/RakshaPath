import { useEffect, useState } from 'react'
import { Link, useNavigate, useLocation } from 'react-router-dom'
import {
  AlertTriangle,
  CheckCircle2,
  Clock3,
  Copy,
  HeartHandshake,
  Link as LinkIcon,
  Mail,
  MapPin,
  MessageCircle,
  Navigation,
  Plus,
  Radio,
  Send,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Users,
  XCircle,
} from 'lucide-react'
import { useAuth } from '../../context/useAuth'
import useUserStorage from '../../hooks/useUserStorage'
import { useContacts } from '../../hooks/useContacts'
import PageHeader from '../../components/PageHeader'
import tripService from '../../services/tripService'
import familyService from '../../services/familyService'
import liveLocationService, { LIVE_SHARE_CONFIG_KEY } from '../../services/liveLocationService'
import useGeolocation from '../../hooks/useGeolocation'
import { USE_MOCK } from '../../config/apiConfig'
import { extractToken, isValidToken } from '../../utils/token'

const SESSION_INVITES_KEY = 'rakshapath:session_invite_links'

function getSessionInviteLinks() {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      const data = window.sessionStorage.getItem(SESSION_INVITES_KEY)
      return data ? JSON.parse(data) : {}
    }
  } catch {
    // fallback
  }
  return {}
}

function saveSessionInviteLink(invId, url, email) {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      const current = getSessionInviteLinks()
      if (invId) current[invId] = url
      if (email) current[email.toLowerCase()] = url
      window.sessionStorage.setItem(SESSION_INVITES_KEY, JSON.stringify(current))
    }
  } catch {
    // fallback
  }
}

function removeSessionInviteLink(invId, email) {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      const current = getSessionInviteLinks()
      if (invId) delete current[invId]
      if (email) delete current[email.toLowerCase()]
      window.sessionStorage.setItem(SESSION_INVITES_KEY, JSON.stringify(current))
    }
  } catch {
    // fallback
  }
}

function FamilySharing({ section = 'trips' }) {
  const { user } = useAuth()
  const isFamilyRole = user?.role === 'Family'

  const [preferences, setPreferences] = useUserStorage('preferences', {
    notifications: true,
    safetyAlerts: true,
    tripReminders: true,
    locationSharing: false,
    privacyMode: true,
  })
  const { contacts, removeContact, addContact: saveContact, isMaxReached, maxContacts } = useContacts()
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState({ name: '', relationship: '', phone: '' })
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  // Sharing configuration & tokens
  const [shareConfig, setShareConfig] = useUserStorage('family_share_config', {
    isSharing: false,
    activeToken: null,
    expiresAt: null,
    durationHours: 6,
    privacyMode: true,
  })
  const [selectedDuration, setSelectedDuration] = useState(6)
  const [inputToken, setInputToken] = useState('')
  const [copied, setCopied] = useState(false)
  const [copiedShareLink, setCopiedShareLink] = useState(false)
  const [isGeneratingShare, setIsGeneratingShare] = useState(false)
  const [shareActionError, setShareActionError] = useState('')
  const [activeSharedPayload, setActiveSharedPayload] = useState(() => {
    const tokenToLoad = isFamilyRole ? null : shareConfig.activeToken
    if (!tokenToLoad) return null
    return USE_MOCK ? tripService.getSharedTripByToken(tokenToLoad) : null
  })

  // Independent Live Location Sharing state (No journey required)
  const [liveShareConfig, setLiveShareConfig] = useUserStorage('live_location_share_config', {
    isSharing: false,
    activeToken: null,
    expiresAt: null,
    durationHours: 6,
  })
  const [liveDuration, setLiveDuration] = useState(6)
  const [isStartingLiveShare, setIsStartingLiveShare] = useState(false)
  const [isStoppingLiveShare, setIsStoppingLiveShare] = useState(false)
  const [liveShareError, setLiveShareError] = useState('')
  const [liveShareSuccess, setLiveShareSuccess] = useState('')
  const [copiedLiveShareLink, setCopiedLiveShareLink] = useState(false)
  const [lastLiveLocationSync, setLastLiveLocationSync] = useState(null)

  const {
    location: geoLoc,
    requestLocation,
    startWatching,
    stopWatching,
    isWatching,
  } = useGeolocation()

  // Real Family Guardian backend state
  const [guardians, setGuardians] = useState([])
  const [invitations, setInvitations] = useState([])
  const [connectedTravellers, setConnectedTravellers] = useState([])
  const [familySharedTrips, setFamilySharedTrips] = useState([])
  const [safetyAlerts, setSafetyAlerts] = useState([])
  const [guardianEmail, setGuardianEmail] = useState('')
  const [manualInviteToken, setManualInviteToken] = useState('')
  const [inviteStatus, setInviteStatus] = useState({ loading: false, error: '', success: '', link: '', invitationId: null })
  const [acceptStatus, setAcceptStatus] = useState({ loading: false, error: '', success: '' })
  const [sessionInviteLinks, setSessionInviteLinks] = useState(() => getSessionInviteLinks())
  const [revokeLoading, setRevokeLoading] = useState({})
  const [revokeNotice, setRevokeNotice] = useState(null)
  const [copiedInviteId, setCopiedInviteId] = useState(null)
  const location = useLocation()
  const searchParams = new URLSearchParams(location?.search || '')
  const urlInviteToken = extractToken(searchParams.get('invite'))
  const urlShareToken = extractToken(searchParams.get('share') || searchParams.get('token'))

  useEffect(() => {
    if (urlShareToken && !inputToken) {
      setInputToken(urlShareToken)
    }
  }, [urlShareToken])

  // Fetch family relationships, shared trips, and invitations
  const refreshFamilyData = async () => {
    try {
      if (isFamilyRole) {
        const [travellers, trips, alerts] = await Promise.all([
          familyService.listConnectedTravellers().catch(() => []),
          familyService.getFamilySharedTrips().catch(() => []),
          familyService.getSafetyAlerts().catch(() => []),
        ])
        setConnectedTravellers(travellers || [])
        setFamilySharedTrips(trips || [])
        setSafetyAlerts(alerts || [])
      } else {
        const [myGuardians, myInvs] = await Promise.all([
          familyService.listGuardians().catch(() => []),
          familyService.listInvitations().catch(() => []),
        ])
        setGuardians(myGuardians || [])
        setInvitations(myInvs || [])
      }
    } catch (_) {
      // Non-blocking background fetch
    }
  }

  useEffect(() => {
    refreshFamilyData()
  }, [isFamilyRole])

  const handleSendInvitation = async (e) => {
    e.preventDefault()
    if (!guardianEmail.trim() || !guardianEmail.includes('@')) {
      return setInviteStatus({ loading: false, error: 'Enter a valid email address.', success: '', link: '', invitationId: null })
    }
    setInviteStatus({ loading: true, error: '', success: '', link: '', invitationId: null })
    setRevokeNotice(null)
    try {
      const res = await familyService.createInvitation(guardianEmail.trim())
      const fullUrl = `${window.location.origin}${res.invitation_url || `/family?invite=${res.invitation_token}`}`
      saveSessionInviteLink(res.id, fullUrl, res.invitee_email || guardianEmail.trim())
      setSessionInviteLinks(getSessionInviteLinks())
      setGuardianEmail('')
      setInviteStatus({
        loading: false,
        error: '',
        success: `Guardian invitation created for ${res.invitee_email || 'guardian'}.`,
        link: fullUrl,
        invitationId: res.id,
      })
      await refreshFamilyData()
    } catch (err) {
      setInviteStatus({
        loading: false,
        error: err.message || 'Failed to create invitation.',
        success: '',
        link: '',
        invitationId: null,
      })
    }
  }

  const handleRevokeInvitation = async (invitationId, email) => {
    setRevokeLoading((prev) => ({ ...prev, [invitationId]: true }))
    setRevokeNotice(null)
    try {
      await familyService.revokeInvitation(invitationId)
      removeSessionInviteLink(invitationId, email)
      setSessionInviteLinks(getSessionInviteLinks())
      setRevokeNotice({
        type: 'success',
        message: `Pending invitation for ${email || 'guardian'} was revoked. You can now issue a new invitation.`,
      })
      if (inviteStatus.error && inviteStatus.error.toLowerCase().includes('already exists')) {
        setInviteStatus((prev) => ({ ...prev, error: '' }))
      }
      await refreshFamilyData()
    } catch (err) {
      setRevokeNotice({
        type: 'error',
        message: err.message || 'Failed to revoke invitation.',
      })
    } finally {
      setRevokeLoading((prev) => ({ ...prev, [invitationId]: false }))
    }
  }

  const handleCopyInviteLink = (url, invId) => {
    if (url && navigator.clipboard) {
      navigator.clipboard.writeText(url)
      setCopiedInviteId(invId)
      setTimeout(() => setCopiedInviteId(null), 2000)
    }
  }

  const handleAcceptInvite = async (token) => {
    const cleanToken = extractToken(token)
    if (!cleanToken) {
      setAcceptStatus({ loading: false, error: 'Please provide a valid invitation token.', success: '' })
      return
    }
    setAcceptStatus({ loading: true, error: '', success: '' })
    try {
      await familyService.acceptInvitation(cleanToken)
      setAcceptStatus({
        loading: false,
        error: '',
        success: 'Guardian invitation accepted! You are now connected.',
      })
      refreshFamilyData()
    } catch (err) {
      setAcceptStatus({
        loading: false,
        error: err.message || 'Failed to accept invitation.',
        success: '',
      })
    }
  }

  const sharingEnabled = Boolean(preferences.locationSharing || shareConfig.isSharing)

  // Load and refresh shared telemetry
  useEffect(() => {
    let isCancelled = false
    let wsDisconnect = null
    let pollInterval = null

    const rawToken = isFamilyRole ? (inputToken || urlShareToken || null) : shareConfig.activeToken
    const currentToken = extractToken(rawToken)

    const handleUpdate = async () => {
      if (currentToken && isValidToken(currentToken)) {
        if (USE_MOCK) {
          if (!isCancelled) {
            setActiveSharedPayload(tripService.getSharedTripByToken(currentToken))
          }
        } else {
          try {
            const data = await tripService.getSharedTripByTokenAsync(currentToken)
            if (!isCancelled) {
              if (data && (!data.notFound || data.isRevoked || data.isExpired)) {
                setActiveSharedPayload(data)
              } else {
                // Check if this is an independent live location share token
                try {
                  const liveData = await liveLocationService.getSharedLiveLocationAsync(currentToken)
                  if (liveData && !liveData.notFound) {
                    setActiveSharedPayload({
                      isLiveOnly: true,
                      token: currentToken,
                      travellerName: liveData.traveller_name || 'Live Traveller',
                      status: liveData.status || 'Active',
                      start: 'Device GPS Location',
                      end: 'Live Location Streaming',
                      routeName: 'Real-time GPS Breadcrumbs (No Journey Required)',
                      lastUpdated: liveData.last_updated,
                      location: liveData.location,
                      expiresAt: liveData.expires_at,
                    })
                  } else {
                    setActiveSharedPayload(data || { notFound: true })
                  }
                } catch {
                  setActiveSharedPayload(data || { notFound: true })
                }
              }
            }
          } catch (err) {
            if (!isCancelled) {
              try {
                const liveData = await liveLocationService.getSharedLiveLocationAsync(currentToken)
                if (liveData && !liveData.notFound) {
                  setActiveSharedPayload({
                    isLiveOnly: true,
                    token: currentToken,
                    travellerName: liveData.traveller_name || 'Live Traveller',
                    status: liveData.status || 'Active',
                    start: 'Device GPS Location',
                    end: 'Live Location Streaming',
                    routeName: 'Real-time GPS Breadcrumbs (No Journey Required)',
                    lastUpdated: liveData.last_updated,
                    location: liveData.location,
                    expiresAt: liveData.expires_at,
                  })
                } else {
                  setActiveSharedPayload({ notFound: true, error: err.message })
                }
              } catch {
                setActiveSharedPayload({ notFound: true, error: err.message })
              }
            }
          }
        }
      } else {
        if (!isCancelled) {
          setActiveSharedPayload(null)
        }
      }
    }

    handleUpdate()

    // In live mode, connect WebSocket and setup REST polling fallback ONLY for valid tokens
    if (!USE_MOCK && currentToken && isValidToken(currentToken)) {
      wsDisconnect = tripService.connectSharedTripWebSocket(
        currentToken,
        (event, data) => {
          if (isCancelled) return
          if ((event === 'initial_state' || event === 'location_update' || event === 'trip_status_changed') && data) {
            setActiveSharedPayload((prev) => ({
              ...(prev || {}),
              token: currentToken,
              travellerName: prev?.travellerName || 'Live Traveller',
              status: data.status ? (data.status.charAt(0).toUpperCase() + data.status.slice(1)) : (prev?.status || 'Active'),
              progress: Math.round(data.progress ?? prev?.progress ?? 0),
              lastUpdated: data.last_updated || data.recorded_at || new Date().toISOString(),
              location: data.location || (data.lat && data.lng ? { lat: data.lat, lng: data.lng } : prev?.location),
            }))
          } else if (event === 'trip_ended') {
            setActiveSharedPayload((prev) => ({
              ...(prev || {}),
              status: 'Completed',
              lastUpdated: new Date().toISOString(),
            }))
          }
        },
        (err) => {
          console.debug('Shared trip WebSocket notice (falling back to REST):', err)
        }
      )

      // Fallback REST polling every 5s to guarantee fresh coordinates even if WebSockets are blocked
      pollInterval = setInterval(handleUpdate, 5000)
    }

    window.addEventListener('rakshapath:family_share_updated', handleUpdate)
    window.addEventListener('rakshapath:trip_updated', handleUpdate)

    return () => {
      isCancelled = true
      if (wsDisconnect) wsDisconnect()
      if (pollInterval) clearInterval(pollInterval)
      window.removeEventListener('rakshapath:family_share_updated', handleUpdate)
      window.removeEventListener('rakshapath:trip_updated', handleUpdate)
    }
  }, [shareConfig.activeToken, inputToken, isFamilyRole, urlShareToken])

  // Stream device GPS location while Live Location Sharing is active
  useEffect(() => {
    if (!liveShareConfig.isSharing || !liveShareConfig.activeToken) {
      if (isWatching) stopWatching()
      return
    }

    startWatching()

    let intervalId = null
    const sendUpdate = async () => {
      if (geoLoc && geoLoc.latitude !== undefined && geoLoc.longitude !== undefined) {
        try {
          await liveLocationService.sendLiveLocationAsync({
            lat: geoLoc.latitude,
            lng: geoLoc.longitude,
            accuracy_m: geoLoc.accuracy,
            speed_mps: geoLoc.speed,
          })
          setLastLiveLocationSync(new Date().toISOString())
        } catch (err) {
          console.debug('Live location sync notice:', err)
        }
      }
    }

    sendUpdate()
    intervalId = setInterval(sendUpdate, 5000)

    return () => {
      if (intervalId) clearInterval(intervalId)
    }
  }, [liveShareConfig.isSharing, liveShareConfig.activeToken, geoLoc, isWatching, startWatching, stopWatching])

  const handleStartLiveLocationShare = async () => {
    setLiveShareError('')
    setLiveShareSuccess('')
    setIsStartingLiveShare(true)
    try {
      let currentFix = geoLoc
      if (!currentFix) {
        const req = await requestLocation()
        if (req?.success && req?.location) {
          currentFix = req.location
        }
      }

      const session = await liveLocationService.createLiveShareSessionAsync({
        durationHours: Number(liveDuration) || 6,
      })

      const token = session.share_token
      const expiresAt = session.expires_at

      setLiveShareConfig({
        isSharing: true,
        activeToken: token,
        expiresAt,
        durationHours: liveDuration,
      })

      if (currentFix) {
        await liveLocationService.sendLiveLocationAsync({
          lat: currentFix.latitude,
          lng: currentFix.longitude,
          accuracy_m: currentFix.accuracy,
          speed_mps: currentFix.speed,
        }).catch(() => {})
        setLastLiveLocationSync(new Date().toISOString())
      }

      startWatching()
      setLiveShareSuccess(`Live location sharing active for ${liveDuration} hours. No journey required.`)
    } catch (err) {
      setLiveShareError(err.message || 'Failed to start live location sharing.')
    } finally {
      setIsStartingLiveShare(false)
    }
  }

  const handleStopLiveLocationShare = async () => {
    setLiveShareError('')
    setLiveShareSuccess('')
    setIsStoppingLiveShare(true)
    try {
      await liveLocationService.stopLiveShareSessionAsync()
      setLiveShareConfig({
        isSharing: false,
        activeToken: null,
        expiresAt: null,
        durationHours: liveDuration,
      })
      stopWatching()
      setLiveShareSuccess('Live location sharing ended and revoked immediately.')
    } catch (err) {
      setLiveShareError(err.message || 'Failed to end live sharing session.')
    } finally {
      setIsStoppingLiveShare(false)
    }
  }

  const handleCopyLiveLocationLink = (url) => {
    const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:5173'
    const link = url || `${origin}/shared-live/${liveShareConfig.activeToken}`
    if (navigator.clipboard) {
      navigator.clipboard.writeText(link)
      setCopiedLiveShareLink(true)
      setLiveShareSuccess('Live location tracking link copied to clipboard!')
      setTimeout(() => setCopiedLiveShareLink(false), 2500)
    }
  }

  const handleNativeShareLiveLocation = async (url) => {
    const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:5173'
    const link = url || `${origin}/shared-live/${liveShareConfig.activeToken}`
    const shareMessage = `I am sharing my live location with you on RakshaPath: ${link}`
    if (typeof navigator !== 'undefined' && navigator.share) {
      try {
        await navigator.share({
          title: 'RakshaPath Live Location',
          text: shareMessage,
          url: link,
        })
        setLiveShareSuccess('Live location shared successfully via device.')
      } catch (err) {
        if (err.name !== 'AbortError') {
          handleCopyLiveLocationLink(link)
        }
      }
    } else {
      handleCopyLiveLocationLink(link)
    }
  }

  const handleWhatsAppShareLiveLocation = (url) => {
    const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:5173'
    const link = url || `${origin}/shared-live/${liveShareConfig.activeToken}`
    const shareText = `I am sharing my live location with you on RakshaPath: ${link}`
    const waUrl = `https://wa.me/?text=${encodeURIComponent(shareText)}`
    try {
      window.open(waUrl, '_blank', 'noopener,noreferrer')
      setLiveShareSuccess('Opened WhatsApp with live location share link.')
    } catch {
      handleCopyLiveLocationLink(link)
      setLiveShareSuccess('Link copied to clipboard (WhatsApp unavailable).')
    }
  }

  const handleGenerateShareToken = async () => {
    setError('')
    setShareActionError('')
    setIsGeneratingShare(true)
    try {
      const payload = await tripService.generateShareTokenAsync(user?.id, {
        durationHours: Number(selectedDuration) || 6,
        travellerName: user?.name || 'Live Traveller',
        privacyMode: Boolean(preferences.privacyMode),
      })
      const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:5173'
      const shareUrl = payload.shareUrl || `${origin}/family?share=${payload.token}`
      const directShareUrl = payload.directShareUrl || `${origin}/shared/${payload.token}`
      setShareConfig({
        isSharing: true,
        activeToken: payload.token,
        shareUrl,
        directShareUrl,
        expiresAt: payload.expiresAt,
        durationHours: selectedDuration,
        privacyMode: preferences.privacyMode,
      })
      setActiveSharedPayload(payload)
      setMessage(
        USE_MOCK
          ? `Demo share link generated (active for ${selectedDuration} hours).`
          : `Live location sharing link created (active for ${selectedDuration} hours).`
      )
    } catch (err) {
      const msg = err.message || 'Could not generate share link.'
      setError(msg)
      setShareActionError(msg)
    } finally {
      setIsGeneratingShare(false)
    }
  }

  const handleRevokeSharing = async () => {
    setError('')
    setShareActionError('')
    try {
      await tripService.revokeShareTokenAsync(user?.id, shareConfig.activeToken)
      setShareConfig({
        isSharing: false,
        activeToken: null,
        shareUrl: null,
        directShareUrl: null,
        expiresAt: null,
        durationHours: 6,
        privacyMode: preferences.privacyMode,
      })
      setActiveSharedPayload(null)
      setMessage('Location sharing has been revoked immediately. The link is no longer accessible.')
    } catch (err) {
      const msg = err.message || 'Could not revoke sharing.'
      setError(msg)
      setShareActionError(msg)
    }
  }

  const handleCopyShareLink = (url) => {
    const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:5173'
    const linkToCopy = url || shareConfig.shareUrl || `${origin}/family?share=${shareConfig.activeToken}`
    if (navigator.clipboard) {
      navigator.clipboard.writeText(linkToCopy)
      setCopiedShareLink(true)
      setTimeout(() => setCopiedShareLink(false), 2000)
    }
  }

  const handleSimulateMissedUpdate = () => {
    if (shareConfig.activeToken) {
      const updated = tripService.simulateMissedUpdate(shareConfig.activeToken)
      setActiveSharedPayload(updated)
      setMessage('Simulated 15-minute missed update condition.')
    }
  }

  const handleCopyToken = () => {
    if (shareConfig.activeToken && navigator.clipboard) {
      navigator.clipboard.writeText(shareConfig.activeToken)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    }
  }

  const toggleSharing = () => {
    const nextState = !preferences.locationSharing
    setPreferences((current) => ({
      ...current,
      locationSharing: nextState,
    }))
    if (!nextState && shareConfig.activeToken) {
      handleRevokeSharing()
    }
    setMessage('Preference saved in this browser.')
  }

  const addContact = async (event) => {
    event.preventDefault()
    setError('')
    const result = await saveContact({
      name: form.name,
      relationship: form.relationship,
      phone: form.phone,
      requirePhone: false,
    })
    if (!result.success) {
      setError(result.error)
      return
    }
    setForm({ name: '', relationship: '', phone: '' })
    setShowForm(false)
    setError('')
  }

  const pendingInvitations = (invitations || []).filter((inv) => inv.status === 'pending')

  return (
    <>
      <PageHeader
        eyebrow={isFamilyRole ? 'Family View' : 'Together, from anywhere'}
        title="Family sharing"
        description={
          isFamilyRole
            ? 'Monitor shared journey progress and safety status.'
            : 'Manage your trusted circle and share demonstration journey tracking.'
        }
        action={
          !isFamilyRole && (
            <button
              className="btn btn-primary"
              type="button"
              disabled={isMaxReached}
              onClick={() => {
                setError('')
                setShowForm((open) => !open)
              }}
            >
              <Plus size={15} /> Add family member
            </button>
          )
        }
      />

      {/* Role 1: Dedicated Family Monitoring View */}
      {isFamilyRole ? (
        <section className="grid main-split">
          <article className="panel panel-pad" style={{ minWidth: 0 }}>
            {/* Navigation Tabs for Family Sections */}
            <div style={{ display: 'flex', gap: 8, marginBottom: 16, flexWrap: 'wrap' }}>
              <Link
                to="/family"
                className={`btn ${section === 'trips' ? 'btn-primary' : 'btn-quiet'}`}
                style={{ fontSize: 12, padding: '6px 14px' }}
              >
                Shared Trips {familySharedTrips.length > 0 && `(${familySharedTrips.length})`}
              </Link>
              <Link
                to="/family/travellers"
                className={`btn ${section === 'travellers' ? 'btn-primary' : 'btn-quiet'}`}
                style={{ fontSize: 12, padding: '6px 14px' }}
              >
                Connected Travellers {connectedTravellers.length > 0 && `(${connectedTravellers.length})`}
              </Link>
              <Link
                to="/family/alerts"
                className={`btn ${section === 'alerts' ? 'btn-primary' : 'btn-quiet'}`}
                style={{ fontSize: 12, padding: '6px 14px' }}
              >
                Safety Alerts {safetyAlerts.length > 0 && `(${safetyAlerts.length})`}
              </Link>
            </div>

            {/* SECTION: CONNECTED TRAVELLERS */}
            {section === 'travellers' && (
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
                  <div>
                    <h2 style={{ fontSize: 16, margin: 0 }}>Connected Travellers</h2>
                    <span className="muted" style={{ fontSize: 11 }}>
                      Travellers who have authorized your guardian account.
                    </span>
                  </div>
                  <span className="pill pill-accent" style={{ fontSize: 9 }}>
                    GUARDIAN RELATIONSHIPS
                  </span>
                </div>

                {/* Invitation Acceptance Box */}
                <div
                  className="panel panel-pad"
                  style={{
                    marginBottom: 16,
                    borderColor: 'var(--mint, #64E2BA)',
                    background: 'rgba(100, 226, 186, 0.05)',
                  }}
                >
                  <h3 style={{ fontSize: 13, margin: '0 0 6px 0', display: 'flex', alignItems: 'center', gap: 6 }}>
                    <ShieldCheck size={16} color="var(--accent)" /> Accept Guardian Invitation
                  </h3>
                  <p style={{ fontSize: 11, margin: '0 0 10px 0' }} className="muted">
                    Enter the secure invitation token provided by your traveller to establish guardian access.
                  </p>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <input
                      className="input"
                      placeholder="Paste invitation token..."
                      value={manualInviteToken || (urlInviteToken && !acceptStatus.success ? urlInviteToken : '')}
                      onChange={(e) => setManualInviteToken(extractToken(e.target.value))}
                      style={{ fontSize: 12 }}
                    />
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={acceptStatus.loading || (!manualInviteToken && !urlInviteToken)}
                      onClick={() => handleAcceptInvite(manualInviteToken || urlInviteToken)}
                    >
                      {acceptStatus.loading ? 'Accepting...' : 'Accept'}
                    </button>
                  </div>
                  {acceptStatus.success && (
                    <p style={{ color: 'var(--accent)', fontSize: 11, marginTop: 6, fontWeight: 600 }}>
                      <CheckCircle2 size={13} style={{ verticalAlign: '-2px' }} /> {acceptStatus.success}
                    </p>
                  )}
                  {acceptStatus.error && (
                    <p role="alert" style={{ color: 'var(--coral)', fontSize: 11, marginTop: 6 }}>
                      {acceptStatus.error}
                    </p>
                  )}
                </div>

                {connectedTravellers.length === 0 ? (
                  <div className="empty-state">
                    <HeartHandshake size={24} />
                    <strong>No connected travellers</strong>
                    <span>Accept a secure invitation token from a traveller to begin monitoring their journeys.</span>
                  </div>
                ) : (
                  <div className="grid" style={{ gap: 8 }}>
                    {connectedTravellers.map((rel) => (
                      <div key={rel.id} className="row-card" style={{ padding: '12px 14px', alignItems: 'flex-start' }}>
                        <span className="row-icon" style={{ marginTop: 2 }}>
                          <HeartHandshake size={18} color="var(--accent)" />
                        </span>
                        <span className="row-main">
                          <strong style={{ fontSize: 14 }}>{rel.traveller_name || 'Traveller'}</strong>
                          <span style={{ fontSize: 11, color: 'var(--muted)' }}>
                            {rel.traveller_email || 'Connected Account'} · Guardian Status: {rel.status}
                          </span>
                          <div style={{ display: 'flex', gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
                            {rel.can_view_trips && (
                              <span className="pill" style={{ fontSize: 9 }}>TRIP MONITORING</span>
                            )}
                            {rel.can_view_live_location && (
                              <span className="pill pill-accent" style={{ fontSize: 9 }}>LOCATION ACCESS</span>
                            )}
                            {rel.can_receive_sos && (
                              <span className="pill" style={{ fontSize: 9, borderColor: 'var(--coral)', color: 'var(--coral)' }}>SOS ALERTS</span>
                            )}
                          </div>
                        </span>
                        <span className="pill pill-accent" style={{ fontSize: 9 }}>CONNECTED</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* SECTION: SAFETY ALERTS */}
            {section === 'alerts' && (
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
                  <div>
                    <h2 style={{ fontSize: 16, margin: 0 }}>Safety Alerts</h2>
                    <span className="muted" style={{ fontSize: 11 }}>
                      Real-time emergency and safety notifications from connected travellers.
                    </span>
                  </div>
                  <span className="pill" style={{ fontSize: 9, borderColor: 'var(--coral)', color: 'var(--coral)' }}>
                    SECURITY NOTICES
                  </span>
                </div>

                {safetyAlerts.length === 0 ? (
                  <div className="empty-state">
                    <ShieldCheck size={24} color="var(--accent)" />
                    <strong>All travellers are safe</strong>
                    <span>No active SOS alerts or safety warnings have been reported by your connected circle.</span>
                  </div>
                ) : (
                  <div className="grid" style={{ gap: 8 }}>
                    {safetyAlerts.map((alert) => (
                      <div
                        key={alert.id}
                        className="row-card"
                        style={{
                          padding: '12px 14px',
                          borderLeft: alert.alert_type === 'sos' ? '3px solid var(--coral)' : '3px solid var(--amber)',
                        }}
                      >
                        <span className="row-icon">
                          {alert.alert_type === 'sos' ? (
                            <ShieldAlert size={18} color="var(--coral)" />
                          ) : (
                            <AlertTriangle size={18} color="var(--amber)" />
                          )}
                        </span>
                        <span className="row-main">
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <strong>{alert.traveller_name || 'Connected Traveller'}</strong>
                            <span className="pill" style={{ fontSize: 9, textTransform: 'uppercase' }}>
                              {alert.status}
                            </span>
                          </div>
                          <span style={{ fontSize: 12, marginTop: 4, display: 'block' }}>{alert.message}</span>
                          <div style={{ display: 'flex', gap: 10, marginTop: 6, fontSize: 10 }} className="muted">
                            <span>
                              {new Intl.DateTimeFormat(undefined, {
                                month: 'short',
                                day: 'numeric',
                                hour: '2-digit',
                                minute: '2-digit',
                              }).format(new Date(alert.created_at))}
                            </span>
                            {alert.location_status === 'live' && (
                              <span style={{ color: 'var(--accent)', fontWeight: 600 }}>LIVE GPS</span>
                            )}
                            {alert.location_status === 'last_known' && <span>LAST KNOWN GPS</span>}
                            {alert.location_status === 'unavailable' && <span>NO GPS</span>}
                          </div>
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* SECTION: SHARED TRIPS */}
            {section === 'trips' && (
              <div>
                {urlInviteToken && !acceptStatus.success && (
                  <div
                    className="panel panel-pad"
                    style={{
                      marginBottom: 16,
                      borderColor: 'var(--mint, #64E2BA)',
                      background: 'rgba(100, 226, 186, 0.06)',
                    }}
                  >
                    <h3 style={{ fontSize: 14, margin: '0 0 6px 0', display: 'flex', alignItems: 'center', gap: 6 }}>
                      <ShieldCheck size={16} color="var(--accent)" /> Guardian Invitation Received
                    </h3>
                    <p style={{ fontSize: 12, margin: '0 0 10px 0' }} className="muted">
                      A traveller has invited your account to monitor their journeys and safety alerts.
                    </p>
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={acceptStatus.loading}
                      onClick={() => handleAcceptInvite(urlInviteToken)}
                    >
                      {acceptStatus.loading ? 'Accepting...' : 'Accept Guardian Invitation'}
                    </button>
                    {acceptStatus.error && (
                      <p role="alert" style={{ color: 'var(--coral)', fontSize: 11, marginTop: 6 }}>
                        {acceptStatus.error}
                      </p>
                    )}
                  </div>
                )}

                {familySharedTrips.length > 0 && (
                  <div style={{ marginBottom: 16 }}>
                    <h3 style={{ fontSize: 13, margin: '0 0 8px 0' }}>
                      Active Shared Trips ({familySharedTrips.length})
                    </h3>
                    <div className="grid" style={{ gap: 8 }}>
                      {familySharedTrips.map((trip) => (
                        <div
                          key={trip.trip_id}
                          className="row-card"
                          style={{
                            padding: '10px 14px',
                            borderLeft: trip.active_sos ? '3px solid var(--coral)' : undefined,
                          }}
                        >
                          <span className="row-icon">
                            <Navigation size={16} color={trip.active_sos ? 'var(--coral)' : 'var(--accent)'} />
                          </span>
                          <span className="row-main">
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                              <strong>{trip.traveller_name}</strong>
                              <span className="pill pill-accent" style={{ fontSize: 9 }}>
                                {trip.status.toUpperCase()}
                              </span>
                            </div>
                            <span style={{ fontSize: 11, color: 'var(--muted)' }}>
                              {trip.destination_name ? `Heading to ${trip.destination_name}` : 'Ongoing Journey'}
                            </span>
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
                  <div>
                    <h2 style={{ fontSize: 16, margin: 0 }}>Shared Journey Monitor</h2>
                    <span className="muted" style={{ fontSize: 11 }}>
                      Live demonstration telemetry from your traveller.
                    </span>
                  </div>
                  <span className="badge-demo">
                    SIMULATED FAMILY TRACKING
                  </span>
                </div>

                {/* Token entry if none loaded */}
                <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
                  <input
                    className="input"
                    placeholder="Enter demo share token (e.g. SHR-...)"
                    value={inputToken}
                    onChange={(e) => setInputToken(extractToken(e.target.value))}
                    style={{ fontSize: 12 }}
                  />
                  <button
                    type="button"
                    className="btn btn-quiet"
                    onClick={async () => {
                      const clean = extractToken(inputToken)
                      if (clean && isValidToken(clean)) {
                        if (USE_MOCK) {
                          setActiveSharedPayload(tripService.getSharedTripByToken(clean))
                        } else {
                          try {
                            const data = await tripService.getSharedTripByTokenAsync(clean)
                            setActiveSharedPayload(data)
                          } catch (err) {
                            setActiveSharedPayload({ notFound: true, error: err.message })
                          }
                        }
                      }
                    }}
                  >
                    Track
                  </button>
                </div>

                {!activeSharedPayload ? (
                  <div className="empty-state">
                    <HeartHandshake size={23} />
                    <strong>No shared journey active</strong>
                    <span>Enter a valid demonstration share token to view live trip progress.</span>
                  </div>
                ) : activeSharedPayload.isRevoked || activeSharedPayload.isExpired || (activeSharedPayload.notFound && activeSharedPayload.error) ? (
                  <div
                    className="notice"
                    role="alert"
                    style={{ borderColor: 'var(--coral)', background: 'rgba(255, 107, 107, 0.08)' }}
                  >
                    <XCircle size={16} color="var(--coral)" />
                    <div>
                      <strong style={{ display: 'block', fontSize: 12, color: 'var(--coral)' }}>
                        Sharing Link {activeSharedPayload.isRevoked ? 'Revoked' : 'Expired'}
                      </strong>
                      <span style={{ fontSize: 11 }}>
                        Sharing link has expired or been revoked by the traveller. No active journey telemetry is available.
                      </span>
                    </div>
                  </div>
                ) : (
                  <div style={{ display: 'grid', gap: 14 }}>
                    {/* Missed Update Warning State */}
                    {activeSharedPayload.isMissedUpdate && (
                      <div
                        className="notice"
                        role="status"
                        style={{
                          borderColor: 'var(--amber, #ffc66d)',
                          background: 'rgba(255, 198, 109, 0.08)',
                        }}
                      >
                        <Clock3 size={15} color="var(--amber)" />
                        <div>
                          <strong style={{ display: 'block', fontSize: 11, color: 'var(--amber)' }}>
                            Calm Status Advisory
                          </strong>
                          <span style={{ fontSize: 11 }}>
                            No update received in 15 minutes. Note: A missed update is not automatically treated as an emergency.
                          </span>
                        </div>
                      </div>
                    )}

                    <div
                      className="row-card"
                      style={{
                        padding: '14px',
                        borderRadius: 10,
                        background: 'rgba(255, 255, 255, 0.02)',
                        display: 'grid',
                        gap: 8,
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <div>
                          <span className="muted" style={{ fontSize: 10 }}>TRAVELLER</span>
                          <strong style={{ display: 'block', fontSize: 15 }}>{activeSharedPayload.travellerName}</strong>
                        </div>
                        <span className="pill pill-accent">{activeSharedPayload.status}</span>
                      </div>

                      <div style={{ fontSize: 13, color: '#ffffff', fontWeight: 600 }}>
                        {activeSharedPayload.start} → {activeSharedPayload.end}
                      </div>
                      <span className="muted" style={{ fontSize: 11 }}>
                        Route: {activeSharedPayload.routeName}
                      </span>

                      {/* Progress bar */}
                      <div style={{ marginTop: 6 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10, marginBottom: 4 }}>
                          <span className="muted">Simulated Progress</span>
                          <strong style={{ color: 'var(--accent)' }}>{activeSharedPayload.progress}%</strong>
                        </div>
                        <div
                          role="progressbar"
                          aria-valuenow={activeSharedPayload.progress}
                          aria-valuemin="0"
                          aria-valuemax="100"
                          style={{
                            height: 6,
                            width: '100%',
                            background: 'rgba(255,255,255,0.08)',
                            borderRadius: 999,
                            overflow: 'hidden',
                          }}
                        >
                          <div
                            style={{
                              height: '100%',
                              width: `${activeSharedPayload.progress}%`,
                              background: 'linear-gradient(90deg, var(--accent) 0%, var(--accent-2) 100%)',
                            }}
                          />
                        </div>
                      </div>

                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, marginTop: 4, color: 'var(--muted)' }}>
                        <span>Remaining: {activeSharedPayload.remainingKm} km · {activeSharedPayload.remainingMins} mins</span>
                        <span>Last updated: {new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: 'numeric', second: 'numeric' }).format(new Date(activeSharedPayload.lastUpdated))}</span>
                      </div>
                    </div>

                    <p className="muted" style={{ fontSize: 10, margin: 0 }}>
                      Simulated local demonstration link. Valid only within this browser session.
                    </p>
                  </div>
                )}
              </div>
            )}
          </article>

          <div className="grid" style={{ alignContent: 'start' }}>
            <article className="panel panel-pad">
              <div className="panel-head">
                <div>
                  <h2>Privacy & Safety Notice</h2>
                  <p>Family members see only explicitly shared journey telemetry.</p>
                </div>
                <ShieldCheck size={19} color="var(--accent)" />
              </div>
              <p className="muted" style={{ fontSize: 12, lineHeight: 1.5, margin: 0 }}>
                This is a privacy-first demonstration. Passwords, emergency contact numbers, login credentials, and unrelated private trips are never exposed to family viewers.
              </p>
            </article>
          </div>
        </section>
      ) : (
        /* Role 2: Traveller Sharing Configuration View */
        <section className="grid main-split">
          <article className="panel panel-pad">
            <div className="panel-head">
              <div>
                <h2>Your trusted circle</h2>
                <p>Family and friends associated with your demo account.</p>
              </div>
              <span className="pill">
                <Users size={13} /> {contacts.length} / {maxContacts} people
              </span>
            </div>
            {!contacts.length ? (
              <div className="empty-state">
                <HeartHandshake size={23} />
                <strong>Your circle is ready to grow</strong>
                <span>Add someone you’d like to include.</span>
              </div>
            ) : (
              <div>
                {contacts.map((contact) => (
                  <div className="row-card" key={contact.id}>
                    <span className="row-icon">
                      <HeartHandshake size={17} />
                    </span>
                    <span className="row-main">
                      <strong>{contact.name}</strong>
                      <span>
                        {contact.relationship} {contact.phone ? `· ${contact.phone}` : ''}
                      </span>
                    </span>
                    <button
                      className="icon-btn"
                      type="button"
                      aria-label={`Remove ${contact.name}`}
                      title="Remove from trusted circle"
                      onClick={() => removeContact(contact.id)}
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </article>

          {/* Right column: Sharing token generator & preference */}
          <div className="grid" style={{ alignContent: 'start', gap: 14 }}>
            {/* 1. Independent Live Location Sharing (No Journey Required) */}
            <article
              className="panel panel-pad"
              style={{
                borderColor: liveShareConfig.isSharing ? 'var(--mint, #2de2b0)' : undefined,
                background: liveShareConfig.isSharing ? 'rgba(45, 226, 176, 0.03)' : undefined,
              }}
            >
              <div className="panel-head">
                <div>
                  <h2 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <Radio size={16} color="var(--mint, #2de2b0)" /> Live Location Sharing
                  </h2>
                  <p>Share your device's live GPS coordinates without planning or starting a journey.</p>
                </div>
                <span className="badge-demo" style={{ borderColor: 'rgba(45, 226, 176, 0.4)', color: 'var(--mint, #2de2b0)' }}>
                  NO JOURNEY REQUIRED
                </span>
              </div>

              {liveShareConfig.isSharing && liveShareConfig.activeToken ? (
                <div style={{ display: 'grid', gap: 10 }}>
                  <div
                    style={{
                      padding: '12px 14px',
                      borderRadius: 8,
                      background: 'rgba(45, 226, 176, 0.05)',
                      border: '1px solid rgba(45, 226, 176, 0.3)',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                      <span className="muted" style={{ fontSize: 10, fontWeight: 700, letterSpacing: 0.5 }}>
                        REAL-TIME GPS BROADCAST ACTIVE
                      </span>
                      <span className="pill pill-accent" style={{ fontSize: 9 }}>STREAMING</span>
                    </div>

                    {/* Direct Live Tracking link box */}
                    <div style={{ marginBottom: 10 }}>
                      <span className="muted" style={{ fontSize: 10, display: 'block', marginBottom: 4 }}>
                        Direct Recipient Live Link:
                      </span>
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 6,
                          background: 'rgba(0,0,0,0.3)',
                          padding: '6px 8px',
                          borderRadius: 6,
                        }}
                      >
                        <code style={{ fontSize: 11, wordBreak: 'break-all', color: 'var(--mint, #2de2b0)' }}>
                          {`${window.location.origin}/shared-live/${liveShareConfig.activeToken}`}
                        </code>
                        <button
                          type="button"
                          className="btn btn-quiet"
                          style={{ fontSize: 10, padding: '2px 8px', minHeight: 26, flexShrink: 0 }}
                          onClick={() => handleCopyLiveLocationLink(`${window.location.origin}/shared-live/${liveShareConfig.activeToken}`)}
                          title="Copy live location tracking link"
                          aria-label="Copy live location tracking link"
                        >
                          <Copy size={11} /> {copiedLiveShareLink ? 'Copied' : 'Copy Link'}
                        </button>
                      </div>
                    </div>

                    {/* Current device GPS details */}
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))',
                        gap: 8,
                        padding: '8px 10px',
                        background: 'rgba(255, 255, 255, 0.02)',
                        borderRadius: 6,
                        marginBottom: 10,
                      }}
                    >
                      <div>
                        <span className="muted" style={{ fontSize: 9, display: 'block' }}>CURRENT GPS FIX</span>
                        <code style={{ fontSize: 11, fontWeight: 700, color: 'var(--accent, #2de2b0)' }}>
                          {geoLoc ? `${geoLoc.latitude.toFixed(4)}, ${geoLoc.longitude.toFixed(4)}` : 'Acquiring...'}
                        </code>
                      </div>
                      <div>
                        <span className="muted" style={{ fontSize: 9, display: 'block' }}>GPS ACCURACY</span>
                        <span style={{ fontSize: 11, fontWeight: 600 }}>
                          {geoLoc?.accuracy ? `±${geoLoc.accuracy} m` : 'Device Sensor'}
                        </span>
                      </div>
                      <div>
                        <span className="muted" style={{ fontSize: 9, display: 'block' }}>LAST TELEMETRY SYNC</span>
                        <span style={{ fontSize: 11, fontWeight: 600 }}>
                          {lastLiveLocationSync ? new Date(lastLiveLocationSync).toLocaleTimeString() : 'Awaiting sync'}
                        </span>
                      </div>
                    </div>

                    {/* Expiration info */}
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        flexWrap: 'wrap',
                        gap: 6,
                        paddingTop: 6,
                        borderTop: '1px solid rgba(255,255,255,0.06)',
                      }}
                    >
                      <span className="muted" style={{ fontSize: 10 }}>
                        Duration: {liveShareConfig.durationHours || 6} Hours
                      </span>
                      <span className="muted" style={{ fontSize: 10 }}>
                        Expires:{' '}
                        {liveShareConfig.expiresAt
                          ? new Date(liveShareConfig.expiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                          : 'Configured'}
                      </span>
                    </div>
                  </div>

                  {/* Actions: Direct Copy, Device Share, WhatsApp Share & Stop Sharing */}
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
                    <button
                      type="button"
                      className="btn btn-quiet"
                      style={{ fontSize: 11, minHeight: 32 }}
                      onClick={() => handleCopyLiveLocationLink(`${window.location.origin}/shared-live/${liveShareConfig.activeToken}`)}
                      title="Copy live location tracking link"
                    >
                      <Copy size={13} /> {copiedLiveShareLink ? 'Link Copied!' : 'Copy Link'}
                    </button>
                    {typeof navigator !== 'undefined' && navigator.share && (
                      <button
                        type="button"
                        className="btn btn-quiet"
                        style={{ fontSize: 11, minHeight: 32, color: 'var(--accent, #2de2b0)' }}
                        onClick={() => handleNativeShareLiveLocation(`${window.location.origin}/shared-live/${liveShareConfig.activeToken}`)}
                        title="Share live location via device"
                      >
                        <Share2 size={13} /> Send via Device
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-quiet"
                      style={{ fontSize: 11, minHeight: 32, color: 'var(--accent, #2de2b0)', borderColor: 'rgba(45, 226, 176, 0.3)' }}
                      onClick={() => handleWhatsAppShareLiveLocation(`${window.location.origin}/shared-live/${liveShareConfig.activeToken}`)}
                      title="Share live GPS location on WhatsApp"
                    >
                      <MessageCircle size={13} /> Share on WhatsApp
                    </button>
                    <button
                      type="button"
                      className="btn btn-quiet"
                      style={{ fontSize: 11, minHeight: 32, color: 'var(--coral, #ff6b6b)', borderColor: 'rgba(255, 107, 107, 0.3)' }}
                      onClick={handleStopLiveLocationShare}
                      disabled={isStoppingLiveShare}
                    >
                      <XCircle size={13} /> {isStoppingLiveShare ? 'Stopping...' : 'Stop Sharing'}
                    </button>
                  </div>
                </div>
              ) : (
                <div style={{ display: 'grid', gap: 10 }}>
                  <div>
                    <label htmlFor="live-duration-select" style={{ display: 'block', fontSize: 11, fontWeight: 600, marginBottom: 4 }}>
                      Sharing Duration
                    </label>
                    <select
                      id="live-duration-select"
                      className="input"
                      value={liveDuration}
                      onChange={(e) => setLiveDuration(Number(e.target.value))}
                      style={{ fontSize: 12, background: 'var(--panel)', color: 'inherit' }}
                    >
                      <option value={2}>2 Hours</option>
                      <option value={6}>6 Hours (Recommended)</option>
                      <option value={24}>24 Hours</option>
                    </select>
                  </div>

                  {/* GPS Fix preview status */}
                  <div
                    style={{
                      padding: '8px 10px',
                      borderRadius: 6,
                      background: 'rgba(255, 255, 255, 0.02)',
                      border: '1px solid rgba(255, 255, 255, 0.05)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      fontSize: 11,
                    }}
                  >
                    <span className="muted" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <MapPin size={13} color="var(--mint, #2de2b0)" /> GPS Status:
                    </span>
                    <span style={{ fontWeight: 600, color: geoLoc ? 'var(--mint, #2de2b0)' : 'var(--muted)' }}>
                      {geoLoc ? `${geoLoc.latitude.toFixed(4)}, ${geoLoc.longitude.toFixed(4)} (±${geoLoc.accuracy}m)` : 'Ready (requests upon start)'}
                    </span>
                  </div>

                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={handleStartLiveLocationShare}
                    disabled={isStartingLiveShare}
                    style={{ fontSize: 12, minHeight: 36, marginTop: 4, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}
                  >
                    <Radio size={13} /> {isStartingLiveShare ? 'Starting Live Share...' : 'Start Live Location Sharing'}
                  </button>
                </div>
              )}

              {liveShareError && (
                <p role="alert" style={{ color: 'var(--coral, #ff6b6b)', fontSize: 11, marginTop: 8 }}>
                  {liveShareError}
                </p>
              )}

              {liveShareSuccess && (
                <p role="status" style={{ color: 'var(--accent, #2de2b0)', fontSize: 11, marginTop: 8 }}>
                  {liveShareSuccess}
                </p>
              )}

              <p className="muted" style={{ fontSize: 10, marginTop: 10, borderTop: '1px solid var(--line)', paddingTop: 8 }}>
                Sends raw device GPS telemetry directly to the recipient link. Does not alter or require any active journey.
              </p>
            </article>

            {/* 2. Journey Sharing Link (Requires Active Journey) */}
            <article className="panel panel-pad">
              <div className="panel-head">
                <div>
                  <h2>Journey Sharing Link</h2>
                  <p>Generate a controlled, expiring location-sharing link.</p>
                </div>
                <span className="badge-demo">{USE_MOCK ? 'DEMO SHARE LINK' : 'LIVE SHARE LINK'}</span>
              </div>

              {shareConfig.isSharing && shareConfig.activeToken ? (
                <div style={{ display: 'grid', gap: 10 }}>
                  <div
                    style={{
                      padding: '12px 14px',
                      borderRadius: 8,
                      background: 'rgba(45, 226, 176, 0.05)',
                      border: '1px solid rgba(45, 226, 176, 0.3)',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                      <span className="muted" style={{ fontSize: 10, fontWeight: 700, letterSpacing: 0.5 }}>ACTIVE LOCATION SHARING LINK</span>
                      <span className="pill pill-accent" style={{ fontSize: 9 }}>ACTIVE</span>
                    </div>

                    {/* Full sharing link box */}
                    <div style={{ marginBottom: 10 }}>
                      <span className="muted" style={{ fontSize: 10, display: 'block', marginBottom: 4 }}>Family Portal Link:</span>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, background: 'rgba(0,0,0,0.3)', padding: '6px 8px', borderRadius: 6 }}>
                        <code style={{ fontSize: 11, wordBreak: 'break-all', color: 'var(--accent)' }}>
                          {shareConfig.shareUrl || `${window.location.origin}/family?share=${shareConfig.activeToken}`}
                        </code>
                        <button
                          type="button"
                          className="btn btn-quiet"
                          style={{ fontSize: 10, padding: '2px 8px', minHeight: 26, flexShrink: 0 }}
                          onClick={() => handleCopyShareLink(shareConfig.shareUrl || `${window.location.origin}/family?share=${shareConfig.activeToken}`)}
                          title="Copy location sharing link"
                          aria-label="Copy sharing link"
                        >
                          <Copy size={11} /> {copiedShareLink ? 'Copied' : 'Copy Link'}
                        </button>
                      </div>
                    </div>

                    {/* Direct / Unauthenticated tracking link box */}
                    <div style={{ marginBottom: 10 }}>
                      <span className="muted" style={{ fontSize: 10, display: 'block', marginBottom: 4 }}>Direct Tracking Link:</span>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, background: 'rgba(0,0,0,0.3)', padding: '6px 8px', borderRadius: 6 }}>
                        <code style={{ fontSize: 11, wordBreak: 'break-all', color: 'var(--mint)' }}>
                          {shareConfig.directShareUrl || `${window.location.origin}/shared/${shareConfig.activeToken}`}
                        </code>
                        <button
                          type="button"
                          className="btn btn-quiet"
                          style={{ fontSize: 10, padding: '2px 8px', minHeight: 26, flexShrink: 0 }}
                          onClick={() => handleCopyShareLink(shareConfig.directShareUrl || `${window.location.origin}/shared/${shareConfig.activeToken}`)}
                          title="Copy direct tracking link"
                          aria-label="Copy direct tracking link"
                        >
                          <Copy size={11} /> Copy Direct
                        </button>
                      </div>
                    </div>

                    {/* Token and expiration info */}
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6, paddingTop: 6, borderTop: '1px solid rgba(255,255,255,0.06)' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <span className="muted" style={{ fontSize: 10 }}>Token:</span>
                        <code style={{ fontSize: 11, fontWeight: 700, color: 'var(--accent)' }}>
                          {shareConfig.activeToken}
                        </code>
                        <button
                          type="button"
                          className="btn btn-quiet"
                          style={{ fontSize: 9, padding: '1px 6px', minHeight: 20 }}
                          onClick={handleCopyToken}
                          title="Copy token only"
                          aria-label="Copy token"
                        >
                          <Copy size={10} /> {copied ? 'Copied' : 'Copy Token'}
                        </button>
                      </div>
                      <span className="muted" style={{ fontSize: 10 }}>
                        Expires:{' '}
                        {shareConfig.expiresAt
                          ? new Intl.DateTimeFormat(undefined, {
                              hour: 'numeric',
                              minute: 'numeric',
                              month: 'short',
                              day: 'numeric',
                            }).format(new Date(shareConfig.expiresAt))
                          : '24 Hours'}
                      </span>
                    </div>
                  </div>

                  {/* Actions: WhatsApp Share, Revoke & Test Missed Update */}
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 4 }}>
                    <a
                      href={`https://api.whatsapp.com/send?text=${encodeURIComponent(
                        `Track my live journey on RakshaPath: ${shareConfig.directShareUrl || shareConfig.shareUrl || `${window.location.origin}/family?share=${shareConfig.activeToken}`}`
                      )}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn btn-quiet"
                      style={{ fontSize: 11, minHeight: 32, color: 'var(--accent)', borderColor: 'rgba(45, 226, 176, 0.3)', textDecoration: 'none' }}
                      title="Share live tracking via WhatsApp"
                    >
                      <MessageCircle size={13} /> Share on WhatsApp
                    </a>
                    <button
                      type="button"
                      className="btn btn-quiet"
                      style={{ fontSize: 11, minHeight: 32, color: 'var(--coral)', borderColor: 'rgba(255, 107, 107, 0.3)' }}
                      onClick={handleRevokeSharing}
                    >
                      <XCircle size={13} /> Revoke Sharing
                    </button>
                    <button
                      type="button"
                      className="btn btn-quiet"
                      style={{ fontSize: 11, minHeight: 32 }}
                      onClick={handleSimulateMissedUpdate}
                    >
                      <Clock3 size={13} /> Test Missed Update
                    </button>
                  </div>
                </div>
              ) : (
                <div style={{ display: 'grid', gap: 10 }}>
                  <div>
                    <label htmlFor="duration-select" style={{ display: 'block', fontSize: 11, fontWeight: 600, marginBottom: 4 }}>
                      Link Expiration Duration
                    </label>
                    <select
                      id="duration-select"
                      className="input"
                      value={selectedDuration}
                      onChange={(e) => setSelectedDuration(Number(e.target.value))}
                      style={{ fontSize: 12, background: 'var(--panel)', color: 'inherit' }}
                    >
                      <option value={2}>2 Hours</option>
                      <option value={6}>6 Hours (Default)</option>
                      <option value={24}>24 Hours</option>
                    </select>
                  </div>

                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={handleGenerateShareToken}
                    disabled={isGeneratingShare}
                    style={{ fontSize: 12, minHeight: 36, marginTop: 4, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}
                  >
                    <LinkIcon size={13} /> {isGeneratingShare ? 'Generating Secure Link...' : (USE_MOCK ? 'Generate Demo Share Link' : 'Generate Live Share Link')}
                  </button>
                </div>
              )}

              {shareActionError && (
                <p role="alert" style={{ color: 'var(--coral)', fontSize: 11, marginTop: 8 }}>
                  {shareActionError}
                </p>
              )}

              {message && (
                <p role="status" className="muted" style={{ fontSize: 10, marginTop: 8 }}>
                  {message}
                </p>
              )}

              <p className="muted" style={{ fontSize: 10, marginTop: 10, borderTop: '1px solid var(--line)', paddingTop: 8 }}>
                {USE_MOCK
                  ? 'Simulated local demonstration link. Valid only within this browser session.'
                  : 'Secured with SHA-256 cryptographic token hashing and automatic expiration. Only authorized non-identifying telemetry is transmitted.'}
              </p>
            </article>

            {/* Guardian Invitation Panel */}
            <article className="panel panel-pad">
              <div className="panel-head">
                <div>
                  <h2>Invite Family Guardian</h2>
                  <p>Invite family to monitor your journeys and SOS status.</p>
                </div>
                <Mail size={18} color="var(--accent)" />
              </div>

              {revokeNotice && (
                <div
                  className="notice"
                  role="status"
                  style={{
                    marginBottom: 12,
                    borderColor: revokeNotice.type === 'success' ? 'var(--accent)' : 'var(--coral)',
                    background: revokeNotice.type === 'success' ? 'rgba(45, 226, 176, 0.08)' : 'rgba(255, 107, 107, 0.08)',
                  }}
                >
                  {revokeNotice.type === 'success' ? (
                    <CheckCircle2 size={16} color="var(--accent)" />
                  ) : (
                    <AlertTriangle size={16} color="var(--coral)" />
                  )}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%' }}>
                    <span style={{ fontSize: 11 }}>{revokeNotice.message}</span>
                    <button
                      type="button"
                      className="icon-btn"
                      style={{ padding: 2, minWidth: 'auto', minHeight: 'auto' }}
                      onClick={() => setRevokeNotice(null)}
                      aria-label="Dismiss notice"
                    >
                      <XCircle size={13} />
                    </button>
                  </div>
                </div>
              )}

              <form onSubmit={handleSendInvitation} style={{ display: 'grid', gap: 10 }}>
                <div className="field">
                  <label htmlFor="guardian-email-input" style={{ fontSize: 11 }}>Guardian Email</label>
                  <input
                    id="guardian-email-input"
                    className="input"
                    type="email"
                    placeholder="family.member@example.com"
                    value={guardianEmail}
                    onChange={(e) => setGuardianEmail(e.target.value)}
                    required
                  />
                </div>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={inviteStatus.loading}
                  style={{ justifySelf: 'start', fontSize: 12 }}
                >
                  <Send size={13} /> {inviteStatus.loading ? 'Creating...' : 'Send Guardian Invitation'}
                </button>
                {inviteStatus.error && (
                  <div role="alert" style={{ color: 'var(--coral)', fontSize: 11, margin: 0 }}>
                    <p style={{ margin: 0 }}>{inviteStatus.error}</p>
                    {inviteStatus.error.toLowerCase().includes('already exists') && (
                      <span className="muted" style={{ fontSize: 10, display: 'block', marginTop: 4 }}>
                        A pending invitation is already active for this email address. You can copy its link or revoke it below to issue a replacement.
                      </span>
                    )}
                  </div>
                )}
                {inviteStatus.success && (
                  <div
                    style={{
                      padding: 10,
                      borderRadius: 6,
                      background: 'rgba(100, 226, 186, 0.08)',
                      border: '1px solid var(--accent)',
                    }}
                  >
                    <p style={{ color: 'var(--accent)', fontSize: 11, margin: 0, fontWeight: 600 }}>
                      <CheckCircle2 size={13} style={{ verticalAlign: '-2px' }} /> {inviteStatus.success}
                    </p>
                    {inviteStatus.link && (
                      <div style={{ marginTop: 6, display: 'flex', gap: 6, alignItems: 'center' }}>
                        <input
                          className="input"
                          readOnly
                          value={inviteStatus.link}
                          style={{ fontSize: 11, padding: '4px 8px' }}
                        />
                        <button
                          type="button"
                          className="btn btn-quiet"
                          style={{ fontSize: 11, padding: '4px 8px' }}
                          onClick={() => {
                            handleCopyInviteLink(inviteStatus.link, inviteStatus.invitationId || 'current')
                            setCopied(true)
                            setTimeout(() => setCopied(false), 2000)
                          }}
                        >
                          <Copy size={12} /> {copied ? 'Copied' : 'Copy'}
                        </button>
                      </div>
                    )}
                    <p className="muted" style={{ fontSize: 10, marginTop: 4, marginBottom: 0 }}>
                      Direct email dispatch requires SMTP configuration. Share the secure link directly with your guardian.
                    </p>
                  </div>
                )}
              </form>

              {/* Pending Invitations Management */}
              <div style={{ marginTop: 18, borderTop: '1px solid var(--line)', paddingTop: 14 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                  <h4 style={{ fontSize: 12, margin: 0, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Clock3 size={14} color="var(--amber, #f59e0b)" />
                    Pending Invitations ({pendingInvitations.length})
                  </h4>
                  <button
                    type="button"
                    className="btn btn-quiet"
                    style={{ fontSize: 10, padding: '2px 8px', minHeight: 22 }}
                    onClick={refreshFamilyData}
                    title="Refresh invitation status"
                  >
                    Refresh
                  </button>
                </div>

                {pendingInvitations.length === 0 ? (
                  <p className="muted" style={{ fontSize: 11, margin: '6px 0 0 0' }}>
                    No pending invitations. When you issue an invitation, it will be listed here until accepted or expired.
                  </p>
                ) : (
                  <div className="grid" style={{ gap: 8 }}>
                    {pendingInvitations.map((inv) => {
                      const sessionUrl = sessionInviteLinks[inv.id] || sessionInviteLinks[inv.invitee_email?.toLowerCase()]
                      const isRevoking = Boolean(revokeLoading[inv.id])
                      const isCopied = copiedInviteId === inv.id

                      return (
                        <div
                          key={inv.id}
                          className="row-card"
                          style={{
                            padding: '10px 12px',
                            borderLeft: '3px solid var(--amber, #f59e0b)',
                            display: 'grid',
                            gap: 6,
                          }}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 4 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                              <Mail size={13} color="var(--accent)" />
                              <strong style={{ fontSize: 12 }}>{inv.invitee_email}</strong>
                            </div>
                            <span
                              className="pill"
                              style={{
                                fontSize: 9,
                                borderColor: 'var(--amber, #f59e0b)',
                                color: 'var(--amber, #f59e0b)',
                                textTransform: 'uppercase',
                              }}
                            >
                              {inv.status}
                            </span>
                          </div>

                          <div style={{ display: 'flex', gap: 12, fontSize: 10, flexWrap: 'wrap' }} className="muted">
                            <span>
                              Created:{' '}
                              {new Intl.DateTimeFormat(undefined, {
                                month: 'short',
                                day: 'numeric',
                                hour: '2-digit',
                                minute: '2-digit',
                              }).format(new Date(inv.created_at))}
                            </span>
                            <span>
                              Expires:{' '}
                              {new Intl.DateTimeFormat(undefined, {
                                month: 'short',
                                day: 'numeric',
                                hour: '2-digit',
                                minute: '2-digit',
                              }).format(new Date(inv.expires_at))}
                            </span>
                          </div>

                          {/* Secure Link or Security Disclosure */}
                          {sessionUrl ? (
                            <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginTop: 2 }}>
                              <input
                                className="input"
                                readOnly
                                value={sessionUrl}
                                style={{ fontSize: 10, padding: '3px 6px', height: 26, flex: 1 }}
                              />
                              <button
                                type="button"
                                className="btn btn-quiet"
                                style={{ fontSize: 10, padding: '3px 8px', minHeight: 26 }}
                                onClick={() => handleCopyInviteLink(sessionUrl, inv.id)}
                                title="Copy invitation link"
                                aria-label={`Copy invitation link for ${inv.invitee_email}`}
                              >
                                <Copy size={11} /> {isCopied ? 'Copied!' : 'Copy Link'}
                              </button>
                            </div>
                          ) : (
                            <div
                              style={{
                                fontSize: 10,
                                color: 'var(--muted)',
                                background: 'rgba(255,255,255,0.02)',
                                padding: '4px 8px',
                                borderRadius: 4,
                                border: '1px solid var(--line)',
                                marginTop: 2,
                              }}
                            >
                              <span>One-time link hidden for security (token is cryptographically hashed). To share a fresh link, revoke this invitation below and issue a new one.</span>
                            </div>
                          )}

                          {/* Revoke Action */}
                          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 2 }}>
                            <button
                              type="button"
                              className="btn btn-quiet"
                              disabled={isRevoking}
                              style={{
                                fontSize: 11,
                                color: 'var(--coral)',
                                padding: '3px 8px',
                                minHeight: 26,
                              }}
                              onClick={() => handleRevokeInvitation(inv.id, inv.invitee_email)}
                            >
                              <XCircle size={12} /> {isRevoking ? 'Revoking...' : 'Revoke Invitation'}
                            </button>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>

              {guardians.length > 0 && (
                <div style={{ marginTop: 16, borderTop: '1px solid var(--line)', paddingTop: 14 }}>
                  <h4 style={{ fontSize: 12, margin: '0 0 6px 0' }}>Connected Guardians ({guardians.length})</h4>
                  <div className="grid" style={{ gap: 6 }}>
                    {guardians.map((g) => (
                      <div key={g.id} className="row-card" style={{ padding: '6px 10px' }}>
                        <span className="row-main">
                          <strong>{g.guardian_name || 'Guardian'}</strong>
                          <span style={{ fontSize: 10 }}>Authorized to view trips & SOS</span>
                        </span>
                        <span className="pill pill-accent" style={{ fontSize: 9 }}>CONNECTED</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </article>

            <article className="panel panel-pad">
              <div className="panel-head">
                <div>
                  <h2>Location sharing preference</h2>
                  <p>Opt-in toggle saved for this user profile.</p>
                </div>
                <ShieldCheck size={19} color="var(--accent)" />
              </div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 14 }}>
                <div>
                  <strong style={{ display: 'block', fontSize: 12 }}>
                    {sharingEnabled ? 'Sharing preference enabled' : 'Sharing preference paused'}
                  </strong>
                  <span className="muted" style={{ display: 'block', marginTop: 3, fontSize: 10 }}>
                    Does not share real-time GPS location.
                  </span>
                </div>
                <button
                  className={`btn ${sharingEnabled ? 'btn-primary' : ''}`}
                  type="button"
                  role="switch"
                  aria-checked={sharingEnabled}
                  onClick={toggleSharing}
                >
                  {sharingEnabled ? 'Enabled' : 'Enable'}
                </button>
              </div>
            </article>
          </div>
        </section>
      )}
      {showForm && (
        <form className="panel panel-pad" style={{ marginTop: 16 }} onSubmit={addContact}>
          <div className="panel-head">
            <div>
              <h2>Add a trusted person</h2>
              <p>This contact also appears under Emergency Contacts.</p>
            </div>
            <button className="btn btn-quiet" type="button" onClick={() => setShowForm(false)}>
              Cancel
            </button>
          </div>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="family-name">Name</label>
              <input
                className="input"
                id="family-name"
                value={form.name}
                onChange={(event) => setForm({ ...form, name: event.target.value })}
                required
              />
            </div>
            <div className="field">
              <label htmlFor="family-relation">Relationship</label>
              <input
                className="input"
                id="family-relation"
                value={form.relationship}
                onChange={(event) => setForm({ ...form, relationship: event.target.value })}
                placeholder="Parent, friend..."
                required
              />
            </div>
            <div className="field">
              <label htmlFor="family-phone">Phone (optional)</label>
              <input
                className="input"
                id="family-phone"
                type="tel"
                value={form.phone}
                onChange={(event) => setForm({ ...form, phone: event.target.value })}
              />
            </div>
          </div>
          {error && (
            <p role="alert" style={{ color: 'var(--coral)', fontSize: 11, marginTop: 10 }}>
              {error}
            </p>
          )}
          <button className="btn btn-primary" type="submit" style={{ marginTop: 14 }}>
            Save person <Plus size={14} />
          </button>
        </form>
      )}
    </>
  )
}

export default FamilySharing
