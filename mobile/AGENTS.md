# GoldenGap AI — Mobile App (`mobile/`)

This directory contains the Expo / React Native mobile app for GoldenGap AI (Expo SDK `~58.1.5`, React `19.3.0`, React Native `0.88.2`, JavaScript).

> **Keep Expo Go compatible:** Do not install native libraries that require a custom dev client unless you explicitly intend to leave Expo Go. All current dependencies in `mobile/package.json` run inside Expo Go for SDK 58.

## Actual Architecture (No Expo Router)

This app does **not** use `expo-router`, TypeScript, or `src/app/`.

```text
mobile/
├── index.js          # Entry point: calls registerRootComponent(App)
├── App.js            # Single-file UI & state machine (screens, tabs, sync, SMS/voice/GPS)
├── app.json          # Expo app manifest (splash, permissions, iOS schemes, adaptive icon)
├── metro.config.js   # Adds repo root to watchFolders so App.js can import ../logic.js
├── package.json      # Expo SDK 58 + bundled native modules (Expo Go compatible)
├── assets/           # App icons and splash-icon.png
└── AGENTS.md         # This guide
```

### Shared Domain Logic

`mobile/App.js` imports shared emergency logic directly from the repository root (`../logic.js`) via `metro.config.js` (`config.watchFolders = [workspaceRoot]` and `config.resolver.nodeModulesPaths`). Do not duplicate `analyzeIncident` or sample constants inside `mobile/`.

### Screens & State Flow (in `mobile/App.js`)

- **Persistent emergency header:** Displays app identity, live server sync pill (always visible, including during Active SOS), demo-mode notice, and always-available **Call 112** / **Call 108** buttons (`tel:112`, `tel:108`) that never wait for any form.
- **Screen A — User Registration:** Full name, optional blood group (all 8 groups + `"Not specified"`), emergency contact name, relationship, 10-digit Indian mobile (`^[6-9]\d{9}$`, rejecting repeated digits), optional alternate phone, and explicit location-sharing consent toggle (`"Share your location ONLY during an active SOS"`, default `false`). Sends `POST /api/profiles` and stores only the redacted server profile (`maskedMob`, `maskedAlt`) in `gg_profile`.
- **Screen 3 — Incident Details & Live Triage:** Reporter role (`self` / `other`), on-demand foreground GPS (never requested on mount; handles `here: null, gpsReal: false` cleanly), manual landmark, `affectedPersons` (default `"unknown"`), road type (`highway` / `rural`), quick-tap triage chips (`unconscious`, `bleeding`, `trapped`, `multiVictim`, `helmetless`), note field (OS keyboard dictation supported; no fake built-in STT), live `analyzeIncident` explainability card, collapsible **Demo Simulation Options** (timeout/SMS-fail simulation toggles and explicit demo corridor presets), and opt-in native SMS composer toggle (default `false`).
- **Screen B — 4-Second SOS Countdown:** Allows cancelling false alarms via `POST /api/incidents/cancelled` (honestly reports offline status if server is unreachable).
- **Active SOS (5 tabs):**
  1. `Status`: Severity badge (`CRITICAL` / `URGENT` / `STANDARD`), live explainability reasons, `Sent → Delivered → Acknowledged → Assigned` stepper with `HH:MM:SS` timestamps, separate amber Escalated badge on prior timeouts/declines, `slaRemainingSec` countdown, red banner for `ALL_HOSPITALS_EXHAUSTED_CALL_108` / `NO_TRAUMA_MATCH_CALL_108`, relative SVG route map (guards null/redacted coords), manual landmark update (`POST /api/incidents/:id/location`), witness merge/separate action (`POST /api/incidents/:id/witness`), and confirmed `Close SOS` (`POST /api/incidents/:id/close`).
  2. `Family Alert`: Displays **only** `maskedPhone`, red `✗` banner on SMS failure with `failureReason`, `voiceStatus`, and `voiceMode`, EN/HI/GU selector, automatic one-shot `expo-speech` TTS fallback when SMS fails (with `en-US` fallback on TTS error), and explicit opt-in native SMS composer button using `reports[voiceLang]`.
  3. `Hospitals`: Trauma-weighted ranked hospitals (`DEMO DATA`, `traumaLevel`, `rankCost`, `icuBeds`, `ackRate`, `roadKm`, `etaMin`, color-coded `handoffStatus`) plus `excludedHospitals` labeled as excluded non-trauma primary clinics.
  4. `Ambulance`: All 6 stages (`Requested → Accepted → Assigned → En route → Arrived → Completed`), honest `"Awaiting Hospital Ack"` before assignment, dynamic remaining ETA from `ambProgress`, `(Simulated)` badge, and relative route map.
  5. `Audit Log`: Chronological server event timeline (`HH:MM:SS`, `+elapsed s`, step, status, detail).
