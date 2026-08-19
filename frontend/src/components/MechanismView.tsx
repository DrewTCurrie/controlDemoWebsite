import type { Mechanism } from "../sim/mechanisms";
import { rad2deg, radps2rpm, fmt } from "../format";

interface Props {
  mech: Mechanism;
  q: number; // SI position (rad or m), or accumulated angle for velocity mode
  qdot: number; // SI velocity
  spq: number; // setpoint position (rad or m)
  spv: number; // setpoint velocity
}

type Visual = "sideArm" | "topRotor" | "wheel" | "elevator" | "drivetrain" | "climber";

function visualOf(mech: Mechanism): Visual {
  switch (mech.key) {
    case "arm":
    case "wrist":
    case "hood":
      return "sideArm";
    case "turret":
    case "swerveSteer":
      return "topRotor";
    case "flywheel":
    case "intakeRoller":
      return "wheel";
    case "elevator":
      return "elevator";
    case "drivetrain":
      return "drivetrain";
    case "climber":
      return "climber";
    default:
      return "sideArm";
  }
}

export default function MechanismView(props: Props) {
  const visual = visualOf(props.mech);
  return (
    <div className="rounded-lg bg-slate-950 border border-slate-800 p-2">
      <svg viewBox="0 0 300 300" className="w-full aspect-square">
        <defs>
          <marker id="arrow" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto">
            <path d="M0,0 L6,3 L0,6 Z" fill="#ef4444" />
          </marker>
        </defs>
        {visual === "sideArm" && <SideArm {...props} />}
        {visual === "topRotor" && <TopRotor {...props} />}
        {visual === "wheel" && <Wheel {...props} />}
        {visual === "elevator" && <Elevator {...props} />}
        {visual === "drivetrain" && <Drivetrain {...props} />}
        {visual === "climber" && <Climber {...props} />}
      </svg>
    </div>
  );
}

function SideArm({ q, spq }: Props) {
  const px = 150;
  const py = 205;
  const L = 115;
  const end = (a: number): [number, number] => [px + L * Math.cos(a), py - L * Math.sin(a)];
  const [ex, ey] = end(q);
  const [gx, gy] = end(spq);
  return (
    <g>
      <line x1="30" y1={py} x2="270" y2={py} stroke="#1e293b" strokeWidth="2" />
      {/* setpoint ghost */}
      <line x1={px} y1={py} x2={gx} y2={gy} stroke="#f59e0b" strokeWidth="3" opacity="0.35" />
      {/* arm */}
      <line x1={px} y1={py} x2={ex} y2={ey} stroke="#38bdf8" strokeWidth="8" strokeLinecap="round" />
      <circle cx={ex} cy={ey} r="9" fill="#0ea5e9" />
      <circle cx={px} cy={py} r="7" fill="#94a3b8" />
      {/* gravity */}
      <line x1="255" y1="40" x2="255" y2="80" stroke="#ef4444" strokeWidth="2" markerEnd="url(#arrow)" />
      <text x="248" y="34" fill="#ef4444" fontSize="10" textAnchor="middle">
        g
      </text>
      <Readout lines={[`angle: ${fmt(rad2deg(q), 1)}°`, `target: ${fmt(rad2deg(spq), 1)}°`]} />
    </g>
  );
}

function TopRotor({ q, spq }: Props) {
  const cx = 150;
  const cy = 150;
  const r = 105;
  const tip = (a: number): [number, number] => [cx + r * Math.cos(a), cy - r * Math.sin(a)];
  const [ex, ey] = tip(q);
  const [gx, gy] = tip(spq);
  return (
    <g>
      <circle cx={cx} cy={cy} r={r} fill="none" stroke="#1e293b" strokeWidth="2" />
      <circle cx={cx} cy={cy} r="14" fill="#334155" />
      <line x1={cx} y1={cy} x2={gx} y2={gy} stroke="#f59e0b" strokeWidth="4" opacity="0.35" />
      <line x1={cx} y1={cy} x2={ex} y2={ey} stroke="#38bdf8" strokeWidth="6" strokeLinecap="round" />
      <circle cx={ex} cy={ey} r="8" fill="#0ea5e9" />
      <text x={cx} y="30" fill="#475569" fontSize="10" textAnchor="middle">
        top view (no gravity)
      </text>
      <Readout lines={[`angle: ${fmt(rad2deg(q), 1)}°`, `target: ${fmt(rad2deg(spq), 1)}°`]} />
    </g>
  );
}

function Wheel({ q, qdot, spv }: Props) {
  const cx = 150;
  const cy = 145;
  const r = 95;
  const spokes = 6;
  const lines = [];
  for (let i = 0; i < spokes; i++) {
    const a = q + (i * Math.PI * 2) / spokes;
    lines.push([cx + r * Math.cos(a), cy - r * Math.sin(a)]);
  }
  const rpm = radps2rpm(qdot);
  const targetRpm = radps2rpm(spv);
  const atSpeed = Math.abs(qdot - spv) < Math.max(2, Math.abs(spv) * 0.03);
  return (
    <g>
      <circle cx={cx} cy={cy} r={r} fill="#0f172a" stroke={atSpeed ? "#22c55e" : "#334155"} strokeWidth="4" />
      {lines.map(([x, y], i) => (
        <line key={i} x1={cx} y1={cy} x2={x} y2={y} stroke="#38bdf8" strokeWidth="4" strokeLinecap="round" />
      ))}
      <circle cx={cx} cy={cy} r="10" fill="#94a3b8" />
      <Readout
        lines={[`speed: ${fmt(rpm, 0)} RPM`, `target: ${fmt(targetRpm, 0)} RPM`, atSpeed ? "at speed ✓" : "spinning up…"]}
      />
    </g>
  );
}

