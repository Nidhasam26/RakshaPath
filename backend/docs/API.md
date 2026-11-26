# RakshaPath Backend API Documentation

Base URL: `http://localhost:8000`  
Interactive OpenAPI UI: `http://localhost:8000/docs`

---

## System Endpoints

### 1. Root & Health Check
- `GET /`: Basic system status.
- `GET /health`: Comprehensive health check validating Database, PostGIS version, and Redis.

---

## Authentication & User Profile (`/auth`, `/me`)

### 1. Register User
`POST /auth/register` (also accepts `POST /register`)

**Request Body:**
```json
{
  "name": "Aarav Patel",
  "email": "aarav@example.com",
  "phone": "+919876543210",
  "password": "securepassword123"
}
```
*At least one of `email` or `phone` is required.*  
*Note: The `role` field is ignored for public registrations and always defaults to `"user"`. To grant the `"admin"` role, configure the email in `ADMIN_EMAILS` inside `backend/.env` or promote the account via CLI: `python -m app.scripts.make_admin <email>`.*

**Response (201 Created):**
```json
{
  "access_token": "eyJhbGciOiJIUzI1NiIsIn...",
  "token_type": "bearer",
  "user": {
    "id": "c1387d7b-967f-43fb-bd51-7871b933d325",
    "name": "Aarav Patel",
    "email": "aarav@example.com",
    "phone": "+919876543210",
    "role": "user",
    "push_token": null,
    "created_at": "2026-11-17T18:40:00Z"
  }
}
```

### 2. Login
`POST /auth/login` (also accepts `POST /login`)

**Request Body:**
```json
{
  "email": "aarav@example.com",
  "password": "securepassword123"
}
```
*(Or specify `"phone"` or `"identifier"`)*

**Response (200 OK):**
```json
{
  "access_token": "eyJhbGciOiJIUzI1NiIsIn...",
  "token_type": "bearer",
  "user": { ... }
}
```

### 3. Forgot Password
`POST /auth/forgot-password`

**Request Body:**
```json
{
  "email": "aarav@example.com"
}
```

**Response (200 OK):**
```json
{
  "message": "If an account matches that identifier, password reset instructions have been issued.",
  "reset_token": "..."
}
```

### 4. Reset Password
`POST /auth/reset-password`

**Request Body:**
```json
{
  "reset_token": "...",
  "new_password": "brandnewpassword123"
}
```

**Response (200 OK):**
```json
{
  "message": "Password successfully reset. You may now log in with your new password."
}
```

### 5. Get Current User Profile
`GET /me` (also accepts `GET /auth/me`)

**Headers:**
`Authorization: Bearer <access_token>`

**Response (200 OK):**
```json
{
  "id": "c1387d7b-967f-43fb-bd51-7871b933d325",
  "name": "Aarav Patel",
  "email": "aarav@example.com",
  "phone": "+919876543210",
  "role": "user",
  "push_token": null,
  "created_at": "2026-11-17T18:40:00Z"
}
```

### 6. Update Current User Profile
`PUT /me` (also accepts `PUT /auth/me`)

**Headers:**
`Authorization: Bearer <access_token>`

**Request Body (Partial updates supported):**
```json
{
  "name": "Aarav P.",
  "push_token": "fcm_token_sample_123"
}
```

**Response (200 OK):**
Returns updated `UserResponse`.

---

## Emergency Contacts (`/contacts`)

Manage personal emergency contacts (family members, police stations) scoped to the authenticated user.

### 1. List Contacts
`GET /contacts`

**Headers:**
`Authorization: Bearer <access_token>`

**Response (200 OK):**
```json
[
  {
    "id": "e6a0907a-225e-4bb2-b52b-10f8adfbdb06",
    "user_id": "c1387d7b-967f-43fb-bd51-7871b933d325",
    "name": "Emergency Mom",
    "phone": "+919876543210",
    "type": "family",
    "created_at": "2026-11-22T00:15:00Z"
  }
]
```

### 2. Create Contact
`POST /contacts`

