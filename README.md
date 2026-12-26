# GoldenGap AI — Emergency Response Coordination Platform
**Team GoldenLink** (Mahima Kukadiya, Aryan Parikh) — CSPIT, CHARUSAT

> **SIMULATION & DEMO NOTICE:** GoldenGap AI is a hackathon proof-of-concept using fictional sample hospitals (`DEMO DATA`), fictional sample user profiles, and simulated telecom/GPS tracking. It supplements India's official emergency services (**112 / 108**) and is **not** integrated with government dispatch.

---

## 1. Theme and problem
**Theme 3: Emergency care that saves crash victims.**
After a road crash, victims or panicked witnesses must call 112/108, describe an unfamiliar highway or rural location, identify a trauma-capable hospital, and inform family under stress. Critical details are lost between steps, duplicate witness reports overwhelm dispatchers, and an SOS alert being sent is easily mistaken for help actually being accepted.

## 2. Solution overview
GoldenGap AI provides two synchronised interfaces backed by a **Node.js + Express + SQLite** coordination server:
1. **Mobile SOS Application (`mobile/` — React Native / Expo SDK 58 + `client/` Web Mobile view):**
   - **Screen A (Registration):** Full name, optional blood group, emergency contact name, relationship, 10-digit phone number, consent toggle, and **Fill Sample Profile** (fictional data: *Aarav Patel*).
   - **Screen B (SOS Activation):** *"I am in an accident"* / *"I am reporting an accident"* modes, **4-second countdown** (`Sending SOS in 4s`), **Cancel False Alarm** (recorded in SQLite), optional affected-persons count (`unknown` by default), GPS capture or manual landmark entry, and always-visible **Call 112** / **Call 108** buttons.
   - **Screen C (Active SOS Dashboard):** Incident ID, reporters count, priority indicator, 4-stage tracker (`Sent → Delivered → Escalated → Assigned`), active hospital & ETA, **Add Second Witness** (with explicit merge vs. separate confirmation), **Close SOS**, **Call 112**, and **Call 108**.
   - **Screen D (Family Alert):** Contact name, **masked phone number (`******1223`)**, Incident ID, map link, simulated delivery badge, **English / Hindi / Gujarati** selection, **Speak Alert** (`expo-speech` / Web Speech API), and **Open SMS App** preview.
   - **Screen E (Server Audit Timeline):** Full chronological log from SOS trigger through close.
2. **Desktop Emergency Coordination Dashboard (`client/` — Vite + React):**
   - Live KPI cards (`Total Incidents`, `Active SOS Requests`, `Pending Hospital Acks`, `Ambulances Assigned`, `Closed Incidents` + false-alarm count).
   - **One-Click Guided 14-Step Demo** & **Reset Demo**.
   - Live Incident Table (clickable rows across active & closed incidents), Incident Details Panel, **AI Structured Emergency Report** (English/Hindi/Gujarati), Hospital Matching & Escalation table (`DEMO DATA`), Ambulance 6-stage lifecycle tracker (`Requested → Accepted → Assigned → En route → Arrived → Completed`), Corridor SVG map + OpenStreetMap link, and preserved Audit Log.

## 3. How it works & Architecture
- **Shared Domain Engine (`logic.js`):** Pure functions shared identically across Node.js, React Web, and Expo React Native (`analyzeIncident`, `generateStructuredReport`, `rankHospitals`, `createIncidentState`, `advanceHandoff`, `findNearbyIncident`, `clusterOrCreateIncident`, `maskPhone`).
- **Backend Server (`server.js`, `server/db.js`, `server/aiReport.js`):**
  - Uses Node.js built-in **`node:sqlite` (`DatabaseSync`)** to persist `profiles`, `incidents`, `hospital_handoffs`, `audit_events`, and `false_alarm_cancellations`.
  - Pushes real-time state updates to the Desktop Dashboard over **Server-Sent Events (`GET /api/events`)** and synchronises the Expo phone app via **`GET /api/incidents/current`** polling.
  - Runs server-side SLA countdown timers (`SLA_TIMEOUT_SEC`, default `8s` / `4s` in no-reply demo) and simulated ambulance movement ticks (`AMB_STEP_MS`).
  - Generates non-diagnostic structured emergency reports via optional `OPENAI_API_KEY` or deterministic multilingual template fallback (`server/aiReport.js`).

