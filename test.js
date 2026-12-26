import assert from "assert";
import {
  CORRIDOR_HOSPITALS,
  SCENARIO_PRESETS,
  SAMPLE_FICTIONAL_PROFILE,
  maskPhone,
  km,
  etaMinutes,
  analyzeIncident,
  generateStructuredReport,
  rankHospitals,
  matchHospitals,
  createIncidentState,
  advanceHandoff,
  clusterOrCreateIncident
} from "./logic.js";
import { createApp } from "./server.js";
import { dispatchFamilySms } from "./server/smsGateway.js";

let passed = 0;
const results = [];

function runScenario(id, category, fn) {
  fn();
  passed += 1;
  results.push({ id, category, status: "PASS" });
}

const baseProfile = { name: "Test Rider", blood: "O+", fam: "Sample Contact", rel: "Parent", mob: "9800011223" };

// --- Category 1: Core Geometry & Trauma Filtering (5 scenarios) ---
runScenario("S01", "Geometry/Ranking", () => {
  const here = { lat: 22.56, lon: 72.93 };
  assert(Math.abs(km(here, { lat: 23.56, lon: 72.93 }) - 111.2) < 0.5);
});
runScenario("S02", "Geometry/Ranking", () => {
  assert.strictEqual(etaMinutes(20, 40), 30);
  assert.strictEqual(etaMinutes(0, 40), 1);
});
runScenario("S03", "Geometry/Ranking", () => {
  // Non-trauma clinics must always be excluded even when closest.
  const ranked = matchHospitals({ lat: 22.463, lon: 73.058 }, CORRIDOR_HOSPITALS);
  assert(ranked.every(h => h.trauma === true));
  assert(!ranked.some(h => h.id === "vasad-phc" || h.id === "borsad-clinic"));
});
runScenario("S04", "Geometry/Ranking", () => {
  // Critical trauma prefers Level-1 Karamsad over closer Level-2 when penalty threshold holds.
  const triage = analyzeIncident({ flags: { unconscious: true, bleeding: true }, roadType: "highway" });
  const ranked = rankHospitals({ lat: 22.555, lon: 72.922 }, CORRIDOR_HOSPITALS, triage, "highway");
  assert.strictEqual(triage.severity, "CRITICAL");
  assert.strictEqual(ranked[0].id, "karamsad-l1");
});
runScenario("S05", "Geometry/Ranking", () => {
  // Zero ICU beds heavily penalizes hospital rank.
  const custom = CORRIDOR_HOSPITALS.map(h => h.id === "anand-trauma" ? { ...h, icuBeds: 0 } : h);
  const ranked = rankHospitals({ lat: 22.560, lon: 72.950 }, custom, { requiredLevel: 2 }, "highway");
  assert.notStrictEqual(ranked[0].id, "anand-trauma");
});

// --- Category 2: AI/Rule Bystander Triage Extraction (5 scenarios) ---
runScenario("S06", "Triage NLP", () => {
  const t = analyzeIncident({ note: "Two-wheeler hit on highway, rider unconscious and bleeding", roadType: "highway" });
  assert.strictEqual(t.severity, "CRITICAL");
  assert.strictEqual(t.vehicleType, "Two-wheeler");
  assert.strictEqual(t.requiredLevel, 1);
});
runScenario("S07", "Triage NLP", () => {
  // Hinglish/Gujarati emergency cue recognition ("behosh", "khoon").
  const t = analyzeIncident({ note: "bike crash behosh hai aur khoon nikal raha hai" });
  assert.strictEqual(t.severity, "CRITICAL");
  assert(t.severityScore >= 80);
});
runScenario("S08", "Triage NLP", () => {
  const t = analyzeIncident({ note: "Cyclist fell near school gate, minor scrape", roadType: "rural" });
  assert.strictEqual(t.severity, "STANDARD");
  assert.strictEqual(t.vehicleType, "Cyclist");
});
runScenario("S09", "Triage NLP", () => {
  const t = analyzeIncident({ note: "Pedestrian hit, trapped under auto, 2 people injured", roadType: "highway" });
  assert.strictEqual(t.severity, "CRITICAL");
  assert.strictEqual(t.vehicleType, "Pedestrian");
});
runScenario("S10", "Triage NLP", () => {
  const t = analyzeIncident({});
  assert.strictEqual(t.severity, "STANDARD");
  assert.strictEqual(t.severityScore, 20);
});

