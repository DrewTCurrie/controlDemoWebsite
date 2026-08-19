import { useEffect, useMemo, useRef, useState } from "react";
import { MECHANISMS, MECHANISM_ORDER, type Gains } from "../sim/mechanisms";
import { MOTORS } from "../sim/motor";
import { Simulation, type SimConfig, type TelemetrySample, type ProfileType } from "../sim/engine";
import MechanismView from "../components/MechanismView";
import GainSliders, {
  type Enabled,
  defaultEnabled,
  maskGains,
  zeroGains,
} from "../components/GainSliders";
import TelemetryPlot, { type TelemetryPlotHandle } from "../components/TelemetryPlot";
import RecordButton from "../components/RecordButton";
import { rad2deg, radps2rpm, fmt } from "../format";

const BUFFER_MAX = 500;
const DURATION = 4; // seconds of recording / plot window base

// Display <-> SI helpers for the goal, based on the mechanism's units + mode.
function goalToDisplay(mechKey: string, si: number): number {
  const m = MECHANISMS[mechKey];
  if (m.units === "rot") return m.mode === "velocity" ? radps2rpm(si) : rad2deg(si);
  return si;
}
function goalToSI(mechKey: string, disp: number): number {
  const m = MECHANISMS[mechKey];
  if (m.units === "rot") return m.mode === "velocity" ? (disp * Math.PI * 2) / 60 : (disp * Math.PI) / 180;
  return disp;
}
function goalUnitLabel(mechKey: string): string {
  const m = MECHANISMS[mechKey];
  if (m.units === "rot") return m.mode === "velocity" ? "RPM" : "deg";
  return m.mode === "velocity" ? "m/s" : "m";
}

