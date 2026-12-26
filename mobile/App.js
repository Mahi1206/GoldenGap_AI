import React, { useState, useEffect, useRef, useCallback, useMemo } from "react";
import {
  StyleSheet,
  Text,
  View,
  TextInput,
  TouchableOpacity,
  ScrollView,
  Switch,
  Alert,
  Linking,
  Platform,
  KeyboardAvoidingView
} from "react-native";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider, SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import Constants from "expo-constants";
import * as Location from "expo-location";
import * as Speech from "expo-speech";
import * as SMS from "expo-sms";
import AsyncStorage from "@react-native-async-storage/async-storage";
import Svg, { Rect, Path, Circle, Text as SvgText, G } from "react-native-svg";
import {
  SAMPLE_FICTIONAL_PROFILE,
  SCENARIO_PRESETS,
  AMBULANCE_STATUSES,
  analyzeIncident,
  maskPhone,
  km
} from "../logic.js";

const STORAGE_KEYS = {
  PROFILE: "gg_profile", // Redacted server profile only (no raw phone numbers)
  LOCAL_SMS_TARGET: "gg_local_sms_target", // Local-only raw digits for native SMS composer; never rendered in UI
  API_URL: "gg_api_url",
  ACTIVE_INCIDENT_ID: "gg_active_incident_id",
  LAST_CLOSED_INCIDENT: "gg_last_closed_incident"
};

const BLOOD_GROUPS = [
  { label: "Not specified", value: "" },
  { label: "A+", value: "A+" },
  { label: "A-", value: "A-" },
  { label: "B+", value: "B+" },
  { label: "B-", value: "B-" },
  { label: "AB+", value: "AB+" },
  { label: "AB-", value: "AB-" },
  { label: "O+", value: "O+" },
  { label: "O-", value: "O-" }
];

const RELATIONSHIPS = ["Father", "Mother", "Spouse", "Sister", "Brother", "Friend"];

const TRIAGE_CHIPS = [
  { key: "unconscious", label: "Unresponsive / Faint" },
  { key: "bleeding", label: "Visible Bleeding" },
  { key: "trapped", label: "Person Trapped" },
  { key: "multiVictim", label: "Multiple Victims" },
  { key: "helmetless", label: "Two-Wheeler / No Helmet" }
];

const DEFAULT_AMBULANCE_STAGES = [
  "Requested",
  "Accepted",
  "Assigned",
  "En route",
  "Arrived",
  "Completed"
];

const AMBULANCE_STAGE_LIST =
  Array.isArray(AMBULANCE_STATUSES) && AMBULANCE_STATUSES.length === 6
    ? AMBULANCE_STATUSES
    : DEFAULT_AMBULANCE_STAGES;

const INDIAN_MOBILE_RE = /^[6-9]\d{9}$/;
const REPEATED_DIGITS_RE = /^(\d)\1{9}$/;
const REQUEST_TIMEOUT_MS = 5000;
const DUPLICATE_RADIUS_KM = 0.15;
const DUPLICATE_WINDOW_MS = 180 * 1000;

function extractHostFromUri(uri) {
  const raw = String(uri || "").trim();
  if (!raw) return "";
  if (raw.startsWith("[")) {
    const closeIdx = raw.indexOf("]");
    if (closeIdx > 1) return raw.slice(0, closeIdx + 1);
    return "";
  }
  const colonCount = (raw.match(/:/g) || []).length;
  if (colonCount > 1) {
    // Bare IPv6 address without brackets
    return `[${raw}]`;
  }
  return raw.split(":")[0];
}

function detectDefaultApiUrl() {
  const hostUri =
    Constants.expoConfig?.hostUri ||
    Constants.manifest2?.extra?.expoGo?.debuggerHost ||
    Constants.manifest?.debuggerHost ||
    "";
  const host = extractHostFromUri(hostUri);
  if (host) return `http://${host}:3000`;
  if (Platform.OS === "android") return "http://10.0.2.2:3000";
  return "http://localhost:3000";
}

function normalizeAndValidateApiUrl(input) {
  const trimmed = String(input || "").trim().replace(/\/+$/, "");
  if (!trimmed) {
    return { valid: false, url: "", error: "Server URL cannot be empty." };
  }
  if (!/^https?:\/\//i.test(trimmed)) {
    return { valid: false, url: "", error: "URL must start with http:// or https://." };
  }
  try {
    const parsed = new URL(trimmed);
    if (!parsed.hostname) {
      return { valid: false, url: "", error: "URL must include a valid host or IP address." };
    }
    const cleanPath = parsed.pathname === "/" ? "" : parsed.pathname.replace(/\/+$/, "");
    return { valid: true, url: `${parsed.protocol}//${parsed.host}${cleanPath}`, error: "" };
  } catch {
    return { valid: false, url: "", error: "Invalid URL format (example: http://192.168.1.5:3000)." };
  }
}

function isValidIndianMobile(raw) {
  const digits = String(raw || "").trim();
  if (!INDIAN_MOBILE_RE.test(digits)) return false;
  if (REPEATED_DIGITS_RE.test(digits)) return false;
  return true;
}

function hasValidCoords(coords) {
  return (
    Boolean(coords) &&
    typeof coords.lat === "number" &&
    typeof coords.lon === "number" &&
    Number.isFinite(coords.lat) &&
    Number.isFinite(coords.lon) &&
    coords.lat >= -90 &&
    coords.lat <= 90 &&
    coords.lon >= -180 &&
    coords.lon <= 180
  );
}

function isValidStoredProfile(obj) {
  if (!obj || typeof obj !== "object") return false;
  if (typeof obj.name !== "string" || !obj.name.trim()) return false;
  if (typeof obj.fam !== "string" || !obj.fam.trim()) return false;
  if (obj.blood !== undefined && typeof obj.blood !== "string") return false;
  if (obj.rel !== undefined && typeof obj.rel !== "string") return false;
  if (typeof obj.consent !== "boolean") return false;
  return true;
}

function sanitizeRedactedProfile(serverProfile, fallback = {}) {
  const maskedMob =
    typeof serverProfile?.maskedMob === "string" && serverProfile.maskedMob
      ? serverProfile.maskedMob
      : maskPhone(fallback.mob);
  const rawAlt = fallback.alt || "";
  const maskedAlt =
    typeof serverProfile?.maskedAlt === "string"
      ? serverProfile.maskedAlt
      : rawAlt
        ? maskPhone(rawAlt)
        : "";
  return {
    id: typeof serverProfile?.id === "string" ? serverProfile.id : undefined,
    name: String(serverProfile?.name ?? fallback.name ?? "").trim(),
    blood: String(serverProfile?.blood ?? fallback.blood ?? "").trim(),
    fam: String(serverProfile?.fam ?? fallback.fam ?? "").trim(),
    rel: String(serverProfile?.rel ?? fallback.rel ?? "Family").trim() || "Family",
    consent: serverProfile?.consent === true,
    consentAtMs: typeof serverProfile?.consentAtMs === "number" ? serverProfile.consentAtMs : null,
    maskedMob,
    maskedAlt
  };
}

function formatHms(ms) {
  if (!ms || typeof ms !== "number" || !Number.isFinite(ms)) return "—";
  try {
    return new Date(ms).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false
    });
  } catch {
    return "—";
  }
}

function formatCoords(coords) {
  if (!hasValidCoords(coords)) return "Unavailable / redacted";
  return `${coords.lat.toFixed(4)}, ${coords.lon.toFixed(4)}`;
}

function mapRoleForApi(role) {
  return role === "other" || role === "others" ? "other" : "self";
}