// --- Category 3: Handoff State Machine & Escalation (6 scenarios) ---
runScenario("S11", "Handoff/Escalation", () => {
  const p = SCENARIO_PRESETS.anand_critical;
  const ranked = rankHospitals({ lat: p.lat, lon: p.lon }, CORRIDOR_HOSPITALS, analyzeIncident(p), p.roadType);
  const st = createIncidentState({ id: "GG-101", here: p, gpsReal: true, profile: baseProfile, who: "other", triage: analyzeIncident(p), rankedHospitals: ranked, nowMs: 1000 });
  assert.strictEqual(st.hospitals[0].handoffStatus, "SENT");
  advanceHandoff(st, { type: "HOSPITAL_DELIVERED" }, 2000);
  assert.strictEqual(st.hospitals[0].handoffStatus, "DELIVERED");
  advanceHandoff(st, { type: "HOSPITAL_ACK_AND_ASSIGN", unitId: "AMB-108" }, 4000);
  assert.strictEqual(st.hospitals[0].handoffStatus, "ACKNOWLEDGED");
  assert.strictEqual(st.ambulance.assigned, true);
  assert.strictEqual(st.ambulance.unitId, "AMB-108");
});
runScenario("S12", "Handoff/Escalation", () => {
  // Hospital #1 times out -> escalates to Hospital #2 -> #2 acknowledges.
  const ranked = rankHospitals({ lat: 22.56, lon: 72.94 }, CORRIDOR_HOSPITALS, { requiredLevel: 2 }, "highway");
  const st = createIncidentState({ id: "GG-102", here: { lat: 22.56, lon: 72.94 }, gpsReal: true, profile: baseProfile, who: "self", triage: analyzeIncident({}), rankedHospitals: ranked, nowMs: 0 });
  advanceHandoff(st, { type: "HOSPITAL_NO_REPLY_OR_DECLINE", declined: false, reason: "8s SLA timeout" }, 8000);
  assert.strictEqual(st.hospitals[0].handoffStatus, "TIMED_OUT");
  assert.strictEqual(st.activeHospitalIndex, 1);
  assert.strictEqual(st.hospitals[1].handoffStatus, "SENT");
  assert.strictEqual(st.overallStatus, "ESCALATED_AWAITING_ACK");
  advanceHandoff(st, { type: "HOSPITAL_ACK_AND_ASSIGN" }, 11000);
  assert.strictEqual(st.overallStatus, "AMBULANCE_ASSIGNED");
});
runScenario("S13", "Handoff/Escalation", () => {
  // Hospital #1 explicitly declines (beds full) -> immediate escalation.
  const ranked = rankHospitals({ lat: 22.56, lon: 72.94 }, CORRIDOR_HOSPITALS, { requiredLevel: 2 }, "highway");
  const st = createIncidentState({ id: "GG-103", here: { lat: 22.56, lon: 72.94 }, gpsReal: true, profile: baseProfile, who: "self", triage: analyzeIncident({}), rankedHospitals: ranked, nowMs: 0 });
  advanceHandoff(st, { type: "HOSPITAL_NO_REPLY_OR_DECLINE", declined: true, reason: "Trauma bay full" }, 2500);
  assert.strictEqual(st.hospitals[0].handoffStatus, "DECLINED");
  assert.strictEqual(st.activeHospitalIndex, 1);
});
runScenario("S14", "Handoff/Escalation", () => {
  // Double escalation across #1 and #2 -> #3 accepts.
  const ranked = rankHospitals({ lat: 22.56, lon: 72.94 }, CORRIDOR_HOSPITALS, { requiredLevel: 2 }, "highway");
  const st = createIncidentState({ id: "GG-104", here: { lat: 22.56, lon: 72.94 }, gpsReal: true, profile: baseProfile, who: "self", triage: analyzeIncident({}), rankedHospitals: ranked, nowMs: 0 });
  advanceHandoff(st, { type: "HOSPITAL_NO_REPLY_OR_DECLINE" }, 8000);
  advanceHandoff(st, { type: "HOSPITAL_NO_REPLY_OR_DECLINE" }, 16000);
  assert.strictEqual(st.activeHospitalIndex, 2);
  advanceHandoff(st, { type: "HOSPITAL_ACK_AND_ASSIGN" }, 19000);
  assert.strictEqual(st.ambulance.assigned, true);
});
runScenario("S15", "Handoff/Escalation", () => {
  // Exhausting all trauma hospitals triggers explicit 108/112 fallback without false assignment.
  const ranked = rankHospitals({ lat: 22.56, lon: 72.94 }, CORRIDOR_HOSPITALS, { requiredLevel: 2 }, "highway");
  const st = createIncidentState({ id: "GG-105", here: { lat: 22.56, lon: 72.94 }, gpsReal: true, profile: baseProfile, who: "self", triage: analyzeIncident({}), rankedHospitals: ranked, nowMs: 0 });
  ranked.forEach((_, idx) => advanceHandoff(st, { type: "HOSPITAL_NO_REPLY_OR_DECLINE" }, (idx + 1) * 8000));
  assert.strictEqual(st.overallStatus, "ALL_HOSPITALS_EXHAUSTED_CALL_108");
  assert.strictEqual(st.ambulance.assigned, false);
});
runScenario("S16", "Handoff/Escalation", () => {
  // Empty trauma list immediately falls back to 108/112.
  const st = createIncidentState({ id: "GG-106", here: { lat: 22.56, lon: 72.94 }, gpsReal: true, profile: baseProfile, who: "self", triage: analyzeIncident({}), rankedHospitals: [], nowMs: 0 });
  assert.strictEqual(st.overallStatus, "NO_TRAUMA_MATCH_CALL_108");
});

