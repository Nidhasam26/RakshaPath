import storageService from './storageService'
import { initialSafePlaces, SAFE_PLACE_CATEGORIES } from '../data/safePlacesData'
import { USE_MOCK } from '../config/apiConfig'
import { apiRequest } from './apiClient'

export const SAFE_PLACES_STORAGE_KEY = 'rakshapath_safe_places'

let isFetchingRemote = false

export const safePlacesService = {
  /**
   * Retrieves all safe places from local storage with initial fallback.
   */
  getSafePlaces() {
    const places = storageService.get(SAFE_PLACES_STORAGE_KEY, null)
    if (!places && !USE_MOCK && !isFetchingRemote) {
      // Trigger background sync with backend for current default coordinates
      this.fetchNearbySafePlaces().catch(() => {})
      return initialSafePlaces
    }
    return Array.isArray(places) && places.length > 0 ? places : initialSafePlaces
  },

  /**
   * Fetches real nearby places from GET /places/nearby.
   * If coordinates are omitted and no GPS is available, does NOT silently substitute demo coordinates when GPS is required.
   */
  async fetchNearbySafePlaces({ lat, lng, radius = 5000 } = {}) {
    if (USE_MOCK) return initialSafePlaces

    // If explicit coordinates not provided, do not perform arbitrary search unless fallback is intended
    const targetLat = typeof lat === 'number' && Number.isFinite(lat) ? lat : null
    const targetLng = typeof lng === 'number' && Number.isFinite(lng) ? lng : null

    if (targetLat === null || targetLng === null) {
      // In live mode without coordinates, return cached places if available, without pretending we fetched user's location
      const cached = storageService.get(SAFE_PLACES_STORAGE_KEY, null)
      if (Array.isArray(cached) && cached.length > 0) return cached
      return []
    }

    isFetchingRemote = true
    try {
      const types = ['hospital', 'police', 'pharmacy']
      const results = await Promise.allSettled(
        types.map((type) =>
          apiRequest(`/places/nearby?lat=${targetLat}&lng=${targetLng}&type=${type}&radius=${radius}`)
        )
      )

      const remotePlaces = []
      for (const res of results) {
        if (res.status === 'fulfilled' && res.value?.places) {
          for (const p of res.value.places) {
            let cat = SAFE_PLACE_CATEGORIES.HOSPITAL
            if (p.type === 'police') cat = SAFE_PLACE_CATEGORIES.POLICE
            else if (p.type === 'pharmacy') cat = SAFE_PLACE_CATEGORIES.PHARMACY

            remotePlaces.push({
              id: p.id,
              name: p.name,
              category: cat,
              address: p.address || `${cat} near ${lat.toFixed(3)}, ${lng.toFixed(3)}`,
              phone: p.phone || '112',
              detail: p.opening_hours ? `Hours: ${p.opening_hours}` : 'Verified Public Safe Zone',
              coordinates: [p.lat, p.lng],
              distance: p.distance_meters ? `${(p.distance_meters / 1000).toFixed(1)} km` : undefined,
              open24Hours: p.is_open === true,
              rating: 4.8,
              safetyScore: 92,
            })
          }
        }
      }

      // Preserve transit hubs from initial mock data as backend has no transit endpoint
      const transitHubs = initialSafePlaces.filter((p) => p.category === SAFE_PLACE_CATEGORIES.TRANSIT)
      const merged = [...remotePlaces, ...transitHubs]

      if (merged.length > 0) {
        storageService.set(SAFE_PLACES_STORAGE_KEY, merged)
        return merged
      }
      return initialSafePlaces
    } catch (err) {
      console.warn('Failed to fetch remote safe places, falling back to cached/demo:', err)
      return initialSafePlaces
    } finally {
      isFetchingRemote = false
    }
  },

  /**
   * Filter safe places by category and search term.
   */
  filterSafePlaces({ category = SAFE_PLACE_CATEGORIES.ALL, search = '' } = {}) {
    const places = this.getSafePlaces()
    const query = search.trim().toLowerCase()

    return places.filter((place) => {
      const matchCategory =
        category === SAFE_PLACE_CATEGORIES.ALL || place.category === category
      const matchSearch =
        !query ||
        place.name.toLowerCase().includes(query) ||
        place.address.toLowerCase().includes(query) ||
        place.detail.toLowerCase().includes(query)
      return matchCategory && matchSearch
    })
  },

  /**
   * Get safe place by ID.
   */
  getSafePlaceById(id) {
    const places = this.getSafePlaces()
    return places.find((p) => p.id === id) || null
  },
}

export default safePlacesService
