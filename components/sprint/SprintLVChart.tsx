"use client";

// Individual sled load-velocity profile (0143): total sled mass (kg) on
// the x-axis, 10m average velocity (m/s) on the y-axis. Measured points
// are solid, the unresisted baseline is a dashed line, and estimated
// loads (interpolated between measured loads, never beyond them) are
// hollow diamonds labelled "est." so they can't be mistaken for results.

export interface LVPoint {
  total_kg: number;
  velocity: number;
  label?: string;
}

export interface LVEstimate {
  total_kg: number;
  velocity: number;
  label: string;
}

export default function SprintLVChart({
  points,
  baselineVelocity,
  estimates = [],
  height = 260,
}: {
  points: LVPoint[];
  baselineVelocity: number | null;
  estimates?: LVEstimate[];
  height?: number;
}) {
  const W = 640;
  const H = height;
  const pad = { l: 48, r: 16, t: 16, b: 40 };
  const all = [...points, ...estimates];
  if (!all.length && baselineVelocity == null) return null;

  const maxKg = Math.max(10, ...all.map((p) => p.total_kg)) * 1.08;
  const vs = [...all.map((p) => p.velocity), ...(baselineVelocity != null ? [baselineVelocity] : [])];
  const vMax = Math.ceil((Math.max(...vs) + 0.3) * 2) / 2;
  const vMin = Math.max(0, Math.floor((Math.min(...vs) - 0.3) * 2) / 2);
  const x = (kg: number) => pad.l + (kg / maxKg) * (W - pad.l - pad.r);
  const y = (v: number) => pad.t + (1 - (v - vMin) / Math.max(0.1, vMax - vMin)) * (H - pad.t - pad.b);

  const kgStep = maxKg > 60 ? 10 : 5;
  const kgTicks: number[] = [];
  for (let k = 0; k <= maxKg; k += kgStep) kgTicks.push(k);
  const vTicks: number[] = [];
  for (let v = vMin; v <= vMax + 1e-9; v += 0.5) vTicks.push(Math.round(v * 10) / 10);

  const sorted = [...points].sort((a, b) => a.total_kg - b.total_kg);
  const path = sorted.map((p, i) => `${i ? "L" : "M"}${x(p.total_kg).toFixed(1)},${y(p.velocity).toFixed(1)}`).join(" ");

  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" style={{ display: "block", maxWidth: W }} role="img" aria-label="Load-velocity profile">
      {vTicks.map((v) => (
        <g key={`v${v}`}>
          <line x1={pad.l} x2={W - pad.r} y1={y(v)} y2={y(v)} stroke="var(--line)" strokeWidth={1} />
          <text x={pad.l - 6} y={y(v) + 4} fontSize={11} textAnchor="end" fill="var(--mute)">{v.toFixed(1)}</text>
        </g>
      ))}
      {kgTicks.map((k) => (
        <text key={`k${k}`} x={x(k)} y={H - pad.b + 16} fontSize={11} textAnchor="middle" fill="var(--mute)">{k}</text>
      ))}
      <text x={(pad.l + W - pad.r) / 2} y={H - 6} fontSize={11} textAnchor="middle" fill="var(--mute)">Total sled mass (kg)</text>
      <text x={12} y={(pad.t + H - pad.b) / 2} fontSize={11} textAnchor="middle" fill="var(--mute)" transform={`rotate(-90 12 ${(pad.t + H - pad.b) / 2})`}>10m average velocity (m/s)</text>

      {baselineVelocity != null && (
        <g>
          <line x1={pad.l} x2={W - pad.r} y1={y(baselineVelocity)} y2={y(baselineVelocity)} stroke="#4DC3FF" strokeDasharray="5 4" strokeWidth={1.5} />
          <text x={W - pad.r} y={y(baselineVelocity) - 5} fontSize={11} textAnchor="end" fill="#4DC3FF">Unresisted {baselineVelocity.toFixed(2)} m/s</text>
        </g>
      )}

      {sorted.length > 1 && <path d={path} fill="none" stroke="var(--accent)" strokeWidth={2} opacity={0.6} />}
      {sorted.map((p) => (
        <g key={`p${p.total_kg}`}>
          <circle cx={x(p.total_kg)} cy={y(p.velocity)} r={5} fill="var(--accent)" />
          <text x={x(p.total_kg)} y={y(p.velocity) - 9} fontSize={10.5} textAnchor="middle" fill="var(--text)">{p.velocity.toFixed(2)}</text>
        </g>
      ))}
      {estimates.map((e, i) => (
        <g key={`e${i}`}>
          <path
            d={`M${x(e.total_kg)},${y(e.velocity) - 7} L${x(e.total_kg) + 7},${y(e.velocity)} L${x(e.total_kg)},${y(e.velocity) + 7} L${x(e.total_kg) - 7},${y(e.velocity)} Z`}
            fill="none" stroke="#F59E0B" strokeWidth={2}
          />
          <text x={x(e.total_kg)} y={y(e.velocity) + 20} fontSize={10.5} textAnchor="middle" fill="#F59E0B">est. {e.label}</text>
        </g>
      ))}
    </svg>
  );
}