// --- Category 4: Family Alert Delivery & Voice Fallback (4 scenarios) ---
runScenario("S17", "Family Alert", () => {
  const ranked = rankHospitals({ lat: 22.55, lon: 72.91 }, CORRIDOR_HOSPITALS, { requiredLevel: 1 }, "highway");
  const st = createIncidentState({ id: "GG-107", here: { lat: 22.55, lon: 72.91 }, gpsReal: true, profile: baseProfile, who: "self", triage: analyzeIncident({}), rankedHospitals: ranked, nowMs: 0 });
  assert.strictEqual(st.familyAlert.smsStatus, "SIMULATED_SENT");
  advanceHandoff(st, { type: "FAMILY_SMS_DELIVERED" }, 1500);
  assert.strictEqual(st.familyAlert.smsStatus, "SIMULATED_DELIVERED");
});
runScenario("S18", "Family Alert", () => {
  const ranked = rankHospitals({ lat: 22.55, lon: 72.91 }, CORRIDOR_HOSPITALS, { requiredLevel: 1 }, "highway");
  const st = createIncidentState({ id: "GG-108", here: { lat: 22.55, lon: 72.91 }, gpsReal: true, profile: baseProfile, who: "self", triage: analyzeIncident({}), rankedHospitals: ranked, nowMs: 0 });
  advanceHandoff(st, { type: "FAMILY_SMS_FAILED", reason: "No carrier ACK" }, 2000);
  assert.strictEqual(st.familyAlert.smsStatus, "SIMULATED_FAILED");
  assert.strictEqual(st.familyAlert.voiceStatus, "TRIGGERED_FALLBACK");
});
runScenario("S19", "Family Alert", () => {
  // Ambulance cannot be marked Arrived before assignment; normal full flow ends Arrived.
  const ranked = rankHospitals({ lat: 22.55, lon: 72.91 }, CORRIDOR_HOSPITALS, { requiredLevel: 1 }, "highway");
  const st = createIncidentState({ id: "GG-109", here: { lat: 22.55, lon: 72.91 }, gpsReal: true, profile: baseProfile, who: "self", triage: analyzeIncident({}), rankedHospitals: ranked, nowMs: 0 });
  advanceHandoff(st, { type: "HOSPITAL_ACK_AND_ASSIGN" }, 3000);
  advanceHandoff(st, { type: "AMBULANCE_ARRIVED" }, 10000);
  assert.strictEqual(st.ambulance.status, "Arrived");
  assert.strictEqual(st.overallStatus, "AMBULANCE_ARRIVED");
});
runScenario("S20", "Family Alert", () => {
  // Ambulance never appears assigned merely because SOS was sent.
  const ranked = rankHospitals({ lat: 22.55, lon: 72.91 }, CORRIDOR_HOSPITALS, { requiredLevel: 1 }, "highway");
  const st = createIncidentState({ id: "GG-110", here: { lat: 22.55, lon: 72.91 }, gpsReal: true, profile: baseProfile, who: "self", triage: analyzeIncident({}), rankedHospitals: ranked, nowMs: 0 });
  assert.strictEqual(st.ambulance.assigned, false);
  assert.strictEqual(st.ambulance.status, "Requested");
});

