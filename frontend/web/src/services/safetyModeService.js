import { apiClient } from './apiClient'

/**
 * Service managing independent Safety Mode sessions, scheduled check-ins,
 * device GPS telemetry, and session termination via the FastAPI backend.
 */
export const safetyModeService = {
  /**
   * Activates an independent Safety Mode session.
   * Can be activated with or without an active journey.
   */
  async activateSafetyMode({
    check_in_interval_minutes = 15,
    grace_period_minutes = 5,
    escalation_enabled = true,
    escalation_contacts = [],
    share_live_location = false,
    current_lat = null,
    current_lng = null,
    accuracy_m = null,
    trip_id = null,
  } = {}, { signal } = {}) {
    const payload = {
      check_in_interval_minutes: Number(check_in_interval_minutes) || 15,
      grace_period_minutes: Number(grace_period_minutes) || 5,
      escalation_enabled: Boolean(escalation_enabled),
      escalation_contacts: Array.isArray(escalation_contacts) ? escalation_contacts : [],
      share_live_location: Boolean(share_live_location),
      current_lat: typeof current_lat === 'number' && Number.isFinite(current_lat) ? current_lat : null,
      current_lng: typeof current_lng === 'number' && Number.isFinite(current_lng) ? current_lng : null,
      accuracy_m: typeof accuracy_m === 'number' && Number.isFinite(accuracy_m) ? accuracy_m : null,
      trip_id: trip_id || null,
    }
    return apiClient.post('/safety-mode/activate', payload, { signal })
  },

  /**
   * Retrieves the traveller's currently active Safety Mode session from the backend.
   * Source of truth for browser refresh recovery.
   * Returns: { is_active: boolean, session: SafetyModeSessionResponse | null }
   */
  async getCurrentSafetyMode({ signal } = {}) {
    return apiClient.get('/safety-mode/current', { signal })
  },

  /**
   * Terminates the active Safety Mode session on the backend.
   */
  async stopSafetyMode({ signal } = {}) {
    return apiClient.post('/safety-mode/stop', {}, { signal })
  },

  /**
   * Traveller confirms their wellbeing ("I am safe").
   * Atomically confirms current check-in and receives the next scheduled deadline.
   */
  async confirmSafetyCheckIn({ note = null, current_lat = null, current_lng = null, accuracy_m = null } = {}, { signal } = {}) {
    const payload = {
      note: note ? String(note).slice(0, 255) : null,
      current_lat: typeof current_lat === 'number' && Number.isFinite(current_lat) ? current_lat : null,
      current_lng: typeof current_lng === 'number' && Number.isFinite(current_lng) ? current_lng : null,
      accuracy_m: typeof accuracy_m === 'number' && Number.isFinite(accuracy_m) ? accuracy_m : null,
    }
    return apiClient.post('/safety-mode/check-in/confirm', payload, { signal })
  },

  /**
   * Streams actual device GPS coordinates for the active Safety Mode session.
   */
  async updateSafetyLocation({ lat, lng, accuracy_m = null, speed_mps = null }, { signal } = {}) {
    if (typeof lat !== 'number' || typeof lng !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lng)) {
      throw new Error('Valid latitude and longitude are required for location updates.')
    }
    const payload = {
      lat,
      lng,
      accuracy_m: typeof accuracy_m === 'number' && Number.isFinite(accuracy_m) ? accuracy_m : null,
      speed_mps: typeof speed_mps === 'number' && Number.isFinite(speed_mps) ? speed_mps : null,
    }
    return apiClient.post('/safety-mode/location', payload, { signal })
  },
}

export default safetyModeService
