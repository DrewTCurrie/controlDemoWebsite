// Unit registry with dimensional-analysis conversions.
//
// The teaching point: a unit belongs to a *quantity* (a dimension signature).
// You can only convert within the same quantity. Trying to convert rev/min into
// m/s is a category error and we surface it, instead of silently returning a
// meaningless number (the way an unchecked robot code conversion factor would).

export type Quantity =
  | "length"
  | "angle"
  | "time"
  | "mass"
  | "force"
  | "torque"
  | "angularVelocity"
  | "linearVelocity";

export interface Unit {
  /** Symbol shown in the UI, e.g. "rev/min". */
  symbol: string;
  /** Human name, e.g. "revolutions per minute". */
  name: string;
  /** Which quantity this unit measures. */
  quantity: Quantity;
  /** Multiply a value in this unit by `toBase` to get the SI base value. */
  toBase: number;
}

// SI base per quantity: length=m, angle=rad, time=s, mass=kg, force=N,
// torque=N·m, angularVelocity=rad/s, linearVelocity=m/s.
const TAU = Math.PI * 2;

export const UNITS: Record<string, Unit> = {
  // length
  m: { symbol: "m", name: "meters", quantity: "length", toBase: 1 },
  cm: { symbol: "cm", name: "centimeters", quantity: "length", toBase: 0.01 },
  mm: { symbol: "mm", name: "millimeters", quantity: "length", toBase: 0.001 },
  in: { symbol: "in", name: "inches", quantity: "length", toBase: 0.0254 },
  ft: { symbol: "ft", name: "feet", quantity: "length", toBase: 0.3048 },

  // angle
  rad: { symbol: "rad", name: "radians", quantity: "angle", toBase: 1 },
  deg: { symbol: "deg", name: "degrees", quantity: "angle", toBase: Math.PI / 180 },
  rev: { symbol: "rev", name: "revolutions", quantity: "angle", toBase: TAU },

  // time
  s: { symbol: "s", name: "seconds", quantity: "time", toBase: 1 },
  ms: { symbol: "ms", name: "milliseconds", quantity: "time", toBase: 0.001 },
  min: { symbol: "min", name: "minutes", quantity: "time", toBase: 60 },

  // mass
  kg: { symbol: "kg", name: "kilograms", quantity: "mass", toBase: 1 },
  g: { symbol: "g", name: "grams", quantity: "mass", toBase: 0.001 },
  lb: { symbol: "lb", name: "pounds-mass", quantity: "mass", toBase: 0.45359237 },

  // force
  N: { symbol: "N", name: "newtons", quantity: "force", toBase: 1 },
  lbf: { symbol: "lbf", name: "pounds-force", quantity: "force", toBase: 4.4482216 },

  // torque
  "N*m": { symbol: "N·m", name: "newton-meters", quantity: "torque", toBase: 1 },
  "lbf*ft": { symbol: "lbf·ft", name: "pound-feet", quantity: "torque", toBase: 1.3558179 },
  "oz*in": { symbol: "oz·in", name: "ounce-inches", quantity: "torque", toBase: 0.00706155 },

  // angular velocity
  "rad/s": { symbol: "rad/s", name: "radians per second", quantity: "angularVelocity", toBase: 1 },
  "deg/s": {
    symbol: "deg/s",
    name: "degrees per second",
    quantity: "angularVelocity",
    toBase: Math.PI / 180,
  },
  RPS: {
    symbol: "rev/s",
    name: "revolutions per second",
    quantity: "angularVelocity",
    toBase: TAU,
  },
  RPM: {
    symbol: "rev/min",
    name: "revolutions per minute",
    quantity: "angularVelocity",
    toBase: TAU / 60,
  },

  // linear velocity
  "m/s": { symbol: "m/s", name: "meters per second", quantity: "linearVelocity", toBase: 1 },
  "ft/s": { symbol: "ft/s", name: "feet per second", quantity: "linearVelocity", toBase: 0.3048 },
  "in/s": { symbol: "in/s", name: "inches per second", quantity: "linearVelocity", toBase: 0.0254 },
};

export const QUANTITY_LABELS: Record<Quantity, string> = {
  length: "Length",
  angle: "Angle",
  time: "Time",
  mass: "Mass",
  force: "Force",
  torque: "Torque",
  angularVelocity: "Angular velocity",
  linearVelocity: "Linear velocity",
};

export function unitsForQuantity(q: Quantity): string[] {
  return Object.keys(UNITS).filter((k) => UNITS[k].quantity === q);
}

export interface ConvertResult {
  ok: boolean;
  value?: number;
  /** Present when the two units measure different quantities. */
  error?: string;
}

/** Convert `value` from unit key `fromKey` to unit key `toKey`, dimension-checked. */
export function convert(value: number, fromKey: string, toKey: string): ConvertResult {
  const from = UNITS[fromKey];
  const to = UNITS[toKey];
  if (!from || !to) return { ok: false, error: "Unknown unit." };
  if (from.quantity !== to.quantity) {
    return {
      ok: false,
      error: `Dimension mismatch: ${from.symbol} measures ${QUANTITY_LABELS[from.quantity]}, but ${to.symbol} measures ${QUANTITY_LABELS[to.quantity]}. These cannot be converted.`,
    };
  }
  return { ok: true, value: (value * from.toBase) / to.toBase };
}

/** Convert a display value in `unitKey` to the SI base value for that quantity. */
export function toSI(value: number, unitKey: string): number {
  return value * UNITS[unitKey].toBase;
}

/** Convert an SI base value to display units of `unitKey`. */
export function fromSI(value: number, unitKey: string): number {
  return value / UNITS[unitKey].toBase;
}
