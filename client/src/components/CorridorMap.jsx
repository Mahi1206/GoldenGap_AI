import React, { useId } from "react";

const MAP_BOUNDS = { minLon: 72.77, maxLon: 73.09, minLat: 22.44, maxLat: 22.72 };

function isValidCoord(pt) {
  return Boolean(
    pt &&
    typeof pt.lat === "number" &&
    typeof pt.lon === "number" &&
    Number.isFinite(pt.lat) &&
    Number.isFinite(pt.lon) &&
    pt.lat >= -90 &&
    pt.lat <= 90 &&
    pt.lon >= -180 &&
    pt.lon <= 180
  );
}

function isOutOfBounds(pt) {
  return (
    pt.lon < MAP_BOUNDS.minLon ||
    pt.lon > MAP_BOUNDS.maxLon ||
    pt.lat < MAP_BOUNDS.minLat ||
    pt.lat > MAP_BOUNDS.maxLat
  );
}

function project(pt) {
  const x = 30 + ((pt.lon - MAP_BOUNDS.minLon) / (MAP_BOUNDS.maxLon - MAP_BOUNDS.minLon)) * 460;
  const y = 275 - ((pt.lat - MAP_BOUNDS.minLat) / (MAP_BOUNDS.maxLat - MAP_BOUNDS.minLat)) * 245;
  return {
    x: Math.max(20, Math.min(500, x)),
    y: Math.max(22, Math.min(280, y))
  };
}

