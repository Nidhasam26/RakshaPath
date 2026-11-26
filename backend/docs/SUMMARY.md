# RakshaPath Backend Architecture & Integration Summary

---

## 1. Endpoints Directory

### System Endpoints
| Method | Path | Purpose |
|---|---|---|
| `GET` | `/` | Root status endpoint reporting service name, online status, and version |
| `GET` | `/health` | Health check verifying PostgreSQL database, PostGIS version, and Redis status |

### Authentication & Profile (`/auth`, `/me`)
| Method | Path | Purpose |
|---|---|---|
| `POST` | `/auth/register` | Register new user account (role defaults to `user`; trusted admin emails get `admin`) |
| `POST` | `/auth/login` | Authenticate with email/phone & password to obtain JWT access token |
| `GET` | `/auth/me` | Fetch authenticated user profile |
| `PUT` | `/auth/me` | Update authenticated user name, phone, or push notification token |
| `POST` | `/auth/forgot-password` | Request high-entropy password reset token |
| `POST` | `/auth/reset-password` | Reset password using a valid, unexpired reset token |

### Emergency Contacts (`/contacts`)
| Method | Path | Purpose |
|---|---|---|
| `GET` | `/contacts` | List emergency contacts scoped to authenticated user |
| `POST` | `/contacts` | Add new emergency contact (type: `family` or `police`) |
| `GET` | `/contacts/{id}` | Retrieve specific contact details |
| `PUT` | `/contacts/{id}` | Update existing contact details |
| `DELETE` | `/contacts/{id}` | Remove an emergency contact |

### Hazards (`/hazards`)
| Method | Path | Purpose |
|---|---|---|
| `GET` | `/hazards` | Query active hazards filtered by bounding box (`bbox`), `type`, and `severity` |
| `GET` | `/hazards/{id}` | Retrieve details of a specific hazard by ID |
| `GET` | `/hazards/sources/log` | View audit log of connector ingestion runs |

### Route Safety Engine (`/route`)
| Method | Path | Purpose |
|---|---|---|
| `POST` | `/route` | Calculate driving routes via OpenRouteService, evaluate PostGIS spatial buffer hazards, and return safety scores (0–10) with explanations |

### Trips & Live Tracking (`/trips`, `/shared`, `/ws/user`, `/ws/shared`)
| Method | Path | Purpose |
|---|---|---|
| `POST` | `/trips` | Start an active trip with planned route LineString and destination |
| `POST` | `/trips/{id}/locations` | Stream GPS breadcrumbs, detect route deviation (>200m), missed updates (>180s), and warn of hazards ~5km ahead. Handles out-of-order GPS updates gracefully. |
| `POST` | `/trips/{id}/pause` | Pause an active trip (broadcasts live state change) |
| `POST` | `/trips/{id}/resume` | Resume a paused trip (broadcasts live state change) |
| `POST` | `/trips/{id}/end` | Mark trip as completed (broadcasts live state change) |
| `GET` | `/trips` | View trip history for authenticated user |
| `GET` | `/trips/{id}` | Retrieve specific trip details |
| `POST` | `/trips/{id}/share` | Generate private, expiring tracking token (stored as SHA-256 hash in `trip_shares`) |
| `DELETE` | `/trips/{id}/share` | Revoke active tracking share link |
| `GET` | `/shared/{token}` | Public tracking endpoint returning non-sensitive live location & progress (no auth required) |
| `WS` | `/ws/shared/{token}` | Real-time WebSocket channel for Family tracking a shared trip live via sharing token |
| `WS` | `/ws/user` / `/ws/traveller` | Authenticated real-time WebSocket channel for Travellers receiving live trip alerts, notifications, and SOS updates |

### Emergency SOS (`/sos`)
| Method | Path | Purpose |
|---|---|---|
| `POST` | `/sos` | Trigger panic SOS alert with idempotency key (`X-Idempotency-Key`), link active trip, notify contacts via Twilio, broadcast to Police/Family/Traveller channels |
| `POST` | `/sos/{id}/cancel` | Cancel active SOS alert, resolve linked police incident, and broadcast cancellation |
| `GET` | `/sos` | Retrieve user SOS distress history |
| `GET` | `/sos/{id}` | Get specific SOS alert details |
| `POST` | `/sos/twilio-callback` | Twilio status webhook updating delivery progress honestly |

