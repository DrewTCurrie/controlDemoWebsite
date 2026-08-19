// DC motor model with a linear torque-speed curve. See shared/MODEL_SPEC.md §2.

export interface Motor {
  key: string;
  name: string;
  /** Free speed at 12 V, no load (rad/s). */
  wFree: number;
  /** Stall torque at 12 V (N·m). */
  tStall: number;
}

export const MOTORS: Record<string, Motor> = {
  kraken: { key: "kraken", name: "Kraken x60", wFree: 628.3, tStall: 7.09 },
  falcon: { key: "falcon", name: "Falcon 500", wFree: 668.1, tStall: 4.69 },
  neo: { key: "neo", name: "NEO", wFree: 594.0, tStall: 2.6 },
};

export const NOMINAL_VOLTAGE = 12;

/**
 * Torque delivered at the mechanism output shaft.
 *
 * @param motor    motor model
 * @param count    number of motors in the gearbox
 * @param gearRatio reduction G (>1 means mechanism turns slower than motor)
 * @param eff      gearbox efficiency (0..1)
 * @param volts    applied voltage (already clamped to +/-12)
 * @param wMech    mechanism angular speed (rad/s)
 */
export function motorTorqueAtMechanism(
  motor: Motor,
  count: number,
  gearRatio: number,
  eff: number,
  volts: number,
  wMech: number,
): number {
  const wMotor = wMech * gearRatio;
  const tShaft = motor.tStall * (volts / NOMINAL_VOLTAGE) - (motor.tStall / motor.wFree) * wMotor;
  return count * eff * gearRatio * tShaft;
}