async function fetchWithTimeout(url, options = {}, timeoutMs = REQUEST_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    const rawText = await res.text();
    let data = null;
    if (rawText) {
      try {
        data = JSON.parse(rawText);
      } catch {
        data = null;
      }
    }
    if (!res.ok) {
      const msg = data?.error || data?.message || `HTTP ${res.status}`;
      const err = new Error(msg);
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return { res, data };
  } catch (err) {
    if (err?.name === "AbortError") {
      throw new Error(`Request timed out after ${Math.round(timeoutMs / 1000)}s`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function severityStyle(severity) {
  if (severity === "CRITICAL") {
    return { box: styles.badgeCrit, txt: styles.badgeCritTxt };
  }
  if (severity === "URGENT") {
    return { box: styles.badgeUrg, txt: styles.badgeUrgTxt };
  }
  return { box: styles.badgeStd, txt: styles.badgeStdTxt };
}

function handoffStatusStyle(status) {
  if (status === "ACKNOWLEDGED") {
    return { box: styles.badgeOk, txt: styles.badgeOkTxt };
  }
  if (status === "TIMED_OUT" || status === "DECLINED") {
    return { box: styles.badgeCrit, txt: styles.badgeCritTxt };
  }
  return { box: styles.badgeStd, txt: styles.badgeStdTxt };
}

function MobileRouteMap({ incident, ambProgress }) {
  const activeH = incident?.hospitals?.[incident.activeHospitalIndex];
  const hasSceneCoords = hasValidCoords(incident?.here);
  const hasHospCoords = hasValidCoords(activeH);
  const isClosed = incident?.overallStatus === "CLOSED";
  const clampedProgress = Math.max(0, Math.min(1, Number(ambProgress) || 0));

  if (!hasSceneCoords || !hasHospCoords) {
    return (
      <View
        style={styles.mapPlaceholder}
        accessibilityRole="text"
        accessibilityLabel="Route map unavailable because live coordinates are missing or redacted"
      >
        <Text style={styles.mapPlaceholderTitle}>Route Map Unavailable</Text>
        <Text style={styles.mapPlaceholderTxt}>
          {isClosed
            ? "Live coordinates were redacted after closing this incident."
            : "Waiting for GPS coordinates. Use the manual landmark field or tap Refresh GPS."}
        </Text>
      </View>
    );
  }

  const scene = incident.here;
  const hosp = { lat: activeH.lat, lon: activeH.lon };
  const padX = 48;
  const padY = 34;
  const width = 330;
  const height = 160;

  const minLat = Math.min(scene.lat, hosp.lat);
  const maxLat = Math.max(scene.lat, hosp.lat);
  const minLon = Math.min(scene.lon, hosp.lon);
  const maxLon = Math.max(scene.lon, hosp.lon);
  const latSpan = maxLat - minLat;
  const lonSpan = maxLon - minLon;

  let ax;
  let ay;
  let hx;
  let hy;

  if (latSpan < 0.0001 && lonSpan < 0.0001) {
    ax = width * 0.3;
    ay = height * 0.55;
    hx = width * 0.7;
    hy = height * 0.45;
  } else {
    const safeLonSpan = Math.max(lonSpan, 0.002);
    const safeLatSpan = Math.max(latSpan, 0.002);
    const lonMid = (minLon + maxLon) / 2;
    const latMid = (minLat + maxLat) / 2;
    const project = pt => ({
      x: width / 2 + ((pt.lon - lonMid) / safeLonSpan) * (width - padX * 2),
      y: height / 2 - ((pt.lat - latMid) / safeLatSpan) * (height - padY * 2)
    });
    const pScene = project(scene);
    const pHosp = project(hosp);
    ax = Math.max(padX, Math.min(width - padX, pScene.x));
    ay = Math.max(padY, Math.min(height - padY, pScene.y));
    hx = Math.max(padX, Math.min(width - padX, pHosp.x));
    hy = Math.max(padY, Math.min(height - padY, pHosp.y));
  }

  const ctrlX = (ax + hx) / 2;
  const ctrlY = Math.max(18, Math.min(height - 18, (ay + hy) / 2 - 22));
  const t = clampedProgress;
  // Point along quadratic curve from hospital (t=0) to accident scene (t=1)
  const mx = (1 - t) * (1 - t) * hx + 2 * (1 - t) * t * ctrlX + t * t * ax;
  const my = (1 - t) * (1 - t) * hy + 2 * (1 - t) * t * ctrlY + t * t * ay;
  const showAmbulance = Boolean(incident?.ambulance?.assigned) && !isClosed;
  const cleanHospName = String(activeH?.name || "Selected Hospital").replace(" (DEMO DATA)", "");

  return (
    <View style={styles.mapBox}>
      <Svg
        width="100%"
        height="160"
        viewBox={`0 0 ${width} ${height}`}
        accessibilityRole="image"
        accessibilityLabel={`Relative corridor route map between crash scene and ${cleanHospName}`}
      >
        <Rect x="0" y="0" width={width} height={height} rx="10" fill="#eef4f9" />
        <Path
          d="M0 40 L330 40 M0 80 L330 80 M0 120 L330 120 M82 0 L82 160 M165 0 L165 160 M248 0 L248 160"
          stroke="#dce6f1"
          strokeWidth="1.5"
        />
        <Path
          d={`M${hx} ${hy} Q ${ctrlX} ${ctrlY}, ${ax} ${ay}`}
          stroke="#2563eb"
          strokeWidth="4"
          fill="none"
          strokeLinecap="round"
        />

        <Circle cx={ax} cy={ay} r="14" fill="rgba(220,38,38,0.18)" />
        <Circle cx={ax} cy={ay} r="9" fill="#dc2626" stroke="#fff" strokeWidth="2" />
        <SvgText x={ax} y={ay + 22} fontSize="10" fontWeight="700" fill="#991b1b" textAnchor="middle">
          Scene ({incident?.witnessCount || 1}x)
        </SvgText>

        <Circle cx={hx} cy={hy} r="11" fill="#1d63dc" stroke="#fff" strokeWidth="2" />
        <SvgText x={hx} y={hy + 4} fontSize="11" fontWeight="800" fill="#fff" textAnchor="middle">
          H
        </SvgText>
        <SvgText x={hx} y={hy - 15} fontSize="10" fontWeight="700" fill="#0b254d" textAnchor="middle">
          Hospital
        </SvgText>

        {showAmbulance && (
          <G>
            <Circle cx={mx} cy={my} r="12" fill="#fff" stroke="#16a34a" strokeWidth="2.5" />
            <SvgText x={mx} y={my + 4} fontSize="10" fontWeight="800" fill="#166534" textAnchor="middle">
              A
            </SvgText>
          </G>
        )}
      </Svg>

      <View style={styles.mapCaption}>
        <Text style={styles.mapHospLabel}>Target: {cleanHospName} (DEMO DATA)</Text>
        <View style={styles.mapLegend}>
          <View style={styles.legendItem}>
            <View style={[styles.legendDot, { backgroundColor: "#dc2626" }]} />
            <Text style={styles.legendTxt}>Crash Scene</Text>
          </View>
          <View style={styles.legendItem}>
            <View style={[styles.legendDot, { backgroundColor: "#1d63dc" }]} />
            <Text style={styles.legendTxt}>Hospital</Text>
          </View>
          <View style={styles.legendItem}>
            <View style={[styles.legendDot, { backgroundColor: "#16a34a" }]} />
            <Text style={styles.legendTxt}>
              {showAmbulance
                ? `Ambulance (Sim, ${Math.round(clampedProgress * 100)}%)`
                : "Ambulance (Pending Ack)"}
            </Text>
          </View>
        </View>
      </View>
    </View>
  );
}

function AuditTimeline({ incident }) {
  const events = Array.isArray(incident?.events) ? incident.events : [];
  if (!events.length) {
    return <Text style={styles.muted}>No audit events recorded yet.</Text>;
  }
  return (
    <View>
      {events.map((ev, i) => {
        const elapsedSec =
          typeof ev.atMs === "number" && typeof incident.createdAtMs === "number"
            ? ((ev.atMs - incident.createdAtMs) / 1000).toFixed(1)
            : "0.0";
        return (
          <View key={`${ev.step || "ev"}-${ev.atMs || i}-${i}`} style={styles.auditRow}>
            <View style={styles.rowBetween}>
              <Text style={styles.auditStep}>
                {formatHms(ev.atMs)} (+{elapsedSec}s) • {ev.step}
              </Text>
              {ev.status ? (
                <View style={styles.auditStatusPill}>
                  <Text style={styles.auditStatusTxt}>{ev.status}</Text>
                </View>
              ) : null}
            </View>
            <Text style={styles.muted}>{ev.detail}</Text>
          </View>
        );
      })}
    </View>
  );
}

function GoldenGapApp() {
  const insets = useSafeAreaInsets();
  const defaultApiUrl = useMemo(() => detectDefaultApiUrl(), []);
  const [apiUrl, setApiUrl] = useState(defaultApiUrl);
  const [apiUrlDraft, setApiUrlDraft] = useState(defaultApiUrl);
  const [apiUrlError, setApiUrlError] = useState("");
  const [showServerBar, setShowServerBar] = useState(false);
  const [serverOnline, setServerOnline] = useState(false);
  const [syncError, setSyncError] = useState("");

  // Redacted server profile (NEVER holds raw phone numbers)
  const [profile, setProfile] = useState(null);
  // Local-only raw phone target for optional native SMS composer; never rendered in UI
  const [localSmsTarget, setLocalSmsTarget] = useState({ mob: "", alt: "" });
  const [editing, setEditing] = useState(true);
  const [savingProfile, setSavingProfile] = useState(false);
  const [draft, setDraft] = useState({
    name: "",
    blood: "",
    fam: "",
    rel: "Father",
    mob: "",
    alt: "",
    consent: false
  });

  // Location & triage state (GPS is NEVER fetched on mount)
  const [here, setHere] = useState(null);
  const [gpsReal, setGpsReal] = useState(false);
  const [demoPresetLabel, setDemoPresetLabel] = useState("");
  const [gpsText, setGpsText] = useState(
    "No GPS fetched yet — tap 'Use Current Location' or enter a landmark."
  );
  const [gpsLoading, setGpsLoading] = useState(false);
  const [gpsCapturedAtMs, setGpsCapturedAtMs] = useState(null);
  const [manualLandmark, setManualLandmark] = useState("");
  const [locationUpdateText, setLocationUpdateText] = useState("");
  const [updatingLocation, setUpdatingLocation] = useState(false);

  const [who, setWho] = useState("self"); // self | other | others
  const [affectedPersons, setAffectedPersons] = useState("unknown");
  const [roadType, setRoadType] = useState("highway");
  const [flags, setFlags] = useState({
    unconscious: false,
    bleeding: false,
    trapped: false,
    multiVictim: false,
    helmetless: false
  });
  const [note, setNote] = useState("");

  // Collapsible Demo Simulation Options
  const [showDemoOptions, setShowDemoOptions] = useState(false);
  const [forceNoReplyFirst, setForceNoReplyFirst] = useState(false);
  const [forceSmsFail, setForceSmsFail] = useState(false);
  const [autoSmsCompose, setAutoSmsCompose] = useState(true);
  const [otpCode, setOtpCode] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [otpSending, setOtpSending] = useState(false);
  const [otpVerifying, setOtpVerifying] = useState(false);
  const [otpVerified, setOtpVerified] = useState(false);
  const [demoOtpHint, setDemoOtpHint] = useState("");
  const [resubmitting, setResubmitting] = useState(false);

  // Incident & sync state
  const [countdown, setCountdown] = useState(null);
  const [countdownStartedAtMs, setCountdownStartedAtMs] = useState(null);
  const [sosTappedAtMs, setSosTappedAtMs] = useState(null);
  const [activeIncidentId, setActiveIncidentId] = useState(null);
  const [incident, setIncident] = useState(null);
  const [excludedHospitals, setExcludedHospitals] = useState([]);
  const [nearbyActiveId, setNearbyActiveId] = useState(null);
  const [nearbyActiveSummary, setNearbyActiveSummary] = useState(null);
  const [lastClosedIncident, setLastClosedIncident] = useState(null);
  const [viewingClosedAudit, setViewingClosedAudit] = useState(false);
  const [ambProgress, setAmbProgress] = useState(0);
  const [slaRemainingSec, setSlaRemainingSec] = useState(0);
  const [activeTab, setActiveTab] = useState("status"); // status | family | hospitals | ambulance | audit
  const [submittingSos, setSubmittingSos] = useState(false);
  const [closingSos, setClosingSos] = useState(false);
  const [pendingMergeDecision, setPendingMergeDecision] = useState(undefined);

  // Voice & TTS state
  const [voiceLang, setVoiceLang] = useState("en");
  const [audioStatus, setAudioStatus] = useState("");
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [installedVoices, setInstalledVoices] = useState([]);

  const timerRef = useRef(null);
  const inFlightPollRef = useRef(false);
  const autoSpokenIncidentRef = useRef(null);
  const gpsAttemptedForSubmitRef = useRef(false);
  const seededLocationForIdRef = useRef(null);
  const stoppingSpeechRef = useRef(false);
  const speechGenRef = useRef(0);

  const stopSpeechCleanly = useCallback(({ message = "" } = {}) => {
    stoppingSpeechRef.current = true;
    speechGenRef.current += 1;
    Speech.stop();
    setIsSpeaking(false);
    setAudioStatus(message);
  }, []);

  const liveTriage = useMemo(
    () => analyzeIncident({ flags, note, roadType }),
    [flags, note, roadType]
  );

  // Load persisted client state on mount (NO GPS request on mount!)
  useEffect(() => {
    Speech.getAvailableVoicesAsync()
      .then(v => setInstalledVoices(Array.isArray(v) ? v : []))
      .catch(() => setInstalledVoices([]));

    Promise.all([
      AsyncStorage.getItem(STORAGE_KEYS.API_URL).catch(() => null),
      AsyncStorage.getItem(STORAGE_KEYS.PROFILE).catch(() => null),
      AsyncStorage.getItem(STORAGE_KEYS.LOCAL_SMS_TARGET).catch(() => null),
      AsyncStorage.getItem(STORAGE_KEYS.ACTIVE_INCIDENT_ID).catch(() => null),
      AsyncStorage.getItem(STORAGE_KEYS.LAST_CLOSED_INCIDENT).catch(() => null)
    ]).then(([savedUrl, rawProfile, rawSmsTarget, savedActiveId, rawLastClosed]) => {
      if (savedUrl) {
        const checked = normalizeAndValidateApiUrl(savedUrl);
        if (checked.valid) {
          setApiUrl(checked.url);
          setApiUrlDraft(checked.url);
        } else {
          AsyncStorage.removeItem(STORAGE_KEYS.API_URL).catch(() => {});
        }
      }

      if (rawSmsTarget) {
        try {
          const parsedSms = JSON.parse(rawSmsTarget);
          if (parsedSms && typeof parsedSms === "object") {
            setLocalSmsTarget({
              mob: typeof parsedSms.mob === "string" ? parsedSms.mob : "",
              alt: typeof parsedSms.alt === "string" ? parsedSms.alt : ""
            });
          }
        } catch {
          AsyncStorage.removeItem(STORAGE_KEYS.LOCAL_SMS_TARGET).catch(() => {});
        }
      }

      if (rawProfile) {
        try {
          const parsed = JSON.parse(rawProfile);
          if (isValidStoredProfile(parsed)) {
            const safeProfile = sanitizeRedactedProfile(parsed);
            setProfile(safeProfile);
            setDraft({
              name: safeProfile.name,
              blood: safeProfile.blood,
              fam: safeProfile.fam,
              rel: safeProfile.rel,
              mob: "",
              alt: "",
              consent: Boolean(safeProfile.consent)
            });
            setEditing(false);
          } else {
            AsyncStorage.removeItem(STORAGE_KEYS.PROFILE).catch(() => {});
          }
        } catch {
          AsyncStorage.removeItem(STORAGE_KEYS.PROFILE).catch(() => {});
        }
      }

      if (savedActiveId && typeof savedActiveId === "string" && savedActiveId.trim()) {
        setActiveIncidentId(savedActiveId.trim());
      }

      if (rawLastClosed) {
        try {
          const parsedClosed = JSON.parse(rawLastClosed);
          if (parsedClosed && typeof parsedClosed === "object" && typeof parsedClosed.id === "string") {
            setLastClosedIncident(parsedClosed);
          } else {
            AsyncStorage.removeItem(STORAGE_KEYS.LAST_CLOSED_INCIDENT).catch(() => {});
          }
        } catch {
          AsyncStorage.removeItem(STORAGE_KEYS.LAST_CLOSED_INCIDENT).catch(() => {});
        }
      }
    });
  }, []);

  // Poll THIS device's active incident (prevents HospitalDesk selection from hiding active SOS)
  useEffect(() => {
    let active = true;

    const sync = async () => {
      if (inFlightPollRef.current) return;
      inFlightPollRef.current = true;
      try {
        const params = new URLSearchParams();
        if (activeIncidentId) {
          params.set("incidentId", activeIncidentId);
        } else if (hasValidCoords(here) && gpsReal) {
          params.set("lat", String(here.lat));
          params.set("lon", String(here.lon));
        }
        const qs = params.toString();
        const query = qs ? `?${qs}` : "";
        const { data } = await fetchWithTimeout(`${apiUrl}/api/incidents/current${query}`, {}, REQUEST_TIMEOUT_MS);
        if (!active) return;

        setServerOnline(true);
        setSyncError("");

        const serverInc = data?.incident || null;
        const serverExcluded = Array.isArray(data?.excludedHospitals)
          ? data.excludedHospitals
          : Array.isArray(serverInc?.excludedHospitals)
            ? serverInc.excludedHospitals
            : [];

        if (activeIncidentId) {
          if (serverInc && serverInc.id === activeIncidentId) {
            if (serverInc.overallStatus === "CLOSED") {
              stopSpeechCleanly();
              setLastClosedIncident(serverInc);
              AsyncStorage.setItem(STORAGE_KEYS.LAST_CLOSED_INCIDENT, JSON.stringify(serverInc)).catch(() => {});
              setIncident(null);
              setActiveIncidentId(null);
              AsyncStorage.removeItem(STORAGE_KEYS.ACTIVE_INCIDENT_ID).catch(() => {});
              setAmbProgress(0);
              setSlaRemainingSec(0);
              seededLocationForIdRef.current = null;
              gpsAttemptedForSubmitRef.current = false;
              setViewingClosedAudit(true);
              Alert.alert(
                "Incident Closed",
                `Incident ${serverInc.id} was closed. Its audit log is saved for review.`
              );
            } else {
              setIncident(serverInc);
              if (seededLocationForIdRef.current !== serverInc.id) {
                seededLocationForIdRef.current = serverInc.id;
                setLocationUpdateText(serverInc.manualLandmark || "");
              }
              if (serverExcluded.length) setExcludedHospitals(serverExcluded);
              setAmbProgress(Number(data?.ambProgress) || 0);
              setSlaRemainingSec(Number(data?.slaRemainingSec) || 0);
            }
          } else if (serverInc === null && activeIncidentId) {
            // Incident not found on server (e.g. Reset Demo / DB wipe); clear stale local pointer honestly
            stopSpeechCleanly();
            setIncident(null);
            setActiveIncidentId(null);
            AsyncStorage.removeItem(STORAGE_KEYS.ACTIVE_INCIDENT_ID).catch(() => {});
            setAmbProgress(0);
            setSlaRemainingSec(0);
            seededLocationForIdRef.current = null;
            gpsAttemptedForSubmitRef.current = false;
            setSyncError(`Tracked incident ${activeIncidentId} is no longer active on server.`);
          }
        } else {
          setNearbyActiveId(data?.nearbyActiveId || null);
          if (serverInc && serverInc.overallStatus !== "CLOSED") {
            setNearbyActiveSummary({
              id: serverInc.id,
              here: serverInc.here || null,
              gpsReal: Boolean(serverInc.gpsReal),
              createdAtMs: serverInc.createdAtMs || 0,
              manualLandmark: serverInc.manualLandmark || "",
              witnessCount: serverInc.witnessCount || 1
            });
          } else {
            setNearbyActiveSummary(null);
          }
          if (serverExcluded.length) setExcludedHospitals(serverExcluded);
          setAmbProgress(0);
          setSlaRemainingSec(0);
        }
      } catch (err) {
        if (!active) return;
        if (activeIncidentId && err?.status === 404) {
          stopSpeechCleanly();
          setServerOnline(true);
          setIncident(null);
          setActiveIncidentId(null);
          AsyncStorage.removeItem(STORAGE_KEYS.ACTIVE_INCIDENT_ID).catch(() => {});
          setAmbProgress(0);
          setSlaRemainingSec(0);
          seededLocationForIdRef.current = null;
          gpsAttemptedForSubmitRef.current = false;
          setSyncError(`Tracked incident ${activeIncidentId} was not found on server (cleared).`);
        } else {
          setServerOnline(false);
          setSyncError(err?.message || "Server unreachable");
        }
      } finally {
        inFlightPollRef.current = false;
      }
    };

    sync();
    const id = setInterval(sync, 1500);
    return () => {
      active = false;
      clearInterval(id);
    };
  }, [apiUrl, activeIncidentId, here, gpsReal, stopSpeechCleanly]);

  // Stop speech and clear stale audioStatus whenever active incident changes or closes
  const currentIncidentId = incident?.id || null;
  useEffect(() => {
    stopSpeechCleanly();
  }, [currentIncidentId, stopSpeechCleanly]);

  const speakAlertText = useCallback(
    async (targetIncident, langCode, { isAutoFallback = false } = {}) => {
      if (!targetIncident) return;
      const desiredLang = langCode === "hi" ? "hi-IN" : langCode === "gu" ? "gu-IN" : "en-IN";
      let voices = installedVoices;
      if (!voices.length) {
        try {
          voices = await Speech.getAvailableVoicesAsync();
          setInstalledVoices(Array.isArray(voices) ? voices : []);
        } catch {
          voices = [];
        }
      }

      const hasTargetVoice =
        voices.length === 0 ||
        voices.some(v => String(v.language || "").toLowerCase().startsWith(langCode));

      const fallbackText =
        targetIncident.reports?.en ||
        `GoldenGap emergency alert for incident ${targetIncident.id}. Please check emergency services immediately.`;
      const speakText = hasTargetVoice
        ? targetIncident.reports?.[langCode] || fallbackText
        : fallbackText;
      const speakLang = hasTargetVoice ? desiredLang : "en-US";

      const gen = ++speechGenRef.current;
      stoppingSpeechRef.current = false;
      Speech.stop();

      setIsSpeaking(true);
      setAudioStatus(
        hasTargetVoice
          ? `${isAutoFallback ? "Auto voice fallback" : "Speaking"} (${langCode.toUpperCase()})...`
          : `Playing English audio fallback (${langCode.toUpperCase()} TTS voice not installed on device)`
      );

      Speech.speak(speakText, {
        language: speakLang,
        rate: 0.95,
        onDone: () => {
          if (speechGenRef.current !== gen || stoppingSpeechRef.current) return;
          setIsSpeaking(false);
          setAudioStatus(isAutoFallback ? "Auto voice fallback finished." : "Audio playback finished.");
        },
        onStopped: () => {
          if (speechGenRef.current !== gen) return;
          stoppingSpeechRef.current = false;
          setIsSpeaking(false);
          setAudioStatus("Audio stopped.");
        },
        onError: () => {
          if (speechGenRef.current !== gen || stoppingSpeechRef.current) {
            if (speechGenRef.current === gen) {
              stoppingSpeechRef.current = false;
              setIsSpeaking(false);
              setAudioStatus("Audio stopped.");
            }
            return;
          }
          Speech.speak(fallbackText, {
            language: "en-US",
            rate: 0.95,
            onDone: () => {
              if (speechGenRef.current !== gen || stoppingSpeechRef.current) return;
              setIsSpeaking(false);
              setAudioStatus("English fallback audio playback finished.");
            },
            onStopped: () => {
              if (speechGenRef.current !== gen) return;
              stoppingSpeechRef.current = false;
              setIsSpeaking(false);
              setAudioStatus("Audio stopped.");
            },
            onError: () => {
              if (speechGenRef.current !== gen || stoppingSpeechRef.current) {
                if (speechGenRef.current === gen) {
                  stoppingSpeechRef.current = false;
                  setIsSpeaking(false);
                  setAudioStatus("Audio stopped.");
                }
                return;
              }
              setIsSpeaking(false);
              setAudioStatus("Device media volume or TTS engine unavailable.");
            }
          });
        }
      });
    },
    [installedVoices]
  );

  // Auto-trigger expo-speech ONCE per incident when SMS fails
  useEffect(() => {
    const smsStatus = String(incident?.familyAlert?.smsStatus || "");
    const failed = smsStatus.toUpperCase().includes("FAIL");
    if (
      incident &&
      incident.overallStatus !== "CLOSED" &&
      failed &&
      autoSpokenIncidentRef.current !== incident.id
    ) {
      autoSpokenIncidentRef.current = incident.id;
      speakAlertText(incident, voiceLang, { isAutoFallback: true });
    }
  }, [incident, voiceLang, speakAlertText]);

  const buildSmsBody = useCallback((inc, lang) => {
    const txt = inc?.reports?.[lang] || inc?.reports?.en || "Road accident emergency alert.";
    const locLine = hasValidCoords(inc?.here)
      ? `Location: https://maps.google.com/?q=${inc.here.lat.toFixed(5)},${inc.here.lon.toFixed(5)}`
      : `Landmark: ${inc?.manualLandmark || "GPS unavailable — call reporter directly"}`;
    return `Road Accident Alert!\nIncident ID: ${inc?.id || "N/A"}\n${txt}\n${locLine}`;
  }, []);

  const sendDirectSms = useCallback(async (toPhone, smsBody, maskedLabel) => {
    const cleanPhone = String(toPhone || "").replace(/\D/g, "");
    if (!cleanPhone) {
      Alert.alert(
        "No local SMS number",
        `No phone number is cached on this device for native SMS compose (${maskedLabel || "family contact"}). Please update your profile or send from your Messages app.`
      );
      return;
    }
    try {
      const available = await SMS.isAvailableAsync();
      if (available) {
        const response = await SMS.sendSMSAsync([cleanPhone], smsBody);
        const result = response?.result || "unknown";
        if (result === "sent") {
          Alert.alert("SMS Sent", `Native SMS composer reported message sent (${maskedLabel || "masked contact"}).`);
        } else if (result === "cancelled") {
          Alert.alert("SMS Cancelled", "SMS composer was cancelled before sending.");
        } else {
          Alert.alert("SMS Composer Closed", "Native SMS app closed (delivery status unknown on this device).");
        }
        return;
      }
    } catch {
      // Fallback to sms: URI below
    }
    const sep = Platform.OS === "ios" ? "&" : "?";
    Linking.openURL(`sms:${cleanPhone}${sep}body=${encodeURIComponent(smsBody)}`).catch(() => {
      Alert.alert("SMS Unavailable", `Could not open native SMS app for ${maskedLabel || "family contact"}.`);
    });
  }, []);

  const requestForegroundGps = useCallback(async ({ silentIfDenied = false } = {}) => {
    setGpsLoading(true);
    setGpsText("Checking phone GPS...");
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== "granted") {
        if (!silentIfDenied) {
          Alert.alert(
            "Location permission denied",
            "No fake coordinates will be used. Please type a manual landmark or choose a Demo Preset inside Demo Simulation Options."
          );
        }
        setHere(null);
        setGpsReal(false);
        setDemoPresetLabel("");
        setGpsText("GPS permission denied — enter a manual landmark below.");
        return null;
      }

      const gpsPromise = Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced
      });
      const timeoutPromise = new Promise((_, reject) =>
        setTimeout(() => reject(new Error("GPS timeout")), 3500)
      );
      const pos = await Promise.race([gpsPromise, timeoutPromise]);
      const coords = { lat: pos.coords.latitude, lon: pos.coords.longitude };
      setHere(coords);
      setGpsReal(true);
      setGpsCapturedAtMs(Date.now());
      setDemoPresetLabel("");
      setGpsText(`Live GPS (${coords.lat.toFixed(4)}, ${coords.lon.toFixed(4)})`);
      return coords;
    } catch {
      setHere(null);
      setGpsReal(false);
      setDemoPresetLabel("");
      setGpsText("GPS unavailable — enter a manual landmark below (no fake coords used).");
      return null;
    } finally {
      setGpsLoading(false);
    }
  }, []);

  const sendSosToServer = useCallback(
    async (mergeDecisionOverride = undefined) => {
      if (submittingSos) return;
      if (!profile || profile.consent !== true) {
        Alert.alert(
          "Consent Required",
          "Please save your profile and enable emergency location-sharing consent before submitting an SOS. You can still call 112 / 108 immediately."
        );
        setEditing(true);
        return;
      }

      setSubmittingSos(true);
      try {
        const submitAtMs = Date.now();
        const reporterRole = mapRoleForApi(who);
        const payloadProfile = {
          id: profile.id,
          name: profile.name,
          blood: profile.blood || "",
          fam: profile.fam,
          rel: profile.rel || "Family",
          consent: true,
          ...(localSmsTarget.mob ? { mob: localSmsTarget.mob } : {}),
          ...(localSmsTarget.alt ? { alt: localSmsTarget.alt } : {})
        };
        const decision =
          mergeDecisionOverride !== undefined ? mergeDecisionOverride : pendingMergeDecision;

        const { data } = await fetchWithTimeout(`${apiUrl}/api/incidents`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            here: hasValidCoords(here) ? here : null,
            gpsReal: Boolean(gpsReal && hasValidCoords(here)),
            manualLandmark: manualLandmark.trim(),
            roadType,
            language: voiceLang,
            who: reporterRole,
            affectedPersons: affectedPersons.trim() || "unknown",
            flags,
            note: note.trim(),
            profileId: profile.id,
            profile: payloadProfile,
            consent: true,
            mergeDecision: decision,
            forceNoReplyFirst,
            forceSmsFail,
            clientMetrics: {
              sosInitiatedAtMs: sosTappedAtMs || submitAtMs,
              gpsCapturedAtMs: gpsCapturedAtMs || (gpsReal ? submitAtMs : undefined),
              reportReadyAtMs: submitAtMs,
              countdownStartedAtMs: countdownStartedAtMs || undefined
            }
          })
        });

        const created = data?.incident;
        if (!created?.id) {
          throw new Error("Server returned an incomplete incident response.");
        }

        setPendingMergeDecision(undefined);
        setActiveIncidentId(created.id);
        AsyncStorage.setItem(STORAGE_KEYS.ACTIVE_INCIDENT_ID, created.id).catch(() => {});
        setIncident(created);
        setExcludedHospitals(
          Array.isArray(data?.excludedHospitals)
            ? data.excludedHospitals
            : Array.isArray(created.excludedHospitals)
              ? created.excludedHospitals
              : []
        );
        seededLocationForIdRef.current = created.id;
        setLocationUpdateText(created.manualLandmark || manualLandmark.trim());
        setAmbProgress(0);
        setSlaRemainingSec(Number(data?.slaRemainingSec) || 0);
        setViewingClosedAudit(false);
        setActiveTab("status");
        setServerOnline(true);
        setSyncError("");

        if (data?.merged) {
          const extras = [];
          if (data?.duplicateReporter) extras.push("duplicate reporter deduplicated");
          if (data?.severityUpgraded) extras.push("severity upgraded & hospitals re-ranked");
          Alert.alert(
            "Witness Report Merged",
            `Merged into nearby active incident ${created.id} (total reporters: ${created.witnessCount || 1})${extras.length ? ` — ${extras.join(", ")}` : ""}.`
          );
        }

        if (autoSmsCompose && localSmsTarget.mob) {
          const smsText = buildSmsBody(created, voiceLang);
          const maskedLabel = created.familyAlert?.maskedPhone || profile.maskedMob;
          setTimeout(() => sendDirectSms(localSmsTarget.mob, smsText, maskedLabel), 300);
        }
      } catch (err) {
        Alert.alert(
          "SOS Submit Failed",
          `Could not submit SOS to ${apiUrl}: ${err?.message || "Server unreachable"}. Tap Call 112 or Call 108 directly.`
        );
      } finally {
        setSubmittingSos(false);
      }
    },
    [
      submittingSos,
      profile,
      who,
      localSmsTarget,
      pendingMergeDecision,
      apiUrl,
      here,
      gpsReal,
      manualLandmark,
      roadType,
      affectedPersons,
      flags,
      note,
      forceNoReplyFirst,
      forceSmsFail,
      sosTappedAtMs,
      gpsCapturedAtMs,
      countdownStartedAtMs,
      autoSmsCompose,
      buildSmsBody,
      voiceLang,
      sendDirectSms
    ]
  );

  const checkNearbyBeforeSubmit = useCallback(() => {
    const canCheckDistance =
      nearbyActiveId &&
      nearbyActiveSummary &&
      hasValidCoords(here) &&
      gpsReal &&
      hasValidCoords(nearbyActiveSummary.here) &&
      nearbyActiveSummary.gpsReal &&
      Date.now() - (nearbyActiveSummary.createdAtMs || 0) <= DUPLICATE_WINDOW_MS &&
      km(nearbyActiveSummary.here, here) <= DUPLICATE_RADIUS_KM;

    if (canCheckDistance && pendingMergeDecision === undefined) {
      const distMeters = Math.round(km(nearbyActiveSummary.here, here) * 1000);
      Alert.alert(
        "Nearby Active Incident Detected",
        `Incident ${nearbyActiveId} is ${distMeters}m away (within 150m / 180s). Merge your report into it instead of creating a duplicate?`,
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Create Separate",
            onPress: () => {
              setPendingMergeDecision("separate");
              sendSosToServer("separate");
            }
          },
          {
            text: "Merge Report",
            onPress: () => {
              setPendingMergeDecision("merge");
              sendSosToServer("merge");
            }
          }
        ]
      );
      return;
    }

    sendSosToServer();
  }, [nearbyActiveId, nearbyActiveSummary, here, gpsReal, pendingMergeDecision, sendSosToServer]);

  // 4-second false-alarm countdown
  useEffect(() => {
    if (countdown === null) return;
    if (countdown === 0) {
      setCountdown(null);
      checkNearbyBeforeSubmit();
      return;
    }
    timerRef.current = setTimeout(() => setCountdown(c => (c !== null ? c - 1 : null)), 1000);
    return () => clearTimeout(timerRef.current);
  }, [countdown, checkNearbyBeforeSubmit]);

  function startSosCountdown() {
    if (!profile || profile.consent !== true) {
      Alert.alert(
        "Profile & Consent Required",
        "Complete registration and enable emergency location-sharing consent first. Direct 112 / 108 calls are available anytime above."
      );
      setEditing(true);
      return;
    }
    const now = Date.now();
    setSosTappedAtMs(now);
    setCountdownStartedAtMs(now);
    setPendingMergeDecision(undefined);
    setCountdown(4);

    // Request foreground GPS only on user tap/active SOS submit if not already set
    if (!hasValidCoords(here) && !demoPresetLabel && !gpsAttemptedForSubmitRef.current) {
      gpsAttemptedForSubmitRef.current = true;
      requestForegroundGps({ silentIfDenied: true });
    }
  }

  async function cancelFalseAlarm() {
    const elapsedBeforeCancelMs = countdownStartedAtMs ? Date.now() - countdownStartedAtMs : 0;
    setCountdown(null);
    setCountdownStartedAtMs(null);
    gpsAttemptedForSubmitRef.current = false;

    try {
      await fetchWithTimeout(`${apiUrl}/api/incidents/cancelled`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reporterName: profile?.name || "Reporter",
          who: mapRoleForApi(who),
          reason: "Cancelled during 4-second false-alarm countdown",
          elapsedBeforeCancelMs
        })
      });
      Alert.alert("False Alarm Cancelled", "Cancellation was recorded in the coordination audit log.");
    } catch (err) {
      Alert.alert(
        "Cancelled Locally (Offline)",
        `SOS countdown stopped. Server could not be reached (${err?.message || "offline"}), so this cancellation was NOT recorded in the desk audit log.`
      );
    }
  }

  function applyDemoPreset(presetKey) {
    const preset = SCENARIO_PRESETS?.[presetKey];
    if (!preset) return;
    setHere({ lat: preset.lat, lon: preset.lon });
    setGpsReal(Boolean(preset.gpsAvailable));
    setGpsCapturedAtMs(preset.gpsAvailable ? Date.now() : null);
    setDemoPresetLabel(preset.label);
    setGpsText(`DEMO preset: ${preset.label} (${preset.lat.toFixed(4)}, ${preset.lon.toFixed(4)})`);
    setManualLandmark(preset.manualLandmark || "");
    setRoadType(preset.roadType === "rural" ? "rural" : "highway");
    setWho(preset.who === "other" ? "other" : "self");
    setAffectedPersons(preset.affectedPersons || "unknown");
    setFlags({
      unconscious: Boolean(preset.flags?.unconscious),
      bleeding: Boolean(preset.flags?.bleeding),
      trapped: Boolean(preset.flags?.trapped),
      multiVictim: Boolean(preset.flags?.multiVictim),
      helmetless: Boolean(preset.flags?.helmetless)
    });
    setNote(preset.note || "");
    setForceNoReplyFirst(Boolean(preset.forceNoReplyFirst));
    setForceSmsFail(Boolean(preset.forceSmsFail));
  }

  function clearDemoPreset() {
    setHere(null);
    setGpsReal(false);
    setGpsCapturedAtMs(null);
    setDemoPresetLabel("");
    setGpsText("No GPS fetched yet — tap 'Use Current Location' or enter a landmark.");
  }

  function fillSampleProfile() {
    setDraft({
      name: SAMPLE_FICTIONAL_PROFILE.name,
      blood: SAMPLE_FICTIONAL_PROFILE.blood || "",
      fam: SAMPLE_FICTIONAL_PROFILE.fam,
      rel: SAMPLE_FICTIONAL_PROFILE.rel || "Mother",
      mob: SAMPLE_FICTIONAL_PROFILE.mob,
      alt: SAMPLE_FICTIONAL_PROFILE.alt || "",
      consent: false
    });
    setOtpSent(false);
    setOtpVerified(false);
    setOtpCode("");
    setDemoOtpHint("");
    Alert.alert(
      "Fictional Demo Profile Loaded",
      "Sample fictional data filled. Please verify the number via OTP and turn on consent before saving."
    );
  }

  async function sendProfileOtp() {
    const cleanMob = draft.mob.trim();
    if (!isValidIndianMobile(cleanMob)) {
      Alert.alert("Invalid Mobile Number", "Enter a valid 10-digit Indian mobile number starting with 6–9 first.");
      return;
    }
    setOtpSending(true);
    try {
      const { data } = await fetchWithTimeout(`${apiUrl}/api/profiles/otp/send`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mob: cleanMob })
      });
      setOtpSent(true);
      setOtpVerified(false);
      if (data?.demoOtp) {
        setDemoOtpHint(`DEMO OTP (no live SMS gateway): ${data.demoOtp}`);
      } else {
        setDemoOtpHint(`OTP sent via SMS to ${data?.maskedPhone || cleanMob}.`);
      }
    } catch (err) {
      Alert.alert("OTP Send Failed", err?.message || "Could not send OTP. Check server connection.");
    } finally {
      setOtpSending(false);
    }
  }

  async function verifyProfileOtp() {
    const cleanMob = draft.mob.trim();
    const code = otpCode.replace(/\D/g, "");
    if (!/^\d{6}$/.test(code)) {
      Alert.alert("Invalid OTP", "Enter the 6-digit OTP code.");
      return;
    }
    setOtpVerifying(true);
    try {
      const { data } = await fetchWithTimeout(`${apiUrl}/api/profiles/otp/verify`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mob: cleanMob, otp: code })
      });
      if (data?.verified) {
        setOtpVerified(true);
        setDemoOtpHint("");
        Alert.alert("Verified", "Emergency contact mobile number verified via OTP.");
      }
    } catch (err) {
      Alert.alert("Verification Failed", err?.message || "Incorrect or expired OTP.");
    } finally {
      setOtpVerifying(false);
    }
  }

  async function resubmitSos() {
    if (!incident?.id || resubmitting) return;
    setResubmitting(true);
    try {
      const { data } = await fetchWithTimeout(`${apiUrl}/api/incidents/${incident.id}/resubmit`, {
        method: "POST"
      });
      if (data?.incident) setIncident(data.incident);
      if (typeof data?.slaRemainingSec === "number") setSlaRemainingSec(data.slaRemainingSec);
      Alert.alert("Resubmitted", `Incident ${incident.id} resubmitted to trauma hospitals.`);
    } catch (err) {
      Alert.alert("Resubmit Failed", err?.message || "Could not resubmit incident.");
    } finally {
      setResubmitting(false);
    }
  }

  async function saveProfile() {
    const cleanName = draft.name.trim();
    const cleanFam = draft.fam.trim();
    const cleanMob = draft.mob.trim();
    const cleanAlt = draft.alt.trim();

    if (!cleanName || !cleanFam) {
      Alert.alert("Missing details", "Enter Full Name and Emergency Contact Name.");
      return;
    }
    if (!isValidIndianMobile(cleanMob)) {
      Alert.alert(
        "Invalid Mobile Number",
        "Enter a valid 10-digit Indian mobile number starting with 6–9 (no repeated identical digits)."
      );
      return;
    }
    if (!otpVerified) {
      Alert.alert(
        "OTP Verification Required",
        "Tap Send OTP and verify the 6-digit OTP sent to your emergency contact number before saving."
      );
      return;
    }
    if (cleanAlt && !isValidIndianMobile(cleanAlt)) {
      Alert.alert(
        "Invalid Alternate Number",
        "Alternate phone must be a valid 10-digit Indian mobile starting with 6–9 (or leave blank)."
      );
      return;
    }
    if (cleanAlt && cleanAlt === cleanMob) {
      Alert.alert("Duplicate Number", "Alternate phone must be different from the primary contact number.");
      return;
    }
    if (!draft.consent) {
      Alert.alert(
        "Consent Required",
        "Please enable the consent switch to share your location ONLY during an active SOS."
      );
      return;
    }

    const payload = {
      id: profile?.id,
      name: cleanName,
      blood: draft.blood || "",
      fam: cleanFam,
      rel: draft.rel.trim() || "Family",
      mob: cleanMob,
      alt: cleanAlt,
      consent: true
    };

    setSavingProfile(true);
    try {
      const { data } = await fetchWithTimeout(`${apiUrl}/api/profiles`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      const redacted = sanitizeRedactedProfile(data?.profile, payload);
      setProfile(redacted);
      // Keep raw digits strictly in local SMS target store, separate from server display profile
      const localTarget = { mob: cleanMob, alt: cleanAlt };
      setLocalSmsTarget(localTarget);
      await AsyncStorage.setItem(STORAGE_KEYS.PROFILE, JSON.stringify(redacted));
      await AsyncStorage.setItem(STORAGE_KEYS.LOCAL_SMS_TARGET, JSON.stringify(localTarget));
      setDraft(d => ({ ...d, mob: "", alt: "", consent: true }));
      setEditing(false);
      setServerOnline(true);
      setSyncError("");
      Alert.alert(
        "Profile Saved",
        `Emergency profile saved. Family SMS contact stored masked as ${redacted.maskedMob}.`
      );
    } catch (err) {
      Alert.alert(
        "Profile Not Saved",
        `Could not save profile to ${apiUrl}: ${err?.message || "Server unreachable"}. Direct 112 / 108 calls remain available above.`
      );
    } finally {
      setSavingProfile(false);
    }
  }

  async function saveServerUrl() {
    const checked = normalizeAndValidateApiUrl(apiUrlDraft);
    if (!checked.valid) {
      setApiUrlError(checked.error);
      return;
    }
    setApiUrlError("");
    setApiUrl(checked.url);
    setApiUrlDraft(checked.url);
    await AsyncStorage.setItem(STORAGE_KEYS.API_URL, checked.url).catch(() => {});
    setShowServerBar(false);
  }

  async function resetServerUrl() {
    const auto = detectDefaultApiUrl();
    setApiUrlError("");
    setApiUrl(auto);
    setApiUrlDraft(auto);
    await AsyncStorage.removeItem(STORAGE_KEYS.API_URL).catch(() => {});
  }

  async function updateActiveLocation({ useFreshGps = false } = {}) {
    if (!incident) return;
    setUpdatingLocation(true);
    try {
      let coordsToSend = hasValidCoords(incident.here) ? incident.here : null;
      let realFlag = Boolean(incident.gpsReal);

      if (useFreshGps) {
        const fresh = await requestForegroundGps({ silentIfDenied: false });
        if (!fresh) {
          setUpdatingLocation(false);
          return;
        }
        coordsToSend = fresh;
        realFlag = true;
      }

      const { data } = await fetchWithTimeout(`${apiUrl}/api/incidents/${incident.id}/location`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          here: coordsToSend,
          gpsReal: realFlag,
          manualLandmark: locationUpdateText.trim()
        })
      });
      if (data?.incident) {
        setIncident(data.incident);
        if (Array.isArray(data?.excludedHospitals)) {
          setExcludedHospitals(data.excludedHospitals);
        }
      }
      Alert.alert("Location Updated", "Landmark / location update sent to coordination desk.");
    } catch (err) {
      Alert.alert("Location Update Failed", err?.message || "Could not update location on server.");
    } finally {
      setUpdatingLocation(false);
    }
  }

  function promptSecondWitness() {
    if (!incident) return;
    const submitWitness = async mode => {
      try {
        const { data } = await fetchWithTimeout(`${apiUrl}/api/incidents/${incident.id}/witness`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            mode,
            name: "Second Witness",
            here: hasValidCoords(here) ? here : undefined,
            gpsReal: hasValidCoords(here) ? gpsReal : false,
            flags,
            note: note.trim() || `Second witness report (${mode})`,
            affectedPersons: affectedPersons.trim() || "unknown"
          })
        });
        const respInc = data?.incident;
        if (respInc?.id) {
          setIncident(respInc);
          if (respInc.id !== incident.id) {
            setActiveIncidentId(respInc.id);
            AsyncStorage.setItem(STORAGE_KEYS.ACTIVE_INCIDENT_ID, respInc.id).catch(() => {});
          }
          if (Array.isArray(data?.excludedHospitals)) {
            setExcludedHospitals(data.excludedHospitals);
          }
          if (typeof data?.slaRemainingSec === "number") {
            setSlaRemainingSec(data.slaRemainingSec);
          }
        }
        Alert.alert(
          data?.merged ? "Witness Report Merged" : "Created Separate Incident",
          data?.merged
            ? `Merged into incident ${respInc?.id || incident.id}. Total reporters: ${respInc?.witnessCount || incident.witnessCount + 1}.`
            : `Created separate incident ${respInc?.id || "(new ID)"}.`
        );
      } catch (err) {
        Alert.alert("Witness Report Failed", err?.message || "Could not submit witness report.");
      }
    };

    Alert.alert(
      "Duplicate Witness Check",
      `Active incident ${incident.id} is open. Merge this bystander report into it or create a separate incident?`,
      [
        { text: "Cancel", style: "cancel" },
        { text: "Create Separate", onPress: () => submitWitness("separate") },
        { text: "Confirm Merge", onPress: () => submitWitness("merge") }
      ]
    );
  }

  function confirmCloseSos() {
    if (!incident) return;
    Alert.alert(
      "Close Active SOS?",
      `Are you sure you want to close incident ${incident.id}? Live location will be redacted and the audit timeline preserved.`,
      [
        { text: "Keep Active", style: "cancel" },
        {
          text: "Close SOS",
          style: "destructive",
          onPress: async () => {
            setClosingSos(true);
            try {
              const { data } = await fetchWithTimeout(`${apiUrl}/api/incidents/${incident.id}/close`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ reason: "Closed by reporter on mobile app; audit timeline preserved" })
              });
              stopSpeechCleanly();
              const closedObj = data?.incident || { ...incident, overallStatus: "CLOSED", closedAtMs: Date.now() };
              setLastClosedIncident(closedObj);
              await AsyncStorage.setItem(STORAGE_KEYS.LAST_CLOSED_INCIDENT, JSON.stringify(closedObj)).catch(() => {});
              setIncident(null);
              setActiveIncidentId(null);
              await AsyncStorage.removeItem(STORAGE_KEYS.ACTIVE_INCIDENT_ID).catch(() => {});
              setAmbProgress(0);
              setSlaRemainingSec(0);
              seededLocationForIdRef.current = null;
              gpsAttemptedForSubmitRef.current = false;
              setViewingClosedAudit(true);
            } catch (err) {
              Alert.alert(
                "Could Not Close SOS",
                `Server failed to close incident ${incident.id}: ${err?.message || "offline"}. The SOS remains active until the server confirms closure.`
              );
            } finally {
              setClosingSos(false);
            }
          }
        }
      ]
    );
  }

  function dialNumber(num) {
    Linking.openURL(`tel:${num}`).catch(() => {
      Alert.alert("Official Emergency Dialer", `In a real emergency, dial ${num} from your phone dialer.`);
    });
  }

  function handleSpeakButton() {
    if (!incident) return;
    if (isSpeaking) {
      stopSpeechCleanly({ message: "Audio stopped." });
      return;
    }
    speakAlertText(incident, voiceLang, { isAutoFallback: false });
  }

  const activeH = incident?.hospitals?.[incident.activeHospitalIndex];
  const anyDelivered = Boolean(activeH?.deliveredAtMs || incident?.hospitals?.some(h => h.deliveredAtMs));
  const ackHospital = incident?.hospitals?.find(h => h.handoffStatus === "ACKNOWLEDGED") || null;
  const escalatedCount = incident?.hospitals?.filter(
    h => h.handoffStatus === "TIMED_OUT" || h.handoffStatus === "DECLINED"
  ).length || 0;
  const isExhausted =
    incident?.overallStatus === "ALL_HOSPITALS_EXHAUSTED_CALL_108" ||
    incident?.overallStatus === "NO_TRAUMA_MATCH_CALL_108";
  const smsStatusStr = String(incident?.familyAlert?.smsStatus || "PENDING");
  const smsFailed = smsStatusStr.toUpperCase().includes("FAIL");
  const smsDelivered =
    !smsFailed &&
    (smsStatusStr.toUpperCase().includes("DELIVERED") || smsStatusStr.toUpperCase().includes("GATEWAY_SENT"));

  const displayedExcluded =
    Array.isArray(incident?.excludedHospitals) && incident.excludedHospitals.length
      ? incident.excludedHospitals
      : excludedHospitals;

  const isAmbCompleted =
    incident?.ambulance?.status === "Completed" ||
    incident?.overallStatus === "COMPLETED";
  const ambEtaBase = incident?.ambulance?.etaMin || activeH?.etaMin || 0;
  const ambRemainingEta =
    incident?.ambulance?.status === "Arrived" || isAmbCompleted
      ? 0
      : ambEtaBase > 0
        ? Math.max(1, Math.ceil(ambEtaBase * (1 - Math.max(0, Math.min(1, ambProgress)))))
        : null;

  return (
    <SafeAreaView style={styles.safe} edges={["top", "left", "right"]}>
      <StatusBar style="light" backgroundColor="#0b254d" />

      {/* Header with permanent Server Online / Offline indicator */}
      <View style={styles.header}>
        <View style={styles.headerBrand}>
          <View style={styles.logoShield} accessible={false}>
            <Text style={{ fontSize: 16 }}>🛡️</Text>
          </View>
          <View>
            <Text style={styles.title} accessibilityRole="header">
              GoldenGap <Text style={{ color: "#60a5fa" }}>AI</Text>
            </Text>
            <Text style={styles.subtitle}>One Tap. The Right Care.</Text>
          </View>
        </View>

        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          {incident ? (
            <View style={styles.sosBadge}>
              <Text style={styles.sosBadgeTxt}>SOS</Text>
            </View>
          ) : null}
          <TouchableOpacity
            style={[styles.connPill, serverOnline ? styles.connOk : styles.connErr]}
            onPress={() => {
              setApiUrlDraft(apiUrl);
              setApiUrlError("");
              setShowServerBar(s => !s);
            }}
            accessibilityRole="button"
            accessibilityLabel={`Server status ${serverOnline ? "online" : "offline"}. Tap to configure server URL`}
          >
            <Text style={styles.connText}>{serverOnline ? "● Online" : "● Offline"}</Text>
          </TouchableOpacity>
        </View>
      </View>

      {showServerBar && (
        <View style={styles.serverBar}>
          <Text style={styles.smallLabel}>Node.js Backend URL (HTTP/HTTPS, Laptop LAN IP):</Text>
          <TextInput
            style={styles.input}
            value={apiUrlDraft}
            onChangeText={t => {
              setApiUrlDraft(t);
              if (apiUrlError) setApiUrlError("");
            }}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            accessibilityLabel="Backend server URL input"
            placeholder="http://192.168.1.5:3000"
          />
          {apiUrlError ? <Text style={styles.errTxt}>{apiUrlError}</Text> : null}
          {syncError && !serverOnline ? (
            <Text style={styles.warnMiniTxt}>Last sync error: {syncError}</Text>
          ) : null}
          <View style={styles.row}>
            <TouchableOpacity
              style={[styles.btn, { flex: 1, marginVertical: 2 }]}
              onPress={saveServerUrl}
              accessibilityRole="button"
              accessibilityLabel="Save server URL"
            >
              <Text style={styles.btnTxt}>Save URL</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.btn, styles.btnOutline, { flex: 1, marginVertical: 2 }]}
              onPress={resetServerUrl}
              accessibilityRole="button"
              accessibilityLabel="Reset server URL to auto-detected address"
            >
              <Text style={styles.btnOutlineTxt}>Reset to Auto</Text>
            </TouchableOpacity>
          </View>
          <Text style={styles.tinyNote}>
            Expo Go allows LAN HTTP for demos. Release Android 9+ builds require HTTPS/TLS.
          </Text>
        </View>
      )}

      {/* Demo mode disclaimer */}
      <View style={styles.simBanner}>
        <Text style={styles.simText}>
          DEMO MODE: Fictional hospitals &amp; simulated dispatch. Supplements 112 / 108.
        </Text>
      </View>

      {/* Always-accessible Direct 112 / 108 Call Strip — NEVER waits for any form */}
      <View style={styles.emergencyBar} accessibilityLabel="Direct emergency phone numbers">
        <TouchableOpacity
          style={[styles.emBtn, styles.emBtn112]}
          onPress={() => dialNumber("112")}
          accessibilityRole="button"
          accessibilityLabel="Call 112 national emergency number"
        >
          <Text style={styles.emBtnTxt}>📞 Call 112</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.emBtn, styles.emBtn108]}
          onPress={() => dialNumber("108")}
          accessibilityRole="button"
          accessibilityLabel="Call 108 ambulance service"
        >
          <Text style={styles.emBtnTxt}>🚑 Call 108</Text>
        </TouchableOpacity>
      </View>

      {!serverOnline && syncError ? (
        <View style={styles.offlineBanner} accessibilityRole="alert">
          <Text style={styles.offlineBannerTxt}>
            Server offline ({syncError}). Sync paused — 112 / 108 direct calls work anytime.
          </Text>
        </View>
      ) : null}

      <KeyboardAvoidingView
        style={{ flex: 1, backgroundColor: "#eef2f7" }}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        <ScrollView
          contentContainerStyle={[styles.scroll, { paddingBottom: 28 + insets.bottom }]}
          keyboardShouldPersistTaps="handled"
        >
          {incident ? (
            /* ACTIVE SOS — 5 TABS */
            <View>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={{ marginBottom: 10 }}
                accessibilityRole="tablist"
              >
                {[
                  { id: "status", label: "Status" },
                  { id: "family", label: "Family Alert" },
                  { id: "hospitals", label: "Hospitals" },
                  { id: "ambulance", label: "Ambulance" },
                  { id: "audit", label: "Audit Log" }
                ].map(t => (
                  <TouchableOpacity
                    key={t.id}
                    style={[styles.navTab, activeTab === t.id && styles.navTabOn]}
                    onPress={() => setActiveTab(t.id)}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: activeTab === t.id }}
                    accessibilityLabel={`${t.label} tab`}
                  >
                    <Text style={[styles.navTabTxt, activeTab === t.id && styles.navTabTxtOn]}>
                      {t.label}
                    </Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>

              {isExhausted && (
                <View style={styles.exhaustedBanner} accessibilityRole="alert">
                  <Text style={styles.exhaustedTitle}>
                    {incident.overallStatus === "NO_TRAUMA_MATCH_CALL_108"
                      ? "✗ No Trauma Hospital Matched — Call 112 / 108 Now"
                      : "✗ All Hospitals Timed Out / Declined — Call 112 / 108 Now"}
                  </Text>
                  <Text style={styles.exhaustedSub}>
                    No sample hospital acknowledged this SOS. Call official emergency services immediately or resubmit below without re-entering details.
                  </Text>
                  <TouchableOpacity
                    style={[styles.btn, { marginTop: 8, marginBottom: 0 }]}
                    onPress={resubmitSos}
                    disabled={resubmitting}
                    accessibilityRole="button"
                    accessibilityLabel="Resubmit request to hospitals"
                  >
                    <Text style={styles.btnTxt}>
                      {resubmitting ? "Resubmitting..." : "🔄 Resubmit Request to Hospitals"}
                    </Text>
                  </TouchableOpacity>
                </View>
              )}

              {activeTab === "status" && (
                <View style={styles.card}>
                  <View style={styles.rowBetween}>
                    <View style={{ flex: 1, paddingRight: 8 }}>
                      <Text style={styles.cardTitle}>Incident ID: {incident.id}</Text>
                      <Text style={styles.muted}>
                        Location: {incident.manualLandmark || formatCoords(incident.here)}
                      </Text>
                    </View>
                    {(() => {
                      const sev = severityStyle(incident.triage?.severity);
                      return (
                        <View style={[styles.badge, sev.box]}>
                          <Text style={[styles.badgeTxt, sev.txt]}>
                            {incident.triage?.severity || "STANDARD"}
                          </Text>
                        </View>
                      );
                    })()}
                  </View>

                  <View style={styles.statusMetaRow}>
                    <Text
                      style={[
                        styles.statusHeadline,
                        isExhausted
                          ? { color: "#991b1b" }
                          : incident.ambulance?.assigned
                            ? { color: "#166534" }
                            : { color: "#1e40af" }
                      ]}
                    >
                      {isExhausted
                        ? "✗ Action Required: Call 112 / 108"
                        : isAmbCompleted
                          ? `✓ Ambulance Completed (${incident.ambulance?.unitId || "SIM-AMB"})`
                          : incident.ambulance?.assigned
                            ? `✓ Ambulance Assigned (${incident.ambulance.status})`
                            : ackHospital
                              ? "✓ Hospital Acknowledged"
                              : "● Awaiting Hospital Acknowledgement"}
                    </Text>
                    {escalatedCount > 0 ? (
                      <View style={styles.escBadge}>
                        <Text style={styles.escBadgeTxt}>
                          Escalated ({escalatedCount} prior)
                        </Text>
                      </View>
                    ) : null}
                  </View>

                  {!incident.ambulance?.assigned && !isExhausted && slaRemainingSec > 0 ? (
                    <View style={styles.slaBar} accessibilityLiveRegion="polite">
                      <Text style={styles.slaBarTxt}>
                        ⏱ SLA Escalation Timer: {slaRemainingSec}s remaining before auto-escalating to next trauma hospital
                      </Text>
                    </View>
                  ) : null}

                  {/* 4-Stage Stepper matching PDF p.1: Sent -> Delivered -> Acknowledged -> Assigned */}
                  <View style={styles.dotStepper}>
                    {[
                      {
                        lbl: "Sent",
                        t: formatHms(incident.createdAtMs),
                        done: Boolean(incident.createdAtMs)
                      },
                      {
                        lbl: "Delivered",
                        t: formatHms(activeH?.deliveredAtMs),
                        done: Boolean(anyDelivered && activeH?.deliveredAtMs)
                      },
                      {
                        lbl: "Acknowledged",
                        t: formatHms(ackHospital?.acknowledgedAtMs),
                        done: Boolean(ackHospital?.acknowledgedAtMs)
                      },
                      {
                        lbl: "Assigned",
                        t: formatHms(incident.ambulance?.assignedAtMs),
                        done: Boolean(incident.ambulance?.assigned && incident.ambulance?.assignedAtMs)
                      }
                    ].map((st, idx) => (
                      <View key={idx} style={styles.dotCol}>
                        <View
                          style={[
                            styles.dotCircle,
                            st.done ? styles.dotDone : styles.dotWait
                          ]}
                        >
                          <Text
                            style={{
                              color: st.done ? "#fff" : "#475569",
                              fontWeight: "800",
                              fontSize: 12
                            }}
                          >
                            {st.done ? "✓" : "•"}
                          </Text>
                        </View>
                        <Text
                          style={styles.dotLbl}
                          numberOfLines={1}
                          adjustsFontSizeToFit
                          minimumFontScale={0.76}
                        >
                          {st.lbl}
                        </Text>
                        <Text
                          style={styles.dotTime}
                          numberOfLines={1}
                          adjustsFontSizeToFit
                          minimumFontScale={0.76}
                        >
                          {st.t}
                        </Text>
                      </View>
                    ))}
                  </View>

                  {/* Explainable Triage Summary */}
                  {incident.triage ? (
                    <View style={styles.triageBox}>
                      <Text style={styles.triageBoxTitle}>
                        Explainable Triage: {incident.triage.severity} ({incident.triage.severityScore}/100) • Level-{incident.triage.requiredLevel} Trauma • {incident.triage.vehicleType}
                      </Text>
                      {(incident.triage.reasons || []).map((r, i) => (
                        <Text key={i} style={styles.triageReason}>• {r}</Text>
                      ))}
                    </View>
                  ) : null}

                  <MobileRouteMap incident={incident} ambProgress={ambProgress} />

                  <TouchableOpacity
                    style={styles.hospBanner}
                    onPress={() => setActiveTab("ambulance")}
                    accessibilityRole="button"
                    accessibilityLabel="View ambulance tracking tab"
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={styles.hospBannerTitle}>
                        🚑{" "}
                        {incident.ambulance?.assigned
                          ? `${incident.ambulance.unitId || "SIM-AMB"} (${incident.ambulance.status}) • Simulated`
                          : isExhausted
                            ? "No Hospital Assigned — Call 112 / 108"
                            : "Awaiting Hospital Ack"}
                      </Text>
                      <Text style={styles.muted}>
                        {activeH
                          ? `${activeH.name.replace(" (DEMO DATA)", "")} • Est. ETA: ~${ambRemainingEta ?? activeH.etaMin} min`
                          : "No trauma hospital matched"}
                      </Text>
                    </View>
                    <Text style={{ fontWeight: "800", color: "#1d63dc", fontSize: 18 }}>›</Text>
                  </TouchableOpacity>

                  {/* Manual Landmark Update (POST /api/incidents/:id/location) */}
                  <View style={styles.subCard}>
                    <Text style={styles.fieldLbl}>Update Landmark / Location (Active SOS)</Text>
                    <TextInput
                      style={styles.input}
                      placeholder="e.g., 200m east of NH-48 toll plaza"
                      value={locationUpdateText}
                      onChangeText={setLocationUpdateText}
                      accessibilityLabel="Update manual landmark input"
                    />
                    <View style={styles.row}>
                      <TouchableOpacity
                        style={[styles.btn, { flex: 1, marginVertical: 2 }]}
                        onPress={() => updateActiveLocation({ useFreshGps: false })}
                        disabled={updatingLocation}
                        accessibilityRole="button"
                        accessibilityLabel="Send updated landmark to desk"
                      >
                        <Text style={styles.btnTxt}>
                          {updatingLocation ? "Updating..." : "Update Landmark"}
                        </Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[styles.btn, styles.btnOutline, { flex: 1, marginVertical: 2 }]}
                        onPress={() => updateActiveLocation({ useFreshGps: true })}
                        disabled={updatingLocation}
                        accessibilityRole="button"
                        accessibilityLabel="Refresh live GPS and send to desk"
                      >
                        <Text style={styles.btnOutlineTxt}>Refresh GPS</Text>
                      </TouchableOpacity>
                    </View>
                  </View>

                  <View style={styles.row}>
                    <TouchableOpacity
                      style={[styles.btn, styles.btnOutline, { flex: 1 }]}
                      onPress={promptSecondWitness}
                      accessibilityRole="button"
                      accessibilityLabel="Add second witness report"
                    >
                      <Text style={styles.btnOutlineTxt}>
                        Add Second Witness ({incident.witnessCount || 1})
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.btn, styles.btnGrey, { flex: 1 }]}
                      onPress={confirmCloseSos}
                      disabled={closingSos}
                      accessibilityRole="button"
                      accessibilityLabel="Close active SOS incident"
                    >
                      <Text style={styles.btnTxt}>{closingSos ? "Closing..." : "Close SOS"}</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              )}

              {activeTab === "family" && (
                <View style={styles.card}>
                  <Text style={styles.cardTitle}>👥 Family Alert</Text>
                  <Text style={styles.muted}>
                    To:{" "}
                    <Text style={{ fontWeight: "700", color: "#0b254d" }}>
                      {incident.familyAlert?.contactName || profile?.fam || "Family Contact"}
                    </Text>{" "}
                    ({incident.familyAlert?.maskedPhone || profile?.maskedMob || "****"}){"\n"}
                    Incident: {incident.id}
                  </Text>

                  {(() => {
                    const smsBody = buildSmsBody(incident, voiceLang);
                    const maskedDisplay = incident.familyAlert?.maskedPhone || profile?.maskedMob || "****";
                    return (
                      <View>
                        <View
                          style={[
                            styles.statusAlertBanner,
                            smsFailed
                              ? styles.errBanner
                              : smsDelivered
                                ? styles.okBanner
                                : styles.infoBanner
                          ]}
                          accessibilityRole="alert"
                        >
                          <Text
                            style={{
                              color: smsFailed ? "#991b1b" : smsDelivered ? "#166534" : "#1e3a8a",
                              fontWeight: "700",
                              fontSize: 13
                            }}
                          >
                            {smsFailed ? "✗ " : smsDelivered ? "✓ " : "• "}
                            SMS Status: {smsStatusStr.replace(/_/g, " ")}
                          </Text>
                          {incident.familyAlert?.failureReason ? (
                            <Text style={styles.errSubTxt}>
                              Reason: {incident.familyAlert.failureReason}
                            </Text>
                          ) : null}
                          <Text style={styles.metaSubTxt}>
                            Voice Fallback: {incident.familyAlert?.voiceStatus || "READY"}
                            {incident.familyAlert?.voiceMode
                              ? ` • Mode: ${incident.familyAlert.voiceMode}`
                              : " (on-device TTS fallback; server automated call requires Twilio Voice)"}
                          </Text>
                        </View>

                        <View style={styles.smsBox}>
                          <Text style={styles.smsBodyTxt}>{smsBody}</Text>
                        </View>

                        <View style={styles.chipWrap}>
                          {[
                            { code: "en", label: "English" },
                            { code: "hi", label: "Hindi" },
                            { code: "gu", label: "Gujarati" }
                          ].map(l => (
                            <TouchableOpacity
                              key={l.code}
                              style={[
                                styles.chip,
                                voiceLang === l.code && styles.chipBlueOn,
                                { flex: 1, alignItems: "center" }
                              ]}
                              onPress={() => setVoiceLang(l.code)}
                              accessibilityRole="button"
                              accessibilityState={{ selected: voiceLang === l.code }}
                              accessibilityLabel={`Select ${l.label} alert language`}
                            >
                              <Text
                                style={[
                                  styles.chipTxt,
                                  voiceLang === l.code && styles.chipBlueTxt
                                ]}
                              >
                                {l.label}
                              </Text>
                            </TouchableOpacity>
                          ))}
                        </View>

                        {audioStatus ? <Text style={styles.audioFeedback}>{audioStatus}</Text> : null}

                        <TouchableOpacity
                          style={styles.btn}
                          onPress={handleSpeakButton}
                          accessibilityRole="button"
                          accessibilityLabel={isSpeaking ? "Stop spoken voice alert" : "Speak family alert"}
                        >
                          <Text style={styles.btnTxt}>
                            {isSpeaking ? "⏹ Stop Voice Alert" : `🔊 Speak Alert (${voiceLang.toUpperCase()})`}
                          </Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                          style={[styles.btn, styles.btnOutline]}
                          onPress={() => sendDirectSms(localSmsTarget.mob, smsBody, maskedDisplay)}
                          accessibilityRole="button"
                          accessibilityLabel={`Open native SMS app for ${maskedDisplay}`}
                        >
                          <Text style={styles.btnOutlineTxt}>
                            💬 Open SMS App ({maskedDisplay})
                          </Text>
                        </TouchableOpacity>
                        <Text style={styles.tinyNote}>
                          Phone digits are masked for privacy. Native SMS composer sends the selected {voiceLang.toUpperCase()} message.
                        </Text>
                      </View>
                    );
                  })()}
                </View>
              )}

              {activeTab === "hospitals" && (
                <View style={styles.card}>
                  <View style={styles.rowBetween}>
                    <Text style={styles.cardTitle}>🏥 Trauma-Weighted Hospitals</Text>
                    <View style={styles.demoTag}>
                      <Text style={styles.demoTagTxt}>DEMO DATA</Text>
                    </View>
                  </View>
                  <Text style={styles.muted}>
                    Ranked by road-adjusted ETA, trauma level match, ICU capacity, and ack reliability.
                  </Text>

                  {(incident.hospitals || []).map((h, i) => {
                    const stStyle = handoffStatusStyle(h.handoffStatus);
                    const isActive = i === incident.activeHospitalIndex && incident.overallStatus !== "CLOSED";
                    const ackPct =
                      typeof h.ackRate === "number" ? `${Math.round(h.ackRate * 100)}%` : "—";
                    return (
                      <View
                        key={h.id}
                        style={[styles.hospRow, isActive && styles.hospRowActive]}
                      >
                        <View style={{ flex: 1 }}>
                          <Text style={styles.hospName}>
                            #{i + 1} {h.name.replace(" (DEMO DATA)", "")}{" "}
                            <Text style={styles.demoInline}>(DEMO DATA)</Text>
                          </Text>
                          <Text style={styles.muted}>
                            Level-{h.traumaLevel || 2} Trauma • ETA: {h.etaMin ?? "—"} min ({h.roadKm ?? h.km ?? "—"} km road)
                          </Text>
                          <Text style={styles.hospMeta}>
                            RankCost: {h.rankCost ?? "—"} • ICU: {h.icuBeds ?? "—"} • AckRate: {ackPct}
                          </Text>
                          {h.declineReason ? (
                            <Text style={styles.errSubTxt}>Reason: {h.declineReason}</Text>
                          ) : null}
                          <Text style={styles.dotTime}>
                            Sent: {formatHms(h.sentAtMs)} • Deliv: {formatHms(h.deliveredAtMs)} • Ack: {formatHms(h.acknowledgedAtMs)}
                          </Text>
                        </View>
                        <View style={[styles.badge, stStyle.box]}>
                          <Text style={[styles.badgeTxt, stStyle.txt]}>{h.handoffStatus}</Text>
                        </View>
                      </View>
                    );
                  })}

                  <View style={styles.infoBanner}>
                    <Text style={{ color: "#1e3a8a", fontWeight: "600", fontSize: 12 }}>
                      ℹ️ On timeout or decline, GoldenGap auto-escalates to the next ranked trauma-capable hospital.
                    </Text>
                  </View>

                  {displayedExcluded.length > 0 ? (
                    <View style={styles.excludedSection}>
                      <Text style={styles.excludedHeader}>
                        Excluded Non-Trauma Primary Clinics ({displayedExcluded.length})
                      </Text>
                      {displayedExcluded.map(ex => (
                        <View key={ex.id} style={styles.excludedRow}>
                          <View style={{ flex: 1 }}>
                            <Text style={styles.excludedName}>
                              {String(ex.name || ex.id).replace(" (DEMO DATA)", "")}{" "}
                              <Text style={styles.demoInline}>(DEMO DATA)</Text>
                            </Text>
                            <Text style={styles.muted}>
                              {ex.excludedReason || "Excluded — Non-trauma primary clinic"}
                            </Text>
                          </View>
                          <View style={[styles.badge, styles.badgeMuted]}>
                            <Text style={styles.badgeMutedTxt}>EXCLUDED</Text>
                          </View>
                        </View>
                      ))}
                    </View>
                  ) : null}
                </View>
              )}

              {activeTab === "ambulance" && (
                <View style={styles.card}>
                  <View style={styles.rowBetween}>
                    <View
                      style={[
                        styles.badge,
                        incident.ambulance?.assigned ? styles.badgeOk : styles.badgeUrg
                      ]}
                    >
                      <Text
                        style={[
                          styles.badgeTxt,
                          incident.ambulance?.assigned ? styles.badgeOkTxt : styles.badgeUrgTxt
                        ]}
                      >
                        {isAmbCompleted
                          ? "● Ambulance Completed (Simulated)"
                          : incident.ambulance?.assigned
                            ? `● ${incident.ambulance.status} (Simulated)`
                            : isExhausted
                              ? "✗ Call 112 / 108"
                              : "Awaiting Hospital Ack"}
                      </Text>
                    </View>
                    <Text style={{ fontWeight: "700", color: "#0b254d", fontSize: 13 }}>
                      {isAmbCompleted
                        ? "ETA: 0 min (Completed)"
                        : incident.ambulance?.assigned
                          ? ambRemainingEta === 0
                            ? "ETA: 0 min (Arrived)"
                            : `ETA: ~${ambRemainingEta ?? "—"} min (Sim)`
                          : `Est. ETA: ~${activeH?.etaMin ?? "—"} min (post-ack)`}
                    </Text>
                  </View>

                  <Text style={styles.muted}>
                    {incident.ambulance?.assigned
                      ? `Unit ${incident.ambulance.unitId || "SIM-AMB"} dispatched by ${ackHospital?.name?.replace(" (DEMO DATA)", "") || "hospital"} (Simulated GPS progress: ${Math.round(Math.max(0, Math.min(1, ambProgress)) * 100)}%).`
                      : "No ambulance is marked Assigned until a hospital explicitly acknowledges this incident."}
                  </Text>

                  <MobileRouteMap incident={incident} ambProgress={ambProgress} />

                  <Text style={[styles.fieldLbl, { marginTop: 12 }]}>
                    6-Stage Ambulance Lifecycle (Simulated)
                  </Text>
                  <View style={styles.stageGrid}>
                    {AMBULANCE_STAGE_LIST.map((st, idx) => {
                      const rawIdx = AMBULANCE_STAGE_LIST.indexOf(incident.ambulance?.status || "Requested");
                      const curIdx = isAmbCompleted
                        ? AMBULANCE_STAGE_LIST.length - 1
                        : rawIdx;
                      const isDone =
                        st === "Requested" ||
                        ((Boolean(incident.ambulance?.assigned) || isAmbCompleted) && idx <= curIdx);
                      const isCurrent =
                        ((Boolean(incident.ambulance?.assigned) || isAmbCompleted) && idx === curIdx) ||
                        (!incident.ambulance?.assigned && !isAmbCompleted && idx === 0);
                      return (
                        <View
                          key={st}
                          style={[
                            styles.stagePill,
                            isDone ? styles.stagePillDone : styles.stagePillWait,
                            isCurrent && styles.stagePillCurrent
                          ]}
                        >
                          <Text style={[styles.stageDot, isDone && { color: "#166534" }]}>
                            {isDone ? "✓" : "•"}
                          </Text>
                          <Text style={[styles.stageTxt, isDone && { color: "#166534" }]}>
                            {st}
                          </Text>
                        </View>
                      );
                    })}
                  </View>
                </View>
              )}

              {activeTab === "audit" && (
                <View style={styles.card}>
                  <Text style={styles.cardTitle}>Server Audit Timeline</Text>
                  <Text style={styles.muted}>
                    Time-stamped handoff record (HH:MM:SS) for {incident.id}.
                  </Text>
                  <AuditTimeline incident={incident} />
                </View>
              )}
            </View>
          ) : viewingClosedAudit && lastClosedIncident ? (
            /* SCREEN E: POST-CLOSE AUDIT LOG */
            <View style={styles.card}>
              <View style={styles.rowBetween}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.cardTitle}>📋 Last Closed Audit Log</Text>
                  <Text style={styles.muted}>
                    Incident {lastClosedIncident.id} • Closed {formatHms(lastClosedIncident.closedAtMs)}
                  </Text>
                </View>
                <View style={[styles.badge, styles.badgeMuted]}>
                  <Text style={styles.badgeMutedTxt}>CLOSED</Text>
                </View>
              </View>
              <View style={styles.infoBanner}>
                <Text style={{ color: "#1e3a8a", fontSize: 12, fontWeight: "600" }}>
                  Privacy: {!lastClosedIncident.locationRedacted && hasValidCoords(lastClosedIncident.here)
                    ? `Coords: ${formatCoords(lastClosedIncident.here)}`
                    : "Live coordinates redacted after incident closure."}
                </Text>
              </View>
              <View style={{ marginTop: 10 }}>
                <AuditTimeline incident={lastClosedIncident} />
              </View>
              <TouchableOpacity
                style={[styles.btn, { marginTop: 12 }]}
                onPress={() => setViewingClosedAudit(false)}
                accessibilityRole="button"
                accessibilityLabel="Back to Incident Details"
              >
                <Text style={styles.btnTxt}>Back to Incident Details</Text>
              </TouchableOpacity>
            </View>
          ) : editing ? (
            /* SCREEN A: USER REGISTRATION */
            <View style={styles.card}>
              <Text style={styles.cardTitle}>👤 User Registration</Text>
              <Text style={styles.muted}>
                Register once for faster SOS alerts. Direct 112 / 108 calls above never wait for this form.
              </Text>

              <Text style={styles.fieldLbl}>Full Name *</Text>
              <TextInput
                style={styles.input}
                placeholder="Enter full name"
                value={draft.name}
                onChangeText={v => setDraft(d => ({ ...d, name: v }))}
                accessibilityLabel="Full name input"
              />

              <Text style={styles.fieldLbl}>Blood Group (Optional)</Text>
              <View style={styles.chipWrap}>
                {BLOOD_GROUPS.map(bg => (
                  <TouchableOpacity
                    key={bg.label}
                    style={[styles.chip, draft.blood === bg.value && styles.chipBlueOn]}
                    onPress={() => setDraft(d => ({ ...d, blood: bg.value }))}
                    accessibilityRole="button"
                    accessibilityState={{ selected: draft.blood === bg.value }}
                    accessibilityLabel={`Blood group ${bg.label}`}
                  >
                    <Text style={[styles.chipTxt, draft.blood === bg.value && styles.chipBlueTxt]}>
                      {bg.label}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              <Text style={styles.fieldLbl}>Emergency Contact Name *</Text>
              <TextInput
                style={styles.input}
                placeholder="Family member name"
                value={draft.fam}
                onChangeText={v => setDraft(d => ({ ...d, fam: v }))}
                accessibilityLabel="Emergency contact name input"
              />

              <Text style={styles.fieldLbl}>Relationship *</Text>
              <View style={styles.chipWrap}>
                {RELATIONSHIPS.map(r => (
                  <TouchableOpacity
                    key={r}
                    style={[styles.chip, draft.rel === r && styles.chipBlueOn]}
                    onPress={() => setDraft(d => ({ ...d, rel: r }))}
                    accessibilityRole="button"
                    accessibilityState={{ selected: draft.rel === r }}
                    accessibilityLabel={`Relationship ${r}`}
                  >
                    <Text style={[styles.chipTxt, draft.rel === r && styles.chipBlueTxt]}>{r}</Text>
                  </TouchableOpacity>
                ))}
              </View>

              <Text style={styles.fieldLbl}>Emergency Contact Mobile (10-digit Indian) *</Text>
              {profile?.maskedMob ? (
                <Text style={styles.tinyNote}>
                  Current saved contact: {profile.maskedMob}. Re-enter 10-digit mobile to save updates.
                </Text>
              ) : null}
              <View style={styles.row}>
                <TextInput
                  style={[styles.input, { flex: 1, marginBottom: 0 }]}
                  placeholder="e.g., 98XXXXXXXX (stored masked on server)"
                  keyboardType="phone-pad"
                  maxLength={10}
                  value={draft.mob}
                  onChangeText={v => {
                    setDraft(d => ({ ...d, mob: v.replace(/\D/g, "") }));
                    setOtpSent(false);
                    setOtpVerified(false);
                    setOtpCode("");
                    setDemoOtpHint("");
                  }}
                  accessibilityLabel="Primary emergency contact mobile number"
                />
                <TouchableOpacity
                  style={[styles.btn, otpVerified ? styles.btnOk : styles.btnOutline, { paddingHorizontal: 12, marginVertical: 0 }]}
                  onPress={sendProfileOtp}
                  disabled={otpSending || otpVerified}
                >
                  <Text style={otpVerified ? styles.btnTxt : styles.btnOutlineTxt}>
                    {otpVerified ? "Verified ✓" : otpSending ? "..." : otpSent ? "Resend" : "Send OTP"}
                  </Text>
                </TouchableOpacity>
              </View>
              {demoOtpHint ? <Text style={styles.tinyNote}>{demoOtpHint}</Text> : null}
              {otpSent && !otpVerified ? (
                <View style={[styles.row, { marginTop: 6 }]}>
                  <TextInput
                    style={[styles.input, { flex: 1, marginBottom: 0 }]}
                    placeholder="Enter 6-digit OTP"
                    keyboardType="number-pad"
                    maxLength={6}
                    value={otpCode}
                    onChangeText={v => setOtpCode(v.replace(/\D/g, ""))}
                    accessibilityLabel="OTP verification code input"
                  />
                  <TouchableOpacity
                    style={[styles.btn, { paddingHorizontal: 14, marginVertical: 0 }]}
                    onPress={verifyProfileOtp}
                    disabled={otpVerifying}
                  >
                    <Text style={styles.btnTxt}>{otpVerifying ? "..." : "Verify OTP"}</Text>
                  </TouchableOpacity>
                </View>
              ) : null}

              <Text style={styles.fieldLbl}>Alternate Contact Mobile (Optional)</Text>
              <TextInput
                style={styles.input}
                placeholder="Optional 10-digit alternate mobile"
                keyboardType="phone-pad"
                maxLength={10}
                value={draft.alt}
                onChangeText={v => setDraft(d => ({ ...d, alt: v.replace(/\D/g, "") }))}
                accessibilityLabel="Alternate emergency contact mobile number"
              />

              <View style={styles.switchRow}>
                <Switch
                  value={Boolean(draft.consent)}
                  onValueChange={v => setDraft(d => ({ ...d, consent: v }))}
                  accessibilityRole="switch"
                  accessibilityLabel="Share your location only during an active SOS"
                  accessibilityState={{ checked: Boolean(draft.consent) }}
                />
                <Text style={[styles.muted, { flex: 1, marginBottom: 0 }]}>
                  Share your location ONLY during an active SOS
                </Text>
              </View>

              <TouchableOpacity
                style={styles.btn}
                onPress={saveProfile}
                disabled={savingProfile}
                accessibilityRole="button"
                accessibilityLabel="Save emergency profile"
              >
                <Text style={styles.btnTxt}>{savingProfile ? "Saving..." : "Save Profile"}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.btn, styles.btnOutline]}
                onPress={fillSampleProfile}
                accessibilityRole="button"
                accessibilityLabel="Fill fictional sample profile for demo"
              >
                <Text style={styles.btnOutlineTxt}>Fill Sample Profile (Fictional Demo)</Text>
              </TouchableOpacity>
              {profile ? (
                <TouchableOpacity
                  style={[styles.btn, styles.btnOutline]}
                  onPress={() => setEditing(false)}
                  accessibilityRole="button"
                  accessibilityLabel="Cancel editing and return to incident details"
                >
                  <Text style={styles.btnOutlineTxt}>Cancel Edit</Text>
                </TouchableOpacity>
              ) : null}
              {lastClosedIncident ? (
                <TouchableOpacity
                  style={[styles.btn, styles.btnOutline]}
                  onPress={() => setViewingClosedAudit(true)}
                  accessibilityRole="button"
                  accessibilityLabel="View last closed incident audit log"
                >
                  <Text style={styles.btnOutlineTxt}>
                    📋 Last Closed Audit Log ({lastClosedIncident.id})
                  </Text>
                </TouchableOpacity>
              ) : null}
            </View>
          ) : countdown !== null ? (
            /* SCREEN B: 4-SECOND SOS COUNTDOWN */
            <View style={[styles.card, styles.countdownCard]} accessibilityLiveRegion="assertive">
              <Text style={{ fontSize: 46, textAlign: "center" }}>⚠️</Text>
              <Text style={styles.countdownTxt}>Sending SOS in {countdown}s</Text>
              <Text style={[styles.muted, { textAlign: "center", marginBottom: 14 }]}>
                Tap below if triggered by mistake. Use 112 / 108 above for immediate voice dispatch.
              </Text>
              <TouchableOpacity
                style={[styles.btn, styles.btnGrey, { width: "100%" }]}
                onPress={cancelFalseAlarm}
                accessibilityRole="button"
                accessibilityLabel="Cancel false alarm countdown"
              >
                <Text style={styles.btnTxt}>Cancel False Alarm</Text>
              </TouchableOpacity>
              <View style={[styles.row, { marginTop: 12, width: "100%" }]}>
                <TouchableOpacity
                  style={[styles.btn, styles.btnRed, { flex: 1 }]}
                  onPress={() => dialNumber("112")}
                  accessibilityRole="button"
                  accessibilityLabel="Call 112 now"
                >
                  <Text style={styles.btnTxt}>📞 Call 112</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.btn, { flex: 1 }]}
                  onPress={() => dialNumber("108")}
                  accessibilityRole="button"
                  accessibilityLabel="Call 108 now"
                >
                  <Text style={styles.btnTxt}>🚑 Call 108</Text>
                </TouchableOpacity>
              </View>
            </View>
          ) : (
            /* SCREEN 3: INCIDENT DETAILS & EXPLAINABLE TRIAGE */
            <View style={styles.card}>
              <View style={styles.rowBetween}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.cardTitle}>🛡️ Incident Details</Text>
                  <Text style={styles.muted}>
                    {profile?.name} • Contact: {profile?.maskedMob || "****"}
                  </Text>
                </View>
                <TouchableOpacity
                  onPress={() => {
                    setDraft({
                      name: profile?.name || "",
                      blood: profile?.blood || "",
                      fam: profile?.fam || "",
                      rel: profile?.rel || "Father",
                      mob: "",
                      alt: "",
                      consent: Boolean(profile?.consent)
                    });
                    setEditing(true);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="Edit emergency profile"
                >
                  <Text style={{ color: "#1d63dc", fontWeight: "700", fontSize: 13.5 }}>Edit</Text>
                </TouchableOpacity>
              </View>

              {nearbyActiveId ? (
                <View style={styles.infoBanner}>
                  <Text style={{ color: "#1e3a8a", fontSize: 12, fontWeight: "700" }}>
                    Active incident {nearbyActiveId} is open on the coordination desk.
                  </Text>
                  <TouchableOpacity
                    onPress={() => {
                      setActiveIncidentId(nearbyActiveId);
                      AsyncStorage.setItem(STORAGE_KEYS.ACTIVE_INCIDENT_ID, nearbyActiveId).catch(() => {});
                      setActiveTab("status");
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={`Track active incident ${nearbyActiveId}`}
                  >
                    <Text style={{ color: "#1d63dc", fontWeight: "700", fontSize: 12, marginTop: 4 }}>
                      Track {nearbyActiveId} on this phone →
                    </Text>
                  </TouchableOpacity>
                </View>
              ) : null}

              <Text style={styles.fieldLbl}>Who is reporting?</Text>
              <View style={styles.typeGrid}>
                {[
                  { id: "self", icon: "🚑", label: "Accident\n(Victim)" },
                  { id: "other", icon: "👥", label: "Witness\n(Bystander)" },
                  { id: "others", icon: "👤", label: "Others\n(Witness)" }
                ].map(item => (
                  <TouchableOpacity
                    key={item.id}
                    style={[styles.typeCard, who === item.id && styles.typeCardOn]}
                    onPress={() => setWho(item.id)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: who === item.id }}
                    accessibilityLabel={`Reporter type ${item.label.replace("\n", " ")}`}
                  >
                    <Text style={{ fontSize: 20, marginBottom: 4 }}>{item.icon}</Text>
                    <Text
                      style={[
                        styles.typeCardTxt,
                        who === item.id && { color: "#1d63dc" }
                      ]}
                    >
                      {item.label}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              <Text style={styles.fieldLbl}>Location (Only Shared During Active SOS)</Text>
              <Text style={styles.muted}>📍 {manualLandmark ? `${manualLandmark} • ` : ""}{gpsText}</Text>
              <TouchableOpacity
                style={styles.btn}
                onPress={() => requestForegroundGps({ silentIfDenied: false })}
                disabled={gpsLoading}
                accessibilityRole="button"
                accessibilityLabel="Use current phone GPS location"
              >
                <Text style={styles.btnTxt}>
                  {gpsLoading ? "Checking GPS..." : "➤ Use Current Location"}
                </Text>
              </TouchableOpacity>

              <TextInput
                style={styles.input}
                placeholder="Manual landmark (optional, recommended if no GPS)"
                value={manualLandmark}
                onChangeText={setManualLandmark}
                accessibilityLabel="Manual landmark input"
              />

              <Text style={styles.fieldLbl}>Road Type</Text>
              <View style={styles.row}>
                {[
                  { id: "highway", label: "Highway (NH / SH)" },
                  { id: "rural", label: "Rural / Town Road" }
                ].map(rt => (
                  <TouchableOpacity
                    key={rt.id}
                    style={[
                      styles.chip,
                      roadType === rt.id && styles.chipBlueOn,
                      { flex: 1, alignItems: "center", paddingVertical: 8 }
                    ]}
                    onPress={() => setRoadType(rt.id)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: roadType === rt.id }}
                    accessibilityLabel={`Road type ${rt.label}`}
                  >
                    <Text style={[styles.chipTxt, roadType === rt.id && styles.chipBlueTxt]}>
                      {rt.label}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              <Text style={styles.fieldLbl}>Quick-Tap Triage Cues (Optional)</Text>
              <View style={styles.chipWrap}>
                {TRIAGE_CHIPS.map(chip => {
                  const selected = Boolean(flags[chip.key]);
                  return (
                    <TouchableOpacity
                      key={chip.key}
                      style={[styles.chip, selected && styles.chipRedOn]}
                      onPress={() => setFlags(f => ({ ...f, [chip.key]: !f[chip.key] }))}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: selected }}
                      accessibilityLabel={chip.label}
                    >
                      <Text style={[styles.chipTxt, selected && styles.chipRedTxt]}>
                        {selected ? "✓ " : ""}{chip.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              <Text style={styles.fieldLbl}>Affected Persons (Optional)</Text>
              <TextInput
                style={styles.input}
                placeholder="unknown (default) or count e.g. 2"
                value={affectedPersons}
                onChangeText={setAffectedPersons}
                accessibilityLabel="Number of affected persons"
              />

              <Text style={styles.fieldLbl}>Short Note / Dictated Text (Optional)</Text>
              <TextInput
                style={[styles.input, { minHeight: 58, textAlignVertical: "top" }]}
                multiline
                placeholder="e.g., Bike crash near crossing, rider unresponsive..."
                value={note}
                onChangeText={setNote}
                accessibilityLabel="Additional emergency note"
              />
              <Text style={styles.tinyNote}>
                Tip: Tap the mic icon on your phone keyboard for voice dictation (Expo Go does not include built-in speech-to-text).
              </Text>

              {/* Live Explainable Triage Card */}
              <View style={styles.triageBox} accessibilityLiveRegion="polite">
                <View style={styles.rowBetween}>
                  <Text style={styles.triageBoxTitle}>
                    Live Triage Preview ({liveTriage.severityScore}/100)
                  </Text>
                  {(() => {
                    const sev = severityStyle(liveTriage.severity);
                    return (
                      <View style={[styles.badge, sev.box]}>
                        <Text style={[styles.badgeTxt, sev.txt]}>{liveTriage.severity}</Text>
                      </View>
                    );
                  })()}
                </View>
                <Text style={styles.triageMeta}>
                  Level-{liveTriage.requiredLevel} Trauma Filter • {liveTriage.vehicleType}
                </Text>
                {(liveTriage.reasons || []).map((r, i) => (
                  <Text key={i} style={styles.triageReason}>• {r}</Text>
                ))}
              </View>

              {/* Collapsible Demo Simulation Options */}
              <TouchableOpacity
                style={styles.demoAccordionBtn}
                onPress={() => setShowDemoOptions(s => !s)}
                accessibilityRole="button"
                accessibilityState={{ expanded: showDemoOptions }}
                accessibilityLabel="Toggle demo simulation options"
              >
                <Text style={styles.demoAccordionTxt}>
                  {showDemoOptions ? "▾" : "▸"} Demo Simulation Options
                </Text>
              </TouchableOpacity>

              {showDemoOptions && (
                <View style={styles.demoPanel}>
                  <View style={styles.switchRow}>
                    <Switch
                      value={forceNoReplyFirst}
                      onValueChange={setForceNoReplyFirst}
                      accessibilityRole="switch"
                      accessibilityLabel="Simulate hospital number one timeout"
                    />
                    <Text style={[styles.muted, { flex: 1, marginBottom: 0 }]}>
                      Simulate Hospital #1 timeout (auto-escalate)
                    </Text>
                  </View>
                  <View style={styles.switchRow}>
                    <Switch
                      value={forceSmsFail}
                      onValueChange={setForceSmsFail}
                      accessibilityRole="switch"
                      accessibilityLabel="Simulate family SMS failure"
                    />
                    <Text style={[styles.muted, { flex: 1, marginBottom: 0 }]}>
                      Simulate family SMS failure (voice fallback)
                    </Text>
                  </View>
                  <View style={styles.switchRow}>
                    <Switch
                      value={autoSmsCompose}
                      onValueChange={setAutoSmsCompose}
                      accessibilityRole="switch"
                      accessibilityLabel="Auto open native SMS composer after SOS"
                    />
                    <Text style={[styles.muted, { flex: 1, marginBottom: 0 }]}>
                      Opt-in: Auto-open native SMS app after SOS ({profile?.maskedMob || "masked"})
                    </Text>
                  </View>

                  <Text style={[styles.fieldLbl, { marginTop: 8 }]}>
                    Optional Demo Corridor Presets (Explicit Fictional Coords)
                  </Text>
                  <View style={styles.chipWrap}>
                    {Object.values(SCENARIO_PRESETS || {}).map(preset => (
                      <TouchableOpacity
                        key={preset.id}
                        style={[
                          styles.chip,
                          demoPresetLabel === preset.label && styles.chipBlueOn
                        ]}
                        onPress={() => applyDemoPreset(preset.id)}
                        accessibilityRole="button"
                        accessibilityLabel={`Load demo preset ${preset.label}`}
                      >
                        <Text
                          style={[
                            styles.chipTxt,
                            demoPresetLabel === preset.label && styles.chipBlueTxt
                          ]}
                        >
                          {preset.label}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                  {demoPresetLabel ? (
                    <TouchableOpacity onPress={clearDemoPreset} accessibilityRole="button">
                      <Text style={{ color: "#991b1b", fontSize: 12, fontWeight: "700", marginTop: 4 }}>
                        Clear demo preset coordinates
                      </Text>
                    </TouchableOpacity>
                  ) : null}
                </View>
              )}

              <TouchableOpacity
                style={[styles.btn, styles.btnRed, { paddingVertical: 15, marginTop: 8 }]}
                onPress={startSosCountdown}
                disabled={submittingSos}
                accessibilityRole="button"
                accessibilityLabel="Submit incident with 4 second SOS countdown"
              >
                <Text style={[styles.btnTxt, { fontSize: 16 }]}>
                  {submittingSos ? "Submitting..." : "➤ Submit Incident (4s SOS)"}
                </Text>
              </TouchableOpacity>

              {lastClosedIncident ? (
                <TouchableOpacity
                  style={[styles.btn, styles.btnOutline]}
                  onPress={() => setViewingClosedAudit(true)}
                  accessibilityRole="button"
                  accessibilityLabel="View last closed incident audit log"
                >
                  <Text style={styles.btnOutlineTxt}>
                    📋 Last Closed Audit Log ({lastClosedIncident.id})
                  </Text>
                </TouchableOpacity>
              ) : null}
            </View>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <GoldenGapApp />
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: "#0b254d" },
  header: {
    backgroundColor: "#0b254d",
    paddingHorizontal: 14,
    paddingVertical: 10,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center"
  },
  headerBrand: { flexDirection: "row", alignItems: "center", gap: 9 },
  logoShield: {
    width: 32,
    height: 32,
    borderRadius: 9,
    backgroundColor: "rgba(255,255,255,0.16)",
    alignItems: "center",
    justifyContent: "center"
  },
  title: { color: "#fff", fontSize: 18, fontWeight: "800" },
  subtitle: { color: "#cbd5e1", fontSize: 12 },
  sosBadge: {
    backgroundColor: "#dc2626",
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999
  },
  sosBadgeTxt: { color: "#fff", fontSize: 11, fontWeight: "800" },
  connPill: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999 },
  connOk: { backgroundColor: "#15803d" },
  connErr: { backgroundColor: "#991b1b" },
  connText: { color: "#fff", fontSize: 12, fontWeight: "700" },
  serverBar: {
    backgroundColor: "#e2e8f0",
    padding: 10,
    borderBottomWidth: 1,
    borderColor: "#cbd5e1"
  },
  simBanner: {
    backgroundColor: "#fef3c7",
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderBottomWidth: 1,
    borderColor: "#fcd34d"
  },
  simText: { color: "#78350f", fontSize: 12, textAlign: "center", fontWeight: "600" },
  emergencyBar: {
    flexDirection: "row",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: "#f8fafc",
    borderBottomWidth: 1,
    borderColor: "#dce3ed"
  },
  emBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center"
  },
  emBtn112: { backgroundColor: "#dc2626" },
  emBtn108: { backgroundColor: "#1d63dc" },
  emBtnTxt: { color: "#fff", fontSize: 14, fontWeight: "800" },
  offlineBanner: {
    backgroundColor: "#fee2e2",
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderColor: "#fca5a5"
  },
  offlineBannerTxt: { color: "#991b1b", fontSize: 12, fontWeight: "600", textAlign: "center" },
  scroll: {
    padding: 12,
    paddingBottom: 32,
    backgroundColor: "#eef2f7",
    flexGrow: 1
  },
  card: {
    backgroundColor: "#fff",
    borderRadius: 14,
    padding: 14,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: "#dce3ed"
  },
  subCard: {
    backgroundColor: "#f8fafc",
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: "#dce3ed",
    marginVertical: 8
  },
  cardTitle: { fontSize: 16.5, fontWeight: "700", color: "#0b254d", marginBottom: 2 },
  fieldLbl: { fontSize: 12.5, fontWeight: "700", color: "#0b254d", marginTop: 8, marginBottom: 4 },
  smallLabel: { fontSize: 12, fontWeight: "700", color: "#334155", marginBottom: 4 },
  muted: { fontSize: 12.5, color: "#475569", marginBottom: 6, lineHeight: 17 },
  tinyNote: { fontSize: 12, color: "#64748b", marginTop: 2, marginBottom: 6, lineHeight: 16 },
  errTxt: { fontSize: 12, color: "#991b1b", fontWeight: "700", marginBottom: 4 },
  warnMiniTxt: { fontSize: 12, color: "#92400e", marginBottom: 4 },
  input: {
    backgroundColor: "#f8fafc",
    borderWidth: 1,
    borderColor: "#cbd5e1",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: "#0f172a",
    marginBottom: 6
  },
  row: { flexDirection: "row", gap: 8, marginVertical: 4 },
  rowBetween: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 6
  },
  btn: {
    backgroundColor: "#1d63dc",
    paddingVertical: 11,
    paddingHorizontal: 12,
    borderRadius: 10,
    alignItems: "center",
    marginVertical: 4
  },
  btnRed: { backgroundColor: "#dc2626" },
  btnOk: { backgroundColor: "#15803d" },
  btnOutline: { backgroundColor: "#fff", borderWidth: 1, borderColor: "#cbd5e1" },
  btnGrey: { backgroundColor: "#475569" },
  btnTxt: { color: "#fff", fontWeight: "700", fontSize: 14 },
  btnOutlineTxt: { color: "#0b254d", fontWeight: "700", fontSize: 13.5 },
  countdownCard: {
    backgroundColor: "#fff5f5",
    borderColor: "#fecaca",
    alignItems: "center",
    paddingVertical: 24
  },
  countdownTxt: {
    color: "#dc2626",
    fontSize: 25,
    fontWeight: "800",
    textAlign: "center",
    marginVertical: 8
  },
  switchRow: { flexDirection: "row", alignItems: "center", gap: 10, marginVertical: 6 },
  chipWrap: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginVertical: 4 },
  chip: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "#cbd5e1",
    backgroundColor: "#f8fafc"
  },
  chipBlueOn: { backgroundColor: "#1d63dc", borderColor: "#1d63dc" },
  chipRedOn: { backgroundColor: "#dc2626", borderColor: "#dc2626" },
  chipTxt: { fontSize: 12.5, color: "#334155", fontWeight: "600" },
  chipBlueTxt: { color: "#fff" },
  chipRedTxt: { color: "#fff" },
  typeGrid: { flexDirection: "row", gap: 8, marginVertical: 6 },
  typeCard: {
    flex: 1,
    borderWidth: 1,
    borderColor: "#cbd5e1",
    backgroundColor: "#f8fafc",
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 4,
    alignItems: "center"
  },
  typeCardOn: { backgroundColor: "#eff6ff", borderColor: "#1d63dc", borderWidth: 1.5 },
  typeCardTxt: { fontSize: 12, fontWeight: "700", color: "#0b254d", textAlign: "center" },
  navTab: {
    backgroundColor: "#fff",
    borderWidth: 1,
    borderColor: "#cbd5e1",
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 8,
    marginRight: 6
  },
  navTabOn: { backgroundColor: "#0b254d", borderColor: "#0b254d" },
  navTabTxt: { fontSize: 12.5, fontWeight: "700", color: "#334155" },
  navTabTxtOn: { color: "#fff" },
  badge: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 999, borderWidth: 1 },
  badgeCrit: { backgroundColor: "#fee2e2", borderColor: "#fca5a5" },
  badgeCritTxt: { color: "#991b1b" },
  badgeUrg: { backgroundColor: "#fef3c7", borderColor: "#fcd34d" },
  badgeUrgTxt: { color: "#92400e" },
  badgeStd: { backgroundColor: "#dbeafe", borderColor: "#93c5fd" },
  badgeStdTxt: { color: "#1e40af" },
  badgeOk: { backgroundColor: "#dcfce7", borderColor: "#86efac" },
  badgeOkTxt: { color: "#166534" },
  badgeMuted: { backgroundColor: "#f1f5f9", borderColor: "#cbd5e1" },
  badgeMutedTxt: { fontSize: 11, fontWeight: "700", color: "#475569" },
  badgeTxt: { fontSize: 11, fontWeight: "800" },
  statusMetaRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 6,
    marginBottom: 6
  },
  statusHeadline: { fontWeight: "700", fontSize: 13.5 },
  escBadge: {
    backgroundColor: "#fef3c7",
    borderColor: "#fcd34d",
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999
  },
  escBadgeTxt: { color: "#92400e", fontSize: 11, fontWeight: "800" },
  slaBar: {
    backgroundColor: "#eff6ff",
    borderColor: "#93c5fd",
    borderWidth: 1,
    borderRadius: 8,
    padding: 8,
    marginBottom: 8
  },
  slaBarTxt: { color: "#1e3a8a", fontSize: 12, fontWeight: "700" },
  exhaustedBanner: {
    backgroundColor: "#fee2e2",
    borderColor: "#dc2626",
    borderWidth: 1.5,
    borderRadius: 12,
    padding: 12,
    marginBottom: 10
  },
  exhaustedTitle: { color: "#991b1b", fontSize: 14, fontWeight: "800", marginBottom: 4 },
  exhaustedSub: { color: "#7f1d1d", fontSize: 12.5, lineHeight: 17 },
  dotStepper: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginVertical: 10,
    paddingHorizontal: 2
  },
  dotCol: { flex: 1, alignItems: "center" },
  dotCircle: {
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 4
  },
  dotDone: { backgroundColor: "#16a34a" },
  dotWait: { backgroundColor: "#e2e8f0" },
  dotLbl: { fontSize: 11, fontWeight: "700", color: "#0b254d", textAlign: "center" },
  dotTime: { fontSize: 10.5, color: "#64748b", marginTop: 1 },
  triageBox: {
    backgroundColor: "#f8fafc",
    borderWidth: 1,
    borderColor: "#cbd5e1",
    borderRadius: 10,
    padding: 10,
    marginVertical: 8
  },
  triageBoxTitle: { fontSize: 12.5, fontWeight: "800", color: "#0b254d", marginBottom: 3 },
  triageMeta: { fontSize: 12, fontWeight: "600", color: "#1e40af", marginBottom: 4 },
  triageReason: { fontSize: 12, color: "#334155", lineHeight: 17 },
  demoAccordionBtn: {
    backgroundColor: "#f1f5f9",
    borderWidth: 1,
    borderColor: "#cbd5e1",
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 12,
    marginTop: 6
  },
  demoAccordionTxt: { fontSize: 13, fontWeight: "700", color: "#334155" },
  demoPanel: {
    backgroundColor: "#f8fafc",
    borderWidth: 1,
    borderColor: "#cbd5e1",
    borderRadius: 10,
    padding: 10,
    marginTop: 6
  },
  demoTag: {
    backgroundColor: "#fef3c7",
    borderColor: "#fcd34d",
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2
  },
  demoTagTxt: { color: "#92400e", fontSize: 10.5, fontWeight: "800" },
  demoInline: { fontSize: 11, fontWeight: "600", color: "#92400e" },
  hospBanner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: "#f8fafc",
    borderWidth: 1,
    borderColor: "#dce3ed",
    borderRadius: 10,
    padding: 10,
    marginVertical: 8
  },
  hospBannerTitle: { fontSize: 13.5, fontWeight: "700", color: "#0b254d" },
  mapBox: {
    borderRadius: 10,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: "#cbd5e1",
    marginTop: 6,
    backgroundColor: "#fff"
  },
  mapPlaceholder: {
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#cbd5e1",
    backgroundColor: "#f8fafc",
    padding: 14,
    marginTop: 6,
    alignItems: "center"
  },
  mapPlaceholderTitle: { fontSize: 13, fontWeight: "700", color: "#0b254d", marginBottom: 4 },
  mapPlaceholderTxt: { fontSize: 12, color: "#475569", textAlign: "center", lineHeight: 17 },
  mapCaption: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    backgroundColor: "#f8fafc",
    borderTopWidth: 1,
    borderColor: "#e2e8f0"
  },
  mapHospLabel: { fontSize: 12, fontWeight: "700", color: "#0b254d", marginBottom: 4 },
  mapLegend: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  legendItem: { flexDirection: "row", alignItems: "center", gap: 4 },
  legendDot: { width: 8, height: 8, borderRadius: 4 },
  legendTxt: { fontSize: 11, color: "#475569", fontWeight: "600" },
  smsBox: {
    backgroundColor: "#f1f5f9",
    borderWidth: 1,
    borderColor: "#dce3ed",
    borderRadius: 10,
    padding: 10,
    marginVertical: 8
  },
  smsBodyTxt: { fontSize: 13, color: "#0f172a", lineHeight: 19 },
  audioFeedback: { fontSize: 12, color: "#1d63dc", fontWeight: "700", marginVertical: 4 },
  statusAlertBanner: { borderRadius: 10, borderWidth: 1, padding: 10, marginVertical: 6 },
  errBanner: { backgroundColor: "#fee2e2", borderColor: "#fca5a5" },
  okBanner: { backgroundColor: "#dcfce7", borderColor: "#86efac" },
  infoBanner: {
    backgroundColor: "#eff6ff",
    borderWidth: 1,
    borderColor: "#bfdbfe",
    borderRadius: 8,
    padding: 9,
    marginTop: 8
  },
  errSubTxt: { color: "#991b1b", fontSize: 12, marginTop: 2, fontWeight: "600" },
  metaSubTxt: { color: "#334155", fontSize: 12, marginTop: 3 },
  hospRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderColor: "#e2e8f0",
    gap: 8
  },
  hospRowActive: {
    backgroundColor: "#f0fdf4",
    paddingHorizontal: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#86efac"
  },
  hospName: { fontSize: 13.5, fontWeight: "700", color: "#0b254d", marginBottom: 2 },
  hospMeta: { fontSize: 12, color: "#334155", marginBottom: 2 },
  excludedSection: {
    marginTop: 12,
    paddingTop: 10,
    borderTopWidth: 1,
    borderColor: "#cbd5e1"
  },
  excludedHeader: { fontSize: 13, fontWeight: "700", color: "#475569", marginBottom: 6 },
  excludedRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 7,
    borderBottomWidth: 1,
    borderColor: "#e2e8f0",
    gap: 8
  },
  excludedName: { fontSize: 13, fontWeight: "600", color: "#334155" },
  stageGrid: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 6 },
  stagePill: {
    width: "48%",
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderWidth: 1,
    borderRadius: 8,
    paddingVertical: 8,
    paddingHorizontal: 10
  },
  stagePillDone: { backgroundColor: "#dcfce7", borderColor: "#86efac" },
  stagePillWait: { backgroundColor: "#f8fafc", borderColor: "#cbd5e1" },
  stagePillCurrent: { borderColor: "#1d63dc", borderWidth: 1.5 },
  stageDot: { fontSize: 13, fontWeight: "800", color: "#64748b" },
  stageTxt: { fontSize: 12.5, fontWeight: "700", color: "#334155" },
  auditRow: { paddingVertical: 8, borderBottomWidth: 1, borderColor: "#e2e8f0" },
  auditStep: { fontSize: 12, fontWeight: "700", color: "#0b254d", flex: 1, paddingRight: 6 },
  auditStatusPill: {
    backgroundColor: "#e2e8f0",
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6
  },
  auditStatusTxt: { fontSize: 10.5, fontWeight: "700", color: "#334155" }
});
