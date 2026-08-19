// Fixed-step RK4 simulation engine. Mirrors backend/sim/engine.py exactly.
// See shared/MODEL_SPEC.md §1–§5.

import { MECHANISMS, type Mechanism } from "./mechanisms";
import { MOTORS } from "./motor";
import { motorTorqueAtMechanism } from "./motor";
import { Controller, TrapezoidProfile, type Setpoint, DT_CTRL } from "./controller";
import type { Gains } from "./mechanisms";

export const G_ACCEL = 9.80665;
export const DT_PHYS = 0.001;
/** Width of the pre-sliding friction region (rad/s or m/s). See MODEL_SPEC §3.1. */
export const V_STICK = 0.01;
export const SUBSTEPS = Math.round(DT_CTRL / DT_PHYS); // 20

export type ProfileType = "step" | "trapezoid";

export interface Scenario {
  gravity: boolean; // gravity term active (overrides mechanism default when false)
  gamePiece: boolean; // holding a game piece?
  profile: ProfileType;
  goal: number; // SI: target position (rad/m) or target velocity (rad/s)
  startPos: number; // SI initial position
  /** Adjustable weight (kg); overrides the preset when set. */
  mass?: number;
  /** Adjustable CG radius (m); overrides the preset for gravity rotational mechs. */
  cgRadius?: number;
  /**
   * Sustained external torque (N·m) or force (N) held for the whole run — a defender
   * leaning on the robot, a heavier-than-nominal climb. Positive pushes toward -q.
   */
  extLoad?: number;
}

export interface SimConfig {
  mechanismKey: string;
  gains: Gains;
  scenario: Scenario;
  /** Optional one-time velocity impulse (rad/s or m/s) applied at t=0 for disturbance demos. */
  disturbance?: number;
}

/** Effective physical parameters after applying the scenario (game piece, gravity). */
interface EffParams {
  mech: Mechanism;
  gravityActive: boolean;
  inertiaOrMass: number; // J (rotational) or mass (linear)
  gravityTorqueMag: number; // mass*g*cgRadius (rotational) or mass*g (linear), before cos()
  viscous: number;
  coulomb: number; // dry-friction breakaway (N·m or N)
  extLoad: number; // sustained external torque/force (N·m or N)
  drumRadius: number;
  motorTorque: (volts: number, qdot: number) => number;
}

function effectiveParams(cfg: SimConfig): EffParams {
  const mech = MECHANISMS[cfg.mechanismKey];
  const motor = MOTORS[mech.motorKey];
  const extra = cfg.scenario.gamePiece ? mech.gamePieceMass ?? 0 : 0;
  const gravityActive = cfg.scenario.gravity && mech.gravity;

  let inertiaOrMass: number;
  let gravityTorqueMag: number;
  let drumRadius = 1;

  if (mech.kind === "rotational") {
    if (mech.mass != null) {
      // Gravity rotational: weight + CG are adjustable and coupled — a heavier or
      // longer arm has more gravity torque AND more inertia (m·r^2).
      const cg = cfg.scenario.cgRadius ?? mech.cgRadius ?? 0;
      const m = (cfg.scenario.mass ?? mech.mass) + extra;
      inertiaOrMass = (mech.baseInertia ?? 0) + m * cg * cg;
      gravityTorqueMag = m * G_ACCEL * cg;
    } else {
      // Non-gravity rotational (turret/flywheel/…): fixed inertia, no gravity.
      inertiaOrMass = mech.inertia ?? 0;
      gravityTorqueMag = 0;
    }
  } else {
    drumRadius = mech.drumRadius ?? 0.025;
    const m = (cfg.scenario.mass ?? mech.mass ?? 0) + extra;
    inertiaOrMass = m;
    gravityTorqueMag = m * G_ACCEL; // this is a force for linear
  }

  const motorTorque = (volts: number, qdot: number): number => {
    const wMech = mech.kind === "rotational" ? qdot : qdot / drumRadius;
    return motorTorqueAtMechanism(
      motor,
      mech.motorCount,
      mech.gearRatio,
      mech.efficiency,
      volts,
      wMech,
    );
  };

  return {
    mech,
    gravityActive,
    inertiaOrMass,
    gravityTorqueMag,
    viscous: mech.viscous,
    coulomb: mech.coulomb ?? 0,
    extLoad: cfg.scenario.extLoad ?? 0,
    drumRadius,
    motorTorque,
  };
}

