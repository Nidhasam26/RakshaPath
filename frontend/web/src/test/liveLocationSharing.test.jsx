import { describe, it, expect, beforeEach, vi } from 'vitest'
import liveLocationService, { LIVE_SHARE_CONFIG_KEY } from '../services/liveLocationService'
import storageService from '../services/storageService'

describe('Independent Live Location Sharing Service', () => {
  beforeEach(() => {
    storageService.remove(LIVE_SHARE_CONFIG_KEY)
    vi.restoreAllMocks()
  })

  it('creates an independent live sharing session without requiring a journey', async () => {
    const session = await liveLocationService.createLiveShareSessionAsync({ durationHours: 6 })
    expect(session).toBeDefined()
    expect(session.share_token).toBeTruthy()
    expect(session.share_url).toContain(session.share_token)
    expect(session.expires_at).toBeTruthy()
    expect(session.is_active).toBe(true)

    const stored = storageService.get(LIVE_SHARE_CONFIG_KEY, null)
    expect(stored).toBeDefined()
    expect(stored.share_token).toBe(session.share_token)
  })

  it('records device GPS coordinates during an active session', async () => {
    await liveLocationService.createLiveShareSessionAsync({ durationHours: 2 })

    const res = await liveLocationService.sendLiveLocationAsync({
      lat: 28.6139,
      lng: 77.2090,
      accuracy_m: 5.5,
      speed_mps: 1.2,
    })

    expect(res).toBeDefined()
    expect(res.lat).toBe(28.6139)
    expect(res.lng).toBe(77.2090)
    expect(res.accuracy_m).toBe(5.5)
  })

  it('rejects invalid or out-of-range GPS coordinates', async () => {
    await expect(
      liveLocationService.sendLiveLocationAsync({ lat: 95.0, lng: 77.0 })
    ).rejects.toThrow(/Invalid GPS coordinates/)

    await expect(
      liveLocationService.sendLiveLocationAsync({ lat: 28.0, lng: 195.0 })
    ).rejects.toThrow(/Invalid GPS coordinates/)
  })

  it('terminates and revokes the active live sharing session immediately', async () => {
    const session = await liveLocationService.createLiveShareSessionAsync({ durationHours: 6 })
    expect(storageService.get(LIVE_SHARE_CONFIG_KEY, null)).toBeTruthy()

    const res = await liveLocationService.stopLiveShareSessionAsync()
    expect(res.status).toBe('revoked')

    const after = storageService.get(LIVE_SHARE_CONFIG_KEY, null)
    expect(after).toBeNull()

    const publicView = await liveLocationService.getSharedLiveLocationAsync(session.share_token)
    expect(publicView.status).toBe('Revoked')
  })
})
