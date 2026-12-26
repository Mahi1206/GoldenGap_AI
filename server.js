import path from "path";
import fs from "fs";
import os from "os";
import crypto from "crypto";
import { fileURLToPath } from "url";
import express from "express";
import {
  CORRIDOR_CENTER,
  SAMPLE_FICTIONAL_PROFILE,
  CORRIDOR_HOSPITALS,
  SCENARIO_PRESETS,
  AMBULANCE_STATUSES,
  isValidCoord,
  maskPhone,
  sanitizeProfile,
  analyzeIncident,
  rankHospitals,
  splitHospitals,
  findNearbyIncident,
  mergeWitnessIntoIncident,
  clusterOrCreateIncident,
  validateHandoffAction,
  advanceHandoff
} from "./logic.js";
import { createDatabase } from "./server/db.js";
import { generateEmergencyReportWithOptionalAi } from "./server/aiReport.js";
import { dispatchFamilySms, dispatchFamilyVoiceFallback } from "./server/smsGateway.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const VALID_BLOOD_GROUPS = new Set(["", "A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"]);
const MAX_SSE_CLIENTS = 50;
const SSE_HEARTBEAT_MS = 25000;
const RATE_WINDOW_MS = 60000;
const WRITE_RATE_LIMIT = 120;
const REPORT_RATE_LIMIT = 30;
const SSE_RATE_LIMIT = 30;

function isValidIndianMobile(raw) {
  const digits = String(raw || "").replace(/\D/g, "");
  return /^[6-9]\d{9}$/.test(digits) && !/^(\d)\1{9}$/.test(digits);
}

function isPrivateOrLocalOrigin(origin, extraAllowed) {
  if (!origin) return true;
  if (extraAllowed.has(origin)) return true;
  try {
    const u = new URL(origin);
    if (u.protocol !== "http:" && u.protocol !== "https:") return false;
    const host = u.hostname.toLowerCase();
    if (host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]") return true;
    const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (!ipv4) return false;
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (a === 10) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    return false;
  } catch {
    return false;
  }
}

