"""PID + feedforward controller and trapezoid profile.

Mirror of frontend/src/sim/controller.ts. See MODEL_SPEC.md §4-§5.
"""

import math

DT_CTRL = 0.02


def _sign(x):
    return 1.0 if x > 0 else (-1.0 if x < 0 else 0.0)


class TrapezoidProfile:
    def __init__(self, start, goal, max_vel, max_accel):
        self.start = start
        self.goal = goal
        self.max_accel = max_accel
        dist = goal - start
        self.dir = _sign(dist) or 1.0
        d = abs(dist)
        d_accel_full = (max_vel * max_vel) / max_accel
        if d < d_accel_full:
            self.peak_vel = math.sqrt(d * max_accel)
            self.t_accel = self.peak_vel / max_accel
            self.t_cruise = 0.0
        else:
            self.peak_vel = max_vel
            self.t_accel = max_vel / max_accel
            self.t_cruise = (d - d_accel_full) / max_vel
        self.t_total = 2 * self.t_accel + self.t_cruise

    def sample(self, t):
        start, goal, dir_, a_max = self.start, self.goal, self.dir, self.max_accel
        t_accel, t_cruise, t_total, peak = self.t_accel, self.t_cruise, self.t_total, self.peak_vel
        if t <= 0:
            return start, 0.0, 0.0
        if t >= t_total:
            return goal, 0.0, 0.0
        if t < t_accel:
            a = a_max
            v = a_max * t
            q = start + dir_ * 0.5 * a_max * t * t
        elif t < t_accel + t_cruise:
            tc = t - t_accel
            a = 0.0
            v = peak
            d_accel = 0.5 * a_max * t_accel * t_accel
            q = start + dir_ * (d_accel + peak * tc)
        else:
            td = t - t_accel - t_cruise
            a = -a_max
            v = peak - a_max * td
            d_accel = 0.5 * a_max * t_accel * t_accel
            d_cruise = peak * t_cruise
            d_decel = peak * td - 0.5 * a_max * td * td
            q = start + dir_ * (d_accel + d_cruise + d_decel)
        return q, dir_ * v, dir_ * a


class Controller:
    def __init__(self, mode, ff_type, gains):
        self.mode = mode
        self.ff_type = ff_type
        self.g = gains
        self.reset()

    def reset(self):
        self.i_accum = 0.0
        self.err_prev = 0.0
        self.first = True

    def set_gains(self, gains):
        """Swap gains mid-run, keeping the integral and derivative history intact."""
        self.g = gains

    def calculate(self, q, qdot, sp):
        """sp = (spq, spv, spa). Returns commanded voltage."""
        spq, spv, spa = sp
        g = self.g
        err = (spq - q) if self.mode == "position" else (spv - qdot)
        if self.first:
            self.err_prev = err
            self.first = False
        deriv = (err - self.err_prev) / DT_CTRL
        i_candidate = self.i_accum + err * DT_CTRL
        v_pid = g["kP"] * err + g["kI"] * i_candidate + g["kD"] * deriv

        v_ff = g["kS"] * _sign(spv) + g["kV"] * spv + g["kA"] * spa
        if self.ff_type == "arm":
            v_ff += g["kG"] * math.cos(spq)
        elif self.ff_type == "elevator":
            v_ff += g["kG"]

        raw = v_pid + v_ff
        clamped = max(-12.0, min(12.0, raw))

        saturated = raw != clamped
        pushing_out = _sign(err) == _sign(raw)
        if not (saturated and pushing_out):
            self.i_accum = i_candidate
        self.err_prev = err
        return clamped