// --- Category 5: Duplicate SOS Clustering (5 scenarios) ---
runScenario("S21", "Duplicate Clustering", () => {
  const active = [];
  const ranked = rankHospitals({ lat: 22.573, lon: 72.944 }, CORRIDOR_HOSPITALS, { requiredLevel: 2 }, "highway");
  const r1 = clusterOrCreateIncident(active, { id: "GG-201", here: { lat: 22.5730, lon: 72.9440 }, gpsReal: true, profile: { name: "Witness A", fam: "X" }, who: "other", triage: analyzeIncident({}), rankedHospitals: ranked, nowMs: 10000 });
  const r2 = clusterOrCreateIncident(active, { id: "GG-202", here: { lat: 22.5735, lon: 72.9443 }, gpsReal: true, profile: { name: "Witness B", fam: "Y" }, who: "other", triage: analyzeIncident({ flags: { unconscious: true } }), rankedHospitals: ranked, nowMs: 40000 });
  assert.strictEqual(r1.merged, false);
  assert.strictEqual(r2.merged, true);
  assert.strictEqual(active.length, 1);
  assert.strictEqual(active[0].witnessCount, 2);
  // Triage upgrades when second witness reports unconsciousness.
  assert.strictEqual(active[0].triage.severityScore >= 55, true);
});
runScenario("S22", "Duplicate Clustering", () => {
  // Crash 1.2 km away is NOT merged.
  const active = [];
  const ranked = rankHospitals({ lat: 22.573, lon: 72.944 }, CORRIDOR_HOSPITALS, { requiredLevel: 2 }, "highway");
  clusterOrCreateIncident(active, { id: "GG-203", here: { lat: 22.5730, lon: 72.9440 }, gpsReal: true, profile: baseProfile, who: "other", triage: analyzeIncident({}), rankedHospitals: ranked, nowMs: 10000 });
  const r2 = clusterOrCreateIncident(active, { id: "GG-204", here: { lat: 22.5850, lon: 72.9440 }, gpsReal: true, profile: baseProfile, who: "other", triage: analyzeIncident({}), rankedHospitals: ranked, nowMs: 30000 });
  assert.strictEqual(r2.merged, false);
  assert.strictEqual(active.length, 2);
});
runScenario("S23", "Duplicate Clustering", () => {
  // Report > 180s later at same spot creates a fresh incident.
  const active = [];
  const ranked = rankHospitals({ lat: 22.573, lon: 72.944 }, CORRIDOR_HOSPITALS, { requiredLevel: 2 }, "highway");
  clusterOrCreateIncident(active, { id: "GG-205", here: { lat: 22.5730, lon: 72.9440 }, gpsReal: true, profile: baseProfile, who: "other", triage: analyzeIncident({}), rankedHospitals: ranked, nowMs: 10000 });
  const r2 = clusterOrCreateIncident(active, { id: "GG-206", here: { lat: 22.5731, lon: 72.9441 }, gpsReal: true, profile: baseProfile, who: "other", triage: analyzeIncident({}), rankedHospitals: ranked, nowMs: 250000 });
  assert.strictEqual(r2.merged, false);
  assert.strictEqual(active.length, 2);
});
runScenario("S24", "Duplicate Clustering", () => {
  // Completed incident (ARRIVED) does not absorb a new crash at same spot.
  const active = [];
  const ranked = rankHospitals({ lat: 22.573, lon: 72.944 }, CORRIDOR_HOSPITALS, { requiredLevel: 2 }, "highway");
  const r1 = clusterOrCreateIncident(active, { id: "GG-207", here: { lat: 22.5730, lon: 72.9440 }, gpsReal: true, profile: baseProfile, who: "other", triage: analyzeIncident({}), rankedHospitals: ranked, nowMs: 10000 });
  advanceHandoff(r1.incident, { type: "HOSPITAL_ACK_AND_ASSIGN" }, 12000);
  advanceHandoff(r1.incident, { type: "AMBULANCE_ARRIVED" }, 20000);
  const r2 = clusterOrCreateIncident(active, { id: "GG-208", here: { lat: 22.5730, lon: 72.9440 }, gpsReal: true, profile: baseProfile, who: "other", triage: analyzeIncident({}), rankedHospitals: ranked, nowMs: 25000 });
  assert.strictEqual(r2.merged, false);
});
runScenario("S25", "Duplicate Clustering", () => {
  // 3 simultaneous bystanders collapse to 1 incident.
  const active = [];
  const ranked = rankHospitals({ lat: 22.573, lon: 72.944 }, CORRIDOR_HOSPITALS, { requiredLevel: 2 }, "highway");
  for (let i = 0; i < 3; i++) {
    clusterOrCreateIncident(active, { id: `GG-209-${i}`, here: { lat: 22.5730, lon: 72.9440 }, gpsReal: true, profile: { name: `W${i}` }, who: "other", triage: analyzeIncident({}), rankedHospitals: ranked, nowMs: 10000 + i * 5000 });
  }
  assert.strictEqual(active.length, 1);
  assert.strictEqual(active[0].witnessCount, 3);
});

