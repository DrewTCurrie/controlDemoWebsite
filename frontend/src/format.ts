// Small display helpers. Internal math is SI; these convert for humans.

export function rad2deg(r: number): number {
  return (r * 180) / Math.PI;
}

export function radps2rpm(w: number): number {
  return (w * 60) / (Math.PI * 2);
}

export function fmt(n: number, digits = 2): string {
  if (!isFinite(n)) return "—";
  return n.toFixed(digits);
}
