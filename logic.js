// GoldenGap AI — Core emergency matching, handoff state machine, clustering,
// ambulance lifecycle, and safe structured report templates.
// Shared across Node.js backend, React Web Dashboard, and React Native Expo Mobile App.

const CORRIDOR_CENTER = {
  lat: 22.5645,
  lon: 72.9289,
  label: "Anand–Nadiad Corridor (NH-48 / SH), Gujarat (DEMO)"
};

// Clearly fictional sample profile for 1-click hackathon demos (no real personal info).
const SAMPLE_FICTIONAL_PROFILE = {
  name: "Aarav Patel",
  blood: "O+",
  fam: "Meera Patel",
  rel: "Mother",
  mob: "9800011223",
  alt: ""
};

// Fictional sample hospital records for DEMO DATA only.
// Never represent these availability values as live hospital capacity.
const CORRIDOR_HOSPITALS = [
  {
    id: "vasad-phc",
    name: "Vasad Sample Primary Health Centre (DEMO DATA)",
    lat: 22.4630,
    lon: 73.0580,
    trauma: false,
    traumaLevel: 0,
    capabilities: ["First aid", "Basic outpatient"],
    edAvailability: "Limited — no trauma theatre (DEMO)",
    icuBeds: 0,
    ackRate: 0.70,
    lastAvailabilityUpdate: "Sample static record",
    corridor: "NH-48 South"
  },
  {
    id: "borsad-clinic",
    name: "Borsad Road Sample Clinic (DEMO DATA)",
    lat: 22.5210,
    lon: 72.9120,
    trauma: false,
    traumaLevel: 0,
    capabilities: ["First aid", "Minor dressing"],
    edAvailability: "No emergency trauma unit (DEMO)",
    icuBeds: 0,
    ackRate: 0.75,
    lastAvailabilityUpdate: "Sample static record",
    corridor: "Anand South"
  },
  {
    id: "anand-trauma",
    name: "Anand Emergency & Trauma Unit (DEMO DATA)",
    lat: 22.5600,
    lon: 72.9510,
    trauma: true,
    traumaLevel: 2,
    capabilities: ["24x7 Emergency Dept", "Trauma stabilization", "X-Ray & Ortho"],
    edAvailability: "Available — 2 trauma bays (DEMO)",
    icuBeds: 2,
    ackRate: 0.89,
    lastAvailabilityUpdate: "2026-12-26T12:00:00Z (DEMO)",
    corridor: "Anand Town"
  },
  {
    id: "karamsad-l1",
    name: "Karamsad Tertiary Trauma Centre (DEMO DATA)",
    lat: 22.5485,
    lon: 72.8935,
    trauma: true,
    traumaLevel: 1,
    capabilities: ["Level-1 Trauma", "Neurosurgery", "Blood Bank", "ICU"],
    edAvailability: "Available — 5 ICU beds (DEMO)",
    icuBeds: 5,
    ackRate: 0.96,
    lastAvailabilityUpdate: "2026-12-26T12:00:00Z (DEMO)",
    corridor: "Karamsad-Anand"
  },
  {
    id: "nadiad-trauma",
    name: "Nadiad Civil Trauma Desk (DEMO DATA)",
    lat: 22.6915,
    lon: 72.8635,
    trauma: true,
    traumaLevel: 2,
    capabilities: ["24x7 Emergency Dept", "General Surgery", "Ambulance Bay"],
    edAvailability: "Available — 1 trauma bay (DEMO)",
    icuBeds: 1,
    ackRate: 0.84,
    lastAvailabilityUpdate: "2026-12-26T12:00:00Z (DEMO)",
    corridor: "Nadiad North"
  }
];