**Headers:**
`Authorization: Bearer <access_token>`

**Request Body:**
```json
{
  "name": "Koramangala Police Station",
  "phone": "+918022942542",
  "type": "police",
  "relationship": "Local Precinct"
}
```
*`type` must be either `"family"` or `"police"`. `relationship` (optional) stores granular relationships such as `"Sister"`, `"Doctor"`, `"Friend"`, `"Parent"` without silently converting them.*

**Response (201 Created):** Returns created `ContactResponse`.

### 3. Get Contact Detail
`GET /contacts/{contact_id}`

**Headers:**
`Authorization: Bearer <access_token>`

**Response (200 OK):** Returns single `ContactResponse`. (Returns 404 if not found or belongs to another user).

### 4. Update Contact
`PUT /contacts/{contact_id}`

**Headers:**
`Authorization: Bearer <access_token>`

**Request Body (Partial):**
```json
{
  "name": "Mother (Direct Line)",
  "phone": "+919876543299"
}
```

**Response (200 OK):** Returns updated `ContactResponse`.

### 5. Delete Contact
`DELETE /contacts/{contact_id}`

**Headers:**
`Authorization: Bearer <access_token>`

**Response (204 No Content)**

---

## Hazards & Alerts (`/hazards`)

Query active road hazards, water logging, fallen trees, and traffic incidents.

### 1. List & Filter Active Hazards
`GET /hazards`

**Query Parameters:**
- `bbox` (optional): Bounding box in format `min_lon,min_lat,max_lon,max_lat` (e.g. `77.58,12.90,77.65,12.98`)
- `type` (optional): Filter by type (e.g. `water_logging`, `flood`, `fallen_tree`, `accident`, `traffic_congestion`)
- `severity` (optional): Exact severity level `1` to `4` (1=Minor, 2=Moderate, 3=Major, 4=Closure/Extreme)
- `min_severity` (optional): Minimum severity level `1` to `4`

**Response (200 OK):**
```json
[
  {
    "id": "tomtom-TTI-031f6e71-1a79-42d9-8470-326293a88244",
    "type": "traffic_congestion",
    "severity": 3,
    "confidence": 0.9,
    "source": "tomtom",
    "description": "Stationary traffic on Outer Ring Road",
    "geometry": {
      "type": "Point",
      "coordinates": [77.6389, 12.9180]
    },
    "created_at": "2026-11-21T18:00:00Z",
    "expires_at": "2026-11-21T21:00:00Z",
    "archived_at": null
  }
]
```

### 2. Get Single Hazard
`GET /hazards/{hazard_id}`

**Response (200 OK):** Returns full `HazardResponse`. (Returns 404 if not found).

---

## Safe Routing (`/route`)

Evaluate alternative travel routes between origin and destination, detect real-time hazards along each route with PostGIS, and compute an estimated 0-10 safety rating.

### 1. Compute Safe Routes
`POST /route`

**Request Body:**
```json
{
  "origin": {
    "lat": 12.9716,
    "lon": 77.5946
  },
  "destination": {
    "lat": 12.9352,
    "lon": 77.6245
  },
  "alternatives": 3
}
```

