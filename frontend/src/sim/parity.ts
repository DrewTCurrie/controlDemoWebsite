// CLI entry used by backend/tests/parity_check.py to compare the TS engine
// against the Python engine. Reads a JSON array of { cfg, duration } from stdin,
// writes the resulting trajectories as JSON to stdout.
import { simulate, type SimConfig } from "./engine";

let input = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (d) => (input += d));
process.stdin.on("end", () => {
  const cases: { cfg: SimConfig; duration: number }[] = JSON.parse(input);
  const out = cases.map((c) => simulate(c.cfg, c.duration));
  process.stdout.write(JSON.stringify(out));
});