export default function PidDemo() {
  const [mechanismKey, setMechanismKey] = useState("arm");
  const mech = MECHANISMS[mechanismKey];

  const [gains, setGains] = useState<Gains>(zeroGains());
  const [enabled, setEnabled] = useState<Enabled>(defaultEnabled());
  const [disturbPct, setDisturbPct] = useState(60);
  const [weight, setWeight] = useState<number>(mech.mass ?? 0);
  const [cg, setCg] = useState<number>(mech.cgRadius ?? 0);
  const [gravity, setGravity] = useState(true);
  const [gamePiece, setGamePiece] = useState(false);
  const [profile, setProfile] = useState<ProfileType>("trapezoid");
  const [extLoad, setExtLoad] = useState<number>(mech.extLoadDefault);
  const [goalDisp, setGoalDisp] = useState(goalToDisplay("arm", mech.defaultGoal));

  const [frame, setFrame] = useState<TelemetrySample>({ t: 0, q: 0, qdot: 0, spq: 0, spv: 0, volts: 0 });

  const simRef = useRef<Simulation | null>(null);
  const bufferRef = useRef<TelemetrySample[]>([]);
  const plotRef = useRef<TelemetryPlotHandle>(null);

  // Gains actually fed to the controller: disabled constants contribute 0 while
  // their typed values are preserved in `gains`.
  const effectiveGains = useMemo(() => maskGains(gains, enabled), [gains, enabled]);

  const config: SimConfig = useMemo(
    () => ({
      mechanismKey,
      gains: effectiveGains,
      scenario: {
        gravity,
        gamePiece,
        profile,
        goal: goalToSI(mechanismKey, goalDisp),
        startPos: 0,
        mass: weight,
        cgRadius: cg,
        extLoad,
      },
    }),
    [mechanismKey, effectiveGains, gravity, gamePiece, profile, goalDisp, weight, cg, extLoad],
  );

  // Rebuild the sim when structural config changes (everything except gains).
  const structuralKey = `${mechanismKey}|${gravity}|${gamePiece}|${profile}|${goalDisp}`;
  useEffect(() => {
    const cfg = { ...config };
    if (!simRef.current) simRef.current = new Simulation(cfg);
    else simRef.current.reconfigure(cfg);
    bufferRef.current = [];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [structuralKey]);

  // Live gain updates (value edits or on/off toggles) without disturbing motion.
  useEffect(() => {
    simRef.current?.setGains(effectiveGains);
  }, [effectiveGains]);

  // Live weight/CG updates without resetting motion — make the arm heavier and
  // watch it sag while it's holding.
  useEffect(() => {
    simRef.current?.setPhysics(weight, cg);
  }, [weight, cg]);

  // Live sustained-load updates, also without resetting motion — so the load can come
  // on partway through a move, which is exactly how a defender arrives.
  useEffect(() => {
    simRef.current?.setExtLoad(extLoad);
  }, [extLoad]);

  // When the mechanism changes, reset gains + goal to that mechanism's defaults.
  function selectMechanism(key: string) {
    const m = MECHANISMS[key];
    setMechanismKey(key);
    setGains(zeroGains());
    setEnabled(defaultEnabled());
    setWeight(m.mass ?? 0);
    setCg(m.cgRadius ?? 0);
    setGoalDisp(goalToDisplay(key, m.defaultGoal));
    setGravity(true);
    setGamePiece(false);
    setProfile(m.mode === "velocity" ? "step" : "trapezoid");
    setExtLoad(m.extLoadDefault);
  }

  // Continuous animation loop.
  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const sim = simRef.current;
      if (sim) {
        const samples = sim.advance(dt);
        if (samples.length) {
          const buf = bufferRef.current;
          for (const s of samples) buf.push(s);
          if (buf.length > BUFFER_MAX) buf.splice(0, buf.length - BUFFER_MAX);
          setFrame(samples[samples.length - 1]);
        }
        plotRef.current?.draw(bufferRef.current, mech);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [mech]);

  function restart() {
    simRef.current?.reset();
    bufferRef.current = [];
  }

  // True top speed of the mechanism output (free speed through the gearbox).
  // A 100% disturbance ≈ the mechanism getting slammed to full speed, e.g. a
  // robot hitting a wall.
  function fullSpeedSI(): number {
    const wOut = MOTORS[mech.motorKey].wFree / mech.gearRatio;
    return mech.kind === "rotational" ? wOut : wOut * (mech.drumRadius ?? 0.05);
  }

  function applyDisturb(sign: number) {
    // one-time velocity impulse to demonstrate disturbance rejection
    const sim = simRef.current;
    if (sim) sim.qdot += sign * (disturbPct / 100) * fullSpeedSI();
  }

  const motor = MOTORS[mech.motorKey];
  const isVel = mech.mode === "velocity";
  const actualDisp = mech.units === "rot" ? (isVel ? radps2rpm(frame.qdot) : rad2deg(frame.q)) : isVel ? frame.qdot : frame.q;
  const targetDisp = goalDisp;
  const errDisp = targetDisp - actualDisp;

  // Disturbance readout in real speed units (RPM for rotational, m/s for linear).
  const distUnit = mech.kind === "rotational" ? "RPM" : "m/s";
  const impulseSI = (disturbPct / 100) * fullSpeedSI();
  const impulseDisp = mech.kind === "rotational" ? radps2rpm(impulseSI) : impulseSI;

  // Adjustable weight/CG slider ranges (fall back to a span around the preset).
  const massRange = mech.massRange ?? [0.1, (mech.mass ?? 1) * 3];
  const cgRange = mech.cgRange ?? [0.05, (mech.cgRadius ?? 0.2) * 2];

  // Sustained external load: a torque on rotational mechanisms, a force on linear ones.
  const extLoadRange = mech.extLoadRange;
  const loadUnit = mech.kind === "rotational" ? "N·m" : "N";

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Left: mechanism + scenario */}
        <div className="space-y-4">
          <div>
            <label className="block text-xs text-slate-400 mb-1">Mechanism</label>
            <select
              value={mechanismKey}
              onChange={(e) => selectMechanism(e.target.value)}
              className="w-full bg-slate-800 border border-slate-700 rounded px-2 py-2 text-sm"
            >
              {MECHANISM_ORDER.map((k) => (
                <option key={k} value={k}>
                  {MECHANISMS[k].name}
                </option>
              ))}
            </select>
            <p className="text-xs text-slate-500 mt-1 leading-snug">{mech.blurb}</p>
            <p className="text-[10px] text-slate-600 mt-1">
              {mech.motorCount}× {motor.name} · {mech.gearRatio}:1 · {mech.mode} control · {mech.ffType} FF
            </p>
          </div>

          <MechanismView mech={mech} q={frame.q} qdot={frame.qdot} spq={frame.spq} spv={frame.spv} />

          <div className="grid grid-cols-3 gap-2 text-center text-xs">
            <Stat label={isVel ? "speed" : "position"} value={fmt(actualDisp, isVel ? 0 : 1)} unit={goalUnitLabel(mechanismKey)} />
            <Stat label="target" value={fmt(targetDisp, isVel ? 0 : 1)} unit={goalUnitLabel(mechanismKey)} />
            <Stat label="error" value={fmt(errDisp, isVel ? 0 : 1)} unit={goalUnitLabel(mechanismKey)} />
          </div>
        </div>

        {/* Middle: gains */}
        <div className="space-y-4">
          <GainSliders
            mech={mech}
            gains={gains}
            enabled={enabled}
            onChange={setGains}
            onEnabledChange={setEnabled}
            onReset={() => {
              setGains(zeroGains());
              setEnabled(defaultEnabled());
            }}
            onLoadExample={() => {
              setGains({ ...mech.defaults });
              setEnabled(defaultEnabled());
            }}
          />
        </div>

        {/* Right: scenario controls + record */}
        <div className="space-y-4">
          <div className="space-y-3 rounded-lg border border-slate-800 bg-slate-900/40 p-3">
            <div>
              <label className="flex items-center justify-between text-xs text-slate-300">
                <span>{isVel ? "Target speed" : "Target position"}</span>
                <span className="font-mono text-sky-300">
                  {fmt(goalDisp, isVel ? 0 : 1)} {goalUnitLabel(mechanismKey)}
                </span>
              </label>
              <input
                type="range"
                min={mech.goalRange[0]}
                max={mech.goalRange[1]}
                step={(mech.goalRange[1] - mech.goalRange[0]) / 200}
                value={goalDisp}
                onChange={(e) => setGoalDisp(parseFloat(e.target.value))}
                className="w-full accent-amber-500"
              />
            </div>

            {!isVel && (
              <label className="flex items-center gap-2 text-xs text-slate-300">
                <input
                  type="checkbox"
                  checked={profile === "trapezoid"}
                  onChange={(e) => setProfile(e.target.checked ? "trapezoid" : "step")}
                />
                Motion profile (trapezoid) — makes feedforward shine
              </label>
            )}

            {mech.gravity && (
              <label className="flex items-center gap-2 text-xs text-slate-300">
                <input type="checkbox" checked={gravity} onChange={(e) => setGravity(e.target.checked)} />
                Gravity on
              </label>
            )}

            {mech.gamePieceMass != null && (
              <label className="flex items-center gap-2 text-xs text-slate-300">
                <input type="checkbox" checked={gamePiece} onChange={(e) => setGamePiece(e.target.checked)} />
                Holding a game piece (+{mech.gamePieceMass} kg)
              </label>
            )}

            {mech.gravity && (
              <div className="space-y-2 border-t border-slate-800 pt-2.5">
                <div className="text-[11px] font-semibold text-slate-300">Physical model</div>
                <div>
                  <label className="flex items-center justify-between text-xs text-slate-300">
                    <span>Weight</span>
                    <span className="font-mono text-emerald-300">{fmt(weight, 1)} kg</span>
                  </label>
                  <input
                    type="range"
                    min={massRange[0]}
                    max={massRange[1]}
                    step={(massRange[1] - massRange[0]) / 200}
                    value={weight}
                    onChange={(e) => setWeight(parseFloat(e.target.value))}
                    className="w-full accent-emerald-500"
                  />
                </div>
                {mech.kind === "rotational" && (
                  <div>
                    <label className="flex items-center justify-between text-xs text-slate-300">
                      <span>Center of gravity (from pivot)</span>
                      <span className="font-mono text-emerald-300">{fmt(cg, 2)} m</span>
                    </label>
                    <input
                      type="range"
                      min={cgRange[0]}
                      max={cgRange[1]}
                      step={(cgRange[1] - cgRange[0]) / 200}
                      value={cg}
                      onChange={(e) => setCg(parseFloat(e.target.value))}
                      className="w-full accent-emerald-500"
                    />
                  </div>
                )}
                <p className="text-[10px] text-slate-500 leading-snug">
                  Heavier or further out = more gravity to hold (bigger kG) and more inertia to move.
                </p>
              </div>
            )}

            <div className="space-y-1.5 border-t border-slate-800 pt-2.5">
              <div className="text-[11px] font-semibold text-slate-300">
                Sustained load <span className="font-normal text-amber-400">— the kI case</span>
              </div>
              <label className="flex items-center justify-between text-xs text-slate-300">
                <span>{mech.extLoadLabel}</span>
                <span className="font-mono text-amber-300">
                  {fmt(extLoad, extLoadRange[1] <= 5 ? 2 : 0)} {loadUnit}
                </span>
              </label>
              <input
                type="range"
                min={extLoadRange[0]}
                max={extLoadRange[1]}
                step={(extLoadRange[1] - extLoadRange[0]) / 200}
                value={extLoad}
                onChange={(e) => setExtLoad(parseFloat(e.target.value))}
                className="w-full accent-amber-500"
              />
              <p className="text-[10px] text-slate-500 leading-snug">{mech.extLoadHelp}</p>
              <p className="text-[10px] text-slate-500 leading-snug">
                Unlike a knock, this never goes away. Feedforward can't cancel it — the model doesn't
                know it's there — and kP only trades error against gain. Watch the error settle to a
                constant, then turn kI on and watch it walk to zero.
              </p>
            </div>

            <button
              onClick={restart}
              className="w-full rounded-md bg-sky-600 hover:bg-sky-500 px-3 py-1.5 text-sm font-medium text-white"
            >
              Restart move
            </button>

            <div className="space-y-1.5 border-t border-slate-800 pt-2.5">
              <label className="flex items-center justify-between text-xs text-slate-300">
                <span>Disturbance strength</span>
                <span className="font-mono text-rose-300">
                  {disturbPct}% (~{fmt(Math.abs(impulseDisp), 0)} {distUnit})
                </span>
              </label>
              <input
                type="range"
                min={5}
                max={100}
                step={5}
                value={disturbPct}
                onChange={(e) => setDisturbPct(parseInt(e.target.value))}
                className="w-full accent-rose-500"
              />
              <div className="flex gap-2">
                <button
                  onClick={() => applyDisturb(-1)}
                  className="flex-1 rounded-md bg-rose-700 hover:bg-rose-600 px-3 py-1.5 text-sm font-medium text-white"
                >
                  ◀ Knock
                </button>
                <button
                  onClick={() => applyDisturb(1)}
                  className="flex-1 rounded-md bg-rose-700 hover:bg-rose-600 px-3 py-1.5 text-sm font-medium text-white"
                >
                  Knock ▶
                </button>
              </div>
              <p className="text-[10px] text-slate-500 leading-snug">
                A one-time velocity impulse — it hits once and is gone. 100% ≈ getting slammed to full
                speed (like hitting a wall). kD and kP handle this one; the sustained load above is the
                one they can't finish.
              </p>
            </div>
          </div>

          <RecordButton config={config} duration={mech.recordSeconds ?? DURATION} />
        </div>
      </div>

      {/* Telemetry gets the full page width: three stacked panels on a shared time
          axis are the point of the exercise, and they were unreadable in a third of
          a column. */}
      <TelemetryPlot ref={plotRef} />
    </div>
  );
}

function Stat({ label, value, unit }: { label: string; value: string; unit: string }) {
  return (
    <div className="rounded-md bg-slate-800/60 px-2 py-1.5">
      <div className="text-slate-400 text-[10px] uppercase tracking-wide">{label}</div>
      <div className="font-mono text-sm text-white">{value}</div>
      <div className="text-slate-500 text-[10px]">{unit}</div>
    </div>
  );
}