function Elevator({ mech, q, spq }: Props) {
  const top = 40;
  const bottom = 260;
  const x = 150;
  const travel = Math.max(mech.goalRange[1], 0.001);
  const yOf = (h: number) => bottom - (Math.max(0, Math.min(travel, h)) / travel) * (bottom - top);
  const cy = yOf(q);
  const gy = yOf(spq);
  return (
    <g>
      <line x1={x} y1={top} x2={x} y2={bottom} stroke="#1e293b" strokeWidth="6" />
      <rect x={x - 34} y={gy - 10} width="68" height="20" fill="#f59e0b" opacity="0.3" rx="3" />
      <rect x={x - 34} y={cy - 12} width="68" height="24" fill="#0ea5e9" rx="4" />
      <line x1="230" y1="60" x2="230" y2="100" stroke="#ef4444" strokeWidth="2" markerEnd="url(#arrow)" />
      <text x="230" y="52" fill="#ef4444" fontSize="10" textAnchor="middle">
        g
      </text>
      <Readout lines={[`height: ${fmt(q, 2)} m`, `target: ${fmt(spq, 2)} m`]} />
    </g>
  );
}

function Drivetrain({ mech, q, spq }: Props) {
  const left = 30;
  const right = 250;
  const y = 180;
  const travel = Math.max(mech.goalRange[1], 0.001);
  const xOf = (d: number) => left + (Math.max(0, Math.min(travel, d)) / travel) * (right - left);
  const cx = xOf(q);
  const gx = xOf(spq);
  return (
    <g>
      <line x1={left} y1={y + 22} x2={right + 20} y2={y + 22} stroke="#1e293b" strokeWidth="3" />
      <rect x={gx - 5} y={y - 30} width="10" height="52" fill="#f59e0b" opacity="0.5" rx="2" />
      <rect x={cx - 22} y={y - 18} width="44" height="40" fill="#0ea5e9" rx="5" />
      <circle cx={cx - 12} cy={y + 22} r="8" fill="#334155" />
      <circle cx={cx + 12} cy={y + 22} r="8" fill="#334155" />
      <Readout lines={[`distance: ${fmt(q, 2)} m`, `target: ${fmt(spq, 2)} m`]} />
    </g>
  );
}

/**
 * The robot hangs off a winch line: `q` is how far it has been hauled up, so the bar
 * stays put and the robot rises. The amber ghost is where it is supposed to be — the
 * gap between ghost and robot is the steady-state error kI exists to close.
 */
function Climber({ mech, q, spq }: Props) {
  const barY = 46;
  const x = 150;
  const travel = Math.max(mech.goalRange[1], 0.001);
  // Robot body hangs below the bar; climbing shortens the line.
  const slack = 150;
  const yOf = (h: number) => barY + slack - (Math.max(0, Math.min(travel, h)) / travel) * slack;
  const cy = yOf(q);
  const gy = yOf(spq);
  return (
    <g>
      {/* the bar / chain the robot is hanging from */}
      <line x1="40" y1={barY} x2="260" y2={barY} stroke="#64748b" strokeWidth="7" strokeLinecap="round" />
      <text x="150" y={barY - 12} fill="#475569" fontSize="10" textAnchor="middle">
        chain
      </text>

      {/* target position ghost */}
      <rect x={x - 42} y={gy} width="84" height="46" fill="#f59e0b" opacity="0.25" rx="5" />

      {/* winch line */}
      <line x1={x} y1={barY} x2={x} y2={cy} stroke="#94a3b8" strokeWidth="3" />

      {/* the robot */}
      <rect x={x - 42} y={cy} width="84" height="46" fill="#0ea5e9" rx="5" />
      <rect x={x - 30} y={cy + 46} width="18" height="9" fill="#334155" rx="2" />
      <rect x={x + 12} y={cy + 46} width="18" height="9" fill="#334155" rx="2" />

      {/* gravity: the load is the whole robot */}
      <line x1="245" y1={cy + 10} x2="245" y2={cy + 50} stroke="#ef4444" strokeWidth="2" markerEnd="url(#arrow)" />
      <text x="245" y={cy + 4} fill="#ef4444" fontSize="10" textAnchor="middle">
        g
      </text>

      <Readout lines={[`climbed: ${fmt(q, 3)} m`, `target: ${fmt(spq, 3)} m`, `short by: ${fmt((spq - q) * 1000, 1)} mm`]} />
    </g>
  );
}

function Readout({ lines }: { lines: string[] }) {
  const first = 300 - 8 - (lines.length - 1) * 14;
  return (
    <text x="10" y={first} fill="#cbd5e1" fontSize="12" fontFamily="monospace">
      {lines.map((l, i) => (
        <tspan key={i} x="10" dy={i === 0 ? 0 : 14}>
          {l}
        </tspan>
      ))}
    </text>
  );
}
