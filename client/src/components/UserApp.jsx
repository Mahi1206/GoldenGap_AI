import React, { useState, useEffect, useRef, useId } from "react";
import {
  User,
  Droplets,
  Users,
  Phone,
  ShieldCheck,
  MapPin,
  Navigation,
  PhoneCall,
  Volume2,
  VolumeX,
  MessageSquare,
  Check,
  AlertTriangle,
  Send,
  Mic,
  MicOff,
  Sparkles,
  FileText,
  XCircle
} from "lucide-react";
import CorridorMap from "./CorridorMap.jsx";

const BLOOD_GROUPS = ["", "A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"];
const RELATIONSHIPS = ["Mother", "Father", "Spouse", "Sister", "Brother", "Friend", "Guardian", "Other"];
const TRIAGE_FLAGS = [
  { key: "unconscious", label: "Unconscious" },
  { key: "bleeding", label: "Heavy Bleeding" },
  { key: "trapped", label: "Trapped" },
  { key: "multiVictim", label: "2+ Victims" },
  { key: "helmetless", label: "Two-Wheeler / Helmetless" }
];
const ALL_AMB_STAGES = ["Requested", "Accepted", "Assigned", "En route", "Arrived", "Completed"];
const INDIAN_MOBILE_RE = /^[6-9]\d{9}$/;

function isValidIndianMobile(raw) {
  const digits = String(raw || "").trim();
  if (!INDIAN_MOBILE_RE.test(digits)) return false;
  if (/^(\d)\1{9}$/.test(digits)) return false;
  return true;
}

function fmtClock(ms) {
  if (!ms) return "--:--:--";
  try {
    return new Date(ms).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false
    });
  } catch {
    return "--:--:--";
  }
}

function severityPillClass(sev) {
  if (sev === "CRITICAL") return "pill-crit";
  if (sev === "URGENT") return "pill-urg";
  return "pill-std";
}

function handoffPillClass(status) {
  if (status === "ACKNOWLEDGED") return "pill-ok";
  if (status === "TIMED_OUT" || status === "DECLINED") return "pill-high";
  if (status === "SENT" || status === "DELIVERED") return "pill-warn";
  return "pill-blue";
}

function isSmsFailed(status) {
  const s = String(status || "").toUpperCase();
  return s.includes("FAIL");
}

function isSmsDeliveredOrSent(status) {
  const s = String(status || "").toUpperCase();
  return s === "SIMULATED_DELIVERED" || s === "GATEWAY_SENT" || s === "DELIVERED";
}

function hasValidCoords(here) {
  return Boolean(
    here &&
    typeof here.lat === "number" &&
    typeof here.lon === "number" &&
    Number.isFinite(here.lat) &&
    Number.isFinite(here.lon)
  );
}

