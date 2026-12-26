import React, { useState, useEffect, useRef } from "react";
import { PhoneCall, Mic, MapPin, ShieldAlert, Volume2, Users, RotateCcw, MessageSquare } from "lucide-react";

const TRIAGE_FLAGS = [
  { key: "unconscious", label: "Unconscious" },
  { key: "bleeding", label: "Heavy Bleeding" },
  { key: "trapped", label: "Trapped" },
  { key: "multiVictim", label: "2+ Victims" },
  { key: "helmetless", label: "Two-Wheeler" }
];

export default function VictimApp({
  profile,
  sampleProfile,
  onSaveProfile,
  formState,
  setFormState,
  liveTriage,
  incident,
  ambProgress,
  slaRemainingSec,
  onTriggerSos,
  onCancelSos,
  onAddWitness,
  onCloseSos,
  onRefreshGps
}) {
  const [editing, setEditing] = useState(!profile);
  const [draft, setDraft] = useState(
    profile || { name: "", blood: "", fam: "", rel: "", mob: "", alt: "", consent: false }
  );
  const [countdown, setCountdown] = useState(null);
  const [voiceLang, setVoiceLang] = useState("en");
  const [audioMsg, setAudioMsg] = useState("");
  const [confirmWitness, setConfirmWitness] = useState(false);
  const timerRef = useRef(null);

  useEffect(() => {
    setEditing(!profile);
    if (profile) setDraft({ ...profile, consent: true });
  }, [profile]);

  useEffect(() => {
    if (countdown === null) return;
    if (countdown === 0) {
      setCountdown(null);
      onTriggerSos();
      return;
    }
    timerRef.current = setTimeout(() => setCountdown(c => (c !== null ? c - 1 : null)), 1000);
    return () => clearTimeout(timerRef.current);
  }, [countdown, onTriggerSos]);

  function fillSampleProfile() {
    setDraft({ ...sampleProfile, consent: true });
  }

  function submitProfile(e) {
    e.preventDefault();
    onSaveProfile({
      name: draft.name.trim(),
      blood: draft.blood.trim(),
      fam: draft.fam.trim(),
      rel: draft.rel.trim(),
      mob: draft.mob.trim(),
      alt: draft.alt.trim()
    });
    setEditing(false);
  }

  function toggleFlag(key) {
    setFormState(prev => ({
      ...prev,
      flags: { ...prev.flags, [key]: !prev.flags[key] }
    }));
  }

  function startDictation() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      setFormState(prev => ({
        ...prev,
        note: "Two-wheeler collision near Chikhodra crossing, rider unresponsive."
      }));
      return;
    }
    const rec = new SR();
    rec.lang = "en-IN";
    rec.onresult = ev => {
      setFormState(prev => ({ ...prev, note: ev.results[0][0].transcript }));
    };
    rec.start();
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

  function speakAlert() {
    if (!incident) return;
    playChime();
    if (!window.speechSynthesis) {
      setAudioMsg("Alert chime played (browser speech synthesis unavailable).");
      return;
    }
    const voices = window.speechSynthesis.getVoices ? window.speechSynthesis.getVoices() : [];
    const hasLang = voices.length === 0 || voices.some(v => (v.lang || "").toLowerCase().startsWith(voiceLang));
    const text = hasLang ? (incident.reports?.[voiceLang] || incident.reports?.en || "") : (incident.reports?.en || "");
    const langCode = hasLang ? (voiceLang === "hi" ? "hi-IN" : voiceLang === "gu" ? "gu-IN" : "en-IN") : "en-US";

    setAudioMsg(
      hasLang
        ? `Speaking (${voiceLang.toUpperCase()})...`
        : `Playing English audio fallback (${voiceLang.toUpperCase()} TTS voice not installed in browser)`
    );

    const u = new SpeechSynthesisUtterance(text);
    u.lang = langCode;
    u.onend = () => setAudioMsg("Voice alert finished.");
    u.onerror = () => setAudioMsg("Alert chime played (TTS voice unavailable on this browser).");
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(u);
  }

  function openSimulatedSms(smsBody) {
    const num = incident?.profile?.mob || "";
    const sep = /iPad|iPhone|iPod/.test(navigator.userAgent) ? "&" : "?";
    window.alert(`SIMULATED SMS (Hackathon Demo):\nTo: ${num}\n\n${smsBody}\n\nOpening device SMS link if supported.`);
    if (num) {
      const a = document.createElement("a");
      a.href = `sms:${num}${sep}body=${encodeURIComponent(smsBody)}`;
      a.click();
    }
  }

  function dialOfficial(num) {
    window.alert(`Official Emergency Dialer Option: ${num}\n\nOn a mobile phone, this opens the device dialer for ${num}. This demo is not integrated with government dispatch.`);
  }

  if (incident && incident.overallStatus !== "CLOSED") {
    const activeH = incident.hospitals[incident.activeHospitalIndex];
    const anyDeliv = incident.hospitals.some(h => h.deliveredAtMs);
    const anyAck = incident.hospitals.some(h => h.handoffStatus === "ACKNOWLEDGED");
    const anyEsc = incident.hospitals.some(h => h.handoffStatus === "TIMED_OUT" || h.handoffStatus === "DECLINED");
    const sevCls = incident.triage.severity === "CRITICAL" ? "pill-crit" : incident.triage.severity === "URGENT" ? "pill-urg" : "pill-std";
    const mapUrl = `https://maps.google.com/?q=${incident.here.lat.toFixed(5)},${incident.here.lon.toFixed(5)}`;
    const reportText = incident.reports?.[voiceLang] || incident.reports?.en || "";
    const smsText = `To: ${incident.familyAlert.contactName} (${incident.familyAlert.maskedPhone})\nGoldenGap ${incident.id} [${incident.triage.severity}]\n${reportText}\nLocation: ${mapUrl}\nStatus: ${incident.ambulance.assigned ? `${incident.ambulance.unitId} (${incident.ambulance.status})` : "Awaiting hospital confirmation"} [SIMULATED]`;

    return (
      <div>
        <div className="card">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <h3 style={{ margin: 0 }}>{incident.id} ({incident.witnessCount} reporter{incident.witnessCount > 1 ? "s" : ""})</h3>
            <span className={`pill ${sevCls}`}>{incident.triage.severity} {incident.triage.severityScore}/100</span>
          </div>

          <div className="stepper">
            <div className="step-box done">1. Sent</div>
            <div className={`step-box ${anyDeliv ? "done" : "active"}`}>2. Delivered</div>
            <div className={`step-box ${anyAck ? "done" : anyEsc ? "warn" : "active"}`}>
              {anyAck ? "3. Acked" : anyEsc ? "3. Escalated" : "3. Waiting"}
            </div>
            <div className={`step-box ${incident.ambulance.assigned ? "done" : ""}`}>4. Assigned</div>
          </div>

          <p className="small" style={{ margin: "6px 0" }}>
            {activeH
              ? `Hospital: ${activeH.name} (${activeH.roadKm} km road, ~${activeH.etaMin} min) • Status: ${activeH.handoffStatus}`
              : "No trauma hospital replied — call 108 / 112 directly."}
          </p>

          <p style={{ fontWeight: 700, color: "var(--navy)", margin: "6px 0" }}>
            {incident.ambulance.status === "Arrived"
              ? `${incident.ambulance.unitId} arrived at scene (SIMULATED).`
              : incident.ambulance.assigned
                ? `${incident.ambulance.unitId} (${incident.ambulance.status}) — Est. ${Math.max(1, Math.ceil(incident.ambulance.etaMin * (1 - ambProgress)))} min (SIMULATED)`
                : incident.overallStatus === "ALL_HOSPITALS_EXHAUSTED_CALL_108"
                  ? "All sample hospitals timed out. Dial 108 / 112 immediately."
                  : `Awaiting hospital acknowledgement... ${slaRemainingSec > 0 ? `(${slaRemainingSec}s SLA)` : ""}`}
          </p>

          {confirmWitness && (
            <div className="confirm-box">
              <strong>Confirm Duplicate Check:</strong> Active incident <strong>{incident.id}</strong> is nearby (within 150m). Merge witness report or create separate?
              <div className="row" style={{ marginTop: 6 }}>
                <button type="button" className="btn btn-green" onClick={() => { setConfirmWitness(false); onAddWitness("merge"); }}>
                  Confirm Merge
                </button>
                <button type="button" className="btn btn-outline" onClick={() => { setConfirmWitness(false); onAddWitness("separate"); }}>
                  Create Separate
                </button>
                <button type="button" className="btn btn-grey" onClick={() => setConfirmWitness(false)}>
                  Cancel
                </button>
              </div>
            </div>
          )}

          <div className="row">
            <button type="button" className="btn btn-outline" onClick={() => setConfirmWitness(true)}>
              <Users size={14} /> Add Second Witness
            </button>
            <button type="button" className="btn btn-grey" onClick={onCloseSos}>
              Close SOS
            </button>
          </div>
          <div className="row">
            <button type="button" className="btn" onClick={() => dialOfficial("112")}>
              <PhoneCall size={14} /> Call 112
            </button>
            <button type="button" className="btn" onClick={() => dialOfficial("108")}>
              <PhoneCall size={14} /> Call 108
            </button>
          </div>
        </div>

        <div className="card">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <h3 style={{ margin: 0 }}>Family Alert (Simulated)</h3>
            <span className={`pill ${incident.familyAlert.smsStatus === "SIMULATED_DELIVERED" ? "pill-ok" : incident.familyAlert.smsStatus === "SIMULATED_FAILED" ? "pill-crit" : "pill-urg"}`}>
              {incident.familyAlert.smsStatus.replace(/_/g, " ")}
            </span>
          </div>
          <div className="small" style={{ marginTop: 4 }}>
            Contact: <strong>{incident.familyAlert.contactName}</strong> ({incident.familyAlert.maskedPhone}) • Reporter: {incident.profile.name}
          </div>
          <pre>{smsText}</pre>
          <div className="chips">
            {[
              { code: "en", label: "English" },
              { code: "hi", label: "Hindi" },
              { code: "gu", label: "Gujarati" }
            ].map(l => (
              <span key={l.code} className={`chip ${voiceLang === l.code ? "blue-on" : ""}`} onClick={() => setVoiceLang(l.code)}>
                {l.label}
              </span>
            ))}
          </div>
          {audioMsg && <div className="small" style={{ color: "var(--blue)", fontWeight: 600, marginBottom: 4 }}>{audioMsg}</div>}
          <div className="row">
            <button type="button" className="btn" onClick={speakAlert}>
              <Volume2 size={15} /> Speak Alert
            </button>
            <button type="button" className="btn btn-outline" onClick={() => openSimulatedSms(smsText)}>
              <MessageSquare size={15} /> Open SMS App
            </button>
          </div>
        </div>

        <div className="card">
          <h3>Server Audit Timeline</h3>
          <pre className="log-box">
            {incident.events.map(ev => {
              const sec = ((ev.atMs - incident.createdAtMs) / 1000).toFixed(1).padStart(5, " ");
              return `+${sec}s  [${ev.step}] (${ev.status}) ${ev.detail}`;
            }).join("\n")}
          </pre>
        </div>
      </div>
    );
  }

  if (editing) {
    return (
      <form className="card" onSubmit={submitProfile}>
        <h3>Register once (saved locally &amp; SQLite)</h3>
        <button type="button" className="btn btn-outline" onClick={fillSampleProfile}>
          Fill Sample Profile (Fictional Demo Data)
        </button>
        <input placeholder="Full name" required value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} />
        <input placeholder="Blood group (optional, e.g. O+)" value={draft.blood} onChange={e => setDraft({ ...draft, blood: e.target.value })} />
        <input placeholder="Emergency contact name" required value={draft.fam} onChange={e => setDraft({ ...draft, fam: e.target.value })} />
        <input placeholder="Relationship (e.g. Mother, Spouse)" required value={draft.rel} onChange={e => setDraft({ ...draft, rel: e.target.value })} />
        <input placeholder="Emergency contact phone (10 digits)" pattern="[0-9]{10}" required value={draft.mob} onChange={e => setDraft({ ...draft, mob: e.target.value })} />
        <label className="small" style={{ display: "flex", gap: 8, alignItems: "flex-start", margin: "6px 0" }}>
          <input type="checkbox" required checked={Boolean(draft.consent)} onChange={e => setDraft({ ...draft, consent: e.target.checked })} style={{ width: "auto", marginTop: 2 }} />
          <span>Consent toggle: allow emergency notifications and GPS sharing during an active SOS only.</span>
        </label>
        <button className="btn" type="submit">Save Profile</button>
      </form>
    );
  }

  if (countdown !== null) {
    return (
      <div className="card">
        <h3 style={{ color: "var(--red)", fontSize: 22, textAlign: "center" }}>Sending SOS in {countdown}s</h3>
        <p className="small" style={{ textAlign: "center" }}>Tap below if triggered by mistake.</p>
        <button
          type="button"
          className="btn btn-grey"
          onClick={() => {
            setCountdown(null);
            onCancelSos();
          }}
        >
          <RotateCcw size={15} /> Cancel False Alarm
        </button>
        <div className="row" style={{ marginTop: 8 }}>
          <button type="button" className="btn" onClick={() => dialOfficial("112")}>Call 112</button>
          <button type="button" className="btn" onClick={() => dialOfficial("108")}>Call 108</button>
        </div>
      </div>
    );
  }

  const sevCls = liveTriage.severity === "CRITICAL" ? "pill-crit" : liveTriage.severity === "URGENT" ? "pill-urg" : "pill-std";

  return (
    <div className="card">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <h3 style={{ margin: 0 }}>Hello, {profile.name}</h3>
        <button type="button" className="btn-outline" onClick={() => setEditing(true)} style={{ padding: "4px 8px", borderRadius: 6, fontSize: 12, cursor: "pointer" }}>
          Edit
        </button>
      </div>

      <p className="small" style={{ margin: "6px 0" }}>{formState.gpsStatusText}</p>
      <div className="row">
        <button type="button" className="btn btn-outline" onClick={onRefreshGps}>
          <MapPin size={14} /> Refresh GPS
        </button>
        <select value={formState.roadType} onChange={e => setFormState({ ...formState, roadType: e.target.value })}>
          <option value="highway">NH-48 / State Highway</option>
          <option value="rural">Rural / Village Link Road</option>
        </select>
      </div>

      <input
        placeholder="Manual location fallback (if GPS unavailable)"
        value={formState.manualLandmark}
        onChange={e => setFormState({ ...formState, manualLandmark: e.target.value })}
      />

      <div className="row">
        <select value={formState.who} onChange={e => setFormState({ ...formState, who: e.target.value })}>
          <option value="self">I am in an accident</option>
          <option value="other">I am reporting an accident</option>
        </select>
        <input
          placeholder="Affected persons (optional / unknown)"
          value={formState.affectedPersons}
          onChange={e => setFormState({ ...formState, affectedPersons: e.target.value })}
        />
      </div>

      <div className="small" style={{ fontWeight: 600, marginTop: 2 }}>Optional details (never delays 112/108):</div>
      <div className="chips">
        {TRIAGE_FLAGS.map(f => (
          <span key={f.key} className={`chip ${formState.flags[f.key] ? "on" : ""}`} onClick={() => toggleFlag(f.key)}>
            {f.label}
          </span>
        ))}
      </div>

      <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
        <textarea
          placeholder="Optional note (never diagnoses injuries)"
          value={formState.note}
          onChange={e => setFormState({ ...formState, note: e.target.value })}
        />
        <button type="button" className="btn btn-outline" onClick={startDictation} style={{ width: "auto", padding: 10, whiteSpace: "nowrap" }}>
          <Mic size={15} /> Speak
        </button>
      </div>

      <div className="small" style={{ marginBottom: 6 }}>
        <span className={`pill ${sevCls}`}>{liveTriage.severity} ({liveTriage.severityScore}/100)</span>{" "}
        {liveTriage.vehicleType} • Level-{liveTriage.requiredLevel} Trauma filter
      </div>

      <label className="small" style={{ display: "flex", gap: 8, alignItems: "center", margin: "4px 0" }}>
        <input type="checkbox" checked={formState.forceNoReplyFirst} onChange={e => setFormState({ ...formState, forceNoReplyFirst: e.target.checked })} style={{ width: "auto" }} />
        <span>Demo: Hospital #1 timeout (auto-escalate)</span>
      </label>
      <label className="small" style={{ display: "flex", gap: 8, alignItems: "center", margin: "4px 0 8px" }}>
        <input type="checkbox" checked={formState.forceSmsFail} onChange={e => setFormState({ ...formState, forceSmsFail: e.target.checked })} style={{ width: "auto" }} />
        <span>Demo: Family SMS fails (voice fallback)</span>
      </label>

      <button type="button" className="btn btn-sos" onClick={() => setCountdown(4)}>
        <ShieldAlert size={22} /> SOS — SEND ALERT
      </button>

      <div className="row">
        <button type="button" className="btn" onClick={() => dialOfficial("112")}>
          <PhoneCall size={14} /> Call 112 (Official)
        </button>
        <button type="button" className="btn" onClick={() => dialOfficial("108")}>
          <PhoneCall size={14} /> Call 108 (Official)
        </button>
      </div>
    </div>
  );
}