**Response (200 OK):**
```json
{
  "status": "success",
  "origin": {"lat": 12.9716, "lon": 77.5946},
  "destination": {"lat": 12.9352, "lon": 77.6245},
  "recommended_route_index": 1,
  "routes": [
    {
      "route_index": 0,
      "distance_meters": 5420.0,
      "duration_seconds": 920.0,
      "geometry": {
        "type": "LineString",
        "coordinates": [[77.5946, 12.9716], [77.6100, 12.9500], [77.6245, 12.9352]]
      },
      "hazards": [
        {
          "id": "tomtom-12345",
          "type": "water_logging",
          "severity": 3,
          "confidence": 0.95,
          "description": "Water depth ~2ft near underpass",
          "source": "tomtom",
          "distance_to_route_meters": 45.2,
          "geometry": { "type": "Point", "coordinates": [77.6102, 12.9501] }
        }
      ],
      "hazards_count": 1,
      "safety_score": 7.9,
      "is_safety_score_estimate": true,
      "score_reasons": [
        "Detected 1 hazard(s) along route (1 major/extreme, 0 moderate/minor).",
        "Water logging (Severity 3/4, ~45m away): -2.1 pts",
        "Safety score is an estimate based on active real-time reports; condition changes may occur."
      ],
      "is_recommended": false
    },
    {
      "route_index": 1,
      "distance_meters": 5850.0,
      "duration_seconds": 980.0,
      "geometry": {
        "type": "LineString",
        "coordinates": [[77.5946, 12.9716], [77.5850, 12.9450], [77.6245, 12.9352]]
      },
      "hazards": [],
      "hazards_count": 0,
      "safety_score": 10.0,
      "is_safety_score_estimate": true,
      "score_reasons": [
        "No active hazards reported within 200m buffer.",
        "Base rating applied (caution advised on unmonitored local roads)."
      ],
      "is_recommended": true
    }
  ]
}
```

*Notes on Routing:*
- If `OPENROUTESERVICE_API_KEY` is not set or empty, returns HTTP 503 (`OpenRouteService is not configured`).
- Route hazard detection uses PostGIS `ST_DWithin` on the route LineString with a 200m buffer.
- Safety score is bounded between 0.0 and 10.0. Missing or unmonitored data never raises the score above baseline.

---

## Trips & Real-Time Navigation (`/trips`, `/shared`)

### 1. Start a Trip
`POST /trips`

**Headers:**
`Authorization: Bearer <access_token>`

**Request Body:**
```json
{
  "route": {
    "type": "LineString",
    "coordinates": [[77.6000, 12.9000], [77.6250, 12.9000], [77.6500, 12.9000]]
  },
  "destination": {
    "lat": 12.9000,
    "lng": 77.6500,
    "name": "Electronic City Phase 1"
  },
  "origin_lat": 12.9000,
  "origin_lng": 77.6000
}
```

**Response (201 Created):** Returns `TripResponse` with status `"active"`.

### 2. Location Updates & Automated Safety Checks
`POST /trips/{trip_id}/locations`

Streams driver GPS breadcrumbs. Automatically runs:
- **5 km Ahead Hazard Detection**: Warns of active hazards ahead along the route (triggered only when GPS timestamp is fresh within 2 min).
- **Route Deviation**: Flags `is_deviated = true` and logs notification if driver is >200 m from planned route.
- **Missed Update Notice**: If no update arrives for >180 s, generates a `"no update"` notice (**NOT an emergency**).

**Request Body:**
```json
{
  "lat": 12.9000,
  "lng": 77.6100,
  "speed_mps": 12.5,
  "recorded_at": "2026-11-22T09:30:00Z"
}
```

**Response (200 OK):**
```json
{
  "trip_id": "8bbbb9a9-3d02-4ec4-9dfb-b54199fcbdf7",
  "lat": 12.9000,
  "lng": 77.6100,
  "recorded_at": "2026-11-22T09:30:00Z",
  "is_deviated": false,
  "deviation_meters": 0.0,
  "hazards_ahead": [
    {
      "id": "tomtom-haz-123",
      "type": "water_logging",
      "severity": 3,
      "description": "Flooding underpass ahead",
      "distance_meters": 1850.0
    }
  ],
  "missed_update_notice": null
}
```

### 3. Pause & Resume Trip
- `POST /trips/{trip_id}/pause` &rarr; Sets status to `"paused"`.
- `POST /trips/{trip_id}/resume` &rarr; Sets status back to `"active"`.

### 4. End Trip
- `POST /trips/{trip_id}/end` &rarr; Marks status as `"completed"` and records `ended_at`.

### 5. Trip History & Details
- `GET /trips` (optional filter: `?status=active|paused|completed`)
- `GET /trips/{trip_id}`

