import fs from "fs";
import path from "path";
import crypto from "crypto";
import { DatabaseSync } from "node:sqlite";
import { sanitizeProfile } from "../logic.js";

export function createDatabase(dbPath = "./data/goldengap.db") {
  if (dbPath !== ":memory:") {
    fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);

  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    PRAGMA foreign_keys = ON;
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS profiles (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      blood TEXT,
      fam TEXT NOT NULL,
      rel TEXT,
      mob TEXT NOT NULL,
      alt TEXT,
      consent_accepted INTEGER NOT NULL DEFAULT 0,
      consent_at_ms INTEGER,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS incidents (
      id TEXT PRIMARY KEY,
      created_at_ms INTEGER NOT NULL,
      closed_at_ms INTEGER,
      overall_status TEXT NOT NULL,
      severity TEXT NOT NULL,
      reporter_role TEXT NOT NULL,
      reporter_name TEXT NOT NULL,
      lat REAL,
      lon REAL,
      manual_landmark TEXT,
      witness_count INTEGER NOT NULL DEFAULT 1,
      affected_persons TEXT,
      ambulance_unit TEXT,
      ambulance_status TEXT,
      data_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS hospital_handoffs (
      incident_id TEXT NOT NULL,
      hospital_id TEXT NOT NULL,
      hospital_name TEXT NOT NULL,
      handoff_status TEXT NOT NULL,
      eta_min INTEGER,
      sent_at_ms INTEGER,
      delivered_at_ms INTEGER,
      acknowledged_at_ms INTEGER,
      declined_or_timed_out_at_ms INTEGER,
      decline_reason TEXT,
      updated_at_ms INTEGER NOT NULL,
      PRIMARY KEY (incident_id, hospital_id)
    );

    CREATE TABLE IF NOT EXISTS audit_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      incident_id TEXT NOT NULL,
      event_index INTEGER NOT NULL,
      at_ms INTEGER NOT NULL,
      step TEXT NOT NULL,
      status TEXT NOT NULL,
      detail TEXT NOT NULL,
      UNIQUE (incident_id, event_index)
    );

    CREATE TABLE IF NOT EXISTS false_alarm_cancellations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      at_ms INTEGER NOT NULL,
      reporter_name TEXT NOT NULL,
      reporter_role TEXT NOT NULL,
      elapsed_before_cancel_ms INTEGER,
      reason TEXT NOT NULL
    );
  `);

  function ensureColumn(table, column, definition) {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all();
    if (!cols.some(c => c.name === column)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
  }

  // Schema migrations for older SQLite DB files created before these columns existed
  ensureColumn("profiles", "alt", "TEXT");
  ensureColumn("profiles", "consent_accepted", "INTEGER NOT NULL DEFAULT 0");
  ensureColumn("profiles", "consent_at_ms", "INTEGER");

  ensureColumn("hospital_handoffs", "sent_at_ms", "INTEGER");
  ensureColumn("hospital_handoffs", "delivered_at_ms", "INTEGER");
  ensureColumn("hospital_handoffs", "acknowledged_at_ms", "INTEGER");
  ensureColumn("hospital_handoffs", "declined_or_timed_out_at_ms", "INTEGER");
  ensureColumn("hospital_handoffs", "decline_reason", "TEXT");

  // Migrate legacy hospital_handoffs table where eta_min was NOT NULL
  const handoffCols = db.prepare(`PRAGMA table_info(hospital_handoffs)`).all();
  const etaCol = handoffCols.find(c => c.name === "eta_min");
  if (etaCol && etaCol.notnull === 1) {
    db.exec(`
      BEGIN IMMEDIATE;
      CREATE TABLE hospital_handoffs_new (
        incident_id TEXT NOT NULL,
        hospital_id TEXT NOT NULL,
        hospital_name TEXT NOT NULL,
        handoff_status TEXT NOT NULL,
        eta_min INTEGER,
        sent_at_ms INTEGER,
        delivered_at_ms INTEGER,
        acknowledged_at_ms INTEGER,
        declined_or_timed_out_at_ms INTEGER,
        decline_reason TEXT,
        updated_at_ms INTEGER NOT NULL,
        PRIMARY KEY (incident_id, hospital_id)
      );
      INSERT INTO hospital_handoffs_new (
        incident_id, hospital_id, hospital_name, handoff_status, eta_min,
        sent_at_ms, delivered_at_ms, acknowledged_at_ms, declined_or_timed_out_at_ms,
        decline_reason, updated_at_ms
      )
      SELECT
        incident_id, hospital_id, hospital_name, handoff_status, eta_min,
        sent_at_ms, delivered_at_ms, acknowledged_at_ms, declined_or_timed_out_at_ms,
        decline_reason, updated_at_ms
      FROM hospital_handoffs;
      DROP TABLE hospital_handoffs;
      ALTER TABLE hospital_handoffs_new RENAME TO hospital_handoffs;
      COMMIT;
    `);
  }

  ensureColumn("false_alarm_cancellations", "elapsed_before_cancel_ms", "INTEGER");

  // Migrate older incidents table where lat/lon were NOT NULL so redacted/GPS-less incidents store NULL safely
  const incCols = db.prepare(`PRAGMA table_info(incidents)`).all();
  const latCol = incCols.find(c => c.name === "lat");
  if (latCol && latCol.notnull === 1) {
    db.exec(`BEGIN`);
    try {
      db.exec(`
        CREATE TABLE incidents_new (
          id TEXT PRIMARY KEY,
          created_at_ms INTEGER NOT NULL,
          closed_at_ms INTEGER,
          overall_status TEXT NOT NULL,
          severity TEXT NOT NULL,
          reporter_role TEXT NOT NULL,
          reporter_name TEXT NOT NULL,
          lat REAL,
          lon REAL,
          manual_landmark TEXT,
          witness_count INTEGER NOT NULL DEFAULT 1,
          affected_persons TEXT,
          ambulance_unit TEXT,
          ambulance_status TEXT,
          data_json TEXT NOT NULL
        );
        INSERT INTO incidents_new SELECT
          id, created_at_ms, closed_at_ms, overall_status, severity,
          reporter_role, reporter_name, lat, lon, manual_landmark,
          witness_count, affected_persons, ambulance_unit, ambulance_status, data_json
        FROM incidents;
        DROP TABLE incidents;
        ALTER TABLE incidents_new RENAME TO incidents;
      `);
      db.exec(`COMMIT`);
    } catch (err) {
      try { db.exec(`ROLLBACK`); } catch {}
      throw err;
    }
  }

  const stmtSaveProfile = db.prepare(`
    INSERT INTO profiles (id, name, blood, fam, rel, mob, alt, consent_accepted, consent_at_ms, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name=excluded.name,
      blood=excluded.blood,
      fam=excluded.fam,
      rel=excluded.rel,
      mob=excluded.mob,
      alt=excluded.alt,
      consent_accepted=excluded.consent_accepted,
      consent_at_ms=excluded.consent_at_ms,
      updated_at=excluded.updated_at
  `);

  const stmtGetProfile = db.prepare(`SELECT * FROM profiles WHERE id = ?`);

  const stmtUpsertIncident = db.prepare(`
    INSERT INTO incidents (
      id, created_at_ms, closed_at_ms, overall_status, severity,
      reporter_role, reporter_name, lat, lon, manual_landmark,
      witness_count, affected_persons, ambulance_unit, ambulance_status, data_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      closed_at_ms=excluded.closed_at_ms,
      overall_status=excluded.overall_status,
      severity=excluded.severity,
      lat=excluded.lat,
      lon=excluded.lon,
      manual_landmark=excluded.manual_landmark,
      witness_count=excluded.witness_count,
      affected_persons=excluded.affected_persons,
      ambulance_unit=excluded.ambulance_unit,
      ambulance_status=excluded.ambulance_status,
      data_json=excluded.data_json
  `);

  const stmtUpsertHandoff = db.prepare(`
    INSERT INTO hospital_handoffs (
      incident_id, hospital_id, hospital_name, handoff_status, eta_min,
      sent_at_ms, delivered_at_ms, acknowledged_at_ms, declined_or_timed_out_at_ms, decline_reason, updated_at_ms
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(incident_id, hospital_id) DO UPDATE SET
      handoff_status=excluded.handoff_status,
      eta_min=excluded.eta_min,
      sent_at_ms=excluded.sent_at_ms,
      delivered_at_ms=excluded.delivered_at_ms,
      acknowledged_at_ms=excluded.acknowledged_at_ms,
      declined_or_timed_out_at_ms=excluded.declined_or_timed_out_at_ms,
      decline_reason=excluded.decline_reason,
      updated_at_ms=excluded.updated_at_ms
  `);

  const stmtInsertEvent = db.prepare(`
    INSERT INTO audit_events (incident_id, event_index, at_ms, step, status, detail)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(incident_id, event_index) DO UPDATE SET
      at_ms=excluded.at_ms,
      step=excluded.step,
      status=excluded.status,
      detail=excluded.detail
  `);

  const stmtInsertCancel = db.prepare(`
    INSERT INTO false_alarm_cancellations (at_ms, reporter_name, reporter_role, elapsed_before_cancel_ms, reason)
    VALUES (?, ?, ?, ?, ?)
  `);

  function saveProfile(p) {
    const now = Date.now();
    const id = p.id && String(p.id).trim()
      ? String(p.id).trim().slice(0, 80)
      : crypto.randomUUID();
    const consentAccepted = p.consent ? 1 : 0;
    const consentAtMs = consentAccepted
      ? (Number.isFinite(p.consentAtMs) ? p.consentAtMs : now)
      : null;

    stmtSaveProfile.run(
      id,
      String(p.name || "").trim(),
      String(p.blood ?? "").trim(),
      String(p.fam || "").trim(),
      String(p.rel || "").trim(),
      String(p.mob || "").trim(),
      String(p.alt || "").trim(),
      consentAccepted,
      consentAtMs,
      now
    );

    return sanitizeProfile({
      id,
      name: p.name,
      blood: p.blood,
      fam: p.fam,
      rel: p.rel,
      mob: p.mob,
      alt: p.alt,
      consent: Boolean(consentAccepted),
      consentAtMs
    });
  }

  function getProfileById(id) {
    if (!id) return null;
    const row = stmtGetProfile.get(String(id));
    if (!row) return null;
    return sanitizeProfile({
      id: row.id,
      name: row.name,
      blood: row.blood,
      fam: row.fam,
      rel: row.rel,
      mob: row.mob,
      alt: row.alt,
      consent: Boolean(row.consent_accepted),
      consentAtMs: row.consent_at_ms
    });
  }

  // Server-internal ONLY: used solely to dispatch SMS / outbound voice fallback.
  // NEVER return this value from HTTP or SSE routes.
  function getContactPhoneByProfileId(id) {
    if (!id) return null;
    const row = stmtGetProfile.get(String(id));
    if (!row) return null;
    return {
      id: row.id,
      name: row.name,
      fam: row.fam,
      mob: row.mob,
      alt: row.alt || "",
      consentAccepted: Boolean(row.consent_accepted)
    };
  }

  function upsertIncident(inc) {
    // Defense-in-depth: never persist unmasked mob/alt inside data_json
    const safeInc = {
      ...inc,
      profile: sanitizeProfile(inc.profile)
    };
    const now = Date.now();

    db.exec(`BEGIN`);
    try {
      stmtUpsertIncident.run(
        safeInc.id,
        safeInc.createdAtMs,
        safeInc.closedAtMs || null,
        safeInc.overallStatus,
        safeInc.triage?.severity || "STANDARD",
        safeInc.who || "self",
        safeInc.profile?.name || "Reporter",
        Number.isFinite(safeInc.here?.lat) ? safeInc.here.lat : null,
        Number.isFinite(safeInc.here?.lon) ? safeInc.here.lon : null,
        safeInc.manualLandmark || "",
        safeInc.witnessCount || 1,
        safeInc.affectedPersons || "unknown",
        safeInc.ambulance?.unitId || null,
        safeInc.ambulance?.status || "Requested",
        JSON.stringify(safeInc)
      );

      (safeInc.hospitals || []).forEach(h => {
        stmtUpsertHandoff.run(
          safeInc.id,
          h.id,
          h.name,
          h.handoffStatus,
          Number.isFinite(h.etaMin) ? h.etaMin : null,
          h.sentAtMs || null,
          h.deliveredAtMs || null,
          h.acknowledgedAtMs || null,
          h.declinedAtMs || h.timedOutAtMs || null,
          h.declineReason || null,
          now
        );
      });

      (safeInc.events || []).forEach((ev, idx) => {
        stmtInsertEvent.run(safeInc.id, idx, ev.atMs, ev.step, ev.status || "INFO", ev.detail);
      });

      db.exec(`COMMIT`);
    } catch (err) {
      try { db.exec(`ROLLBACK`); } catch {}
      throw err;
    }
  }

  function recordFalseAlarm({ reporterName, reporterRole, reason, elapsedBeforeCancelMs = null, atMs = Date.now() }) {
    const cleanElapsed = Number.isFinite(elapsedBeforeCancelMs) && elapsedBeforeCancelMs >= 0
      ? Math.round(elapsedBeforeCancelMs)
      : null;
    stmtInsertCancel.run(
      atMs,
      String(reporterName || "Reporter").slice(0, 80),
      String(reporterRole || "Victim").slice(0, 24),
      cleanElapsed,
      String(reason || "Cancelled during 4s countdown").slice(0, 200)
    );
  }

  function loadAllIncidents() {
    const rows = db.prepare(`SELECT id, data_json FROM incidents ORDER BY created_at_ms DESC`).all();
    const out = [];
    for (const r of rows) {
      try {
        const parsed = JSON.parse(r.data_json);
        if (parsed && typeof parsed === "object") {
          parsed.profile = sanitizeProfile(parsed.profile);
          out.push(parsed);
        }
      } catch (err) {
        console.warn(`[db] Skipping corrupt incident row ${r.id}: ${err.message}`);
      }
    }
    return out;
  }

  function average(nums) {
    if (!nums.length) return null;
    return Math.round(nums.reduce((a, b) => a + b, 0) / nums.length);
  }

  function getMetricsSummary(preloadedIncidents = null, preloadedCancelCount = null) {
    const incidents = preloadedIncidents || loadAllIncidents();
    const cancelledFalseAlarms = preloadedCancelCount !== null
      ? preloadedCancelCount
      : Number(db.prepare(`SELECT COUNT(*) AS cnt FROM false_alarm_cancellations`).get()?.cnt || 0);

    const handoffRows = db.prepare(`
      SELECT sent_at_ms, acknowledged_at_ms, handoff_status
      FROM hospital_handoffs
      WHERE acknowledged_at_ms IS NOT NULL AND sent_at_ms IS NOT NULL
    `).all();

    const reportLatencies = [];
    const alertStartLatencies = [];
    const ackLatencies = [];
    let escalationCount = 0;
    let smsFailedCount = 0;
    let voiceFallbackCount = 0;
    let mergedWitnessEvents = 0;
    let activeSos = 0;
    let closedIncidents = 0;

    for (const inc of incidents) {
      if (inc.overallStatus === "CLOSED") closedIncidents += 1;
      else activeSos += 1;

      const cm = inc.clientMetrics;
      if (cm && Number.isFinite(cm.reportReadyAtMs) && Number.isFinite(cm.sosInitiatedAtMs)) {
        const d = cm.reportReadyAtMs - cm.sosInitiatedAtMs;
        if (d >= 0 && d <= 300000) reportLatencies.push(d);
      } else if (Number.isFinite(inc.officialCall?.timestampMs) && Number.isFinite(inc.createdAtMs)) {
        const d = inc.officialCall.timestampMs - inc.createdAtMs;
        if (d >= 0 && d <= 300000) reportLatencies.push(d);
      }

      if (cm && Number.isFinite(cm.countdownStartedAtMs) && Number.isFinite(inc.familyAlert?.sentAtMs)) {
        const d = inc.familyAlert.sentAtMs - cm.countdownStartedAtMs;
        if (d >= 0 && d <= 300000) alertStartLatencies.push(d);
      } else if (Number.isFinite(inc.familyAlert?.sentAtMs) && Number.isFinite(inc.createdAtMs)) {
        const d = inc.familyAlert.sentAtMs - inc.createdAtMs;
        if (d >= 0 && d <= 300000) alertStartLatencies.push(d);
      }

      if (inc.familyAlert?.smsStatus === "FAILED" || inc.familyAlert?.smsStatus === "SIMULATED_FAILED") {
        smsFailedCount += 1;
      }
      if (inc.familyAlert?.voiceTriggeredAtMs) {
        voiceFallbackCount += 1;
      }

      for (const ev of inc.events || []) {
        if (ev.step === "ESCALATED") escalationCount += 1;
        if (ev.step === "WITNESS_MERGED" && ev.status === "MERGED") mergedWitnessEvents += 1;
      }
    }

    for (const row of handoffRows) {
      const d = row.acknowledged_at_ms - row.sent_at_ms;
      if (Number.isFinite(d) && d >= 0 && d <= 3600000) ackLatencies.push(d);
    }

    return {
      totalIncidents: incidents.length,
      activeSos,
      closedIncidents,
      cancelledFalseAlarms,
      escalationCount,
      smsFailedCount,
      voiceFallbackCount,
      mergedWitnessEvents,
      avgReportLatencyMs: average(reportLatencies),
      maxReportLatencyMs: reportLatencies.length ? Math.max(...reportLatencies) : null,
      reportLatencySamples: reportLatencies.length,
      avgAlertStartLatencyMs: average(alertStartLatencies),
      maxAlertStartLatencyMs: alertStartLatencies.length ? Math.max(...alertStartLatencies) : null,
      alertStartSamples: alertStartLatencies.length,
      avgAckLatencyMs: average(ackLatencies),
      ackSamples: ackLatencies.length
    };
  }

  function getDashboardSummary() {
    const incidents = loadAllIncidents();
    const cancelledFalseAlarms = Number(
      db.prepare(`SELECT COUNT(*) AS cnt FROM false_alarm_cancellations`).get()?.cnt || 0
    );
    const cancellations = db.prepare(`SELECT * FROM false_alarm_cancellations ORDER BY at_ms DESC LIMIT 50`).all();

    let activeSos = 0;
    let pendingAcks = 0;
    let ambulancesAssigned = 0;
    let closedIncidents = 0;

    for (const inc of incidents) {
      if (inc.overallStatus === "CLOSED") {
        closedIncidents += 1;
      } else {
        activeSos += 1;
        if (inc.overallStatus === "AWAITING_HOSPITAL_ACK" || inc.overallStatus === "ESCALATED_AWAITING_ACK") {
          pendingAcks += 1;
        }
        if (inc.ambulance?.assigned) {
          ambulancesAssigned += 1;
        }
      }
    }

    return {
      totalIncidents: incidents.length,
      activeSos,
      pendingAcks,
      ambulancesAssigned,
      closedIncidents,
      cancelledFalseAlarms,
      incidents,
      cancellations,
      metrics: getMetricsSummary(incidents, cancelledFalseAlarms)
    };
  }

  function clearAll() {
    db.exec(`BEGIN`);
    try {
      db.exec(`
        DELETE FROM audit_events;
        DELETE FROM hospital_handoffs;
        DELETE FROM incidents;
        DELETE FROM false_alarm_cancellations;
        DELETE FROM profiles;
      `);
      db.exec(`COMMIT`);
    } catch (err) {
      try { db.exec(`ROLLBACK`); } catch {}
      throw err;
    }
  }

  return {
    db,
    saveProfile,
    getProfileById,
    getContactPhoneByProfileId,
    upsertIncident,
    recordFalseAlarm,
    loadAllIncidents,
    getMetricsSummary,
    getDashboardSummary,
    clearAll,
    close: () => db.close()
  };
}
