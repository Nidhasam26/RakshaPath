# RakshaPath Frontend-to-Backend Connection Guide

This guide documents the integration between the **RakshaPath Frontend** (`frontend/web` and `frontend/mobile`) and the **FastAPI Backend** (`http://127.0.0.1:8000`).

---

## 1. Base URL Configuration

### Web (`frontend/web`)
Configured via Vite environment variables in `frontend/web/.env`:
```env
VITE_API_BASE_URL=http://127.0.0.1:8000
VITE_USE_MOCK=false
```
Defaults to `http://127.0.0.1:8000` if omitted.

### Mobile (`frontend/mobile`)
Configured in `frontend/mobile/lib/core/config.dart`:
```dart
class AppConfig {
  static const bool useMock = false; // Set to true to switch back to mock repositories
  static const String? customBaseUrl = null; // Set to 'http://<YOUR_LAN_IP>:8000' for physical phones
  ...
}
```
Platform resolution logic:
- **Android Emulator**: `http://10.0.2.2:8000` (automatically routes to host PC `127.0.0.1:8000`)
- **iOS Simulator / Desktop (macOS, Windows, Linux)**: `http://127.0.0.1:8000`
- **Physical Phone**: Set `AppConfig.customBaseUrl = 'http://<YOUR_PC_LAN_IP>:8000'` (e.g. `http://192.168.1.15:8000`). Ensure PC firewall allows inbound connections on port 8000.

---

## 2. Switching Between Real API and Mock Data (`USE_MOCK`)

Both frontend applications support seamless switching between real backend APIs and offline mock data without modifying any screen or component logic:

- **Web**:
  1. Open `frontend/web/.env`
  2. Change `VITE_USE_MOCK=false` to `VITE_USE_MOCK=true`
  3. Restart or reload the Vite dev server
- **Mobile**:
  1. Open `frontend/mobile/lib/core/config.dart`
  2. Change `static const bool useMock = false;` to `static const bool useMock = true;`
  3. Hot reload or restart the Flutter app

---

## 3. Running Backend + Web + Mobile Together

### Step 1: Start the FastAPI Backend
Ensure PostgreSQL + PostGIS (or Neon DB) is running and your `.env` is set up:
```powershell
cd backend
.venv\Scripts\Activate.ps1
# Run migrations (automatically applied on startup as well)
alembic upgrade head
# Start server binding to all interfaces (required for mobile/emulator access)
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```
API Documentation will be accessible at: `http://127.0.0.1:8000/docs`

### Step 2: Start the Web Dashboard
```powershell
cd frontend/web
npm install
npm run dev
```
Open `http://localhost:5173` in your browser.

### Step 3: Start the Flutter Mobile App
```powershell
cd frontend/mobile
flutter pub get
# Run on connected device or emulator
flutter run
```

---

## 4. End-to-End Testing of Connected Features

### 1. Authentication
- **Endpoints**: `POST /auth/register`, `POST /auth/login`, `POST /auth/forgot-password`, `GET /auth/me`, `PUT /auth/me`
- **Web**:
  - Go to `http://localhost:5173/register` and create an account.
  - Test login with valid credentials -> successfully stores JWT in memory & sessionStorage and redirects to dashboard.
  - Test profile update in settings -> persists changes to backend via `PUT /auth/me`.
  - On 401 Unauthorized, the token is automatically wiped and the user is redirected to the sign-in screen.
- **Mobile**:
  - Sign in or sign up via `welcome_screen.dart` / `sign_in_screen.dart`.
  - Credentials are exchanged for access tokens and saved securely.
  - `auth_state.dart` notifies the application of authenticated session state.

### 2. Emergency Contacts
- **Endpoints**: `GET /contacts`, `POST /contacts`, `DELETE /contacts/{id}`
- **Web**:
  - Navigate to Contacts page.
  - Add contact with name, phone, and relationship -> calls `POST /contacts`.
  - Refresh the page -> contacts reload from the database via `GET /contacts`.
  - Delete a contact -> calls `DELETE /contacts/{id}`.
- **Mobile**:
  - Navigate to Contacts tab (`contacts_screen.dart`).
  - Open `add_contact_sheet.dart` to add a new contact.
  - Contacts are mapped between mobile `type` (`family`/`police`) and backend `relationship` field.

### 3. Hazards on Map
- **Endpoints**: `GET /hazards` (supports `min_lat`, `min_lng`, `max_lat`, `max_lng`, `hazard_type`, `severity`, `active_only`)
- **Web**:
  - Navigate to Live Map (`LiveMap.jsx`).
  - Map viewport triggers `fetchRemoteHazards(bbox)` with current bounding box.
  - Backend GeoJSON coordinates `[lng, lat]` are flipped to leaflet format `[lat, lng]`.
  - Severity integers (1-4) map to badge labels (`Low`, `Medium`, `High`, `Critical`).
- **Mobile**:
  - Navigate to `map_screen.dart`.
  - Hazards are queried via `ApiHazardRepository` with bounding box filtering.
  - Local caching via `LocalCacheService` ensures pins display even in spotty network conditions.

### 4. Routes & Safety Scoring
- **Endpoints**: `POST /route`
- **Web & Mobile**:
  - Search for a destination between origin and destination coordinates.
  - Backend requests OpenRouteService alternatives and scores each route based on PostGIS ST_DWithin spatial queries against active hazards.
  - Frontend receives route geometry, estimated safety score (0.0 - 10.0), safety reasons, and recommended route flag.
  - Safety score is rendered on the UI badges.

### 5. Trips & Tracking
- **Endpoints**:
  - Start: `POST /trips`
  - Location ping: `POST /trips/{id}/locations`
  - Pause: `POST /trips/{id}/pause`
  - Resume: `POST /trips/{id}/resume`
  - End: `POST /trips/{id}/end`
  - Share link: `POST /trips/{id}/share`
  - Revoke share: `DELETE /trips/{id}/share`
  - Public shared tracking: `GET /shared/{token}`
- **Web & Mobile**:
  - Starting a trip creates an active trip record in PostgreSQL.
  - Periodic location updates detect off-route deviations (>200m) and stale pings (>180s).
  - Share link generates a cryptographically secure token hashed in the database.
  - Unauthenticated recipients can view `GET /shared/{token}` with sanitized progress and coordinates.

### 6. Notifications
- **Endpoints**: `GET /notifications`, `POST /notifications/{id}/read`, `POST /notifications/read-all`, `GET/PUT /notifications/preferences`, `POST /notifications/device-token`
- **Web**:
  - Open Notifications center (`Notifications.jsx`).
  - View trip notices and hazard warnings.
  - Mark single notification or all notifications as read.
  - Update SMS/Push/Email preferences in notification settings.

---

## 5. Known Gaps (Features Remaining on Mock Data)

The following backend endpoints are not yet implemented in FastAPI; per architecture specifications, their frontend services gracefully remain on mock implementations:

1. **Emergency SOS (`/sos`)**:
   - Backend does not yet have an active SOS trigger endpoint or offline SMS fallback gateway.
   - Mobile continues using `MockSosRepository` (`sos_repository.dart`).
   - Web continues using mock SOS state.
2. **Police Incident Dashboard & Real-Time WebSocket (`/ws/police`)**:
   - Backend does not yet provide live WebSocket feeds for dispatched units or incident maps.
   - Police Dashboard remains on simulated incident feed.
3. **Nearby Safe Places (`/places/nearby`)**:
   - Backend does not yet provide nearby hospitals/police stations query endpoints.
   - Web Safe Places tab uses mock amenities.
