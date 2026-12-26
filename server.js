import path from "path";
import fs from "fs";
import os from "os";
import { fileURLToPath } from "url";
import express from "express";
import {
  CORRIDOR_CENTER,
  SAMPLE_FICTIONAL_PROFILE,
  CORRIDOR_HOSPITALS,
  SCENARIO_PRESETS,
  AMBULANCE_STATUSES,
  analyzeIncident,
  rankHospitals,
  findNearbyIncident,
  clusterOrCreateIncident,
  advanceHandoff
} from "./logic.js";
import { createDatabase } from "./server/db.js";
import { generateEmergencyReportWithOptionalAi } from "./server/aiReport.js";
import { dispatchFamilySms } from "./server/smsGateway.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function createApp(options = {}) {
  const defaultSlaSec = Number(options.slaSec || process.env.SLA_TIMEOUT_SEC || 8);
  const ambStepMs = Number(options.ambStepMs || process.env.AMB_STEP_MS || 900);
  const dbPath = options.dbPath || process.env.SQLITE_DB_PATH || "./data/goldengap.db";

  const database = createDatabase(dbPath);
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    if (req.method === "OPTIONS") return res.sendStatus(204);
    next();
  });

  // Load persisted incidents from SQLite on startup
  let activeIncidents = database.loadAllIncidents();
  let currentIncidentId = activeIncidents.find(i => i.overallStatus !== "CLOSED")?.id || null;
  let ambProgress = 0;
  let slaRemainingSec = 0;
  let slaInterval = null;
  let timers = [];
  const sseClients = new Set();

  function getCurrentIncident() {
    return activeIncidents.find(i => i.id === currentIncidentId) || null;
  }

  function clearRuntimeTimers() {
    timers.forEach(clearTimeout);
    timers = [];
    if (slaInterval) {
      clearInterval(slaInterval);
      slaInterval = null;
    }
    slaRemainingSec = 0;
  }

  function scheduleTimeout(ms, fn) {
    const t = setTimeout(fn, ms);
    timers.push(t);
    return t;
  }

  function broadcast() {
    const dashboard = database.getDashboardSummary();
    const payload = JSON.stringify({
      incident: getCurrentIncident(),
      ambProgress,
      slaRemainingSec,
      dashboard,
      serverTime: Date.now()
    });
    for (const res of sseClients) {
      res.write(`data: ${payload}\n\n`);
    }
  }

  function persistAndBroadcast(inc) {
    if (inc) database.upsertIncident(inc);
    broadcast();
  }

  function scheduleDeliveryTick(inc) {
    scheduleTimeout(1000, () => {
      if (!inc || inc.ambulance.assigned || inc.overallStatus === "CLOSED") return;
      advanceHandoff(inc, { type: "HOSPITAL_DELIVERED" });
      persistAndBroadcast(inc);
    });
  }

  function startSlaTimer(inc, initialSec) {
    if (slaInterval) clearInterval(slaInterval);
    slaRemainingSec = initialSec;
    broadcast();

    slaInterval = setInterval(() => {
      if (!inc || inc.ambulance.assigned || inc.overallStatus === "CLOSED" || inc.overallStatus === "ALL_HOSPITALS_EXHAUSTED_CALL_108") {
        clearInterval(slaInterval);
        slaInterval = null;
        slaRemainingSec = 0;
        broadcast();
        return;
      }
      slaRemainingSec -= 1;
      if (slaRemainingSec <= 0) {
        advanceHandoff(inc, {
          type: "HOSPITAL_NO_REPLY_OR_DECLINE",
          declined: false,
          reason: `${defaultSlaSec}s server SLA timeout`
        });
        if (inc.overallStatus === "ALL_HOSPITALS_EXHAUSTED_CALL_108") {
          clearInterval(slaInterval);
          slaInterval = null;
          slaRemainingSec = 0;
        } else {
          slaRemainingSec = defaultSlaSec;
          scheduleDeliveryTick(inc);
        }
        persistAndBroadcast(inc);
      } else {
        broadcast();
      }
    }, 1000);
  }

  function startAmbulanceDrive(inc) {
    if (slaInterval) {
      clearInterval(slaInterval);
      slaInterval = null;
    }
    slaRemainingSec = 0;
    ambProgress = 0;
    const ackHosp = inc.hospitals.find(h => h.handoffStatus === "ACKNOWLEDGED") || inc.hospitals[inc.activeHospitalIndex];
    let step = 0;

    const tick = () => {
      if (getCurrentIncident()?.id !== inc.id || inc.overallStatus === "CLOSED") return;
      ambProgress = step / 12;
      if (ackHosp) {
        const lat = ackHosp.lat + (inc.here.lat - ackHosp.lat) * ambProgress;
        const lon = ackHosp.lon + (inc.here.lon - ackHosp.lon) * ambProgress;
        inc.ambulance.currentLat = Number(lat.toFixed(5));
        inc.ambulance.currentLon = Number(lon.toFixed(5));
      }
      if (step < 12) {
        persistAndBroadcast(inc);
        step += 1;
        scheduleTimeout(ambStepMs, tick);
      } else {
        advanceHandoff(inc, { type: "AMBULANCE_STATUS", status: "Arrived" });
        persistAndBroadcast(inc);
      }
    };
    tick();
  }

  // --- API Routes ---
  app.get("/api/health", (req, res) => {
    res.json({
      ok: true,
      service: "GoldenGap AI Node.js + SQLite Coordination API",
      hospitals: CORRIDOR_HOSPITALS.length,
      activeIncidents: activeIncidents.filter(i => i.overallStatus !== "CLOSED").length
    });
  });

  app.get("/api/bootstrap", (req, res) => {
    res.json({
      corridorCenter: CORRIDOR_CENTER,
      sampleProfile: SAMPLE_FICTIONAL_PROFILE,
      hospitals: CORRIDOR_HOSPITALS,
      presets: SCENARIO_PRESETS,
      ambulanceStatuses: AMBULANCE_STATUSES,
      incident: getCurrentIncident(),
      ambProgress,
      slaRemainingSec,
      dashboard: database.getDashboardSummary()
    });
  });

  app.get("/api/dashboard", (req, res) => {
    res.json(database.getDashboardSummary());
  });

  app.get("/api/incidents/current", (req, res) => {
    const inc = getCurrentIncident();
    const nearby = inc && inc.overallStatus !== "CLOSED" ? inc.id : null;
    res.json({
      incident: inc,
      nearbyActiveId: nearby,
      ambProgress,
      slaRemainingSec,
      dashboard: database.getDashboardSummary(),
      serverTime: Date.now()
    });
  });

  app.get("/api/events", (req, res) => {
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive"
    });
    res.write(`data: ${JSON.stringify({
      incident: getCurrentIncident(),
      ambProgress,
      slaRemainingSec,
      dashboard: database.getDashboardSummary(),
      serverTime: Date.now()
    })}\n\n`);
    sseClients.add(res);
    req.on("close", () => sseClients.delete(res));
  });

  app.post("/api/profiles", (req, res) => {
    const p = req.body || {};
    if (!p.name || !p.fam || !/^\d{10}$/.test(String(p.mob || ""))) {
      return res.status(400).json({ error: "Valid name, family contact, and 10-digit mobile are required." });
    }
    database.saveProfile(p);
    res.status(201).json({ ok: true, profile: p });
  });

  app.post("/api/reports/generate", async (req, res) => {
    const result = await generateEmergencyReportWithOptionalAi(req.body || {});
    res.json(result);
  });

  app.post("/api/incidents/cancelled", (req, res) => {
    const body = req.body || {};
    database.recordFalseAlarm({
      reporterName: body.reporterName || "Reporter",
      reporterRole: body.who === "other" ? "Witness" : "Victim",
      reason: body.reason || "Cancelled during 4-second false-alarm countdown"
    });
    broadcast();
    res.status(201).json({ ok: true, dashboard: database.getDashboardSummary() });
  });

  app.post("/api/incidents", (req, res) => {
    const body = req.body || {};
    const here = body.here && typeof body.here.lat === "number"
      ? body.here
      : { lat: CORRIDOR_CENTER.lat, lon: CORRIDOR_CENTER.lon };
    const roadType = body.roadType === "rural" ? "rural" : "highway";
    const triage = analyzeIncident({
      flags: body.flags || {},
      note: body.note || "",
      roadType
    });
    const ranked = rankHospitals(here, CORRIDOR_HOSPITALS, triage, roadType);
    const now = Date.now();
    const id = "GG-" + String(now).slice(-5);
    const profile = body.profile || SAMPLE_FICTIONAL_PROFILE;

    // Check nearby active incident if caller did not already decide merge vs separate
    const nearby = findNearbyIncident(activeIncidents, here, now);
    if (nearby && body.mergeDecision === undefined) {
      // Default API behavior merges unless client passes mergeDecision explicitly
    }

    const resCluster = clusterOrCreateIncident(activeIncidents, {
      id,
      here,
      gpsReal: Boolean(body.gpsReal),
      manualLandmark: body.manualLandmark || "",
      profile,
      who: body.who === "other" ? "other" : "self",
      affectedPersons: body.affectedPersons || "unknown",
      note: body.note || "",
      triage,
      rankedHospitals: ranked,
      forceSeparate: body.mergeDecision === "separate",
      nowMs: now
    });

    const inc = resCluster.incident;
    currentIncidentId = inc.id;

    if (!resCluster.merged) {
      clearRuntimeTimers();
      ambProgress = 0;

      scheduleTimeout(1400, async () => {
        if (getCurrentIncident()?.id !== inc.id || inc.overallStatus === "CLOSED") return;
        if (body.forceSmsFail) {
          advanceHandoff(inc, { type: "FAMILY_SMS_FAILED", reason: "Simulated DLT/carrier drop" });
        } else {
          const mapUrl = `https://maps.google.com/?q=${inc.here.lat.toFixed(5)},${inc.here.lon.toFixed(5)}`;
          const smsMsg = `GoldenGap ${inc.id}: ${inc.reports?.en || "Road accident alert."} Map: ${mapUrl}`;
          const gw = await dispatchFamilySms({ toPhone: inc.profile?.mob, message: smsMsg });
          if (gw.simulated) {
            advanceHandoff(inc, { type: "FAMILY_SMS_DELIVERED" });
          } else if (gw.ok) {
            inc.familyAlert.smsStatus = "GATEWAY_SENT";
            inc.familyAlert.deliveredAtMs = Date.now();
            inc.events.push({
              atMs: Date.now(),
              step: "FAMILY_DELIVERY_STATUS",
              status: `SENT_${gw.provider.toUpperCase()}`,
              detail: `Real SMS dispatched via ${gw.provider} to ${inc.familyAlert.maskedPhone}`
            });
          } else {
            advanceHandoff(inc, { type: "FAMILY_SMS_FAILED", reason: gw.error || "Gateway error" });
          }
        }
        persistAndBroadcast(inc);
      });

      scheduleDeliveryTick(inc);
      startSlaTimer(inc, body.forceNoReplyFirst ? Math.min(4, defaultSlaSec) : defaultSlaSec);
    }

    persistAndBroadcast(inc);
    res.status(resCluster.merged ? 200 : 201).json({
      merged: resCluster.merged,
      incident: inc,
      slaRemainingSec
    });
  });

  app.post("/api/incidents/:id/witness", (req, res) => {
    const inc = activeIncidents.find(i => i.id === req.params.id);
    if (!inc) return res.status(404).json({ error: "Incident not found" });

    const mode = req.body?.mode || "merge";
    if (mode === "separate") {
      const separateHere = { lat: inc.here.lat + 0.0005, lon: inc.here.lon + 0.0004 };
      const triage = analyzeIncident({ note: req.body?.note || "Separate report near scene", roadType: "highway" });
      const ranked = rankHospitals(separateHere, CORRIDOR_HOSPITALS, triage, "highway");
      const sepResult = clusterOrCreateIncident(activeIncidents, {
        id: "GG-" + String(Date.now()).slice(-5),
        here: separateHere,
        gpsReal: true,
        manualLandmark: inc.manualLandmark,
        profile: { ...SAMPLE_FICTIONAL_PROFILE, name: req.body?.name || "Second Bystander" },
        who: "other",
        affectedPersons: req.body?.affectedPersons || "unknown",
        note: req.body?.note || "",
        triage,
        rankedHospitals: ranked,
        forceSeparate: true,
        nowMs: Date.now()
      });
      currentIncidentId = sepResult.incident.id;
      persistAndBroadcast(sepResult.incident);
      return res.status(201).json({ merged: false, incident: sepResult.incident });
    }

    const nearHere = { lat: inc.here.lat + 0.0005, lon: inc.here.lon + 0.0004 };
    const triage = analyzeIncident({
      flags: { unconscious: true, bleeding: true },
      note: req.body?.note || "Second bystander confirmed nearby crash",
      roadType: "highway"
    });
    const result = clusterOrCreateIncident(activeIncidents, {
      id: "GG-WIT",
      here: nearHere,
      gpsReal: true,
      profile: { name: req.body?.name || "Nearby Motorist", fam: "N/A" },
      who: "other",
      triage,
      rankedHospitals: inc.hospitals,
      nowMs: Date.now()
    });
    persistAndBroadcast(result.incident);
    res.json({ merged: result.merged, incident: result.incident });
  });

  app.post("/api/incidents/:id/location", (req, res) => {
    const inc = activeIncidents.find(i => i.id === req.params.id);
    if (!inc) return res.status(404).json({ error: "Incident not found" });
    advanceHandoff(inc, {
      type: "LOCATION_UPDATED",
      here: req.body?.here,
      gpsReal: req.body?.gpsReal,
      manualLandmark: req.body?.manualLandmark
    });
    persistAndBroadcast(inc);
    res.json({ incident: inc });
  });

  app.post("/api/incidents/:id/ack", (req, res) => {
    const inc = activeIncidents.find(i => i.id === req.params.id);
    if (!inc) return res.status(404).json({ error: "Incident not found" });
    if (inc.ambulance.assigned) return res.json({ incident: inc });

    // Record explicit Requested -> Accepted -> Assigned -> En route transitions
    advanceHandoff(inc, { type: "HOSPITAL_ACK_AND_ASSIGN", unitId: req.body?.unitId, status: "Accepted" });
    advanceHandoff(inc, { type: "AMBULANCE_STATUS", status: "Assigned" });
    advanceHandoff(inc, { type: "AMBULANCE_STATUS", status: "En route" });
    persistAndBroadcast(inc);
    startAmbulanceDrive(inc);
    res.json({ incident: inc });
  });

  app.post("/api/incidents/:id/decline", (req, res) => {
    const inc = activeIncidents.find(i => i.id === req.params.id);
    if (!inc) return res.status(404).json({ error: "Incident not found" });

    advanceHandoff(inc, {
      type: "HOSPITAL_NO_REPLY_OR_DECLINE",
      declined: true,
      reason: req.body?.reason || "Emergency department full (DEMO decline)"
    });
    if (inc.overallStatus !== "ALL_HOSPITALS_EXHAUSTED_CALL_108") {
      scheduleDeliveryTick(inc);
      startSlaTimer(inc, defaultSlaSec);
    } else {
      clearRuntimeTimers();
    }
    persistAndBroadcast(inc);
    res.json({ incident: inc });
  });

  app.post("/api/incidents/:id/ambulance/status", (req, res) => {
    const inc = activeIncidents.find(i => i.id === req.params.id);
    if (!inc) return res.status(404).json({ error: "Incident not found" });
    const status = req.body?.status;
    if (!AMBULANCE_STATUSES.includes(status)) {
      return res.status(400).json({ error: `Invalid status. Allowed: ${AMBULANCE_STATUSES.join(", ")}` });
    }
    if (status === "Arrived") ambProgress = 1;
    advanceHandoff(inc, { type: "AMBULANCE_STATUS", status });
    persistAndBroadcast(inc);
    res.json({ incident: inc });
  });

  app.post("/api/incidents/:id/sms-fail", (req, res) => {
    const inc = activeIncidents.find(i => i.id === req.params.id);
    if (!inc) return res.status(404).json({ error: "Incident not found" });

    advanceHandoff(inc, { type: "FAMILY_SMS_FAILED", reason: req.body?.reason || "Simulated DLT carrier timeout" });
    persistAndBroadcast(inc);
    res.json({ incident: inc });
  });

  app.post("/api/incidents/:id/close", (req, res) => {
    const inc = activeIncidents.find(i => i.id === req.params.id);
    if (!inc) return res.status(404).json({ error: "Incident not found" });
    clearRuntimeTimers();
    advanceHandoff(inc, { type: "INCIDENT_CLOSED", reason: req.body?.reason || "Closed by coordinator/reporter; audit timeline preserved" });
    persistAndBroadcast(inc);
    if (currentIncidentId === inc.id) currentIncidentId = null;
    broadcast();
    res.json({ incident: inc, dashboard: database.getDashboardSummary() });
  });

  app.post("/api/select-incident/:id", (req, res) => {
    const inc = activeIncidents.find(i => i.id === req.params.id);
    if (!inc) return res.status(404).json({ error: "Incident not found" });
    currentIncidentId = inc.id;
    broadcast();
    res.json({ incident: inc });
  });

  app.post("/api/reset", (req, res) => {
    clearRuntimeTimers();
    if (req.body?.clearHistory) {
      database.clearAll();
      activeIncidents = [];
    } else {
      // Close any active incident nicely or clear active focus if no closed preservation requested
      const cur = getCurrentIncident();
      if (cur && cur.overallStatus !== "CLOSED") {
        advanceHandoff(cur, { type: "INCIDENT_CLOSED", reason: "Session closed via reset; audit preserved" });
        database.upsertIncident(cur);
      }
    }
    currentIncidentId = null;
    ambProgress = 0;
    broadcast();
    res.json({ ok: true, dashboard: database.getDashboardSummary() });
  });

  // Serve built React app in production (npm start)
  const distDir = path.join(__dirname, "client", "dist");
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get("*", (req, res, next) => {
      if (req.path.startsWith("/api/")) return next();
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  app.closeTimers = () => {
    clearRuntimeTimers();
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