const SCENARIO_PRESETS = {
  anand_critical: {
    id: "anand_critical",
    label: "NH-48 Anand Bypass (Witness Report)",
    lat: 22.5730,
    lon: 72.9440,
    gpsAvailable: true,
    manualLandmark: "NH-48 Chikhodra Crossing, Anand",
    roadType: "highway",
    who: "other",
    affectedPersons: "1",
    flags: { unconscious: true, bleeding: true, trapped: false, multiVictim: false, helmetless: true },
    note: "Two-wheeler collision near Chikhodra crossing, rider unresponsive.",
    forceNoReplyFirst: false,
    forceSmsFail: false
  },
  rural_weak_gps: {
    id: "rural_weak_gps",
    label: "Nadiad Rural Link (Weak GPS + Landmark)",
    lat: 22.6420,
    lon: 72.8780,
    gpsAvailable: false,
    manualLandmark: "Near Uttarsanda railway crossing, 200m east towards Nadiad",
    roadType: "rural",
    who: "other",
    affectedPersons: "1",
    flags: { unconscious: false, bleeding: true, trapped: false, multiVictim: false, helmetless: false },
    note: "Cyclist hit on rural link road.",
    forceNoReplyFirst: false,
    forceSmsFail: false
  },
  no_reply_escalation: {
    id: "no_reply_escalation",
    label: "Hospital #1 Timeout -> Auto Escalate",
    lat: 22.5735,
    lon: 72.9360,
    gpsAvailable: true,
    manualLandmark: "Ganesh Chokdi Approach, Anand",
    roadType: "highway",
    who: "self",
    affectedPersons: "",
    flags: { unconscious: false, bleeding: true, trapped: true, multiVictim: false, helmetless: false },
    note: "Car side-impact near Ganesh Chokdi.",
    forceNoReplyFirst: true,
    forceSmsFail: false
  },
  sms_fail_voice_retry: {
    id: "sms_fail_voice_retry",
    label: "Family SMS Fail -> Voice Fallback",
    lat: 22.5510,
    lon: 72.9120,
    gpsAvailable: true,
    manualLandmark: "Karamsad Road Junction",
    roadType: "highway",
    who: "self",
    affectedPersons: "unknown",
    flags: { unconscious: true, bleeding: false, trapped: false, multiVictim: false, helmetless: true },
    note: "Two-wheeler crash near Karamsad road.",
    forceNoReplyFirst: false,
    forceSmsFail: true
  }
};

const AMBULANCE_STATUSES = [
  "Requested",
  "Accepted",
  "Assigned",
  "En route",
  "Arrived",
  "Completed"
];

function maskPhone(phone) {
  const digits = String(phone || "").replace(/\D/g, "");
  if (digits.length < 4) return "****";
  return "*".repeat(digits.length - 4) + digits.slice(-4);
}

function km(a, b) {
  const r = d => d * Math.PI / 180;
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 +
    Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lon - a.lon) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(Math.min(1, h)));
}

function etaMinutes(distanceKm, speedKmh = 40) {
  return Math.max(1, Math.round((distanceKm / speedKmh) * 60));
}

/**
 * Priority triage indicator from user-supplied cues (no medical diagnosis).
 */
function analyzeIncident(input = {}) {
  const flags = input.flags || {};
  const note = String(input.note || "").toLowerCase();
  let score = 20;
  const reasons = [];

  const hasUnconscious = Boolean(flags.unconscious) || /\b(unconscious|not waking|fainted|behosh|no response|unresponsive)\b/.test(note);
  const hasBleeding = Boolean(flags.bleeding) || /\b(bleeding|blood|hemorrhage|khoon|lohi)\b/.test(note);
  const hasTrapped = Boolean(flags.trapped) || /\b(trapped|pinned|crushed|stuck|fasa)\b/.test(note);
  const hasMulti = Boolean(flags.multiVictim) || /\b(multiple|2 people|3 people|several)\b/.test(note);
  const hasTwoWheeler = Boolean(flags.helmetless) || /\b(bike|scooter|two[- ]?wheeler|motorcycle|activa|helmet)\b/.test(note);

  if (hasUnconscious) { score += 35; reasons.push("Reporter flagged unresponsive person (+35)"); }
  if (hasBleeding) { score += 25; reasons.push("Reporter flagged visible bleeding (+25)"); }
  if (hasTrapped) { score += 20; reasons.push("Reporter flagged trapped person (+20)"); }
  if (hasMulti) { score += 15; reasons.push("Reporter indicated multiple persons (+15)"); }
  if (hasTwoWheeler) { score += 10; reasons.push("Two-wheeler involvement noted (+10)"); }
  if (input.roadType === "highway") { score += 5; reasons.push("Highway corridor (+5)"); }

  score = Math.min(100, score);
  let severity = "STANDARD";
  let requiredLevel = 2;
  if (score >= 60) {
    severity = "CRITICAL";
    requiredLevel = 1;
  } else if (score >= 40) {
    severity = "URGENT";
    requiredLevel = 2;
  }

  let vehicleType = "Vehicle";
  if (hasTwoWheeler) vehicleType = "Two-wheeler";
  else if (/\b(cyclist|bicycle)\b/.test(note)) vehicleType = "Cyclist";
  else if (/\b(pedestrian|walking|crossing)\b/.test(note)) vehicleType = "Pedestrian";
  else if (/\b(truck|bus|tempo|car|auto)\b/.test(note)) vehicleType = "Four-wheeler / Heavy";

  return {
    severity,
    severityScore: score,
    requiredLevel,
    vehicleType,
    reasons: reasons.length ? reasons : ["Baseline SOS alert (+20)"],
    structuredSummary: `${severity} (${score}/100) • ${vehicleType} • Level-${requiredLevel} Trauma capability filter`
  };
}

