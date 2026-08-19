"""DC motor model. Mirror of frontend/src/sim/motor.ts. See shared/MODEL_SPEC.md §2."""

MOTORS = {
    "kraken": {"name": "Kraken x60", "wFree": 628.3, "tStall": 7.09},
    "falcon": {"name": "Falcon 500", "wFree": 668.1, "tStall": 4.69},
    "neo": {"name": "NEO", "wFree": 594.0, "tStall": 2.60},
}

NOMINAL_VOLTAGE = 12.0


def motor_torque_at_mechanism(motor, count, gear_ratio, eff, volts, w_mech):
    """Torque delivered at the mechanism output shaft."""
    w_motor = w_mech * gear_ratio
    t_shaft = motor["tStall"] * (volts / NOMINAL_VOLTAGE) - (motor["tStall"] / motor["wFree"]) * w_motor
    return count * eff * gear_ratio * t_shaft
