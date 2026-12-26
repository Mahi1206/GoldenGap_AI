import React, { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { PhoneCall } from "lucide-react";
import {
  SAMPLE_FICTIONAL_PROFILE,
  CORRIDOR_HOSPITALS,
  SCENARIO_PRESETS,
  AMBULANCE_STATUSES,
  analyzeIncident,
  km
} from "../../logic.js";
import UserApp from "./components/UserApp.jsx";
import HospitalDesk from "./components/HospitalDesk.jsx";

const ACTIVE_INC_KEY = "gg_active_incident_id";
const LAST_CLOSED_KEY = "gg_last_closed_incident";
const PROFILE_KEY = "gg_profile";
const COORD_KEY_SESSION = "gg_coordinator_key";

const DEMO_STEP_LABELS = [
  "Load fictional demo profile & register consent",
  "Load NH-48 Anand Bypass preset (DEMO)",
  "Trigger Witness SOS",
  "4s false-alarm countdown elapsed",
  "Create incident & explainable triage",
  "Exclude non-trauma clinics & rank trauma hospitals",
  "Notify Hospital #1 & queue family SMS",
  "Wait for Hospital #1 SLA timeout",
  "Auto-escalate to Hospital #2",
  "Coordinator explicit Acknowledge & Assign",
  "Simulated ambulance dispatched (En route)",
  "Simulate family SMS failure & voice fallback",
  "Wait for simulated ambulance to reach Arrived",
  "Close incident & preserve audit timeline"
];

function makeInitialDemoSteps() {
  return DEMO_STEP_LABELS.map((label, idx) => ({ num: idx + 1, label, state: "pending" }));
}

function redactStoredProfile(raw) {
  if (!raw || typeof raw !== "object") return null;
  if (!raw.name || !raw.fam) return null;
  // Strip any legacy raw phone fields so they never persist in state/localStorage
  const { mob: _m, alt: _a, ...rest } = raw;
  return {
    id: rest.id || null,
    name: String(rest.name || "").trim(),
    blood: String(rest.blood || "").trim(),
    fam: String(rest.fam || "").trim(),
    rel: String(rest.rel || "").trim(),
    consent: Boolean(rest.consent),
    consentAtMs: rest.consentAtMs || null,
    maskedMob: rest.maskedMob || "****",
    maskedAlt: rest.maskedAlt || ""
  };
}

function normalizeWho(who) {
  return who === "other" || who === "others" ? "other" : "self";
}

function getRouteKind(pathname) {
  if (pathname === "/" || pathname === "") return "user";
  if (
    pathname === "/hospital" ||
    pathname.startsWith("/hospital/") ||
    pathname === "/desk" ||
    pathname.startsWith("/desk/")
  ) {
    return "hospital";
  }
  return "not_found";
}

export default function App() {
  const [pathname, setPathname] = useState(() =>
    typeof window !== "undefined" ? window.location.pathname : "/"
  );
  const routeKind = getRouteKind(pathname);

  const navigate = useCallback(to => {
    if (typeof window === "undefined") return;
    if (window.location.pathname !== to) {
      window.history.pushState({}, "", to);
      setPathname(to);
    }
  }, []);

  useEffect(() => {
    const onPop = () => setPathname(window.location.pathname);
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const [coordinatorKey, setCoordinatorKey] = useState(() => {
    try {
      return sessionStorage.getItem(COORD_KEY_SESSION) || "";
    } catch {
      return "";
    }
  });
  const coordKeyRef = useRef(coordinatorKey);
  coordKeyRef.current = coordinatorKey;

  const [hospitals, setHospitals] = useState(CORRIDOR_HOSPITALS);
  const [excludedHospitals, setExcludedHospitals] = useState(() =>
    CORRIDOR_HOSPITALS.filter(h => !h.trauma).map(h => ({
      ...h,
      excludedReason: "Excluded — Non-trauma primary clinic"
    }))
  );
  const [presets, setPresets] = useState(SCENARIO_PRESETS);
  const [ambulanceStatuses, setAmbulanceStatuses] = useState(AMBULANCE_STATUSES);
  const [sampleProfile, setSampleProfile] = useState(() => redactStoredProfile(SAMPLE_FICTIONAL_PROFILE));
  const [sseConnected, setSseConnected] = useState(false);

  const [deskIncident, setDeskIncident] = useState(null);
  const [userIncident, setUserIncident] = useState(null);
  const [lastClosedIncident, setLastClosedIncident] = useState(() => {
    try {
      const parsed = JSON.parse(sessionStorage.getItem(LAST_CLOSED_KEY) || "null");
      return parsed && parsed.overallStatus === "CLOSED" ? parsed : null;
    } catch {
      return null;
    }
  });
  const [activeIncidentId, setActiveIncidentId] = useState(() => {
    try {
      return sessionStorage.getItem(ACTIVE_INC_KEY) || "";
    } catch {
      return "";
    }
  });
  const activeIncIdRef = useRef(activeIncidentId);
  activeIncIdRef.current = activeIncidentId;

  const [ambProgress, setAmbProgress] = useState(0);
  const [slaRemainingSec, setSlaRemainingSec] = useState(0);
  const [ambProgressById, setAmbProgressById] = useState({});
  const [slaById, setSlaById] = useState({});
  const [metrics, setMetrics] = useState(null);
  const [health, setHealth] = useState(null);
  const [dashboard, setDashboard] = useState({
    totalIncidents: 0,
    activeSos: 0,
    pendingAcks: 0,
    ambulancesAssigned: 0,
    closedIncidents: 0,
    cancelledFalseAlarms: 0,
    incidents: [],
    cancellations: []
  });

  const [errorMsg, setErrorMsg] = useState("");
  const [noticeMsg, setNoticeMsg] = useState("");

  const [demoRunning, setDemoRunning] = useState(false);
  const [demoMode, setDemoMode] = useState("guided");
  const [demoSteps, setDemoSteps] = useState([]);
  const [demoStepText, setDemoStepText] = useState("");
  const demoCancelRef = useRef(false);
  const demoTimersRef = useRef([]);
  const latestIncRef = useRef(null);
  latestIncRef.current = deskIncident;

  const [profile, setProfile] = useState(() => {
    try {
      const raw = JSON.parse(localStorage.getItem(PROFILE_KEY) || "null");
      const clean = redactStoredProfile(raw);
      // Immediately overwrite any legacy localStorage record that contained raw phone digits
      if (raw && (raw.mob || raw.alt)) {
        if (clean) localStorage.setItem(PROFILE_KEY, JSON.stringify(clean));
        else localStorage.removeItem(PROFILE_KEY);
      }
      return clean;
    } catch {
      return null;
    }
  });

  const [formState, setFormState] = useState({
    here: null,
    gpsReal: false,
    presetLabel: "",
    gpsStatusText: "No GPS yet — tap 'Use Current Location' or enter a manual landmark",
    manualLandmark: "",
    roadType: "highway",
    who: "self",
    affectedPersons: "unknown",
    flags: { unconscious: false, bleeding: false, trapped: false, multiVictim: false, helmetless: false },
    note: "",
    forceNoReplyFirst: false,
    forceSmsFail: false
  });

  const liveTriage = useMemo(
    () => analyzeIncident({ flags: formState.flags, note: formState.note, roadType: formState.roadType }),
    [formState.flags, formState.note, formState.roadType]
  );

  const nearbyCandidate = useMemo(() => {
    if (!formState.gpsReal || !formState.here) return null;
    const list = Array.isArray(dashboard?.incidents) ? dashboard.incidents : [];
    const now = Date.now();
    return list.find(inc => {
      if (!inc || inc.overallStatus === "CLOSED" || inc.overallStatus === "AMBULANCE_ARRIVED" || inc.overallStatus === "COMPLETED") return false;
      if (!inc.gpsReal || !inc.here || typeof inc.here.lat !== "number" || typeof inc.here.lon !== "number") return false;
      const age = now - (inc.createdAtMs || 0);
      if (age < 0 || age > 180 * 1000) return false;
      return km(inc.here, formState.here) <= 0.15;
    }) || null;
  }, [dashboard?.incidents, formState.gpsReal, formState.here]);

  const apiFetch = useCallback(async (url, options = {}, { auth = false, silent = false } = {}) => {
    const headers = { ...(options.headers || {}) };
    if (options.body && !headers["Content-Type"]) {
      headers["Content-Type"] = "application/json";
    }
    if (auth && coordKeyRef.current) {
      headers["Authorization"] = `Bearer ${coordKeyRef.current}`;
      headers["X-API-Key"] = coordKeyRef.current;
    }
    let res;
    try {
      res = await fetch(url, { ...options, headers });
    } catch (netErr) {
      const msg = `Network error contacting server (${netErr.message || "offline"}).`;
      if (!silent) setErrorMsg(msg);
      throw new Error(msg);
    }
    let data = null;
    const text = await res.text();
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = { raw: text };
      }
    }
    if (!res.ok) {
      const msg = data?.error || data?.message || `HTTP ${res.status} error from ${url}`;
      if (!silent) setErrorMsg(msg);
      const err = new Error(msg);
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }, []);

  const persistActiveId = useCallback(id => {
    setActiveIncidentId(id || "");
    activeIncIdRef.current = id || "";
    try {
      if (id) sessionStorage.setItem(ACTIVE_INC_KEY, id);
      else sessionStorage.removeItem(ACTIVE_INC_KEY);
    } catch {}
  }, []);

  const persistLastClosed = useCallback(inc => {
    if (!inc || inc.overallStatus !== "CLOSED") return;
    setLastClosedIncident(inc);
    try {
      sessionStorage.setItem(LAST_CLOSED_KEY, JSON.stringify(inc));
    } catch {}
  }, []);

  const applyServerIncidentUpdate = useCallback((inc, prog, sla, progMap, slaMap, dashboardList = null) => {
    if (progMap && typeof progMap === "object") setAmbProgressById(prev => ({ ...prev, ...progMap }));
    if (slaMap && typeof slaMap === "object") setSlaById(prev => ({ ...prev, ...slaMap }));
    if (inc?.id && typeof prog === "number") {
      setAmbProgressById(prev => ({ ...prev, [inc.id]: prog }));
    }
    if (inc?.id && typeof sla === "number") {
      setSlaById(prev => ({ ...prev, [inc.id]: sla }));
    }
    if (typeof prog === "number") setAmbProgress(prog);
    if (typeof sla === "number") setSlaRemainingSec(sla);

    if (inc !== undefined) {
      setDeskIncident(inc || null);
    }

    const myId = activeIncIdRef.current;
    if (myId) {
      const matched = (inc && inc.id === myId)
        ? inc
        : (Array.isArray(dashboardList) ? dashboardList.find(x => x.id === myId) : null);
      if (matched) {
        setUserIncident(matched);
        if (matched.overallStatus === "CLOSED") {
          persistLastClosed(matched);
          persistActiveId("");
        }
      }
    }
  }, [persistActiveId, persistLastClosed]);

  const refreshHealth = useCallback(async () => {
    try {
      const h = await apiFetch("/api/health", {}, { silent: true });
      setHealth(h);
    } catch (e) {
      setHealth({ ok: false, error: e.message });
    }
  }, [apiFetch]);

  const refreshMetrics = useCallback(async () => {
    try {
      const m = await apiFetch("/api/metrics", {}, { auth: true });
      setMetrics(m);
    } catch {}
  }, [apiFetch]);

  const refreshBootstrapAndCurrent = useCallback(async () => {
    try {
      const data = await apiFetch("/api/bootstrap", {}, { auth: true, silent: true });
      if (Array.isArray(data.hospitals)) setHospitals(data.hospitals);
      if (Array.isArray(data.excludedHospitals)) setExcludedHospitals(data.excludedHospitals);
      if (data.presets && typeof data.presets === "object") setPresets(data.presets);
      if (Array.isArray(data.statuses || data.ambulanceStatuses)) {
        setAmbulanceStatuses(data.statuses || data.ambulanceStatuses);
      }
      if (data.sampleProfile) setSampleProfile(redactStoredProfile(data.sampleProfile));
      if (data.metrics) setMetrics(data.metrics);
      if (data.dashboard) setDashboard(data.dashboard);
      const deskCur = data.current || data.incident || null;
      applyServerIncidentUpdate(
        deskCur,
        data.ambProgress,
        data.slaRemainingSec,
        data.ambProgressById,
        data.slaById,
        data.dashboard?.incidents
      );
    } catch (err) {
      if (err.status === 401) {
        setErrorMsg("Coordinator API key required — open Settings to authenticate.");
      }
    }

    // Track THIS user client's own incident independently of HospitalDesk selection (skip on 404 route)
    const myId = activeIncIdRef.current;
    if (myId && routeKind !== "not_found") {
      try {
        const cur = await apiFetch(`/api/incidents/current?incidentId=${encodeURIComponent(myId)}`, {}, { silent: true });
        const myInc = cur?.incident || cur?.current || null;
        if (myInc && myInc.id === myId) {
          setUserIncident(myInc);
          if (typeof cur.slaRemainingSec === "number") {
            setSlaById(prev => ({ ...prev, [myId]: cur.slaRemainingSec }));
            setSlaRemainingSec(cur.slaRemainingSec);
          }
          if (typeof cur.ambProgress === "number") {
            setAmbProgressById(prev => ({ ...prev, [myId]: cur.ambProgress }));
            setAmbProgress(cur.ambProgress);
          }
          if (myInc.overallStatus === "CLOSED") {
            persistLastClosed(myInc);
            persistActiveId("");
          }
        } else if (!myInc) {
          persistActiveId("");
          setUserIncident(null);
        }
      } catch {}
    }
  }, [apiFetch, applyServerIncidentUpdate, persistActiveId, persistLastClosed, routeKind]);

  useEffect(() => {
    if (routeKind === "not_found") return;
    refreshBootstrapAndCurrent();
    refreshHealth();

    const es = new EventSource("/api/events");
    es.onopen = () => setSseConnected(true);
    es.onerror = () => setSseConnected(false);
    es.onmessage = ev => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.dashboard) setDashboard(msg.dashboard);
        if (msg.metrics) setMetrics(msg.metrics);
        const inc = msg.incident !== undefined ? msg.incident : msg.current;
        applyServerIncidentUpdate(
          inc,
          msg.ambProgress,
          msg.slaRemainingSec,
          msg.ambProgressById,
          msg.slaById,
          msg.dashboard?.incidents
        );
      } catch {
        // Ignore malformed SSE keepalive/event payload
      }
    };

    return () => {
      es.close();
      demoCancelRef.current = true;
      demoTimersRef.current.forEach(clearTimeout);
      demoTimersRef.current = [];
    };
  }, [applyServerIncidentUpdate, refreshBootstrapAndCurrent, refreshHealth, routeKind]);

  // Fallback polling when SSE is disconnected OR when this user tracks a different incident than HospitalDesk
  useEffect(() => {
    if (routeKind === "not_found") return;
    const needsUserPoll = Boolean(
      routeKind === "user" &&
      activeIncidentId &&
      deskIncident?.id !== activeIncidentId
    );
    if (sseConnected && !needsUserPoll) return;
    const poll = setInterval(() => {
      if (!sseConnected) {
        refreshBootstrapAndCurrent();
      } else if (needsUserPoll && activeIncIdRef.current) {
        apiFetch(`/api/incidents/current?incidentId=${encodeURIComponent(activeIncIdRef.current)}`, {}, { silent: true })
          .then(cur => {
            const myInc = cur?.incident || cur?.current || null;
            if (myInc && myInc.id === activeIncIdRef.current) {
              setUserIncident(myInc);
              if (typeof cur.slaRemainingSec === "number") {
                setSlaById(prev => ({ ...prev, [myInc.id]: cur.slaRemainingSec }));
              }
              if (typeof cur.ambProgress === "number") {
                setAmbProgressById(prev => ({ ...prev, [myInc.id]: cur.ambProgress }));
              }
              if (myInc.overallStatus === "CLOSED") {
                persistLastClosed(myInc);
                persistActiveId("");
              }
            }
          })
          .catch(() => {});
      }
    }, needsUserPoll ? 2000 : 3500);
    return () => clearInterval(poll);
  }, [sseConnected, routeKind, activeIncidentId, deskIncident?.id, refreshBootstrapAndCurrent, apiFetch, persistLastClosed, persistActiveId]);

  const clearDemoTimers = () => {
    demoCancelRef.current = true;
    demoTimersRef.current.forEach(clearTimeout);
    demoTimersRef.current = [];
  };

  const refreshGps = useCallback(() => {
    setFormState(prev => ({
      ...prev,
      presetLabel: "",
      gpsStatusText: "Checking device GPS..."
    }));
    const onFallback = reason => {
      setFormState(prev => ({
        ...prev,
        here: null,
        gpsReal: false,
        presetLabel: "",
        gpsStatusText: `No GPS — manual landmark fallback (${reason})`
      }));
    };
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      onFallback("browser geolocation unavailable");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      pos => {
        setFormState(prev => ({
          ...prev,
          here: { lat: pos.coords.latitude, lon: pos.coords.longitude },
          gpsReal: true,
          presetLabel: "",
          gpsStatusText: `Live GPS (${pos.coords.latitude.toFixed(4)}, ${pos.coords.longitude.toFixed(4)})`
        }));
      },
      err => onFallback(err?.message || "permission denied or timeout"),
      { enableHighAccuracy: true, timeout: 6000 }
    );
  }, []);

  const selectPreset = useCallback(pr => {
    if (!pr) return;
    setFormState(prev => ({
      ...prev,
      here: pr.gpsAvailable !== false ? { lat: pr.lat, lon: pr.lon } : null,
      gpsReal: false, // Preset coords are demo simulation, not real device GPS
      presetLabel: pr.label,
      gpsStatusText: pr.gpsAvailable !== false
        ? `${pr.label} (${pr.lat.toFixed(4)}, ${pr.lon.toFixed(4)}) — DEMO PRESET`
        : `${pr.label} — No GPS (manual landmark fallback)`,
      manualLandmark: pr.manualLandmark || "",
      roadType: pr.roadType || "highway",
      who: pr.who === "other" ? "other" : "self",
      affectedPersons: pr.affectedPersons || "unknown",
      flags: { unconscious: false, bleeding: false, trapped: false, multiVictim: false, helmetless: false, ...(pr.flags || {}) },
      note: pr.note || "",
      forceNoReplyFirst: Boolean(pr.forceNoReplyFirst),
      forceSmsFail: Boolean(pr.forceSmsFail)
    }));
    setNoticeMsg(`Loaded demo preset: ${pr.label}`);
  }, []);

  async function saveProfile(payload) {
    setErrorMsg("");
    try {
      const saved = await apiFetch("/api/profiles", {
        method: "POST",
        body: JSON.stringify(payload)
      });
      const redacted = redactStoredProfile(saved?.profile || saved);
      if (redacted) {
        setProfile(redacted);
        try {
          localStorage.setItem(PROFILE_KEY, JSON.stringify(redacted));
        } catch {}
        setNoticeMsg("Profile saved (phone masked, consent recorded).");
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }

  const triggerSos = useCallback(async (extra = {}) => {
    setErrorMsg("");
    const payload = extra.overridePayload || {
      here: formState.here,
      gpsReal: formState.gpsReal,
      manualLandmark: formState.manualLandmark.trim(),
      roadType: formState.roadType,
      who: normalizeWho(formState.who),
      affectedPersons: formState.affectedPersons.trim() || "unknown",
      flags: formState.flags,
      note: formState.note.trim(),
      profileId: profile?.id || undefined,
      profile: profile || undefined,
      consent: Boolean(profile?.consent),
      mergeDecision: extra.mergeDecision || undefined,
      forceNoReplyFirst: Boolean(formState.forceNoReplyFirst),
      forceSmsFail: Boolean(formState.forceSmsFail),
      language: extra.language || "en",
      clientMetrics: extra.clientMetrics || undefined
    };
    try {
      const data = await apiFetch("/api/incidents", {
        method: "POST",
        body: JSON.stringify(payload)
      });
      const inc = data.incident || data;
      if (Array.isArray(data.excludedHospitals)) setExcludedHospitals(data.excludedHospitals);
      if (inc?.id) {
        persistActiveId(inc.id);
        setUserIncident(inc);
        setDeskIncident(inc);
        if (typeof data.slaRemainingSec === "number") {
          setSlaRemainingSec(data.slaRemainingSec);
          setSlaById(prev => ({ ...prev, [inc.id]: data.slaRemainingSec }));
        }
        setNoticeMsg(data.merged ? `Merged into active incident ${inc.id}.` : `SOS created: ${inc.id}`);
      }
      return inc;
    } catch {
      return null;
    }
  }, [apiFetch, formState, profile, persistActiveId]);

  async function cancelSos(elapsedBeforeCancelMs = 0) {
    setErrorMsg("");
    try {
      await apiFetch("/api/incidents/cancelled", {
        method: "POST",
        body: JSON.stringify({
          reporterName: profile?.name || "Reporter",
          who: normalizeWho(formState.who),
          elapsedBeforeCancelMs
        })
      });
      setNoticeMsg("False alarm cancelled and recorded.");
    } catch {
      // apiFetch already displays error banner
    }
  }

  async function addWitness(mode = "merge", note = "") {
    const target = userIncident || deskIncident;
    if (!target) return;
    setErrorMsg("");
    try {
      const data = await apiFetch(`/api/incidents/${encodeURIComponent(target.id)}/witness`, {
        method: "POST",
        body: JSON.stringify({
          mode,
          name: "Second Witness",
          here: formState.here || undefined,
          gpsReal: formState.gpsReal,
          flags: formState.flags,
          note: note || undefined,
          affectedPersons: formState.affectedPersons.trim() || "unknown"
        })
      });
      const nextInc = data.incident || target;
      if (data.merged) {
        setUserIncident(nextInc);
        setDeskIncident(nextInc);
        setNoticeMsg(`Witness merged into ${nextInc.id} (total reporters: ${nextInc.witnessCount}).`);
      } else {
        setNoticeMsg(`Separate incident created: ${nextInc.id}.`);
      }
    } catch {}
  }

  async function updateLocation(id, locPayload) {
    if (!id) return;
    setErrorMsg("");
    try {
      const data = await apiFetch(`/api/incidents/${encodeURIComponent(id)}/location`, {
        method: "POST",
        body: JSON.stringify(locPayload)
      });
      if (data?.incident) {
        if (routeKind === "user") setUserIncident(data.incident);
        setDeskIncident(data.incident);
      }
      setNoticeMsg("Manual landmark updated.");
    } catch {}
  }

  async function generateAiReport(targetInc, language = "en") {
    if (!targetInc) return null;
    setErrorMsg("");
    try {
      const locationText = targetInc.overallStatus === "CLOSED"
        ? "Location redacted"
        : targetInc.manualLandmark || (targetInc.here ? `${targetInc.here.lat.toFixed(4)}, ${targetInc.here.lon.toFixed(4)}` : "Landmark pending");
      return await apiFetch("/api/reports/generate", {
        method: "POST",
        body: JSON.stringify({
          incidentId: targetInc.id,
          locationText,
          reporterName: targetInc.profile?.name || "Reporter",
          affectedPersons: targetInc.affectedPersons || "unknown",
          note: targetInc.note || "",
          language,
          roadType: targetInc.roadType || "highway",
          flags: targetInc.flags || {}
        })
      });
    } catch {
      return null;
    }
  }

  async function resetDemo() {
    clearDemoTimers();
    setDemoRunning(false);
    setDemoSteps([]);
    setDemoStepText("");
    setErrorMsg("");
    try {
      await apiFetch("/api/reset", {
        method: "POST",
        body: JSON.stringify({ clearHistory: true })
      }, { auth: true });
      setDeskIncident(null);
      setUserIncident(null);
      setLastClosedIncident(null);
      persistActiveId("");
      try {
        sessionStorage.removeItem(LAST_CLOSED_KEY);
      } catch {}
      setAmbProgress(0);
      setSlaRemainingSec(0);
      setAmbProgressById({});
      setSlaById({});
      setNoticeMsg("Demo database reset cleanly.");
      await refreshBootstrapAndCurrent();
    } catch {}
  }

  async function selectIncident(id) {
    setErrorMsg("");
    try {
      const data = await apiFetch(`/api/select-incident/${encodeURIComponent(id)}`, { method: "POST" }, { auth: true });
      if (data?.incident) setDeskIncident(data.incident);
    } catch {}
  }

  async function sendProfileOtp(mob) {
    setErrorMsg("");
    try {
      return await apiFetch("/api/profiles/otp/send", {
        method: "POST",
        body: JSON.stringify({ mob })
      });
    } catch {
      return null;
    }
  }

  async function verifyProfileOtp(mob, otp) {
    setErrorMsg("");
    try {
      return await apiFetch("/api/profiles/otp/verify", {
        method: "POST",
        body: JSON.stringify({ mob, otp })
      });
    } catch {
      return null;
    }
  }

  async function resubmitSos(targetInc = userIncident) {
    if (!targetInc?.id) return null;
    setErrorMsg("");
    try {
      const data = await apiFetch(`/api/incidents/${encodeURIComponent(targetInc.id)}/resubmit`, {
        method: "POST"
      });
      if (data?.incident) {
        setUserIncident(data.incident);
        if (deskIncident?.id === data.incident.id) setDeskIncident(data.incident);
        if (typeof data.slaRemainingSec === "number") {
          setSlaById(prev => ({ ...prev, [data.incident.id]: data.slaRemainingSec }));
          setSlaRemainingSec(data.slaRemainingSec);
        }
        setNoticeMsg(`Incident ${data.incident.id} resubmitted to trauma hospitals.`);
      }
      return data?.incident || null;
    } catch {
      return null;
    }
  }

  async function ackAssign(incId = deskIncident?.id) {
    if (!incId) return null;
    setErrorMsg("");
    try {
      const data = await apiFetch(`/api/incidents/${encodeURIComponent(incId)}/ack`, { method: "POST" }, { auth: true });
      if (data?.incident) setDeskIncident(data.incident);
      return data?.incident || null;
    } catch {
      return null;
    }
  }

  async function declineEscalate(reason = "") {
    if (!deskIncident) return;
    setErrorMsg("");
    try {
      const data = await apiFetch(`/api/incidents/${encodeURIComponent(deskIncident.id)}/decline`, {
        method: "POST",
        body: JSON.stringify({ reason: reason || "Coordinator declined (demo)" })
      }, { auth: true });
      if (data?.incident) setDeskIncident(data.incident);
    } catch {}
  }

  async function updateAmbStatus(status) {
    if (!deskIncident) return;
    setErrorMsg("");
    try {
      const data = await apiFetch(`/api/incidents/${encodeURIComponent(deskIncident.id)}/ambulance/status`, {
        method: "POST",
        body: JSON.stringify({ status })
      }, { auth: true });
      if (data?.incident) setDeskIncident(data.incident);
    } catch {}
  }

  async function closeIncident(targetInc = routeKind === "user" ? userIncident : deskIncident) {
    if (!targetInc) return;
    setErrorMsg("");
    try {
      const data = await apiFetch(`/api/incidents/${encodeURIComponent(targetInc.id)}/close`, {
        method: "POST"
      }, { auth: true });
      const closed = data?.incident;
      if (closed) {
        if (targetInc.id === userIncident?.id || targetInc.id === activeIncIdRef.current) {
          setUserIncident(closed);
          persistLastClosed(closed);
          persistActiveId("");
        }
        if (targetInc.id === deskIncident?.id) {
          setDeskIncident(closed);
        }
        setNoticeMsg(`Incident ${closed.id} closed. Live coordinates redacted.`);
      }
    } catch {}
  }

  async function failSms(incId = deskIncident?.id, language = "en") {
    if (!incId) return null;
    setErrorMsg("");
    try {
      const data = await apiFetch(`/api/incidents/${encodeURIComponent(incId)}/sms-fail`, {
        method: "POST",
        body: JSON.stringify({ reason: "Demo simulated carrier failure", language })
      });
      if (data?.incident) setDeskIncident(data.incident);
      return data?.incident || null;
    } catch {
      return null;
    }
  }

  function saveCoordinatorKey(key) {
    setCoordinatorKey(key);
    coordKeyRef.current = key;
    try {
      if (key) sessionStorage.setItem(COORD_KEY_SESSION, key);
      else sessionStorage.removeItem(COORD_KEY_SESSION);
    } catch {}
    setNoticeMsg(key ? "Coordinator API key saved in sessionStorage." : "Coordinator API key cleared.");
    refreshBootstrapAndCurrent();
    refreshHealth();
  }

  const sleep = ms => new Promise(resolve => {
    const id = setTimeout(resolve, ms);
    demoTimersRef.current.push(id);
  });

  async function waitForIncidentCondition(id, pred, timeoutMs = 45000) {
    const start = Date.now();
    while (!demoCancelRef.current && Date.now() - start < timeoutMs) {
      try {
        const cur = await apiFetch(`/api/incidents/${encodeURIComponent(id)}`, {}, { auth: true, silent: true });
        const inc = cur?.incident || cur;
        if (inc && inc.id === id) {
          setDeskIncident(inc);
          if (pred(inc)) return inc;
        }
      } catch {
        const local = latestIncRef.current;
        if (local && local.id === id && pred(local)) return local;
      }
      await sleep(700);
    }
    return null;
  }

  function setStepState(num, state, text) {
    setDemoSteps(prev => prev.map(s => (s.num === num ? { ...s, state } : s)));
    if (text) setDemoStepText(text);
  }

  async function runGuided14StepDemo(mode = "guided") {
    clearDemoTimers();
    demoCancelRef.current = false;
    setDemoMode(mode);
    setDemoRunning(true);
    setDemoSteps(makeInitialDemoSteps());
    setErrorMsg("");

    try {
      // Step 1: register fictional demo profile with explicit consent
      setStepState(1, "active", "Step 1/14: Registering fictional demo profile with consent...");
      const demoProfRes = await apiFetch("/api/profiles", {
        method: "POST",
        body: JSON.stringify({
          name: "Aarav Patel",
          blood: "",
          fam: "Meera Patel",
          rel: "Mother",
          mob: "9800011223",
          alt: "",
          consent: true
        })
      });
      const demoProf = redactStoredProfile(demoProfRes?.profile || demoProfRes);
      if (demoCancelRef.current) return;
      setStepState(1, "done");

      // Step 2-4: preset + SOS trigger + 4s simulation pause
      const p = presets.anand_critical || SCENARIO_PRESETS.anand_critical;
      setStepState(2, "done", "Step 2-4/14: Loaded NH-48 Anand Bypass preset (DEMO), triggering Witness SOS...");
      setStepState(3, "done");
      setStepState(4, "active");
      const tappedAt = Date.now();
      await sleep(1000);
      if (demoCancelRef.current) return;
      setStepState(4, "done");

      // Step 5-7: create incident
      setStepState(5, "active", "Step 5-7/14: Creating incident, ranking trauma hospitals & notifying #1...");
      const created = await apiFetch("/api/incidents", {
        method: "POST",
        body: JSON.stringify({
          here: { lat: p.lat, lon: p.lon },
          gpsReal: true,
          manualLandmark: p.manualLandmark,
          roadType: "highway",
          who: "other",
          affectedPersons: "unknown",
          flags: p.flags,
          note: p.note,
          profileId: demoProf?.id,
          profile: demoProf,
          consent: true,
          forceNoReplyFirst: true,
          forceSmsFail: false,
          clientMetrics: {
            sosInitiatedAtMs: tappedAt,
            countdownStartedAtMs: tappedAt,
            reportReadyAtMs: Date.now()
          }
        })
      });
      const inc = created?.incident;
      if (!inc?.id) throw new Error("Failed to create demo incident (missing ID).");
      setDeskIncident(inc);
      setStepState(5, "done");
      setStepState(6, "done");
      setStepState(7, "done");

      // Step 8-9: wait for REAL SLA timeout & escalation to Hospital #2
      setStepState(8, "active", `Step 8-9/14: ${inc.id} created — waiting for Hospital #1 SLA timeout & auto-escalation...`);
      const escalated = await waitForIncidentCondition(
        inc.id,
        cur => cur.activeHospitalIndex >= 1 || cur.overallStatus === "ESCALATED_AWAITING_ACK" || cur.overallStatus === "ALL_HOSPITALS_EXHAUSTED_CALL_108",
        20000
      );
      if (demoCancelRef.current) return;
      if (!escalated) throw new Error("Timed out waiting for SLA auto-escalation.");
      setStepState(8, "done");
      setStepState(9, "done");

      // Step 10: explicit ack (WAIT for human in guided mode; simulated ONLY in explicit auto mode!)
      let ackedInc = null;
      if (mode === "guided") {
        setStepState(10, "wait", `Step 10/14: ACTION REQUIRED — Click "Acknowledge & Assign" on ${inc.id} to confirm hospital handoff.`);
        ackedInc = await waitForIncidentCondition(
          inc.id,
          cur => Boolean(cur.ambulance?.assigned) || cur.overallStatus === "CLOSED",
          120000
        );
        if (demoCancelRef.current) return;
        if (!ackedInc || ackedInc.overallStatus === "CLOSED") {
          setDemoStepText("Guided demo paused/stopped because incident closed or ack timed out.");
          return;
        }
      } else {
        setStepState(10, "active", `Step 10/14: [SIMULATED COORDINATOR ACK] Sending explicit ack for ${inc.id}...`);
        ackedInc = await ackAssign(inc.id);
        if (!ackedInc) throw new Error("Simulated coordinator acknowledgement failed.");
      }
      setStepState(10, "done");

      // Step 11: Ensure ambulance moves to En route
      setStepState(11, "active", "Step 11/14: Simulated ambulance assigned — dispatching En route...");
      if (ackedInc?.ambulance?.status === "Assigned") {
        await apiFetch(`/api/incidents/${encodeURIComponent(inc.id)}/ambulance/status`, {
          method: "POST",
          body: JSON.stringify({ status: "En route" })
        }, { auth: true });
      }
      setStepState(11, "done");

      // Step 12: Demonstrate SMS failure + voice fallback
      setStepState(12, "active", "Step 12/14: Simulating family SMS failure to show voice fallback...");
      await sleep(1200);
      if (demoCancelRef.current) return;
      await failSms(inc.id);
      setStepState(12, "done");

      // Step 13: Wait until ambulance actually finishes driving to Arrived!
      setStepState(13, "active", "Step 13/14: Waiting for simulated ambulance to finish driving to Arrived...");
      const arrived = await waitForIncidentCondition(
        inc.id,
        cur => cur.ambulance?.status === "Arrived" || cur.ambulance?.status === "Completed" || cur.overallStatus === "CLOSED",
        45000
      );
      if (demoCancelRef.current) return;
      if (!arrived) throw new Error("Timed out waiting for simulated ambulance to reach Arrived.");
      setStepState(13, "done");

      // Step 14: Close incident and keep it selected
      setStepState(14, "active", `Step 14/14: Closing ${inc.id} and preserving full SQLite audit timeline...`);
      if (arrived.overallStatus !== "CLOSED") {
        await apiFetch(`/api/incidents/${encodeURIComponent(inc.id)}/close`, { method: "POST" }, { auth: true });
      }
      await selectIncident(inc.id);
      await refreshMetrics();
      setStepState(14, "done", `Demo 14/14 Complete: ${inc.id} reached Arrived, closed, coordinates redacted & audit timeline preserved!`);
    } catch (err) {
      if (!demoCancelRef.current) {
        setDemoStepText(`Demo stopped: ${err.message}`);
        setErrorMsg(err.message);
      }
    } finally {
      setDemoRunning(false);
    }
  }

  function stopDemo() {
    clearDemoTimers();
    setDemoRunning(false);
    setDemoStepText("Demo stopped by coordinator.");
  }

  if (routeKind === "not_found") {
    return (
      <div className="not-found-page">
        <div className="card" style={{ maxWidth: 440, textAlign: "center" }}>
          <h1 className="card-title" style={{ fontSize: 22, marginBottom: 6 }}>404 — Page Not Found</h1>
          <p className="small" style={{ marginBottom: 14 }}>
            Route <code className="mono">{pathname}</code> does not exist in GoldenGap AI.
          </p>
          <div className="row" style={{ marginBottom: 10 }}>
            <a className="btn btn-red" href="tel:112"><PhoneCall size={14} aria-hidden="true" /> Call 112</a>
            <a className="btn" href="tel:108"><PhoneCall size={14} aria-hidden="true" /> Call 108</a>
          </div>
          <div className="row">
            <a
              className="btn btn-outline"
              href="/"
              onClick={e => { e.preventDefault(); navigate("/"); }}
            >
              Open User App (/)
            </a>
            <a
              className="btn btn-outline"
              href="/hospital"
              onClick={e => { e.preventDefault(); navigate("/hospital"); }}
            >
              Hospital Portal (/hospital)
            </a>
          </div>
        </div>
      </div>
    );
  }

  if (routeKind === "hospital") {
    const deskProg = deskIncident?.id && typeof ambProgressById[deskIncident.id] === "number"
      ? ambProgressById[deskIncident.id]
      : ambProgress;
    const deskSla = deskIncident?.id && typeof slaById[deskIncident.id] === "number"
      ? slaById[deskIncident.id]
      : slaRemainingSec;

    return (
      <HospitalDesk
        sseConnected={sseConnected}
        hospitals={hospitals}
        excludedHospitals={excludedHospitals}
        ambulanceStatuses={ambulanceStatuses}
        incident={deskIncident}
        dashboard={dashboard}
        metrics={metrics}
        health={health}
        ambProgress={deskProg}
        slaRemainingSec={deskSla}
        demoRunning={demoRunning}
        demoMode={demoMode}
        demoSteps={demoSteps}
        demoStepText={demoStepText}
        coordinatorKey={coordinatorKey}
        onSaveCoordinatorKey={saveCoordinatorKey}
        errorMsg={errorMsg}
        noticeMsg={noticeMsg}
        onClearError={() => setErrorMsg("")}
        onClearNotice={() => setNoticeMsg("")}
        onRunDemo={runGuided14StepDemo}
        onStopDemo={stopDemo}
        onResetDemo={resetDemo}
        onSelectIncident={selectIncident}
        onAckAssign={() => ackAssign()}
        onDecline={declineEscalate}
        onAmbulanceStatus={updateAmbStatus}
        onCloseIncident={() => closeIncident(deskIncident)}
        onFailSms={lang => failSms(deskIncident?.id, lang)}
        onGenerateAiReport={generateAiReport}
        onRefreshMetrics={refreshMetrics}
        onRefreshHealth={refreshHealth}
        onNavigate={navigate}
      />
    );
  }

  const userProg = userIncident?.id && typeof ambProgressById[userIncident.id] === "number"
    ? ambProgressById[userIncident.id]
    : (userIncident?.id === deskIncident?.id ? ambProgress : 0);
  const userSla = userIncident?.id && typeof slaById[userIncident.id] === "number"
    ? slaById[userIncident.id]
    : (userIncident?.id === deskIncident?.id ? slaRemainingSec : 0);

  return (
    <UserApp
      sseConnected={sseConnected}
      profile={profile}
      sampleProfile={sampleProfile}
      presets={presets}
      onSaveProfile={saveProfile}
      onSendOtp={sendProfileOtp}
      onVerifyOtp={verifyProfileOtp}
      onResubmitSos={() => resubmitSos(userIncident)}
      formState={formState}
      setFormState={setFormState}
      liveTriage={liveTriage}
      incident={userIncident}
      lastClosedIncident={lastClosedIncident}
      nearbyCandidate={nearbyCandidate}
      hospitals={hospitals}
      excludedHospitals={excludedHospitals}
      ambProgress={userProg}
      slaRemainingSec={userSla}
      errorMsg={errorMsg}
      noticeMsg={noticeMsg}
      onClearError={() => setErrorMsg("")}
      onClearNotice={() => setNoticeMsg("")}
      onTriggerSos={triggerSos}
      onCancelSos={cancelSos}
      onAddWitness={addWitness}
      onUpdateLocation={updateLocation}
      onGenerateAiReport={generateAiReport}
      onCloseSos={() => closeIncident(userIncident)}
      onRefreshGps={refreshGps}
      onSelectPreset={selectPreset}
      onNavigate={navigate}
    />
  );
}
