"""Fixed-step RK4 simulation engine.

Mirror of frontend/src/sim/engine.ts. See MODEL_SPEC.md §1-§5.
Numpy is used only to package the output trajectory; the integration itself is
plain scalar RK4 so it matches the TypeScript engine bit-for-bit closely.
"""

import math
import numpy as np

from .mechanisms import MECHANISMS
from .motor import MOTORS, motor_torque_at_mechanism
from .controller import Controller, TrapezoidProfile, DT_CTRL

G_ACCEL = 9.80665
DT_PHYS = 0.001
SUBSTEPS = round(DT_CTRL / DT_PHYS)  # 20
V_STICK = 0.01  # width of the pre-sliding friction region, rad/s or m/s (MODEL_SPEC 3.1)


def _effective_params(cfg):
    mech = MECHANISMS[cfg["mechanismKey"]]
    motor = MOTORS[mech["motorKey"]]
    sc = cfg["scenario"]
    extra = mech.get("gamePieceMass", 0.0) if sc.get("gamePiece") else 0.0
    gravity_active = bool(sc.get("gravity")) and mech["gravity"]

    if mech["kind"] == "rotational":
        drum = 1.0
        if mech.get("mass") is not None:
            # Gravity rotational: weight + CG adjustable and coupled (heavier/longer
            # arm has more gravity torque AND more inertia, m*r^2).
            cg = sc.get("cgRadius") if sc.get("cgRadius") is not None else mech.get("cgRadius", 0.0)
            m = (sc.get("mass") if sc.get("mass") is not None else mech["mass"]) + extra
            inertia_or_mass = mech.get("baseInertia", 0.0) + m * cg * cg
            gravity_mag = m * G_ACCEL * cg
        else:
            inertia_or_mass = mech.get("inertia", 0.0)
            gravity_mag = 0.0
    else:
        drum = mech.get("drumRadius", 0.025)
        base = sc.get("mass") if sc.get("mass") is not None else mech.get("mass", 0.0)
        m = base + extra
        inertia_or_mass = m
        gravity_mag = m * G_ACCEL

    def motor_torque(volts, qdot):
        w_mech = qdot if mech["kind"] == "rotational" else qdot / drum
        return motor_torque_at_mechanism(
            motor, mech["motorCount"], mech["gearRatio"], mech["efficiency"], volts, w_mech
        )

    return {
        "mech": mech,
        "gravity_active": gravity_active,
        "inertia_or_mass": inertia_or_mass,
        "gravity_mag": gravity_mag,
        "viscous": mech["viscous"],
        "coulomb": mech.get("coulomb", 0.0),
        "ext_load": float(sc.get("extLoad") or 0.0),
        "drum": drum,
        "motor_torque": motor_torque,
    }


def _friction(net, qdot, coulomb):
    """Dry (Coulomb) friction. See MODEL_SPEC 3.1.

    Sliding above V_STICK, pre-sliding below it. Inside the pre-sliding band the `net`
    term is static friction proper -- at rest under breakaway it returns exactly the
    applied effort, so the acceleration is zero and the mechanism holds -- while the
    `qdot` term pulls a slow residual velocity back to zero instead of letting it
    creep. The two branches meet at +/-coulomb, so the curve is continuous and RK4
    never steps across a jump.

    That dead-band is what parks a proportional-only controller short of the setpoint.
    """
    if coulomb <= 0:
        return 0.0
    if abs(qdot) >= V_STICK:
        return coulomb * (1.0 if qdot > 0 else -1.0)
    held = net + coulomb * qdot / V_STICK
    return max(-coulomb, min(coulomb, held))


def _accel(p, q, qdot, volts):
    t_motor = p["motor_torque"](volts, qdot)
    if p["mech"]["kind"] == "rotational":
        t_grav = p["gravity_mag"] * math.cos(q) if p["gravity_active"] else 0.0
        t_visc = p["viscous"] * qdot
        net = t_motor - t_grav - t_visc - p["ext_load"]
    else:
        f_motor = t_motor / p["drum"]
        f_grav = p["gravity_mag"] if p["gravity_active"] else 0.0
        f_visc = p["viscous"] * qdot
        net = f_motor - f_grav - f_visc - p["ext_load"]
    return (net - _friction(net, qdot, p["coulomb"])) / p["inertia_or_mass"]


def _rk4_step(p, q, qdot, volts):
    h = DT_PHYS

    def f(qq, vv):
        return vv, _accel(p, qq, vv, volts)

    k1q, k1v = f(q, qdot)
    k2q, k2v = f(q + 0.5 * h * k1q, qdot + 0.5 * h * k1v)
    k3q, k3v = f(q + 0.5 * h * k2q, qdot + 0.5 * h * k2v)
    k4q, k4v = f(q + h * k3q, qdot + h * k3v)
    nq = q + (h / 6.0) * (k1q + 2 * k2q + 2 * k3q + k4q)
    nv = qdot + (h / 6.0) * (k1v + 2 * k2v + 2 * k3v + k4v)
    return nq, nv


class Simulation:
    def __init__(self, cfg):
        self.cfg = cfg
        self.p = _effective_params(cfg)
        mech = self.p["mech"]
        self.ctrl = Controller(mech["mode"], mech["ffType"], cfg["gains"])
        self.reset()

    def reset(self):
        sc = self.cfg["scenario"]
        self.t = 0.0
        self.q = float(sc.get("startPos", 0.0))
        self.qdot = 0.0
        if self.cfg.get("disturbance"):
            self.qdot += float(self.cfg["disturbance"])
        self.ctrl.reset()
        mech = self.p["mech"]
        if mech["mode"] == "position" and sc.get("profile") == "trapezoid":
            self.profile = TrapezoidProfile(
                float(sc.get("startPos", 0.0)), float(sc["goal"]), mech["maxVel"], mech["maxAccel"]
            )
        else:
            self.profile = None

    def _setpoint(self):
        sc = self.cfg["scenario"]
        if self.p["mech"]["mode"] == "velocity":
            return (0.0, float(sc["goal"]), 0.0)
        if self.profile is not None:
            return self.profile.sample(self.t)
        return (float(sc["goal"]), 0.0, 0.0)

    def step_once(self):
        sp = self._setpoint()
        volts = self.ctrl.calculate(self.q, self.qdot, sp)
        for _ in range(SUBSTEPS):
            self.q, self.qdot = _rk4_step(self.p, self.q, self.qdot, volts)
        self.t += DT_CTRL
        return {"t": self.t, "q": self.q, "qdot": self.qdot, "spq": sp[0], "spv": sp[1], "volts": volts}


def simulate(cfg, duration):
    """Run the sim and return dict of numpy arrays: t, q, qdot, spq, spv, volts."""
    sim = Simulation(cfg)
    steps = round(duration / DT_CTRL)
    rows = [{"t": 0.0, "q": sim.q, "qdot": sim.qdot, "spq": sim.q, "spv": 0.0, "volts": 0.0}]
    for _ in range(steps):
        rows.append(sim.step_once())
    keys = ["t", "q", "qdot", "spq", "spv", "volts"]
    return {k: np.array([r[k] for r in rows], dtype=float) for k in keys}