/**
 * Generates a safe, non-diagnostic structured emergency report using ONLY
 * user-provided fields (English, Hindi, Gujarati).
 */
function generateStructuredReport({ locationText, reporterName, affectedPersons, note, language = "en" }) {
  const loc = String(locationText || "").trim() || "coordinates attached";
  const rep = String(reporterName || "").trim() || "Unidentified reporter";
  const rawCount = String(affectedPersons || "").trim();
  const count = rawCount && rawCount.toLowerCase() !== "unknown" ? rawCount : "unknown";
  const extra = String(note || "").trim();

  if (language === "hi" || language === "hi-IN") {
    const countHi = count === "unknown" ? "अज्ञात" : count;
    return (
      `${loc} के पास सड़क दुर्घटना की सूचना मिली है। ` +
      `सूचनाकर्ता: ${rep}। प्रभावित व्यक्तियों की संख्या: ${countHi}। ` +
      (extra ? `सूचनाकर्ता का विवरण: "${extra}"। ` : "") +
      `कृपया घटना की समीक्षा करें और अधिकृत आपातकालीन प्रक्रिया के माध्यम से सहायता भेजें।`
    );
  }

  if (language === "gu" || language === "gu-IN") {
    const countGu = count === "unknown" ? "અજાણ્યું" : count;
    return (
      `${loc} પાસે માર્ગ અકસ્માતની જાણ થઈ છે. ` +
      `જાણ કરનાર: ${rep}. અસરગ્રસ્ત વ્યક્તિઓની સંખ્યા: ${countGu}. ` +
      (extra ? `નોંધ: "${extra}". ` : "") +
      `કૃપા કરીને ઘટનાની સમીક્ષા કરો અને અધિકૃત કટોકટી પ્રક્રિયા દ્વારા પ્રતિસાદ આપો.`
    );
  }

  return (
    `Road accident reported near ${loc}. ` +
    `Reporter: ${rep}. Number of affected persons: ${count}. ` +
    (extra ? `Reporter note: "${extra}". ` : "") +
    `Please review the incident and respond through the authorised emergency workflow.`
  );
}

/**
 * Filters by verified sample trauma capability, computes road-adjusted travel time,
 * and ranks eligible hospitals without inventing live bed capacity.
 */
function rankHospitals(here, list, triage = { requiredLevel: 2 }, roadType = "highway") {
  const detourFactor = 1.22;
  const avgSpeedKmh = roadType === "highway" ? 45 : 35;

  return list
    .filter(h => h.trauma)
    .map(h => {
      const straightKm = km(here, h);
      const roadKm = straightKm * detourFactor;
      const etaMin = etaMinutes(roadKm, avgSpeedKmh);

      let penalty = 0;
      if (triage.requiredLevel === 1 && (h.traumaLevel || 2) > 1) penalty += 6;
      if (typeof h.icuBeds === "number" && h.icuBeds <= 0) penalty += 15;
      if (typeof h.ackRate === "number") penalty += (1 - h.ackRate) * 10;

      const rankCost = Number((etaMin + penalty).toFixed(2));
      return {
        ...h,
        km: Number(straightKm.toFixed(2)),
        roadKm: Number(roadKm.toFixed(2)),
        etaMin,
        rankCost
      };
    })
    .sort((a, b) => a.rankCost - b.rankCost);
}

