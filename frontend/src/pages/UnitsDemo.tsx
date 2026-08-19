import { useState } from "react";
import { UNITS, QUANTITY_LABELS, convert, type Quantity } from "../sim/units";
import { fmt } from "../format";

export default function UnitsDemo() {
  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <Converter />
      <GearChain />
      <div className="lg:col-span-2">
        <CoordinateFrames />
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Panel 1: dimension-checked converter                                */
/* ------------------------------------------------------------------ */

function Converter() {
  const [value, setValue] = useState(600);
  const [fromKey, setFromKey] = useState("RPM");
  const [toKey, setToKey] = useState("rad/s");

  const result = convert(value, fromKey, toKey);
  const allUnitKeys = Object.keys(UNITS);

  function tryMismatch() {
    setFromKey("RPM");
    setToKey("m/s");
    setValue(600);
  }

  return (
    <Card title="1 · Dimension-checked converter">
      <p className="text-xs text-slate-400 mb-3">
        You can only convert within the same <em>quantity</em>. Ask to turn rev/min into m/s and the
        tool refuses — instead of handing back a meaningless number, the way an unchecked robot-code
        conversion factor silently would. (That class of mistake crashed the Mars Climate Orbiter:
        pound-force-seconds fed into a metric model.)
      </p>
      <div className="flex items-end gap-2 flex-wrap">
        <div>
          <label className="block text-[10px] text-slate-500">value</label>
          <input
            type="number"
            value={value}
            onChange={(e) => setValue(parseFloat(e.target.value) || 0)}
            className="w-24 bg-slate-800 border border-slate-700 rounded px-2 py-1.5 text-sm"
          />
        </div>
        <div>
          <label className="block text-[10px] text-slate-500">from</label>
          <UnitSelect value={fromKey} onChange={setFromKey} keys={allUnitKeys} />
        </div>
        <span className="pb-2 text-slate-500">→</span>
        <div>
          <label className="block text-[10px] text-slate-500">to</label>
          <UnitSelect value={toKey} onChange={setToKey} keys={allUnitKeys} />
        </div>
      </div>

      <div className="mt-3 min-h-[3rem]">
        {result.ok ? (
          <div className="rounded-md bg-slate-800/60 px-3 py-2 font-mono text-sm">
            {value} {UNITS[fromKey].symbol} = <span className="text-emerald-400">{fmt(result.value!, 4)}</span>{" "}
            {UNITS[toKey].symbol}
          </div>
        ) : (
          <div className="rounded-md bg-red-950/50 border border-red-900 px-3 py-2 text-sm text-red-300">
            ⚠ {result.error}
          </div>
        )}
      </div>
      <button
        onClick={tryMismatch}
        className="mt-2 text-xs text-amber-400 hover:text-amber-300 underline underline-offset-2"
      >
        Show me a dimension mismatch
      </button>
    </Card>
  );
}

function UnitSelect({
  value,
  onChange,
  keys,
}: {
  value: string;
  onChange: (v: string) => void;
  keys: string[];
}) {
  // group units by quantity
  const groups: Record<string, string[]> = {};
  for (const k of keys) {
    const q = UNITS[k].quantity;
    (groups[q] ??= []).push(k);
  }
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="bg-slate-800 border border-slate-700 rounded px-2 py-1.5 text-sm"
    >
      {Object.entries(groups).map(([q, ks]) => (
        <optgroup key={q} label={QUANTITY_LABELS[q as Quantity]}>
          {ks.map((k) => (
            <option key={k} value={k}>
              {UNITS[k].symbol}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}

/* ------------------------------------------------------------------ */
/* Panel 2: gear-reduction unit chain                                  */
/* ------------------------------------------------------------------ */

function GearChain() {
  const [motorRpm, setMotorRpm] = useState(6000);
  const [ratio, setRatio] = useState(10);
  const [radiusIn, setRadiusIn] = useState(2);

  const outRpm = motorRpm / ratio;
  const outRadPerSec = (outRpm * Math.PI * 2) / 60;
  const radiusM = radiusIn * 0.0254;
  const surfaceMs = outRadPerSec * radiusM;
  const surfaceFts = surfaceMs / 0.3048;
  const distPerRevIn = 2 * Math.PI * radiusIn;

  return (
    <Card title="2 · Gear-reduction unit chain">
      <p className="text-xs text-slate-400 mb-3">
        Every arrow is a unit conversion. Change a knob and watch the whole chain update — this is
        exactly the math behind a real <span className="font-mono">conversionFactor</span> in robot code.
      </p>
      <div className="grid grid-cols-3 gap-2 mb-3">
        <NumField label="motor speed (RPM)" value={motorRpm} onChange={setMotorRpm} step={100} />
        <NumField label="gear ratio (X:1)" value={ratio} onChange={setRatio} step={0.5} />
        <NumField label="wheel radius (in)" value={radiusIn} onChange={setRadiusIn} step={0.25} />
      </div>
      <div className="space-y-1 font-mono text-xs">
        <ChainRow label="motor speed" value={`${fmt(motorRpm, 0)} rev/min`} />
        <ChainRow label="÷ gear ratio → output" value={`${fmt(outRpm, 1)} rev/min`} />
        <ChainRow label="→ output (rad/s)" value={`${fmt(outRadPerSec, 2)} rad/s`} />
        <ChainRow label="× wheel radius → surface speed" value={`${fmt(surfaceMs, 2)} m/s`} />
        <ChainRow label="surface speed" value={`${fmt(surfaceFts, 2)} ft/s`} highlight />
        <ChainRow label="distance per output rev" value={`${fmt(distPerRevIn, 2)} in`} />
      </div>
    </Card>
  );
}

function ChainRow({ label, value, highlight }: { label: string; value: string; highlight?: boolean }) {
  return (
    <div className={"flex justify-between rounded px-2 py-1 " + (highlight ? "bg-emerald-950/40" : "bg-slate-800/40")}>
      <span className="text-slate-400">{label}</span>
      <span className={highlight ? "text-emerald-400" : "text-slate-200"}>{value}</span>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Panel 3: coordinate frames                                          */
/* ------------------------------------------------------------------ */

const FIELD = 8; // meters square (drawing field)

function CoordinateFrames() {
  const [rx, setRx] = useState(3);
  const [ry, setRy] = useState(2);
  const [thetaDeg, setThetaDeg] = useState(30);
  const [tx, setTx] = useState(6);
  const [ty, setTy] = useState(6);

  const theta = (thetaDeg * Math.PI) / 180;
  const dx = tx - rx;
  const dy = ty - ry;
  const dist = Math.hypot(dx, dy);
  const fieldBearing = Math.atan2(dy, dx); // radians, field frame
  // robot-relative bearing = field bearing rotated by -theta (this is the turret angle)
  let turret = fieldBearing - theta;
  turret = Math.atan2(Math.sin(turret), Math.cos(turret)); // wrap to [-pi,pi]

  // svg mapping: field (0..8) -> px, y up
  const S = 300;
  const px = (x: number) => (x / FIELD) * S;
  const py = (y: number) => S - (y / FIELD) * S;

  const heading = [px(rx) + 22 * Math.cos(theta), py(ry) - 22 * Math.sin(theta)];

  return (
    <Card title="3 · Coordinate frames — the right frame makes aiming trivial">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <svg viewBox={`0 0 ${S} ${S}`} className="w-full aspect-square rounded-md bg-slate-950 border border-slate-800">
          {[2, 4, 6].map((g) => (
            <g key={g}>
              <line x1={px(g)} y1="0" x2={px(g)} y2={S} stroke="#111827" />
              <line x1="0" y1={py(g)} x2={S} y2={py(g)} stroke="#111827" />
            </g>
          ))}
          {/* line robot->target */}
          <line x1={px(rx)} y1={py(ry)} x2={px(tx)} y2={py(ty)} stroke="#f59e0b" strokeWidth="2" strokeDasharray="4 3" />
          {/* target */}
          <circle cx={px(tx)} cy={py(ty)} r="7" fill="#f59e0b" />
          <text x={px(tx) + 10} y={py(ty)} fill="#fbbf24" fontSize="11">
            target
          </text>
          {/* robot */}
          <circle cx={px(rx)} cy={py(ry)} r="10" fill="#0ea5e9" />
          <line x1={px(rx)} y1={py(ry)} x2={heading[0]} y2={heading[1]} stroke="#38bdf8" strokeWidth="3" />
          <text x={px(rx) + 12} y={py(ry) + 4} fill="#7dd3fc" fontSize="11">
            robot
          </text>
        </svg>

        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <Slider label={`robot x = ${fmt(rx, 1)} m`} min={0} max={FIELD} step={0.1} value={rx} onChange={setRx} />
            <Slider label={`robot y = ${fmt(ry, 1)} m`} min={0} max={FIELD} step={0.1} value={ry} onChange={setRy} />
            <Slider label={`robot θ = ${fmt(thetaDeg, 0)}°`} min={-180} max={180} step={1} value={thetaDeg} onChange={setThetaDeg} />
            <div />
            <Slider label={`target x = ${fmt(tx, 1)} m`} min={0} max={FIELD} step={0.1} value={tx} onChange={setTx} />
            <Slider label={`target y = ${fmt(ty, 1)} m`} min={0} max={FIELD} step={0.1} value={ty} onChange={setTy} />
          </div>

          <div className="space-y-1 font-mono text-xs">
            <ChainRow label="distance to target" value={`${fmt(dist, 2)} m`} />
            <ChainRow label="field-frame bearing (Cartesian atan2)" value={`${fmt((fieldBearing * 180) / Math.PI, 1)}°`} />
            <ChainRow label="turret angle = bearing − robot θ" value={`${fmt((turret * 180) / Math.PI, 1)}°`} highlight />
          </div>
          <p className="text-[11px] text-slate-500 leading-snug">
            In field (Cartesian) coordinates you'd solve a triangle every loop. Switch to a
            robot-relative <em>polar</em> frame and the turret angle is just{" "}
            <span className="font-mono">bearing − θ</span> — the same rotation-matrix trick that turns a
            field-relative joystick into robot-relative swerve commands.
          </p>
        </div>
      </div>
    </Card>
  );
}

/* ------------------------------------------------------------------ */
/* small shared bits                                                    */
/* ------------------------------------------------------------------ */

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-slate-800 bg-slate-900/40 p-4">
      <h3 className="text-sm font-semibold text-white mb-2">{title}</h3>
      {children}
    </div>
  );
}

function NumField({
  label,
  value,
  onChange,
  step,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  step: number;
}) {
  return (
    <div>
      <label className="block text-[10px] text-slate-500 leading-tight mb-0.5">{label}</label>
      <input
        type="number"
        value={value}
        step={step}
        onChange={(e) => onChange(parseFloat(e.target.value) || 0)}
        className="w-full bg-slate-800 border border-slate-700 rounded px-2 py-1.5 text-sm"
      />
    </div>
  );
}

function Slider({
  label,
  min,
  max,
  step,
  value,
  onChange,
}: {
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (v: number) => void;
}) {
  return (
    <div>
      <label className="block text-[10px] text-slate-400 mb-0.5">{label}</label>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        className="w-full accent-sky-500"
      />
    </div>
  );
}
