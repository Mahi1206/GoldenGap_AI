# GoldenGap AI — Emergency Response Coordination Platform
**Team GoldenLink** (Mahima Kukadiya, Aryan Parikh) — CSPIT, CHARUSAT

> **SIMULATION & DEMO NOTICE:** GoldenGap AI is a hackathon proof-of-concept using fictional sample hospitals (`DEMO DATA`), fictional sample user profiles (`DEMO_SYNTHETIC`), and simulated telecom/GPS tracking when gateway credentials are unset. It supplements India's official emergency services (**112 / 108**) and is **not** integrated with government dispatch.

---

## 1. Theme and problem
**Theme 3: Emergency care that saves crash victims.**
After a road crash, victims or panicked witnesses must call 112/108, describe an unfamiliar highway or rural location, identify a trauma-capable hospital, and inform family under stress. Critical details are lost between steps, duplicate witness reports overwhelm dispatchers, and an SOS alert being sent is easily mistaken for help actually being accepted.

## 2. Solution overview
GoldenGap AI provides two synchronised interfaces backed by a **Node.js + Express + SQLite** coordination server:

1. **Mobile SOS Application (`mobile/` — React Native / Expo SDK 58 + `client/` Web Mobile-First view):**
   - **Persistent Emergency Bar:** Always-visible direct **Call 112** and **Call 108** buttons (`tel:112`, `tel:108`) across every screen — including Registration, 4-second Countdown, Incident Details, all 5 Active SOS tabs, and Last Closed Audit Log — never blocked by any form.
   - **Screen A (Registration):** Full name, **optional** blood group (defaults to `""` / *"Not specified"*, all 8 groups: `A+`, `A-`, `B+`, `B-`, `AB+`, `AB-`, `O+`, `O-`), emergency contact name, relationship, 10-digit Indian mobile (`^[6-9]\d{9}$`, rejecting repeated identical digits) with **6-digit OTP verification** (`Send OTP` / `Verify OTP`; demo returns `demoOtp` hint when no SMS gateway is configured), optional alternate phone, explicit consent toggle (*"Share your location ONLY during an active SOS"*, defaults `false`), and **Fill Sample Profile (Demo)** (fictional *Aarav Patel*, leaves consent unchecked until explicitly confirmed). Raw phone numbers are never displayed in the UI or stored inside incident payloads.
   - **Screen 3 (Incident Details & Live Triage):** *"I am in an accident"* (`self`) / *"I am reporting an accident"* (`other` / `others` normalized to `other`), on-demand GPS capture with honest `No GPS` manual-landmark fallback, default `affectedPersons` = `"unknown"`, road-type selector (`highway` / `rural`), quick-tap triage chips (`unconscious`, `bleeding`, `trapped`, `multiVictim`, `helmetless`), note field (feature-detected Web Speech API on Web; OS keyboard dictation hint on Expo Go — no fake STT), live explainability card (`severity`, `severityScore/100`, `requiredLevel`, `vehicleType`, `reasons`), and collapsible **Demo Simulation Options** (corridor presets, `forceNoReplyFirst`, `forceSmsFail`).
   - **Screen B (4-Second False-Alarm Cancel Window):** Countdown (`Sending SOS in 4s`) with **Cancel False Alarm** logged to SQLite (`false_alarm_cancellations`, mapping `other`/`others` → `"Witness"`). Offline cancellations report honest failure alerts rather than falsely claiming persistence.
   - **Screen C (Active SOS — 5 Tabs):**
     - **Status:** Incident ID, reporter count, severity badge (`CRITICAL` red / `URGENT` amber / `STANDARD` blue), **4-stage handoff tracker (`Sent → Delivered → Acknowledged → Assigned`)** with `HH:MM:SS` timestamps and a separate amber `Escalated` badge when prior hospital(s) timed out/declined, live `slaRemainingSec` countdown, red 112/108 fallback banner with a one-tap **Resubmit Request to Hospitals** button on `ALL_HOSPITALS_EXHAUSTED_CALL_108` / `NO_TRAUMA_MATCH_CALL_108`, manual landmark/GPS update (`POST /api/incidents/:id/location`), **Add Second Witness** (merge vs. separate confirmation), and confirmed **Close SOS**.
     - **Family Alert:** Contact name, **masked phone only (`******1223`)**, Incident ID, honest delivery status (red `✗` error banner on `FAILED` / `SIMULATED_FAILED` with `failureReason`, `voiceStatus`, and `voiceMode`), **English / Hindi / Gujarati** selector, **Speak / Stop Alert** (`speechSynthesis` / `expo-speech` with one-shot auto fallback on SMS fail), AI report button (`POST /api/reports/generate`), and opt-in native SMS composer (`autoSmsCompose` defaults `false` on mobile).
     - **Hospitals:** Trauma-weighted ranked list (`DEMO DATA`, `traumaLevel`, `roadKm`, `etaMin`, `rankCost`, `icuBeds`, `ackRate`, staleness flag) plus **excluded non-trauma primary clinics** (`excludedHospitals`).
     - **Ambulance:** All **6 lifecycle stages** (`Requested → Accepted → Assigned → En route → Arrived → Completed`), honest *"Awaiting Hospital Ack"* state before explicit acknowledgement, `(Simulated)` label, dynamic remaining ETA, and schematic route map (hidden when closed/redacted).
     - **Audit Log & Screen E (Last Closed Audit Log):** Chronological server timeline with `HH:MM:SS` timestamps; the most recently closed incident remains viewable via **Last Closed Audit Log** after close, with exact coordinates redacted.

