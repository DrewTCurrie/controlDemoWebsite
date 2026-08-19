# Model Spec — Single Source of Truth

Both the TypeScript engine (`frontend/src/sim/`) and the Python engine (`backend/sim/`) implement
**exactly** what is written here. Change this file first, then update both engines, then run the parity
check. If the two engines disagree, this document wins.

All internal math is **SI**: radians, rad/s, meters, m/s, newtons (N), newton-meters (N·m), volts (V),
kilograms (kg), kg·m². Units are converted to/from display units only at the UI edges.

---

## 1. Integrator

- **Method:** classic fixed-step RK4.
- **Physics step:** `DT_PHYS = 0.001 s` (1000 Hz).
- **Control step:** `DT_CTRL = 0.02 s` (50 Hz) — matches WPILib's default loop.
- **Zero-order hold:** the controller computes one voltage per control step; that voltage is held
  constant across the `DT_CTRL / DT_PHYS = 20` physics substeps.
- **No randomness.** Identical config → identical trajectory, in both languages, forever.

State vector is `[q, qdot]` where `q` is the generalized coordinate (rad for rotational, m for linear).

---

## 2. Motor model (DC brushed/brushless, linear torque–speed)

A motor is defined by free speed `wFree` (rad/s at 12 V, no load) and stall torque `tStall` (N·m at
12 V). Torque at the **motor shaft** given applied voltage `V` and motor shaft speed `wMotor`:

```
tShaft = tStall * (V / 12) - (tStall / wFree) * wMotor
```

With gear reduction `G` (>1 means the mechanism turns slower than the motor), `n` motors in the
gearbox, and drivetrain efficiency `eff` (0..1), the torque delivered at the **mechanism** is:

```
wMotor   = wMech * G
tMech    = n * eff * G * ( tStall * (V/12) - (tStall / wFree) * wMotor )
```

Presets (approximate published FRC values):

| Motor      | wFree (rad/s) | tStall (N·m) |
|------------|---------------|--------------|
| Kraken x60 | 628.3         | 7.09         |
| Falcon 500 | 668.1         | 4.69         |
| NEO        | 594.0         | 2.60         |

---

## 3. Mechanism dynamics

Every mechanism is a single-DOF second-order system. Two kinds:

### Rotational (`kind = "rotational"`), coordinate `q` = angle (rad), `qdot` = angular velocity (rad/s)

Two sub-cases:

**Gravity rotational** (arm / wrist / hood) — `mass` (kg at the CG) and `cgRadius` (m) are
**adjustable** and **coupled**: a heavier or longer arm has both more gravity torque and more
inertia. `m = mass + gamePieceExtra`.

```
wMech      = qdot
tMotor     = motorTorqueAtMechanism(V, wMech)          // section 2
tGravity   = gravitySign * m * G_ACCEL * cgRadius * cos(q)      // 0 if gravity off
tViscous   = viscous * qdot
tLoad      = extLoad                                    // sustained external torque, section 3.1
inertia    = baseInertia + m * cgRadius^2               // point mass m·r^2 + structure
tNet       = tMotor - tGravity - tViscous - tLoad
qddot      = ( tNet - friction(tNet, qdot, coulomb) ) / inertia   // section 3.1
```

**Non-gravity rotational** (turret / swerve-steer / flywheel / intake) — fixed `inertia = J`,
`gravitySign = 0`, no adjustable weight/CG.

- `cos(q)` convention: `q = 0` is horizontal (max gravity torque), `q = pi/2` is straight up
  (zero gravity torque). Matches WPILib `ArmFeedforward`.

### Linear (`kind = "linear"`), coordinate `q` = position (m), `qdot` = velocity (m/s)

The motor drives through a drum/pulley of radius `drumRadius`. Convert linear motion to mechanism
rotation: `wMech = qdot / drumRadius`, and force at the carriage is `F = tMech / drumRadius`.

`m = mass + gamePieceExtra`; `mass` is adjustable for the elevator (the carriage weight).

