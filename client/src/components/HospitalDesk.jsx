import React, { useState } from "react";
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
  LogOut
} from "lucide-react";
import CorridorMap from "./CorridorMap.jsx";

export default function HospitalDesk({
  sseConnected,
  hospitals,
  ambulanceStatuses,
  incident,
  dashboard,
  ambProgress,
  slaRemainingSec,
  demoStepText,
  onRunDemo,
  onResetDemo,
  onSelectIncident,
  onAckAssign,
  onDecline,
  onAmbulanceStatus,
  onCloseIncident,
  onFailSms
}) {
  const [deskTab, setDeskTab] = useState("dashboard"); // dashboard | incidents | hospitals | ambulances | reports | settings
  const [reportLang, setReportLang] = useState("en");

  const waitingAck =
    incident &&
    incident.overallStatus !== "CLOSED" &&
    !incident.ambulance.assigned &&
    incident.overallStatus !== "ALL_HOSPITALS_EXHAUSTED_CALL_108";
  const isClosed = incident && incident.overallStatus === "CLOSED";

  const osmUrl = incident
    ? `https://www.openstreetmap.org/?mlat=${incident.here.lat.toFixed(5)}&mlon=${incident.here.lon.toFixed(5)}#map=14/${incident.here.lat.toFixed(5)}/${incident.here.lon.toFixed(5)}`
    : "https://www.openstreetmap.org/#map=12/22.5645/72.9289";

  return (
    <div className="portal-layout">
      {/* Dark Navy Left Sidebar matching Screen 8 */}
      <aside className="portal-sidebar">
        <div>
          <div className="sidebar-brand">
            <div className="shield-badge">🛡️</div>
            <div>
              <div className="brand-name" style={{ fontSize: 16 }}>GoldenGap <span>AI</span></div>
              <div className="brand-tag">Coordinator Portal</div>
            </div>
          </div>

          <nav className="sidebar-nav">
            {[
              { id: "dashboard", label: "Dashboard", icon: <LayoutDashboard size={16} /> },
              { id: "incidents", label: "Incidents", icon: <ListChecks size={16} /> },
              { id: "hospitals", label: "Hospitals", icon: <Building2 size={16} /> },
              { id: "ambulances", label: "Ambulances", icon: <Truck size={16} /> },
              { id: "reports", label: "Reports", icon: <FileText size={16} /> },
              { id: "settings", label: "Settings", icon: <Settings size={16} /> }
            ].map(item => (
              <button
                key={item.id}
                type="button"
                className={`nav-item ${deskTab === item.id ? "active" : ""}`}
                onClick={() => setDeskTab(item.id)}
              >
                {item.icon} {item.label}
              </button>
            ))}
          </nav>
        </div>

        <a href="/" className="nav-item" style={{ color: "#fca5a5", textDecoration: "none" }}>
          <LogOut size={16} /> Switch to User App
        </a>
      </aside>

      {/* Main Desktop Portal Content */}
      <div className="portal-main">
        <header className="portal-topbar">
          <div style={{ fontWeight: 700, fontSize: 15 }}>
            Desktop Emergency Coordination Dashboard
          </div>
          <div className="portal-actions">
            <span className={`status-pill ${sseConnected ? "pill-synced" : "pill-offline"}`}>
              {sseConnected ? "● Live" : "○ Offline"}
            </span>
            <span style={{ fontSize: 12, color: "#cbd5e1" }}>Anand–Nadiad (Demo)</span>
            <button type="button" className="demo-btn" onClick={onRunDemo}>
              <PlayCircle size={14} /> Run 14-Step Demo
            </button>
            <button type="button" onClick={onResetDemo}>
              <RotateCcw size={14} /> Reset Demo
            </button>
          </div>
        </header>

        <div className="sim-strip">
          COORDINATOR DEMO PORTAL: Fictional hospitals (DEMO DATA) &amp; simulated ambulance GPS. Supplements India 112 / 108.
        </div>

        {demoStepText && (
          <div style={{ background: "#dbeafe", color: "#1e3a8a", padding: "7px 16px", fontSize: 12.5, fontWeight: 700, textAlign: "center" }}>
            {demoStepText}
          </div>
        )}

        <div className="portal-body">
          {/* 4 Colored KPI Tiles matching Screen 8 */}
          <div className="kpi-4">
            <div className="kpi-tile red">
              <AlertTriangle size={24} color="#dc2626" />
              <div>
                <div className="kpi-val" style={{ color: "#dc2626" }}>{dashboard.activeSos || 0}</div>
                <div className="kpi-name">Active SOS ({dashboard.pendingAcks || 0} pending ack)</div>
              </div>
            </div>
            <div className="kpi-tile blue">
              <Truck size={24} color="#1d63dc" />
              <div>
                <div className="kpi-val" style={{ color: "#1d63dc" }}>{dashboard.ambulancesAssigned || 0}</div>
                <div className="kpi-name">Ambulances Assigned</div>
              </div>
            </div>
            <div className="kpi-tile green">
              <Building2 size={24} color="#16a34a" />
              <div>
                <div className="kpi-val" style={{ color: "#16a34a" }}>{dashboard.totalIncidents || 0}</div>
                <div className="kpi-name">Total Incidents ({hospitals.filter(h => h.trauma).length} trauma hosp)</div>
              </div>
            </div>
            <div className="kpi-tile purple">
              <CheckCircle2 size={24} color="#7e22ce" />
              <div>
                <div className="kpi-val" style={{ color: "#7e22ce" }}>{dashboard.closedIncidents || 0}</div>
                <div className="kpi-name">Closed ({dashboard.cancelledFalseAlarms || 0} cancelled)</div>
              </div>
            </div>
          </div>

          {/* Main Dashboard 2x2 Grid */}
          <div className="portal-grid">
            {/* Left Column: Live Incidents + Responder Actions */}
            <div>
              <div className="card">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                  <h3 className="card-title">Live Incidents</h3>
                  <span className="small">SQLite Persisted</span>
                </div>

                {(!dashboard.incidents || dashboard.incidents.length === 0) ? (
                  <div className="small">
                    No incidents yet. Trigger SOS from the User Mobile App or click <strong>Run 14-Step Demo</strong>.
                  </div>
                ) : (
                  dashboard.incidents.map(row => (
                    <div
                      key={row.id}
                      className={`inc-card-row ${incident?.id === row.id ? "selected" : ""}`}
                      onClick={() => onSelectIncident(row.id)}
                    >
                      <div>
                        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                          <strong>{row.id}</strong>
                          <span className={`pill ${row.triage?.severity === "CRITICAL" ? "pill-high" : "pill-urg"}`}>
                            {row.triage?.severity}
                          </span>
                          <span className="pill pill-grey">{row.overallStatus.replace(/_/g, " ")}</span>
                        </div>
                        <div className="small" style={{ marginTop: 3 }}>
                          {new Date(row.createdAtMs).toLocaleTimeString()} • {row.manualLandmark || `${row.here.lat.toFixed(4)}, ${row.here.lon.toFixed(4)}`} ({row.witnessCount}x)
                        </div>
                      </div>
                      <button type="button" className="view-btn">View</button>
                    </div>
                  ))
                )}

                {dashboard.cancellations && dashboard.cancellations.length > 0 && (
                  <div className="small" style={{ marginTop: 6 }}>
                    Cancelled false alarms: {dashboard.cancellations.slice(0, 3).map(c => `${c.reporter_name} (${new Date(c.at_ms).toLocaleTimeString()})`).join(" • ")}
                  </div>
                )}
              </div>

              {/* Incident Details + AI Report + Responder Buttons */}
              <div className="card">
                <h3 className="card-title" style={{ marginBottom: 8 }}>Incident Details &amp; Hospital Controls</h3>
                {!incident ? (
                  <div className="small">Select an incident above to view details and respond.</div>
                ) : (
                  <div>
                    <div className="small" style={{ lineHeight: 1.6, marginBottom: 8 }}>
                      <strong>Victim / Reporter:</strong> {incident.profile?.name} ({incident.who === "other" ? "Witness" : "Victim"})<br />
                      <strong>Location:</strong> {incident.manualLandmark || `${incident.here.lat.toFixed(4)}, ${incident.here.lon.toFixed(4)}`} • <strong>Affected:</strong> {incident.affectedPersons || "unknown"}<br />
                      <strong>Hospital:</strong> {(incident.hospitals[incident.activeHospitalIndex]?.name || "None").replace(" (DEMO DATA)", "")} • <strong>Ambulance:</strong> {incident.ambulance.assigned ? `${incident.ambulance.unitId} (${incident.ambulance.status})` : "Pending Ack"}<br />
                      <strong>Family Alert:</strong> {incident.familyAlert.contactName} ({incident.familyAlert.maskedPhone}) — <span className="pill pill-grey">{incident.familyAlert.smsStatus}</span>
                    </div>

                    <div style={{ background: "#eff6ff", border: "1px solid #bfdbfe", borderRadius: 8, padding: 9, marginBottom: 8 }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
                        <strong style={{ fontSize: 12, color: "#1e3a8a" }}>AI Structured Report (Template Fallback)</strong>
                        <div style={{ display: "flex", gap: 4 }}>
                          {["en", "hi", "gu"].map(l => (
                            <button
                              key={l}
                              type="button"
                              className={`sub-tab ${reportLang === l ? "active" : ""}`}
                              style={{ padding: "2px 8px", fontSize: 11 }}
                              onClick={() => setReportLang(l)}
                            >
                              {l === "en" ? "EN" : l === "hi" ? "HI" : "GU"}
                            </button>
                          ))}
                        </div>
                      </div>
                      <div style={{ fontSize: 12.5 }}>{incident.reports?.[reportLang] || incident.reports?.en}</div>
                    </div>

                    <div className="row" style={{ flexWrap: "wrap" }}>
                      <button type="button" className="btn btn-green" style={{ flex: 1 }} disabled={!waitingAck} onClick={onAckAssign}>
                        <CheckCircle2 size={14} /> Acknowledge &amp; Assign
                      </button>
                      <button type="button" className="btn btn-amber" style={{ flex: 1 }} disabled={!waitingAck} onClick={onDecline}>
                        <AlertTriangle size={14} /> Decline / Escalate
                      </button>
                    </div>
                    <div className="row" style={{ flexWrap: "wrap" }}>
                      <button type="button" className="btn btn-outline" style={{ flex: 1 }} disabled={!incident.ambulance.assigned || isClosed || incident.ambulance.status === "Arrived"} onClick={() => onAmbulanceStatus("Arrived")}>
                        <Truck size={14} /> Mark Arrived
                      </button>
                      <button type="button" className="btn btn-outline" style={{ flex: 1 }} disabled={isClosed} onClick={onFailSms}>
                        <PhoneOff size={14} /> Test SMS Fail
                      </button>
                      <button type="button" className="btn btn-grey" style={{ flex: 1 }} disabled={isClosed} onClick={onCloseIncident}>
                        <XCircle size={14} /> Close Incident
                      </button>
                    </div>

                    <table>
                      <thead>
                        <tr><th>Hospital (DEMO DATA)</th><th>ED Availability</th><th>ETA</th><th>Ack Status</th></tr>
                      </thead>
                      <tbody>
                        {incident.hospitals.map((h, i) => (
                          <tr key={h.id}>
                            <td><strong>#{i + 1}</strong> {h.name.replace(" (DEMO DATA)", "")}</td>
                            <td>{h.edAvailability}</td>
                            <td>{h.etaMin}m</td>
                            <td><span className={`pill ${h.handoffStatus === "ACKNOWLEDGED" ? "pill-ok" : h.handoffStatus === "TIMED_OUT" || h.handoffStatus === "DECLINED" ? "pill-high" : "pill-blue"}`}>{h.handoffStatus}</span></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>

            {/* Right Column: Incident Map + Timeline */}
            <div>
              <div className="card">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                  <h3 className="card-title">Incident Map (SIMULATED GPS)</h3>
                  <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                    {slaRemainingSec > 0 && <span className="pill pill-warn">SLA: {slaRemainingSec}s</span>}
                    <a href={osmUrl} target="_blank" rel="noreferrer" className="small" style={{ color: "var(--blue)", fontWeight: 700, textDecoration: "none", display: "inline-flex", alignItems: "center", gap: 3 }}>
                      OpenStreetMap <ExternalLink size={12} />
                    </a>
                  </div>
                </div>

                <CorridorMap hospitals={hospitals} incident={incident} ambProgress={ambProgress} />

                {incident && (
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(6, 1fr)", gap: 4, marginTop: 8 }}>
                    {(ambulanceStatuses || []).map(st => {
                      const order = ambulanceStatuses.indexOf(st);
                      const cur = ambulanceStatuses.indexOf(incident.ambulance.status);
                      const done = order <= cur && (incident.ambulance.assigned || st === "Requested");
                      return (
                        <div key={st} style={{ textAlign: "center", fontSize: 10.5, fontWeight: 700, padding: "4px 2px", borderRadius: 6, background: done ? "#dcfce7" : "#f1f5f9", color: done ? "#166534" : "#64748b" }}>
                          {st}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="card">
                <h3 className="card-title" style={{ marginBottom: 8 }}>Timeline</h3>
                {!incident ? (
                  <div className="small">No active timeline selected.</div>
                ) : (
                  <div style={{ maxHeight: 280, overflowY: "auto" }}>
                    {incident.events.map((ev, i) => (
                      <div key={i} className="timeline-item">
                        <span className="tl-dot" />
                        <div>
                          <strong>{ev.step.replace(/_/g, " ")}</strong> — {new Date(ev.atMs).toLocaleTimeString()}
                          <div className="small">{ev.detail}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