function matchHospitals(here, list) {
  return rankHospitals(here, list, { requiredLevel: 2 }, "highway");
}

function createIncidentState({
  id,
  here,
  gpsReal,
  manualLandmark,
  profile,
  who,
  affectedPersons,
  note,
  triage,
  rankedHospitals,
  nowMs
}) {
  const ts = nowMs || Date.now();
  const locationText = manualLandmark
    ? `${manualLandmark} (${here.lat.toFixed(4)}, ${here.lon.toFixed(4)})`
    : `${here.lat.toFixed(4)}, ${here.lon.toFixed(4)}`;

  const reports = {
    en: generateStructuredReport({ locationText, reporterName: profile?.name, affectedPersons, note, language: "en" }),
    hi: generateStructuredReport({ locationText, reporterName: profile?.name, affectedPersons, note, language: "hi" }),
    gu: generateStructuredReport({ locationText, reporterName: profile?.name, affectedPersons, note, language: "gu" })
  };

  return {
    id,
    createdAtMs: ts,
    closedAtMs: null,
    here,
    gpsReal: Boolean(gpsReal),
    manualLandmark: manualLandmark || "",
    who: who === "other" ? "other" : "self",
    affectedPersons: String(affectedPersons || "").trim() || "unknown",
    note: note || "",
    profile,
    triage,
    reports,
    witnessCount: 1,
    witnessIds: [profile?.name || "Primary Reporter"],
    officialCall: { status: "SHOWN_112_108", timestampMs: ts },
    familyAlert: {
      contactName: profile?.fam || "Family Contact",
      maskedPhone: maskPhone(profile?.mob),
      smsStatus: "SIMULATED_SENT",
      voiceStatus: "READY",
      sentAtMs: ts,
      deliveredAtMs: null,
      failureReason: null
    },
    hospitals: rankedHospitals.map((h, idx) => ({
      ...h,
      handoffStatus: idx === 0 ? "SENT" : "STANDBY",
      sentAtMs: idx === 0 ? ts : null,
      deliveredAtMs: null,
      acknowledgedAtMs: null,
      declineReason: null
    })),
    activeHospitalIndex: 0,
    ambulance: {
      assigned: false,
      unitId: null,
      assignedAtMs: null,
      etaMin: null,
      currentLat: rankedHospitals[0]?.lat || here.lat,
      currentLon: rankedHospitals[0]?.lon || here.lon,
      status: "Requested"
    },
    overallStatus: rankedHospitals.length ? "AWAITING_HOSPITAL_ACK" : "NO_TRAUMA_MATCH_CALL_108",
    events: [
      { atMs: ts, step: "SOS_TRIGGERED", status: "COMPLETED", detail: `SOS activated (${who === "other" ? "Witness" : "Victim"} mode)` },
      { atMs: ts, step: "INCIDENT_CREATED", status: "ACTIVE", detail: `Incident ${id} created (${triage.severity}, ${triage.severityScore}/100)` },
      { atMs: ts, step: "OFFICIAL_CALL_SHOWN", status: "READY", detail: "Direct 112 / 108 official emergency call buttons active" },
      { atMs: ts, step: "FAMILY_ALERT_INITIATED", status: "SIMULATED_SENT", detail: `Simulated family alert queued for ${profile?.fam || "Contact"} (${maskPhone(profile?.mob)})` }
    ].concat(
      rankedHospitals.length
        ? [{ atMs: ts, step: "HOSPITAL_NOTIFIED", status: "SIMULATED_SENT", detail: `Simulated notification sent to #1 ${rankedHospitals[0].name} (ETA ${rankedHospitals[0].etaMin} min)` }]
        : [{ atMs: ts, step: "FALLBACK_108", status: "ACTION_REQUIRED", detail: "No trauma hospital matched; dial 108/112 directly" }]
    )
  };
}