```
wMech      = qdot / drumRadius
tMotor     = motorTorqueAtMechanism(V, wMech)
fMotor     = tMotor / drumRadius
fGravity   = gravitySign * m * G_ACCEL                 // 0 if no gravity
fViscous   = viscous * qdot
fLoad      = extLoad                                    // sustained external force, section 3.1
fNet       = fMotor - fGravity - fViscous - fLoad
qddot      = ( fNet - friction(fNet, qdot, coulomb) ) / m         // section 3.1
```

Constants: `G_ACCEL = 9.80665 m/s^2`.

`inertia` (rotational) or `mass` (linear), `viscous` (damping), `coulomb` (dry friction), `cgRadius`,
`drumRadius`, `G`, motor, `gravitySign`, and control mode all come from the mechanism preset
(section 6). `extLoad` comes from the scenario.

### 3.1 Dry friction and sustained load

Viscous damping alone is proportional to speed, so it vanishes as the mechanism stops — a viscous-only
model always creeps to zero error, which is exactly why nothing in this app needed an integral term.
Real gearboxes have **dry (Coulomb) friction**, which does *not* vanish at zero speed: below a
breakaway magnitude `coulomb` the mechanism simply does not move.

```
friction(net, qdot, coulomb):
    if |qdot| >= V_STICK:  return coulomb * sign(qdot)            // sliding: opposes motion
    else:                  return clamp( net + coulomb * qdot / V_STICK,
                                         -coulomb, +coulomb )     // pre-sliding / stuck

V_STICK = 0.01          // rad/s (rotational) or m/s (linear)
```

`net` is everything else acting on the coordinate (motor, gravity, viscous, external load) in torque
(N·m) for rotational mechanisms or force (N) for linear ones.

`V_STICK` is the width of the **pre-sliding** region, not a hard threshold. Inside it the two terms do
distinct jobs:

- the `net` term is static friction proper — at `qdot = 0` with `|net| < coulomb`, friction returns
  `net` exactly, so `net - friction(...) = 0` and the mechanism **holds still**;
- the `coulomb * qdot / V_STICK` term pulls a slow residual velocity back to zero instead of letting
  it coast, so a stuck mechanism is genuinely stuck rather than creeping.

At `|qdot| = V_STICK` the expression saturates at `±coulomb`, matching the sliding branch, so the
friction curve is continuous — RK4 never steps across a jump. Keeping `V_STICK` this wide also keeps
the implied stiffness `coulomb / V_STICK` inside RK4's stability limit at `DT_PHYS`; shrinking it
towards zero sharpens the model but will eventually make the integrator blow up.

The dead-band is what matters for control: a proportional-only controller parks at a steady-state
error it can never close, because `kP * error` falls below breakaway and no other term is left to
grow. Only `kI` keeps ramping.

`extLoad` is a **constant, unmodeled external torque/force** in SI (N·m or N), positive meaning it
pushes the coordinate toward −q: a defender shoving the drivetrain, a heavier-than-nominal robot on
the climber, a game piece dragging on a shooter wheel. Feedforward cannot cancel it (the model does
not know it is there) and proportional control can only trade error against gain. It is the second
classic reason to reach for the integral term.

Both terms default to `0`, so any mechanism preset that sets neither behaves exactly as before.

---

## 4. Controller

Runs once per control step. Two modes:

- **position**: primary error is on `q`. Used by arm, wrist, elevator, hood, turret, swerve-steer,
  drivetrain-position.
- **velocity**: primary error is on `qdot`. Used by flywheel, intake roller.

### PID (position mode)

```
error   = qSet - q
iAccum += error * DT_CTRL         // frozen when the output is saturated; see Anti-windup below
deriv   = (error - errorPrev) / DT_CTRL
vPid    = kP*error + kI*iAccum + kD*deriv
```

### PID (velocity mode)

```
error   = vSet - qdot
iAccum += error * DT_CTRL
vPid    = kP*error + kI*iAccum + kD*(error - errorPrev)/DT_CTRL
```

