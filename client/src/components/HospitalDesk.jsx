import React, { useState, useId } from "react";
import {
  LayoutDashboard,
  ListChecks,
  Building2,
  Truck,
  FileText,
  Settings,
  AlertTriangle,
  CheckCircle2,
  PhoneOff,
  ExternalLink,
  XCircle,
  PlayCircle,
  RotateCcw,
  LogOut,
  PhoneCall,
  Sparkles,
  KeyRound,
  Square
} from "lucide-react";
import CorridorMap from "./CorridorMap.jsx";

const ALL_AMB_STAGES = ["Requested", "Accepted", "Assigned", "En route", "Arrived", "Completed"];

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

function hasValidCoords(here) {
  return Boolean(
    here &&
    typeof here.lat === "number" &&
    typeof here.lon === "number" &&
    Number.isFinite(here.lat) &&
    Number.isFinite(here.lon)
  );
}

function isSmsFailed(status) {
  return String(status || "").toUpperCase().includes("FAIL");
}

function formatMs(val) {
  if (typeof val !== "number" || !Number.isFinite(val)) return "—";
  if (val >= 1000) return `${(val / 1000).toFixed(2)} s`;
  return `${Math.round(val)} ms`;
}

export default function HospitalDesk({
  sseConnected,
  hospitals = [],
  excludedHospitals = [],
  ambulanceStatuses = ALL_AMB_STAGES,
  incident,
  dashboard,
  metrics,
  health,
  ambProgress,
  slaRemainingSec,
  demoRunning,
  demoMode,
  demoSteps = [],
  demoStepText,
  coordinatorKey,
  onSaveCoordinatorKey,
  errorMsg,
  noticeMsg,
  onClearError,
  onClearNotice,
  onRunDemo,
  onStopDemo,
  onResetDemo,
  onSelectIncident,
  onAckAssign,
  onDecline,
  onAmbulanceStatus,
  onCloseIncident,
  onFailSms,
  onGenerateAiReport,
  onRefreshMetrics,
  onRefreshHealth,
  onNavigate
}) {
  const idPrefix = useId();
  const [deskTab, setDeskTab] = useState("dashboard"); // dashboard | incidents | hospitals | ambulances | reports | settings
  const [reportLang, setReportLang] = useState("en");
  const [declineReason, setDeclineReason] = useState("");
  const [incFilter, setIncFilter] = useState("all");
  const [incSearch, setIncSearch] = useState("");
  const [confirmClose, setConfirmClose] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [aiResult, setAiResult] = useState(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [keyDraft, setKeyDraft] = useState(coordinatorKey || "");
  const [showKey, setShowKey] = useState(false);

  // Clear generated AI report whenever selected incident changes so reports never bleed across incidents
  React.useEffect(() => {
    setAiResult(null);
  }, [incident?.id]);

  const isClosed = Boolean(incident && incident.overallStatus === "CLOSED");
  const isExhausted = Boolean(
    incident &&
    (incident.overallStatus === "ALL_HOSPITALS_EXHAUSTED_CALL_108" ||
      incident.overallStatus === "NO_TRAUMA_MATCH_CALL_108")
  );
  const waitingAck = Boolean(
    incident &&
    !isClosed &&
    !incident.ambulance?.assigned &&
    !isExhausted
  );

  const osmUrl = incident && !isClosed && hasValidCoords(incident.here)
    ? `https://www.openstreetmap.org/?mlat=${incident.here.lat.toFixed(5)}&mlon=${incident.here.lon.toFixed(5)}#map=14/${incident.here.lat.toFixed(5)}/${incident.here.lon.toFixed(5)}`
    : "https://www.openstreetmap.org/#map=12/22.5645/72.9289";

  const allIncidents = Array.isArray(dashboard?.incidents) ? dashboard.incidents : [];
  const filteredIncidents = allIncidents.filter(row => {
    if (incFilter === "active" && row.overallStatus === "CLOSED") return false;
    if (incFilter === "closed" && row.overallStatus !== "CLOSED") return false;
    if (incFilter === "escalated" && !String(row.overallStatus || "").includes("ESCALATED")) return false;
    if (incFilter === "exhausted" && !String(row.overallStatus || "").includes("CALL_108")) return false;
    const q = incSearch.trim().toLowerCase();
    if (q) {
      const hay = `${row.id} ${row.manualLandmark || ""} ${row.profile?.name || ""} ${row.overallStatus || ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const traumaHospitals = hospitals.filter(h => h.trauma);
  const nonTraumaHospitals = excludedHospitals.length
    ? excludedHospitals
    : hospitals.filter(h => !h.trauma);

  const activeStages = Array.isArray(ambulanceStatuses) && ambulanceStatuses.length
    ? ambulanceStatuses
    : ALL_AMB_STAGES;

  const ambStatus = incident?.ambulance?.status || "Requested";
  const ambAssigned = Boolean(incident?.ambulance?.assigned);
  const canEnRoute = Boolean(ambAssigned && !isClosed && (ambStatus === "Assigned" || ambStatus === "Accepted"));
  const canArrived = Boolean(ambAssigned && !isClosed && ambStatus === "En route");
  const canCompleted = Boolean(ambAssigned && !isClosed && ambStatus === "Arrived");
  const smsAlreadyFailed = Boolean(isSmsFailed(incident?.familyAlert?.smsStatus));

  async function handleGenerateAi() {
    if (!incident || !onGenerateAiReport) return;
    const targetId = incident.id;
    setAiLoading(true);
    try {
      const res = await onGenerateAiReport(incident, reportLang);
      if (res) setAiResult({ ...res, incidentId: targetId });
    } finally {
      setAiLoading(false);
    }
  }

  function renderIncidentControls() {
    if (!incident) {
      return <div className="small">Select an incident to inspect details and respond.</div>;
    }
    return (
      <div>
        {isExhausted && (
          <div className="err-banner" role="alert">
            ✗ {incident.overallStatus === "NO_TRAUMA_MATCH_CALL_108"
              ? "No trauma hospital matched."
              : "All sample hospitals timed out or declined."}{" "}
            Contact 112 / 108 directly!
          </div>
        )}

        <div className="small" style={{ lineHeight: 1.6, marginBottom: 8 }}>
          <strong>Incident:</strong> {incident.id} •{" "}
          <span className={`pill ${severityPillClass(incident.triage?.severity)}`}>
            {incident.triage?.severity} ({incident.triage?.severityScore}/100)
          </span>{" "}
          <span className="pill pill-grey">{String(incident.overallStatus || "").replace(/_/g, " ")}</span>
          <br />
          <strong>Reporter:</strong> {incident.profile?.name} ({incident.who === "other" ? "Witness" : "Victim"}) •{" "}
          <strong>Affected:</strong> {incident.affectedPersons || "unknown"} •{" "}
          <strong>Witnesses:</strong> {incident.witnessCount || 1}
          <br />
          <strong>Location:</strong>{" "}
          {isClosed
            ? "Redacted (Incident Closed)"
            : incident.manualLandmark || (hasValidCoords(incident.here) ? `${incident.here.lat.toFixed(4)}, ${incident.here.lon.toFixed(4)}` : "No GPS — landmark pending")}
          <br />
          <strong>Active Hospital:</strong>{" "}
          {incident.hospitals?.[incident.activeHospitalIndex]?.name || "None"} •{" "}
          <strong>Ambulance:</strong>{" "}
          {ambAssigned ? `${incident.ambulance.unitId} (${ambStatus}, Simulated)` : "Pending Explicit Ack"}
          <br />
          <strong>Family Alert:</strong>{" "}
          {incident.familyAlert?.contactName} ({incident.familyAlert?.maskedPhone || "****"}) —{" "}
          <span className={`pill ${smsAlreadyFailed ? "pill-high" : "pill-grey"}`}>
            {incident.familyAlert?.smsStatus}
          </span>
          {incident.familyAlert?.failureReason && (
            <span style={{ color: "var(--red-dark)", fontWeight: 600 }}> • {incident.familyAlert.failureReason}</span>
          )}
          {incident.familyAlert?.voiceStatus && (
            <span> • Voice: {incident.familyAlert.voiceStatus}{incident.familyAlert.voiceMode ? ` (${incident.familyAlert.voiceMode})` : ""}</span>
          )}
        </div>

        <div style={{ background: "#eff6ff", border: "1px solid #bfdbfe", borderRadius: 8, padding: 9, marginBottom: 8 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6, flexWrap: "wrap", marginBottom: 4 }}>
            <strong style={{ fontSize: 12, color: "#1e3a8a" }}>
              {aiResult?.incidentId === incident?.id && aiResult?.language === reportLang && aiResult?.aiUsed
                ? "AI Report (OpenAI Non-Diagnostic)"
                : "Structured Report (Template Fallback)"}
            </strong>
            <div style={{ display: "flex", gap: 4 }}>
              {["en", "hi", "gu"].map(l => (
                <button
                  key={l}
                  type="button"
                  aria-pressed={reportLang === l}
                  className={`sub-tab ${reportLang === l ? "active" : ""}`}
                  style={{ padding: "2px 8px", fontSize: 12 }}
                  onClick={() => setReportLang(l)}
                >
                  {l.toUpperCase()}
                </button>
              ))}
            </div>
          </div>
          <div style={{ fontSize: 12.5 }}>
            {aiResult?.incidentId === incident?.id && aiResult?.language === reportLang && aiResult?.report
              ? aiResult.report
              : (incident.reports?.[reportLang] || incident.reports?.en)}
          </div>
        </div>

        {/* Decline reason input */}
        <div className="field-group" style={{ marginBottom: 8 }}>
          <div className="field-inner">
            <label htmlFor={`${idPrefix}-decline-reason`} className="field-lbl">
              Optional Decline Reason (used if clicking Decline / Escalate)
            </label>
            <input
              id={`${idPrefix}-decline-reason`}
              placeholder="e.g. Trauma bay full — escalating"
              value={declineReason}
              onChange={e => setDeclineReason(e.target.value)}
              disabled={!waitingAck}
            />
          </div>
        </div>

        <div className="row">
          <button type="button" className="btn btn-green" disabled={!waitingAck} onClick={onAckAssign}>
            <CheckCircle2 size={14} aria-hidden="true" /> Acknowledge &amp; Assign
          </button>
          <button
            type="button"
            className="btn btn-amber"
            disabled={!waitingAck}
            onClick={() => {
              onDecline(declineReason.trim());
              setDeclineReason("");
            }}
          >
            <AlertTriangle size={14} aria-hidden="true" /> Decline / Escalate
          </button>
        </div>
        <div className="row">
          <button type="button" className="btn btn-outline" disabled={!canEnRoute} onClick={() => onAmbulanceStatus("En route")}>
            <Truck size={14} aria-hidden="true" /> Mark En route
          </button>
          <button type="button" className="btn btn-outline" disabled={!canArrived} onClick={() => onAmbulanceStatus("Arrived")}>
            <Truck size={14} aria-hidden="true" /> Mark Arrived
          </button>
          <button type="button" className="btn btn-outline" disabled={!canCompleted} onClick={() => onAmbulanceStatus("Completed")}>
            <CheckCircle2 size={14} aria-hidden="true" /> Mark Completed
          </button>
        </div>
        <div className="row">
          <button type="button" className="btn btn-outline" disabled={isClosed || smsAlreadyFailed} onClick={() => onFailSms(reportLang)}>
            <PhoneOff size={14} aria-hidden="true" /> {smsAlreadyFailed ? "SMS Already Failed" : "Test SMS Fail"}
          </button>
          <button type="button" className="btn btn-grey" disabled={isClosed} onClick={() => setConfirmClose(true)}>
            <XCircle size={14} aria-hidden="true" /> Close Incident
          </button>
        </div>

        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Hospital (DEMO DATA)</th>
                <th>Level</th>
                <th>ICU</th>
                <th>Ack Rate</th>
                <th>Road / ETA</th>
                <th>Cost</th>
                <th>Ack Status</th>
              </tr>
            </thead>
            <tbody>
              {(incident.hospitals || []).map((h, i) => (
                <tr key={h.id}>
                  <td>
                    <strong>#{i + 1}</strong> {h.name}
                    {h.declineReason && <div className="small" style={{ color: "var(--red-dark)" }}>{h.declineReason}</div>}
                  </td>
                  <td>L{h.traumaLevel}</td>
                  <td>{typeof h.icuBeds === "number" ? h.icuBeds : "—"}</td>
                  <td>{typeof h.ackRate === "number" ? `${Math.round(h.ackRate * 100)}%` : "—"}</td>
                  <td>{h.roadKm} km / {h.etaMin}m</td>
                  <td>{h.rankCost}</td>
                  <td><span className={`pill ${handoffPillClass(h.handoffStatus)}`}>{h.handoffStatus}</span></td>
                </tr>
              ))}
              {(incident.excludedHospitals || nonTraumaHospitals).map(ex => (
                <tr key={ex.id} style={{ background: "#f8fafc", color: "#64748b" }}>
                  <td>{ex.name}</td>
                  <td colSpan={5}>{ex.excludedReason || "Excluded — Non-trauma primary clinic"}</td>
                  <td><span className="pill pill-grey">Excluded</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  return (
    <div className="portal-layout">
      {/* Dark Navy Sidebar */}
      <aside className="portal-sidebar">
        <div>
          <div className="sidebar-brand">
            <div className="shield-badge" aria-hidden="true">🛡️</div>
            <div>
              <div className="brand-name" style={{ fontSize: 16 }}>GoldenGap <span>AI</span></div>
              <div className="brand-tag">Coordinator Portal</div>
            </div>
          </div>

          <nav className="sidebar-nav" aria-label="Coordinator sections">
            {[
              { id: "dashboard", label: "Dashboard", icon: <LayoutDashboard size={16} aria-hidden="true" /> },
              { id: "incidents", label: "Incidents", icon: <ListChecks size={16} aria-hidden="true" /> },
              { id: "hospitals", label: "Hospitals", icon: <Building2 size={16} aria-hidden="true" /> },
              { id: "ambulances", label: "Ambulances", icon: <Truck size={16} aria-hidden="true" /> },
              { id: "reports", label: "Reports", icon: <FileText size={16} aria-hidden="true" /> },
              { id: "settings", label: "Settings", icon: <Settings size={16} aria-hidden="true" /> }
            ].map(item => (
              <button
                key={item.id}
                type="button"
                aria-current={deskTab === item.id ? "page" : undefined}
                className={`nav-item ${deskTab === item.id ? "active" : ""}`}
                onClick={() => setDeskTab(item.id)}
              >
                {item.icon} {item.label}
              </button>
            ))}
          </nav>
        </div>

        <a
          href="/"
          className="nav-item"
          style={{ color: "#fca5a5" }}
          onClick={e => {
            if (onNavigate && !e.metaKey && !e.ctrlKey && !e.shiftKey) {
              e.preventDefault();
              onNavigate("/");
            }
          }}
        >
          <LogOut size={16} aria-hidden="true" /> Switch to User App
        </a>
      </aside>

      {/* Main Content */}
      <div className="portal-main">
        <header className="portal-topbar">
          <div style={{ fontWeight: 700, fontSize: 15 }}>
            Desktop Emergency Coordination Dashboard
          </div>
          <div className="portal-actions">
            <a className="topbar-112" href="tel:112" aria-label="Call 112"><PhoneCall size={13} aria-hidden="true" /> 112</a>
            <a className="topbar-108" href="tel:108" aria-label="Call 108"><PhoneCall size={13} aria-hidden="true" /> 108</a>
            <span className={`status-pill ${sseConnected ? "pill-synced" : "pill-offline"}`} aria-live="polite">
              {sseConnected ? "● Live" : "○ Offline"}
            </span>
            <button
              type="button"
              className="demo-btn"
              disabled={demoRunning}
              onClick={() => onRunDemo("guided")}
            >
              <PlayCircle size={14} aria-hidden="true" /> Guided 14-Step Demo
            </button>
            <button
              type="button"
              className="demo-auto-btn"
              disabled={demoRunning}
              title="Explicitly simulates human hospital acknowledgement for unattended demo playback"
              onClick={() => onRunDemo("auto")}
            >
              <PlayCircle size={14} aria-hidden="true" /> Auto-Demo (Sim Ack)
            </button>
            {demoRunning && (
              <button type="button" onClick={onStopDemo}>
                <Square size={13} aria-hidden="true" /> Stop
              </button>
            )}
            <button type="button" onClick={() => setConfirmReset(true)}>
              <RotateCcw size={14} aria-hidden="true" /> Reset Demo
            </button>
          </div>
        </header>

        <div className="sim-strip">
          COORDINATOR DEMO PORTAL: Fictional hospitals (DEMO DATA) &amp; simulated ambulance GPS. Supplements India 112 / 108.
        </div>

        {errorMsg && (
          <div className="error-toast" role="alert" style={{ margin: "10px 18px 0" }}>
            <span>{errorMsg}</span>
            <button type="button" className="error-toast-close" aria-label="Dismiss error" onClick={onClearError}>×</button>
          </div>
        )}
        {noticeMsg && (
          <div className="notice-toast" role="status" aria-live="polite" style={{ margin: "10px 18px 0" }}>
            <span>{noticeMsg}</span>
            <button type="button" className="error-toast-close" aria-label="Dismiss notice" onClick={onClearNotice}>×</button>
          </div>
        )}

        {(demoStepText || demoSteps.length > 0) && (
          <div
            aria-live="polite"
            style={{ background: "#eff6ff", borderBottom: "1px solid #93c5fd", padding: "10px 18px" }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <strong style={{ color: "#1e3a8a", fontSize: 13 }}>
                {demoMode === "auto" ? "[SIMULATED COORDINATOR ACK MODE] " : "[GUIDED HUMAN-IN-THE-LOOP DEMO] "}
                {demoStepText}
              </strong>
              {demoRunning && <span className="pill pill-blue">Running...</span>}
            </div>
            {demoSteps.length > 0 && (
              <div className="demo-steps-grid">
                {demoSteps.map(s => (
                  <div
                    key={s.num}
                    className={`demo-step-item ${s.state === "done" ? "done" : s.state === "wait" ? "wait" : s.state === "active" ? "active" : ""}`}
                  >
                    <strong>{s.num}.</strong> {s.label}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        <main className="portal-body">
          {/* 4 KPI Tiles */}
          <div className="kpi-4">
            <div className="kpi-tile red">
              <AlertTriangle size={24} color="#dc2626" aria-hidden="true" />
              <div>
                <div className="kpi-val" style={{ color: "#dc2626" }}>{dashboard?.activeSos || 0}</div>
                <div className="kpi-name">Active SOS ({dashboard?.pendingAcks || 0} pending ack)</div>
              </div>
            </div>
            <div className="kpi-tile blue">
              <Truck size={24} color="#1d63dc" aria-hidden="true" />
              <div>
                <div className="kpi-val" style={{ color: "#1d63dc" }}>{dashboard?.ambulancesAssigned || 0}</div>
                <div className="kpi-name">Ambulances Assigned (Sim)</div>
              </div>
            </div>
            <div className="kpi-tile green">
              <Building2 size={24} color="#16a34a" aria-hidden="true" />
              <div>
                <div className="kpi-val" style={{ color: "#16a34a" }}>{dashboard?.totalIncidents || 0}</div>
                <div className="kpi-name">Total Incidents ({traumaHospitals.length} trauma hosp)</div>
              </div>
            </div>
            <div className="kpi-tile purple">
              <CheckCircle2 size={24} color="#7e22ce" aria-hidden="true" />
              <div>
                <div className="kpi-val" style={{ color: "#7e22ce" }}>{dashboard?.closedIncidents || 0}</div>
                <div className="kpi-name">Closed ({dashboard?.cancelledFalseAlarms || 0} cancelled)</div>
              </div>
            </div>
          </div>

          {/* VIEW 1: DASHBOARD */}
          {deskTab === "dashboard" && (
            <div className="portal-grid">
              <div>
                <div className="card">
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                    <h2 className="card-title">Live Incidents</h2>
                    <span className="small">SQLite Persisted</span>
                  </div>
                  {allIncidents.length === 0 ? (
                    <div className="small">
                      No incidents yet. Trigger SOS from the User App or run the <strong>Guided 14-Step Demo</strong>.
                    </div>
                  ) : (
                    allIncidents.map(row => (
                      <div key={row.id} className={`inc-card-row ${incident?.id === row.id ? "selected" : ""}`}>
                        <div style={{ minWidth: 0 }}>
                          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                            <strong>{row.id}</strong>
                            <span className={`pill ${severityPillClass(row.triage?.severity)}`}>
                              {row.triage?.severity}
                            </span>
                            <span className="pill pill-grey">{String(row.overallStatus || "").replace(/_/g, " ")}</span>
                          </div>
                          <div className="small" style={{ marginTop: 3 }}>
                            {fmtClock(row.createdAtMs)} •{" "}
                            {row.overallStatus === "CLOSED"
                              ? "Location redacted"
                              : row.manualLandmark || (hasValidCoords(row.here) ? `${row.here.lat.toFixed(4)}, ${row.here.lon.toFixed(4)}` : "No GPS")}{" "}
                            ({row.witnessCount || 1}x)
                          </div>
                        </div>
                        <button type="button" className="view-btn" onClick={() => onSelectIncident(row.id)}>
                          View
                        </button>
                      </div>
                    ))
                  )}

                  {dashboard?.cancellations?.length > 0 && (
                    <div className="small" style={{ marginTop: 8 }}>
                      Cancelled false alarms ({dashboard.cancelledFalseAlarms}):{" "}
                      {dashboard.cancellations.slice(0, 3).map(c =>
                        `${c.reporter_name} [${c.reporter_role || "Reporter"}] (${fmtClock(c.at_ms)})`
                      ).join(" • ")}
                    </div>
                  )}
                </div>

                <div className="card">
                  <h2 className="card-title" style={{ marginBottom: 8 }}>Incident Details &amp; Hospital Controls</h2>
                  {renderIncidentControls()}
                </div>
              </div>

              <div>
                <div className="card">
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 6, marginBottom: 6 }}>
                    <h2 className="card-title">Incident Map (SIMULATED GPS)</h2>
                    <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                      {slaRemainingSec > 0 && <span className="pill pill-warn" aria-live="polite">SLA: {slaRemainingSec}s</span>}
                      <a
                        href={osmUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="small"
                        style={{ color: "var(--blue)", fontWeight: 700, textDecoration: "none", display: "inline-flex", alignItems: "center", gap: 3 }}
                      >
                        OpenStreetMap <ExternalLink size={12} aria-hidden="true" />
                      </a>
                    </div>
                  </div>
                  <CorridorMap
                    hospitals={hospitals}
                    excludedHospitals={excludedHospitals}
                    incident={incident}
                    ambProgress={ambProgress}
                  />
                  {incident && (
                    <div className="amb-steps-6" aria-label="Ambulance stages">
                      {activeStages.map((st, idx) => {
                        const cur = activeStages.indexOf(ambStatus);
                        const isComp = ambStatus === "Completed" || incident?.overallStatus === "COMPLETED";
                        const done = isComp ? true : (ambAssigned ? idx < cur : idx === 0);
                        const current = !isComp && (ambAssigned ? idx === cur : idx === 0);
                        return (
                          <div key={st} className={`amb-step-pill ${current ? "current" : done ? "done" : ""}`}>
                            {done ? "✓ " : ""}{st}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="card">
                  <h2 className="card-title" style={{ marginBottom: 8 }}>Server Audit Timeline</h2>
                  {!incident ? (
                    <div className="small">No incident selected.</div>
                  ) : (
                    <div style={{ maxHeight: 310, overflowY: "auto" }}>
                      {(incident.events || []).map((ev, i) => (
                        <div key={i} className="timeline-item">
                          <span className={`tl-dot ${ev.status?.includes("FAIL") || ev.status === "DECLINED" || ev.status === "TIMED_OUT" ? "err" : ev.status === "ESCALATED" ? "warn" : ""}`} />
                          <div>
                            <div style={{ display: "flex", flexWrap: "wrap", gap: 5, alignItems: "center" }}>
                              <strong>{String(ev.step || "").replace(/_/g, " ")}</strong>
                              <span className="pill pill-grey">{ev.status}</span>
                              <span className="small">{fmtClock(ev.atMs)}</span>
                            </div>
                            <div className="small">{ev.detail}</div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* VIEW 2: INCIDENTS */}
          {deskTab === "incidents" && (
            <div>
              <div className="card">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 10 }}>
                  <h2 className="card-title">All Incidents ({filteredIncidents.length})</h2>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    <label htmlFor={`${idPrefix}-inc-search`} className="small" style={{ alignSelf: "center" }}>Search:</label>
                    <input
                      id={`${idPrefix}-inc-search`}
                      className="text-input-clean"
                      style={{ width: 190 }}
                      placeholder="ID, landmark, reporter..."
                      value={incSearch}
                      onChange={e => setIncSearch(e.target.value)}
                    />
                    <label htmlFor={`${idPrefix}-inc-filter`} className="small" style={{ alignSelf: "center" }}>Filter:</label>
                    <select
                      id={`${idPrefix}-inc-filter`}
                      className="text-input-clean"
                      style={{ width: 140 }}
                      value={incFilter}
                      onChange={e => setIncFilter(e.target.value)}
                    >
                      <option value="all">All</option>
                      <option value="active">Active</option>
                      <option value="escalated">Escalated</option>
                      <option value="exhausted">Exhausted (108)</option>
                      <option value="closed">Closed</option>
                    </select>
                  </div>
                </div>

                <div className="table-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>ID</th>
                        <th>Time</th>
                        <th>Severity</th>
                        <th>Status</th>
                        <th>Witnesses</th>
                        <th>Location</th>
                        <th>Ambulance</th>
                        <th>Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredIncidents.length === 0 ? (
                        <tr><td colSpan={8} className="small">No incidents match the current filter.</td></tr>
                      ) : filteredIncidents.map(row => (
                        <tr key={row.id} style={incident?.id === row.id ? { background: "#eff6ff" } : undefined}>
                          <td><strong>{row.id}</strong></td>
                          <td>{fmtClock(row.createdAtMs)}</td>
                          <td><span className={`pill ${severityPillClass(row.triage?.severity)}`}>{row.triage?.severity}</span></td>
                          <td><span className="pill pill-grey">{String(row.overallStatus || "").replace(/_/g, " ")}</span></td>
                          <td>{row.witnessCount || 1}</td>
                          <td>{row.overallStatus === "CLOSED" ? "Redacted" : row.manualLandmark || (hasValidCoords(row.here) ? `${row.here.lat.toFixed(4)}, ${row.here.lon.toFixed(4)}` : "No GPS")}</td>
                          <td>{row.ambulance?.assigned ? `${row.ambulance.unitId} (${row.ambulance.status})` : "Pending Ack"}</td>
                          <td>
                            <button
                              type="button"
                              className="view-btn"
                              onClick={() => {
                                onSelectIncident(row.id);
                                setDeskTab("dashboard");
                              }}
                            >
                              Inspect
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="card">
                <h2 className="card-title" style={{ marginBottom: 6 }}>
                  Cancelled False Alarms ({dashboard?.cancelledFalseAlarms || 0})
                </h2>
                <div className="table-scroll">
                  <table>
                    <thead>
                      <tr><th>Time</th><th>Reporter</th><th>Role</th><th>Elapsed Before Cancel</th></tr>
                    </thead>
                    <tbody>
                      {(!dashboard?.cancellations || dashboard.cancellations.length === 0) ? (
                        <tr><td colSpan={4} className="small">No false alarms cancelled.</td></tr>
                      ) : dashboard.cancellations.map((c, idx) => (
                        <tr key={idx}>
                          <td>{fmtClock(c.at_ms)}</td>
                          <td>{c.reporter_name}</td>
                          <td>{c.reporter_role || "Reporter"}</td>
                          <td>{typeof c.elapsed_before_cancel_ms === "number" ? `${(c.elapsed_before_cancel_ms / 1000).toFixed(1)}s` : "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* VIEW 3: HOSPITALS */}
          {deskTab === "hospitals" && (
            <div>
              <div className="card">
                <h2 className="card-title" style={{ marginBottom: 6 }}>
                  Eligible Trauma-Capable Hospitals (DEMO DATA)
                </h2>
                <p className="small" style={{ marginTop: 0 }}>
                  Fictional sample records for corridor matching — never live hospital bed capacity.
                </p>
                <div className="table-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>Facility (DEMO DATA)</th>
                        <th>Corridor</th>
                        <th>Trauma Level</th>
                        <th>ICU Beds</th>
                        <th>Ack Rate</th>
                        <th>ED Availability</th>
                        <th>Capabilities</th>
                        <th>Last Updated</th>
                      </tr>
                    </thead>
                    <tbody>
                      {traumaHospitals.map(h => (
                        <tr key={h.id}>
                          <td><strong>{h.name}</strong></td>
                          <td>{h.corridor || "—"}</td>
                          <td><span className="pill pill-ok">Level-{h.traumaLevel}</span></td>
                          <td>{typeof h.icuBeds === "number" ? h.icuBeds : "—"}</td>
                          <td>{typeof h.ackRate === "number" ? `${Math.round(h.ackRate * 100)}%` : "—"}</td>
                          <td>{h.edAvailability}</td>
                          <td>{(h.capabilities || []).join(", ")}</td>
                          <td className="small">{h.lastAvailabilityUpdate || "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="card">
                <h2 className="card-title" style={{ marginBottom: 6 }}>
                  Excluded Non-Trauma Primary Clinics (DEMO DATA)
                </h2>
                <div className="table-scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>Facility (DEMO DATA)</th>
                        <th>Corridor</th>
                        <th>Reason</th>
                        <th>Capabilities</th>
                        <th>ED Availability</th>
                      </tr>
                    </thead>
                    <tbody>
                      {nonTraumaHospitals.map(ex => (
                        <tr key={ex.id}>
                          <td><strong>{ex.name}</strong></td>
                          <td>{ex.corridor || "—"}</td>
                          <td><span className="pill pill-grey">{ex.excludedReason || "Excluded — Non-trauma primary clinic"}</span></td>
                          <td>{(ex.capabilities || []).join(", ")}</td>
                          <td>{ex.edAvailability}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* VIEW 4: AMBULANCES */}
          {deskTab === "ambulances" && (
            <div className="portal-grid">
              <div className="card">
                <h2 className="card-title" style={{ marginBottom: 6 }}>Simulated Ambulance Fleet &amp; Dispatch</h2>
                <p className="small" style={{ marginTop: 0 }}>
                  All units are simulated. No ambulance can be marked Assigned/En route/Arrived/Completed until a hospital explicitly acknowledges.
                </p>
                <div className="table-scroll">
                  <table>
                    <thead>
                      <tr><th>Incident</th><th>Unit</th><th>Status (Simulated)</th><th>Assigned?</th><th>ETA</th><th>Action</th></tr>
                    </thead>
                    <tbody>
                      {allIncidents.length === 0 ? (
                        <tr><td colSpan={6} className="small">No dispatches yet.</td></tr>
                      ) : allIncidents.map(row => (
                        <tr key={row.id} style={incident?.id === row.id ? { background: "#eff6ff" } : undefined}>
                          <td><strong>{row.id}</strong></td>
                          <td>{row.ambulance?.unitId || "—"}</td>
                          <td><span className="pill pill-blue">{row.ambulance?.status || "Requested"}</span></td>
                          <td>{row.ambulance?.assigned ? "Yes (Acked)" : "No — Awaiting Ack"}</td>
                          <td>{typeof row.ambulance?.etaMin === "number" ? `${row.ambulance.etaMin} min` : "—"}</td>
                          <td>
                            <button type="button" className="view-btn" onClick={() => onSelectIncident(row.id)}>
                              Select
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="card">
                <h2 className="card-title" style={{ marginBottom: 6 }}>Selected Unit Controls (Simulated)</h2>
                {!incident ? (
                  <div className="small">Select an incident row to control its simulated ambulance.</div>
                ) : (
                  <div>
                    <div className="small" style={{ marginBottom: 8 }}>
                      <strong>{incident.id}</strong> • {ambAssigned ? `${incident.ambulance.unitId} (${ambStatus})` : "Awaiting Hospital Acknowledgement"}
                    </div>
                    <CorridorMap
                      hospitals={hospitals}
                      excludedHospitals={excludedHospitals}
                      incident={incident}
                      ambProgress={ambProgress}
                    />
                    <div className="amb-steps-6">
                      {activeStages.map((st, idx) => {
                        const cur = activeStages.indexOf(ambStatus);
                        const isComp = ambStatus === "Completed" || incident?.overallStatus === "COMPLETED";
                        const done = isComp ? true : (ambAssigned ? idx < cur : idx === 0);
                        const current = !isComp && (ambAssigned ? idx === cur : idx === 0);
                        return (
                          <div key={st} className={`amb-step-pill ${current ? "current" : done ? "done" : ""}`}>
                            {done ? "✓ " : ""}{st}
                          </div>
                        );
                      })}
                    </div>
                    <div className="row" style={{ marginTop: 10 }}>
                      <button type="button" className="btn btn-green" disabled={!waitingAck} onClick={onAckAssign}>
                        Acknowledge &amp; Assign
                      </button>
                      <button type="button" className="btn btn-outline" disabled={!canEnRoute} onClick={() => onAmbulanceStatus("En route")}>
                        Mark En route
                      </button>
                      <button type="button" className="btn btn-outline" disabled={!canArrived} onClick={() => onAmbulanceStatus("Arrived")}>
                        Mark Arrived
                      </button>
                      <button type="button" className="btn btn-outline" disabled={!canCompleted} onClick={() => onAmbulanceStatus("Completed")}>
                        Mark Completed
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* VIEW 5: REPORTS & METRICS */}
          {deskTab === "reports" && (
            <div className="portal-grid">
              <div className="card">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                  <h2 className="card-title">Section 6 Impact &amp; Latency Metrics</h2>
                  <button type="button" className="btn btn-sm btn-outline" onClick={onRefreshMetrics}>
                    Refresh
                  </button>
                </div>
                <p className="small" style={{ marginTop: 0 }}>
                  Targets from GoldenGap_AI.pdf p.2: report creation ≤30s, alert start ≤60s.
                </p>
                <div className="table-scroll">
                  <table>
                    <thead>
                      <tr><th>Metric</th><th>Value</th></tr>
                    </thead>
                    <tbody>
                      <tr><td>Total Incidents Recorded</td><td><strong>{metrics?.totalIncidents ?? dashboard?.totalIncidents ?? 0}</strong></td></tr>
                      <tr><td>Active SOS / Closed Incidents</td><td>{metrics?.activeSos ?? dashboard?.activeSos ?? 0} / {metrics?.closedIncidents ?? dashboard?.closedIncidents ?? 0}</td></tr>
                      <tr><td>False-Alarm Cancellations</td><td>{metrics?.cancelledFalseAlarms ?? dashboard?.cancelledFalseAlarms ?? 0}</td></tr>
                      <tr><td>Merged Witness Events</td><td>{metrics?.mergedWitnessEvents ?? 0}</td></tr>
                      <tr><td>Avg / Max Report Creation Latency</td><td>{formatMs(metrics?.avgReportLatencyMs)} / {formatMs(metrics?.maxReportLatencyMs)} ({metrics?.reportLatencySamples ?? 0} samples)</td></tr>
                      <tr><td>Avg / Max Alert Start Latency</td><td>{formatMs(metrics?.avgAlertStartLatencyMs)} / {formatMs(metrics?.maxAlertStartLatencyMs)} ({metrics?.alertStartSamples ?? 0} samples)</td></tr>
                      <tr><td>SLA Escalations Triggered</td><td>{metrics?.escalationCount ?? 0}</td></tr>
                      <tr><td>SMS Failures / Voice Fallbacks</td><td>{metrics?.smsFailedCount ?? 0} / {metrics?.voiceFallbackCount ?? 0}</td></tr>
                      <tr><td>Avg Hospital Ack Time</td><td>{formatMs(metrics?.avgAckLatencyMs)} ({metrics?.ackSamples ?? 0} samples)</td></tr>
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="card">
                <h2 className="card-title" style={{ marginBottom: 8 }}>Multilingual AI Report Generator</h2>
                {!incident ? (
                  <div className="small">Select an incident on Dashboard or Incidents to generate a non-diagnostic report.</div>
                ) : (
                  <div>
                    <div className="small" style={{ marginBottom: 6 }}>
                      Target Incident: <strong>{incident.id}</strong> (PII redacted before optional OpenAI call)
                    </div>
                    <div className="lang-row">
                      {["en", "hi", "gu"].map(l => (
                        <button
                          key={l}
                          type="button"
                          aria-pressed={reportLang === l}
                          className={`lang-pill ${reportLang === l ? "active" : ""}`}
                          onClick={() => setReportLang(l)}
                        >
                          {l === "en" ? "English" : l === "hi" ? "Hindi" : "Gujarati"}
                        </button>
                      ))}
                    </div>
                    <button type="button" className="btn" disabled={aiLoading} onClick={handleGenerateAi}>
                      <Sparkles size={15} aria-hidden="true" />
                      {aiLoading ? "Generating..." : `Generate Report (${reportLang.toUpperCase()})`}
                    </button>
                    <div className="sms-box">
                      {aiResult?.incidentId === incident?.id && aiResult?.language === reportLang && aiResult?.report
                        ? aiResult.report
                        : (incident.reports?.[reportLang] || incident.reports?.en)}
                    </div>
                    {aiResult?.incidentId === incident?.id && (
                      <div className="info-banner">
                        <strong>Source:</strong> {aiResult.aiUsed ? "OpenAI (validated non-diagnostic)" : "Deterministic Template Fallback"}
                        {aiResult.fallbackReason ? ` • Reason: ${aiResult.fallbackReason}` : ""}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* VIEW 6: SETTINGS */}
          {deskTab === "settings" && (
            <div className="portal-grid">
              <div className="card">
                <div className="card-head">
                  <div className="icon-circle"><KeyRound size={18} aria-hidden="true" /></div>
                  <div>
                    <h2 className="card-title">Coordinator Auth Settings</h2>
                    <p className="card-sub">Stored only in sessionStorage (cleared when tab closes)</p>
                  </div>
                </div>
                <label htmlFor={`${idPrefix}-api-key`} className="field-lbl">
                  COORDINATOR_API_KEY (Bearer Token)
                </label>
                <div style={{ display: "flex", gap: 6, marginTop: 4, marginBottom: 8 }}>
                  <input
                    id={`${idPrefix}-api-key`}
                    type={showKey ? "text" : "password"}
                    className="text-input-clean"
                    autoComplete="off"
                    placeholder="Leave blank if backend auth is disabled"
                    value={keyDraft}
                    onChange={e => setKeyDraft(e.target.value)}
                  />
                  <button type="button" className="btn btn-sm btn-outline" onClick={() => setShowKey(s => !s)}>
                    {showKey ? "Hide" : "Show"}
                  </button>
                </div>
                <div className="row">
                  <button type="button" className="btn" onClick={() => onSaveCoordinatorKey(keyDraft.trim())}>
                    Save Key in Session
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline"
                    onClick={() => {
                      setKeyDraft("");
                      onSaveCoordinatorKey("");
                    }}
                  >
                    Clear Key
                  </button>
                </div>
              </div>

              <div className="card">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                  <h2 className="card-title">Backend Health &amp; Demo Info</h2>
                  <button type="button" className="btn btn-sm btn-outline" onClick={onRefreshHealth}>
                    Check Health
                  </button>
                </div>
                <div className="table-scroll">
                  <table>
                    <tbody>
                      <tr><th>Server Status</th><td>{health?.ok ? "Online" : sseConnected ? "Connected" : "Unknown / Offline"}</td></tr>
                      <tr><th>Auth Required (COORDINATOR_API_KEY)</th><td>{health ? (health.authEnabled ? "Yes (Bearer / X-API-Key)" : "No (Local Demo Mode)") : "Unknown"}</td></tr>
                      <tr><th>Fast2SMS DLT Configured</th><td>{health ? (health.dltConfigured ? "Yes (TRAI DLT)" : "No (Simulated / Sandbox)") : "Unknown"}</td></tr>
                      <tr><th>Twilio Voice Fallback Configured</th><td>{health ? (health.voiceEnabled ? "Yes (Twilio Voice)" : "No (Browser TTS fallback)") : "Unknown"}</td></tr>
                      <tr><th>OpenAI Report Generation</th><td>{health ? (health.aiConfigured ? "Key set (verified on generate)" : "Template fallback only") : "Unknown"}</td></tr>
                      <tr><th>SSE Connection</th><td>{sseConnected ? "Connected" : "Disconnected (polling fallback active)"}</td></tr>
                    </tbody>
                  </table>
                </div>
                <div className="warn-banner" style={{ marginTop: 10 }}>
                  Demo Reset clears all SQLite tables (incidents, handoffs, cancellations, and profiles when clearing history).
                </div>
                <button type="button" className="btn btn-red" onClick={() => setConfirmReset(true)}>
                  <RotateCcw size={14} aria-hidden="true" /> Reset Demo Database
                </button>
              </div>
            </div>
          )}
        </main>
      </div>

      {/* Close Incident Confirmation */}
      {confirmClose && incident && (
        <div className="modal-backdrop">
          <div className="modal-dialog" role="alertdialog" aria-modal="true" aria-labelledby={`${idPrefix}-desk-close-title`}>
            <h3 id={`${idPrefix}-desk-close-title`} className="card-title" style={{ marginBottom: 6 }}>
              Close Incident {incident.id}?
            </h3>
            <p className="small" style={{ marginTop: 0 }}>
              This marks the incident CLOSED, clears live exact coordinates, and preserves the full audit timeline.
            </p>
            <div className="row" style={{ marginTop: 10 }}>
              <button
                type="button"
                className="btn btn-red"
                onClick={async () => {
                  setConfirmClose(false);
                  await onCloseIncident();
                }}
              >
                Confirm Close
              </button>
              <button type="button" className="btn btn-outline" onClick={() => setConfirmClose(false)}>
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reset Demo Confirmation */}
      {confirmReset && (
        <div className="modal-backdrop">
          <div className="modal-dialog" role="alertdialog" aria-modal="true" aria-labelledby={`${idPrefix}-desk-reset-title`}>
            <h3 id={`${idPrefix}-desk-reset-title`} className="card-title" style={{ marginBottom: 6 }}>
              Reset Demo Database?
            </h3>
            <p className="small" style={{ marginTop: 0 }}>
              This clears all incidents, audit timelines, false-alarm logs, and stored profiles from SQLite and stops active timers.
            </p>
            <div className="row" style={{ marginTop: 10 }}>
              <button
                type="button"
                className="btn btn-red"
                onClick={async () => {
                  setConfirmReset(false);
                  setAiResult(null);
                  await onResetDemo();
                }}
              >
                Confirm Reset All
              </button>
              <button type="button" className="btn btn-outline" onClick={() => setConfirmReset(false)}>
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