export default function CorridorMap({
  hospitals = [],
  excludedHospitals = [],
  incident = null,
  ambProgress = 0
}) {
  const titleId = useId();
  const descId = useId();

  const hwyPts = [
    { lat: 22.71, lon: 72.86 },
    { lat: 22.64, lon: 72.88 },
    { lat: 22.57, lon: 72.94 },
    { lat: 22.46, lon: 73.06 }
  ]
    .map(project)
    .map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`)
    .join(" ");

  const shPts = [
    { lat: 22.69, lon: 72.86 },
    { lat: 22.55, lon: 72.89 },
    { lat: 22.48, lon: 72.81 }
  ]
    .map(project)
    .map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`)
    .join(" ");

  const isClosed = Boolean(incident && incident.overallStatus === "CLOSED");
  const hasCrashCoords = Boolean(incident && !isClosed && isValidCoord(incident.here));
  const crashOutOfBounds = hasCrashCoords && isOutOfBounds(incident.here);
  const crashPt = hasCrashCoords ? project(incident.here) : null;

  const incHospitals = Array.isArray(incident?.hospitals) ? incident.hospitals : [];
  const ackHosp = !isClosed ? incHospitals.find(h => h.handoffStatus === "ACKNOWLEDGED" && isValidCoord(h)) : null;
  const ackPt = ackHosp ? project(ackHosp) : null;
  const showAmbulance = Boolean(
    !isClosed &&
    incident?.ambulance?.assigned &&
    ackPt &&
    crashPt
  );
  const clampedProgress = Math.max(0, Math.min(1, Number.isFinite(ambProgress) ? ambProgress : 0));

  // Merge hospitals + excludedHospitals so excluded primary clinics always render distinctly
  const byId = new Map();
  for (const h of Array.isArray(hospitals) ? hospitals : []) {
    if (h?.id && isValidCoord(h)) byId.set(h.id, h);
  }
  const exList = Array.isArray(excludedHospitals) && excludedHospitals.length
    ? excludedHospitals
    : Array.isArray(incident?.excludedHospitals)
      ? incident.excludedHospitals
      : [];
  for (const h of exList) {
    if (h?.id && isValidCoord(h) && !byId.has(h.id)) {
      byId.set(h.id, { ...h, trauma: false });
    }
  }
  const renderHospitals = Array.from(byId.values());

  return (
    <div className="map-wrap">
      <svg
        className="map"
        viewBox="0 0 520 300"
        role="img"
        aria-labelledby={`${titleId} ${descId}`}
      >
        <title id={titleId}>Anand–Nadiad Corridor Demo Map</title>
        <desc id={descId}>
          Schematic map showing fictional DEMO DATA trauma hospitals, excluded non-trauma clinics,
          {hasCrashCoords ? " active SOS location," : ""}
          {showAmbulance ? " and simulated ambulance route." : " corridor roads NH-48 and state highway."}
        </desc>

        <rect x="0" y="0" width="520" height="300" fill="#f8fafc" />
        <polyline points={hwyPts} fill="none" stroke="#94a3b8" strokeWidth="6" strokeLinecap="round" />
        <polyline points={hwyPts} fill="none" stroke="#fef08a" strokeWidth="1.5" strokeDasharray="6,5" />
        <polyline points={shPts} fill="none" stroke="#cbd5e1" strokeWidth="4" strokeLinecap="round" />

        <text x="362" y="198" fontSize="11" fill="#475569" fontWeight="600">NH-48 Corridor</text>
        <text x="114" y="42" textAnchor="end" fontSize="11" fill="#64748b" fontWeight="700">NADIAD</text>
        <text x="308" y="128" fontSize="11" fill="#64748b" fontWeight="700">ANAND</text>
        <text x="128" y="156" textAnchor="end" fontSize="11" fill="#64748b" fontWeight="700">KARAMSAD</text>

        {renderHospitals.map(h => {
          const p = project(h);
          const isExcluded = !h.trauma;
          let fill = isExcluded ? "#ffffff" : "#3b82f6";
          let stroke = isExcluded ? "#64748b" : "#1e3a8a";
          let r = h.trauma ? 8 : 6;
          if (incident && h.trauma) {
            const m = incHospitals.find(x => x.id === h.id);
            if (m) {
              if (m.handoffStatus === "ACKNOWLEDGED") {
                fill = "#16a34a"; stroke = "#14532d"; r = 10;
              } else if (m.handoffStatus === "SENT" || m.handoffStatus === "DELIVERED") {
                fill = "#f59e0b"; stroke = "#78350f"; r = 10;
              } else if (m.handoffStatus === "TIMED_OUT" || m.handoffStatus === "DECLINED") {
                fill = "#dc2626"; stroke = "#7f1d1d"; r = 8;
              } else {
                fill = "#3b82f6"; stroke = "#1e3a8a";
              }
            }
          }
          const shortName = String(h.name || "Facility")
            .replace(" (DEMO DATA)", "")
            .replace(" (Sample Ref)", "")
            .replace("Karamsad Tertiary Trauma Centre", "Karamsad L1 Trauma")
            .replace("Anand Emergency & Trauma Unit", "Anand Trauma Unit")
            .replace("Nadiad Civil Trauma Desk", "Nadiad Civil Trauma")
            .replace(" Sample Primary Health Centre", " PHC")
            .replace(" Sample Clinic", " Clinic");
          let tx = p.x + 12;
          let ty = p.y + 4;
          let anchor = "start";
          if (h.id === "karamsad-l1") { tx = p.x - 14; ty = p.y + 4; anchor = "end"; }
          else if (h.id === "borsad-clinic") { tx = p.x + 11; ty = p.y + 12; anchor = "start"; }
          else if (h.id === "vasad-phc") { tx = p.x - 12; ty = p.y + 18; anchor = "end"; }
          else if (h.id === "anand-trauma") { tx = p.x + 12; ty = p.y - 6; anchor = "start"; }
          else if (h.id === "nadiad-trauma") { tx = p.x + 12; ty = p.y + 4; anchor = "start"; }
          else if (p.x > 390) { tx = p.x - 11; anchor = "end"; }

          return (
            <g key={h.id}>
              <circle
                cx={p.x}
                cy={p.y}
                r={r}
                fill={fill}
                stroke={stroke}
                strokeWidth="2"
                strokeDasharray={isExcluded ? "3,2" : undefined}
              />
              <text x={tx} y={ty} textAnchor={anchor} fontSize="10.5" fontWeight="600" fill={isExcluded ? "#64748b" : "#0f172a"}>
                {shortName}
              </text>
            </g>
          );
        })}

        {showAmbulance && (
          <g>
            <line
              x1={ackPt.x}
              y1={ackPt.y}
              x2={crashPt.x}
              y2={crashPt.y}
              stroke="#16a34a"
              strokeWidth="2.5"
              strokeDasharray="5,4"
            />
            <circle
              cx={ackPt.x + (crashPt.x - ackPt.x) * clampedProgress}
              cy={ackPt.y + (crashPt.y - ackPt.y) * clampedProgress}
              r="11"
              fill="#dcfce7"
              stroke="#15803d"
              strokeWidth="2"
            />
            <text
              x={ackPt.x + (crashPt.x - ackPt.x) * clampedProgress}
              y={ackPt.y + (crashPt.y - ackPt.y) * clampedProgress + 5}
              textAnchor="middle"
              fontSize="13"
              aria-hidden="true"
            >
              🚑
            </text>
          </g>
        )}

        {crashPt && (
          <g>
            <circle cx={crashPt.x} cy={crashPt.y} r="13" fill="rgba(220,38,38,0.22)" />
            <circle cx={crashPt.x} cy={crashPt.y} r="6" fill="#dc2626" stroke="#fff" strokeWidth="2" />
            <text
              x={Math.max(48, Math.min(472, crashPt.x))}
              y={Math.max(16, crashPt.y - 14)}
              textAnchor="middle"
              fontSize="11"
              fontWeight="700"
              fill="#991b1b"
            >
              SOS ({incident.witnessCount || 1}x){crashOutOfBounds ? " *" : ""}
            </text>
          </g>
        )}

        {isClosed && (
          <g>
            <rect x="96" y="128" width="328" height="44" rx="10" fill="rgba(15,23,42,0.86)" />
            <text x="260" y="148" textAnchor="middle" fontSize="12" fontWeight="700" fill="#fff">
              Incident Closed — Live Location Redacted
            </text>
            <text x="260" y="164" textAnchor="middle" fontSize="10.5" fill="#cbd5e1">
              Coordinates cleared for privacy (audit log preserved)
            </text>
          </g>
        )}

        {incident && !isClosed && !hasCrashCoords && (
          <g>
            <rect x="82" y="128" width="356" height="44" rx="10" fill="rgba(120,53,15,0.9)" />
            <text x="260" y="148" textAnchor="middle" fontSize="12" fontWeight="700" fill="#fff">
              No GPS Coordinates — Manual Landmark Only
            </text>
            <text x="260" y="164" textAnchor="middle" fontSize="10.5" fill="#fde68a">
              {incident.manualLandmark ? incident.manualLandmark.slice(0, 48) : "Add a landmark to help responders locate the scene"}
            </text>
          </g>
        )}

        {crashOutOfBounds && (
          <g>
            <rect x="10" y="272" width="248" height="22" rx="6" fill="rgba(180,83,9,0.92)" />
            <text x="18" y="287" fontSize="10.5" fontWeight="700" fill="#fff">
              * Outside corridor bounds — pinned to edge
            </text>
          </g>
        )}
      </svg>

      <div className="map-legend" aria-label="Map legend">
        <span className="legend-item"><span className="lg-dot lg-trauma" /> Trauma (Standby)</span>
        <span className="legend-item"><span className="lg-dot lg-wait" /> Awaiting Ack</span>
        <span className="legend-item"><span className="lg-dot lg-ack" /> Acknowledged</span>
        <span className="legend-item"><span className="lg-dot lg-fail" /> Declined / Timeout</span>
        <span className="legend-item"><span className="lg-dot lg-excl" /> Non-trauma (Excluded)</span>
        <span className="legend-item"><span className="lg-dot lg-crash" /> Crash SOS</span>
        <span className="legend-item">🚑 Ambulance (Sim)</span>
      </div>
    </div>
  );
}