function timingSafeMatch(provided, expected) {
  const a = Buffer.from(String(provided || ""));
  const b = Buffer.from(String(expected || ""));
  if (a.length === 0 || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function createRateLimiter(limit, windowMs = RATE_WINDOW_MS) {
  const hits = new Map();
  const sweep = setInterval(() => {
    const cutoff = Date.now() - windowMs;
    for (const [ip, entry] of hits.entries()) {
      if (entry.resetAt < cutoff) hits.delete(ip);
    }
  }, windowMs);
  if (typeof sweep.unref === "function") sweep.unref();

  return {
    middleware(req, res, next) {
      const ip = req.ip || req.socket?.remoteAddress || "unknown";
      const now = Date.now();
      let entry = hits.get(ip);
      if (!entry || entry.resetAt <= now) {
        entry = { count: 0, resetAt: now + windowMs };
        hits.set(ip, entry);
      }
      entry.count += 1;
      if (entry.count > limit) {
        return res.status(429).json({ error: "Rate limit exceeded. Please wait briefly and retry." });
      }
      next();
    },
    stop() {
      clearInterval(sweep);
    }
  };
}

function parsePositiveNumber(optionVal, envVal, min, fallback) {
  if (optionVal !== undefined && optionVal !== null && optionVal !== "") {
    const n = Number(optionVal);
    if (Number.isFinite(n) && n >= min) return n;
  }
  if (envVal !== undefined && envVal !== null && envVal !== "") {
    const n = Number(envVal);
    if (Number.isFinite(n) && n >= min) return n;
  }
  return fallback;
}

function createApp(options = {}) {
  const defaultSlaSec = parsePositiveNumber(options.slaSec, process.env.SLA_TIMEOUT_SEC, 1, 8);
  const ambStepMs = parsePositiveNumber(options.ambStepMs, process.env.AMB_STEP_MS, 50, 900);
  const dbPath = options.dbPath || process.env.SQLITE_DB_PATH || "./data/goldengap.db";
  const coordinatorApiKey = options.coordinatorApiKey !== undefined
    ? String(options.coordinatorApiKey || "")
    : String(process.env.COORDINATOR_API_KEY || "");
  const extraOrigins = new Set(
    String(options.allowedOrigins ?? process.env.ALLOWED_ORIGINS ?? "")
      .split(",")
      .map(s => s.trim())
      .filter(Boolean)
  );

  const database = createDatabase(dbPath);
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "256kb" }));

  // Security headers
  app.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Cross-Origin-Resource-Policy", "same-site");
    next();
  });

  // Origin-checked CORS (localhost, 127.0.0.1, RFC1918 LAN dev origins, and ALLOWED_ORIGINS)
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin) {
      if (!isPrivateOrLocalOrigin(origin, extraOrigins)) {
        if (req.method === "OPTIONS") return res.status(403).json({ error: "Origin not allowed" });
        return next();
      }
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type,Authorization,X-API-Key");
    }
    if (req.method === "OPTIONS") return res.sendStatus(204);
    next();
  });

  const writeLimiter = createRateLimiter(WRITE_RATE_LIMIT);
  const reportLimiter = createRateLimiter(REPORT_RATE_LIMIT);
  const sseLimiter = createRateLimiter(SSE_RATE_LIMIT);

  function isAuthorizedCoordinator(req) {
    if (!coordinatorApiKey) return true;
    const authHeader = String(req.headers.authorization || "");
    const bearer = authHeader.toLowerCase().startsWith("bearer ") ? authHeader.slice(7).trim() : "";
    const apiKeyHeader = String(req.headers["x-api-key"] || "").trim();
    const supplied = bearer || apiKeyHeader;
    return timingSafeMatch(supplied, coordinatorApiKey);
  }

  function requireCoordinatorAuth(req, res, next) {
    if (!isAuthorizedCoordinator(req)) {
      return res.status(401).json({ error: "Coordinator authentication required (valid Bearer token or x-api-key header)." });
    }
    next();
  }

  // Load persisted incidents from SQLite on startup
  let activeIncidents = database.loadAllIncidents();
  let currentIncidentId = activeIncidents.find(i => i.overallStatus !== "CLOSED")?.id || null;

  // Per-incident isolated runtime timers & state (prevents multi-incident clobbering!)
  const incidentRuntime = new Map();
  // Transient server-internal phone store for ad-hoc SOS payloads (never persisted in data_json or returned over HTTP/SSE)
  const ephemeralPhones = new Map();
  const sseClients = new Set();
  const pendingOtps = new Map();

  const redactedSampleProfile = sanitizeProfile({
    ...SAMPLE_FICTIONAL_PROFILE,
    consent: false
  });
  const baseExcludedHospitals = splitHospitals(null, CORRIDOR_HOSPITALS).excluded;

  function generateIncidentId() {
    let id;
    do {
      id = `GG-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
    } while (activeIncidents.some(i => i.id === id));
    return id;
  }

  function getOrCreateRuntime(id) {
    let rt = incidentRuntime.get(id);
    if (!rt) {
      rt = {
        token: 0,
        slaInterval: null,
        slaRemainingSec: 0,
        ambProgress: 0,
        ambTimer: null,
        deliveryTimer: null,
        smsTimer: null,
        driving: false
      };
      incidentRuntime.set(id, rt);
    }
    return rt;
  }

  function getRuntimeSnapshot(id) {
    const rt = id ? incidentRuntime.get(id) : null;
    return {
      ambProgress: rt ? rt.ambProgress : 0,
      slaRemainingSec: rt ? rt.slaRemainingSec : 0
    };
  }

  function cancelSlaAndDelivery(id) {
    const rt = incidentRuntime.get(id);
    if (!rt) return;
    if (rt.slaInterval) { clearInterval(rt.slaInterval); rt.slaInterval = null; }
    if (rt.deliveryTimer) { clearTimeout(rt.deliveryTimer); rt.deliveryTimer = null; }
    rt.slaRemainingSec = 0;
  }

  function cancelIncidentTimers(id) {
    const rt = incidentRuntime.get(id);
    if (!rt) return;
    rt.token += 1;
    if (rt.slaInterval) { clearInterval(rt.slaInterval); rt.slaInterval = null; }
    if (rt.ambTimer) { clearTimeout(rt.ambTimer); rt.ambTimer = null; }
    if (rt.deliveryTimer) { clearTimeout(rt.deliveryTimer); rt.deliveryTimer = null; }
    if (rt.smsTimer) { clearTimeout(rt.smsTimer); rt.smsTimer = null; }
    rt.slaRemainingSec = 0;
    rt.driving = false;
  }

  function cancelAllTimers() {
    for (const id of incidentRuntime.keys()) {
      cancelIncidentTimers(id);
    }
    incidentRuntime.clear();
  }

  function getCurrentIncident() {
    return activeIncidents.find(i => i.id === currentIncidentId) || null;
  }

  function getPhoneForIncident(inc) {
    if (!inc) return null;
    if (ephemeralPhones.has(inc.id)) return ephemeralPhones.get(inc.id);
    if (inc.profile?.id) {
      const rec = database.getContactPhoneByProfileId(inc.profile.id);
      if (rec?.mob) return rec.mob;
    }
    return null;
  }

  function buildEventPayload() {
    const cur = getCurrentIncident();
    const snap = getRuntimeSnapshot(cur?.id);
    const dashboard = database.getDashboardSummary();
    return {
      incident: cur,
      ambProgress: snap.ambProgress,
      slaRemainingSec: snap.slaRemainingSec,
      dashboard,
      metrics: dashboard.metrics,
      serverTime: Date.now()
    };
  }

  function broadcast() {
    if (sseClients.size === 0) return;
    const payload = `data: ${JSON.stringify(buildEventPayload())}\n\n`;
    for (const res of sseClients) {
      if (res.writableEnded || res.destroyed) {
        sseClients.delete(res);
        continue;
      }
      try {
        res.write(payload);
      } catch {
        sseClients.delete(res);
      }
    }
  }

  const sseHeartbeat = setInterval(() => {
    for (const res of sseClients) {
      if (res.writableEnded || res.destroyed) {
        sseClients.delete(res);
        continue;
      }
      try {
        res.write(": heartbeat\n\n");
      } catch {
        sseClients.delete(res);
      }
    }
  }, SSE_HEARTBEAT_MS);
  if (typeof sseHeartbeat.unref === "function") sseHeartbeat.unref();

  function persistAndBroadcast(inc) {
    if (inc) database.upsertIncident(inc);
    broadcast();
  }

  function scheduleDeliveryTick(inc) {
    const rt = getOrCreateRuntime(inc.id);
    if (rt.deliveryTimer) clearTimeout(rt.deliveryTimer);
    const token = rt.token;
    rt.deliveryTimer = setTimeout(() => {
      rt.deliveryTimer = null;
      if (rt.token !== token) return;
      if (inc.ambulance?.assigned || inc.overallStatus === "CLOSED") return;
      const check = validateHandoffAction(inc, { type: "HOSPITAL_DELIVERED" });
      if (!check.ok) return;
      advanceHandoff(inc, { type: "HOSPITAL_DELIVERED" });
      persistAndBroadcast(inc);
    }, 1000);
    if (typeof rt.deliveryTimer.unref === "function") rt.deliveryTimer.unref();
  }

  function startSlaTimer(inc, initialSec) {
    const rt = getOrCreateRuntime(inc.id);
    if (rt.slaInterval) clearInterval(rt.slaInterval);
    const token = rt.token;
    let activeWindowSec = Math.max(1, Math.round(initialSec));
    rt.slaRemainingSec = activeWindowSec;

    rt.slaInterval = setInterval(() => {
      if (rt.token !== token) {
        clearInterval(rt.slaInterval);
        rt.slaInterval = null;
        return;
      }
      if (
        inc.ambulance?.assigned ||
        inc.overallStatus === "CLOSED" ||
        inc.overallStatus === "ALL_HOSPITALS_EXHAUSTED_CALL_108" ||
        inc.overallStatus === "NO_TRAUMA_MATCH_CALL_108" ||
        inc.overallStatus === "AMBULANCE_ARRIVED" ||
        inc.overallStatus === "COMPLETED"
      ) {
        clearInterval(rt.slaInterval);
        rt.slaInterval = null;
        rt.slaRemainingSec = 0;
        broadcast();
        return;
      }
      rt.slaRemainingSec -= 1;
      if (rt.slaRemainingSec <= 0) {
        advanceHandoff(inc, {
          type: "HOSPITAL_NO_REPLY_OR_DECLINE",
          declined: false,
          reason: `${activeWindowSec}s server SLA timeout`
        });
        if (inc.overallStatus === "ALL_HOSPITALS_EXHAUSTED_CALL_108") {
          clearInterval(rt.slaInterval);
          rt.slaInterval = null;
          rt.slaRemainingSec = 0;
        } else {
          activeWindowSec = defaultSlaSec;
          rt.slaRemainingSec = defaultSlaSec;
          scheduleDeliveryTick(inc);
        }
        persistAndBroadcast(inc);
      } else {
        broadcast();
      }
    }, 1000);
    if (typeof rt.slaInterval.unref === "function") rt.slaInterval.unref();
  }

  function scheduleSmsDispatch(inc, { forceSmsFail = false, language = "en" } = {}) {
    const rt = getOrCreateRuntime(inc.id);
    if (rt.smsTimer) clearTimeout(rt.smsTimer);
    const token = rt.token;

    rt.smsTimer = setTimeout(async () => {
      rt.smsTimer = null;
      if (rt.token !== token || inc.overallStatus === "CLOSED") return;
      try {
        const lang = language === "hi" || language === "gu" ? language : "en";
        const toPhone = getPhoneForIncident(inc);
        const reportBody = inc.reports?.[lang] || inc.reports?.en || "Road accident alert.";
        const mapUrl = isValidCoord(inc.here)
          ? `https://maps.google.com/?q=${inc.here.lat.toFixed(5)},${inc.here.lon.toFixed(5)}`
          : "";
        const smsMsg = `GoldenGap ${inc.id}: ${reportBody}${mapUrl ? ` Map: ${mapUrl}` : ""}`;

        if (forceSmsFail) {
          const voice = await dispatchFamilyVoiceFallback({ toPhone, message: reportBody, language: lang });
          if (rt.token !== token || inc.overallStatus === "CLOSED") return;
          advanceHandoff(inc, {
            type: "FAMILY_SMS_FAILED",
            realFailure: false,
            reason: "Simulated DLT/carrier drop",
            voiceStatus: voice.voiceStatus,
            voiceMode: voice.provider,
            voiceError: voice.error
          });
        } else {
          const gw = await dispatchFamilySms({ toPhone, message: smsMsg, language: lang, incidentId: inc.id, mapUrl });
          if (rt.token !== token || inc.overallStatus === "CLOSED") return;

          if (gw.ok && !gw.simulated) {
            inc.familyAlert.smsStatus = "GATEWAY_SENT";
            inc.familyAlert.deliveredAtMs = Date.now();
            inc.events.push({
              atMs: Date.now(),
              step: "FAMILY_DELIVERY_STATUS",
              status: `SENT_${gw.provider.toUpperCase()}`,
              detail: `SMS dispatched via ${gw.provider}${gw.dltCompliant === false ? " (non-DLT sandbox)" : ""} to ${inc.familyAlert.maskedPhone}`
            });
          } else if (gw.ok && gw.simulated) {
            advanceHandoff(inc, { type: "FAMILY_SMS_DELIVERED" });
          } else {
            const voice = await dispatchFamilyVoiceFallback({ toPhone, message: reportBody, language: lang });
            if (rt.token !== token || inc.overallStatus === "CLOSED") return;
            advanceHandoff(inc, {
              type: "FAMILY_SMS_FAILED",
              realFailure: true,
              reason: gw.error || "SMS gateway error",
              voiceStatus: voice.voiceStatus,
              voiceMode: voice.provider,
              voiceError: voice.error
            });
          }
        }
        persistAndBroadcast(inc);
      } catch (err) {
        if (rt.token !== token || inc.overallStatus === "CLOSED") return;
        advanceHandoff(inc, {
          type: "FAMILY_SMS_FAILED",
          realFailure: true,
          reason: err?.message || "Unexpected SMS dispatch error",
          voiceStatus: "SIMULATED_TRIGGERED_FALLBACK",
          voiceMode: "voice-simulator"
        });
        persistAndBroadcast(inc);
      }
    }, 1400);
    if (typeof rt.smsTimer.unref === "function") rt.smsTimer.unref();
  }

  function startAmbulanceDrive(inc) {
    cancelSlaAndDelivery(inc.id);
    const rt = getOrCreateRuntime(inc.id);
    if (rt.ambTimer) clearTimeout(rt.ambTimer);
    const token = rt.token;
    rt.driving = true;
    const ackHosp = inc.hospitals.find(h => h.handoffStatus === "ACKNOWLEDGED") || inc.hospitals[inc.activeHospitalIndex];
    let step = Math.max(0, Math.round(rt.ambProgress * 12));

    const tick = () => {
      rt.ambTimer = null;
      if (rt.token !== token || inc.overallStatus === "CLOSED" || inc.ambulance?.status === "Arrived" || inc.ambulance?.status === "Completed") {
        rt.driving = false;
        return;
      }
      rt.ambProgress = step / 12;
      if (ackHosp && isValidCoord(inc.here)) {
        const lat = ackHosp.lat + (inc.here.lat - ackHosp.lat) * rt.ambProgress;
        const lon = ackHosp.lon + (inc.here.lon - ackHosp.lon) * rt.ambProgress;
        inc.ambulance.currentLat = Number(lat.toFixed(5));
        inc.ambulance.currentLon = Number(lon.toFixed(5));
      }
      if (step < 12) {
        persistAndBroadcast(inc);
        step += 1;
        rt.ambTimer = setTimeout(tick, ambStepMs);
        if (typeof rt.ambTimer.unref === "function") rt.ambTimer.unref();
      } else {
        rt.driving = false;
        advanceHandoff(inc, { type: "AMBULANCE_STATUS", status: "Arrived" });
        persistAndBroadcast(inc);
      }
    };
    tick();
  }

  function resumeInFlightTimers() {
    const now = Date.now();
    for (const inc of activeIncidents) {
      if (
        inc.overallStatus === "CLOSED" ||
        inc.overallStatus === "AMBULANCE_ARRIVED" ||
        inc.overallStatus === "COMPLETED" ||
        inc.overallStatus === "ALL_HOSPITALS_EXHAUSTED_CALL_108" ||
        inc.overallStatus === "NO_TRAUMA_MATCH_CALL_108"
      ) {
        continue;
      }
      if (!inc.ambulance?.assigned) {
        const active = inc.hospitals?.[inc.activeHospitalIndex];
        const baseMs = active?.sentAtMs || inc.createdAtMs || now;
        const elapsedSec = Math.max(0, Math.floor((now - baseMs) / 1000));
        const remaining = Math.max(1, defaultSlaSec - elapsedSec);
        if (active?.handoffStatus === "SENT") {
          scheduleDeliveryTick(inc);
        }
        startSlaTimer(inc, remaining);
      } else if (inc.ambulance?.status === "En route" && isValidCoord(inc.here)) {
        startAmbulanceDrive(inc);
      }
    }
  }

  resumeInFlightTimers();

  // --- API Routes ---
  app.get("/api/health", (req, res) => {
    const dltConfigured = Boolean(
      process.env.FAST2SMS_API_KEY &&
      process.env.FAST2SMS_DLT_SENDER_ID &&
      process.env.FAST2SMS_DLT_MESSAGE_ID
    );
    const voiceEnabled = Boolean(
      process.env.TWILIO_VOICE_ENABLED === "true" &&
      process.env.TWILIO_ACCOUNT_SID &&
      process.env.TWILIO_AUTH_TOKEN &&
      process.env.TWILIO_FROM_NUMBER
    );
    res.json({
      ok: true,
      service: "GoldenGap AI Node.js + SQLite Coordination API",
      hospitals: CORRIDOR_HOSPITALS.length,
      activeIncidents: activeIncidents.filter(i => i.overallStatus !== "CLOSED").length,
      authEnabled: Boolean(coordinatorApiKey),
      dltConfigured,
      voiceEnabled,
      aiConfigured: Boolean(process.env.OPENAI_API_KEY)
    });
  });

  app.get("/api/bootstrap", (req, res) => {
    const authed = isAuthorizedCoordinator(req);
    const cur = authed ? getCurrentIncident() : null;
    const snap = getRuntimeSnapshot(cur?.id);
    const dashboard = authed ? database.getDashboardSummary() : null;
    const metrics = dashboard ? dashboard.metrics : database.getMetricsSummary();
    res.json({
      corridorCenter: CORRIDOR_CENTER,
      sampleProfile: redactedSampleProfile,
      hospitals: CORRIDOR_HOSPITALS,
      excludedHospitals: baseExcludedHospitals,
      presets: SCENARIO_PRESETS,
      ambulanceStatuses: AMBULANCE_STATUSES,
      statuses: AMBULANCE_STATUSES,
      incident: cur,
      current: cur,
      ambProgress: snap.ambProgress,
      slaRemainingSec: snap.slaRemainingSec,
      authEnabled: Boolean(coordinatorApiKey),
      dashboard,
      metrics
    });
  });

  app.get("/api/dashboard", requireCoordinatorAuth, (req, res) => {
    res.json(database.getDashboardSummary());
  });

  app.get("/api/metrics", (req, res) => {
    res.json(database.getMetricsSummary());
  });

  app.get("/api/incidents/current", (req, res) => {
    const authed = isAuthorizedCoordinator(req);
    const requestedId = req.query?.incidentId ? String(req.query.incidentId).trim() : null;
    const inc = requestedId
      ? (activeIncidents.find(i => i.id === requestedId) || null)
      : (authed ? getCurrentIncident() : null);
    const snap = getRuntimeSnapshot(inc?.id);

    let nearbyActiveId = null;
    const qLat = Number(req.query?.lat);
    const qLon = Number(req.query?.lon);
    if (req.query?.lat !== undefined && req.query?.lon !== undefined && isValidCoord({ lat: qLat, lon: qLon })) {
      nearbyActiveId = findNearbyIncident(activeIncidents, { lat: qLat, lon: qLon }, Date.now())?.id || null;
    } else if (authed) {
      const anyActive = activeIncidents.find(i =>
        i.overallStatus !== "CLOSED" &&
        i.overallStatus !== "AMBULANCE_ARRIVED" &&
        i.overallStatus !== "COMPLETED" &&
        i.overallStatus !== "ALL_HOSPITALS_EXHAUSTED_CALL_108" &&
        i.overallStatus !== "NO_TRAUMA_MATCH_CALL_108"
      );
      nearbyActiveId = anyActive?.id || null;
    }

    const dashboard = authed ? database.getDashboardSummary() : null;
    const metrics = dashboard ? dashboard.metrics : database.getMetricsSummary();
    res.json({
      incident: inc,
      nearbyActiveId,
      excludedHospitals: inc?.excludedHospitals || baseExcludedHospitals,
      ambProgress: snap.ambProgress,
      slaRemainingSec: snap.slaRemainingSec,
      dashboard,
      metrics,
      serverTime: Date.now()
    });
  });

  app.get("/api/incidents/:id", requireCoordinatorAuth, (req, res) => {
    const inc = activeIncidents.find(i => i.id === req.params.id);
    if (!inc) return res.status(404).json({ error: "Incident not found" });
    const snap = getRuntimeSnapshot(inc.id);
    res.json({
      incident: inc,
      excludedHospitals: inc.excludedHospitals || baseExcludedHospitals,
      ambProgress: snap.ambProgress,
      slaRemainingSec: snap.slaRemainingSec
    });
  });

  app.get("/api/events", requireCoordinatorAuth, sseLimiter.middleware, (req, res) => {
    if (sseClients.size >= MAX_SSE_CLIENTS) {
      return res.status(429).json({ error: "Too many active SSE subscribers" });
    }
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive"
    });
    res.write(`data: ${JSON.stringify(buildEventPayload())}\n\n`);
    sseClients.add(res);
    req.on("close", () => sseClients.delete(res));
    req.on("error", () => sseClients.delete(res));
  });

  app.post("/api/profiles/otp/send", writeLimiter.middleware, async (req, res, next) => {
    try {
      const mob = String(req.body?.mob || "").replace(/\D/g, "");
      if (!isValidIndianMobile(mob)) {
        return res.status(400).json({ error: "Valid 10-digit Indian mobile number starting with 6-9 is required." });
      }
      const code = String(crypto.randomInt(100000, 1000000));
      pendingOtps.set(mob, {
        code,
        expiresAtMs: Date.now() + 5 * 60 * 1000,
        verified: false,
        attempts: 0
      });
      const msg = `GoldenGap AI verification OTP: ${code}. Valid for 5 minutes.`;
      const gw = await dispatchFamilySms({ toPhone: mob, message: msg, language: "en" });
      res.json({
        ok: true,
        maskedPhone: maskPhone(mob),
        simulated: Boolean(gw.simulated),
        provider: gw.provider,
        ...(gw.simulated ? { demoOtp: code } : {})
      });
    } catch (err) {
      next(err);
    }
  });

  app.post("/api/profiles/otp/verify", writeLimiter.middleware, (req, res) => {
    const mob = String(req.body?.mob || "").replace(/\D/g, "");
    const otp = String(req.body?.otp || "").replace(/\D/g, "");
    if (!isValidIndianMobile(mob)) {
      return res.status(400).json({ error: "Valid 10-digit Indian mobile number is required." });
    }
    if (!/^\d{6}$/.test(otp)) {
      return res.status(400).json({ error: "Enter the 6-digit OTP code." });
    }
    const entry = pendingOtps.get(mob);
    if (!entry) {
      return res.status(400).json({ error: "No OTP requested for this number. Tap Send OTP first." });
    }
    if (Date.now() > entry.expiresAtMs) {
      pendingOtps.delete(mob);
      return res.status(400).json({ error: "OTP expired. Please request a new OTP." });
    }
    entry.attempts += 1;
    if (entry.attempts > 5) {
      pendingOtps.delete(mob);
      return res.status(429).json({ error: "Too many failed OTP attempts. Please request a new OTP." });
    }
    if (entry.code !== otp) {
      return res.status(400).json({ error: "Incorrect OTP code. Please check and retry." });
    }
    entry.verified = true;
    res.json({ ok: true, verified: true, maskedPhone: maskPhone(mob) });
  });

  app.post("/api/profiles", writeLimiter.middleware, (req, res) => {
    const p = req.body || {};
    const name = String(p.name || "").trim();
    const fam = String(p.fam || "").trim();
    const blood = String(p.blood ?? "").trim();
    const rel = String(p.rel || "").trim();
    const mob = String(p.mob || "").replace(/\D/g, "");
    const alt = String(p.alt || "").replace(/\D/g, "");

    if (!name || name.length > 80) {
      return res.status(400).json({ error: "Valid name (1-80 characters) is required." });
    }
    if (!fam || fam.length > 80) {
      return res.status(400).json({ error: "Valid family contact name (1-80 characters) is required." });
    }
    if (!VALID_BLOOD_GROUPS.has(blood)) {
      return res.status(400).json({ error: "Blood group must be blank or one of A+, A-, B+, B-, AB+, AB-, O+, O-." });
    }
    if (!isValidIndianMobile(mob)) {
      return res.status(400).json({ error: "Valid 10-digit Indian mobile number starting with 6-9 is required." });
    }
    if (p.alt !== undefined && String(p.alt).trim() !== "" && !isValidIndianMobile(alt)) {
      return res.status(400).json({ error: "Alternate mobile number must be empty or a valid 10-digit Indian mobile number." });
    }
    if (alt && alt === mob) {
      return res.status(400).json({ error: "Alternate mobile number must be different from the primary mobile number." });
    }
    if (p.consent !== true) {
      return res.status(400).json({ error: "Explicit consent is required to store emergency profile and share active SOS location." });
    }

    const saved = database.saveProfile({
      id: p.id,
      name,
      blood,
      fam,
      rel: rel.slice(0, 40),
      mob,
      alt: alt ? alt : "",
      consent: true,
      consentAtMs: Date.now()
    });
    res.status(201).json({ ok: true, profile: saved });
  });

  app.post("/api/reports/generate", reportLimiter.middleware, async (req, res, next) => {
    try {
      const result = await generateEmergencyReportWithOptionalAi(req.body || {});
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  app.post("/api/incidents/cancelled", writeLimiter.middleware, (req, res) => {
    const body = req.body || {};
    const whoRaw = String(body.who || "").toLowerCase();
    const reporterRole = whoRaw === "other" || whoRaw === "others" || whoRaw === "witness"
      ? "Witness"
      : "Victim";
    const elapsed = Number(body.elapsedBeforeCancelMs);
    database.recordFalseAlarm({
      reporterName: String(body.reporterName || "Reporter").trim().slice(0, 80) || "Reporter",
      reporterRole,
      elapsedBeforeCancelMs: Number.isFinite(elapsed) && elapsed >= 0 && elapsed <= 60000 ? elapsed : null,
      reason: String(body.reason || "Cancelled during 4-second false-alarm countdown").trim().slice(0, 200)
    });
    broadcast();
    res.status(201).json({ ok: true, dashboard: isAuthorizedCoordinator(req) ? database.getDashboardSummary() : null });
  });

  app.post("/api/incidents", writeLimiter.middleware, (req, res) => {
    const body = req.body || {};

    // Strict coordinate validation: never silently fake CORRIDOR_CENTER when GPS is missing!
    let here = null;
    if (body.here !== undefined && body.here !== null) {
      if (!isValidCoord(body.here)) {
        return res.status(400).json({ error: "Invalid here coordinates: lat must be finite -90..90 and lon must be finite -180..180." });
      }
      here = { lat: Number(body.here.lat), lon: Number(body.here.lon) };
    }
    const gpsReal = Boolean(here && (body.gpsReal ?? body.gpsAvailable));

    // Resolve profile and verify explicit consent
    const storedProfile = body.profileId ? database.getProfileById(body.profileId) : null;
    const storedPhone = body.profileId ? database.getContactPhoneByProfileId(body.profileId) : null;
    const rawBodyProfile = body.profile && typeof body.profile === "object" ? body.profile : null;
    const consentGranted = body.consent === true || storedProfile?.consent === true || rawBodyProfile?.consent === true;
    if (!consentGranted) {
      return res.status(400).json({ error: "Explicit emergency location consent (consent: true) is required." });
    }

    const effectiveProfile = rawBodyProfile
      ? {
          ...(storedProfile || {}),
          ...rawBodyProfile,
          id: storedProfile?.id || rawBodyProfile.id || undefined,
          consent: true,
          consentAtMs: storedProfile?.consentAtMs || Date.now()
        }
      : (storedProfile || { ...redactedSampleProfile, consent: true, consentAtMs: Date.now() });

    const roadType = body.roadType === "rural" ? "rural" : "highway";
    const triage = analyzeIncident({
      flags: body.flags || {},
      note: body.note || "",
      roadType
    });
    const { eligible: ranked, excluded } = splitHospitals(here, CORRIDOR_HOSPITALS, triage, roadType);
    const now = Date.now();
    const id = generateIncidentId();
    const nearbyBefore = gpsReal ? findNearbyIncident(activeIncidents, here, now) : null;

    const resCluster = clusterOrCreateIncident(activeIncidents, {
      id,
      here,
      gpsReal,
      gpsAvailable: gpsReal,
      manualLandmark: body.manualLandmark || "",
      profile: effectiveProfile,
      who: body.who,
      affectedPersons: body.affectedPersons || "unknown",
      note: body.note || "",
      flags: body.flags || {},
      roadType,
      triage,
      rankedHospitals: ranked,
      excludedHospitals: excluded,
      hospitalCatalog: CORRIDOR_HOSPITALS,
      clientMetrics: body.clientMetrics,
      forceSeparate: body.mergeDecision === "separate",
      nowMs: now
    });

    const inc = resCluster.incident;
    currentIncidentId = inc.id;

    if (!resCluster.merged) {
      const dispatchPhone = rawBodyProfile?.mob || storedPhone?.mob || null;
      if (dispatchPhone) ephemeralPhones.set(inc.id, String(dispatchPhone));
      scheduleDeliveryTick(inc);
      scheduleSmsDispatch(inc, {
        forceSmsFail: Boolean(body.forceSmsFail),
        language: body.language || "en"
      });
      startSlaTimer(inc, body.forceNoReplyFirst ? Math.min(4, defaultSlaSec) : defaultSlaSec);
    }

    persistAndBroadcast(inc);
    const snap = getRuntimeSnapshot(inc.id);
    res.status(resCluster.merged ? 200 : 201).json({
      merged: resCluster.merged,
      duplicateReporter: Boolean(resCluster.duplicateReporter),
      severityUpgraded: Boolean(resCluster.severityUpgraded),
      nearbyActiveId: nearbyBefore?.id || null,
      incident: inc,
      excludedHospitals: inc.excludedHospitals || excluded,
      slaRemainingSec: snap.slaRemainingSec
    });
  });

  app.post("/api/incidents/:id/witness", writeLimiter.middleware, (req, res) => {
    const inc = activeIncidents.find(i => i.id === req.params.id);
    if (!inc) return res.status(404).json({ error: "Incident not found" });
    if (
      inc.overallStatus === "CLOSED" ||
      inc.overallStatus === "AMBULANCE_ARRIVED" ||
      inc.overallStatus === "COMPLETED"
    ) {
      return res.status(409).json({ error: `Cannot attach witness report to incident in state ${inc.overallStatus}` });
    }

    const body = req.body || {};
    const mode = body.mode === "separate" ? "separate" : "merge";
    const witnessName = String(body.name || "").trim().slice(0, 80) || `Witness #${inc.witnessCount + 1}`;
    const witnessFlags = body.flags && typeof body.flags === "object" ? body.flags : {};
    const witnessNote = String(body.note || "").trim().slice(0, 500);
    const witnessRoadType = body.roadType === "rural" ? "rural" : (inc.roadType || "highway");

    let witnessHere = null;
    if (body.here !== undefined && body.here !== null) {
      if (!isValidCoord(body.here)) {
        return res.status(400).json({ error: "Invalid witness coordinates" });
      }
      witnessHere = { lat: Number(body.here.lat), lon: Number(body.here.lon) };
    }
    const witnessGpsReal = Boolean(witnessHere && (body.gpsReal ?? body.gpsAvailable ?? true));

    // Never copy Aarav Patel's sample phone onto a witness report!
    const witnessProfile = {
      id: body.profileId ? String(body.profileId).slice(0, 80) : `witness-${crypto.randomBytes(3).toString("hex")}`,
      name: witnessName,
      blood: "",
      fam: String(body.fam || "Not provided").slice(0, 80),
      rel: "",
      consent: Boolean(body.consent),
      consentAtMs: body.consent ? Date.now() : null,
      maskedMob: body.mob ? undefined : "****",
      mob: body.mob || undefined
    };

    const triage = analyzeIncident({
      flags: witnessFlags,
      note: witnessNote,
      roadType: witnessRoadType
    });

    if (mode === "separate") {
      const sepHere = witnessHere;
      const { eligible: ranked, excluded } = splitHospitals(sepHere, CORRIDOR_HOSPITALS, triage, witnessRoadType);
      const sepId = generateIncidentId();
      const sepResult = clusterOrCreateIncident(activeIncidents, {
        id: sepId,
        here: sepHere,
        gpsReal: witnessGpsReal,
        gpsAvailable: witnessGpsReal,
        manualLandmark: body.manualLandmark || inc.manualLandmark || "",
        profile: witnessProfile,
        who: "other",
        affectedPersons: body.affectedPersons || "unknown",
        note: witnessNote,
        flags: witnessFlags,
        roadType: witnessRoadType,
        triage,
        rankedHospitals: ranked,
        excludedHospitals: excluded,
        hospitalCatalog: CORRIDOR_HOSPITALS,
        forceSeparate: true,
        nowMs: Date.now()
      });
      const sepInc = sepResult.incident;
      currentIncidentId = sepInc.id;
      if (body.mob) ephemeralPhones.set(sepInc.id, String(body.mob));
      scheduleDeliveryTick(sepInc);
      scheduleSmsDispatch(sepInc, { forceSmsFail: Boolean(body.forceSmsFail), language: body.language || "en" });
      startSlaTimer(sepInc, defaultSlaSec);
      persistAndBroadcast(sepInc);
      const snap = getRuntimeSnapshot(sepInc.id);
      return res.status(201).json({
        merged: false,
        incident: sepInc,
        excludedHospitals: sepInc.excludedHospitals || excluded,
        slaRemainingSec: snap.slaRemainingSec
      });
    }

    // Merge DIRECTLY into the targeted `:id` incident (never hijack another incident!).
    const mergeResult = mergeWitnessIntoIncident(inc, {
      here: witnessHere,
      gpsReal: witnessGpsReal,
      profile: witnessProfile,
      flags: witnessFlags,
      note: witnessNote,
      roadType: witnessRoadType,
      triage,
      hospitalCatalog: CORRIDOR_HOSPITALS
    }, Date.now());
    persistAndBroadcast(inc);
    res.json({
      merged: true,
      duplicateReporter: mergeResult.duplicateReporter,
      severityUpgraded: mergeResult.severityUpgraded,
      incident: inc,
      excludedHospitals: inc.excludedHospitals || baseExcludedHospitals
    });
  });

  app.post("/api/incidents/:id/location", writeLimiter.middleware, (req, res) => {
    const inc = activeIncidents.find(i => i.id === req.params.id);
    if (!inc) return res.status(404).json({ error: "Incident not found" });

    const action = {
      type: "LOCATION_UPDATED",
      here: req.body?.here,
      gpsReal: req.body?.gpsReal,
      gpsAvailable: req.body?.gpsAvailable,
      manualLandmark: req.body?.manualLandmark,
      hospitalCatalog: CORRIDOR_HOSPITALS
    };
    const check = validateHandoffAction(inc, action);
    if (!check.ok) return res.status(check.status).json({ error: check.error });

    advanceHandoff(inc, action);
    persistAndBroadcast(inc);
    res.json({ incident: inc, excludedHospitals: inc.excludedHospitals || baseExcludedHospitals });
  });

  app.post("/api/incidents/:id/ack", writeLimiter.middleware, requireCoordinatorAuth, (req, res) => {
    const inc = activeIncidents.find(i => i.id === req.params.id);
    if (!inc) return res.status(404).json({ error: "Incident not found" });

    const requestedStatus = req.body?.status || "Assigned";
    const action = {
      type: "HOSPITAL_ACK_AND_ASSIGN",
      unitId: req.body?.unitId,
      status: requestedStatus
    };
    const check = validateHandoffAction(inc, action);
    if (!check.ok) return res.status(check.status).json({ error: check.error });

    cancelSlaAndDelivery(inc.id);
    advanceHandoff(inc, action);

    if (req.body?.autoEnRoute === true) {
      advanceHandoff(inc, { type: "AMBULANCE_STATUS", status: "En route" });
      persistAndBroadcast(inc);
      startAmbulanceDrive(inc);
    } else {
      persistAndBroadcast(inc);
    }

    res.json({ incident: inc });
  });

  app.post("/api/incidents/:id/decline", writeLimiter.middleware, requireCoordinatorAuth, (req, res) => {
    const inc = activeIncidents.find(i => i.id === req.params.id);
    if (!inc) return res.status(404).json({ error: "Incident not found" });

    const action = {
      type: "HOSPITAL_NO_REPLY_OR_DECLINE",
      declined: true,
      reason: req.body?.reason || "Emergency department full (DEMO decline)"
    };
    const check = validateHandoffAction(inc, action);
    if (!check.ok) return res.status(check.status).json({ error: check.error });

    cancelSlaAndDelivery(inc.id);
    advanceHandoff(inc, action);
    if (inc.overallStatus !== "ALL_HOSPITALS_EXHAUSTED_CALL_108") {
      scheduleDeliveryTick(inc);
      startSlaTimer(inc, defaultSlaSec);
    }
    persistAndBroadcast(inc);
    res.json({ incident: inc, slaRemainingSec: getRuntimeSnapshot(inc.id).slaRemainingSec });
  });

  app.post("/api/incidents/:id/ambulance/status", writeLimiter.middleware, requireCoordinatorAuth, (req, res) => {
    const inc = activeIncidents.find(i => i.id === req.params.id);
    if (!inc) return res.status(404).json({ error: "Incident not found" });

    const action = {
      type: "AMBULANCE_STATUS",
      status: req.body?.status,
      lat: req.body?.lat,
      lon: req.body?.lon
    };
    const check = validateHandoffAction(inc, action);
    if (!check.ok) return res.status(check.status).json({ error: check.error });

    const rt = getOrCreateRuntime(inc.id);
    if (action.status === "Arrived" || action.status === "Completed") {
      if (rt.ambTimer) { clearTimeout(rt.ambTimer); rt.ambTimer = null; }
      rt.driving = false;
      if (action.status === "Arrived") rt.ambProgress = 1;
    }

    advanceHandoff(inc, action);
    persistAndBroadcast(inc);

    if (action.status === "En route" && !rt.driving && isValidCoord(inc.here)) {
      startAmbulanceDrive(inc);
    }
    res.json({ incident: inc, ambProgress: rt.ambProgress });
  });

  app.post("/api/incidents/:id/sms-fail", writeLimiter.middleware, async (req, res, next) => {
    try {
      const inc = activeIncidents.find(i => i.id === req.params.id);
      if (!inc) return res.status(404).json({ error: "Incident not found" });

      const check = validateHandoffAction(inc, { type: "FAMILY_SMS_FAILED" });
      if (!check.ok) return res.status(check.status).json({ error: check.error });

      const rt = getOrCreateRuntime(inc.id);
      if (rt.smsTimer) { clearTimeout(rt.smsTimer); rt.smsTimer = null; }

      const lang = req.body?.language === "hi" || req.body?.language === "gu" ? req.body.language : "en";
      const toPhone = getPhoneForIncident(inc);
      const voice = await dispatchFamilyVoiceFallback({
        toPhone,
        message: inc.reports?.[lang] || inc.reports?.en || "Emergency road accident alert.",
        language: lang
      });

      advanceHandoff(inc, {
        type: "FAMILY_SMS_FAILED",
        realFailure: Boolean(req.body?.realFailure),
        reason: req.body?.reason || "Simulated DLT carrier timeout",
        voiceStatus: voice.voiceStatus,
        voiceMode: voice.provider,
        voiceError: voice.error
      });
      persistAndBroadcast(inc);
      res.json({ incident: inc });
    } catch (err) {
      next(err);
    }
  });

  app.post("/api/incidents/:id/resubmit", writeLimiter.middleware, (req, res) => {
    const inc = activeIncidents.find(i => i.id === req.params.id);
    if (!inc) return res.status(404).json({ error: "Incident not found" });

    const check = validateHandoffAction(inc, { type: "INCIDENT_RESUBMIT" });
    if (!check.ok) return res.status(check.status).json({ error: check.error });

    cancelSlaAndDelivery(inc.id);
    advanceHandoff(inc, { type: "INCIDENT_RESUBMIT" });
    scheduleDeliveryTick(inc);
    startSlaTimer(inc, defaultSlaSec);
    persistAndBroadcast(inc);
    res.json({ incident: inc, slaRemainingSec: getRuntimeSnapshot(inc.id).slaRemainingSec });
  });

  app.post("/api/incidents/:id/close", writeLimiter.middleware, requireCoordinatorAuth, (req, res) => {
    const inc = activeIncidents.find(i => i.id === req.params.id);
    if (!inc) return res.status(404).json({ error: "Incident not found" });

    const check = validateHandoffAction(inc, { type: "INCIDENT_CLOSED" });
    if (!check.ok) return res.status(check.status).json({ error: check.error });

    cancelIncidentTimers(inc.id);
    ephemeralPhones.delete(inc.id);
    advanceHandoff(inc, {
      type: "INCIDENT_CLOSED",
      reason: req.body?.reason || "Closed by coordinator/reporter; exact coordinates redacted; audit timeline preserved"
    });
    if (currentIncidentId === inc.id) {
      currentIncidentId = activeIncidents.find(i => i.id !== inc.id && i.overallStatus !== "CLOSED")?.id || null;
    }
    persistAndBroadcast(inc);
    res.json({ incident: inc, dashboard: database.getDashboardSummary() });
  });

  app.post("/api/select-incident/:id", requireCoordinatorAuth, (req, res) => {
    const inc = activeIncidents.find(i => i.id === req.params.id);
    if (!inc) return res.status(404).json({ error: "Incident not found" });
    currentIncidentId = inc.id;
    broadcast();
    res.json({ incident: inc });
  });

  app.post("/api/reset", writeLimiter.middleware, requireCoordinatorAuth, (req, res) => {
    cancelAllTimers();
    ephemeralPhones.clear();
    if (req.body?.clearHistory) {
      database.clearAll();
      activeIncidents = [];
    } else {
      for (const inc of activeIncidents) {
        if (inc.overallStatus !== "CLOSED") {
          advanceHandoff(inc, { type: "INCIDENT_CLOSED", reason: "Session closed via reset; exact coordinates redacted; audit preserved" });
          database.upsertIncident(inc);
        }
      }
    }
    currentIncidentId = null;
    broadcast();
    res.json({ ok: true, dashboard: database.getDashboardSummary() });
  });

  // Explicit JSON 404 for unknown API endpoints
  app.all("/api/*", (req, res) => {
    res.status(404).json({ error: "API endpoint not found" });
  });

  // Serve built React app in production (npm start)
  const distDir = path.join(__dirname, "client", "dist");
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  // Global JSON error handler (never return HTML stack traces)
  app.use((err, req, res, _next) => {
    if (err instanceof SyntaxError && err.status === 400 && "body" in err) {
      return res.status(400).json({ error: "Invalid JSON payload" });
    }
    console.error("[server] Unhandled error:", err?.message || err);
    res.status(err?.status && err.status >= 400 && err.status < 600 ? err.status : 500).json({
      error: "Internal server error"
    });
  });

  app.closeTimers = () => {
    cancelAllTimers();
    ephemeralPhones.clear();
    clearInterval(sseHeartbeat);
    writeLimiter.stop();
    reportLimiter.stop();
    sseLimiter.stop();
    for (const res of sseClients) {
      try { res.end(); } catch {}
    }
    sseClients.clear();
    database.close();
  };

  return app;
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const port = Number(process.env.PORT) || 3000;
  const app = createApp();
  app.listen(port, "0.0.0.0", () => {
    console.log(`GoldenGap AI server running at http://localhost:${port}`);
    const nets = os.networkInterfaces();
    for (const list of Object.values(nets)) {
      for (const net of list || []) {
        if (net.family === "IPv4" && !net.internal) {
          console.log(`  Mobile LAN API: http://${net.address}:${port}`);
        }
      }
    }
  });
}

export { createApp };
