import { describe, it, expect, vi, beforeEach } from 'vitest'
import { routeService } from '../services/routeService'
import { apiClient } from '../services/apiClient'

describe('Universal Intercity Road Route Planning & Safety Intelligence Suite', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  describe('Part 1 — Universal Location Search & Autocomplete', () => {
    it('searches locations via backend geocoding endpoint and normalizes results', async () => {
      const mockResults = {
        query: 'Udupi',
        results: [
          {
            display_name: 'Udupi, Karnataka, India',
            lat: 13.3409,
            lon: 74.7421,
            type: 'city',
            importance: 0.75,
          },
          {
            display_name: 'Udupi Sri Krishna Matha, Car Street, Udupi, Karnataka, India',
            lat: 13.3396,
            lon: 74.7523,
            type: 'attraction',
            importance: 0.6,
          },
        ],
      }

      vi.spyOn(apiClient, 'get').mockResolvedValueOnce(mockResults)

      const results = await routeService.searchLocations('Udupi')
      expect(results).toHaveLength(2)
      expect(results[0].name).toBe('Udupi, Karnataka, India')
      expect(results[0].lat).toBeCloseTo(13.3409)
      expect(results[0].lon).toBeCloseTo(74.7421)
    })

    it('returns empty array cleanly for single-letter or empty queries without crashing', async () => {
      const res1 = await routeService.searchLocations('')
      const res2 = await routeService.searchLocations('U')
      expect(res1).toEqual([])
      expect(res2).toEqual([])
    })

    it('resolves valid coordinates from objects, arrays, and string formats without Bengaluru bias', () => {
      // Coordinate object
      const c1 = routeService.resolveCoordinates({ lat: 19.076, lon: 72.8777 })
      expect(c1).toEqual({ lat: 19.076, lon: 72.8777 })

      // GeoJSON array format [lat, lon]
      const c2 = routeService.resolveCoordinates([13.3409, 74.7421])
      expect(c2).toEqual({ lat: 13.3409, lon: 74.7421 })

      // Comma-separated string format
      const c3 = routeService.resolveCoordinates('28.6139, 77.2090')
      expect(c3).toEqual({ lat: 28.6139, lon: 77.209 })

      // Invalid input returns null rather than falling back to default city
      const c4 = routeService.resolveCoordinates('NonExistentPlaceXYZ')
      expect(c4).toBeNull()
    })
  })

  describe('Part 2 — Real Intercity Road Routing & Corridor Intelligence', () => {
    it('calculates road-following routes with distance, duration, hazards, and weather', async () => {
      const mockBackendRouteResponse = {
        status: 'success',
        origin: { lat: 13.3409, lon: 74.7421 },
        destination: { lat: 19.076, lon: 72.8777 },
        recommended_route_index: 0,
        routes: [
          {
            route_index: 0,
            name: 'NH 66 / Coastal Highway',
            distance_meters: 844200.0,
            duration_seconds: 57600.0,
            geometry: {
              type: 'LineString',
              coordinates: [
                [74.7421, 13.3409],
                [74.4500, 14.2800],
                [73.8567, 15.2993],
                [72.8777, 19.0760],
              ],
            },
            hazards: [],
            hazards_count: 0,
            safety_score: 9.2,
            is_safety_score_estimate: true,
            score_reasons: [
              'No active reported hazards found along this route buffer.',
              'Estimated Safety Score — based on available real-time information.',
            ],
            is_recommended: true,
            via_towns: ['Bhatkal', 'Karwar', 'Panaji', 'Ratnagiri'],
            steps: [
              {
                instruction: 'Head north on NH 66',
                distance_meters: 150000.0,
                duration_seconds: 10800.0,
                name: 'NH 66',
              },
            ],
            weather_summary: {
              provider: 'Open-Meteo Weather API',
              overall_weather_risk: 'low',
              timeline: [
                {
                  location_name: 'Origin departure',
                  lat: 13.3409,
                  lon: 74.7421,
                  distance_along_route_km: 0.0,
                  estimated_arrival_offset_seconds: 0,
                  forecast_time: '2026-11-28T16:00:00Z',
                  temperature_c: 27.5,
                  weather_code: 1,
                  weather_description: 'Mainly clear',
                  precipitation_mm: 0.0,
                  wind_speed_kmh: 8.5,
                  risk_level: 'low',
                },
                {
                  location_name: 'Destination arrival',
                  lat: 19.076,
                  lon: 72.8777,
                  distance_along_route_km: 844.2,
                  estimated_arrival_offset_seconds: 57600,
                  forecast_time: '2026-11-29T08:00:00Z',
                  temperature_c: 24.0,
                  weather_code: 2,
                  weather_description: 'Partly cloudy',
                  precipitation_mm: 0.0,
                  wind_speed_kmh: 12.0,
                  risk_level: 'low',
                },
              ],
              advisories: ['Standard atmospheric conditions; no active severe weather alerts detected.'],
            },
          },
          {
            route_index: 1,
            name: 'AH 47 / NH 48 Inland Corridor',
            distance_meters: 912000.0,
            duration_seconds: 61200.0,
            geometry: {
              type: 'LineString',
              coordinates: [
                [74.7421, 13.3409],
                [75.1240, 15.3647],
                [73.8567, 18.5204],
                [72.8777, 19.0760],
              ],
            },
            hazards: [
              {
                id: 'haz-roadwork-1',
                type: 'construction_zone',
                severity: 2,
                confidence: 0.9,
                description: 'Lane expansion near Belagavi bypass',
                source: 'traffic_police',
                distance_to_route_meters: 120.0,
              },
            ],
            hazards_count: 1,
            safety_score: 8.5,
            is_safety_score_estimate: true,
            score_reasons: [
              'Detected 1 hazard(s) along route (0 major/high risk).',
              'Construction zone: -1.1 pts',
              'Estimated Safety Score — based on available real-time information.',
            ],
            is_recommended: false,
            via_towns: ['Hubballi', 'Belagavi', 'Kolhapur', 'Pune'],
            steps: [],
            weather_summary: {
              overall_weather_risk: 'moderate',
              timeline: [],
              advisories: ['Moderate weather advisory: Reduced road traction along corridor'],
            },
          },
        ],
      }

      vi.spyOn(apiClient, 'post').mockResolvedValueOnce(mockBackendRouteResponse)

      const routes = await routeService.calculateRemoteRoutes({
        origin: { lat: 13.3409, lon: 74.7421 },
        destination: { lat: 19.076, lon: 72.8777 },
        alternatives: 2,
      })

      expect(routes).toHaveLength(2)

      const recRoute = routes[0]
      expect(recRoute.name).toBe('NH 66 / Coastal Highway')
      expect(recRoute.distanceKm).toBe(844.2)
      expect(recRoute.type).toBe('recommended')
      expect(recRoute.waypoints.length).toBeGreaterThan(0)
      expect(recRoute.weatherTimeline).toHaveLength(2)
      expect(recRoute.weatherRisk).toBe('low')
      expect(recRoute.viaTowns).toContain('Karwar')

      const altRoute = routes[1]
      expect(altRoute.name).toBe('AH 47 / NH 48 Inland Corridor')
      expect(altRoute.distanceKm).toBe(912.0)
      expect(altRoute.nearbyHazards).toHaveLength(1)
      expect(altRoute.nearbyHazards[0].severity).toBe('Medium')
    })

    it('rejects route calculation when coordinates are missing or invalid', async () => {
      await expect(
        routeService.calculateRemoteRoutes({
          origin: null,
          destination: { lat: 19.076, lon: 72.8777 },
        })
      ).rejects.toThrow(/valid starting point and destination coordinates are required/i)
    })
  })
})