### Feedforward (depends on mechanism `ffType`)

Setpoint velocity `vSet` and acceleration `aSet` come from the profile (section 5).

```
simple   (flywheel, intake, turret, drivetrain):
    vFf = kS*sign(vSet) + kV*vSet + kA*aSet
arm      (arm, wrist, hood):
    vFf = kS*sign(vSet) + kG*cos(qSet) + kV*vSet + kA*aSet
elevator (elevator):
    vFf = kS*sign(vSet) + kG + kV*vSet + kA*aSet
```

`sign(0) = 0`.

### Output

```
Vcmd = clamp(vPid + vFf, -12, +12)
```

Anti-windup: if `|vPid + vFf| > 12` (saturated) and the integral term is pushing further into
saturation, do not accumulate `iAccum` this step (freeze it).

---

## 5. Setpoint / profile

- **step**: `qSet = goal`, `vSet = 0`, `aSet = 0` for the whole run (velocity mode: `vSet = goal`).
- **trapezoid** (position mode only): trapezoidal motion profile from the current start to `goal`,
  limited by `maxVel` and `maxAccel`. Produces time-varying `qSet, vSet, aSet`. This is what makes
  feedforward shine, so it is the default for the recording demo.

The trapezoid is computed deterministically from `(start, goal, maxVel, maxAccel)` using the standard
three-phase (accelerate / cruise / decelerate) formulation; if the move is too short to reach
`maxVel`, it degenerates to a triangular profile.

---

## 6. Mechanism presets

Each preset selects `kind`, `ffType`, `mode`, a motor + count, and physical params. Values are
"realistic enough" for teaching, not lab-measured. Named presets:

| Preset          | kind       | mode     | ffType   | gravity | notes                               |
|-----------------|------------|----------|----------|---------|-------------------------------------|
| arm             | rotational | position | arm      | yes     | pivot arm, cg at `cgRadius`         |
| wrist           | rotational | position | arm      | yes     | small arm, lighter/faster           |
| hood            | rotational | position | arm      | yes     | short-throw shooter hood            |
| elevator        | linear     | position | elevator | yes     | vertical lift via drum              |
| turret          | rotational | position | simple   | no      | horizontal rotation                 |
| swerveSteer     | rotational | position | simple   | no      | low inertia, high gear, fast        |
| flywheel        | rotational | velocity | simple   | no      | shooter wheel, spin up to rad/s     |
| intakeRoller    | rotational | velocity | simple   | no      | geared roller with inertia          |
| drivetrain      | linear     | position | simple   | no      | point-to-point straight move        |
| climber         | linear     | position | elevator | yes     | winch; high stiction, unknown load  |

The "holding a game piece" scenario adds mass to arm/wrist/elevator (increases `mass` used in the
gravity term, and for the elevator the carriage mass). Gravity can be toggled off globally for
teaching. A disturbance "nudge" injects a one-time velocity impulse into `qdot`; `extLoad`
(section 3.1) is the sustained counterpart, held for the whole run.

Every preset also carries a `coulomb` breakaway (section 3.1). Most are small — a few percent of the
gravity load — so the existing demos are unchanged in character. The **climber** is the exception and
the reason it exists: a winch pulls the whole robot up through a worm/ratchet gearbox, so dry friction
is a large fraction of the load. `kG` is calibrated for a nominal robot, `kP` alone stalls inside the
friction dead-band a few centimetres short, and raising `kP` far enough to break friction makes the
climb slam. `kI` is the term that ramps until the error is actually gone — and, if pushed, the term
that winds up over a long climb and overshoots, which is the other half of the lesson.

---

## 7. Parity check

`backend/tests/test_parity.py` (or a small script) runs a fixed list of configs through both engines
(the TS engine executed via `node`, the Python engine directly) and asserts the sampled trajectories
match within `1e-6` absolute tolerance. Any change to this spec must keep that test green.
