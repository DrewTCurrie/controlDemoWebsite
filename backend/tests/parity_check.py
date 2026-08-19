#!/usr/bin/env python3
"""Verify the TypeScript engine and the Python engine produce the same physics.

Bundles frontend/src/sim/parity.ts with esbuild, runs it under node with a set of
configs, runs the same configs through the Python engine, and asserts the sampled
trajectories match within tolerance. See MODEL_SPEC.md §7.

Run:  python backend/tests/parity_check.py
Requires: node + the frontend's dev deps installed (esbuild ships with vite).
"""

import json
import os
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
FRONTEND = os.path.join(ROOT, "frontend")

sys.path.insert(0, os.path.dirname(HERE))  # backend/
from sim import simulate  # noqa: E402

TOL = 1e-6

CASES = [
    # arm, trapezoid, gravity, game piece
    {
        "cfg": {
            "mechanismKey": "arm",
            "gains": {"kP": 6, "kI": 0.2, "kD": 0.6, "kS": 0.1, "kG": 0.9, "kV": 1.6, "kA": 0.05},
            "scenario": {"gravity": True, "gamePiece": True, "profile": "trapezoid", "goal": 1.5708, "startPos": 0.0},
        },
        "duration": 3.0,
    },
    # elevator, step, gravity off
    {
        "cfg": {
            "mechanismKey": "elevator",
            "gains": {"kP": 40, "kI": 0, "kD": 2, "kS": 0.1, "kG": 0.35, "kV": 6, "kA": 0.1},
            "scenario": {"gravity": False, "gamePiece": False, "profile": "step", "goal": 1.0, "startPos": 0.0},
        },
        "duration": 3.0,
    },
    # flywheel, velocity mode
    {
        "cfg": {
            "mechanismKey": "flywheel",
            "gains": {"kP": 0.05, "kI": 0.01, "kD": 0, "kS": 0.05, "kG": 0, "kV": 0.019, "kA": 0.0005},
            "scenario": {"gravity": False, "gamePiece": False, "profile": "step", "goal": 400.0, "startPos": 0.0},
        },
        "duration": 2.0,
    },
    # drivetrain, trapezoid, with disturbance
    {
        "cfg": {
            "mechanismKey": "drivetrain",
            "gains": {"kP": 12, "kI": 0, "kD": 0.5, "kS": 0.15, "kG": 0, "kV": 2.6, "kA": 0.15},
            "scenario": {"gravity": False, "gamePiece": False, "profile": "trapezoid", "goal": 3.0, "startPos": 0.0},
            "disturbance": 0.5,
        },
        "duration": 3.0,
    },
    # arm with adjusted weight + CG (exercises the override path)
    {
        "cfg": {
            "mechanismKey": "arm",
            "gains": {"kP": 8, "kI": 0, "kD": 0.8, "kS": 0.1, "kG": 1.2, "kV": 1.6, "kA": 0.05},
            "scenario": {"gravity": True, "gamePiece": True, "profile": "trapezoid",
                         "goal": 0.5, "startPos": 0.0, "mass": 11.0, "cgRadius": 0.65},
        },
        "duration": 3.0,
    },
    # swerve steer, trapezoid (fast, low inertia)
    {
        "cfg": {
            "mechanismKey": "swerveSteer",
            "gains": {"kP": 6, "kI": 0, "kD": 0.05, "kS": 0.2, "kG": 0, "kV": 0.35, "kA": 0.005},
            "scenario": {"gravity": False, "gamePiece": False, "profile": "trapezoid", "goal": 1.5708, "startPos": 0.0},
        },
        "duration": 1.5,
    },
    # climber with a sustained load and NO integral term: parks inside the friction
    # dead-band and sits there. Exercises the stuck branch of friction() for a long
    # time, which is where the two engines are most likely to drift apart.
    {
        "cfg": {
            "mechanismKey": "climber",
            "gains": {"kP": 25, "kI": 0, "kD": 0, "kS": 0.15, "kG": 0.42, "kV": 26, "kA": 0.043},
            "scenario": {"gravity": True, "gamePiece": False, "profile": "trapezoid",
                         "goal": 0.5, "startPos": 0.0, "extLoad": 600.0},
        },
        "duration": 8.0,
    },
    # same climb with the integral term on: crosses the dead-band repeatedly, so it
    # walks back and forth across both friction branches.
    {
        "cfg": {
            "mechanismKey": "climber",
            "gains": {"kP": 25, "kI": 16, "kD": 0, "kS": 0.15, "kG": 0.42, "kV": 26, "kA": 0.043},
            "scenario": {"gravity": True, "gamePiece": False, "profile": "trapezoid",
                         "goal": 0.5, "startPos": 0.0, "extLoad": 600.0},
        },
        "duration": 8.0,
    },
    # velocity mode under a sustained drag: friction stays on the sliding branch and
    # the load shows up as a steady RPM sag.
    {
        "cfg": {
            "mechanismKey": "flywheel",
            "gains": {"kP": 0.05, "kI": 0.4, "kD": 0, "kS": 0.05, "kG": 0, "kV": 0.019, "kA": 0.0005},
            "scenario": {"gravity": False, "gamePiece": False, "profile": "step",
                         "goal": 400.0, "startPos": 0.0, "extLoad": 0.6},
        },
        "duration": 3.0,
    },
    # a negative sustained load on a rotational mechanism, to pin down the sign
    # convention and the sign(qdot) branch on the way back.
    {
        "cfg": {
            "mechanismKey": "turret",
            "gains": {"kP": 5, "kI": 1.5, "kD": 0.3, "kS": 0.15, "kG": 0, "kV": 1.4, "kA": 0.03},
            "scenario": {"gravity": False, "gamePiece": False, "profile": "trapezoid",
                         "goal": -0.8, "startPos": 0.0, "extLoad": -2.5},
        },
        "duration": 4.0,
    },
]


def run_ts():
    with tempfile.TemporaryDirectory() as tmp:
        bundle = os.path.join(tmp, "parity.mjs")
        subprocess.run(
            [
                "npx", "--no-install", "esbuild",
                "src/sim/parity.ts",
                "--bundle", "--format=esm", "--platform=node",
                f"--outfile={bundle}",
            ],
            cwd=FRONTEND,
            check=True,
            capture_output=True,
            text=True,
        )
        proc = subprocess.run(
            ["node", bundle],
            input=json.dumps(CASES),
            cwd=FRONTEND,
            check=True,
            capture_output=True,
            text=True,
        )
        return json.loads(proc.stdout)


def main():
    ts_results = run_ts()
    worst = 0.0
    for i, case in enumerate(CASES):
        py = simulate(case["cfg"], case["duration"])
        ts = ts_results[i]
        n = len(ts)
        assert n == len(py["t"]), f"case {i}: length mismatch {n} vs {len(py['t'])}"
        for k in ["q", "qdot", "spq", "spv", "volts"]:
            for j in range(n):
                diff = abs(ts[j][k] - py[k][j])
                worst = max(worst, diff)
                if diff > TOL:
                    print(f"FAIL case {i} ({case['cfg']['mechanismKey']}) key={k} step={j}: "
                          f"ts={ts[j][k]:.9f} py={py[k][j]:.9f} diff={diff:.2e}")
                    sys.exit(1)
    print(f"PASS — {len(CASES)} cases match. worst abs diff = {worst:.2e} (tol {TOL:.0e})")


if __name__ == "__main__":
    main()
