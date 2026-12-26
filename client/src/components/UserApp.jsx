import React, { useState, useEffect, useRef } from "react";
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
  MessageSquare,
  Check,
  AlertTriangle,
  Send
} from "lucide-react";
import CorridorMap from "./CorridorMap.jsx";

const BLOOD_GROUPS = ["B+", "O+", "A+", "AB+", "O-", "AB-", "Unknown"];
const RELATIONSHIPS = ["Mother", "Father", "Spouse", "Sister", "Brother", "Friend"];

export default function UserApp({
  sseConnected,
  profile,
  sampleProfile,
  onSaveProfile,
  formState,
  setFormState,
  liveTriage,
  incident,
  hospitals,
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
    profile || { name: "", blood: "B+", fam: "", rel: "Mother", mob: "", consent: false }
  );
  const [countdown, setCountdown] = useState(null);
  const [activeTab, setActiveTab] = useState("status"); // status | family | hospitals | ambulance | audit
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
      blood: draft.blood.trim() || "Unknown",
      fam: draft.fam.trim(),
      rel: draft.rel.trim() || "Family",
      mob: draft.mob.trim(),
      alt: ""
    });
    setEditing(false);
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

  function openSmsComposer(smsBody) {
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
    window.alert(`Official Emergency Call: ${num}\n\nOn a phone this opens the native dialer for ${num}. This demo supplements 112/108.`);
  }

  const isActiveSos = incident && incident.overallStatus !== "CLOSED";
  const activeH = incident?.hospitals?.[incident.activeHospitalIndex];
  const anyDeliv = incident?.hospitals?.some(h => h.deliveredAtMs);
  const anyAck = incident?.hospitals?.some(h => h.handoffStatus === "ACKNOWLEDGED");
  const anyEsc = incident?.hospitals?.some(h => h.handoffStatus === "TIMED_OUT" || h.handoffStatus === "DECLINED");
  const fmtTime = ms => (ms ? new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "--:--");

  return (
    <div className="user-shell">
      <div className="phone-frame">
        {/* Navy App Header matching Reference Screenshots */}
        <header className="app-header">
          <div className="brand-row">
            <div className="shield-badge">🛡️</div>
            <div>
              <div className="brand-name">GoldenGap <span>AI</span></div>
              <div className="brand-tag">One Tap. The Right Care.</div>
            </div>
          </div>
          {isActiveSos ? (
            <span className="status-pill pill-sos">★ Active SOS</span>
          ) : (
            <span className={`status-pill ${sseConnected ? "pill-synced" : "pill-offline"}`}>
              {sseConnected ? "● Desk Synced" : "○ Offline"}
            </span>
          )}
        </header>

        <div className="sim-strip">
          DEMO MODE: Sample hospitals &amp; simulated SMS/GPS. Supplements India 112 / 108.
        </div>

        <div className="phone-body">
          {/* SCREEN 4–7: ACTIVE SOS */}
          {isActiveSos ? (
            <div>
              <div className="sub-tabs">
                {[
                  { id: "status", label: "Status" },
                  { id: "family", label: "Family Alert" },
                  { id: "hospitals", label: "Hospitals" },
                  { id: "ambulance", label: "Ambulance" },
                  { id: "audit", label: "Audit Log" }
                ].map(t => (
                  <button
                    key={t.id}
                    type="button"
                    className={`sub-tab ${activeTab === t.id ? "active" : ""}`}
                    onClick={() => setActiveTab(t.id)}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              {activeTab === "status" && (
                <div className="card">
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 8 }}>
                    <div>
                      <h3 className="card-title">Incident ID: {incident.id}</h3>
                      <div className="card-sub">
                        Location: {incident.manualLandmark || `${incident.here.lat.toFixed(4)}, ${incident.here.lon.toFixed(4)}`}
                      </div>
                    </div>
                    <span className={`pill ${incident.triage.severity === "CRITICAL" ? "pill-high" : "pill-urg"}`}>
                      {incident.triage.severity === "CRITICAL" ? "High Priority" : incident.triage.severity}
                    </span>
                  </div>

                  <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 8, fontSize: 13, fontWeight: 700, color: "#15803d" }}>
                    <Check size={16} /> Status: {incident.ambulance.assigned ? "Ambulance Assigned" : anyEsc ? "Escalated to Next Hospital" : "Hospital Notified"}
                  </div>

                  {/* 4-Circle Stepper */}
                  <div className="dot-stepper">
                    <div className="dot-step">
                      <div className="dot-circle done">✓</div>
                      <strong>Sent</strong>
                      <div className="dot-time">{fmtTime(incident.createdAtMs)}</div>
                    </div>
                    <div className="dot-step">
                      <div className={`dot-circle ${anyDeliv ? "done" : "active"}`}>{anyDeliv ? "✓" : "•"}</div>
                      <strong>Delivered</strong>
                      <div className="dot-time">{fmtTime(activeH?.deliveredAtMs)}</div>
                    </div>
                    <div className="dot-step">
                      <div className={`dot-circle ${anyAck ? "done" : anyEsc ? "warn" : ""}`}>{anyEsc ? "!" : anyAck ? "✓" : "•"}</div>
                      <strong>Escalated</strong>
                      <div className="dot-time">{anyEsc ? "Auto" : "Standby"}</div>
                    </div>
                    <div className="dot-step">
                      <div className={`dot-circle ${incident.ambulance.assigned ? "done" : ""}`}>{incident.ambulance.assigned ? "✓" : "•"}</div>
                      <strong>Assigned</strong>
                      <div className="dot-time">{fmtTime(incident.ambulance.assignedAtMs)}</div>
                    </div>
                  </div>

                  <CorridorMap hospitals={hospitals} incident={incident} ambProgress={ambProgress} />

                  <div
                    onClick={() => setActiveTab("ambulance")}
                    style={{ background: "#f8fafc", border: "1px solid var(--border)", borderRadius: 10, padding: 10, marginTop: 10, cursor: "pointer", display: "flex", justifyContent: "space-between", alignItems: "center" }}
                  >
                    <div>
                      <strong style={{ fontSize: 13.5, color: "var(--navy)" }}>
                        🚑 {incident.ambulance.assigned ? `${incident.ambulance.unitId} (${incident.ambulance.status})` : "Awaiting Hospital Ack"}
                      </strong>
                      <div className="small">
                        {(activeH?.name || "").replace(" (DEMO DATA)", "")} • ETA: ~{activeH?.etaMin || "—"} min {slaRemainingSec > 0 ? `(${slaRemainingSec}s SLA)` : ""}
                      </div>
                    </div>
                    <span style={{ fontWeight: 800, color: "var(--blue)" }}>›</span>
                  </div>

                  {confirmWitness && (
                    <div className="confirm-box">
                      <strong>Confirm Duplicate Report:</strong> Nearby incident <strong>{incident.id}</strong> is active. Merge or create separate?
                      <div className="row" style={{ marginTop: 6 }}>
                        <button type="button" className="btn btn-green" onClick={() => { setConfirmWitness(false); onAddWitness("merge"); }}>Confirm Merge</button>
                        <button type="button" className="btn btn-outline" onClick={() => { setConfirmWitness(false); onAddWitness("separate"); }}>Create Separate</button>
                      </div>
                    </div>
                  )}

                  <div className="row" style={{ marginTop: 10 }}>
                    <button type="button" className="btn btn-red" onClick={() => dialOfficial("112")}><PhoneCall size={14} /> Call 112</button>
                    <button type="button" className="btn" onClick={() => dialOfficial("108")}><PhoneCall size={14} /> Call 108</button>
                  </div>
                  <div className="row">
                    <button type="button" className="btn btn-outline" onClick={() => setConfirmWitness(true)}>Add Second Witness ({incident.witnessCount})</button>
                    <button type="button" className="btn btn-grey" onClick={onCloseSos}>Close SOS</button>
                  </div>
                </div>
              )}

              {activeTab === "family" && (
                <div className="card">
                  <div className="card-head">
                    <div className="icon-circle"><Users size={18} /></div>
                    <div>
                      <h3 className="card-title">Family Alert</h3>
                      <p className="card-sub">Keep your family informed</p>
                    </div>
                  </div>
                  <div className="small">
                    <strong>To:</strong> {incident.familyAlert.contactName} ({incident.familyAlert.maskedPhone} • SMS Target: {incident.profile?.mob})<br />
                    <strong>Incident:</strong> {incident.id} • <strong>Location:</strong> {incident.manualLandmark || `${incident.here.lat.toFixed(4)}, ${incident.here.lon.toFixed(4)}`}
                  </div>
                  {(() => {
                    const mapUrl = `https://maps.google.com/?q=${incident.here.lat.toFixed(5)},${incident.here.lon.toFixed(5)}`;
                    const txt = incident.reports?.[voiceLang] || incident.reports?.en || "";
                    const smsBody = `Road Accident Alert!\nIncident ID: ${incident.id}\n${txt}\nLocation: ${mapUrl}`;
                    return (
                      <div>
                        <div className="sms-box">{smsBody}</div>
                        <div className="lang-row">
                          {["en", "hi", "gu"].map(l => (
                            <button key={l} type="button" className={`lang-pill ${voiceLang === l ? "active" : ""}`} onClick={() => setVoiceLang(l)}>
                              {l === "en" ? "English" : l === "hi" ? "Hindi" : "Gujarati"}
                            </button>
                          ))}
                        </div>
                        {audioMsg && <div className="small" style={{ color: "var(--blue)", fontWeight: 700, marginBottom: 6 }}>{audioMsg}</div>}
                        <button type="button" className="btn" onClick={speakAlert}><Volume2 size={15} /> Speak Alert</button>
                        <button type="button" className="btn btn-outline" onClick={() => openSmsComposer(smsBody)}><MessageSquare size={15} /> Open SMS App ({incident.profile?.mob})</button>
                        <div className="ok-banner">✓ {incident.familyAlert.smsStatus.replace(/_/g, " ")}</div>
                      </div>
                    );
                  })()}
                </div>
              )}

              {activeTab === "hospitals" && (
                <div className="card">
                  <div className="card-head">
                    <div className="icon-circle"><ShieldCheck size={18} /></div>
                    <div>
                      <h3 className="card-title">Hospital Matching (DEMO DATA)</h3>
                      <p className="card-sub">Finding the best trauma-capable hospital...</p>
                    </div>
                  </div>
                  {incident.hospitals.map((h, i) => (
                    <div key={h.id} className={`hosp-list-item ${i === incident.activeHospitalIndex ? "selected" : ""}`}>
                      <div>
                        <strong style={{ fontSize: 13.5, color: "var(--navy)" }}>
                          {h.name.replace(" (DEMO DATA)", "")}
                        </strong>
                        <div className="small">ETA: {h.etaMin} min • Level-{h.traumaLevel} Trauma ✓</div>
                      </div>
                      <span className={`pill ${h.handoffStatus === "ACKNOWLEDGED" ? "pill-ok" : h.handoffStatus === "TIMED_OUT" || h.handoffStatus === "DECLINED" ? "pill-high" : "pill-blue"}`}>
                        {h.handoffStatus}
                      </span>
                    </div>
                  ))}
                  <div className="info-banner">
                    ℹ️ If no response within SLA timeout, system automatically escalates to the next suitable hospital.
                  </div>
                </div>
              )}

              {activeTab === "ambulance" && (
                <div className="card">
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                    <span className="pill pill-ok">● Ambulance Live (Simulated)</span>
                    <strong style={{ fontSize: 13, color: "var(--navy)" }}>ETA: {incident.ambulance.etaMin || "—"} min</strong>
                  </div>
                  <CorridorMap hospitals={hospitals} incident={incident} ambProgress={ambProgress} />
                  <div className="dot-stepper" style={{ marginTop: 12 }}>
                    {["Requested", "En route", "Arrived", "Completed"].map(st => {
                      const order = ["Requested", "Accepted", "Assigned", "En route", "Arrived", "Completed"];
                      const done = order.indexOf(st) <= order.indexOf(incident.ambulance.status) && (incident.ambulance.assigned || st === "Requested");
                      return (
                        <div key={st} className="dot-step">
                          <div className={`dot-circle ${done ? "done" : ""}`}>{done ? "✓" : "•"}</div>
                          <strong>{st}</strong>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {activeTab === "audit" && (
                <div className="card">
                  <h3 className="card-title" style={{ marginBottom: 8 }}>Server Audit Timeline</h3>
                  {incident.events.map((ev, i) => (
                    <div key={i} className="timeline-item">
                      <span className="tl-dot" />
                      <div>
                        <strong>+{((ev.atMs - incident.createdAtMs) / 1000).toFixed(1)}s • {ev.step}</strong> ({ev.status})
                        <div className="small">{ev.detail}</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : editing ? (
            /* SCREEN 1: USER REGISTRATION */
            <form className="card" onSubmit={submitProfile}>
              <div className="card-head">
                <div className="icon-circle"><User size={18} /></div>
                <div>
                  <h3 className="card-title">User Registration</h3>
                  <p className="card-sub">Save your profile for faster emergency response</p>
                </div>
              </div>

              <div className="field-group">
                <User size={16} />
                <div className="field-inner">
                  <label className="field-lbl">Full Name *</label>
                  <input required placeholder="Enter full name" value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} />
                </div>
              </div>

              <div className="field-group">
                <Droplets size={16} />
                <div className="field-inner">
                  <label className="field-lbl">Blood Group *</label>
                  <select value={draft.blood} onChange={e => setDraft({ ...draft, blood: e.target.value })}>
                    {BLOOD_GROUPS.map(bg => <option key={bg} value={bg}>{bg}</option>)}
                  </select>
                </div>
              </div>

              <div className="field-group">
                <Users size={16} />
                <div className="field-inner">
                  <label className="field-lbl">Emergency Contact Name *</label>
                  <input required placeholder="Family member name" value={draft.fam} onChange={e => setDraft({ ...draft, fam: e.target.value })} />
                </div>
              </div>

              <div className="field-group">
                <Users size={16} />
                <div className="field-inner">
                  <label className="field-lbl">Relationship *</label>
                  <select value={draft.rel} onChange={e => setDraft({ ...draft, rel: e.target.value })}>
                    {RELATIONSHIPS.map(r => <option key={r} value={r}>{r}</option>)}
                  </select>
                </div>
              </div>

              <div className="field-group">
                <Phone size={16} />
                <div className="field-inner">
                  <label className="field-lbl">Emergency Contact Number (SMS Target) *</label>
                  <input required pattern="[0-9]{10}" maxLength={10} placeholder="10-digit family mobile" value={draft.mob} onChange={e => setDraft({ ...draft, mob: e.target.value })} />
                </div>
              </div>

              <label className="toggle-row">
                <ShieldCheck size={18} style={{ color: "var(--blue)", flexShrink: 0 }} />
                <span style={{ flex: 1 }}>
                  <strong>Allow Emergency Notifications &amp; GPS Sharing</strong><br />
                  <span className="small">Share your location during an SOS.</span>
                </span>
                <input type="checkbox" required checked={Boolean(draft.consent)} onChange={e => setDraft({ ...draft, consent: e.target.checked })} style={{ width: "auto" }} />
              </label>

              <button type="submit" className="btn">Save Profile</button>
              <button type="button" className="btn btn-outline" onClick={fillSampleProfile}>Fill Sample Profile (Demo)</button>
            </form>
          ) : countdown !== null ? (
            /* SCREEN 2: 4-SECOND SOS COUNTDOWN */
            <div className="card countdown-card">
              <AlertTriangle size={48} color="#dc2626" style={{ margin: "0 auto" }} />
              <div className="countdown-title">Sending SOS in {countdown}s</div>
              <p className="small">Tap below if triggered by mistake.</p>
              <button
                type="button"
                className="btn btn-grey"
                style={{ marginTop: 10 }}
                onClick={() => {
                  setCountdown(null);
                  onCancelSos();
                }}
              >
                Cancel False Alarm
              </button>
              <div className="row" style={{ marginTop: 14 }}>
                <button type="button" className="btn btn-red" onClick={() => dialOfficial("112")}><PhoneCall size={14} /> Call 112</button>
                <button type="button" className="btn" onClick={() => dialOfficial("108")}><PhoneCall size={14} /> Call 108</button>
              </div>
            </div>
          ) : (
            /* SCREEN 3: INCIDENT DETAILS & SOS ACTIVATION */
            <div className="card">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                <div className="card-head" style={{ marginBottom: 0 }}>
                  <div className="icon-circle"><ShieldCheck size={18} /></div>
                  <div>
                    <h3 className="card-title">Incident Details</h3>
                    <p className="card-sub">Reporter: {profile?.name} • SMS: {profile?.mob}</p>
                  </div>
                </div>
                <button type="button" onClick={() => setEditing(true)} style={{ background: "none", border: 0, color: "var(--blue)", fontWeight: 700, cursor: "pointer" }}>
                  Edit
                </button>
              </div>

              <div className="type-grid">
                {[
                  { id: "self", icon: "🚑", label: "Accident (Victim)" },
                  { id: "other", icon: "👥", label: "Witness (Bystander)" },
                  { id: "others", icon: "👤", label: "Others" }
                ].map(item => (
                  <div
                    key={item.id}
                    className={`type-card ${formState.who === item.id ? "active" : ""}`}
                    onClick={() => setFormState({ ...formState, who: item.id })}
                  >
                    <div style={{ fontSize: 20, marginBottom: 3 }}>{item.icon}</div>
                    {item.label}
                  </div>
                ))}
              </div>

              <div className="small" style={{ fontWeight: 700, marginBottom: 4 }}>Location</div>
              <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12.5, marginBottom: 6 }}>
                <MapPin size={15} color="#dc2626" />
                <span>{formState.manualLandmark || formState.gpsStatusText}</span>
              </div>
              <button type="button" className="btn" onClick={onRefreshGps}>
                <Navigation size={14} /> Use Current Location
              </button>

              <div className="field-group" style={{ marginTop: 4 }}>
                <MapPin size={15} />
                <div className="field-inner">
                  <label className="field-lbl">Manual Landmark (Optional)</label>
                  <input placeholder="e.g. Near Charusat / NH-48 Anand" value={formState.manualLandmark} onChange={e => setFormState({ ...formState, manualLandmark: e.target.value })} />
                </div>
              </div>

              <div className="field-group">
                <Users size={15} />
                <div className="field-inner">
                  <label className="field-lbl">Number of People Affected</label>
                  <input placeholder="e.g. 1 or unknown" value={formState.affectedPersons} onChange={e => setFormState({ ...formState, affectedPersons: e.target.value })} />
                </div>
              </div>

              <textarea
                className="textarea-clean"
                placeholder="Additional Details (Optional): e.g. Number of injured, vehicle type..."
                value={formState.note}
                onChange={e => setFormState({ ...formState, note: e.target.value })}
              />

              <label className="small" style={{ display: "flex", gap: 6, alignItems: "center", marginBottom: 8 }}>
                <input type="checkbox" checked={formState.forceNoReplyFirst} onChange={e => setFormState({ ...formState, forceNoReplyFirst: e.target.checked })} style={{ width: "auto" }} />
                <span>Demo: simulate Hospital #1 timeout (auto-escalate)</span>
              </label>

              <button type="button" className="btn btn-red" style={{ padding: "14px", fontSize: 16 }} onClick={() => setCountdown(4)}>
                <Send size={16} /> Submit Incident (4s SOS)
              </button>

              <div className="row" style={{ marginTop: 2 }}>
                <button type="button" className="btn btn-red" onClick={() => dialOfficial("112")}><PhoneCall size={14} /> Call 112</button>
                <button type="button" className="btn" onClick={() => dialOfficial("108")}><PhoneCall size={14} /> Call 108</button>
              </div>
            </div>
          )}
        </div>

        <footer className="portal-footer">
          Hospital / Dispatch Staff? <a href="/hospital">Open Hospital Coordinator Portal →</a>
        </footer>
      </div>
    </div>
  );
}
