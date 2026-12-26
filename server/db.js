import fs from "fs";
import path from "path";
import { DatabaseSync } from "node:sqlite";

export function createDatabase(dbPath = "./data/goldengap.db") {
  if (dbPath !== ":memory:") {
    fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);

  db.exec(`
    CREATE TABLE IF NOT EXISTS profiles (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      blood TEXT,
      fam TEXT NOT NULL,
      rel TEXT,
      mob TEXT NOT NULL,
      alt TEXT,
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
      lat REAL NOT NULL,
      lon REAL NOT NULL,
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
      eta_min INTEGER NOT NULL,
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
      reason TEXT NOT NULL
    );
  `);

  const stmtSaveProfile = db.prepare(`
    INSERT INTO profiles (id, name, blood, fam, rel, mob, alt, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name=excluded.name, blood=excluded.blood, fam=excluded.fam,
      rel=excluded.rel, mob=excluded.mob, alt=excluded.alt, updated_at=excluded.updated_at
  `);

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
    INSERT INTO hospital_handoffs (incident_id, hospital_id, hospital_name, handoff_status, eta_min, updated_at_ms)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(incident_id, hospital_id) DO UPDATE SET
      handoff_status=excluded.handoff_status,
      updated_at_ms=excluded.updated_at_ms
  `);

  const stmtInsertEvent = db.prepare(`
    INSERT OR IGNORE INTO audit_events (incident_id, event_index, at_ms, step, status, detail)
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  const stmtInsertCancel = db.prepare(`
    INSERT INTO false_alarm_cancellations (at_ms, reporter_name, reporter_role, reason)
    VALUES (?, ?, ?, ?)
  `);

  function saveProfile(p) {
    const id = String(p.mob || "default");
    stmtSaveProfile.run(id, p.name, p.blood || "", p.fam, p.rel || "", p.mob, p.alt || "", Date.now());
  }

  function upsertIncident(inc) {
    stmtUpsertIncident.run(
      inc.id,
      inc.createdAtMs,
      inc.closedAtMs || null,
      inc.overallStatus,
      inc.triage?.severity || "STANDARD",
      inc.who || "self",
      inc.profile?.name || "Reporter",
      inc.here.lat,
      inc.here.lon,
      inc.manualLandmark || "",
      inc.witnessCount || 1,
      inc.affectedPersons || "unknown",
      inc.ambulance?.unitId || null,
      inc.ambulance?.status || "Requested",
      JSON.stringify(inc)
    );

    const now = Date.now();
    (inc.hospitals || []).forEach(h => {
      stmtUpsertHandoff.run(inc.id, h.id, h.name, h.handoffStatus, h.etaMin || 0, now);
    });

    (inc.events || []).forEach((ev, idx) => {
      stmtInsertEvent.run(inc.id, idx, ev.atMs, ev.step, ev.status || "INFO", ev.detail);
    });
  }

  function recordFalseAlarm({ reporterName, reporterRole, reason, atMs = Date.now() }) {
    stmtInsertCancel.run(atMs, reporterName || "Reporter", reporterRole || "self", reason || "Cancelled during 4s countdown");
  }

  function loadAllIncidents() {
    const rows = db.prepare(`SELECT data_json FROM incidents ORDER BY created_at_ms DESC`).all();
    return rows.map(r => JSON.parse(r.data_json));
  }

  function getDashboardSummary() {
    const incidents = loadAllIncidents();
    const cancellations = db.prepare(`SELECT * FROM false_alarm_cancellations ORDER BY at_ms DESC LIMIT 20`).all();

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
      cancelledFalseAlarms: cancellations.length,
      incidents,
      cancellations
    };
  }

  function clearAll() {
    db.exec(`
      DELETE FROM audit_events;
      DELETE FROM hospital_handoffs;
      DELETE FROM incidents;
      DELETE FROM false_alarm_cancellations;
    `);
  }

  return {
    db,
    saveProfile,
    upsertIncident,
    recordFalseAlarm,
    loadAllIncidents,
    getDashboardSummary,
    clearAll,
    close: () => db.close()
  };
}