2. **Desktop Emergency Coordination Dashboard (`client/` — Vite + React, served at `/hospital` or `/desk`):**
   - **6 Functional Sidebar Views:** `Dashboard`, `Incidents` (search/filter + false-alarm cancellations), `Hospitals` (eligible + excluded clinics), `Ambulances` (fleet + 6-stage controls), `Reports` (Section 6 latency metrics from `/api/metrics` + multilingual AI report generator), and `Settings` (optional `COORDINATOR_API_KEY` stored in `sessionStorage`, backend health/DLT/voice/AI flags, and confirmed Reset Demo).
   - **Honest Guided 14-Step Demo:** Pauses at Step 10 for explicit human **Acknowledge & Assign**; a separate explicitly labeled **Auto-Demo (Sim Ack)** mode simulates coordinator confirmation and waits for simulated arrival before closing.
   - **SVG Corridor Map (`CorridorMap.jsx`):** Legend for trauma/excluded/crash/ambulance markers, out-of-bounds clamping notice, guards null/redacted coordinates, hides ambulance markers on unassigned or `CLOSED` incidents.

## 3. Architecture & API
- **Shared Domain Engine (`logic.js`):** Pure functions shared identically across Node.js, React Web, and Expo React Native (`analyzeIncident` with negation awareness + Devanagari Hindi/Gujarati script keywords + helmet vs. helmetless separation, `generateStructuredReport`, `rankHospitals` with exact float ETA / graded ICU / clamped `ackRate` / staleness flag, `splitHospitals`, `createIncidentState`, `validateHandoffAction`, `advanceHandoff`, `findNearbyIncident`, `mergeWitnessIntoIncident`, `clusterOrCreateIncident`, `sanitizeProfile`, `redactLocation`, `isValidCoord`, `maskPhone`).
- **Backend Modules (`server.js`, `server/db.js`, `server/smsGateway.js`, `server/aiReport.js`):**
  - `server.js`: Express API with `x-powered-by` disabled, security headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Cross-Origin-Resource-Policy`), origin-checked CORS (`localhost`, `127.0.0.1`, `::1`, RFC1918 LAN dev origins + `ALLOWED_ORIGINS` — no wildcard `*`), in-memory per-IP rate limiting, optional `COORDINATOR_API_KEY` auth, per-incident `Map` timers with startup `resumeInFlightTimers()`, SSE heartbeat (`25s`) & client cap (`50`), JSON `404` for unknown `/api/*`, and global JSON error handler.
  - `server/db.js`: Node.js built-in **`node:sqlite` (`DatabaseSync`)** with `WAL` journal mode, `busy_timeout = 5000`, `foreign_keys = ON`, schema-migration helpers (including legacy `hospital_handoffs.eta_min` nullable migration), transactional `upsertIncident`, corrupt-JSON `try/catch`, exact `COUNT(*)` false-alarm totals (list limited to 50), server-internal `getContactPhoneByProfileId()` (never sent in HTTP/SSE), and `getMetricsSummary()`.
  - `server/smsGateway.js`: Returns `{ ok: false, simulated: false, ..., maskedTo }` on invalid phones or real gateway errors (never marks failures as simulated delivered!). Uses **Fast2SMS `route: "dlt"`** when `FAST2SMS_DLT_SENDER_ID` and `FAST2SMS_DLT_MESSAGE_ID` are set (non-DLT `route: "q"` is blocked unless `FAST2SMS_ALLOW_NON_DLT_SANDBOX=true`). Supports Twilio SMS (E.164 `+91...`) and optional **Twilio Voice** XML-escaped `<Say>` fallback (`dispatchFamilyVoiceFallback`).
  - `server/aiReport.js`: Redacts personal names, phone numbers, and exact coordinates before calling OpenAI; enforces prompt-injection guidance, an `8s` `AbortSignal.timeout`, and a post-generation regex filter rejecting diagnostic/prescribing terms before returning `{ report, provider, aiUsed, usedAiKey, fallbackReason, language }`.

### API Endpoints
Routes marked **(Auth)** require `Authorization: Bearer <COORDINATOR_API_KEY>` or `x-api-key: <COORDINATOR_API_KEY>` **only when `COORDINATOR_API_KEY` is configured** (open in local demo mode by default; `/api/health` reports `authEnabled`). When set, unauthenticated `GET /api/bootstrap`, `GET /api/incidents/current`, and `POST /api/incidents/cancelled` omit `dashboard` (`null`) while `?incidentId=<id>` continues isolating a reporter's own incident.

| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/api/health` | Service status, active count, `authEnabled`, `dltConfigured`, `voiceEnabled`, `aiConfigured` |
| `GET` | `/api/bootstrap` | Hospitals, `excludedHospitals`, presets, statuses, redacted `sampleProfile`, current incident, dashboard, metrics |
| `GET` | `/api/dashboard` **(Auth)** | SQLite KPI summary, incidents, cancellations (recent 50, exact `cancelledFalseAlarms` count), and metrics |
| `GET` | `/api/metrics` | Latency & event summary (`avgReportLatencyMs`, `avgAlertStartLatencyMs`, `avgAckLatencyMs`, escalations, fallbacks) |
| `GET` | `/api/incidents/current` | Device-isolated polling endpoint (`?incidentId=<id>&lat=<n>&lon=<n>`) + `nearbyActiveId` & `slaRemainingSec` |
| `GET` | `/api/incidents/:id` **(Auth)** | Fetch a single redacted incident with its `excludedHospitals`, `ambProgress`, and `slaRemainingSec` |
| `GET` | `/api/events` **(Auth)** | Server-Sent Events (SSE) live push stream (redacted payloads, 25s heartbeat, cap 50) |
| `POST` | `/api/profiles/otp/send` | Generate 6-digit OTP (5 min expiry) and send via SMS gateway (`demoOtp` returned in simulated mode) |
| `POST` | `/api/profiles/otp/verify` | Verify 6-digit OTP (max 5 attempts) before saving emergency contact number |
| `POST` | `/api/profiles` | Validate (`consent: true`, Indian mobile, optional blood group) and save profile; returns redacted profile only |
| `POST` | `/api/incidents` | Create or cluster SOS (`consent: true`, strict `here` validation, `GG-<6 hex>` ID, optional `clientMetrics`) |
| `POST` | `/api/incidents/cancelled` | Record 4-second false-alarm cancellation (`other`/`others` → `"Witness"`, `elapsedBeforeCancelMs`) |
| `POST` | `/api/incidents/:id/witness` | Attach 2nd witness (`mode: "merge"` targets `:id`; `"separate"` creates new incident without copying sample phone) |
| `POST` | `/api/incidents/:id/location` | Update active incident coordinates/landmark, regenerate EN/HI/GU reports, and re-rank unassigned hospitals |
| `POST` | `/api/incidents/:id/ack` **(Auth)** | Explicit hospital acknowledgement & ambulance assignment (defaults to `"Assigned"`, `409` on invalid states) |
| `POST` | `/api/incidents/:id/decline` **(Auth)** | Hospital decline & immediate escalation (`409` if already assigned or terminal) |
| `POST` | `/api/incidents/:id/ambulance/status` **(Auth)** | Advance ambulance status (`Requested`..`Completed`; `409` if unassigned, closed, or backwards) |
| `POST` | `/api/incidents/:id/sms-fail` | Trigger SMS failure + `dispatchFamilyVoiceFallback` (`409` if closed) |
| `POST` | `/api/incidents/:id/resubmit` | Resubmit exhausted incident to candidate hospitals without re-entering details (`409` if not exhausted/closed) |
| `POST` | `/api/incidents/:id/close` **(Auth)** | Close incident, cancel its timers, redact exact coordinates (`here: null`, `locationRedacted: true`), preserve timeline |
| `POST` | `/api/select-incident/:id` **(Auth)** | Switch the server's currently selected desk incident (does not affect `?incidentId=<id>` mobile/web isolation) |
| `POST` | `/api/reports/generate` | Generate EN/HI/GU non-diagnostic structured report (optional OpenAI with PII redaction + template fallback) |
| `POST` | `/api/reset` **(Auth)** | Cancel all timers; closes active incidents with redacted coords, or wipes **all 5 tables incl. `profiles`** with `{ clearHistory: true }` |

*(Unknown `/api/*` requests return JSON `404`; malformed JSON returns JSON `400`.)*

### SQLite Database Schema (`server/db.js`)
- `profiles(id, name, blood, fam, rel, mob, alt, consent_accepted, consent_at_ms, updated_at)` — keyed by user-scoped UUID/`id` (never `mob`); raw `mob`/`alt` stay server-internal only.
- `incidents(id, created_at_ms, closed_at_ms, overall_status, severity, reporter_role, reporter_name, lat, lon, manual_landmark, witness_count, affected_persons, ambulance_unit, ambulance_status, data_json)` — `lat`/`lon` are nullable (`NULL` when GPS unavailable or redacted on close).
- `hospital_handoffs(incident_id, hospital_id, hospital_name, handoff_status, eta_min, sent_at_ms, delivered_at_ms, acknowledged_at_ms, declined_or_timed_out_at_ms, decline_reason, updated_at_ms)`
- `audit_events(id, incident_id, event_index, at_ms, step, status, detail)`
- `false_alarm_cancellations(id, at_ms, reporter_name, reporter_role, elapsed_before_cancel_ms, reason)`

## 4. Setup and run
Requires **Node.js `>=24.0.0`** (uses built-in `node:sqlite` and `--env-file-if-exists=.env`; verified on **`v24.16.0`**) and **Expo Go** (SDK 58) on Android/iOS for mobile testing.

1. **Install dependencies:**
   ```bash
   npm run install:all
   ```
2. **Configure environment (optional — copy `.env.example` to `.env` if overriding defaults):**
   Loaded automatically by `npm start` and `npm run dev` via Node 24's built-in `node --env-file-if-exists=.env server.js` (no `dotenv` package required). All 16 supported variables:
   - Core: `PORT=3000`, `SLA_TIMEOUT_SEC=8`, `AMB_STEP_MS=900`, `SQLITE_DB_PATH=./data/goldengap.db`
   - Security: `COORDINATOR_API_KEY=`, `ALLOWED_ORIGINS=`
   - AI Report: `OPENAI_API_KEY=`, `OPENAI_MODEL=gpt-4o-mini`
   - Fast2SMS (India): `FAST2SMS_API_KEY=`, `FAST2SMS_DLT_SENDER_ID=`, `FAST2SMS_DLT_MESSAGE_ID=`, `FAST2SMS_ALLOW_NON_DLT_SANDBOX=false` *(production Indian A2P alerts require TRAI DLT `route: "dlt"`)*
   - Twilio SMS & Voice: `TWILIO_ACCOUNT_SID=`, `TWILIO_AUTH_TOKEN=`, `TWILIO_FROM_NUMBER=`, `TWILIO_VOICE_ENABLED=false`
3. **Build the React web app and start the server:**
   ```bash
   npm run build
   npm start
   ```
   *(Or run API + Vite dev server together with `npm run dev`.)*
   Open:
   - **`http://localhost:3000/`** — User Mobile-First Web App
   - **`http://localhost:3000/hospital`** (or `/desk`) — Desktop Emergency Coordination Portal
4. **Run the React Native Mobile App (same Wi-Fi):**
   ```bash
   npm run mobile
   ```
   Scan the QR code in **Expo Go**. Note: plain HTTP LAN sync (`http://<laptop-ip>:3000`) works in Expo Go for local demos; standalone Android 9+ release APKs require HTTPS/TLS.
5. **Run all automated tests (hermetic, `:memory:` + cleaned temp dirs):**
   ```bash
   npm test
   ```

## 5. Data & Components (Real vs. Simulated)
- **Real in this PoC:**
  - Node.js Express REST API, origin-checked CORS, security headers, rate limiting, optional `COORDINATOR_API_KEY` auth, SSE live push with heartbeat, per-incident SLA escalation timers with restart recovery, and SQLite persistence (`node:sqlite`, WAL, transactions).
  - React Web (`client/`) and Expo React Native (`mobile/`) UIs with persistent `tel:112`/`tel:108` buttons, consent enforcement, phone masking, 4-second countdown, triage chips & explainability, witness merge confirmation, post-close coordinate redaction, and browser/native speech synthesis (`speechSynthesis` / `expo-speech`).
  - Optional Fast2SMS DLT / Twilio SMS / Twilio Voice / OpenAI integrations wired with strict validation, PII redaction, timeouts, and honest failure fallback when credentials are provided.
  - Phone GPS capture (`expo-location` / browser Geolocation) when permission is granted.
- **Simulated in this PoC (DEMO DATA):**
  - All 5 corridor hospitals, trauma capabilities, ICU bed counts, and response reliability (`CORRIDOR_HOSPITALS` in `logic.js`).
  - When SMS/Voice/AI env keys are unset: family SMS delivery (`demo-simulator`), outbound multilingual voice call fallback (`voice-simulator`), hospital notifications/acknowledgements, moving ambulance GPS coordinates, and deterministic EN/HI/GU report templates.

## 6. Verification Results & Limitations
- **`npm test` (`node test.js`) verified output:** **65 / 65 tests passed** (hermetic run against `:memory:` SQLite + cleaned `os.tmpdir()` DBs):
  - Geometry & Trauma Ranking: `5/5`
  - Triage NLP: `5/5`
  - Handoff State Machine & Escalation: `6/6`
  - Family Alert & Voice Fallback: `4/4`
  - Duplicate Clustering: `5/5`
  - Weak GPS & Corridor Presets: `5/5` (`S30` 10-run dispatch benchmark: `avg=0.053ms`, `max=0.09ms`)
  - Audit Regressions (`S31`–`S38`): `8/8` (negation, Devanagari/Gujarati, `crossing` narrowing, `splitHospitals`/staleness/graded ICU, GPS-less & clock-skew clustering, PII & location/note redaction, `AMBULANCE_COMPLETED` before `INCIDENT_CLOSED`, state guards, escalated/exhausted `LOCATION_UPDATED` protection, `clientMetrics`)
  - Node.js + SQLite API Integration (`API01`–`API27`): `27/27` (consent + `alt === mob`, masking sweep across REST+SSE, `audit_events` + `/close` coord redaction, Fast2SMS DLT/Twilio/Voice mocks, real SMS failure fallback, `aiReport` PII/diagnostic/timeout guards, reset clearing `profiles`, >20 false-alarm counts, state guards `409`/`400`, unique `GG-<hex>` IDs, witness targeting + note merge, `?incidentId` isolation, `/location` re-ranking, concurrent per-incident SLA auto-escalation, `forceNoReplyFirst` actual `4s` timeout wording, temp-DB restart timer resumption, non-zero `/api/metrics`, optional `COORDINATOR_API_KEY` auth, security headers/CORS/404, OTP send/verify, and incident resubmit)
- **Live Server Smoke Test (Node `v24.16.0`, temp port `43127`, temp SQLite DB):** Passed end-to-end — `/api/health`, `/` & `/hospital` HTTP `200`, SSE receipt, profile consent (`400` without / masked `201` with), SOS create with `clientMetrics`, witness merge & separate, real-time 2 s SLA auto-escalation, SMS fail + voice fallback, `/ack` (`Assigned`) → `En route` → `Arrived` → `Completed` → `/close` (`here: null`, `locationRedacted: true`), and non-zero `/api/metrics` (`avgReportLatencyMs: 200`, `avgAlertStartLatencyMs: 2004`, `avgAckLatencyMs: 435`).
- **Build & Bundle Verification:**
  - Web production build (`client/dist/`): `index.html` (`1.09 kB`, gzip `0.62 kB`), `assets/index-fe9ueAq_.js` (`278.58 kB`, gzip `82.06 kB`), `assets/index-C5VYbe2L.css` (`15.93 kB`, gzip `3.81 kB`). Dead `client/src/components/VictimApp.jsx` removed.
  - Mobile Android Hermes export (`npx expo export --platform android`): 737 modules (`1.9 MB` bytecode bundle, zero errors; temp `.expo-verify` deleted).
- **Remaining Limitations & External Requirements:**
  - Not connected to live 112/108 CAD dispatch, real hospital ED dashboards, or paid TRAI DLT-registered SMS / Twilio Voice credentials (requires formal state 108 / ERSS-112 MoU, DLT Principal Entity + Sender ID + Template approval, and HTTPS/TLS deployment with full user authentication).
  - Travel times use a `1.22×` detour factor over Haversine distance rather than live turn-by-turn traffic routing APIs.
  - Reduction in crash mortality is a long-term clinical outcome that cannot be proven by software simulation alone.
  - Mobile bundle export was verified offline; physical Expo Go device / Android emulator testing is still recommended prior to demo day.

## 7. Demo and pitch
- **Pitch deck (local file):** [`docs/GoldenGap_AI_Pitch.pdf`](docs/GoldenGap_AI_Pitch.pdf)
- **Audit & Fix Verification Docs:** [`docs/research/goldengap-pdf-audit.md`](docs/research/goldengap-pdf-audit.md) (baseline) • [`docs/research/goldengap-fix-verification.md`](docs/research/goldengap-fix-verification.md) (post-fix verification)
- **Pitch deck & PPT (Google Drive link):** https://drive.google.com/drive/folders/1fU_OZOaQ0q5p7AWRHolnLTqHroUkMNU3?usp=sharing
- **Demo video (Google Drive link):** https://drive.google.com/drive/folders/1EAt2eyHTntl1Rj33dp46RNkZYX0jNngY?usp=sharing

## 8. Team
**Team GoldenLink** — Chandubhai S. Patel Institute of Technology (CSPIT), CHARUSAT:
- **Mahima Kukadiya:** React web dashboard, React Native UI/UX, simulation workflow.
- **Aryan Parikh:** Node.js/SQLite/Python logic, road-safety research, triage & dispatch modeling.
- *Built with AI assistance.*