/**
 * Dry (Coulomb) friction. See MODEL_SPEC §3.1.
 *
 * Sliding above `V_STICK`, pre-sliding below it. Inside the pre-sliding band the
 * `net` term is static friction proper — at rest under breakaway it returns exactly
 * the applied effort, so the acceleration is zero and the mechanism holds — while the
 * `qdot` term pulls a slow residual velocity back to zero instead of letting it creep.
 * The two branches meet at `±coulomb`, so the curve is continuous and RK4 never steps
 * across a jump.
 *
 * That dead-band is what leaves a proportional-only controller parked short of the
 * setpoint, and what the integral term exists to clear.
 */
function friction(net: number, qdot: number, coulomb: number): number {
  if (coulomb <= 0) return 0;
  if (Math.abs(qdot) >= V_STICK) return coulomb * Math.sign(qdot);
  const held = net + (coulomb * qdot) / V_STICK;
  return Math.max(-coulomb, Math.min(coulomb, held));
}

/** Acceleration of the generalized coordinate. */
function accel(p: EffParams, q: number, qdot: number, volts: number): number {
  const tMotor = p.motorTorque(volts, qdot);
  let net: number;
  if (p.mech.kind === "rotational") {
    const tGravity = p.gravityActive ? p.gravityTorqueMag * Math.cos(q) : 0;
    const tViscous = p.viscous * qdot;
    net = tMotor - tGravity - tViscous - p.extLoad;
  } else {
    const fMotor = tMotor / p.drumRadius;
    const fGravity = p.gravityActive ? p.gravityTorqueMag : 0;
    const fViscous = p.viscous * qdot;
    net = fMotor - fGravity - fViscous - p.extLoad;
  }
  return (net - friction(net, qdot, p.coulomb)) / p.inertiaOrMass;
}

/** RK4 advance of [q, qdot] by DT_PHYS with voltage held constant. */
function rk4Step(p: EffParams, q: number, qdot: number, volts: number): [number, number] {
  const h = DT_PHYS;
  const f = (qq: number, vv: number): [number, number] => [vv, accel(p, qq, vv, volts)];

  const [k1q, k1v] = f(q, qdot);
  const [k2q, k2v] = f(q + 0.5 * h * k1q, qdot + 0.5 * h * k1v);
  const [k3q, k3v] = f(q + 0.5 * h * k2q, qdot + 0.5 * h * k2v);
  const [k4q, k4v] = f(q + h * k3q, qdot + h * k3v);

  const nq = q + (h / 6) * (k1q + 2 * k2q + 2 * k3q + k4q);
  const nv = qdot + (h / 6) * (k1v + 2 * k2v + 2 * k3v + k4v);
  return [nq, nv];
}

export interface TelemetrySample {
  t: number;
  q: number;
  qdot: number;
  spq: number;
  spv: number;
  volts: number;
}

/**
 * Live, resettable simulation. `advance(dt)` steps forward in whole control
 * periods, holding voltage across the 20 physics substeps.
 */
export class Simulation {
  cfg: SimConfig;
  private p: EffParams;
  private ctrl: Controller;
  private profile: TrapezoidProfile | null = null;
  t = 0;
  q = 0;
  qdot = 0;
  lastVolts = 0;
  private accum = 0;

  constructor(cfg: SimConfig) {
    this.cfg = cfg;
    this.p = effectiveParams(cfg);
    this.ctrl = new Controller({ mode: this.p.mech.mode, ffType: this.p.mech.ffType, gains: cfg.gains });
    this.reset();
  }