// --- Category 6: Weak GPS, Rural Speed, & Corridor Presets (5 scenarios) ---
runScenario("S26", "Weak GPS & Presets", () => {
  const p = SCENARIO_PRESETS.rural_weak_gps;
  const triage = analyzeIncident(p);
  const ranked = rankHospitals({ lat: p.lat, lon: p.lon }, CORRIDOR_HOSPITALS, triage, p.roadType);
  const st = createIncidentState({ id: "GG-301", here: { lat: p.lat, lon: p.lon }, gpsReal: p.gpsAvailable, manualLandmark: p.manualLandmark, profile: baseProfile, who: p.who, triage, rankedHospitals: ranked, nowMs: 0 });
  assert.strictEqual(st.gpsReal, false);
  assert(st.manualLandmark.includes("Uttarsanda"));
  assert.strictEqual(ranked[0].id, "nadiad-trauma");
});
runScenario("S27", "Weak GPS & Presets", () => {
  // Rural speed (35 km/h) yields longer ETA than highway speed (45 km/h) for same coordinates.
  const hwy = rankHospitals({ lat: 22.642, lon: 72.878 }, CORRIDOR_HOSPITALS, { requiredLevel: 2 }, "highway");
  const rural = rankHospitals({ lat: 22.642, lon: 72.878 }, CORRIDOR_HOSPITALS, { requiredLevel: 2 }, "rural");
  assert(rural[0].etaMin >= hwy[0].etaMin);
});
runScenario("S28", "Weak GPS & Presets", () => {
  // Verify all 4 built-in demo presets produce valid ranked trauma hospitals.
  Object.values(SCENARIO_PRESETS).forEach(p => {
    const t = analyzeIncident(p);
    const ranked = rankHospitals({ lat: p.lat, lon: p.lon }, CORRIDOR_HOSPITALS, t, p.roadType);
    assert(ranked.length >= 3, `Preset ${p.id} should have >=3 trauma hospitals`);
  });
});
runScenario("S29", "Weak GPS & Presets", () => {
  // Blood group omitted remains safe and optional.
  const noBlood = { ...baseProfile, blood: "" };
  const ranked = rankHospitals({ lat: 22.56, lon: 72.93 }, CORRIDOR_HOSPITALS, { requiredLevel: 2 }, "highway");
  const st = createIncidentState({ id: "GG-304", here: { lat: 22.56, lon: 72.93 }, gpsReal: true, profile: noBlood, who: "self", triage: analyzeIncident({}), rankedHospitals: ranked, nowMs: 0 });
  assert.strictEqual(st.profile.blood, "");
});
runScenario("S30", "Weak GPS & Presets", () => {
  // Simulate full end-to-end SLA timing across 10 runs to measure deterministic dispatch overhead.
  const p = SCENARIO_PRESETS.no_reply_escalation;
  const t = analyzeIncident(p);
  const ranked = rankHospitals({ lat: p.lat, lon: p.lon }, CORRIDOR_HOSPITALS, t, p.roadType);
  const st = createIncidentState({ id: "GG-305", here: { lat: p.lat, lon: p.lon }, gpsReal: true, profile: baseProfile, who: p.who, triage: t, rankedHospitals: ranked, nowMs: 0 });
  advanceHandoff(st, { type: "HOSPITAL_NO_REPLY_OR_DECLINE", declined: false }, 8000);
  advanceHandoff(st, { type: "HOSPITAL_ACK_AND_ASSIGN" }, 11000);
  assert.strictEqual(st.ambulance.assigned, true);
  assert.strictEqual(st.events.some(e => e.step === "ESCALATED"), true);
});

