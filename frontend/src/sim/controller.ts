// PID + feedforward controller and trapezoidal motion profile.
// See shared/MODEL_SPEC.md §4 and §5.

import type { ControlMode, FfType, Gains } from "./mechanisms";
import { NOMINAL_VOLTAGE } from "./motor";

export const DT_CTRL = 0.02;

export interface Setpoint {
  q: number; // position setpoint (rad or m)
  v: number; // velocity setpoint (rad/s or m/s)
  a: number; // acceleration setpoint (rad/s^2 or m/s^2)
}

/** Deterministic trapezoidal profile from `start` to `goal`. */
export class TrapezoidProfile {
  private dir: number;
  private start: number;
  private goal: number;
  private maxAccel: number;
  private tAccel: number;
  private tCruise: number;
  private tTotal: number;
  private peakVel: number;

  constructor(start: number, goal: number, maxVel: number, maxAccel: number) {
    this.start = start;
    this.goal = goal;
    this.maxAccel = maxAccel;
    const dist = goal - start;
    this.dir = Math.sign(dist) || 1;
    const d = Math.abs(dist);

    // Distance covered ramping to full speed and back.
    const dAccelFull = (maxVel * maxVel) / maxAccel;
    if (d < dAccelFull) {
      // Triangular: never reaches maxVel.
      this.peakVel = Math.sqrt(d * maxAccel);
      this.tAccel = this.peakVel / maxAccel;
      this.tCruise = 0;
    } else {
      this.peakVel = maxVel;
      this.tAccel = maxVel / maxAccel;
      const dCruise = d - dAccelFull;
      this.tCruise = dCruise / maxVel;
    }
    this.tTotal = 2 * this.tAccel + this.tCruise;
  }

  get duration(): number {
    return this.tTotal;
  }

  sample(t: number): Setpoint {
    const { dir, tAccel, tCruise, tTotal, maxAccel, peakVel, start, goal } = this;
    if (t <= 0) return { q: start, v: 0, a: 0 };
    if (t >= tTotal) return { q: goal, v: 0, a: 0 };

    let q: number;
    let v: number;
    let a: number;
    if (t < tAccel) {
      a = maxAccel;
      v = maxAccel * t;
      q = start + dir * 0.5 * maxAccel * t * t;
    } else if (t < tAccel + tCruise) {
      const tc = t - tAccel;
      a = 0;
      v = peakVel;
      const dAccel = 0.5 * maxAccel * tAccel * tAccel;
      q = start + dir * (dAccel + peakVel * tc);
    } else {
      const td = t - tAccel - tCruise;
      a = -maxAccel;
      v = peakVel - maxAccel * td;
      const dAccel = 0.5 * maxAccel * tAccel * tAccel;
      const dCruise = peakVel * tCruise;
      const dDecel = peakVel * td - 0.5 * maxAccel * td * td;
      q = start + dir * (dAccel + dCruise + dDecel);
    }
    return { q, v: dir * v, a: dir * a };
  }
}

export interface ControllerConfig {
  mode: ControlMode;
  ffType: FfType;
  gains: Gains;
}

function sign(x: number): number {
  return x > 0 ? 1 : x < 0 ? -1 : 0;
}

/** Stateful PID+FF controller. One instance per run. */
export class Controller {
  private cfg: ControllerConfig;
  private iAccum = 0;
  private errPrev = 0;
  private first = true;

  constructor(cfg: ControllerConfig) {
    this.cfg = cfg;
  }

  reset() {
    this.iAccum = 0;
    this.errPrev = 0;
    this.first = true;
  }

  /** Swap gains mid-run, keeping the integral and derivative history intact. */
  setGains(gains: Gains) {
    this.cfg = { ...this.cfg, gains };
  }

  /**
   * Compute commanded voltage for this control step.
   * @param q     measured position
   * @param qdot  measured velocity
   * @param sp    setpoint (from profile or step)
   */
  calculate(q: number, qdot: number, sp: Setpoint): number {
    const { mode, ffType, gains } = this.cfg;
    const g = gains;

    // --- PID on the primary error ---
    const err = mode === "position" ? sp.q - q : sp.v - qdot;
    if (this.first) {
      this.errPrev = err;
      this.first = false;
    }
    const deriv = (err - this.errPrev) / DT_CTRL;
    const iCandidate = this.iAccum + err * DT_CTRL;
    const vPid = g.kP * err + g.kI * iCandidate + g.kD * deriv;

    // --- Feedforward ---
    let vFf = g.kS * sign(sp.v) + g.kV * sp.v + g.kA * sp.a;
    if (ffType === "arm") vFf += g.kG * Math.cos(sp.q);
    else if (ffType === "elevator") vFf += g.kG;

    const rawTotal = vPid + vFf;
    const clamped = Math.max(-NOMINAL_VOLTAGE, Math.min(NOMINAL_VOLTAGE, rawTotal));

    // --- Anti-windup: freeze integral if saturated and integral pushes further out ---
    const saturated = rawTotal !== clamped;
    const pushingOut = sign(err) === sign(rawTotal);
    if (!(saturated && pushingOut)) {
      this.iAccum = iCandidate;
    }
    this.errPrev = err;

    return clamped;
  }
}
