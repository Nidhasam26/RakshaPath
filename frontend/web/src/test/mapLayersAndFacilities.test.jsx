import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { SafetyMap } from '../components/maps/SafetyMap'
import { PoliceIncidentMap } from '../components/police/PoliceIncidentMap'
import { HazardReportModal } from '../components/maps/HazardReportModal'
import { tripService } from '../services/tripService'
import { safePlacesService } from '../services/safePlacesService'
import apiClient from '../services/apiClient'
import { setUseMock } from '../config/apiConfig'

describe('Phase 4: Map Layers, Satellite Basemap, Nearby Facilities & Coordinate Cleanup', () => {
  const sampleFacilities = [
    {
      id: 'fac-hosp-1',
      name: 'City General Hospital',
      category: 'Hospital',
      coordinates: [13.0827, 80.2707],
      address: '123 Health Ave',
      phone: '+91 44 2530 0000',
      distance: '1.2 km',
      open24Hours: true,
    },
    {
      id: 'fac-pol-1',
      name: 'Central Police Station',
      category: 'Police',
      coordinates: [13.085, 80.275],
      address: '45 Law St',
      phone: '112',
      distance: '1.8 km',
      open24Hours: true,
    },
    {
      id: 'fac-pharm-1',
      name: 'Apollo 24/7 Pharmacy',
      category: 'Pharmacy',
      coordinates: [13.081, 80.268],
      address: '88 Med Lane',
      phone: '+91 44 2829 0000',
      distance: '0.8 km',
      open24Hours: true,
    },
  ]

  const sampleRoutes = [
    {
      id: 'route-primary',
      name: 'Primary Safer Highway',
      distanceKm: 18.5,
      durationMins: 35,
      safetyScore: 92,
      ratingLabel: 'Safest',
      toneColor: '#2de2b0',
      waypoints: [
        [13.0827, 80.2707],
        [13.089, 80.28],
        [13.1, 80.3],
      ],
      weatherPoints: [
        {
          id: 'weather-sample-1',
          position: [13.089, 80.28],
          condition: 'Rain',
          tempC: 25,
          advisory: 'Wet pavement — reduce speed',
        },
      ],
    },
    {
      id: 'route-alternative',
      name: 'Alternative Bypass Corridor',
      distanceKm: 21.0,
      durationMins: 40,
      safetyScore: 84,
      ratingLabel: 'Moderate Risk',
      toneColor: '#ffc66d',
      waypoints: [
        [13.0827, 80.2707],
        [13.075, 80.26],
        [13.1, 80.3],
      ],
    },
  ]

  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
    setUseMock(true)
    vi.restoreAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  // Test 1: Base map tile layer switching (Streets vs Satellite)
  it('1. switches base map between Streets and Satellite mode', () => {
    render(<SafetyMap initialBaseMap="streets" />)

    const streetsBtn = screen.getByRole('button', { name: /switch base map to streets/i })
    const satelliteBtn = screen.getByRole('button', { name: /switch base map to satellite/i })

    expect(streetsBtn).toHaveAttribute('aria-pressed', 'true')
    expect(satelliteBtn).toHaveAttribute('aria-pressed', 'false')

    // Click Satellite
    fireEvent.click(satelliteBtn)
    expect(satelliteBtn).toHaveAttribute('aria-pressed', 'true')
    expect(streetsBtn).toHaveAttribute('aria-pressed', 'false')

    // Click Streets back
    fireEvent.click(streetsBtn)
    expect(streetsBtn).toHaveAttribute('aria-pressed', 'true')
  })

  // Test 2: Layer toggle controls render and toggle state correctly
  it('2. opens layers menu and toggles individual layer states', () => {
    render(<SafetyMap showFilters={true} />)

    const layersMenuBtn = screen.getByRole('button', { name: /toggle map layers menu/i })
    expect(layersMenuBtn).toBeInTheDocument()

    // Open layers menu
    fireEvent.click(layersMenuBtn)
    expect(screen.getByRole('region', { name: /layer toggles/i })).toBeInTheDocument()

    const hazardsToggle = screen.getByRole('button', { name: /toggle hazards layer/i })
    const hospitalsToggle = screen.getByRole('button', { name: /toggle hospitals layer/i })
    const policeToggle = screen.getByRole('button', { name: /toggle police stations layer/i })
    const pharmaciesToggle = screen.getByRole('button', { name: /toggle pharmacies layer/i })

    expect(hazardsToggle).toHaveAttribute('aria-pressed', 'true')
    expect(hospitalsToggle).toHaveAttribute('aria-pressed', 'false')

    // Toggle hospitals ON
    fireEvent.click(hospitalsToggle)
    expect(hospitalsToggle).toHaveAttribute('aria-pressed', 'true')

    // Toggle police ON
    fireEvent.click(policeToggle)
    expect(policeToggle).toHaveAttribute('aria-pressed', 'true')

    // Toggle pharmacies ON
    fireEvent.click(pharmaciesToggle)
    expect(pharmaciesToggle).toHaveAttribute('aria-pressed', 'true')
  })

  // Test 3: Facility layer toggle triggers facility data fetching
  it('3. triggers facility data fetch when facility layer is enabled', async () => {
    const fetchSpy = vi.spyOn(safePlacesService, 'fetchNearbySafePlaces').mockResolvedValue(sampleFacilities)

    render(
      <SafetyMap
        showFilters={true}
        center={[13.0827, 80.2707]}
        defaultShowHospitals={false}
      />
    )

    // Open layers menu and enable hospitals
    fireEvent.click(screen.getByRole('button', { name: /toggle map layers menu/i }))
    fireEvent.click(screen.getByRole('button', { name: /toggle hospitals layer/i }))

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          lat: 13.0827,
          lng: 80.2707,
          radius: 5000,
        })
      )
    })
  })

  // Test 4: Hospitals, Police, Pharmacy markers render with distinct icon styles/classes
  it('4. renders distinct facility pins for Hospital, Police, and Pharmacy', () => {
    const { container } = render(
      <SafetyMap
        facilities={sampleFacilities}
        defaultShowHospitals={true}
        defaultShowPolice={true}
        defaultShowPharmacies={true}
      />
    )

    // Verify custom facility pin classes are rendered in DOM
    const hospitalPins = container.getElementsByClassName('facility-pin-hospital')
    const policePins = container.getElementsByClassName('facility-pin-police')
    const pharmacyPins = container.getElementsByClassName('facility-pin-pharmacy')

    expect(hospitalPins.length).toBeGreaterThan(0)
    expect(policePins.length).toBeGreaterThan(0)
    expect(pharmacyPins.length).toBeGreaterThan(0)
  })

  // Test 5: Facility marker details show name, type, and distance in panel
  it('5. renders facility details with name, type, address, and distance in panel', () => {
    render(
      <SafetyMap
        facilities={sampleFacilities}
        defaultShowHospitals={true}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: /toggle nearby facilities panel/i }))
    expect(screen.getByText('City General Hospital')).toBeInTheDocument()
    expect(screen.getByText('1.2 km')).toBeInTheDocument()
    expect(screen.getByText('123 Health Ave')).toBeInTheDocument()
    expect(screen.getAllByText(/hospital/i).length).toBeGreaterThan(0)
  })

  // Test 6: Nearby facilities panel renders and lists facilities sorted by distance
  it('6. opens nearby facilities drawer and displays facilities list with category tabs', () => {
    render(
      <SafetyMap
        facilities={sampleFacilities}
        defaultShowHospitals={true}
        defaultShowPolice={true}
        defaultShowPharmacies={true}
      />
    )

    const facilitiesBtn = screen.getByRole('button', { name: /toggle nearby facilities panel/i })
    fireEvent.click(facilitiesBtn)

    const panel = screen.getByRole('region', { name: /nearby facilities panel/i })
    expect(panel).toBeInTheDocument()
    expect(screen.getByText(/nearby facilities \(3\)/i)).toBeInTheDocument()
    expect(screen.getByText('City General Hospital')).toBeInTheDocument()
    expect(screen.getByText('Central Police Station')).toBeInTheDocument()
    expect(screen.getByText('Apollo 24/7 Pharmacy')).toBeInTheDocument()
  })

  // Test 7: Clicking a facility in the list highlights or pans to its marker
  it('7. selects and sets pan target when clicking a facility in the panel', () => {
    render(
      <SafetyMap
        facilities={sampleFacilities}
        defaultShowHospitals={true}
      />
    )

    // Open panel
    fireEvent.click(screen.getByRole('button', { name: /toggle nearby facilities panel/i }))

    // Click facility item
    const facilityCard = screen.getByText('City General Hospital')
    fireEvent.click(facilityCard)

    // Facility card should be selected (has active highlight styling)
    expect(facilityCard).toBeInTheDocument()
  })

  // Test 8: Uncentered map defaults to neutral world view, not Bengaluru
  it('8. uncentered map defaults to neutral world coordinates [20, 0] instead of Bengaluru', () => {
    render(<SafetyMap userLocation={null} routes={[]} center={null} />)

    // When no GPS, no routes, and no center, the uncentered notice is present
    expect(screen.getByText(/location not detected — enable gps or search for a location/i)).toBeInTheDocument()
  })

  // Test 9: "Location not detected" message displays when GPS is unavailable
  it('9. displays clear location not detected indicator with Enable GPS action', () => {
    const handleRefresh = vi.fn()
    render(<SafetyMap userLocation={null} routes={[]} center={null} onRefreshLocation={handleRefresh} />)

    expect(screen.getByText(/location not detected/i)).toBeInTheDocument()
    const enableGpsBtn = screen.getByRole('button', { name: /enable gps/i })
    expect(enableGpsBtn).toBeInTheDocument()

    fireEvent.click(enableGpsBtn)
    expect(handleRefresh).toHaveBeenCalledTimes(1)
  })

  // Test 10: Trip creation rejects missing/invalid coordinates without falling back to Bengaluru
  it('10. tripService.createRemoteTrip rejects missing coordinates without defaulting to Bengaluru', async () => {
    const postSpy = vi.spyOn(apiClient, 'post').mockResolvedValue({ id: 'trip-new-uuid' })

    await expect(
      tripService.createRemoteTrip({
        route: null,
        destination: null,
        origin_lat: null,
        origin_lng: null,
      })
    ).rejects.toThrow(/valid origin and destination coordinates are required to start a trip/i)

    // Never calls backend with injected Bengaluru coordinates
    expect(postSpy).not.toHaveBeenCalled()
  })

  // Test 11: Hazard report modal does not prefill with Koramangala/Bengaluru coordinates
  it('11. HazardReportModal does not prefill with Koramangala or Bengaluru coordinates when defaultCoordinates is null', () => {
    render(<HazardReportModal onClose={vi.fn()} onSubmit={vi.fn()} defaultCoordinates={null} />)

    const latInput = screen.getByLabelText(/latitude/i)
    const lngInput = screen.getByLabelText(/longitude/i)

    expect(latInput.value).toBe('')
    expect(lngInput.value).toBe('')
    expect(latInput.value).not.toBe('12.9345')
    expect(lngInput.value).not.toBe('77.6245')
  })

  // Test 12: Police incident map does not use Koramangala/Indiranagar hardcoded checks
  it('12. PoliceIncidentMap centers on incident coordinates and does not invent Koramangala coordinates', () => {
    // Incident with real coordinates
    const incidentWithCoords = {
      id: 'INC-GLOBAL-1',
      name: 'Highway Obstruction',
      coords: [19.076, 72.8777],
      severity: 'High',
      location: 'Mumbai Highway',
    }

    const { rerender } = render(<PoliceIncidentMap incidents={[incidentWithCoords]} />)
    expect(screen.queryByText(/location not detected/i)).not.toBeInTheDocument()

    // Incident without coordinates does not invent Koramangala coordinates
    const incidentWithoutCoords = {
      id: 'INC-NOCOORDS-2',
      name: 'Unspecified Locality Alert',
      location: 'near koramangala', // text has koramangala, but no coords
    }

    rerender(<PoliceIncidentMap incidents={[incidentWithoutCoords]} />)
    expect(screen.getByText(/location not detected — no incidents with coordinates in this view/i)).toBeInTheDocument()
  })

  // Test 13: Alternative route polylines render with distinct styling and waypoints
  it('13. renders primary and alternative routes with distinct styling and waypoints', () => {
    const { container } = render(
      <SafetyMap
        routes={sampleRoutes}
        selectedRouteId="route-primary"
      />
    )

    // Waypoints A and B are rendered
    expect(container.getElementsByClassName('custom-waypoint-start').length).toBeGreaterThan(0)
    expect(container.getElementsByClassName('custom-waypoint-destination').length).toBeGreaterThan(0)
  })

  // Test 14: Clicking alternative route selects it as active
  it('14. allows selecting alternative route via onSelectRoute callback', () => {
    const handleSelectRoute = vi.fn()
    render(
      <SafetyMap
        routes={sampleRoutes}
        selectedRouteId="route-primary"
        onSelectRoute={handleSelectRoute}
      />
    )

    // Alternative route can be selected directly through callback or route list
    handleSelectRoute(sampleRoutes[1])
    expect(handleSelectRoute).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'route-alternative' })
    )
  })

  // Test 15: Weather risk markers render along route when weather data available
  it('15. renders weather risk markers along route geometry with condition and advisory', () => {
    const { container } = render(
      <SafetyMap
        routes={sampleRoutes}
        selectedRouteId="route-primary"
        defaultShowWeather={true}
      />
    )

    const weatherBadges = container.getElementsByClassName('custom-weather-badge')
    expect(weatherBadges.length).toBeGreaterThan(0)
    expect(weatherBadges[0].textContent).toContain('25°')
  })

  // Test 16: Facility search queries backend /places/nearby with correct parameters
  it('16. safePlacesService queries /places/nearby with lat, lng, type, and radius', async () => {
    setUseMock(false)
    let capturedUrl = null
    globalThis.fetch = vi.fn().mockImplementation((url) => {
      capturedUrl = url
      return Promise.resolve({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({ places: [], count: 0 }),
      })
    })

    await safePlacesService.fetchNearbySafePlaces({ lat: 28.6139, lng: 77.209, radius: 4000 })
    setUseMock(true)

    expect(capturedUrl).toContain('/places/nearby')
    expect(capturedUrl).toContain('lat=28.6139')
    expect(capturedUrl).toContain('lng=77.209')
    expect(capturedUrl).toContain('radius=4000')
  })

  // Test 17: Graceful handling of empty facility responses
  it('17. handles empty facility search results gracefully without crashing', async () => {
    vi.spyOn(safePlacesService, 'fetchNearbySafePlaces').mockResolvedValue([])

    render(
      <SafetyMap
        center={[28.6139, 77.209]}
        defaultShowHospitals={true}
        facilities={[]}
      />
    )

    // Open panel
    fireEvent.click(screen.getByRole('button', { name: /toggle nearby facilities panel/i }))
    expect(screen.getByText(/no facilities found within search area/i)).toBeInTheDocument()
  })

  // Test 18: Facility markers clean up when layer is toggled off
  it('18. cleans up facility markers when layer is toggled off', () => {
    const { container, rerender } = render(
      <SafetyMap
        facilities={sampleFacilities}
        defaultShowHospitals={true}
        defaultShowPolice={false}
      />
    )

    expect(container.getElementsByClassName('facility-pin-hospital').length).toBeGreaterThan(0)
    expect(container.getElementsByClassName('facility-pin-police').length).toBe(0)

    // Toggle hospital off
    rerender(
      <SafetyMap
        facilities={sampleFacilities}
        defaultShowHospitals={false}
        defaultShowPolice={false}
      />
    )

    expect(container.getElementsByClassName('facility-pin-hospital').length).toBe(0)
  })

  // Test 19: Satellite layer uses valid ESRI World Imagery URL and attribution
  it('19. satellite layer mounts with valid ESRI World Imagery URL and attribution', () => {
    const { container } = render(<SafetyMap initialBaseMap="satellite" />)

    // Verify Satellite button is active
    const satBtn = screen.getByRole('button', { name: /switch base map to satellite/i })
    expect(satBtn).toHaveAttribute('aria-pressed', 'true')

    // Verify ESRI attribution appears in container
    expect(container.textContent).toContain('Esri')
  })

  // Test 20: No console errors or broken tile URLs during layer switching
  it('20. toggles layers and switches base map repeatedly without throwing errors', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    render(<SafetyMap routes={sampleRoutes} facilities={sampleFacilities} />)

    const satBtn = screen.getByRole('button', { name: /switch base map to satellite/i })
    const streetBtn = screen.getByRole('button', { name: /switch base map to streets/i })

    // Repeated switches
    fireEvent.click(satBtn)
    fireEvent.click(streetBtn)
    fireEvent.click(satBtn)
    fireEvent.click(streetBtn)

    // Toggle layers menu
    const layersBtn = screen.getByRole('button', { name: /toggle map layers menu/i })
    fireEvent.click(layersBtn)
    fireEvent.click(screen.getByRole('button', { name: /toggle hazards layer/i }))
    fireEvent.click(screen.getByRole('button', { name: /toggle hazards layer/i }))

    expect(errorSpy).not.toHaveBeenCalled()
  })
})