### 6. Trip Sharing (Expiring Links)
- `POST /trips/{trip_id}/share?expires_in_hours=24`:
  Generates a cryptographically secure, expiring token. **Security note:** Raw tokens are returned to the client once and are NEVER stored in plaintext in the database. The database stores only a SHA-256 hash in the `trip_shares` table (`token_hash`). The redundant `share_token` and `share_expires_at` columns on `trips` were dropped in Migration 0006.
  ```json
  {
    "share_token": "aBcD1234_...",
    "share_url": "/shared/aBcD1234_...",
    "expires_at": "2026-11-23T09:30:00Z"
  }
  ```
- `DELETE /trips/{trip_id}/share` &rarr; Revokes the share link (`204 No Content`).

### 7. Public Shared Trip Telemetry
`GET /shared/{token}`

**No login required.** Computes the SHA-256 hash of the token, queries `trip_shares`, and returns strictly non-sensitive tracking telemetry:
```json
{
  "location": {
    "lat": 12.9000,
    "lng": 77.6100
  },
  "progress": 35.5,
  "status": "active",
  "last_updated": "2026-11-22T09:30:00Z"
}
```

---

## Testing & Database Isolation

To guarantee that the primary/production database is never polluted or modified during testing:
- `TEST_DATABASE_URL` must be configured in `backend/.env` (and documented in `.env.example`).
- Pytest enforces a strict safety check on startup: if `TEST_DATABASE_URL` is omitted, empty, or equals `DATABASE_URL`, tests will immediately refuse to run with an exit code of 1.
- All live test fixtures, spatial queries, and API client dependencies are automatically routed exclusively to `TEST_DATABASE_URL`.

---

## Logging & Secret Redaction

API keys (such as `TOMTOM_API_KEY`, `OPENROUTESERVICE_API_KEY`), tokens, and credentials in request URLs or third-party error traces are automatically redacted (`[REDACTED]`) before being emitted to console, application logs, or API error payloads.

---

## In-App Notifications & Preferences (`/notifications`)

### 1. List In-App Notifications
`GET /notifications` (optional filter: `?unread_only=true&limit=50`)

**Response (200 OK):**
```json
[
  {
    "id": "f5e92c2b-...",
    "user_id": "...",
    "trip_id": "...",
    "title": "Hazard Ahead Warning",
    "message": "Water logging reported ~1850m ahead on your route.",
    "type": "hazard_ahead",
    "is_read": false,
    "created_at": "2026-11-22T09:30:00Z"
  }
]
```

### 2. Mark Read / Unread
- `PATCH /notifications/{notification_id}/read` &rarr; `is_read: true`
- `PATCH /notifications/{notification_id}/unread` &rarr; `is_read: false`
- `POST /notifications/mark-all-read` &rarr; Marks all notifications read.

### 3. Notification Preferences
- `GET /notifications/preferences` &rarr; Returns current preferences.
- `PUT /notifications/preferences` &rarr; Update preferences:
  ```json
  {
    "hazard_alerts": true,
    "route_deviation_alerts": true,
    "missed_update_alerts": true,
    "push_enabled": true,
    "sms_enabled": false
  }
  ```

### 4. Register Device Push Token (FCM)
`POST /notifications/push-token`

**Request Body:**
```json
{
  "push_token": "fcm_device_token_string..."
}
```

**Response (200 OK):**
```json
{
  "status": "success",
  "push_token_saved": true,
  "fcm_service": "not configured",
  "message": "Push token registered successfully."
}
```
*Note: If Firebase credentials are missing on the backend, notifications are still safely persisted in the database and the response reports `"fcm_service": "not configured"`.*

---

## Emergency SOS (`/sos`)

### 1. Trigger SOS Alert
`POST /sos`

**Headers:**
`Authorization: Bearer <access_token>`  
`X-Idempotency-Key: <client_uuid_or_key>` *(optional: prevents duplicate SOS submissions)*