### Police Dashboard (`/police`, `/ws/police`)
| Method | Path | Purpose |
|---|---|---|
| `GET` | `/police/incidents` | List incidents filtered by `status` and `severity` (Operator/Admin only) |
| `GET` | `/police/incidents/{id}` | View detailed incident dossier (Operator/Admin only) |
| `POST` | `/police/incidents/{id}/acknowledge` | Acknowledge incident with operator name and timestamp |
| `POST` | `/police/incidents/{id}/assign` | Assign incident to officer/unit and transition status to `in_progress` |
| `PATCH` | `/police/incidents/{id}/status` | Update incident status (`new`, `acknowledged`, `in_progress`, `dispatched`, `resolved`) |
| `GET` | `/police/analytics` | View dispatch metrics, severity distributions, and average response times |
| `WS` | `/ws/police?token={jwt}` | Real-time WebSocket pushing live incident creations and status transitions with heartbeats and token expiry enforcement |

### Nearby Safe Places (`/places`)
| Method | Path | Purpose |
|---|---|---|
| `GET` | `/places/nearby` | Discover nearby hospitals, police stations, and pharmacies via OpenStreetMap Overpass with caching |

### Notifications (`/notifications`)
| Method | Path | Purpose |
|---|---|---|
| `GET` | `/notifications` | List user in-app notifications |
| `POST` | `/notifications/{id}/read` | Mark notification as read |
| `POST` | `/notifications/read-all` | Mark all notifications as read |
| `GET` | `/notifications/preferences` | Get user notification preferences |
| `PUT` | `/notifications/preferences` | Update notification preferences |
| `POST` | `/notifications/push-token` | Register mobile FCM device push token |

### Admin Endpoints (`/admin`)
| Method | Path | Purpose |
|---|---|---|
| `POST` | `/admin/ingest` | Trigger immediate live hazard ingestion across connectors using a clean dedicated session |

---

## 2. Alembic Migrations

| Migration File | Tables & Columns Added / Modified |
|---|---|
| `0001_initial_schema.py` | Created core tables: `users`, `contacts`, `hazards`, `hazard_sources_log`, `trips`, `trip_locations`, `sos_alerts`, `notifications_sent`, `operators`, `segment_risks`. |
| `0002_user_auth.py` | Added `users.reset_token` and `users.reset_token_expires_at` for self-service password reset flows. |
| `0003_widen_hazard_id.py` | Widened `hazards.id` from `VARCHAR(64)` to `VARCHAR(128)` to prevent string truncation on long external TomTom incident IDs. |
| `0004_trips_notifications.py` | Added trip telemetry columns (`destination_lat`, `destination_lng`, `destination_name`, `last_known_location`, `is_deviated`, `deviation_meters`, `last_updated_at`), spatial point `location` in `trip_locations`, and created `notifications` and `notification_preferences` tables. |
| `0005_trip_shares_and_spatial.py` | Created `trip_shares` table (`id`, `trip_id`, `token_hash`, `expires_at`, `is_revoked`, `created_at`) with indexes on `token_hash` and `trip_id`. |
| `0006_drop_trip_share_token.py` | Dropped duplicate plaintext `share_token` and `share_expires_at` columns from `trips` to enforce that raw tokens are never stored in the database. |
| `0007_sos_and_police_incidents.py` | Expanded `sos_alerts.status` check constraint (`prepared`, `queued`, `sent`, `delivery_confirmed`, `failed`, `cancelled`), added `failure_reason`, `twilio_message_sid`, `contacts_notified_count`, `cancelled_at`. Created `sos_retry_queue` and `police_incidents` tables. |
| `0008_phase_c_realtime_and_police.py` | Added `sos_alerts.idempotency_key` with index. Updated `police_incidents.status` constraint to include `in_progress`, added `assigned_officer`, `assigned_at`, `acknowledged_at`, and `acknowledged_by`. Added granular `contacts.relationship`. |

---

## 3. Environment Variables

### Required Variables
| Variable | Description | Example / Notes |
|---|---|---|
| `DATABASE_URL` | PostgreSQL connection string with PostGIS enabled | `postgresql://user:pass@ep-xyz.neon.tech/neondb?sslmode=require` |
| `TEST_DATABASE_URL` | Dedicated test database (**MUST be separate from `DATABASE_URL`**) | `postgresql://user:pass@ep-xyz.neon.tech/rakshapath_test?sslmode=require` |
| `JWT_SECRET` | Secret key for signing authentication tokens (min 32 chars) | `your-secure-jwt-random-string-at-least-32-chars` |

