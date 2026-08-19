// Mechanism presets. See shared/MODEL_SPEC.md §3 and §6.

export type Kind = "rotational" | "linear";
export type ControlMode = "position" | "velocity";
export type FfType = "simple" | "arm" | "elevator";

export interface Mechanism {
  key: string;
  name: string;
  blurb: string;
  kind: Kind;
  mode: ControlMode;
  ffType: FfType;

  motorKey: string;
  motorCount: number;
  gearRatio: number; // G, reduction
  efficiency: number; // 0..1

  gravity: boolean; // gravity term active?
  /** Rotational: moment of inertia J (kg·m^2). */
  inertia?: number;
  /** Gravity rotational: distance from pivot to CG (m), adjustable. */
  cgRadius?: number;
  /** Gravity rotational: structural inertia excluding the point mass. */
  baseInertia?: number;
  /**
   * Adjustable weight (kg). Gravity rotational: mass at the CG (drives gravity torque
   * and, via cgRadius, inertia). Linear: carriage/robot mass.
   */
  mass?: number;
  /** Linear: drum/pulley radius (m). */
  drumRadius?: number;
  /** Viscous damping (N·m·s/rad rotational, or N·s/m linear). */
  viscous: number;
  /**
   * Dry (Coulomb) friction breakaway (N·m rotational, N linear). See MODEL_SPEC §3.1.
   * Unlike `viscous` this does not vanish at zero speed, so it leaves a steady-state
   * error that only the integral term can clear.
   */
  coulomb: number;
  /** Slider ranges for the adjustable weight/CG (display units: kg, m). */
  massRange?: [number, number];
  cgRange?: [number, number];

  /** Extra mass added when "holding a game piece" (kg). */
  gamePieceMass?: number;

  /**
   * Sustained external load (MODEL_SPEC §3.1) — a constant torque (N·m) or force (N)
   * the controller was never told about. This is the disturbance the integral term
   * exists to reject, so every preset gets a slider for it.
   */
  extLoadLabel: string;
  extLoadHelp: string;
  /** Slider range in SI (N·m rotational, N linear). */
  extLoadRange: [number, number];
  /** Where the slider starts. Only the climber ships with a load already applied. */
  extLoadDefault: number;

  // UI defaults
  units: "rot" | "lin";
  /** Default goal in SI (rad or m) for position mode, or rad/s for velocity mode. */
  defaultGoal: number;
  /** Profile limits (SI). */
  maxVel: number;
  maxAccel: number;
  /** Reasonable slider range for the goal in display units. */
  goalRange: [number, number];
  /**
   * Seconds to render when exporting a clip. Defaults to the page's 4 s; mechanisms
   * whose interesting behaviour is the slow settle (the climber) ask for longer.
   */
  recordSeconds?: number;
  /** Default PID + FF gains — a decent (not perfect) starting point for students to improve. */
  defaults: Gains;
}

export interface Gains {
  kP: number;
  kI: number;
  kD: number;
  kS: number;
  kG: number;
  kV: number;
  kA: number;
}

