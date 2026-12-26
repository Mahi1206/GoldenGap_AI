import React from "react";

const MAP_BOUNDS = { minLon: 72.77, maxLon: 73.09, minLat: 22.44, maxLat: 22.72 };

function project(pt) {
  const x = 30 + ((pt.lon - MAP_BOUNDS.minLon) / (MAP_BOUNDS.maxLon - MAP_BOUNDS.minLon)) * 460;
  const y = 275 - ((pt.lat - MAP_BOUNDS.minLat) / (MAP_BOUNDS.maxLat - MAP_BOUNDS.minLat)) * 245;
  return {
    x: Math.max(18, Math.min(502, x)),
    y: Math.max(20, Math.min(282, y))
  };
}

export default function CorridorMap({ hospitals, incident, ambProgress }) {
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

  const crashPt = incident ? project(incident.here) : null;
  const ackHosp = incident ? incident.hospitals.find(h => h.handoffStatus === "ACKNOWLEDGED") : null;
  const ackPt = ackHosp ? project(ackHosp) : null;

  return (
    <svg className="map" viewBox="0 0 520 300" aria-label="Anand-Nadiad Corridor Map">
      <polyline points={hwyPts} fill="none" stroke="#94a3b8" strokeWidth="6" strokeLinecap="round" />
      <polyline points={hwyPts} fill="none" stroke="#fef08a" strokeWidth="1.5" strokeDasharray="6,5" />
      <polyline points={shPts} fill="none" stroke="#cbd5e1" strokeWidth="4" strokeLinecap="round" />

      <text x="355" y="182" fontSize="11" fill="#475569" fontWeight="600">NH-48 Corridor</text>
      <text x="108" y="48" fontSize="11" fill="#64748b" fontWeight="700">NADIAD</text>
      <text x="315" y="142" fontSize="11" fill="#64748b" fontWeight="700">ANAND</text>
      <text x="135" y="184" fontSize="11" fill="#64748b" fontWeight="700">KARAMSAD</text>

      {hospitals.map(h => {
        const p = project(h);
        let fill = "#cbd5e1";
        let stroke = "#64748b";
        let r = h.trauma ? 8 : 6;
        if (incident) {
          const m = incident.hospitals.find(x => x.id === h.id);
          if (m) {
            if (m.handoffStatus === "ACKNOWLEDGED") { fill = "#16a34a"; stroke = "#14532d"; r = 10; }
            else if (m.handoffStatus === "SENT" || m.handoffStatus === "DELIVERED") { fill = "#f59e0b"; stroke = "#78350f"; r = 10; }
            else if (m.handoffStatus === "TIMED_OUT" || m.handoffStatus === "DECLINED") { fill = "#a855f7"; stroke = "#581c87"; }
            else { fill = "#3b82f6"; stroke = "#1e3a8a"; }
          }
        }
        const shortName = h.name
          .replace(" (DEMO DATA)", "")
          .replace(" (Sample Ref)", "")
          .replace(" Sample Primary Health Centre", " PHC")
          .replace(" Sample Clinic", " Clinic");
        let tx = p.x + 11;
        let ty = p.y + 4;
        let anchor = "start";
        if (h.id === "karamsad-l1") { tx = p.x - 10; ty = p.y + 20; anchor = "middle"; }
        else if (h.id === "vasad-phc") { tx = p.x - 10; ty = p.y - 11; anchor = "end"; }
        else if (h.id === "anand-trauma") { tx = p.x + 11; ty = p.y - 4; }

        return (
          <g key={h.id}>
            <circle cx={p.x} cy={p.y} r={r} fill={fill} stroke={stroke} strokeWidth="2" />
            <text x={tx} y={ty} textAnchor={anchor} fontSize="10" fontWeight="600" fill="#0f172a">
              {shortName}
            </text>
          </g>
        );
      })}

      {crashPt && (
        <g>
          <circle cx={crashPt.x} cy={crashPt.y} r="13" fill="rgba(220,38,38,0.22)" />
          <circle cx={crashPt.x} cy={crashPt.y} r="6" fill="#dc2626" stroke="#fff" strokeWidth="2" />
          <text x={crashPt.x} y={crashPt.y - 12} textAnchor="middle" fontSize="11" fontWeight="700" fill="#991b1b">
            SOS ({incident.witnessCount}x)
          </text>
        </g>
      )}

      {ackPt && crashPt && (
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
          <text
            x={ackPt.x + (crashPt.x - ackPt.x) * ambProgress}
            y={ackPt.y + (crashPt.y - ackPt.y) * ambProgress + 5}
            textAnchor="middle"
            fontSize="18"
          >
            🚑
          </text>
        </g>
      )}
    </svg>
  );
}