### Optional Variables (Gracefully degraded when unconfigured)
| Variable | Description | Default / Fallback Behavior |
|---|---|---|
| `CORS_ORIGINS` | Allowed CORS origins (comma-separated or JSON list) | Defaults to `http://localhost:5173,http://localhost:3000,http://10.0.2.2:8000` |
| `ADMIN_EMAILS` | Comma-separated list of emails granted `admin` on register | Defaults to empty |
| `REDIS_URL` | Redis instance for caching and pubsub | If omitted, in-memory caching is used; health reports `not_configured` |
| `TOMTOM_API_KEY` | API key for TomTom traffic incidents ingestion | If omitted, TomTom ingestion is skipped |
| `OPENROUTESERVICE_API_KEY` | API key for OpenRouteService directions | If omitted, `POST /route` returns HTTP 503 "not configured" |
| `TWILIO_ACCOUNT_SID` | Twilio Account SID for SMS delivery | If omitted, SOS alerts queue honestly with reason "not configured" |
| `TWILIO_AUTH_TOKEN` | Twilio Auth Token | Required if `TWILIO_ACCOUNT_SID` is set |
| `TWILIO_PHONE_NUMBER` | Twilio registered sender phone number | Required if `TWILIO_ACCOUNT_SID` is set |
| `FIREBASE_CREDENTIALS_PATH` | Path to Google Service Account JSON | If omitted, push token is saved and reports "not configured" |

---

## 4. How to Run the Backend & Tests

### Start the Backend Server
```powershell
cd backend
.venv\Scripts\Activate.ps1
# Migrations are automatically applied on startup by init_db()
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```
Interactive Swagger API documentation: `http://localhost:8000/docs`

### Run the Test Suite
Tests strictly verify that `TEST_DATABASE_URL` is set and distinct from `DATABASE_URL` before running:
```powershell
cd backend
.venv\Scripts\python.exe -m pytest -v
```

---

## 5. Implementation Status & Known Gaps

### Finished Features
- **Authentication**: Email/phone registration, JWT login, profile view/update, forgot/reset password.
- **Role-Based Access Control**: `user`, `operator`, `admin` roles enforced across endpoints and WebSockets.
- **Emergency Contacts**: Full CRUD with contact type classification (`family`, `police`).
- **Hazard Ingestion & Deduplication**: Live TomTom incident feed + Open-Meteo severe weather risk analysis, spatial deduplication within 50m, automated expiry archival, secret redaction, and isolated fresh DB sessions per run.
- **Route Safety Scoring**: OpenRouteService alternatives with PostGIS `ST_DWithin` hazard buffer evaluation and explainable 0–10 score estimates.
- **Trips & Navigation**: Live breadcrumb streaming, off-route deviation (>200m), missed update alerts (>180s), 5km hazard proximity warnings, pause/resume/end lifecycle.
- **Secure Trip Sharing**: Cryptographic expiring links stored as SHA-256 hashes with public unauthenticated live view.
- **Emergency SOS**: Multi-channel panic alerts, active trip location linking, contact notification, honest Twilio delivery tracking, status callback webhook, and automatic police incident dispatch.
- **Police Dashboard**: Full incident CRUD, workflow state machine (`new` &rarr; `acknowledged` &rarr; `dispatched` &rarr; `resolved`), aggregate metrics, and real-time authenticated WebSocket stream (`/ws/police`).
- **Nearby Safe Places**: Live OpenStreetMap Overpass discovery for hospitals, police stations, and pharmacies with Redis/in-memory caching and strict honest open verification.
- **Notifications**: In-app notifications list, mark read/all-read, preference toggles, and device push token registration.

### Known Gaps
- **Real Police CAD Integration**: Police incidents currently operate in simulation mode (`"simulated": true`) pending integration with government emergency CAD systems.
- **Hardware Cellular/Offline SMS Fallback**: Webhook-based SMS gateway is integrated via Twilio; physical hardware GSM module fallback requires on-device SIM execution.

---

## 6. What to Build Next (Frontend Connection)

1. **Connect Mobile SOS Button**: Switch `MockSosRepository` in `frontend/mobile/lib/data/repositories/sos_repository.dart` to `ApiSosRepository` calling `POST /sos` and `POST /sos/{id}/cancel`.
2. **Connect Web Police Dashboard**: Wire `frontend/web/src/pages/PoliceDashboard.jsx` to `GET /police/incidents`, `PATCH /police/incidents/{id}/status`, and connect the live WebSocket to `/ws/police?token={jwt}`.
3. **Connect Web Safe Places**: Wire `frontend/web/src/pages/SafePlaces.jsx` to `GET /places/nearby?lat=...&lng=...&type=...`.