function advanceHandoff(state, action, nowMs) {
  const ts = nowMs || Date.now();
  const idx = state.activeHospitalIndex;
  const active = state.hospitals[idx];

  switch (action.type) {
    case "LOCATION_UPDATED": {
      if (action.here) state.here = action.here;
      if (typeof action.gpsReal === "boolean") state.gpsReal = action.gpsReal;
      if (typeof action.manualLandmark === "string") state.manualLandmark = action.manualLandmark;
      state.events.push({
        atMs: ts,
        step: "LOCATION_UPDATED",
        status: "UPDATED",
        detail: `Location updated to ${state.here.lat.toFixed(4)}, ${state.here.lon.toFixed(4)}${state.manualLandmark ? " (" + state.manualLandmark + ")" : ""}`
      });
      break;
    }
    case "FAMILY_SMS_DELIVERED": {
      state.familyAlert.smsStatus = "SIMULATED_DELIVERED";
      state.familyAlert.deliveredAtMs = ts;
      state.events.push({ atMs: ts, step: "FAMILY_DELIVERY_STATUS", status: "SIMULATED_DELIVERED", detail: "Simulated family SMS marked delivered" });
      break;
    }
    case "FAMILY_SMS_FAILED": {
      state.familyAlert.smsStatus = "SIMULATED_FAILED";
      state.familyAlert.failureReason = action.reason || "Carrier timeout (simulated)";
      state.familyAlert.voiceStatus = "TRIGGERED_FALLBACK";
      state.events.push({
        atMs: ts,
        step: "FAMILY_VOICE_FALLBACK",
        status: "FALLBACK_TRIGGERED",
        detail: `Simulated SMS failed (${state.familyAlert.failureReason}); automated voice alert ready`
      });
      break;
    }
    case "HOSPITAL_DELIVERED": {
      if (active && active.handoffStatus === "SENT") {
        active.handoffStatus = "DELIVERED";
        active.deliveredAtMs = ts;
        state.events.push({ atMs: ts, step: "HOSPITAL_DELIVERED", status: "DELIVERED", detail: `${active.name} received simulated packet` });
      }
      break;
    }
    case "HOSPITAL_ACK_AND_ASSIGN": {
      if (!active) break;
      if (!active.deliveredAtMs) active.deliveredAtMs = ts;
      active.handoffStatus = "ACKNOWLEDGED";
      active.acknowledgedAtMs = ts;
      state.ambulance = {
        assigned: true,
        unitId: action.unitId || `SIM-AMB-${104 + idx}`,
        assignedAtMs: ts,
        etaMin: active.etaMin,
        currentLat: active.lat,
        currentLon: active.lon,
        status: action.status || "En route"
      };
      state.overallStatus = "AMBULANCE_ASSIGNED";
      state.events.push({
        atMs: ts,
        step: "HOSPITAL_ACKNOWLEDGED",
        status: "ACKNOWLEDGED",
        detail: `${active.name} acknowledged incident`
      });
      state.events.push({
        atMs: ts,
        step: "AMBULANCE_ASSIGNED",
        status: state.ambulance.status,
        detail: `Simulated unit ${state.ambulance.unitId} assigned (${state.ambulance.status}, ETA ${active.etaMin} min)`
      });
      break;
    }
    case "HOSPITAL_NO_REPLY_OR_DECLINE": {
      if (!active) break;
      const reason = action.reason || "No reply before demo SLA timeout";
      active.handoffStatus = action.declined ? "DECLINED" : "TIMED_OUT";
      active.declineReason = reason;
      state.events.push({
        atMs: ts,
        step: action.declined ? "HOSPITAL_DECLINED" : "HOSPITAL_TIMEOUT",
        status: active.handoffStatus,
        detail: `${active.name}: ${reason}`
      });

      const nextIdx = idx + 1;
      if (nextIdx < state.hospitals.length) {
        state.activeHospitalIndex = nextIdx;
        const nextH = state.hospitals[nextIdx];
        nextH.handoffStatus = "SENT";
        nextH.sentAtMs = ts;
        state.overallStatus = "ESCALATED_AWAITING_ACK";
        state.events.push({
          atMs: ts,
          step: "ESCALATED",
          status: "ESCALATED",
          detail: `Escalated to #${nextIdx + 1} ${nextH.name} (ETA ${nextH.etaMin} min)`
        });
      } else {
        state.overallStatus = "ALL_HOSPITALS_EXHAUSTED_CALL_108";
        state.events.push({
          atMs: ts,
          step: "FALLBACK_108",
          status: "ACTION_REQUIRED",
          detail: "All sample hospitals timed out/declined; direct 108/112 call required"
        });
      }
      break;
    }
    case "AMBULANCE_STATUS": {
      if (!AMBULANCE_STATUSES.includes(action.status)) break;
      state.ambulance.status = action.status;
      if (typeof action.lat === "number" && typeof action.lon === "number") {
        state.ambulance.currentLat = action.lat;
        state.ambulance.currentLon = action.lon;
      }
      if (action.status === "Arrived") {
        state.ambulance.currentLat = state.here.lat;
        state.ambulance.currentLon = state.here.lon;
        state.overallStatus = "AMBULANCE_ARRIVED";
        state.events.push({ atMs: ts, step: "AMBULANCE_ARRIVED", status: "Arrived", detail: `${state.ambulance.unitId || "Simulated ambulance"} arrived at scene` });
      } else if (action.status === "Completed") {
        state.overallStatus = "COMPLETED";
        state.events.push({ atMs: ts, step: "AMBULANCE_COMPLETED", status: "Completed", detail: `${state.ambulance.unitId || "Simulated ambulance"} handoff completed` });
      } else {
        state.events.push({ atMs: ts, step: "AMBULANCE_STATUS", status: action.status, detail: `Simulated ambulance status: ${action.status}` });
      }
      break;
    }
    case "AMBULANCE_ARRIVED": {
      return advanceHandoff(state, { type: "AMBULANCE_STATUS", status: "Arrived" }, ts);
    }
    case "INCIDENT_CLOSED": {
      state.closedAtMs = ts;
      if (state.ambulance.assigned && state.ambulance.status !== "Completed") {
        state.ambulance.status = "Completed";
      }
      state.overallStatus = "CLOSED";
      state.events.push({
        atMs: ts,
        step: "INCIDENT_CLOSED",
        status: "CLOSED",
        detail: action.reason || "Incident closed; audit timeline preserved"
      });
      break;
    }
  }
  return state;
}