export default function UserApp({
  sseConnected,
  profile,
  sampleProfile,
  presets = {},
  onSaveProfile,
  onSendOtp,
  onVerifyOtp,
  onResubmitSos,
  formState,
  setFormState,
  liveTriage,
  incident,
  lastClosedIncident,
  nearbyCandidate,
  hospitals,
  excludedHospitals,
  ambProgress,
  slaRemainingSec,
  errorMsg,
  noticeMsg,
  onClearError,
  onClearNotice,
  onTriggerSos,
  onCancelSos,
  onAddWitness,
  onUpdateLocation,
  onGenerateAiReport,
  onCloseSos,
  onRefreshGps,
  onSelectPreset,
  onNavigate
}) {
  const idPrefix = useId();
  const [editing, setEditing] = useState(!profile);
  const [draft, setDraft] = useState({
    name: profile?.name || "",
    blood: profile?.blood || "",
    fam: profile?.fam || "",
    rel: profile?.rel || "Mother",
    mob: "",
    alt: "",
    consent: Boolean(profile?.consent)
  });
  const [formErrors, setFormErrors] = useState({});
  const [sampleLoadedHint, setSampleLoadedHint] = useState(false);

  const [countdown, setCountdown] = useState(null);
  const [countdownStartedAtMs, setCountdownStartedAtMs] = useState(null);
  const [activeTab, setActiveTab] = useState("status"); // status | family | hospitals | ambulance | audit
  const [viewingClosedLog, setViewingClosedLog] = useState(false);
  const [voiceLang, setVoiceLang] = useState("en");
  const [audioMsg, setAudioMsg] = useState("");
  const [voices, setVoices] = useState([]);
  const [isSpeaking, setIsSpeaking] = useState(false);

  const [smsRecipientInput, setSmsRecipientInput] = useState("");
  const [aiLoading, setAiLoading] = useState(false);
  const [aiResult, setAiResult] = useState(null);

  const [listening, setListening] = useState(false);
  const [sttMsg, setSttMsg] = useState("");
  const recognitionRef = useRef(null);

  const [landmarkDraft, setLandmarkDraft] = useState("");
  const [updatingLoc, setUpdatingLoc] = useState(false);

  const [confirmWitness, setConfirmWitness] = useState(false);
  const [witnessNote, setWitnessNote] = useState("");
  const [confirmClose, setConfirmClose] = useState(false);
  const [duplicatePrompt, setDuplicatePrompt] = useState(null); // { match }
  const [savingProfile, setSavingProfile] = useState(false);

  const [otpCode, setOtpCode] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [otpSending, setOtpSending] = useState(false);
  const [otpVerifying, setOtpVerifying] = useState(false);
  const [otpVerified, setOtpVerified] = useState(false);
  const [demoOtpHint, setDemoOtpHint] = useState("");
  const [otpError, setOtpError] = useState("");
  const [resubmitting, setResubmitting] = useState(false);

  const timerRef = useRef(null);
  const autoSpokenIncRef = useRef(null);
  const prevIncidentIdRef = useRef(null);
  const prevOverallRef = useRef(null);
  const stoppingRef = useRef(false);
  const uttIdRef = useRef(0);

  const SpeechRecognitionCtor =
    typeof window !== "undefined" ? (window.SpeechRecognition || window.webkitSpeechRecognition) : null;
  const sttSupported = Boolean(SpeechRecognitionCtor);

  useEffect(() => {
    setEditing(!profile);
    if (profile) {
      setDraft({
        name: profile.name || "",
        blood: profile.blood || "",
        fam: profile.fam || "",
        rel: profile.rel || "Mother",
        mob: "",
        alt: "",
        consent: Boolean(profile.consent)
      });
    }
  }, [profile]);

  // Track available browser speech voices accurately
  useEffect(() => {
    if (typeof window === "undefined" || !window.speechSynthesis) return;
    const loadVoices = () => {
      try {
        setVoices(window.speechSynthesis.getVoices() || []);
      } catch {
        setVoices([]);
      }
    };
    loadVoices();
    window.speechSynthesis.addEventListener?.("voiceschanged", loadVoices);
    return () => {
      window.speechSynthesis.removeEventListener?.("voiceschanged", loadVoices);
    };
  }, []);

  // Stop speech cleanly on tab switch, incident switch, or unmount
  const stopSpeaking = ({ userRequested = false } = {}) => {
    stoppingRef.current = true;
    uttIdRef.current += 1;
    try {
      window.speechSynthesis?.cancel();
    } catch {}
    setIsSpeaking(false);
    if (userRequested) {
      setAudioMsg("Voice alert stopped.");
    }
  };

  useEffect(() => {
    stopSpeaking();
    return () => stopSpeaking();
  }, [activeTab, incident?.id]);

  // Reset activeTab to "status" and clear stale audio text when incident changes; open Screen E on close
  useEffect(() => {
    const newId = incident?.id || null;
    const newStatus = incident?.overallStatus || null;
    if (newId !== prevIncidentIdRef.current) {
      setAudioMsg("");
      setAiResult(null);
      if (newId && newStatus !== "CLOSED") {
        setActiveTab("status");
        setViewingClosedLog(false);
        setLandmarkDraft(incident.manualLandmark || "");
        setSmsRecipientInput("");
      }
    }
    if (
      prevIncidentIdRef.current &&
      prevIncidentIdRef.current === newId &&
      prevOverallRef.current &&
      prevOverallRef.current !== "CLOSED" &&
      newStatus === "CLOSED"
    ) {
      setViewingClosedLog(true);
    }
    prevIncidentIdRef.current = newId;
    prevOverallRef.current = newStatus;
  }, [incident?.id, incident?.overallStatus, incident?.manualLandmark]);

  // Auto-trigger voice fallback ONCE when SMS fails for the active incident
  useEffect(() => {
    if (!incident || incident.overallStatus === "CLOSED") return;
    const failed = isSmsFailed(incident.familyAlert?.smsStatus);
    if (failed && autoSpokenIncRef.current !== incident.id) {
      autoSpokenIncRef.current = incident.id;
      speakAlertText(incident, voiceLang, { auto: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incident?.id, incident?.overallStatus, incident?.familyAlert?.smsStatus]);

  // 4-second countdown timer
  useEffect(() => {
    if (countdown === null) return;
    if (countdown === 0) {
      const startedAt = countdownStartedAtMs || Date.now();
      setCountdown(null);
      setCountdownStartedAtMs(null);
      handleSubmitAfterCountdown(startedAt);
      return;
    }
    timerRef.current = setTimeout(() => setCountdown(c => (c !== null ? c - 1 : null)), 1000);
    return () => clearTimeout(timerRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [countdown]);

  useEffect(() => {
    return () => {
      try {
        recognitionRef.current?.stop();
      } catch {}
    };
  }, []);

  async function handleSubmitAfterCountdown(countdownStartedAtMs) {
    const now = Date.now();
    const clientMetrics = {
      sosInitiatedAtMs: countdownStartedAtMs,
      countdownStartedAtMs,
      reportReadyAtMs: now
    };
    if (nearbyCandidate) {
      setDuplicatePrompt({ match: nearbyCandidate, clientMetrics });
      return;
    }
    await onTriggerSos({ language: voiceLang, clientMetrics });
  }

  function fillSampleProfile() {
    setFormErrors({});
    setSampleLoadedHint(true);
    setOtpSent(false);
    setOtpVerified(false);
    setOtpCode("");
    setDemoOtpHint("");
    setOtpError("");
    setDraft({
      name: sampleProfile?.name || "Aarav Patel",
      blood: sampleProfile?.blood || "",
      fam: sampleProfile?.fam || "Meera Patel",
      rel: sampleProfile?.rel || "Mother",
      mob: "9800011223", // Fictional hackathon demo number (only in temporary form input)
      alt: "",
      consent: false // User must explicitly confirm consent checkbox
    });
  }

  async function handleSendOtp() {
    const mob = draft.mob.trim();
    if (!isValidIndianMobile(mob)) {
      setOtpError("Enter a valid 10-digit Indian mobile number starting with 6–9 first.");
      return;
    }
    setOtpError("");
    setOtpSending(true);
    try {
      const res = await onSendOtp?.(mob);
      if (res?.ok) {
        setOtpSent(true);
        setOtpVerified(false);
        setDemoOtpHint(res.demoOtp ? `DEMO OTP (no live SMS gateway): ${res.demoOtp}` : "OTP sent via SMS to your family number.");
      }
    } finally {
      setOtpSending(false);
    }
  }

  async function handleVerifyOtp() {
    const mob = draft.mob.trim();
    const code = otpCode.replace(/\D/g, "");
    if (!/^\d{6}$/.test(code)) {
      setOtpError("Enter the 6-digit OTP code.");
      return;
    }
    setOtpError("");
    setOtpVerifying(true);
    try {
      const res = await onVerifyOtp?.(mob, code);
      if (res?.ok && res?.verified) {
        setOtpVerified(true);
        setDemoOtpHint("");
      }
    } finally {
      setOtpVerifying(false);
    }
  }

  async function submitProfile(e) {
    e.preventDefault();
    const errs = {};
    const name = draft.name.trim();
    const fam = draft.fam.trim();
    const rel = draft.rel.trim();
    const mob = draft.mob.trim();
    const alt = draft.alt.trim();
    const blood = draft.blood.trim();

    if (!name) errs.name = "Full name is required (cannot be spaces only).";
    if (!fam) errs.fam = "Emergency contact name is required.";
    if (!rel) errs.rel = "Relationship is required.";
    if (!isValidIndianMobile(mob)) {
      errs.mob = "Enter a valid 10-digit Indian mobile number starting with 6–9.";
    } else if (!otpVerified) {
      errs.otp = "Please verify the family mobile number with OTP before saving.";
    }
    if (alt) {
      if (!isValidIndianMobile(alt)) {
        errs.alt = "Alternate phone must be a valid 10-digit Indian mobile starting with 6–9.";
      } else if (alt === mob) {
        errs.alt = "Alternate number must differ from primary emergency contact.";
      }
    }
    if (!draft.consent) {
      errs.consent = "Please confirm explicit consent to share location ONLY during an active SOS.";
    }

    setFormErrors(errs);
    if (Object.keys(errs).length > 0) return;

    setSavingProfile(true);
    try {
      const ok = await onSaveProfile({
        id: profile?.id,
        name,
        blood,
        fam,
        rel,
        mob,
        alt,
        consent: true
      });
      if (ok) {
        // Clear raw phone from temporary draft state immediately after save
        setDraft(prev => ({ ...prev, mob: "", alt: "" }));
        setSampleLoadedHint(false);
        setEditing(false);
      }
    } finally {
      setSavingProfile(false);
    }
  }

  function toggleFlag(key) {
    setFormState(prev => ({
      ...prev,
      flags: { ...prev.flags, [key]: !prev.flags[key] }
    }));
  }

  function toggleDictation() {
    if (!sttSupported) return;
    if (listening) {
      try {
        recognitionRef.current?.stop();
      } catch {}
      setListening(false);
      setSttMsg("Dictation stopped.");
      return;
    }
    try {
      const rec = new SpeechRecognitionCtor();
      rec.lang = voiceLang === "hi" ? "hi-IN" : voiceLang === "gu" ? "gu-IN" : "en-IN";
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      rec.onresult = ev => {
        const transcript = ev.results?.[0]?.[0]?.transcript || "";
        if (transcript) {
          setFormState(prev => ({
            ...prev,
            note: prev.note ? `${prev.note} ${transcript}` : transcript
          }));
          setSttMsg("Voice note added.");
        }
      };
      rec.onerror = ev => {
        setListening(false);
        setSttMsg(`Voice dictation error (${ev.error || "unavailable"}). Please type your note instead.`);
      };
      rec.onend = () => setListening(false);
      recognitionRef.current = rec;
      setListening(true);
      setSttMsg("Listening... speak clearly into your microphone.");
      rec.start();
    } catch {
      setListening(false);
      setSttMsg("Unable to start microphone. Please type your note instead.");
    }
  }

  function playChime() {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      const ctx = new Ctx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(660, ctx.currentTime);
      gain.gain.setValueAtTime(0.08, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.25);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.25);
    } catch {}
  }

  function speakAlertText(targetInc, lang, { auto = false } = {}) {
    if (!targetInc) return;
    playChime();
    if (typeof window === "undefined" || !window.speechSynthesis) {
      setAudioMsg("Browser speech synthesis unavailable — showing text voice-fallback alert card.");
      return;
    }
    const available = window.speechSynthesis.getVoices ? window.speechSynthesis.getVoices() : voices;
    const hasVoiceList = Array.isArray(available) && available.length > 0;
    const matchedVoice = hasVoiceList
      ? available.find(v => (v.lang || "").toLowerCase().startsWith(lang))
      : null;

    const useRequestedLang = Boolean(matchedVoice);
    const text = useRequestedLang
      ? (targetInc.reports?.[lang] || targetInc.reports?.en || "")
      : (targetInc.reports?.en || "");
    const langCode = useRequestedLang
      ? matchedVoice.lang
      : "en-US";

    const prefix = auto ? "SMS failed — voice fallback triggered: " : "";
    if (!hasVoiceList) {
      setAudioMsg(`${prefix}Browser voice list unavailable/loading — attempting spoken English fallback.`);
    } else if (useRequestedLang) {
      setAudioMsg(`${prefix}Speaking in ${lang.toUpperCase()} (${matchedVoice.name})...`);
    } else {
      setAudioMsg(`${prefix}${lang.toUpperCase()} TTS voice not installed — speaking English fallback.`);
    }

    try {
      const thisUttId = ++uttIdRef.current;
      stoppingRef.current = true;
      window.speechSynthesis.cancel();
      stoppingRef.current = false;
      let didStart = false;
      const u = new SpeechSynthesisUtterance(text);
      u.lang = langCode;
      if (matchedVoice) u.voice = matchedVoice;
      u.onstart = () => {
        if (thisUttId !== uttIdRef.current) return;
        didStart = true;
        setIsSpeaking(true);
      };
      u.onend = () => {
        if (thisUttId !== uttIdRef.current || stoppingRef.current) return;
        setIsSpeaking(false);
        if (didStart) {
          setAudioMsg(auto ? "Auto voice fallback finished." : "Voice alert finished.");
        }
      };
      u.onerror = ev => {
        if (thisUttId !== uttIdRef.current) return;
        setIsSpeaking(false);
        const errCode = String(ev?.error || "").toLowerCase();
        if (stoppingRef.current || errCode === "canceled" || errCode === "interrupted") {
          setAudioMsg("Voice alert stopped.");
          return;
        }
        setAudioMsg("Alert chime played (browser TTS playback failed or blocked by autoplay).");
      };
      window.speechSynthesis.speak(u);
    } catch {
      setIsSpeaking(false);
      setAudioMsg("Alert chime played (browser TTS unavailable).");
    }
  }

  function buildSmsHref(smsBody) {
    const cleanDigits = smsRecipientInput.replace(/\D/g, "").slice(0, 10);
    const target = isValidIndianMobile(cleanDigits) ? cleanDigits : "";
    const sep = typeof navigator !== "undefined" && /iPad|iPhone|iPod/.test(navigator.userAgent) ? "&" : "?";
    return `sms:${target}${sep}body=${encodeURIComponent(smsBody)}`;
  }

  async function handleGenerateAi(targetInc) {
    if (!targetInc || !onGenerateAiReport) return;
    setAiLoading(true);
    try {
      const result = await onGenerateAiReport(targetInc, voiceLang);
      if (result) setAiResult(result);
    } finally {
      setAiLoading(false);
    }
  }

  async function handleUpdateLandmark(e) {
    e.preventDefault();
    if (!incident || !onUpdateLocation) return;
    setUpdatingLoc(true);
    try {
      await onUpdateLocation(incident.id, {
        manualLandmark: landmarkDraft.trim()
      });
    } finally {
      setUpdatingLoc(false);
    }
  }

  const isActiveSos = Boolean(incident && incident.overallStatus !== "CLOSED");
  const activeH = incident?.hospitals?.[incident.activeHospitalIndex];
  const anyDeliv = Boolean(incident?.hospitals?.some(h => h.deliveredAtMs));
  const ackHospital = incident?.hospitals?.find(h => h.handoffStatus === "ACKNOWLEDGED");
  const escalatedCount = (incident?.hospitals || []).filter(
    h => h.handoffStatus === "TIMED_OUT" || h.handoffStatus === "DECLINED"
  ).length;
  const isExhausted = Boolean(
    incident &&
    (incident.overallStatus === "ALL_HOSPITALS_EXHAUSTED_CALL_108" ||
      incident.overallStatus === "NO_TRAUMA_MATCH_CALL_108")
  );
  const shownExcluded = Array.isArray(incident?.excludedHospitals) && incident.excludedHospitals.length
    ? incident.excludedHospitals
    : excludedHospitals || [];

  const isAmbCompleted = Boolean(
    incident &&
    (incident.ambulance?.status === "Completed" || incident.overallStatus === "COMPLETED")
  );
  const remainingAmbEta = incident?.ambulance?.assigned && typeof incident.ambulance.etaMin === "number"
    ? (incident.ambulance.status === "Arrived" || incident.ambulance.status === "Completed"
      ? 0
      : Math.max(1, Math.ceil(incident.ambulance.etaMin * (1 - Math.max(0, Math.min(1, ambProgress))))))
    : null;

  const displayedClosedLog = viewingClosedLog && !isActiveSos && lastClosedIncident ? lastClosedIncident : null;

  return (
    <div className="user-shell">
      <div className="phone-frame">
        {/* Header */}
        <header className="app-header">
          <div className="brand-row">
            <div className="shield-badge" aria-hidden="true">🛡️</div>
            <div>
              <div className="brand-name">GoldenGap <span>AI</span></div>
              <div className="brand-tag">One Tap. The Right Care.</div>
            </div>
          </div>
          {isActiveSos ? (
            <span className="status-pill pill-sos" aria-live="polite">
              {sseConnected ? "● Active SOS" : "○ SOS (Offline)"}
            </span>
          ) : (
            <span className={`status-pill ${sseConnected ? "pill-synced" : "pill-offline"}`} aria-live="polite">
              {sseConnected ? "● Desk Synced" : "○ Offline"}
            </span>
          )}
        </header>

        <div className="sim-strip">
          DEMO MODE: Fictional hospitals &amp; simulated SMS/GPS. Supplements India 112 / 108.
        </div>

        {/* Always-Visible Direct 112 / 108 Call Bar (never blocked by any form!) */}
        <div className="emergency-bar" role="region" aria-label="Direct official emergency numbers">
          <span>Emergency? Call directly:</span>
          <div className="emergency-bar-actions">
            <a className="dial-pill" href="tel:112" aria-label="Call 112 National Emergency">
              <PhoneCall size={13} aria-hidden="true" /> 112
            </a>
            <a className="dial-pill dial-108" href="tel:108" aria-label="Call 108 Ambulance">
              <PhoneCall size={13} aria-hidden="true" /> 108
            </a>
          </div>
        </div>

        {errorMsg && (
          <div className="error-toast" role="alert">
            <span>{errorMsg}</span>
            <button type="button" className="error-toast-close" aria-label="Dismiss error" onClick={onClearError}>×</button>
          </div>
        )}
        {noticeMsg && (
          <div className="notice-toast" role="status" aria-live="polite">
            <span>{noticeMsg}</span>
            <button type="button" className="error-toast-close" aria-label="Dismiss notice" onClick={onClearNotice}>×</button>
          </div>
        )}

        <main className="phone-body">
          {/* SCREEN E: LAST CLOSED AUDIT LOG */}
          {displayedClosedLog ? (
            <section className="card" aria-label="Closed incident audit log">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8 }}>
                <div>
                  <h2 className="card-title">Closed Audit Log: {displayedClosedLog.id}</h2>
                  <p className="card-sub">
                    Closed {fmtClock(displayedClosedLog.closedAtMs)} • Live coordinates redacted for privacy
                  </p>
                </div>
                <span className="pill pill-grey">CLOSED</span>
              </div>

              <div className="info-banner" style={{ marginBottom: 10 }}>
                <strong>Outcome Summary:</strong>{" "}
                Severity {displayedClosedLog.triage?.severity || "STANDARD"} ({displayedClosedLog.triage?.severityScore ?? "—"}/100) •{" "}
                Witnesses: {displayedClosedLog.witnessCount || 1} •{" "}
                Ambulance: {displayedClosedLog.ambulance?.assigned ? `${displayedClosedLog.ambulance.unitId} (${displayedClosedLog.ambulance.status})` : "Not assigned"}
              </div>

              <CorridorMap
                hospitals={hospitals}
                excludedHospitals={displayedClosedLog.excludedHospitals || excludedHospitals}
                incident={displayedClosedLog}
                ambProgress={0}
              />

              <h3 className="card-title" style={{ marginTop: 12, marginBottom: 6, fontSize: 14 }}>
                Full Server Audit Timeline
              </h3>
              {(displayedClosedLog.events || []).map((ev, i) => (
                <div key={i} className="timeline-item">
                  <span className={`tl-dot ${ev.status?.includes("FAIL") || ev.status === "DECLINED" || ev.status === "TIMED_OUT" ? "err" : ev.status === "ESCALATED" ? "warn" : ""}`} />
                  <div>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 5, alignItems: "center" }}>
                      <strong>{fmtClock(ev.atMs)}</strong>
                      <span className="small">(+{((ev.atMs - displayedClosedLog.createdAtMs) / 1000).toFixed(1)}s)</span>
                      <strong>{String(ev.step || "").replace(/_/g, " ")}</strong>
                      <span className="pill pill-grey">{ev.status}</span>
                    </div>
                    <div className="small">{ev.detail}</div>
                  </div>
                </div>
              ))}

              <button
                type="button"
                className="btn"
                style={{ marginTop: 12 }}
                onClick={() => setViewingClosedLog(false)}
              >
                Back to Incident Screen
              </button>
            </section>
          ) : isActiveSos ? (
            /* ACTIVE SOS — 5 TABS */
            <div>
              <div className="sub-tabs" role="tablist" aria-label="Active SOS sections">
                {[
                  { id: "status", label: "Status" },
                  { id: "family", label: "Family Alert" },
                  { id: "hospitals", label: "Hospitals" },
                  { id: "ambulance", label: "Ambulance" },
                  { id: "audit", label: "Audit Log" }
                ].map(t => (
                  <button
                    key={t.id}
                    id={`${idPrefix}-tab-${t.id}`}
                    type="button"
                    role="tab"
                    aria-selected={activeTab === t.id}
                    aria-controls={`${idPrefix}-panel-${t.id}`}
                    className={`sub-tab ${activeTab === t.id ? "active" : ""}`}
                    onClick={() => setActiveTab(t.id)}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              {activeTab === "status" && (
                <section
                  id={`${idPrefix}-panel-status`}
                  role="tabpanel"
                  aria-labelledby={`${idPrefix}-tab-status`}
                  className="card"
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8 }}>
                    <div>
                      <h2 className="card-title">Incident ID: {incident.id}</h2>
                      <div className="card-sub">
                        {incident.manualLandmark
                          ? `Landmark: ${incident.manualLandmark}`
                          : hasValidCoords(incident.here)
                            ? `GPS: ${incident.here.lat.toFixed(4)}, ${incident.here.lon.toFixed(4)}`
                            : "No GPS — please add a manual landmark below"}
                      </div>
                    </div>
                    <span className={`pill ${severityPillClass(incident.triage?.severity)}`}>
                      {incident.triage?.severity} ({incident.triage?.severityScore}/100)
                    </span>
                  </div>

                  {isExhausted ? (
                    <div className="err-banner" role="alert">
                      <div>
                        ✗ {incident.overallStatus === "NO_TRAUMA_MATCH_CALL_108"
                          ? "No trauma-capable hospital matched."
                          : "All sample hospitals timed out or declined."}{" "}
                        Call 112 or 108 immediately, or resubmit without re-entering details!
                      </div>
                      <button
                        type="button"
                        className="btn"
                        style={{ marginTop: 8 }}
                        disabled={resubmitting}
                        onClick={async () => {
                          setResubmitting(true);
                          try {
                            await onResubmitSos?.();
                          } finally {
                            setResubmitting(false);
                          }
                        }}
                      >
                        {resubmitting ? "Resubmitting..." : "🔄 Resubmit Request to Hospitals"}
                      </button>
                    </div>
                  ) : (
                    <div
                      aria-live="polite"
                      style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6, marginTop: 8, fontSize: 13, fontWeight: 700, color: incident.ambulance?.assigned ? "#15803d" : "#1e3a8a" }}
                    >
                      <Check size={16} aria-hidden="true" />
                      <span>
                        {isAmbCompleted
                          ? `Ambulance Completed (${incident.ambulance.unitId})`
                          : incident.ambulance?.assigned
                            ? `Ambulance Assigned (${incident.ambulance.unitId})`
                            : escalatedCount > 0
                              ? "Escalated — Awaiting Hospital Acknowledgement"
                              : "Hospital Notified — Awaiting Acknowledgement"}
                      </span>
                      {escalatedCount > 0 && (
                        <span className="pill pill-warn">Escalated x{escalatedCount}</span>
                      )}
                      {slaRemainingSec > 0 && !incident.ambulance?.assigned && (
                        <span className="pill pill-blue">SLA: {slaRemainingSec}s</span>
                      )}
                    </div>
                  )}

                  {/* 4-Circle Stepper: Sent -> Delivered -> Acknowledged -> Assigned (GoldenGap_AI.pdf p.1) */}
                  <div className="dot-stepper" aria-label="Handoff progress">
                    <div className="dot-step">
                      <div className={`dot-circle ${incident.createdAtMs ? "done" : ""}`}>
                        {incident.createdAtMs ? "✓" : "•"}
                      </div>
                      <strong>Sent</strong>
                      <div className="dot-time">{fmtClock(incident.createdAtMs)}</div>
                    </div>
                    <div className="dot-step">
                      <div className={`dot-circle ${anyDeliv ? "done" : isExhausted ? "err" : "active"}`}>
                        {anyDeliv ? "✓" : isExhausted ? "✗" : "•"}
                      </div>
                      <strong>Delivered</strong>
                      <div className="dot-time">
                        {fmtClock(
                          ackHospital?.deliveredAtMs ||
                          activeH?.deliveredAtMs ||
                          incident.hospitals?.find(h => h.deliveredAtMs)?.deliveredAtMs
                        )}
                      </div>
                    </div>
                    <div className="dot-step">
                      <div className={`dot-circle ${ackHospital ? "done" : isExhausted ? "err" : escalatedCount > 0 ? "warn" : ""}`}>
                        {ackHospital ? "✓" : isExhausted ? "✗" : escalatedCount > 0 ? "!" : "•"}
                      </div>
                      <strong>Acknowledged</strong>
                      <div className="dot-time">
                        {ackHospital ? fmtClock(ackHospital.acknowledgedAtMs) : escalatedCount > 0 ? `Retry #${incident.activeHospitalIndex + 1}` : "Pending"}
                      </div>
                    </div>
                    <div className="dot-step">
                      <div className={`dot-circle ${incident.ambulance?.assigned && incident.ambulance?.assignedAtMs ? "done" : ""}`}>
                        {incident.ambulance?.assigned && incident.ambulance?.assignedAtMs ? "✓" : "•"}
                      </div>
                      <strong>Assigned</strong>
                      <div className="dot-time">
                        {incident.ambulance?.assigned ? fmtClock(incident.ambulance.assignedAtMs) : "Pending"}
                      </div>
                    </div>
                  </div>

                  {/* Triage explainability summary */}
                  <div className="triage-explain">
                    <strong>Explainable Triage:</strong>{" "}
                    Level-{incident.triage?.requiredLevel} Trauma • {incident.triage?.vehicleType}
                    <ul>
                      {(incident.triage?.reasons || []).map((r, idx) => <li key={idx}>{r}</li>)}
                    </ul>
                  </div>

                  <CorridorMap
                    hospitals={hospitals}
                    excludedHospitals={shownExcluded}
                    incident={incident}
                    ambProgress={ambProgress}
                  />

                  <button
                    type="button"
                    className="amb-preview-btn"
                    onClick={() => setActiveTab("ambulance")}
                  >
                    <div>
                      <strong style={{ fontSize: 13.5, color: "var(--navy)" }}>
                        🚑 {incident.ambulance?.assigned
                          ? `${incident.ambulance.unitId} (${incident.ambulance.status}) — Simulated`
                          : isExhausted
                            ? "All sample hospitals exhausted — Call 112 / 108"
                            : "Awaiting Hospital Acknowledgement"}
                      </strong>
                      <div className="small">
                        {activeH ? `${activeH.name.replace(" (DEMO DATA)", "")} • ETA ~${remainingAmbEta ?? activeH.etaMin} min` : "No active hospital"}
                        {slaRemainingSec > 0 && !incident.ambulance?.assigned ? ` • ${slaRemainingSec}s SLA` : ""}
                      </div>
                    </div>
                    <span style={{ fontWeight: 800, color: "var(--blue)", fontSize: 18 }} aria-hidden="true">›</span>
                  </button>

                  {/* Manual landmark update during active SOS */}
                  <form onSubmit={handleUpdateLandmark} style={{ marginTop: 10 }}>
                    <label htmlFor={`${idPrefix}-upd-landmark`} className="field-lbl">
                      Update Manual Landmark (Active SOS Only)
                    </label>
                    <div style={{ display: "flex", gap: 6, marginTop: 4 }}>
                      <input
                        id={`${idPrefix}-upd-landmark`}
                        className="text-input-clean"
                        placeholder="e.g. Near toll plaza pillar 14, Anand"
                        value={landmarkDraft}
                        onChange={e => setLandmarkDraft(e.target.value)}
                      />
                      <button
                        type="submit"
                        className="btn btn-sm btn-outline"
                        disabled={updatingLoc || !landmarkDraft.trim()}
                      >
                        {updatingLoc ? "Saving..." : "Update"}
                      </button>
                    </div>
                  </form>

                  <div className="row" style={{ marginTop: 10 }}>
                    <a className="btn btn-red" href="tel:112"><PhoneCall size={14} aria-hidden="true" /> Call 112</a>
                    <a className="btn" href="tel:108"><PhoneCall size={14} aria-hidden="true" /> Call 108</a>
                  </div>
                  <div className="row">
                    <button type="button" className="btn btn-outline" onClick={() => setConfirmWitness(true)}>
                      Add Second Witness ({incident.witnessCount || 1})
                    </button>
                    <button type="button" className="btn btn-grey" onClick={() => setConfirmClose(true)}>
                      <XCircle size={14} aria-hidden="true" /> Close SOS
                    </button>
                  </div>
                </section>
              )}

              {activeTab === "family" && (
                <section
                  id={`${idPrefix}-panel-family`}
                  role="tabpanel"
                  aria-labelledby={`${idPrefix}-tab-family`}
                  className="card"
                >
                  <div className="card-head">
                    <div className="icon-circle"><Users size={18} aria-hidden="true" /></div>
                    <div>
                      <h2 className="card-title">Family Alert</h2>
                      <p className="card-sub">Keep your consenting family contact informed</p>
                    </div>
                  </div>
                  <div className="small">
                    <strong>To:</strong> {incident.familyAlert?.contactName || "Family Contact"} ({incident.familyAlert?.maskedPhone || "****"})<br />
                    <strong>Incident:</strong> {incident.id} •{" "}
                    <strong>Location:</strong>{" "}
                    {incident.manualLandmark || (hasValidCoords(incident.here) ? `${incident.here.lat.toFixed(4)}, ${incident.here.lon.toFixed(4)}` : "No GPS — landmark pending")}
                  </div>

                  {/* Honest SMS / Voice fallback banners */}
                  {isSmsFailed(incident.familyAlert?.smsStatus) ? (
                    <div className="err-banner" role="alert">
                      <div>✗ SMS Failed: {String(incident.familyAlert?.smsStatus || "FAILED").replace(/_/g, " ")}</div>
                      <div style={{ fontWeight: 500, marginTop: 4 }}>
                        Reason: {incident.familyAlert?.failureReason || "Gateway error / timeout"}<br />
                        Voice Fallback: <strong>{incident.familyAlert?.voiceStatus || "TRIGGERED_FALLBACK"}</strong>
                        {incident.familyAlert?.voiceMode ? ` (${incident.familyAlert.voiceMode})` : " (Browser TTS fallback — no automated server telecom call configured)"}
                      </div>
                    </div>
                  ) : isSmsDeliveredOrSent(incident.familyAlert?.smsStatus) ? (
                    <div className="ok-banner">
                      ✓ {String(incident.familyAlert.smsStatus).replace(/_/g, " ")}
                      {incident.familyAlert?.voiceStatus && (
                        <div style={{ fontWeight: 500, fontSize: 12, marginTop: 2 }}>
                          Voice Fallback: {incident.familyAlert.voiceStatus}
                          {incident.familyAlert?.voiceMode ? ` (${incident.familyAlert.voiceMode})` : ""}
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="warn-banner">
                      ⏳ {String(incident.familyAlert?.smsStatus || "PENDING").replace(/_/g, " ")}
                      <div style={{ fontWeight: 500, marginTop: 2 }}>
                        Voice Status: {incident.familyAlert?.voiceStatus || "READY"}
                        {incident.familyAlert?.voiceMode ? ` (${incident.familyAlert.voiceMode})` : ""}
                      </div>
                    </div>
                  )}

                  {(() => {
                    const mapUrl = hasValidCoords(incident.here)
                      ? `https://maps.google.com/?q=${incident.here.lat.toFixed(5)},${incident.here.lon.toFixed(5)}`
                      : `Landmark: ${incident.manualLandmark || "Unavailable"}`;
                    const txt = aiResult?.language === voiceLang && aiResult?.report
                      ? aiResult.report
                      : (incident.reports?.[voiceLang] || incident.reports?.en || "");
                    const smsBody = `Road Accident Alert!\nIncident ID: ${incident.id}\n${txt}\nLocation: ${mapUrl}`;
                    return (
                      <div>
                        <div className="sms-box">{smsBody}</div>

                        <div className="lang-row" role="group" aria-label="Alert language">
                          {[
                            { id: "en", label: "English" },
                            { id: "hi", label: "Hindi" },
                            { id: "gu", label: "Gujarati" }
                          ].map(l => (
                            <button
                              key={l.id}
                              type="button"
                              aria-pressed={voiceLang === l.id}
                              className={`lang-pill ${voiceLang === l.id ? "active" : ""}`}
                              onClick={() => setVoiceLang(l.id)}
                            >
                              {l.label}
                            </button>
                          ))}
                        </div>

                        {audioMsg && (
                          <div className="small" aria-live="polite" style={{ color: "var(--blue)", fontWeight: 700, marginBottom: 6 }}>
                            {audioMsg}
                          </div>
                        )}

                        <div className="row">
                          <button type="button" className="btn" onClick={() => speakAlertText(incident, voiceLang)}>
                            <Volume2 size={15} aria-hidden="true" /> Speak Alert
                          </button>
                          <button type="button" className="btn btn-grey" disabled={!isSpeaking} onClick={() => stopSpeaking({ userRequested: true })}>
                            <VolumeX size={15} aria-hidden="true" /> Stop Voice
                          </button>
                        </div>

                        <button
                          type="button"
                          className="btn btn-outline"
                          disabled={aiLoading}
                          onClick={() => handleGenerateAi(incident)}
                        >
                          <Sparkles size={15} aria-hidden="true" />
                          {aiLoading ? "Generating Report..." : `Generate AI Report (${voiceLang.toUpperCase()})`}
                        </button>
                        {aiResult && (
                          <div className="info-banner" style={{ marginTop: 0, marginBottom: 8 }}>
                            <strong>{aiResult.aiUsed ? "OpenAI Non-Diagnostic Report" : "Template Fallback Report"}:</strong>{" "}
                            {aiResult.fallbackReason ? `(${aiResult.fallbackReason})` : "Generated safely without PII."}
                          </div>
                        )}

                        {/* Optional sanitized native SMS composer — never echoes saved raw phone */}
                        <div className="field-group" style={{ marginTop: 6 }}>
                          <MessageSquare size={15} aria-hidden="true" />
                          <div className="field-inner">
                            <label htmlFor={`${idPrefix}-sms-opt`} className="field-lbl">
                              Optional Recipient Number (not stored or displayed)
                            </label>
                            <input
                              id={`${idPrefix}-sms-opt`}
                              type="tel"
                              inputMode="numeric"
                              maxLength={10}
                              autoComplete="off"
                              placeholder="Leave blank to pick contact in SMS app"
                              value={smsRecipientInput}
                              onChange={e => setSmsRecipientInput(e.target.value.replace(/\D/g, ""))}
                            />
                          </div>
                        </div>
                        <a
                          className="btn btn-outline"
                          href={buildSmsHref(smsBody)}
                        >
                          <MessageSquare size={15} aria-hidden="true" /> Open Native SMS App
                        </a>
                      </div>
                    );
                  })()}
                </section>
              )}

              {activeTab === "hospitals" && (
                <section
                  id={`${idPrefix}-panel-hospitals`}
                  role="tabpanel"
                  aria-labelledby={`${idPrefix}-tab-hospitals`}
                  className="card"
                >
                  <div className="card-head">
                    <div className="icon-circle"><ShieldCheck size={18} aria-hidden="true" /></div>
                    <div>
                      <h2 className="card-title">Hospital Matching (DEMO DATA)</h2>
                      <p className="card-sub">Ranked by road ETA, trauma level, ICU beds &amp; ack rate</p>
                    </div>
                  </div>
                  {(incident.hospitals || []).map((h, i) => (
                    <div key={h.id} className={`hosp-list-item ${i === incident.activeHospitalIndex ? "selected" : ""}`}>
                      <div style={{ minWidth: 0 }}>
                        <strong style={{ fontSize: 13.5, color: "var(--navy)" }}>
                          #{i + 1} {h.name}
                        </strong>
                        <div className="small" style={{ marginTop: 2 }}>
                          Level-{h.traumaLevel} Trauma • {h.roadKm} km road • ETA {h.etaMin} min • Cost {h.rankCost}
                        </div>
                        <div className="small">
                          ICU Beds: {typeof h.icuBeds === "number" ? h.icuBeds : "—"} • Ack Rate:{" "}
                          {typeof h.ackRate === "number" ? `${Math.round(h.ackRate * 100)}%` : "—"}
                        </div>
                        <div className="small">{h.edAvailability}</div>
                        {h.declineReason && (
                          <div className="small" style={{ color: "var(--red-dark)", fontWeight: 600 }}>
                            Reason: {h.declineReason}
                          </div>
                        )}
                      </div>
                      <span className={`pill ${handoffPillClass(h.handoffStatus)}`}>
                        {h.handoffStatus}
                      </span>
                    </div>
                  ))}

                  {shownExcluded.length > 0 && (
                    <div style={{ marginTop: 12 }}>
                      <h3 className="card-title" style={{ fontSize: 14, marginBottom: 6 }}>
                        Excluded Non-Trauma Clinics (DEMO DATA)
                      </h3>
                      {shownExcluded.map(ex => (
                        <div key={ex.id} className="hosp-list-item excluded">
                          <div>
                            <strong style={{ fontSize: 13, color: "#334155" }}>{ex.name}</strong>
                            <div className="small">
                              {ex.excludedReason || "Excluded — Non-trauma primary clinic"}
                            </div>
                          </div>
                          <span className="pill pill-grey">Excluded</span>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="info-banner">
                    ℹ️ If no response arrives before the SLA timeout, the server escalates automatically to the next trauma-capable hospital.
                  </div>
                </section>
              )}

              {activeTab === "ambulance" && (
                <section
                  id={`${idPrefix}-panel-ambulance`}
                  role="tabpanel"
                  aria-labelledby={`${idPrefix}-tab-ambulance`}
                  className="card"
                >
                  <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 6, marginBottom: 8 }}>
                    {isAmbCompleted ? (
                      <span className="pill pill-ok">● Ambulance Completed (Simulated)</span>
                    ) : incident.ambulance?.assigned ? (
                      <span className="pill pill-ok">● Ambulance Live (Simulated)</span>
                    ) : (
                      <span className="pill pill-warn">Awaiting Hospital Acknowledgement</span>
                    )}
                    <strong style={{ fontSize: 13, color: "var(--navy)" }}>
                      {incident.ambulance?.assigned
                        ? `${incident.ambulance.unitId} • ETA: ${remainingAmbEta !== null ? `${remainingAmbEta} min` : "—"}`
                        : "Not Assigned Yet"}
                    </strong>
                  </div>

                  <CorridorMap
                    hospitals={hospitals}
                    excludedHospitals={shownExcluded}
                    incident={incident}
                    ambProgress={ambProgress}
                  />

                  <div className="amb-steps-6" aria-label="Ambulance dispatch stages (simulated)">
                    {ALL_AMB_STAGES.map((st, idx) => {
                      const curIdx = ALL_AMB_STAGES.indexOf(incident.ambulance?.status || "Requested");
                      const isDone = isAmbCompleted ? true : (incident.ambulance?.assigned ? idx < curIdx : idx === 0);
                      const isCur = !isAmbCompleted && (incident.ambulance?.assigned ? idx === curIdx : idx === 0);
                      return (
                        <div
                          key={st}
                          className={`amb-step-pill ${isCur ? "current" : isDone ? "done" : ""}`}
                        >
                          {isDone ? "✓ " : ""}{st}
                        </div>
                      );
                    })}
                  </div>
                  <div className="small" style={{ marginTop: 8 }}>
                    Simulated ambulance tracking — never marks an ambulance Assigned until a hospital explicitly acknowledges.
                  </div>
                </section>
              )}

              {activeTab === "audit" && (
                <section
                  id={`${idPrefix}-panel-audit`}
                  role="tabpanel"
                  aria-labelledby={`${idPrefix}-tab-audit`}
                  className="card"
                >
                  <h2 className="card-title" style={{ marginBottom: 8 }}>Server Audit Timeline</h2>
                  {(incident.events || []).map((ev, i) => (
                    <div key={i} className="timeline-item">
                      <span className={`tl-dot ${ev.status?.includes("FAIL") || ev.status === "DECLINED" || ev.status === "TIMED_OUT" ? "err" : ev.status === "ESCALATED" ? "warn" : ""}`} />
                      <div>
                        <div style={{ display: "flex", flexWrap: "wrap", gap: 5, alignItems: "center" }}>
                          <strong>{fmtClock(ev.atMs)}</strong>
                          <span className="small">(+{((ev.atMs - incident.createdAtMs) / 1000).toFixed(1)}s)</span>
                          <strong>{String(ev.step || "").replace(/_/g, " ")}</strong>
                          <span className="pill pill-grey">{ev.status}</span>
                        </div>
                        <div className="small">{ev.detail}</div>
                      </div>
                    </div>
                  ))}
                </section>
              )}
            </div>
          ) : editing ? (
            /* SCREEN A: USER REGISTRATION */
            <form className="card" onSubmit={submitProfile} noValidate>
              <div className="card-head">
                <div className="icon-circle"><User size={18} aria-hidden="true" /></div>
                <div>
                  <h2 className="card-title">User Registration</h2>
                  <p className="card-sub">Register once for faster emergency response</p>
                </div>
              </div>

              {sampleLoadedHint && (
                <div className="warn-banner">
                  Fictional DEMO data filled. Review details and explicitly tick consent below to continue.
                </div>
              )}

              <div className="field-group">
                <User size={16} aria-hidden="true" />
                <div className="field-inner">
                  <label htmlFor={`${idPrefix}-reg-name`} className="field-lbl">Full Name *</label>
                  <input
                    id={`${idPrefix}-reg-name`}
                    required
                    placeholder="Enter full name"
                    value={draft.name}
                    onChange={e => setDraft({ ...draft, name: e.target.value })}
                  />
                </div>
              </div>
              {formErrors.name && <div className="field-err" role="alert">{formErrors.name}</div>}

              <div className="field-group">
                <Droplets size={16} aria-hidden="true" />
                <div className="field-inner">
                  <label htmlFor={`${idPrefix}-reg-blood`} className="field-lbl">Blood Group (Optional)</label>
                  <select
                    id={`${idPrefix}-reg-blood`}
                    value={draft.blood}
                    onChange={e => setDraft({ ...draft, blood: e.target.value })}
                  >
                    {BLOOD_GROUPS.map(bg => (
                      <option key={bg || "none"} value={bg}>
                        {bg || "Not specified (Optional)"}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="field-group">
                <Users size={16} aria-hidden="true" />
                <div className="field-inner">
                  <label htmlFor={`${idPrefix}-reg-fam`} className="field-lbl">Emergency Contact Name *</label>
                  <input
                    id={`${idPrefix}-reg-fam`}
                    required
                    placeholder="Family member name"
                    value={draft.fam}
                    onChange={e => setDraft({ ...draft, fam: e.target.value })}
                  />
                </div>
              </div>
              {formErrors.fam && <div className="field-err" role="alert">{formErrors.fam}</div>}

              <div className="field-group">
                <Users size={16} aria-hidden="true" />
                <div className="field-inner">
                  <label htmlFor={`${idPrefix}-reg-rel`} className="field-lbl">Relationship *</label>
                  <select
                    id={`${idPrefix}-reg-rel`}
                    value={draft.rel}
                    onChange={e => setDraft({ ...draft, rel: e.target.value })}
                  >
                    {RELATIONSHIPS.map(r => <option key={r} value={r}>{r}</option>)}
                  </select>
                </div>
              </div>
              {formErrors.rel && <div className="field-err" role="alert">{formErrors.rel}</div>}

              <div className="field-group">
                <Phone size={16} aria-hidden="true" />
                <div className="field-inner">
                  <label htmlFor={`${idPrefix}-reg-mob`} className="field-lbl">Emergency Contact Mobile (10-digit Indian) *</label>
                  <input
                    id={`${idPrefix}-reg-mob`}
                    type="tel"
                    inputMode="numeric"
                    maxLength={10}
                    autoComplete="off"
                    required
                    placeholder="e.g. 9800011223"
                    value={draft.mob}
                    onChange={e => {
                      setDraft({ ...draft, mob: e.target.value.replace(/\D/g, "") });
                      setOtpSent(false);
                      setOtpVerified(false);
                      setOtpCode("");
                      setDemoOtpHint("");
                      setOtpError("");
                    }}
                  />
                </div>
                <button
                  type="button"
                  className="btn btn-outline"
                  style={{ width: "auto", padding: "6px 10px", fontSize: 12, marginBottom: 0 }}
                  onClick={handleSendOtp}
                  disabled={otpSending || otpVerified}
                >
                  {otpVerified ? "Verified ✓" : otpSending ? "Sending..." : otpSent ? "Resend OTP" : "Send OTP"}
                </button>
              </div>
              {formErrors.mob && <div className="field-err" role="alert">{formErrors.mob}</div>}
              {demoOtpHint && <div className="warn-banner" role="status">{demoOtpHint}</div>}
              {otpSent && !otpVerified && (
                <div className="row" style={{ marginBottom: 8, alignItems: "center" }}>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    placeholder="Enter 6-digit OTP"
                    value={otpCode}
                    onChange={e => setOtpCode(e.target.value.replace(/\D/g, ""))}
                    style={{ flex: 1, padding: "8px 10px", borderRadius: 8, border: "1px solid var(--border)" }}
                  />
                  <button
                    type="button"
                    className="btn"
                    style={{ width: "auto", padding: "8px 14px", marginBottom: 0 }}
                    onClick={handleVerifyOtp}
                    disabled={otpVerifying}
                  >
                    {otpVerifying ? "Verifying..." : "Verify OTP"}
                  </button>
                </div>
              )}
              {(otpError || formErrors.otp) && <div className="field-err" role="alert">{otpError || formErrors.otp}</div>}

              <div className="field-group">
                <Phone size={16} aria-hidden="true" />
                <div className="field-inner">
                  <label htmlFor={`${idPrefix}-reg-alt`} className="field-lbl">Alternate Family Phone (Optional)</label>
                  <input
                    id={`${idPrefix}-reg-alt`}
                    type="tel"
                    inputMode="numeric"
                    maxLength={10}
                    autoComplete="off"
                    placeholder="Optional 10-digit mobile"
                    value={draft.alt}
                    onChange={e => setDraft({ ...draft, alt: e.target.value.replace(/\D/g, "") })}
                  />
                </div>
              </div>
              {formErrors.alt && <div className="field-err" role="alert">{formErrors.alt}</div>}

              <label className="toggle-row" htmlFor={`${idPrefix}-reg-consent`}>
                <ShieldCheck size={18} style={{ color: "var(--blue)", flexShrink: 0 }} aria-hidden="true" />
                <span style={{ flex: 1 }}>
                  <strong>Share your location ONLY during an active SOS</strong><br />
                  <span className="small">Allow emergency alerts to your consenting family contact and masked phone storage.</span>
                </span>
                <input
                  id={`${idPrefix}-reg-consent`}
                  type="checkbox"
                  checked={Boolean(draft.consent)}
                  onChange={e => setDraft({ ...draft, consent: e.target.checked })}
                  style={{ width: 18, height: 18, flexShrink: 0 }}
                />
              </label>
              {formErrors.consent && <div className="field-err" role="alert">{formErrors.consent}</div>}

              <button type="submit" className="btn" disabled={savingProfile}>
                {savingProfile ? "Saving..." : "Save Profile"}
              </button>
              <button type="button" className="btn btn-outline" onClick={fillSampleProfile}>
                Fill Sample Profile (Demo)
              </button>
              {profile && (
                <button type="button" className="btn btn-grey" onClick={() => setEditing(false)}>
                  Cancel Editing
                </button>
              )}
            </form>
          ) : countdown !== null ? (
            /* SCREEN B: 4-SECOND SOS COUNTDOWN */
            <section className="card countdown-card" aria-live="polite">
              <AlertTriangle size={48} color="#dc2626" style={{ margin: "0 auto" }} aria-hidden="true" />
              <div className="countdown-title">Sending SOS in {countdown}s</div>
              <p className="small">Tap below if triggered by mistake.</p>
              <button
                type="button"
                className="btn btn-grey"
                style={{ marginTop: 10 }}
                onClick={() => {
                  const elapsed = countdownStartedAtMs ? Math.max(0, Date.now() - countdownStartedAtMs) : 0;
                  setCountdown(null);
                  setCountdownStartedAtMs(null);
                  onCancelSos(elapsed);
                }}
              >
                Cancel False Alarm
              </button>
              <div className="row" style={{ marginTop: 14 }}>
                <a className="btn btn-red" href="tel:112"><PhoneCall size={14} aria-hidden="true" /> Call 112</a>
                <a className="btn" href="tel:108"><PhoneCall size={14} aria-hidden="true" /> Call 108</a>
              </div>
            </section>
          ) : (
            /* SCREEN 3: INCIDENT DETAILS & SOS ACTIVATION */
            <section className="card">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
                <div className="card-head" style={{ marginBottom: 0 }}>
                  <div className="icon-circle"><ShieldCheck size={18} aria-hidden="true" /></div>
                  <div>
                    <h2 className="card-title">Incident Details</h2>
                    <p className="card-sub">
                      Reporter: {profile?.name} • Contact: {profile?.maskedMob || "Masked"}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setEditing(true)}
                  className="btn btn-sm btn-outline"
                >
                  Edit
                </button>
              </div>

              <div className="type-grid" role="group" aria-label="Who is affected">
                {[
                  { id: "self", icon: "🚑", label: "Accident (Victim)" },
                  { id: "other", icon: "👥", label: "Witness (Bystander)" },
                  { id: "others", icon: "👤", label: "Others" }
                ].map(item => (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={formState.who === item.id}
                    className={`type-card ${formState.who === item.id ? "active" : ""}`}
                    onClick={() => setFormState({ ...formState, who: item.id })}
                  >
                    <div style={{ fontSize: 20, marginBottom: 3 }} aria-hidden="true">{item.icon}</div>
                    {item.label}
                  </button>
                ))}
              </div>

              {/* GPS Status & Road Type */}
              <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12.5, marginBottom: 6 }}>
                <MapPin size={15} color={formState.gpsReal ? "#16a34a" : "#d97706"} aria-hidden="true" />
                <span>
                  <strong>{formState.gpsReal ? "Live GPS" : formState.presetLabel ? "Demo Preset" : "No GPS"}:</strong>{" "}
                  {formState.gpsStatusText}
                </span>
              </div>
              <button type="button" className="btn" onClick={onRefreshGps}>
                <Navigation size={14} aria-hidden="true" /> Use Current Location
              </button>

              <div className="field-group" style={{ marginTop: 4 }}>
                <MapPin size={15} aria-hidden="true" />
                <div className="field-inner">
                  <label htmlFor={`${idPrefix}-inc-landmark`} className="field-lbl">Manual Landmark (Fallback / Extra Detail)</label>
                  <input
                    id={`${idPrefix}-inc-landmark`}
                    placeholder="e.g. Near Charusat / NH-48 Anand"
                    value={formState.manualLandmark}
                    onChange={e => setFormState({ ...formState, manualLandmark: e.target.value })}
                  />
                </div>
              </div>

              <div className="row">
                <div className="field-group">
                  <div className="field-inner">
                    <label htmlFor={`${idPrefix}-inc-road`} className="field-lbl">Road Type</label>
                    <select
                      id={`${idPrefix}-inc-road`}
                      value={formState.roadType}
                      onChange={e => setFormState({ ...formState, roadType: e.target.value })}
                    >
                      <option value="highway">NH-48 / State Highway</option>
                      <option value="rural">Rural / Village Link Road</option>
                    </select>
                  </div>
                </div>
                <div className="field-group">
                  <div className="field-inner">
                    <label htmlFor={`${idPrefix}-inc-count`} className="field-lbl">Affected Persons</label>
                    <input
                      id={`${idPrefix}-inc-count`}
                      placeholder="unknown"
                      value={formState.affectedPersons}
                      onChange={e => setFormState({ ...formState, affectedPersons: e.target.value })}
                    />
                  </div>
                </div>
              </div>

              {/* Quick-Tap Triage Chips */}
              <div className="field-lbl" style={{ marginTop: 4 }}>Quick-Tap Triage Cues (Optional — never delays 112/108)</div>
              <div className="chip-row" role="group" aria-label="Quick-tap triage cues">
                {TRIAGE_FLAGS.map(f => (
                  <button
                    key={f.key}
                    type="button"
                    aria-pressed={Boolean(formState.flags?.[f.key])}
                    className={`triage-chip ${formState.flags?.[f.key] ? "on" : ""}`}
                    onClick={() => toggleFlag(f.key)}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              {/* Optional note + honest Web Speech API dictation */}
              <label htmlFor={`${idPrefix}-inc-note`} className="field-lbl">Optional Short Note (Non-Diagnostic)</label>
              <textarea
                id={`${idPrefix}-inc-note`}
                className="textarea-clean"
                placeholder="e.g. Two-wheeler hit near crossing, rider unresponsive..."
                value={formState.note}
                onChange={e => setFormState({ ...formState, note: e.target.value })}
              />
              <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
                <button
                  type="button"
                  className={`btn btn-sm ${listening ? "btn-red" : "btn-outline"}`}
                  disabled={!sttSupported}
                  onClick={toggleDictation}
                >
                  {listening ? <MicOff size={14} aria-hidden="true" /> : <Mic size={14} aria-hidden="true" />}
                  {listening ? "Stop Mic" : "Voice Note"}
                </button>
                <span className="small">
                  {sttSupported
                    ? (sttMsg || "Tap to dictate using browser speech recognition.")
                    : "Voice dictation unavailable in this browser — type note or use keyboard mic."}
                </span>
              </div>

              {/* Live Triage Explainability Card */}
              <div className="triage-explain" aria-live="polite">
                <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
                  <span className={`pill ${severityPillClass(liveTriage.severity)}`}>
                    {liveTriage.severity} ({liveTriage.severityScore}/100)
                  </span>
                  <strong>Level-{liveTriage.requiredLevel} Trauma</strong>
                  <span className="small">• {liveTriage.vehicleType}</span>
                </div>
                <ul>
                  {(liveTriage.reasons || []).map((r, i) => <li key={i}>{r}</li>)}
                </ul>
              </div>

              {/* Collapsible Demo Simulation Options */}
              <details className="details-panel">
                <summary>Demo Simulation Options</summary>
                <div className="details-body">
                  {Object.keys(presets).length > 0 && (
                    <div style={{ marginBottom: 8 }}>
                      <div className="small" style={{ fontWeight: 700, marginBottom: 4 }}>
                        Load Demo Corridor Preset (uses fictional coordinates):
                      </div>
                      <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                        {Object.values(presets).map(pr => (
                          <button
                            key={pr.id}
                            type="button"
                            className="btn btn-sm btn-outline"
                            onClick={() => onSelectPreset(pr)}
                          >
                            {pr.label} (DEMO)
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  <label className="small" style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 5, cursor: "pointer" }}>
                    <input
                      type="checkbox"
                      checked={Boolean(formState.forceNoReplyFirst)}
                      onChange={e => setFormState({ ...formState, forceNoReplyFirst: e.target.checked })}
                      style={{ width: 16, height: 16 }}
                    />
                    <span>Simulate Hospital #1 timeout (auto-escalate)</span>
                  </label>
                  <label className="small" style={{ display: "flex", gap: 8, alignItems: "center", cursor: "pointer" }}>
                    <input
                      type="checkbox"
                      checked={Boolean(formState.forceSmsFail)}
                      onChange={e => setFormState({ ...formState, forceSmsFail: e.target.checked })}
                      style={{ width: 16, height: 16 }}
                    />
                    <span>Simulate Family SMS failure (triggers voice fallback)</span>
                  </label>
                </div>
              </details>

              <button
                type="button"
                className="btn btn-sos"
                onClick={() => {
                  setCountdownStartedAtMs(Date.now());
                  setCountdown(4);
                }}
              >
                <Send size={16} aria-hidden="true" /> Submit Incident (4s SOS)
              </button>

              <div className="row" style={{ marginTop: 2 }}>
                <a className="btn btn-red" href="tel:112"><PhoneCall size={14} aria-hidden="true" /> Call 112</a>
                <a className="btn" href="tel:108"><PhoneCall size={14} aria-hidden="true" /> Call 108</a>
              </div>

              {lastClosedIncident && (
                <button
                  type="button"
                  className="btn btn-outline"
                  style={{ marginTop: 4 }}
                  onClick={() => setViewingClosedLog(true)}
                >
                  <FileText size={14} aria-hidden="true" /> View Last Closed Audit Log ({lastClosedIncident.id})
                </button>
              )}
            </section>
          )}
        </main>

        <footer className="portal-footer">
          Hospital / Dispatch Staff?{" "}
          <a
            href="/hospital"
            onClick={e => {
              if (onNavigate && !e.metaKey && !e.ctrlKey && !e.shiftKey) {
                e.preventDefault();
                onNavigate("/hospital");
              }
            }}
          >
            Open Hospital Coordinator Portal →
          </a>
        </footer>
      </div>

      {/* Duplicate Pre-Submit Alertdialog */}
      {duplicatePrompt && (
        <div className="modal-backdrop">
          <div className="modal-dialog" role="alertdialog" aria-modal="true" aria-labelledby={`${idPrefix}-dup-title`}>
            <h3 id={`${idPrefix}-dup-title`} className="card-title" style={{ marginBottom: 6 }}>
              Nearby Active Incident Detected
            </h3>
            <p className="small" style={{ marginTop: 0 }}>
              Active incident <strong>{duplicatePrompt.match.id}</strong> is nearby (≤150m, within 180s).
              Merge your report into it or create a separate incident?
            </p>
            <div className="row" style={{ marginTop: 10 }}>
              <button
                type="button"
                className="btn btn-green"
                onClick={async () => {
                  const ctx = duplicatePrompt;
                  setDuplicatePrompt(null);
                  await onTriggerSos({
                    language: voiceLang,
                    mergeDecision: "merge",
                    clientMetrics: ctx.clientMetrics
                  });
                }}
              >
                Merge with {duplicatePrompt.match.id}
              </button>
              <button
                type="button"
                className="btn btn-outline"
                onClick={async () => {
                  const ctx = duplicatePrompt;
                  setDuplicatePrompt(null);
                  await onTriggerSos({
                    language: voiceLang,
                    mergeDecision: "separate",
                    clientMetrics: ctx.clientMetrics
                  });
                }}
              >
                Create Separate
              </button>
            </div>
            <button type="button" className="btn btn-grey" style={{ marginTop: 4 }} onClick={() => setDuplicatePrompt(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Add Second Witness Alertdialog */}
      {confirmWitness && incident && (
        <div className="modal-backdrop">
          <div className="modal-dialog" role="alertdialog" aria-modal="true" aria-labelledby={`${idPrefix}-wit-title`}>
            <h3 id={`${idPrefix}-wit-title`} className="card-title" style={{ marginBottom: 6 }}>
              Confirm Duplicate Witness Report
            </h3>
            <p className="small" style={{ marginTop: 0 }}>
              Nearby incident <strong>{incident.id}</strong> is active. Merge this witness report or create a separate incident?
            </p>
            <label htmlFor={`${idPrefix}-wit-note`} className="field-lbl">Optional Witness Note</label>
            <input
              id={`${idPrefix}-wit-note`}
              className="text-input-clean"
              style={{ marginTop: 4, marginBottom: 10 }}
              placeholder="e.g. Second bystander confirms two-wheeler crash"
              value={witnessNote}
              onChange={e => setWitnessNote(e.target.value)}
            />
            <div className="row">
              <button
                type="button"
                className="btn btn-green"
                onClick={async () => {
                  const noteVal = witnessNote.trim();
                  setWitnessNote("");
                  setConfirmWitness(false);
                  await onAddWitness("merge", noteVal);
                }}
              >
                Confirm Merge
              </button>
              <button
                type="button"
                className="btn btn-outline"
                onClick={async () => {
                  const noteVal = witnessNote.trim();
                  setWitnessNote("");
                  setConfirmWitness(false);
                  await onAddWitness("separate", noteVal);
                }}
              >
                Create Separate
              </button>
            </div>
            <button type="button" className="btn btn-grey" style={{ marginTop: 4 }} onClick={() => setConfirmWitness(false)}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Close SOS Confirmation Alertdialog */}
      {confirmClose && incident && (
        <div className="modal-backdrop">
          <div className="modal-dialog" role="alertdialog" aria-modal="true" aria-labelledby={`${idPrefix}-cls-title`}>
            <h3 id={`${idPrefix}-cls-title`} className="card-title" style={{ marginBottom: 6 }}>
              Close Incident {incident.id}?
            </h3>
            <p className="small" style={{ marginTop: 0 }}>
              Closing stops live location sharing and redacts exact GPS coordinates while preserving the full audit log.
            </p>
            <div className="row" style={{ marginTop: 10 }}>
              <button
                type="button"
                className="btn btn-red"
                onClick={async () => {
                  setConfirmClose(false);
                  await onCloseSos();
                }}
              >
                Confirm Close SOS
              </button>
              <button type="button" className="btn btn-outline" onClick={() => setConfirmClose(false)}>
                Keep Active
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