**Request Body:**
```json
{
  "lat": 12.9716,
  "lng": 77.5946,
  "note": "Immediate assistance required",
  "channel": "online",
  "idempotency_key": "c7a8b9d0-1234-5678-9abc-def012345678"
}
```
*Note: If `lat` and `lng` are omitted, the backend automatically uses the user's active trip's last known location. Duplicate submissions with matching `idempotency_key` return the existing alert without creating duplicate incidents or dispatch queues. Automatically creates a linked Police Incident and dispatches SMS alerts to all configured emergency contacts. If Twilio keys are not configured, status stays `queued` with `"failure_reason": "Twilio is not configured; SMS dispatch queued"`. Failed attempts are placed in `sos_retry_queue`.*

**Response (201 Created):**
```json
{
  "id": "e4b3c8f1-8201-49b8-a764-a957864f1dc0",
  "user_id": "c1387d7b-967f-43fb-bd51-7871b933d325",
  "trip_id": "8bbbb9a9-3d02-4ec4-9dfb-b54199fcbdf7",
  "lat": 12.9716,
  "lng": 77.5946,
  "channel": "online",
  "status": "sent",
  "failure_reason": null,
  "twilio_message_sid": "SM9a8b7c6d5e4f3a2b1c",
  "contacts_notified_count": 2,
  "idempotency_key": "c7a8b9d0-1234-5678-9abc-def012345678",
  "created_at": "2026-11-24T18:15:00Z",
  "cancelled_at": null,
  "closed_at": null,
  "note": "Immediate assistance required",
  "police_incident_id": "f5a2b3c4-d5e6-4f7a-8b9c-0d1e2f3a4b5c",
  "police_incident_number": "POL-SOS-20261124-A1B2C3"
}
```

### 2. Cancel SOS Alert
`POST /sos/{id}/cancel`

**Headers:**
`Authorization: Bearer <access_token>`

**Request Body (Optional):**
```json
{
  "reason": "Accidental false alarm"
}
```
*Marks alert as `cancelled`, records `cancelled_at`, and resolves the linked police incident.*

### 3. SOS History & Detail
- `GET /sos`: Returns logged-in user's SOS alert history, newest first.
- `GET /sos/{id}`: Returns details of a specific SOS alert.

### 4. Twilio Status Callback
`POST /sos/twilio-callback`

*Accepts Twilio webhook status updates (JSON or URL-encoded form): updates alert status honestly to `sent`, `delivery_confirmed`, or `failed` based on `MessageStatus`.*

---

## Police Dashboard (`/police`, `/ws/police`)

All `/police` REST endpoints and `/ws/police` WebSocket connections are role-protected (require `role: "operator"` or `role: "admin"`).

### 1. List Incidents
`GET /police/incidents?status=new|acknowledged|dispatched|resolved&severity=low|medium|high|critical&limit=50&offset=0`

**Headers:**
`Authorization: Bearer <operator_token>`

**Response (200 OK):**
```json
[
  {
    "id": "f5a2b3c4-d5e6-4f7a-8b9c-0d1e2f3a4b5c",
    "sos_id": "e4b3c8f1-8201-49b8-a764-a957864f1dc0",
    "user_id": "c1387d7b-967f-43fb-bd51-7871b933d325",
    "trip_id": "8bbbb9a9-3d02-4ec4-9dfb-b54199fcbdf7",
    "incident_number": "POL-SOS-20261124-A1B2C3",
    "lat": 12.9716,
    "lng": 77.5946,
    "severity": "critical",
    "status": "new",
    "description": "EMERGENCY SOS: User Aarav Patel triggered panic distress alert...",
    "simulated": true,
    "dispatched_unit": null,
    "dispatched_at": null,
    "resolved_at": null,
    "created_at": "2026-11-24T18:15:00Z",
    "updated_at": "2026-11-24T18:15:00Z"
  }
]
```
*Note: All incidents currently include `"simulated": true` as no real police dispatch integration is configured.*

### 2. Incident Detail
`GET /police/incidents/{id}`

### 3. Update Incident Status
`PATCH /police/incidents/{id}/status`