### API Endpoints
| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/api/health` | Service health & active count |
| `GET` | `/api/bootstrap` | Corridor hospitals, presets, statuses, current state & dashboard KPIs |
| `GET` | `/api/dashboard` | SQLite KPI summary, incident list, and false-alarm cancellations |
| `GET` | `/api/incidents/current` | Lightweight polling endpoint for React Native mobile sync |
| `GET` | `/api/events` | Server-Sent Events (SSE) real-time push stream |
| `POST` | `/api/profiles` | Save/update user profile in SQLite |
| `POST` | `/api/incidents` | Create incident (or cluster) + start SLA & simulated SMS timers |
| `POST` | `/api/incidents/cancelled` | Record a 4-second false-alarm cancellation in SQLite |
| `POST` | `/api/incidents/:id/witness` | Add 2nd witness (`mode: "merge"` or `"separate"`) |
| `POST` | `/api/incidents/:id/location` | Update coordinates/landmark and log `LOCATION_UPDATED` |
| `POST` | `/api/incidents/:id/ack` | Hospital acknowledges & assigns simulated ambulance |
| `POST` | `/api/incidents/:id/decline` | Hospital declines & triggers immediate escalation |
| `POST` | `/api/incidents/:id/ambulance/status` | Advance ambulance status (`Requested`..`Completed`) |
| `POST` | `/api/incidents/:id/sms-fail` | Simulate SMS failure & trigger voice fallback |
| `POST` | `/api/incidents/:id/close` | Close incident while preserving SQLite audit timeline |
| `POST` | `/api/reports/generate` | Generate English/Hindi/Gujarati non-diagnostic structured report |
| `POST` | `/api/reset` | Reset active demo session (optionally `{ clearHistory: true }`) |

### SQLite Database Schema (`server/db.js`)
- `profiles(id, name, blood, fam, rel, mob, alt, updated_at)`
- `incidents(id, created_at_ms, closed_at_ms, overall_status, severity, reporter_role, reporter_name, lat, lon, manual_landmark, witness_count, affected_persons, ambulance_unit, ambulance_status, data_json)`
- `hospital_handoffs(incident_id, hospital_id, hospital_name, handoff_status, eta_min, updated_at_ms)`
- `audit_events(id, incident_id, event_index, at_ms, step, status, detail)`
- `false_alarm_cancellations(id, at_ms, reporter_name, reporter_role, reason)`

## 4. Setup and run
Requires **Node.js 24+** (uses built-in `node:sqlite`) and **Expo Go** on Android/iOS for mobile testing.

1. **Install dependencies:**
   ```bash
   npm run install:all
   ```
2. **Configure environment (optional — copy `.env.example` if overriding defaults):**
   - `PORT=3000` — Node.js Express server port
   - `SLA_TIMEOUT_SEC=8` — Demo SLA timeout before hospital escalation
   - `AMB_STEP_MS=900` — Simulated ambulance route update interval
   - `SQLITE_DB_PATH=./data/goldengap.db` — SQLite file path
   - `OPENAI_API_KEY=` — Optional AI report phrasing key (deterministic template fallback used when blank)
   - `FAST2SMS_API_KEY=` / `TWILIO_ACCOUNT_SID` — Optional real SMS gateway keys in `server/smsGateway.js` (when blank, demo simulates SMS and mobile opens the native SMS composer pre-addressed to the family contact's phone number)
3. **Build the React web app and start the Node.js server:**
   ```bash
   npm run build
   npm start
   ```
   Open:
   - **`http://localhost:3000/`** — User Mobile-First Web App (Registration, 4s SOS Countdown, Incident Details, Active SOS, Family Alert, Hospitals, Ambulance)
   - **`http://localhost:3000/hospital`** (or `/desk`) — Separate Hospital / Desktop Emergency Coordination Portal (Sidebar, Live KPIs, Incident Map, Responder Actions, Audit Timeline; click **Run 14-Step Demo** for the guided end-to-end walkthrough)