  /** Rebuild with a new config (mechanism/scenario change) and reset. */
  reconfigure(cfg: SimConfig) {
    this.cfg = cfg;
    this.p = effectiveParams(cfg);
    this.ctrl = new Controller({ mode: this.p.mech.mode, ffType: this.p.mech.ffType, gains: cfg.gains });
    this.reset();
  }

  /** Update just the gains without disturbing motion (students drag sliders live). */
  setGains(gains: Gains) {
    this.cfg = { ...this.cfg, gains };
    // Swap the numbers in place rather than rebuilding the controller: a fresh one
    // would zero iAccum on every slider tick, so the integral term could never
    // accumulate while a student is dragging kI.
    this.ctrl.setGains(gains);
  }

  /**
   * Recompute physical params (weight / CG) live without resetting motion — so a
   * student can make the arm heavier and watch it sag while it's holding.
   */
  setPhysics(mass: number, cgRadius: number) {
    const scenario = { ...this.cfg.scenario, mass, cgRadius };
    this.cfg = { ...this.cfg, scenario };
    this.p = effectiveParams(this.cfg);
  }

  /**
   * Change the sustained external load live, without resetting motion — so a
   * defender can start leaning on the robot partway through a move.
   */
  setExtLoad(extLoad: number) {
    const scenario = { ...this.cfg.scenario, extLoad };
    this.cfg = { ...this.cfg, scenario };
    this.p = effectiveParams(this.cfg);
  }

  reset() {
    this.t = 0;
    this.q = this.cfg.scenario.startPos;
    this.qdot = 0;
    if (this.cfg.disturbance) this.qdot += this.cfg.disturbance;
    this.lastVolts = 0;
    this.accum = 0;
    this.ctrl.reset();
    if (this.p.mech.mode === "position" && this.cfg.scenario.profile === "trapezoid") {
      this.profile = new TrapezoidProfile(
        this.cfg.scenario.startPos,
        this.cfg.scenario.goal,
        this.p.mech.maxVel,
        this.p.mech.maxAccel,
      );
    } else {
      this.profile = null;
    }
  }

  private setpoint(): Setpoint {
    const sc = this.cfg.scenario;
    if (this.p.mech.mode === "velocity") {
      return { q: 0, v: sc.goal, a: 0 };
    }
    if (this.profile) return this.profile.sample(this.t);
    return { q: sc.goal, v: 0, a: 0 };
  }

  /** Do exactly one control period. Returns the telemetry at the end of it. */
  stepOnce(): TelemetrySample {
    const sp = this.setpoint();
    const volts = this.ctrl.calculate(this.q, this.qdot, sp);
    this.lastVolts = volts;
    for (let i = 0; i < SUBSTEPS; i++) {
      [this.q, this.qdot] = rk4Step(this.p, this.q, this.qdot, volts);
    }
    this.t += DT_CTRL;
    return { t: this.t, q: this.q, qdot: this.qdot, spq: sp.q, spv: sp.v, volts };
  }

  /** Advance by real elapsed seconds, stepping in whole control periods. */
  advance(dtReal: number, maxSteps = 200): TelemetrySample[] {
    this.accum += dtReal;
    const out: TelemetrySample[] = [];
    let n = 0;
    while (this.accum >= DT_CTRL && n < maxSteps) {
      out.push(this.stepOnce());
      this.accum -= DT_CTRL;
      n++;
    }
    return out;
  }
}

/** Batch simulation for parity checks and (client-side) previews. */
export function simulate(cfg: SimConfig, duration: number): TelemetrySample[] {
  const sim = new Simulation(cfg);
  const steps = Math.round(duration / DT_CTRL);
  const out: TelemetrySample[] = [{ t: 0, q: sim.q, qdot: sim.qdot, spq: sim.q, spv: 0, volts: 0 }];
  for (let i = 0; i < steps; i++) out.push(sim.stepOnce());
  return out;
}
