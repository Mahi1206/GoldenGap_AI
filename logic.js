// GoldenGap AI — Core emergency matching, handoff state machine, clustering,
// ambulance lifecycle, and safe structured report templates.
// Shared across Node.js backend, React Web Dashboard, and React Native Expo Mobile App.

const CORRIDOR_CENTER = {
  lat: 22.5645,
  lon: 72.9289,
  label: "Anand–Nadiad Corridor (NH-48 / SH), Gujarat (DEMO)"
};

// DEMO_SYNTHETIC: Clearly fictional sample profile for hackathon demos only (no real personal info).
const SAMPLE_FICTIONAL_PROFILE = {
  id: "demo-synthetic-profile",
  name: "Aarav Patel",
  blood: "O+",
  fam: "Meera Patel",
  rel: "Mother",
  mob: "9800011223", // DEMO_SYNTHETIC placeholder — redacted in API responses
  alt: "",
  demoSynthetic: true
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

const AMBULANCE_STAGE_ORDER = {
  Requested: 0,
  Accepted: 1,
  Assigned: 2,
  "En route": 3,
  Arrived: 4,
  Completed: 5
};

const STALE_AVAILABILITY_MS = 24 * 60 * 60 * 1000;
const TERMINAL_HANDOFF_STATES = new Set([
  "CLOSED",
  "ALL_HOSPITALS_EXHAUSTED_CALL_108",
  "NO_TRAUMA_MATCH_CALL_108",
  "AMBULANCE_ARRIVED",
  "COMPLETED"
]);

const EXACT_COORD_RE = /-?\d{1,3}\.\d{3,}\s*,\s*-?\d{1,3}\.\d{3,}/g;
const MAP_URL_RE = /https?:\/\/(?:maps\.google\.com|www\.google\.com\/maps)[^\s)]*/gi;

function maskPhone(phone) {
  const digits = String(phone || "").replace(/\D/g, "");
  if (digits.length < 4) return "****";
  return "*".repeat(digits.length - 4) + digits.slice(-4);
}

function isValidCoord(here) {
  return Boolean(
    here &&
    typeof here === "object" &&
    Number.isFinite(here.lat) &&
    Number.isFinite(here.lon) &&
    here.lat >= -90 &&
    here.lat <= 90 &&
    here.lon >= -180 &&
    here.lon <= 180
  );
}

/**
 * Strips raw phone numbers (`mob`, `alt`) so incident records and API payloads
 * NEVER expose unmasked family contact numbers.
 */
function sanitizeProfile(profile = {}) {
  const p = profile && typeof profile === "object" ? profile : {};
  const rawMob = p.mob ? String(p.mob).trim() : "";
  const rawAlt = p.alt ? String(p.alt).trim() : "";
  const maskedMob = rawMob
    ? maskPhone(rawMob)
    : (p.maskedMob ? String(p.maskedMob) : "****");
  const maskedAlt = rawAlt
    ? maskPhone(rawAlt)
    : (p.maskedAlt ? String(p.maskedAlt) : "");

  const out = {
    id: p.id ? String(p.id).trim().slice(0, 80) : null,
    name: String(p.name || "Reporter").trim().slice(0, 80) || "Reporter",
    blood: String(p.blood ?? "").trim().slice(0, 12),
    fam: String(p.fam || "Family Contact").trim().slice(0, 80) || "Family Contact",
    rel: String(p.rel || "").trim().slice(0, 40),
    consent: Boolean(p.consent),
    consentAtMs: p.consent ? (Number.isFinite(p.consentAtMs) ? p.consentAtMs : null) : null,
    maskedMob,
    maskedAlt
  };
  if (p.demoSynthetic) out.demoSynthetic = true;
  return out;
}

function km(a, b) {
  if (!isValidCoord(a) || !isValidCoord(b)) return Infinity;
  const r = d => d * Math.PI / 180;
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 +
    Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lon - a.lon) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(Math.min(1, h)));
}

function etaMinutes(distanceKm, speedKmh = 40) {
  return Math.max(1, Math.round((distanceKm / speedKmh) * 60));
}