4. **Run the React Native Mobile App on your phone (same Wi-Fi):**
   ```bash
   npm run mobile
   ```
   Scan the QR code in **Expo Go**. The app auto-detects your laptop's LAN IP (`:3000`) and displays **`● Desk Synced`**.
5. **Run all automated tests:**
   ```bash
   npm test
   ```

## 5. Data or components (Real vs. Simulated)
- **Real in this PoC:**
  - Node.js Express REST API, SSE live push, server-side SLA escalation timers, and SQLite structured persistence (`node:sqlite`).
  - React Web Dashboard & React Native (Expo) phone UI with client-side validation, 4-second countdown, duplicate witness confirmation, and browser/native speech synthesis (`speechSynthesis` / `expo-speech`).
  - Phone GPS capture (`expo-location` / browser Geolocation) when permission is granted, and native dialer deep-link (`tel:112`, `tel:108`).
- **Simulated in this PoC (DEMO DATA):**
  - All 5 corridor hospitals, trauma capabilities, ICU bed counts, and availability timestamps (`CORRIDOR_HOSPITALS` in `logic.js`).
  - Hospital notifications, delivery receipts, acknowledgements, family SMS delivery, and moving ambulance GPS coordinates.
  - Template-based multilingual report generator when `OPENAI_API_KEY` is not set.

## 6. Results & Limitations
- **`npm test` (`node test.js`) verified output:** **38 / 38 tests passed**:
  - Geometry & Trauma Ranking: 5/5 passed
  - Bystander Triage NLP: 5/5 passed
  - Handoff State Machine & Escalation: 6/6 passed
  - Family Alert & Voice Fallback: 4/4 passed
  - Duplicate Witness Clustering: 5/5 passed
  - Weak GPS & Corridor Presets: 5/5 passed
  - Node.js + SQLite API Integration: 8/8 passed (profiles, masked phones, AI EN/HI/GU fallback, false-alarm cancellation, escalation, witness merge, ambulance statuses, incident close)
- **Bundle & UI verification:**
  - Vite React production build (`vite build`): `dist/assets/index-*.js` (`192.09 kB`) built cleanly.
  - Expo Android Metro bundle (`npx expo export --platform android`): 613 modules (`1.6 MB` Hermes bundle) compiled with zero errors.
- **Limitations & future integration requirements:**
  - Not connected to live 112/108 CAD dispatch, hospital EHR/ED dashboards, or DLT-approved telecom SMS/voice gateways.
  - Road travel times use a `1.22×` detour factor over straight-line Haversine distance rather than live turn-by-turn traffic routing APIs.
  - Production rollout requires MoU/API onboarding with state 108 services, verified hospital directories, DLT telecom templates, and user authentication.

## 7. Demo and pitch
- **Pitch deck (local file):** [`docs/GoldenGap_AI_Pitch.pdf`](docs/GoldenGap_AI_Pitch.pdf)
- **Pitch deck (Google Drive link):** `[PASTE PUBLIC GOOGLE DRIVE PITCH DECK LINK HERE BEFORE ZIPPING]`
- **Demo video (<= 2 min, Google Drive link):** `[PASTE PUBLIC GOOGLE DRIVE DEMO VIDEO LINK HERE BEFORE ZIPPING]`

## 8. Team
**Team GoldenLink** — Chandubhai S. Patel Institute of Technology (CSPIT), CHARUSAT:
- **Mahima Kukadiya:** React web dashboard, React Native UI/UX, simulation workflow.
- **Aryan Parikh:** Node.js/SQLite/Python logic, road-safety research, triage & dispatch modeling.
- *Built with AI assistance.*