**Request Body:**
```json
{
  "status": "dispatched",
  "dispatched_unit": "PCR-Unit-4"
}
```
*Transitions: `new` &rarr; `acknowledged` &rarr; `dispatched` (sets `dispatched_at`) &rarr; `resolved` (sets `resolved_at`). State changes are broadcast live to all connected WebSocket operators.*

### 4. Police Dispatch Analytics
`GET /police/analytics`

**Response (200 OK):**
```json
{
  "total_incidents": 24,
  "active_incidents": 5,
  "resolved_incidents": 19,
  "by_severity": { "low": 2, "medium": 6, "high": 9, "critical": 7 },
  "by_status": { "new": 2, "acknowledged": 1, "dispatched": 2, "resolved": 19 },
  "average_response_time_minutes": 6.8
}
```

### 5. Police WebSocket Stream
`WebSocket /ws/police?token=<operator_token>`

Pushes live JSON events for new incidents and status updates:
- `{"event": "incident_created", "data": { ... }}`
- `{"event": "incident_updated", "data": { ... }}`

Send `"ping"` to receive `"pong"`. Connections lacking an `operator` or `admin` token are closed immediately with WebSocket code `1008` (Policy Violation).

---

## Nearby Safe Places (`/places`)

### 1. Discover Nearby Places
`GET /places/nearby?lat=12.9716&lng=77.5946&type=hospital|police|pharmacy&radius=3000`

Uses OpenStreetMap Overpass API to discover nearby verified safe places:
- `lat`, `lng`: Required location coordinates.
- `type`: Amenity category (`hospital`, `police`, or `pharmacy`).
- `radius`: Proximity distance in meters (100 to 10000, default 3000).

**Caching:** Responses are cached for 1 hour in Redis (if configured) or in-memory.  
**Honesty rule:** Places are marked `"is_open": true` ONLY if the source explicitly confirms 24/7 or active open hours; otherwise `"is_open": null` (unverified). Returns HTTP 503 if the OpenStreetMap Overpass service is temporarily unreachable.

**Response (200 OK):**
```json
{
  "places": [
    {
      "id": "osm-node-1001",
      "name": "Apollo City Hospital",
      "type": "hospital",
      "lat": 12.9720,
      "lng": 77.5950,
      "distance_meters": 61.2,
      "address": "MG Road, Bengaluru",
      "phone": "+918012345678",
      "opening_hours": "24/7",
      "is_open": true
    },
    {
      "id": "osm-way-2002",
      "name": "KIMS Medical Care",
      "type": "hospital",
      "lat": 12.9780,
      "lng": 77.6000,
      "distance_meters": 920.4,
      "address": "Residency Road",
      "phone": null,
      "opening_hours": "Mo-Fr 08:00-20:00",
      "is_open": null
    }
  ],
  "count": 2,
  "source": "openstreetmap_overpass",
  "cached": false
}
```

---

## Admin Endpoints & Utilities (`/admin`)

### 1. Trigger Immediate Hazard Ingestion
`POST /admin/ingest`

**Headers:**
`Authorization: Bearer <admin_access_token>` (Requires user `role: "admin"`)

**Response (200 OK):**
```json
{
  "status": "completed",
  "sources_processed": ["tomtom", "open_meteo"],
  "hazards_ingested": 320,
  "hazards_archived": 5,
  "counts": {
    "tomtom": {
      "fetched": 360,
      "saved": 320,
      "skipped": 40,
      "status": "success",
      "error": null
    },
    "open_meteo": {
      "fetched": 1,
      "saved": 1,
      "skipped": 0,
      "status": "success",
      "error": null
    }
  },
  "logs": [ ... ]
}
```

### 2. Admin Promotion CLI
To promote an existing registered user to `admin` via terminal:
```bash
python -m app.scripts.make_admin <user_email>
```
To list all admin users:
```bash
python -m app.scripts.make_admin --list
```
Or specify trusted admin emails in `backend/.env`:
```env
ADMIN_EMAILS=admin@rakshapath.org,lead@rakshapath.org
```
Users registering with matching emails automatically receive `role: "admin"`.