export const MECHANISMS: Record<string, Mechanism> = {
  arm: {
    key: "arm",
    name: "Arm (gravity + game piece)",
    blurb:
      "A pivoting arm. Gravity torque is largest when the arm is horizontal and zero when straight up. kG holds it against gravity.",
    kind: "rotational",
    mode: "position",
    ffType: "arm",
    motorKey: "kraken",
    motorCount: 2,
    gearRatio: 100,
    efficiency: 0.85,
    gravity: true,
    mass: 5,
    cgRadius: 0.4,
    baseInertia: 0.4,
    viscous: 0.05,
    coulomb: 3.0, // worm-ish 100:1 gearbox; ~0.3 deg of droop at the default kP
    extLoadLabel: "Extra load on the arm",
    extLoadHelp:
      "Something heavier than kG was tuned for — a stuck game piece, a partner's bumper resting on it.",
    extLoadRange: [0, 20],
    extLoadDefault: 0,
    gamePieceMass: 2,
    massRange: [1, 15],
    cgRange: [0.1, 0.8],
    units: "rot",
    defaultGoal: Math.PI / 2,
    maxVel: 3.0,
    maxAccel: 6.0,
    goalRange: [-90, 110],
    defaults: { kP: 6, kI: 0, kD: 0.6, kS: 0.1, kG: 0.9, kV: 1.6, kA: 0.05 },
  },
  wrist: {
    key: "wrist",
    name: "Wrist (on arm end)",
    blurb:
      "A small, light wrist joint. Lower inertia and higher gear ratio than the arm, so it moves fast — easy to make it oscillate.",
    kind: "rotational",
    mode: "position",
    ffType: "arm",
    motorKey: "neo",
    motorCount: 1,
    gearRatio: 60,
    efficiency: 0.8,
    gravity: true,
    mass: 1.2,
    cgRadius: 0.15,
    baseInertia: 0.093,
    viscous: 0.01,
    coulomb: 0.4,
    extLoadLabel: "Extra load on the wrist",
    extLoadHelp:
      "A constant torque kG does not know about.",
    extLoadRange: [0, 3],
    extLoadDefault: 0,
    gamePieceMass: 0.6,
    massRange: [0.3, 4],
    cgRange: [0.05, 0.35],
    units: "rot",
    defaultGoal: Math.PI / 2,
    maxVel: 6.0,
    maxAccel: 20.0,
    goalRange: [-120, 120],
    defaults: { kP: 4, kI: 0, kD: 0.15, kS: 0.15, kG: 0.5, kV: 0.9, kA: 0.02 },
  },
  hood: {
    key: "hood",
    name: "Shooter hood",
    blurb:
      "A short-throw hood that sets launch angle. Small range, needs to settle precisely and quickly.",
    kind: "rotational",
    mode: "position",
    ffType: "arm",
    motorKey: "neo",
    motorCount: 1,
    gearRatio: 80,
    efficiency: 0.8,
    gravity: true,
    mass: 0.8,
    cgRadius: 0.1,
    baseInertia: 0.052,
    viscous: 0.008,
    coulomb: 0.3,
    extLoadLabel: "Extra load on the hood",
    extLoadHelp:
      "A constant torque kG does not know about.",
    extLoadRange: [0, 2],
    extLoadDefault: 0,
    massRange: [0.2, 3],
    cgRange: [0.05, 0.25],
    units: "rot",
    defaultGoal: (35 * Math.PI) / 180,
    maxVel: 4.0,
    maxAccel: 15.0,
    goalRange: [10, 70],
    defaults: { kP: 5, kI: 0, kD: 0.1, kS: 0.2, kG: 0.06, kV: 1.0, kA: 0.02 },
  },
  elevator: {
    key: "elevator",
    name: "Elevator / lift",
    blurb:
      "A vertical carriage on a drum. Gravity is a constant downward force, so kG is a constant voltage that holds position.",
    kind: "linear",
    mode: "position",
    ffType: "elevator",
    motorKey: "kraken",
    motorCount: 2,
    gearRatio: 12,
    efficiency: 0.9,
    gravity: true,
    mass: 6,
    drumRadius: 0.025,
    viscous: 8,
    coulomb: 30, // chain + slides dragging on the carriage
    extLoadLabel: "Extra load on the carriage",
    extLoadHelp:
      "More weight than kG was tuned for.",
    extLoadRange: [0, 300],
    extLoadDefault: 0,
    gamePieceMass: 2,
    massRange: [2, 20],
    units: "lin",
    defaultGoal: 1.0,
    maxVel: 2.0,
    maxAccel: 8.0,
    goalRange: [0, 1.5],
    defaults: { kP: 40, kI: 0, kD: 2, kS: 0.1, kG: 0.35, kV: 6, kA: 0.1 },
  },
  turret: {
    key: "turret",
    name: "Turret",
    blurb:
      "Rotates in the horizontal plane, so there is no gravity load — just inertia and friction. A clean case for simple feedforward.",
    kind: "rotational",
    mode: "position",
    ffType: "simple",
    motorKey: "neo",
    motorCount: 1,
    gearRatio: 120,
    efficiency: 0.8,
    gravity: false,
    inertia: 0.5,
    viscous: 0.03,
    coulomb: 1.5, // lazy-susan bearing + cable drag; ~0.8 deg of droop
    extLoadLabel: "Cable / energy-chain drag",
    extLoadHelp:
      "A wiring bundle that keeps pulling the turret one way. Feedforward has no term for it.",
    extLoadRange: [0, 8],
    extLoadDefault: 0,
    units: "rot",
    defaultGoal: Math.PI / 2,
    maxVel: 5.0,
    maxAccel: 12.0,
    goalRange: [-180, 180],
    defaults: { kP: 5, kI: 0, kD: 0.3, kS: 0.15, kG: 0, kV: 1.4, kA: 0.03 },
  },
  swerveSteer: {
    key: "swerveSteer",
    name: "Swerve steer",
    blurb:
      "The steering (azimuth) axis of a swerve module. Very low inertia and high gear ratio, so it snaps to angle — great for showing overshoot.",
    kind: "rotational",
    mode: "position",
    ffType: "simple",
    motorKey: "neo",
    motorCount: 1,
    gearRatio: 21.43, // MK4i-style steering reduction (150:7)
    efficiency: 0.75,
    gravity: false,
    inertia: 0.02,
    viscous: 0.006,
    coulomb: 0.15,
    extLoadLabel: "Scrub load on the module",
    extLoadHelp:
      "Carpet scrub twisting the module away from its angle.",
    extLoadRange: [0, 2],
    extLoadDefault: 0,
    units: "rot",
    defaultGoal: Math.PI / 2,
    maxVel: 20.0,
    maxAccel: 120.0,
    goalRange: [-180, 180],
    defaults: { kP: 6, kI: 0, kD: 0.05, kS: 0.2, kG: 0, kV: 0.35, kA: 0.005 },
  },
  flywheel: {
    key: "flywheel",
    name: "Flywheel / shooter",
    blurb:
      "A velocity-controlled shooter wheel. No gravity — you spin it up to a target rad/s. kV does most of the work; PID trims the rest.",
    kind: "rotational",
    mode: "velocity",
    ffType: "simple",
    motorKey: "kraken",
    motorCount: 2,
    gearRatio: 1,
    efficiency: 0.95,
    gravity: false,
    inertia: 0.01,
    viscous: 0.0015,
    coulomb: 0.05, // bearing drag only — a free-spinning wheel
    extLoadLabel: "Game piece dragging on the wheel",
    extLoadHelp:
      "A note or ball feeding through steals torque the whole time it is in contact — the classic shooter RPM sag.",
    extLoadRange: [0, 1.5],
    extLoadDefault: 0,
    units: "rot",
    defaultGoal: 400,
    maxVel: 700,
    maxAccel: 4000,
    goalRange: [0, 6000], // RPM (display units for velocity-mode mechanisms)
    defaults: { kP: 0.05, kI: 0, kD: 0, kS: 0.05, kG: 0, kV: 0.019, kA: 0.0005 },
  },
  intakeRoller: {
    key: "intakeRoller",
    name: "Intake roller",
    blurb:
      "A geared roller with real inertia. Velocity control again, but the gear reduction and inertia make it slower to spin up than the flywheel.",
    kind: "rotational",
    mode: "velocity",
    ffType: "simple",
    motorKey: "neo",
    motorCount: 1,
    gearRatio: 4,
    efficiency: 0.85,
    gravity: false,
    inertia: 0.02,
    viscous: 0.004,
    coulomb: 0.05,
    extLoadLabel: "Game piece load on the roller",
    extLoadHelp:
      "A game piece the roller has to keep pushing.",
    extLoadRange: [0, 1.5],
    extLoadDefault: 0,
    units: "rot",
    defaultGoal: 80,
    maxVel: 140,
    maxAccel: 800,
    goalRange: [0, 1500], // RPM (display units for velocity-mode mechanisms)
    defaults: { kP: 0.15, kI: 0, kD: 0, kS: 0.1, kG: 0, kV: 0.08, kA: 0.002 },
  },
  drivetrain: {
    key: "drivetrain",
    name: "Drivetrain (point-to-point)",
    blurb:
      "Drive straight to a target distance. No gravity along the floor. A motion profile plus feedforward gives a smooth, predictable move.",
    kind: "linear",
    mode: "position",
    ffType: "simple",
    motorKey: "kraken",
    motorCount: 4,
    gearRatio: 6.75,
    efficiency: 0.9,
    gravity: false,
    mass: 55,
    drumRadius: 0.0508, // 4" wheel
    viscous: 40,
    coulomb: 80, // carpet scrub: the reason autos stop a couple cm short
    extLoadLabel: "Defender pushing you",
    extLoadHelp:
      "Another robot leaning on you. kP trades error against gain; only kI actually holds the line.",
    extLoadRange: [0, 600],
    extLoadDefault: 0,
    units: "lin",
    defaultGoal: 3.0,
    maxVel: 4.0,
    maxAccel: 8.0,
    goalRange: [0, 5],
    defaults: { kP: 12, kI: 0, kD: 0.5, kS: 0.15, kG: 0, kV: 2.6, kA: 0.15 },
  },
  climber: {
    key: "climber",
    name: "Climber (winch) — the kI case",
    blurb:
      "A winch hauling the whole robot up the bar. Two things feedforward cannot help with: the load is never exactly the weight kG was tuned for, and the ratchet has enough dry friction that kP·error runs out of push before the error runs out. It parks short and stays there — until kI keeps ramping.",
    kind: "linear",
    mode: "position",
    ffType: "elevator",
    motorKey: "kraken",
    motorCount: 2,
    gearRatio: 30,
    efficiency: 0.8,
    gravity: true,
    mass: 55, // the robot itself is the load
    drumRadius: 0.022,
    viscous: 60,
    // Ratchet pawl + planetary drag, ~17% of the weight it is holding. Enough that
    // kP alone cannot push the last few millimetres through it.
    coulomb: 90,
    extLoadLabel: "Heavier robot / partner on the bar",
    extLoadHelp:
      "kG was tuned on a 55 kg robot. Add a full battery, bumpers, a game piece, or a partner sharing the chain and the winch is holding more than the feedforward believes.",
    extLoadRange: [0, 900],
    extLoadDefault: 600,
    massRange: [40, 75],
    units: "lin",
    defaultGoal: 0.5,
    maxVel: 0.25,
    maxAccel: 0.8,
    goalRange: [0, 0.6],
    recordSeconds: 10, // the point of this preset is what happens after the move ends
    defaults: { kP: 25, kI: 16, kD: 0, kS: 0.15, kG: 0.42, kV: 26, kA: 0.043 },
  },
};

export const MECHANISM_ORDER = [
  "arm",
  "wrist",
  "hood",
  "elevator",
  "turret",
  "swerveSteer",
  "flywheel",
  "intakeRoller",
  "drivetrain",
  "climber",
];