function hasPositiveMatch(text, regex) {
  if (!text) return false;
  const flags = regex.flags.includes("g") ? regex.flags : `${regex.flags}g`;
  const globalRe = new RegExp(regex.source, flags);
  const clauseBreak = /[.,;!?\u0964\n]|\b(?:but|however|although|yet|lekin|par|pan|magar)\b|लेकिन|परंतु|પણ|પરંતુ/gi;
  const preNeg = /(?:^|\s)(?:not|no|isn't|isnt|wasn't|wasnt|aren't|arent|without|neither|never|none|zero|denies|denied|clear of|free of|non-|nahi|nahin|nathi|bina|नहीं|नही|बिना|નથી|નહીં|નહી|વગર)\s*(?:any|a|an|very|really|currently|even|showing|having)?\s*$/i;
  const postNeg = /^\s*(?:nahi|nahin|nathi|नहीं|नही|નથી|નહીં)(?=\s|$|[.,;!?\u0964])/i;

  let m;
  while ((m = globalRe.exec(text)) !== null) {
    const start = m.index;
    const end = m.index + m[0].length;
    const beforeAll = text.slice(Math.max(0, start - 36), start);
    const breaksBefore = [...beforeAll.matchAll(clauseBreak)];
    const beforeClause = breaksBefore.length
      ? beforeAll.slice(breaksBefore[breaksBefore.length - 1].index + breaksBefore[breaksBefore.length - 1][0].length)
      : beforeAll;

    const afterAll = text.slice(end, end + 20);
    const afterMatch = afterAll.match(clauseBreak);
    const afterClause = afterMatch ? afterAll.slice(0, afterMatch.index) : afterAll;

    if (!preNeg.test(beforeClause) && !postNeg.test(afterClause)) {
      return true;
    }
    if (m[0].length === 0) globalRe.lastIndex += 1;
  }
  return false;
}

/**
 * Priority triage indicator from user-supplied cues (no medical diagnosis).
 * Supports English, romanized Hindi/Gujarati, Devanagari Hindi, and Gujarati script,
 * with negation awareness and helmet vs helmetless separation.
 */
function analyzeIncident(input = {}) {
  const flags = input.flags || {};
  const note = String(input.note || "").toLowerCase();
  let score = 20;
  const reasons = [];

  // Positive phrases containing negation words (e.g. "not waking", "no response", "होश में नहीं")
  const explicitNoResponse =
    (!/\bnot\s+unresponsive\b/i.test(note) && /\b(not waking(?: up)?|no response|non[- ]?responsive)\b/i.test(note)) ||
    /(होश में नहीं|कोई प्रतिक्रिया नहीं|ભાનમાં નથી|કોઈ પ્રતિસાદ નથી)/.test(note);

  const hasUnconscious =
    Boolean(flags.unconscious) ||
    explicitNoResponse ||
    hasPositiveMatch(note, /\b(unconscious|unresponsive|fainted|behosh|passed out|collapsed)\b/i) ||
    hasPositiveMatch(note, /(बेहोश|अचेत|बेशुद्ध|બેભાન|અચેત)/);

  const hasBleeding =
    Boolean(flags.bleeding) ||
    hasPositiveMatch(note, /\b(bleeding|blood|hemorrhage|haemorrhage|khoon|lohi|bleeds)\b/i) ||
    hasPositiveMatch(note, /(खून|रक्तस्राव|रक्त|લોહી|રક્તસ્ત્રાવ)/);

  const hasTrapped =
    Boolean(flags.trapped) ||
    hasPositiveMatch(note, /\b(trapped|pinned|crushed|stuck|fasa|fasi|fasayel)\b/i) ||
    hasPositiveMatch(note, /(फंसा|फंसी|फँसा|फस गए|दबा हुआ|ફસાયેલ|ફસાયો|ફસાયા|અટવાયેલ|દબાયેલ)/);

  const hasMulti =
    Boolean(flags.multiVictim) ||
    hasPositiveMatch(note, /\b(?:multiple|several|many|pile[- ]?up|mass)\b/i) ||
    hasPositiveMatch(note, /\b(?:[2-9]|\d{2,})\s*(?:people|persons?|victims?|riders?|passengers?|injured|hurt|casualties|log|vyakti|loko)\b/i) ||
    hasPositiveMatch(note, /\b(?:two|three|four|five|six|seven|eight|nine|ten)\s*(?:people|persons?|victims?|riders?|passengers?|injured|hurt|casualties)\b/i) ||
    hasPositiveMatch(note, /(कई लोग|अनेक लोग|[2-9]\d*\s*लोग|[2-9]\d*\s*व्यक्ति|दो लोग|तीन लोग|चार लोग|पांच लोग|ઘણા લોકો|અનેક લોકો|[2-9]\d*\s*લોકો|[2-9]\d*\s*વ્યક્તિ|બે લોકો|ત્રણ લોકો|ચાર લોકો|પાંચ લોકો)/);

  // Separate explicit helmetless cues from "wearing helmet" (never treat wearing a helmet as a risk cue!)
  const hasExplicitHelmetless =
    Boolean(flags.helmetless) ||
    /\b(?:no|without|not wearing|missing|bina)\s+(?:a\s+)?helmet\b|\bhelmetless\b/i.test(note) ||
    /(बिना हेलमेट|हेलमेट नहीं|हेलमेट के बिना|હેલ્મેટ વગર|હેલ્મેટ નથી|હેલ્મેટ વિના)/.test(note);

  const hasTwoWheelerVehicle =
    hasPositiveMatch(note, /\b(?:bike|scooter|two[- ]?wheeler|motorcycle|motorbike|activa|moped|scooty)\b/i) ||
    hasPositiveMatch(note, /(बाइक|स्कूटर|मोटरसाइकिल|दोपहिया|बाઇક|સ્કૂટર|મોટરસાઇકલ|ટુ-વ્હીલર|બાઈક)/);

  const hasTwoWheelerRisk = hasExplicitHelmetless || hasTwoWheelerVehicle;

  if (hasUnconscious) { score += 35; reasons.push("Reporter flagged unresponsive person (+35)"); }
  if (hasBleeding) { score += 25; reasons.push("Reporter flagged visible bleeding (+25)"); }
  if (hasTrapped) { score += 20; reasons.push("Reporter flagged trapped person (+20)"); }
  if (hasMulti) { score += 15; reasons.push("Reporter indicated multiple persons (+15)"); }
  if (hasExplicitHelmetless) {
    score += 10;
    reasons.push("Two-wheeler / helmetless cue noted (+10)");
  } else if (hasTwoWheelerVehicle) {
    score += 10;
    reasons.push("Two-wheeler involvement noted (+10)");
  }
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

  // Prioritize vulnerable road-user cues accurately so "two-wheeler hit a pedestrian" classifies as Pedestrian.
  const hasPedestrian =
    hasPositiveMatch(note, /\b(?:pedestrian|walking|footpath|(?:pedestrian|zebra)\s+crossing|crossing\s+(?:the\s+)?road)\b/i) ||
    hasPositiveMatch(note, /(पैदल|રાહદારી|ચાલતા|પગપાળા)/);
  const hasCyclist =
    hasPositiveMatch(note, /\b(?:cyclist|bicycle|cycle)\b/i) ||
    hasPositiveMatch(note, /(साइकिल|સાયકલ)/);
  const hasFourWheeler =
    hasPositiveMatch(note, /\b(?:truck|bus|tempo|car|auto|rickshaw|van|suv|tractor)\b/i) ||
    hasPositiveMatch(note, /(कार|ट्रक|बस|ऑटो|रिक्शा|टेम्पो|કાર|ટ્રક|બસ|ઓટો|રિક્ષા)/);

  let vehicleType = "Vehicle";
  if (hasPedestrian) vehicleType = "Pedestrian";
  else if (hasCyclist) vehicleType = "Cyclist";
  else if (hasTwoWheelerRisk) vehicleType = "Two-wheeler";
  else if (hasFourWheeler) vehicleType = "Four-wheeler / Heavy";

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

function checkAvailabilityStaleness(lastAvailabilityUpdate, nowMs = Date.now()) {
  const raw = String(lastAvailabilityUpdate || "").trim();
  if (!raw) return { stale: true, note: "Missing availability timestamp" };
  const isoMatch = raw.match(/\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d{2}:\d{2})?/);
  if (!isoMatch) return { stale: true, note: "Static/unverified timestamp" };
  const parsed = Date.parse(isoMatch[0]);
  if (!Number.isFinite(parsed)) return { stale: true, note: "Unparseable availability timestamp" };
  const ageMs = Math.max(0, nowMs - parsed);
  if (ageMs > STALE_AVAILABILITY_MS) {
    return { stale: true, note: `Availability older than 24h (${Math.round(ageMs / 3600000)}h ago)` };
  }
  return { stale: false, note: null };
}

/**
 * Filters by verified sample trauma capability, computes road-adjusted travel time
 * using exact float ETA before adding penalties, handles graded ICU capacity,
 * clamped ackRate, traumaLevel=0 safety, and staleness flags.
 */
function rankHospitals(here, list, triage = { requiredLevel: 2 }, roadType = "highway", nowMs = Date.now()) {
  const detourFactor = 1.22;
  const avgSpeedKmh = roadType === "highway" ? 45 : 35;
  const hasCoords = isValidCoord(here);

  return (Array.isArray(list) ? list : [])
    .filter(h => h && h.trauma)
    .map(h => {
      const effectiveLevel = Number.isFinite(h.traumaLevel) && h.traumaLevel > 0 ? h.traumaLevel : 3;
      const clampedAck = typeof h.ackRate === "number" && Number.isFinite(h.ackRate)
        ? Math.min(1, Math.max(0, h.ackRate))
        : 0.5;
      const staleness = checkAvailabilityStaleness(h.lastAvailabilityUpdate, nowMs);

      let penalty = 0;
      if ((triage?.requiredLevel || 2) === 1 && effectiveLevel > 1) penalty += 6;
      if (typeof h.icuBeds === "number" && Number.isFinite(h.icuBeds)) {
        if (h.icuBeds <= 0) penalty += 15;
        else penalty -= Math.min(2.5, (h.icuBeds - 1) * 0.5);
      }
      penalty += (1 - clampedAck) * 10;
      if (staleness.stale) penalty += 2;

      if (!hasCoords) {
        return {
          ...h,
          ackRate: clampedAck,
          km: null,
          roadKm: null,
          etaMin: null,
          exactEtaMin: null,
          rankCost: Number(Math.max(0, penalty).toFixed(2)),
          availabilityStale: staleness.stale,
          stalenessNote: staleness.note
        };
      }

      const straightKm = km(here, h);
      const roadKm = straightKm * detourFactor;
      const exactEtaMin = Math.max(0.5, (roadKm / avgSpeedKmh) * 60);
      const etaMin = etaMinutes(roadKm, avgSpeedKmh);
      const rankCost = Number(Math.max(0, exactEtaMin + penalty).toFixed(2));

      return {
        ...h,
        ackRate: clampedAck,
        km: Number(straightKm.toFixed(2)),
        roadKm: Number(roadKm.toFixed(2)),
        etaMin,
        exactEtaMin: Number(exactEtaMin.toFixed(2)),
        rankCost,
        availabilityStale: staleness.stale,
        stalenessNote: staleness.note
      };
    })
    .sort((a, b) => {
      if (a.rankCost !== b.rankCost) return a.rankCost - b.rankCost;
      const bedsDiff = (b.icuBeds || 0) - (a.icuBeds || 0);
      if (bedsDiff !== 0) return bedsDiff;
      return (a.km ?? Infinity) - (b.km ?? Infinity);
    });
}

function splitHospitals(here, list, triage = { requiredLevel: 2 }, roadType = "highway", nowMs = Date.now()) {
  const safeList = Array.isArray(list) ? list : [];
  const hasCoords = isValidCoord(here);
  const eligible = rankHospitals(here, safeList, triage, roadType, nowMs);
  const excluded = safeList
    .filter(h => h && !h.trauma)
    .map(h => {
      const straightKm = hasCoords ? km(here, h) : null;
      return {
        ...h,
        km: straightKm !== null ? Number(straightKm.toFixed(2)) : null,
        roadKm: straightKm !== null ? Number((straightKm * 1.22).toFixed(2)) : null,
        excludedReason: "Non-trauma primary clinic"
      };
    });
  return { eligible, excluded };
}

function matchHospitals(here, list) {
  return rankHospitals(here, list, { requiredLevel: 2 }, "highway");
}

function formatLocationText(here, manualLandmark) {
  const lm = String(manualLandmark || "").trim();
  const hasCoords = isValidCoord(here);
  if (lm && hasCoords) return `${lm} (${here.lat.toFixed(4)}, ${here.lon.toFixed(4)})`;
  if (lm) return lm;
  if (hasCoords) return `${here.lat.toFixed(4)}, ${here.lon.toFixed(4)}`;
  return "GPS unavailable — manual landmark pending";
}

function buildReports(state) {
  const locationText = formatLocationText(state.here, state.manualLandmark);
  const reporterName = state.profile?.name;
  const affectedPersons = state.affectedPersons;
  const note = state.note;
  return {
    en: generateStructuredReport({ locationText, reporterName, affectedPersons, note, language: "en" }),
    hi: generateStructuredReport({ locationText, reporterName, affectedPersons, note, language: "hi" }),
    gu: generateStructuredReport({ locationText, reporterName, affectedPersons, note, language: "gu" })
  };
}

function normalizeClientMetrics(clientMetrics, nowMs) {
  if (!clientMetrics || typeof clientMetrics !== "object") return null;
  const clean = {};
  for (const key of ["sosInitiatedAtMs", "gpsCapturedAtMs", "reportReadyAtMs", "countdownStartedAtMs"]) {
    const val = Number(clientMetrics[key]);
    if (Number.isFinite(val) && val > 0 && val <= nowMs + 10000) {
      clean[key] = Math.round(val);
    }
  }
  return Object.keys(clean).length ? clean : null;
}

function redactTextCoords(str) {
  return String(str || "")
    .replace(MAP_URL_RE, "[map link redacted after close]")
    .replace(EXACT_COORD_RE, "[coordinates redacted]");
}

function redactLocation(state) {
  state.hasGps = Boolean(state.gpsReal || state.gpsAvailable);
  state.coarseArea = state.manualLandmark ? redactTextCoords(state.manualLandmark).trim() : null;
  state.here = null;
  state.gpsReal = false;
  state.gpsAvailable = false;
  state.locationRedacted = true;
  if (state.ambulance) {
    state.ambulance.currentLat = null;
    state.ambulance.currentLon = null;
  }
  if (state.note) {
    state.note = redactTextCoords(state.note);
  }
  if (state.reports && typeof state.reports === "object") {
    for (const lang of Object.keys(state.reports)) {
      state.reports[lang] = redactTextCoords(state.reports[lang]);
    }
  }
  if (Array.isArray(state.events)) {
    state.events = state.events.map(ev => {
      if (ev.step === "LOCATION_UPDATED" || ev.step === "INCIDENT_CREATED" || ev.step === "WITNESS_MERGED") {
        return { ...ev, detail: redactTextCoords(ev.detail) };
      }
      return ev;
    });
  }
  return state;
}

function createIncidentState({
  id,
  here,
  gpsReal,
  gpsAvailable,
  manualLandmark,
  profile,
  who,
  affectedPersons,
  note,
  flags,
  roadType,
  triage,
  rankedHospitals,
  excludedHospitals,
  clientMetrics,
  nowMs
}) {
  const ts = Number.isFinite(nowMs) ? nowMs : Date.now();
  const hasCoords = isValidCoord(here);
  const safeHere = hasCoords ? { lat: Number(here.lat), lon: Number(here.lon) } : null;
  const effectiveGps = Boolean((gpsReal ?? gpsAvailable) && hasCoords);
  const safeProfile = sanitizeProfile(profile);
  const safeRoadType = roadType === "rural" ? "rural" : "highway";
  const safeTriage = triage || analyzeIncident({ flags, note, roadType: safeRoadType });
  const safeRanked = Array.isArray(rankedHospitals) ? rankedHospitals : [];
  const safeExcluded = Array.isArray(excludedHospitals) ? excludedHospitals : [];
  const safeMetrics = normalizeClientMetrics(clientMetrics, ts);
  const locationText = formatLocationText(safeHere, manualLandmark);

  const reports = {
    en: generateStructuredReport({ locationText, reporterName: safeProfile.name, affectedPersons, note, language: "en" }),
    hi: generateStructuredReport({ locationText, reporterName: safeProfile.name, affectedPersons, note, language: "hi" }),
    gu: generateStructuredReport({ locationText, reporterName: safeProfile.name, affectedPersons, note, language: "gu" })
  };

  const reportTs = Number.isFinite(nowMs) ? ts : Date.now();
  const alertTs = Number.isFinite(nowMs) ? ts : Date.now();

  return {
    id,
    createdAtMs: ts,
    closedAtMs: null,
    here: safeHere,
    gpsReal: effectiveGps,
    gpsAvailable: effectiveGps,
    locationRedacted: false,
    manualLandmark: String(manualLandmark || "").trim(),
    roadType: safeRoadType,
    flags: flags && typeof flags === "object" ? { ...flags } : {},
    who: who === "other" || who === "others" ? "other" : "self",
    affectedPersons: String(affectedPersons || "").trim() || "unknown",
    note: String(note || "").trim(),
    profile: safeProfile,
    triage: safeTriage,
    reports,
    excludedHospitals: safeExcluded,
    clientMetrics: safeMetrics,
    witnessCount: 1,
    witnessIds: [safeProfile.name || "Primary Reporter"],
    witnessKeys: [safeProfile.id || safeProfile.name.toLowerCase()],
    officialCall: { status: "SHOWN_112_108", timestampMs: reportTs },
    familyAlert: {
      contactName: safeProfile.fam || "Family Contact",
      maskedPhone: safeProfile.maskedMob,
      smsStatus: "SIMULATED_SENT",
      voiceStatus: "READY",
      voiceMode: null,
      sentAtMs: alertTs,
      deliveredAtMs: null,
      smsFailedAtMs: null,
      voiceTriggeredAtMs: null,
      failureReason: null
    },
    hospitals: safeRanked.map((h, idx) => ({
      ...h,
      handoffStatus: idx === 0 ? "SENT" : "STANDBY",
      sentAtMs: idx === 0 ? alertTs : null,
      deliveredAtMs: null,
      acknowledgedAtMs: null,
      declinedAtMs: null,
      timedOutAtMs: null,
      declineReason: null
    })),
    activeHospitalIndex: 0,
    ambulance: {
      assigned: false,
      unitId: null,
      assignedAtMs: null,
      arrivedAtMs: null,
      completedAtMs: null,
      etaMin: null,
      currentLat: hasCoords ? (safeRanked[0]?.lat ?? safeHere.lat) : null,
      currentLon: hasCoords ? (safeRanked[0]?.lon ?? safeHere.lon) : null,
      status: "Requested"
    },
    overallStatus: safeRanked.length ? "AWAITING_HOSPITAL_ACK" : "NO_TRAUMA_MATCH_CALL_108",
    events: [
      { atMs: ts, step: "SOS_TRIGGERED", status: "COMPLETED", detail: `SOS activated (${who === "other" || who === "others" ? "Witness" : "Victim"} mode)` },
      { atMs: ts, step: "INCIDENT_CREATED", status: "ACTIVE", detail: `Incident ${id} created (${safeTriage.severity}, ${safeTriage.severityScore}/100)${effectiveGps ? "" : " — no live GPS"}` },
      { atMs: reportTs, step: "OFFICIAL_CALL_SHOWN", status: "READY", detail: "Direct 112 / 108 official emergency call buttons active" },
      { atMs: alertTs, step: "FAMILY_ALERT_INITIATED", status: "SIMULATED_SENT", detail: `Family alert queued for ${safeProfile.fam || "Contact"} (${safeProfile.maskedMob})` }
    ].concat(
      safeRanked.length
        ? [{ atMs: alertTs, step: "HOSPITAL_NOTIFIED", status: "SIMULATED_SENT", detail: `Notification sent to #1 ${safeRanked[0].name}${safeRanked[0].etaMin !== null ? ` (ETA ${safeRanked[0].etaMin} min)` : " (ETA pending location)"}` }]
        : [{ atMs: alertTs, step: "FALLBACK_108", status: "ACTION_REQUIRED", detail: "No trauma hospital matched; dial 108/112 directly" }]
    )
  };
}

function rerankUnassignedHospitals(state, catalog, nowMs) {
  if (!state || state.ambulance?.assigned || TERMINAL_HANDOFF_STATES.has(state.overallStatus) || !isValidCoord(state.here)) {
    return;
  }
  const safeCatalog = Array.isArray(catalog) && catalog.length ? catalog : CORRIDOR_HOSPITALS;
  const { eligible, excluded } = splitHospitals(state.here, safeCatalog, state.triage, state.roadType || "highway", nowMs);
  state.excludedHospitals = excluded;

  if (!Array.isArray(state.hospitals) || state.hospitals.length === 0) {
    state.hospitals = eligible.map((h, idx) => ({
      ...h,
      handoffStatus: idx === 0 ? "SENT" : "STANDBY",
      sentAtMs: idx === 0 ? nowMs : null,
      deliveredAtMs: null,
      acknowledgedAtMs: null,
      declinedAtMs: null,
      timedOutAtMs: null,
      declineReason: null
    }));
    state.activeHospitalIndex = 0;
    if (!state.hospitals.length) state.overallStatus = "NO_TRAUMA_MATCH_CALL_108";
    return;
  }

  const eligibleById = new Map(eligible.map(h => [h.id, h]));
  const existingIds = new Set(state.hospitals.map(h => h.id));
  const activeEntry = state.hospitals[state.activeHospitalIndex] || null;
  const hasPriorDecision = state.hospitals.some(
    h => h.handoffStatus === "TIMED_OUT" || h.handoffStatus === "DECLINED" || h.handoffStatus === "ACKNOWLEDGED"
  );

  // If escalation/decline/ack has already occurred (e.g. ESCALATED_AWAITING_ACK), preserve all
  // non-STANDBY slots verbatim and only re-rank remaining STANDBY hospitals.
  if (hasPriorDecision || state.overallStatus === "ESCALATED_AWAITING_ACK") {
    const fixedSlots = state.hospitals.filter(h => h.handoffStatus !== "STANDBY");
    const standbyExisting = state.hospitals
      .filter(h => h.handoffStatus === "STANDBY")
      .map(h => {
        const fresh = eligibleById.get(h.id);
        return fresh ? { ...h, ...fresh, handoffStatus: "STANDBY" } : h;
      });
    const standbyNew = eligible
      .filter(h => !existingIds.has(h.id))
      .map(h => ({
        ...h,
        handoffStatus: "STANDBY",
        sentAtMs: null,
        deliveredAtMs: null,
        acknowledgedAtMs: null,
        declinedAtMs: null,
        timedOutAtMs: null,
        declineReason: null
      }));
    const rerankedStandby = [...standbyExisting, ...standbyNew].sort((a, b) => {
      const costA = a.rankCost ?? Infinity;
      const costB = b.rankCost ?? Infinity;
      if (costA !== costB) return costA - costB;
      return (b.icuBeds || 0) - (a.icuBeds || 0);
    });
    state.hospitals = [...fixedSlots, ...rerankedStandby];
    if (activeEntry) {
      const keptIdx = state.hospitals.findIndex(h => h.id === activeEntry.id);
      if (keptIdx >= 0) state.activeHospitalIndex = keptIdx;
    }
    return;
  }

  // In initial AWAITING_HOSPITAL_ACK (no declines/timeouts yet), re-rank eligible list so hospitals[0]
  // reflects the updated location while preserving the existing SENT/DELIVERED entry and tracking
  // activeHospitalIndex to it (never dropping an in-flight handoff or resetting to index 0 blindly).
  const priorById = new Map(state.hospitals.map(h => [h.id, h]));
  state.hospitals = eligible.map(h => {
    const prev = priorById.get(h.id);
    if (!prev) {
      return {
        ...h,
        handoffStatus: "STANDBY",
        sentAtMs: null,
        deliveredAtMs: null,
        acknowledgedAtMs: null,
        declinedAtMs: null,
        timedOutAtMs: null,
        declineReason: null
      };
    }
    return {
      ...prev,
      ...h,
      handoffStatus: prev.handoffStatus,
      sentAtMs: prev.sentAtMs,
      deliveredAtMs: prev.deliveredAtMs,
      acknowledgedAtMs: prev.acknowledgedAtMs,
      declinedAtMs: prev.declinedAtMs,
      timedOutAtMs: prev.timedOutAtMs,
      declineReason: prev.declineReason
    };
  });
  if (activeEntry) {
    const keptIdx = state.hospitals.findIndex(h => h.id === activeEntry.id);
    if (keptIdx >= 0) state.activeHospitalIndex = keptIdx;
  }
  if (!state.hospitals.length) {
    state.overallStatus = "NO_TRAUMA_MATCH_CALL_108";
  }
}

function validateHandoffAction(state, action) {
  if (!state || !action || !action.type) {
    return { ok: false, status: 400, error: "Invalid handoff action" };
  }
  const active = state.hospitals?.[state.activeHospitalIndex];

  switch (action.type) {
    case "LOCATION_UPDATED": {
      if (state.overallStatus === "CLOSED") {
        return { ok: false, status: 409, error: "Cannot update location on a closed incident" };
      }
      if (action.here !== undefined && action.here !== null && !isValidCoord(action.here)) {
        return { ok: false, status: 400, error: "Invalid coordinates: lat must be -90..90 and lon must be -180..180" };
      }
      return { ok: true };
    }
    case "FAMILY_SMS_DELIVERED": {
      if (state.overallStatus === "CLOSED") {
        return { ok: false, status: 409, error: "Cannot update SMS status on a closed incident" };
      }
      return { ok: true };
    }
    case "FAMILY_SMS_FAILED": {
      if (state.overallStatus === "CLOSED") {
        return { ok: false, status: 409, error: "Cannot trigger SMS fallback on a closed incident" };
      }
      return { ok: true };
    }
    case "HOSPITAL_DELIVERED": {
      if (TERMINAL_HANDOFF_STATES.has(state.overallStatus) || state.ambulance?.assigned || !active || active.handoffStatus !== "SENT") {
        return { ok: false, status: 409, error: "No sent hospital handoff awaiting delivery" };
      }
      return { ok: true };
    }
    case "HOSPITAL_ACK_AND_ASSIGN": {
      if (state.overallStatus === "CLOSED") {
        return { ok: false, status: 409, error: "Cannot acknowledge a closed incident" };
      }
      if (state.overallStatus === "ALL_HOSPITALS_EXHAUSTED_CALL_108" || state.overallStatus === "NO_TRAUMA_MATCH_CALL_108") {
        return { ok: false, status: 409, error: "No eligible hospital awaiting acknowledgement; call 108/112 directly" };
      }
      if (state.overallStatus === "AMBULANCE_ARRIVED" || state.overallStatus === "COMPLETED") {
        return { ok: false, status: 409, error: "Incident already progressed past hospital acknowledgement" };
      }
      if (!state.hospitals || state.hospitals.length === 0 || !active) {
        return { ok: false, status: 409, error: "No eligible trauma hospital available to acknowledge" };
      }
      if (state.ambulance?.assigned) {
        return { ok: false, status: 409, error: "Incident is already acknowledged and assigned" };
      }
      if (action.status && !["Accepted", "Assigned"].includes(action.status)) {
        return { ok: false, status: 400, error: "Acknowledgement status must be 'Accepted' or 'Assigned'" };
      }
      return { ok: true };
    }
    case "HOSPITAL_NO_REPLY_OR_DECLINE": {
      if (state.ambulance?.assigned) {
        return { ok: false, status: 409, error: "Cannot decline or time out after hospital acknowledgement and assignment" };
      }
      if (TERMINAL_HANDOFF_STATES.has(state.overallStatus)) {
        return { ok: false, status: 409, error: `Cannot decline or time out in state ${state.overallStatus}` };
      }
      if (!active) {
        return { ok: false, status: 409, error: "No active hospital to decline or time out" };
      }
      return { ok: true };
    }
    case "AMBULANCE_ARRIVED":
    case "AMBULANCE_STATUS": {
      const target = action.type === "AMBULANCE_ARRIVED" ? "Arrived" : action.status;
      if (!AMBULANCE_STATUSES.includes(target)) {
        return { ok: false, status: 400, error: `Invalid status. Allowed: ${AMBULANCE_STATUSES.join(", ")}` };
      }
      if (state.overallStatus === "CLOSED") {
        return { ok: false, status: 409, error: "Cannot update ambulance status on a closed incident" };
      }
      if (target !== "Requested" && !state.ambulance?.assigned) {
        return { ok: false, status: 409, error: "Cannot advance ambulance without explicit hospital acknowledgement" };
      }
      const curOrder = AMBULANCE_STAGE_ORDER[state.ambulance?.status] ?? 0;
      const nextOrder = AMBULANCE_STAGE_ORDER[target] ?? 0;
      if (nextOrder < curOrder) {
        return { ok: false, status: 409, error: `Backwards ambulance transition from ${state.ambulance.status} to ${target} is not allowed` };
      }
      return { ok: true };
    }
    case "INCIDENT_CLOSED": {
      if (state.overallStatus === "CLOSED") {
        return { ok: false, status: 409, error: "Incident is already closed" };
      }
      return { ok: true };
    }
    case "INCIDENT_RESUBMIT": {
      if (state.overallStatus === "CLOSED") {
        return { ok: false, status: 409, error: "Cannot resubmit a closed incident" };
      }
      if (state.ambulance?.assigned) {
        return { ok: false, status: 409, error: "Ambulance is already assigned to this incident" };
      }
      if (!state.hospitals || state.hospitals.length === 0) {
        return { ok: false, status: 409, error: "No eligible trauma hospitals available to resubmit" };
      }
      if (
        state.overallStatus !== "ALL_HOSPITALS_EXHAUSTED_CALL_108" &&
        state.overallStatus !== "NO_TRAUMA_MATCH_CALL_108"
      ) {
        return { ok: false, status: 409, error: "Resubmit is only available after all hospitals time out or decline" };
      }
      return { ok: true };
    }
    default:
      return { ok: false, status: 400, error: `Unknown action type: ${action.type}` };
  }
}

function advanceHandoff(state, action, nowMs) {
  const ts = Number.isFinite(nowMs) ? nowMs : Date.now();
  const check = validateHandoffAction(state, action);
  if (!check.ok) return state;

  const idx = state.activeHospitalIndex;
  const active = state.hospitals[idx];

  switch (action.type) {
    case "LOCATION_UPDATED": {
      if (action.here) {
        state.here = { lat: Number(action.here.lat), lon: Number(action.here.lon) };
        state.locationRedacted = false;
      }
      if (typeof action.gpsReal === "boolean" || typeof action.gpsAvailable === "boolean") {
        const flag = Boolean((action.gpsReal ?? action.gpsAvailable) && isValidCoord(state.here));
        state.gpsReal = flag;
        state.gpsAvailable = flag;
      }
      if (typeof action.manualLandmark === "string") {
        state.manualLandmark = action.manualLandmark.trim();
      }
      state.reports = buildReports(state);
      if (!state.ambulance.assigned && !TERMINAL_HANDOFF_STATES.has(state.overallStatus) && isValidCoord(state.here)) {
        rerankUnassignedHospitals(state, action.hospitalCatalog || CORRIDOR_HOSPITALS, ts);
      }
      state.events.push({
        atMs: ts,
        step: "LOCATION_UPDATED",
        status: "UPDATED",
        detail: `Location updated to ${formatLocationText(state.here, state.manualLandmark)}`
      });
      break;
    }
    case "FAMILY_SMS_DELIVERED": {
      state.familyAlert.smsStatus = "SIMULATED_DELIVERED";
      state.familyAlert.deliveredAtMs = ts;
      state.events.push({
        atMs: ts,
        step: "FAMILY_DELIVERY_STATUS",
        status: "SIMULATED_DELIVERED",
        detail: "Simulated family SMS marked delivered (no live telecom SMS sent in demo mode)"
      });
      break;
    }
    case "FAMILY_SMS_FAILED": {
      const reason = String(action.reason || "Carrier timeout (simulated)").slice(0, 200);
      state.familyAlert.smsStatus = action.realFailure ? "FAILED" : "SIMULATED_FAILED";
      state.familyAlert.smsFailedAtMs = ts;
      state.familyAlert.failureReason = reason;
      state.familyAlert.voiceTriggeredAtMs = ts;
      state.familyAlert.voiceMode = action.voiceMode || "voice-simulator";
      state.familyAlert.voiceStatus = action.voiceStatus || "SIMULATED_TRIGGERED_FALLBACK";
      if (action.voiceError) state.familyAlert.voiceError = String(action.voiceError).slice(0, 200);

      const honestVoiceDetail = state.familyAlert.voiceStatus === "VOICE_SENT_TWILIO"
        ? `SMS failed (${reason}); outbound multilingual voice call initiated via Twilio`
        : state.familyAlert.voiceStatus === "VOICE_FAILED"
          ? `SMS failed (${reason}); outbound voice call also failed (${state.familyAlert.voiceError || "unknown error"}) — call family manually`
          : `SMS failed (${reason}); simulated multilingual voice fallback triggered (no live telecom call placed in demo mode)`;

      state.events.push({
        atMs: ts,
        step: "FAMILY_VOICE_FALLBACK",
        status: state.familyAlert.voiceStatus === "VOICE_FAILED" ? "VOICE_FAILED" : "FALLBACK_TRIGGERED",
        detail: honestVoiceDetail
      });
      break;
    }
    case "HOSPITAL_DELIVERED": {
      if (!active.deliveredAtMs) active.deliveredAtMs = ts;
      active.handoffStatus = "DELIVERED";
      state.events.push({
        atMs: ts,
        step: "HOSPITAL_DELIVERED",
        status: "DELIVERED",
        detail: `${active.name} received handoff packet`
      });
      break;
    }
    case "HOSPITAL_ACK_AND_ASSIGN": {
      if (!active.deliveredAtMs) active.deliveredAtMs = ts;
      active.handoffStatus = "ACKNOWLEDGED";
      active.acknowledgedAtMs = ts;
      const targetStatus = action.status || "Assigned";
      state.ambulance = {
        ...state.ambulance,
        assigned: true,
        unitId: action.unitId || `SIM-AMB-${104 + idx}`,
        assignedAtMs: ts,
        etaMin: active.etaMin,
        currentLat: active.lat,
        currentLon: active.lon,
        status: targetStatus
      };
      state.overallStatus = "AMBULANCE_ASSIGNED";
      state.events.push({
        atMs: ts,
        step: "HOSPITAL_ACKNOWLEDGED",
        status: "ACKNOWLEDGED",
        detail: `${active.name} explicitly acknowledged incident`
      });
      state.events.push({
        atMs: ts,
        step: "AMBULANCE_ASSIGNED",
        status: targetStatus,
        detail: `Simulated unit ${state.ambulance.unitId} ${targetStatus.toLowerCase()}${active.etaMin !== null ? ` (ETA ${active.etaMin} min)` : ""}`
      });
      break;
    }
    case "HOSPITAL_NO_REPLY_OR_DECLINE": {
      const reason = String(action.reason || "No reply before SLA timeout").slice(0, 200);
      active.handoffStatus = action.declined ? "DECLINED" : "TIMED_OUT";
      active.declineReason = reason;
      if (action.declined) active.declinedAtMs = ts;
      else active.timedOutAtMs = ts;

      state.events.push({
        atMs: ts,
        step: action.declined ? "HOSPITAL_DECLINED" : "HOSPITAL_TIMEOUT",
        status: active.handoffStatus,
        detail: `${active.name}: ${reason}`
      });

      const nextIdx = state.hospitals.findIndex((h, i) => i !== idx && h.handoffStatus === "STANDBY");
      if (nextIdx >= 0) {
        state.activeHospitalIndex = nextIdx;
        const nextH = state.hospitals[nextIdx];
        nextH.handoffStatus = "SENT";
        nextH.sentAtMs = ts;
        state.overallStatus = "ESCALATED_AWAITING_ACK";
        state.events.push({
          atMs: ts,
          step: "ESCALATED",
          status: "ESCALATED",
          detail: `Escalated to #${nextIdx + 1} ${nextH.name}${nextH.etaMin !== null ? ` (ETA ${nextH.etaMin} min)` : ""}`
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
      state.ambulance.status = action.status;
      if (Number.isFinite(action.lat) && Number.isFinite(action.lon)) {
        state.ambulance.currentLat = action.lat;
        state.ambulance.currentLon = action.lon;
      }
      if (action.status === "Assigned") {
        state.ambulance.assignedAtMs ||= ts;
        state.events.push({
          atMs: ts,
          step: "AMBULANCE_STATUS",
          status: "Assigned",
          detail: `Simulated unit ${state.ambulance.unitId || "ambulance"} assigned`
        });
      } else if (action.status === "Arrived") {
        state.ambulance.arrivedAtMs = ts;
        if (isValidCoord(state.here)) {
          state.ambulance.currentLat = state.here.lat;
          state.ambulance.currentLon = state.here.lon;
        }
        state.overallStatus = "AMBULANCE_ARRIVED";
        state.events.push({
          atMs: ts,
          step: "AMBULANCE_ARRIVED",
          status: "Arrived",
          detail: `${state.ambulance.unitId || "Simulated ambulance"} arrived at scene`
        });
      } else if (action.status === "Completed") {
        state.ambulance.completedAtMs = ts;
        state.overallStatus = "COMPLETED";
        state.events.push({
          atMs: ts,
          step: "AMBULANCE_COMPLETED",
          status: "Completed",
          detail: `${state.ambulance.unitId || "Simulated ambulance"} handoff completed`
        });
      } else {
        state.events.push({
          atMs: ts,
          step: "AMBULANCE_STATUS",
          status: action.status,
          detail: `Simulated ambulance status: ${action.status}`
        });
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
        state.ambulance.completedAtMs ||= ts;
        state.events.push({
          atMs: ts,
          step: "AMBULANCE_COMPLETED",
          status: "Completed",
          detail: `${state.ambulance.unitId || "Simulated ambulance"} handoff completed`
        });
      }
      state.overallStatus = "CLOSED";
      redactLocation(state);
      state.events.push({
        atMs: ts,
        step: "INCIDENT_CLOSED",
        status: "CLOSED",
        detail: action.reason || "Incident closed; exact coordinates redacted; audit timeline preserved"
      });
      break;
    }
    case "INCIDENT_RESUBMIT": {
      state.hospitals = state.hospitals.map((h, idx) => ({
        ...h,
        handoffStatus: idx === 0 ? "SENT" : "STANDBY",
        sentAtMs: idx === 0 ? ts : null,
        deliveredAtMs: null,
        acknowledgedAtMs: null,
        declinedAtMs: null,
        timedOutAtMs: null,
        declineReason: null
      }));
      state.activeHospitalIndex = 0;
      state.overallStatus = "AWAITING_HOSPITAL_ACK";
      state.events.push({
        atMs: ts,
        step: "INCIDENT_RESUBMITTED",
        status: "AWAITING_HOSPITAL_ACK",
        detail: `Resubmitted SOS to #1 ${state.hospitals[0].name} without re-entering details`
      });
      break;
    }
  }
  return state;
}

function findNearbyIncident(activeIncidents, here, nowMs = Date.now(), radiusKm = 0.15, windowMs = 180 * 1000) {
  if (!isValidCoord(here)) return null;
  return activeIncidents.find(inc => {
    if (!inc) return false;
    if (TERMINAL_HANDOFF_STATES.has(inc.overallStatus)) return false;
    if (!inc.gpsReal || !isValidCoord(inc.here)) return false;
    const delta = nowMs - inc.createdAtMs;
    if (!Number.isFinite(delta) || delta < 0 || delta > windowMs) return false;
    return km(inc.here, here) <= radiusKm;
  }) || null;
}

function mergeWitnessIntoIncident(match, incoming, nowMs) {
  const safeIncoming = sanitizeProfile(incoming.profile || {});
  const witnessName = safeIncoming.name || `Witness #${match.witnessCount + 1}`;
  const reporterKey = safeIncoming.id || witnessName.toLowerCase();
  if (!Array.isArray(match.witnessKeys)) {
    match.witnessKeys = (match.witnessIds || []).map(w => String(w).toLowerCase());
  }

  const isDuplicateReporter = match.witnessKeys.includes(reporterKey);
  if (!isDuplicateReporter) {
    match.witnessCount += 1;
    match.witnessIds.push(witnessName);
    match.witnessKeys.push(reporterKey);
  }

  // Merge flags without losing Witness #1's cues.
  const combinedFlags = { ...(match.flags || {}) };
  if (incoming.flags && typeof incoming.flags === "object") {
    for (const [k, v] of Object.entries(incoming.flags)) {
      if (v) combinedFlags[k] = true;
    }
  }
  match.flags = combinedFlags;

  const prevScore = match.triage?.severityScore || 0;
  const incomingNote = String(incoming.note || "").trim();
  let noteAdded = false;
  if (incomingNote && !String(match.note || "").toLowerCase().includes(incomingNote.toLowerCase())) {
    match.note = [String(match.note || "").trim(), incomingNote].filter(Boolean).join(" | ");
    if (!Array.isArray(match.witnessNotes)) match.witnessNotes = [];
    match.witnessNotes.push({ by: witnessName, note: incomingNote, atMs: nowMs });
    noteAdded = true;
  }
  const combinedNote = match.note || "";
  const recomputedTriage = analyzeIncident({
    flags: combinedFlags,
    note: combinedNote,
    roadType: match.roadType || incoming.roadType || "highway"
  });

  let severityUpgraded = false;
  if (incoming.triage && incoming.triage.severityScore > prevScore && incoming.triage.severityScore >= recomputedTriage.severityScore) {
    match.triage = incoming.triage;
    severityUpgraded = true;
  } else if (recomputedTriage.severityScore > prevScore) {
    match.triage = recomputedTriage;
    severityUpgraded = true;
  }

  if (severityUpgraded || noteAdded) {
    match.reports = buildReports(match);
  }
  if (severityUpgraded && !match.ambulance?.assigned && match.overallStatus !== "CLOSED" && isValidCoord(match.here)) {
    rerankUnassignedHospitals(match, incoming.hospitalCatalog || CORRIDOR_HOSPITALS, nowMs);
  }

  const distPart = isValidCoord(match.here) && isValidCoord(incoming.here)
    ? ` (${Math.round(km(match.here, incoming.here) * 1000)}m away)`
    : "";
  match.events.push({
    atMs: nowMs,
    step: "WITNESS_MERGED",
    status: isDuplicateReporter ? "DEDUPLICATED" : "MERGED",
    detail: isDuplicateReporter
      ? `Duplicate report from ${witnessName} deduplicated${distPart}; reporters: ${match.witnessCount}`
      : `Confirmed merge of witness report from ${witnessName}${distPart}; reporters: ${match.witnessCount}${severityUpgraded ? ` (severity upgraded to ${match.triage.severity})` : ""}`
  });
  return { merged: true, duplicateReporter: isDuplicateReporter, severityUpgraded, incident: match };
}

function clusterOrCreateIncident(activeIncidents, incoming) {
  const nowMs = Number.isFinite(incoming.nowMs) ? incoming.nowMs : Date.now();
  const hasRealIncomingCoords = Boolean((incoming.gpsReal ?? incoming.gpsAvailable) && isValidCoord(incoming.here));

  const match = (!incoming.forceSeparate && hasRealIncomingCoords)
    ? findNearbyIncident(activeIncidents, incoming.here, nowMs)
    : null;

  if (match) {
    return mergeWitnessIntoIncident(match, incoming, nowMs);
  }

  const created = createIncidentState(incoming);
  activeIncidents.push(created);
  return { merged: false, duplicateReporter: false, severityUpgraded: false, incident: created };
}

export {
  CORRIDOR_CENTER,
  SAMPLE_FICTIONAL_PROFILE,
  CORRIDOR_HOSPITALS,
  SCENARIO_PRESETS,
  AMBULANCE_STATUSES,
  STALE_AVAILABILITY_MS,
  maskPhone,
  isValidCoord,
  sanitizeProfile,
  km,
  etaMinutes,
  analyzeIncident,
  generateStructuredReport,
  rankHospitals,
  splitHospitals,
  matchHospitals,
  redactLocation,
  validateHandoffAction,
  createIncidentState,
  advanceHandoff,
  findNearbyIncident,
  mergeWitnessIntoIncident,
  clusterOrCreateIncident
};
