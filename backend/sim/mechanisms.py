"""Mechanism presets. Mirror of frontend/src/sim/mechanisms.ts. See MODEL_SPEC.md §6.

Only the fields the physics engine + renderer need are kept here; UI-only fields
(slider ranges, blurbs, default gains) live in the frontend copy. The parity test
runs trajectories through both engines, so any numeric drift here shows up there.
"""

import math

MECHANISMS = {
    "arm": {
        "name": "Arm (gravity + game piece)",
        "kind": "rotational", "mode": "position", "ffType": "arm",
        "motorKey": "kraken", "motorCount": 2, "gearRatio": 100, "efficiency": 0.85,
        "gravity": True, "mass": 5.0, "cgRadius": 0.4, "baseInertia": 0.4,
        "viscous": 0.05, "coulomb": 3.0, "gamePieceMass": 2.0, "units": "rot",
        "defaultGoal": math.pi / 2, "maxVel": 3.0, "maxAccel": 6.0,
    },
    "wrist": {
        "name": "Wrist (on arm end)",
        "kind": "rotational", "mode": "position", "ffType": "arm",
        "motorKey": "neo", "motorCount": 1, "gearRatio": 60, "efficiency": 0.8,
        "gravity": True, "mass": 1.2, "cgRadius": 0.15, "baseInertia": 0.093,
        "viscous": 0.01, "coulomb": 0.4, "gamePieceMass": 0.6, "units": "rot",
        "defaultGoal": math.pi / 2, "maxVel": 6.0, "maxAccel": 20.0,
    },
    "hood": {
        "name": "Shooter hood",
        "kind": "rotational", "mode": "position", "ffType": "arm",
        "motorKey": "neo", "motorCount": 1, "gearRatio": 80, "efficiency": 0.8,
        "gravity": True, "mass": 0.8, "cgRadius": 0.1, "baseInertia": 0.052,
        "viscous": 0.008, "coulomb": 0.3, "units": "rot",
        "defaultGoal": 35 * math.pi / 180, "maxVel": 4.0, "maxAccel": 15.0,
    },
    "elevator": {
        "name": "Elevator / lift",
        "kind": "linear", "mode": "position", "ffType": "elevator",
        "motorKey": "kraken", "motorCount": 2, "gearRatio": 12, "efficiency": 0.9,
        "gravity": True, "mass": 6.0, "drumRadius": 0.025,
        "viscous": 8.0, "coulomb": 30.0, "gamePieceMass": 2.0, "units": "lin",
        "defaultGoal": 1.0, "maxVel": 2.0, "maxAccel": 8.0,
    },
    "turret": {
        "name": "Turret",
        "kind": "rotational", "mode": "position", "ffType": "simple",
        "motorKey": "neo", "motorCount": 1, "gearRatio": 120, "efficiency": 0.8,
        "gravity": False, "inertia": 0.5, "viscous": 0.03, "coulomb": 1.5, "units": "rot",
        "defaultGoal": math.pi / 2, "maxVel": 5.0, "maxAccel": 12.0,
    },
    "swerveSteer": {
        "name": "Swerve steer",
        "kind": "rotational", "mode": "position", "ffType": "simple",
        "motorKey": "neo", "motorCount": 1, "gearRatio": 21.43, "efficiency": 0.75,
        "gravity": False, "inertia": 0.02, "viscous": 0.006, "coulomb": 0.15, "units": "rot",
        "defaultGoal": math.pi / 2, "maxVel": 20.0, "maxAccel": 120.0,
    },
    "flywheel": {
        "name": "Flywheel / shooter",
        "kind": "rotational", "mode": "velocity", "ffType": "simple",
        "motorKey": "kraken", "motorCount": 2, "gearRatio": 1, "efficiency": 0.95,
        "gravity": False, "inertia": 0.01, "viscous": 0.0015, "coulomb": 0.05, "units": "rot",
        "defaultGoal": 400.0, "maxVel": 700.0, "maxAccel": 4000.0,
    },
    "intakeRoller": {
        "name": "Intake roller",
        "kind": "rotational", "mode": "velocity", "ffType": "simple",
        "motorKey": "neo", "motorCount": 1, "gearRatio": 4, "efficiency": 0.85,
        "gravity": False, "inertia": 0.02, "viscous": 0.004, "coulomb": 0.05, "units": "rot",
        "defaultGoal": 80.0, "maxVel": 140.0, "maxAccel": 800.0,
    },
    "drivetrain": {
        "name": "Drivetrain (point-to-point)",
        "kind": "linear", "mode": "position", "ffType": "simple",
        "motorKey": "kraken", "motorCount": 4, "gearRatio": 6.75, "efficiency": 0.9,
        "gravity": False, "mass": 55.0, "drumRadius": 0.0508, "viscous": 40.0, "coulomb": 80.0, "units": "lin",
        "defaultGoal": 3.0, "maxVel": 4.0, "maxAccel": 8.0,
    },
    "climber": {
        "name": "Climber (winch) - the kI case",
        "kind": "linear", "mode": "position", "ffType": "elevator",
        "motorKey": "kraken", "motorCount": 2, "gearRatio": 30, "efficiency": 0.8,
        # Ratchet pawl + planetary drag, ~17% of the weight it is holding -- enough
        # that kP alone cannot push the last few mm through it. See MODEL_SPEC 3.1.
        "gravity": True, "mass": 55.0, "drumRadius": 0.022,
        "viscous": 60.0, "coulomb": 90.0, "units": "lin",
        "defaultGoal": 0.5, "maxVel": 0.25, "maxAccel": 0.8,
    },
}