- **Screen E — Last Closed Audit Log:** Persists the most recently closed incident summary/timeline in `AsyncStorage` (`gg_last_closed_incident`) so post-close review remains available after closing SOS locally or remotely.

## Privacy & Data Handling Rules

- Never render raw `mob` or `alt` phone numbers anywhere in UI text, buttons, or alerts.
- `AsyncStorage` keys are separated cleanly:
  - `gg_profile`: Redacted profile returned by `/api/profiles` (`id`, `name`, `blood`, `fam`, `rel`, `consent`, `consentAtMs`, `maskedMob`, `maskedAlt`).
  - `gg_local_sms_target`: Optional local-only phone digits kept solely for invoking the user's native SMS composer (`expo-sms` / `sms:`) and payload submission; never displayed in UI.
  - `gg_active_incident_id`: Tracks **this device's** active incident so `GET /api/incidents/current?incidentId=<id>` is not hidden when `HospitalDesk` inspects another incident.
  - `gg_last_closed_incident`: Preserves the last closed audit timeline for post-close viewing.
  - `gg_api_url`: Persisted backend URL (validated `http://` or `https://`, trailing slashes stripped).

## Networking & Android Cleartext Note

- **Local LAN testing (Expo Go):** `detectDefaultApiUrl()` derives the host from Expo's `hostUri` (with safe IPv6 bracketing) and falls back to `http://10.0.2.2:3000` on Android emulator or `http://localhost:3000` elsewhere. Plain `http://<laptop-ip>:3000` works inside Expo Go for local hackathon demos.
- **Standalone Android builds (Android 9+):** Release APKs block cleartext `http://` traffic by default via Android Network Security Policy. In production, always serve the backend over **HTTPS / TLS** with authentication enabled (`COORDINATOR_API_KEY` + user auth). Only enable cleartext HTTP (`usesCleartextTraffic` via `expo-build-properties` in a custom dev build) for isolated local LAN development, never in production.
- **iOS URL schemes:** `app.json` declares `LSApplicationQueriesSchemes: ["tel", "sms"]` for `Linking.openURL` dialer and SMS composer fallbacks.

## Commands

Run from `d:\Github\GoldenGap_AI\mobile`:

```powershell
# Install exact lockfile dependencies
npm ci

# Start Expo dev server (Expo Go)
npm start

# Verify JS/Android production bundle export (clean up temp output afterwards)
npx expo export --platform android --output-dir .expo-verify
Remove-Item -Recurse -Force .expo-verify
```

There is no TypeScript or ESLint configuration in `mobile/` — verify changes with `npx expo export --platform android --output-dir .expo-verify` and real device / Expo Go smoke testing when available.

## Installed Dependencies (`mobile/package.json`)

- `expo` (`~58.1.5`), `react` (`19.3.0`), `react-native` (`0.88.2`)
- `@react-native-async-storage/async-storage` (`2.2.0`)
- `expo-constants` (`~58.0.16`)
- `expo-location` (`~58.0.24`)
- `expo-sms` (`~58.0.3`)
- `expo-speech` (`~58.0.4`)
- `expo-status-bar` (`~58.0.6`)
- `react-native-safe-area-context` (`~5.11.1`)
- `react-native-svg` (`15.16.0`)

Prefer upgrading packages via `npx expo install <package>` when updating the SDK so versions stay aligned with Expo Go. If `ios/` or `android/` folders do not exist, configure native behavior in `app.json` rather than generating native folders manually.
