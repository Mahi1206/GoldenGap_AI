import React, { useState, useEffect, useCallback, useMemo, useRef } from "react";
import {
  CORRIDOR_CENTER,
  SAMPLE_FICTIONAL_PROFILE,
  CORRIDOR_HOSPITALS,
  SCENARIO_PRESETS,
  AMBULANCE_STATUSES,
  analyzeIncident
} from "../../logic.js";
import UserApp from "./components/UserApp.jsx";
import HospitalDesk from "./components/HospitalDesk.jsx";

export default function App() {
  const isHospitalPortal =
    typeof window !== "undefined" &&
    (window.location.pathname.startsWith("/hospital") || window.location.pathname.startsWith("/desk"));

  const [hospitals, setHospitals] = useState(CORRIDOR_HOSPITALS);
  const [ambulanceStatuses, setAmbulanceStatuses] = useState(AMBULANCE_STATUSES);
  const [sseConnected, setSseConnected] = useState(false);

  const [incident, setIncident] = useState(null);
  const [ambProgress, setAmbProgress] = useState(0);
  const [slaRemainingSec, setSlaRemainingSec] = useState(0);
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
  const [demoStepText, setDemoStepText] = useState("");
  const demoTimersRef = useRef([]);

  const [profile, setProfile] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem("gg_profile"));
    } catch {
      return null;
    }
  });

  const [formState, setFormState] = useState({
    here: { lat: CORRIDOR_CENTER.lat, lon: CORRIDOR_CENTER.lon },
    gpsReal: false,
    gpsStatusText: `Anand–Nadiad Corridor (${CORRIDOR_CENTER.lat.toFixed(4)}, ${CORRIDOR_CENTER.lon.toFixed(4)})`,
    manualLandmark: "",
    roadType: "highway",
    who: "self",
    affectedPersons: "1",
    flags: { unconscious: false, bleeding: false, trapped: false, multiVictim: false, helmetless: false },
    note: "",
    forceNoReplyFirst: false,
    forceSmsFail: false
  });

  const liveTriage = useMemo(
    () => analyzeIncident({ flags: formState.flags, note: formState.note, roadType: formState.roadType }),
    [formState.flags, formState.note, formState.roadType]
  );

  const clearDemoTimers = () => {
    demoTimersRef.current.forEach(clearTimeout);
    demoTimersRef.current = [];
  };

  const refreshGps = useCallback(() => {
    setFormState(prev => ({ ...prev, gpsStatusText: "Checking GPS..." }));
    const fallback = () => {
      setFormState(prev => ({
        ...prev,
        here: { lat: CORRIDOR_CENTER.lat, lon: CORRIDOR_CENTER.lon },
        gpsReal: false,
        gpsStatusText: `Weak/Unavailable GPS: Anand–Nadiad (${CORRIDOR_CENTER.lat.toFixed(4)}, ${CORRIDOR_CENTER.lon.toFixed(4)})`
      }));
    };
    if (!navigator.geolocation) return fallback();
    navigator.geolocation.getCurrentPosition(
      pos => {
        setFormState(prev => ({
          ...prev,
          here: { lat: pos.coords.latitude, lon: pos.coords.longitude },
          gpsReal: true,
          gpsStatusText: `Live GPS (${pos.coords.latitude.toFixed(4)}, ${pos.coords.longitude.toFixed(4)})`
        }));
      },
      fallback,
      { enableHighAccuracy: true, timeout: 6000 }
    );
  }, []);

  useEffect(() => {
    fetch("/api/bootstrap")
      .then(r => r.json())
      .then(data => {
        if (data.hospitals) setHospitals(data.hospitals);
        if (data.ambulanceStatuses) setAmbulanceStatuses(data.ambulanceStatuses);
        setIncident(data.incident || null);
        setAmbProgress(data.ambProgress || 0);
        setSlaRemainingSec(data.slaRemainingSec || 0);
        if (data.dashboard) setDashboard(data.dashboard);
      })
      .catch(() => {});

    const es = new EventSource("/api/events");
    es.onopen = () => setSseConnected(true);
    es.onerror = () => setSseConnected(false);
    es.onmessage = ev => {
      const msg = JSON.parse(ev.data);
      setIncident(msg.incident || null);
      setAmbProgress(msg.ambProgress || 0);
      setSlaRemainingSec(msg.slaRemainingSec || 0);
      if (msg.dashboard) setDashboard(msg.dashboard);
    };
    return () => {
      es.close();
      clearDemoTimers();
    };
  }, []);

  async function saveProfile(p) {
    setProfile(p);
    try {
      localStorage.setItem("gg_profile", JSON.stringify(p));
    } catch {}
    await fetch("/api/profiles", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(p)
    }).catch(() => {});
  }

  const triggerSos = useCallback(async (overridePayload = null) => {
    const payload = overridePayload || {
      here: formState.here,
      gpsReal: formState.gpsReal,
      manualLandmark: formState.manualLandmark,
      roadType: formState.roadType,
      who: formState.who === "other" || formState.who === "others" ? "other" : "self",
      affectedPersons: formState.affectedPersons || "unknown",
      flags: formState.flags,
      note: formState.note,
      profile: profile || SAMPLE_FICTIONAL_PROFILE,
      forceNoReplyFirst: formState.forceNoReplyFirst,
      forceSmsFail: formState.forceSmsFail
    };
    const res = await fetch("/api/incidents", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    setIncident(data.incident);
    setSlaRemainingSec(data.slaRemainingSec || 0);
    return data.incident;
  }, [formState, profile]);

  async function cancelSos() {
    await fetch("/api/incidents/cancelled", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        reporterName: profile?.name || "Reporter",
        who: formState.who
      })
    }).catch(() => {});
  }

  async function addWitness(mode = "merge") {
    if (!incident) return;
    await fetch(`/api/incidents/${incident.id}/witness`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode, name: "Second Witness" })
    });
  }

  async function resetDemo(clearHistory = true) {
    clearDemoTimers();
    setDemoStepText("");
    await fetch("/api/reset", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ clearHistory })
    });
    setIncident(null);
    setAmbProgress(0);
    setSlaRemainingSec(0);
  }

  async function selectIncident(id) {
    await fetch(`/api/select-incident/${id}`, { method: "POST" });
  }

  async function ackAssign() {
    if (!incident) return;
    await fetch(`/api/incidents/${incident.id}/ack`, { method: "POST" });
  }

  async function declineEscalate() {
    if (!incident) return;
    await fetch(`/api/incidents/${incident.id}/decline`, { method: "POST" });
  }

  async function updateAmbStatus(status) {
    if (!incident) return;
    await fetch(`/api/incidents/${incident.id}/ambulance/status`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status })
    });
  }

  async function closeIncident() {
    if (!incident) return;
    await fetch(`/api/incidents/${incident.id}/close`, { method: "POST" });
  }

  async function failSms() {
    if (!incident) return;
    await fetch(`/api/incidents/${incident.id}/sms-fail`, { method: "POST" });
  }

  function runGuided14StepDemo() {
    clearDemoTimers();
    const step = (ms, fn) => {
      const id = setTimeout(fn, ms);
      demoTimersRef.current.push(id);
    };

    const p = SCENARIO_PRESETS.anand_critical;
    let createdId = null;

    setDemoStepText("Demo 1-3/14: Sample profile loaded, witness SOS triggered & 4s countdown elapsed...");
    step(1200, async () => {
      const inc = await triggerSos({
        here: { lat: p.lat, lon: p.lon },
        gpsReal: true,
        manualLandmark: p.manualLandmark,
        roadType: "highway",
        who: "other",
        affectedPersons: "1",
        flags: p.flags,
        note: p.note,
        profile: SAMPLE_FICTIONAL_PROFILE,
        forceNoReplyFirst: true,
        forceSmsFail: false
      });
      createdId = inc.id;
      setDemoStepText(`Demo 4-8/14: ${createdId} created, Hospital #1 notified & family SMS simulated. Waiting 4s SLA timeout...`);
    });

    step(6200, () => {
      setDemoStepText("Demo 9-10/14: Hospital #1 timed out -> auto-escalated to Hospital #2. Assigning simulated ambulance...");
    });

    step(7800, async () => {
      if (createdId) await fetch(`/api/incidents/${createdId}/ack`, { method: "POST" });
      setDemoStepText("Demo 11-13/14: Simulated ambulance En route on corridor map!");
    });

    step(15000, async () => {
      if (createdId) await fetch(`/api/incidents/${createdId}/close`, { method: "POST" });
      if (createdId) await fetch(`/api/select-incident/${createdId}`, { method: "POST" });
      setDemoStepText("Demo 14/14 Complete: Incident closed and full audit timeline preserved in SQLite!");
    });
  }

  if (isHospitalPortal) {
    return (
      <HospitalDesk
        sseConnected={sseConnected}
        hospitals={hospitals}
        ambulanceStatuses={ambulanceStatuses}
        incident={incident}
        dashboard={dashboard}
        ambProgress={ambProgress}
        slaRemainingSec={slaRemainingSec}
        demoStepText={demoStepText}
        onRunDemo={runGuided14StepDemo}
        onResetDemo={() => resetDemo(true)}
        onSelectIncident={selectIncident}
        onAckAssign={ackAssign}
        onDecline={declineEscalate}
        onAmbulanceStatus={updateAmbStatus}
        onCloseIncident={closeIncident}
        onFailSms={failSms}
      />
    );
  }

  return (
    <UserApp
      sseConnected={sseConnected}
      profile={profile}
      sampleProfile={SAMPLE_FICTIONAL_PROFILE}
      onSaveProfile={saveProfile}
      formState={formState}
      setFormState={setFormState}
      liveTriage={liveTriage}
      incident={incident}
      hospitals={hospitals}
      ambProgress={ambProgress}
      slaRemainingSec={slaRemainingSec}
      onTriggerSos={() => triggerSos()}
      onCancelSos={cancelSos}
      onAddWitness={addWitness}
      onCloseSos={closeIncident}
      onRefreshGps={refreshGps}
    />
  );
}