function findNearbyIncident(activeIncidents, here, nowMs = Date.now(), radiusKm = 0.15, windowMs = 180 * 1000) {
  return activeIncidents.find(inc =>
    inc.overallStatus !== "CLOSED" &&
    inc.overallStatus !== "AMBULANCE_ARRIVED" &&
    inc.overallStatus !== "COMPLETED" &&
    (nowMs - inc.createdAtMs) <= windowMs &&
    km(inc.here, here) <= radiusKm
  ) || null;
}

function clusterOrCreateIncident(activeIncidents, incoming) {
  const nowMs = incoming.nowMs || Date.now();
  const match = incoming.forceSeparate ? null : findNearbyIncident(activeIncidents, incoming.here, nowMs);

  if (match) {
    match.witnessCount += 1;
    const witnessName = incoming.profile?.name || `Witness #${match.witnessCount}`;
    match.witnessIds.push(witnessName);
    if (incoming.triage && incoming.triage.severityScore > match.triage.severityScore) {
      match.triage = incoming.triage;
    }
    match.events.push({
      atMs: nowMs,
      step: "WITNESS_MERGED",
      status: "MERGED",
      detail: `Confirmed merge of witness report from ${witnessName} (${Math.round(km(match.here, incoming.here) * 1000)}m away); reporters: ${match.witnessCount}`
    });
    return { merged: true, incident: match };
  }

  const created = createIncidentState(incoming);
  activeIncidents.push(created);
  return { merged: false, incident: created };
}

export {
  CORRIDOR_CENTER,
  SAMPLE_FICTIONAL_PROFILE,
  CORRIDOR_HOSPITALS,
  SCENARIO_PRESETS,
  AMBULANCE_STATUSES,
  maskPhone,
  km,
  etaMinutes,
  analyzeIncident,
  generateStructuredReport,
  rankHospitals,
  matchHospitals,
  createIncidentState,
  advanceHandoff,
  findNearbyIncident,
  clusterOrCreateIncident
};