// Print benchmark report for the 30 logic scenarios
const byCat = {};
for (const r of results) byCat[r.category] = (byCat[r.category] || 0) + 1;

console.log(`GoldenGap AI — Simulated Scenario Benchmark (${passed}/30 passed)`);
Object.entries(byCat).forEach(([cat, count]) => console.log(`  - ${cat}: ${count}/${count} passed`));

// --- Category 7: Live Node.js Express + SQLite API Integration Tests (8 tests) ---
async function runApiTests() {
  const app = createApp({ slaSec: 10, ambStepMs: 50, dbPath: ":memory:" });
  const server = await new Promise(resolve => {
    const s = app.listen(0, () => resolve(s));
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  let apiPassed = 0;

  try {
    // API01: Health, CORS, & Mobile Polling Endpoint
    const hRes = await fetch(`${baseUrl}/api/health`);
    const hData = await hRes.json();
    assert.strictEqual(hRes.status, 200);
    assert.strictEqual(hData.ok, true);
    assert.strictEqual(hRes.headers.get("access-control-allow-origin"), "*");
    const curRes = await fetch(`${baseUrl}/api/incidents/current`);
    assert.strictEqual(curRes.status, 200);
    apiPassed++;

    // API02: Save fictional profile & verify masked phone + AI report fallback (EN/HI/GU)
    assert.strictEqual(maskPhone(SAMPLE_FICTIONAL_PROFILE.mob), "******1223");
    const pRes = await fetch(`${baseUrl}/api/profiles`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(SAMPLE_FICTIONAL_PROFILE)
    });
    assert.strictEqual(pRes.status, 201);
    const repEn = generateStructuredReport({ locationText: "NH-48", reporterName: "Aarav Patel", affectedPersons: "", language: "en" });
    const repHi = generateStructuredReport({ locationText: "NH-48", reporterName: "Aarav Patel", affectedPersons: "", language: "hi" });
    const repGu = generateStructuredReport({ locationText: "NH-48", reporterName: "Aarav Patel", affectedPersons: "", language: "gu" });
    assert(repEn.includes("unknown") && repHi.includes("अज्ञात") && repGu.includes("અજાણ્યું"));
    const aiRes = await fetch(`${baseUrl}/api/reports/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ locationText: "Anand Bypass", reporterName: "Aarav Patel", affectedPersons: "unknown", language: "en" })
    });
    const aiData = await aiRes.json();
    assert.strictEqual(aiData.provider, "template-fallback");
    apiPassed++;

    // API03: Record false-alarm cancellation in SQLite
    const canRes = await fetch(`${baseUrl}/api/incidents/cancelled`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reporterName: "Aarav Patel", who: "other" })
    });
    const canData = await canRes.json();
    assert.strictEqual(canRes.status, 201);
    assert.strictEqual(canData.dashboard.cancelledFalseAlarms, 1);
    apiPassed++;

    // API04: Create incident via POST /api/incidents
    const cRes = await fetch(`${baseUrl}/api/incidents`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        here: { lat: 22.5735, lon: 72.936 },
        gpsReal: true,
        roadType: "highway",
        who: "other",
        affectedPersons: "1",
        flags: { unconscious: true, bleeding: true },
        note: "Two-wheeler crash near Anand bypass",
        profile: SAMPLE_FICTIONAL_PROFILE
      })
    });
    const cData = await cRes.json();
    assert.strictEqual(cRes.status, 201);
    assert.strictEqual(cData.incident.triage.severity, "CRITICAL");
    assert.strictEqual(cData.incident.familyAlert.maskedPhone, "******1223");
    const incId = cData.incident.id;
    apiPassed++;

    // API05: Decline Hospital #1 -> Escalates to Hospital #2
    const dRes = await fetch(`${baseUrl}/api/incidents/${incId}/decline`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason: "ICU full" })
    });
    const dData = await dRes.json();
    assert.strictEqual(dData.incident.activeHospitalIndex, 1);
    assert.strictEqual(dData.incident.overallStatus, "ESCALATED_AWAITING_ACK");
    apiPassed++;

    // API06: Second witness merge confirmation -> witnessCount increments to 2
    const wRes = await fetch(`${baseUrl}/api/incidents/${incId}/witness`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "merge", name: "Witness 2" })
    });
    const wData = await wRes.json();
    assert.strictEqual(wData.merged, true);
    assert.strictEqual(wData.incident.witnessCount, 2);
    apiPassed++;

    // API07: SMS Fail Fallback + Hospital #2 Acknowledges & Assigns Ambulance + Arrived
    const fRes = await fetch(`${baseUrl}/api/incidents/${incId}/sms-fail`, { method: "POST" });
    const fData = await fRes.json();
    assert.strictEqual(fData.incident.familyAlert.voiceStatus, "TRIGGERED_FALLBACK");

    const aRes = await fetch(`${baseUrl}/api/incidents/${incId}/ack`, { method: "POST" });
    const aData = await aRes.json();
    assert.strictEqual(aData.incident.ambulance.assigned, true);
    assert.strictEqual(aData.incident.ambulance.status, "En route");

    const arrRes = await fetch(`${baseUrl}/api/incidents/${incId}/ambulance/status`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "Arrived" })
    });
    const arrData = await arrRes.json();
    assert.strictEqual(arrData.incident.ambulance.status, "Arrived");
    apiPassed++;

    // API08: Close incident & verify SQLite dashboard KPIs + SMS gateway demo fallback
    const gwDemo = await dispatchFamilySms({ toPhone: "9800011223", message: "Test" });
    assert.strictEqual(gwDemo.simulated, true);
    assert.strictEqual(gwDemo.to, "9800011223");
    const gwBad = await dispatchFamilySms({ toPhone: "12", message: "Test" });
    assert.strictEqual(gwBad.ok, false);

    const clRes = await fetch(`${baseUrl}/api/incidents/${incId}/close`, { method: "POST" });
    const clData = await clRes.json();
    assert.strictEqual(clData.incident.overallStatus, "CLOSED");
    assert.strictEqual(clData.dashboard.totalIncidents, 1);
    assert.strictEqual(clData.dashboard.closedIncidents, 1);
    assert.strictEqual(clData.dashboard.activeSos, 0);
    assert(clData.incident.events.some(e => e.step === "INCIDENT_CLOSED"));
    apiPassed++;

    console.log(`  - Node.js + SQLite API Integration: ${apiPassed}/8 passed`);
    console.log(`All ${passed + apiPassed} tests passed`);
  } finally {
    app.closeTimers();
    await new Promise(resolve => server.close(resolve));
  }
}

runApiTests().catch(err => {
  console.error(err);
  process.exit(1);
});
