import { useEffect, useState } from "react";
import type { Gains, Mechanism } from "../sim/mechanisms";

type GainKey = keyof Gains;

/** On/off state per gain. Turning one off zeroes its effect but preserves its value. */
export type Enabled = Record<GainKey, boolean>;

export function defaultEnabled(): Enabled {
  return { kP: true, kI: true, kD: true, kS: true, kG: true, kV: true, kA: true };
}

/** All control constants at zero — the starting point students build up from. */
export function zeroGains(): Gains {
  return { kP: 0, kI: 0, kD: 0, kS: 0, kG: 0, kV: 0, kA: 0 };
}

/** Gains actually handed to the controller: disabled constants contribute 0. */
export function maskGains(gains: Gains, enabled: Enabled): Gains {
  const out = {} as Gains;
  (Object.keys(gains) as GainKey[]).forEach((k) => {
    out[k] = enabled[k] ? gains[k] : 0;
  });
  return out;
}

interface Props {
  mech: Mechanism;
  gains: Gains;
  enabled: Enabled;
  onChange: (g: Gains) => void;
  onEnabledChange: (e: Enabled) => void;
  onReset: () => void;
  onLoadExample: () => void;
}

const GAIN_INFO: Record<GainKey, { label: string; help: string }> = {
  kP: { label: "kP", help: "Proportional — pushes harder the further off you are." },
  kI: {
    label: "kI",
    help:
      "Integral — the only term that keeps growing while the error just sits there. Add it when the mechanism parks short of the setpoint and stays. Too much and it winds up and overshoots.",
  },
  kD: { label: "kD", help: "Derivative — damps overshoot and oscillation." },
  kS: { label: "kS", help: "Static friction feedforward — voltage to just start moving." },
  kG: { label: "kG", help: "Gravity feedforward — voltage to hold against gravity." },
  kV: { label: "kV", help: "Velocity feedforward — voltage per unit speed. Does most of the work." },
  kA: { label: "kA", help: "Acceleration feedforward — extra voltage while speeding up/slowing down." },
};

function maxFor(mech: Mechanism, key: GainKey): number {
  const d = mech.defaults[key];
  if (d > 0) return d * 4;
  // sensible fallback ceilings when the default gain is zero
  const fallback: Record<GainKey, number> = {
    kP: mech.defaults.kP * 4 || 10,
    kI: (mech.defaults.kP || 1) * 4,
    kD: (mech.defaults.kP || 1) * 0.5,
    kS: 1,
    kG: 1.5,
    kV: (mech.defaults.kV || 1) * 4,
    kA: (mech.defaults.kA || 0.1) * 4 || 0.4,
  };
  return fallback[key];
}

export default function GainSliders({
  mech,
  gains,
  enabled,
  onChange,
  onEnabledChange,
  onReset,
  onLoadExample,
}: Props) {
  const ffGains: GainKey[] =
    mech.ffType === "arm" || mech.ffType === "elevator"
      ? ["kS", "kG", "kV", "kA"]
      : ["kS", "kV", "kA"];

  const setValue = (key: GainKey, value: number) => onChange({ ...gains, [key]: value });
  const toggle = (key: GainKey) => onEnabledChange({ ...enabled, [key]: !enabled[key] });

  return (
    <div className="space-y-4">
      <div>
        <div className="flex items-center justify-between mb-1">
          <h3 className="text-sm font-semibold text-slate-200">PID (feedback)</h3>
          <div className="flex items-center gap-3 text-xs">
            <button
              onClick={onLoadExample}
              className="text-sky-400 hover:text-sky-300 underline underline-offset-2"
            >
              load example
            </button>
            <button
              onClick={onReset}
              className="text-slate-400 hover:text-white underline underline-offset-2"
            >
              zero all
            </button>
          </div>
        </div>
        <div className="space-y-2.5">
          {(["kP", "kI", "kD"] as GainKey[]).map((k) => (
            <GainRow
              key={k}
              k={k}
              value={gains[k]}
              enabled={enabled[k]}
              baseMax={maxFor(mech, k)}
              onValue={(v) => setValue(k, v)}
              onToggle={() => toggle(k)}
            />
          ))}
        </div>
      </div>

      <div>
        <h3 className="text-sm font-semibold text-slate-200 mb-1">Feedforward ({mech.ffType})</h3>
        <div className="space-y-2.5">
          {ffGains.map((k) => (
            <GainRow
              key={k}
              k={k}
              value={gains[k]}
              enabled={enabled[k]}
              baseMax={maxFor(mech, k)}
              onValue={(v) => setValue(k, v)}
              onToggle={() => toggle(k)}
            />
          ))}
        </div>
      </div>

      <p className="text-[10px] text-slate-500 leading-snug">
        Everything starts at 0 — add gains yourself, or "load example" for a worked set. Type a value
        or drag; uncheck a constant to turn it off (its value is kept) and watch the effect.
      </p>
    </div>
  );
}

function trim(v: number): string {
  if (!isFinite(v)) return "0";
  return parseFloat(v.toPrecision(5)).toString();
}

function GainRow({
  k,
  value,
  enabled,
  baseMax,
  onValue,
  onToggle,
}: {
  k: GainKey;
  value: number;
  enabled: boolean;
  baseMax: number;
  onValue: (v: number) => void;
  onToggle: () => void;
}) {
  const info = GAIN_INFO[k];
  // Local text so typing (e.g. "0.0") stays smooth; resync when value changes externally.
  const [text, setText] = useState(() => trim(value));
  useEffect(() => {
    if (parseFloat(text) !== value) setText(trim(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  // Let the slider follow a typed-in value past its default ceiling so it stays usable.
  const sliderMax = Math.max(baseMax, value);
  const step = sliderMax / 300;
  const dim = enabled ? "" : "opacity-40";

  return (
    <div title={info.help}>
      <div className="flex items-center gap-2 text-xs">
        <input
          type="checkbox"
          checked={enabled}
          onChange={onToggle}
          className="accent-sky-500"
          aria-label={`enable ${info.label}`}
        />
        <span className={"font-mono w-8 " + (enabled ? "text-slate-200" : "text-slate-500")}>
          {info.label}
        </span>
        <input
          type="number"
          value={text}
          step={step}
          onChange={(e) => {
            setText(e.target.value);
            const n = parseFloat(e.target.value);
            if (isFinite(n)) onValue(n);
          }}
          className={
            "w-24 bg-slate-800 border border-slate-700 rounded px-2 py-1 font-mono text-sky-300 " + dim
          }
        />
        {!enabled && <span className="text-[10px] text-amber-500 uppercase tracking-wide">off</span>}
      </div>
      <input
        type="range"
        min={0}
        max={sliderMax}
        step={step}
        value={Math.min(Math.max(value, 0), sliderMax)}
        onChange={(e) => onValue(parseFloat(e.target.value))}
        className={"w-full accent-sky-500 " + dim}
      />
      <p className="text-[10px] leading-tight text-slate-500">{info.help}</p>
    </div>
  );
}
