import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import type { TelemetrySample } from "../sim/engine";
import type { Mechanism } from "../sim/mechanisms";
import { rad2deg, radps2rpm, fmt } from "../format";

export interface TelemetryPlotHandle {
  draw: (samples: TelemetrySample[], mech: Mechanism) => void;
}

const WINDOWS = [2, 5, 10, 20] as const;
const DEFAULT_WINDOW = 5;

/** Voltage at or above this counts as saturated (the clamp is exactly ±12). */
const SAT_V = 11.9;
/** Seconds of "settled" tail averaged into the steady-state error readout. */
const SETTLE_TAIL = 1.0;

const C_SET = "#f59e0b";
const C_ACT = "#38bdf8";
const C_ERR = "#fb7185";
const C_VOLT = "#a3e635";
const C_GRID = "#1e293b";
const C_AXIS = "#334155";
const C_TEXT = "#94a3b8";
const C_DIM = "#64748b";
const C_RAIL = "#f87171";

const PAD_L = 56; // room for y tick labels
const PAD_R = 10;
const PAD_T = 4;
const PAD_B = 20; // room for the time axis
const HEADER = 15; // per-panel title/readout strip
const GAP = 12;

interface Metrics {
  settled: number | null;
  worst: number | null;
  satPct: number;
  unit: string;
}

// ---------------------------------------------------------------------------
// Scales
// ---------------------------------------------------------------------------

/** A "1/2/5 x 10^n" step, so tick labels are numbers a human would have chosen. */
function niceStep(span: number, targetTicks: number): number {
  if (!(span > 0)) return 1;
  const raw = span / targetTicks;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const n = raw / mag;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * mag;
}

function niceBounds(lo: number, hi: number, targetTicks = 4): [number, number, number] {
  if (!isFinite(lo) || !isFinite(hi)) return [-1, 1, 1];
  if (hi - lo < 1e-12) {
    const p = Math.max(Math.abs(hi) * 0.1, 1e-9);
    lo -= p;
    hi += p;
  }
  const step = niceStep(hi - lo, targetTicks);
  return [Math.floor(lo / step) * step, Math.ceil(hi / step) * step, step];
}

interface Scale {
  lo: number;
  hi: number;
  step: number;
  slackSince: number;
}

/** How long the data has to sit well inside the axis before we zoom back in. */
const SHRINK_DELAY = 0.9;

/**
 * Axis bounds with hysteresis. Rescaling on every frame is what makes a live plot
 * unreadable — the trace stays put and the numbers underneath it slide around. So we
 * grow immediately when the data escapes, but only shrink once it has had plenty of
 * slack for a while.
 */
function stableScale(
  store: Record<string, Scale>,
  id: string,
  lo: number,
  hi: number,
  now: number,
): Scale {
  const [nlo, nhi, nstep] = niceBounds(lo, hi);
  const cur = store[id];
  if (!cur) {
    store[id] = { lo: nlo, hi: nhi, step: nstep, slackSince: now };
    return store[id];
  }
  if (lo < cur.lo || hi > cur.hi) {
    const [a, b, st] = niceBounds(Math.min(nlo, cur.lo), Math.max(nhi, cur.hi));
    store[id] = { lo: a, hi: b, step: st, slackSince: now };
    return store[id];
  }
  if (nhi - nlo < (cur.hi - cur.lo) * 0.5) {
    if (now - cur.slackSince > SHRINK_DELAY) {
      store[id] = { lo: nlo, hi: nhi, step: nstep, slackSince: now };
      return store[id];
    }
  } else {
    cur.slackSince = now;
  }
  return cur;
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

const TelemetryPlot = forwardRef<TelemetryPlotHandle>((_props, ref) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [windowS, setWindowS] = useState<number>(DEFAULT_WINDOW);
  const [paused, setPaused] = useState(false);
  const [metrics, setMetrics] = useState<Metrics>({ settled: null, worst: null, satPct: 0, unit: "" });

  // draw() runs from the parent's rAF loop, outside React's render, so the controls
  // it needs to see live in refs.
  const windowRef = useRef(windowS);
  const pausedRef = useRef(paused);
  const frozenRef = useRef<TelemetrySample[] | null>(null);
  const scalesRef = useRef<Record<string, Scale>>({});
  const scaleKeyRef = useRef("");
  const metricsAtRef = useRef(0);

  useEffect(() => {
    windowRef.current = windowS;
  }, [windowS]);
  useEffect(() => {
    pausedRef.current = paused;
    if (!paused) frozenRef.current = null;
  }, [paused]);

  useImperativeHandle(ref, () => ({
    draw(live, mech) {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      // Freeze on pause so a run can be talked through without it scrolling away.
      if (pausedRef.current && !frozenRef.current) frozenRef.current = live.slice();
      const samples = pausedRef.current && frozenRef.current ? frozenRef.current : live;

      const dpr = window.devicePixelRatio || 1;
      const cssW = canvas.clientWidth;
      const cssH = canvas.clientHeight;
      if (cssW === 0 || cssH === 0) return;
      if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
        canvas.width = Math.round(cssW * dpr);
        canvas.height = Math.round(cssH * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cssW, cssH);
      ctx.textBaseline = "alphabetic";

      const winS = windowRef.current;
      // Drop the remembered axes whenever the thing being plotted changes.
      const key = `${mech.key}|${winS}`;
      if (scaleKeyRef.current !== key) {
        scalesRef.current = {};
        scaleKeyRef.current = key;
      }

      const isVel = mech.mode === "velocity";
      const unit = mech.units === "rot" ? (isVel ? "RPM" : "deg") : isVel ? "m/s" : "m";
      const toDisp = (si: number) =>
        mech.units === "rot" ? (isVel ? radps2rpm(si) : rad2deg(si)) : si;
      const actOf = (s: TelemetrySample) => toDisp(isVel ? s.qdot : s.q);
      const setOf = (s: TelemetrySample) => toDisp(isVel ? s.spv : s.spq);

      const now = samples.length ? samples[samples.length - 1].t : 0;
      const t0 = now - winS;
      const view = samples.filter((s) => s.t >= t0 - 0.05);

      // --- geometry: three panels sharing one time axis ---
      const plotW = Math.max(10, cssW - PAD_L - PAD_R);
      const availH = cssH - PAD_T - PAD_B - 2 * GAP;
      const hTrack = availH * 0.44;
      const hErr = availH * 0.28;
      const hVolt = availH - hTrack - hErr;
      const yTrack = PAD_T;
      const yErr = yTrack + hTrack + GAP;
      const yVolt = yErr + hErr + GAP;

      const xOf = (t: number) => PAD_L + ((t - t0) / winS) * plotW;

      // --- panel 1: tracking ---
      let lo = Infinity;
      let hi = -Infinity;
      for (const s of view) {
        const a = actOf(s);
        const g = setOf(s);
        lo = Math.min(lo, a, g);
        hi = Math.max(hi, a, g);
      }
      if (!isFinite(lo)) {
        lo = 0;
        hi = 1;
      }
      const sc1 = stableScale(scalesRef.current, "track", lo, hi, now);

      // --- panel 2: error, on its own scale so a 2 mm droop is actually visible ---
      let elo = 0;
      let ehi = 0;
      for (const s of view) {
        const e = setOf(s) - actOf(s);
        elo = Math.min(elo, e);
        ehi = Math.max(ehi, e);
      }
      const sc2 = stableScale(scalesRef.current, "err", elo, ehi, now);

      // Voltage keeps a fixed ±12 V scale: the whole point of the panel is how much
      // headroom is left, and that only reads if the rails never move. The bounds are
      // the rails, so they have to be a whole number of steps apart or the tick labels
      // come out at -13, -7, -1 …
      const sc3: Scale = { lo: -12, hi: 12, step: 6, slackSince: 0 };

      const panels: {
        id: string;
        title: string;
        y: number;
        h: number;
        sc: Scale;
        fmtTick: (v: number) => string;
      }[] = [
        {
          id: "track",
          title: `${isVel ? "speed" : "position"} (${unit})`,
          y: yTrack,
          h: hTrack,
          sc: sc1,
          fmtTick: (v) => tickLabel(v, sc1.step),
        },
        {
          id: "err",
          title: `error = setpoint − actual (${unit})`,
          y: yErr,
          h: hErr,
          sc: sc2,
          fmtTick: (v) => tickLabel(v, sc2.step),
        },
        {
          id: "volt",
          title: "motor voltage (V)",
          y: yVolt,
          h: hVolt,
          sc: sc3,
          fmtTick: (v) => tickLabel(v, sc3.step),
        },
      ];

      // --- frames, grids, y ticks ---
      for (const p of panels) {
        const py0 = p.y + HEADER;
        const py1 = p.y + p.h;
        const yOf = (v: number) => py1 - ((v - p.sc.lo) / (p.sc.hi - p.sc.lo)) * (py1 - py0);

        ctx.font = "10px system-ui, sans-serif";
        ctx.textAlign = "right";
        for (let v = p.sc.lo; v <= p.sc.hi + p.sc.step * 0.5; v += p.sc.step) {
          const y = Math.round(yOf(v)) + 0.5;
          if (y < py0 - 1 || y > py1 + 1) continue;
          ctx.strokeStyle = Math.abs(v) < p.sc.step * 1e-6 ? C_AXIS : C_GRID;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(PAD_L, y);
          ctx.lineTo(PAD_L + plotW, y);
          ctx.stroke();
          ctx.fillStyle = C_DIM;
          ctx.fillText(p.fmtTick(v), PAD_L - 6, y + 3);
        }
        ctx.textAlign = "left";

        // panel title
        ctx.font = "10px system-ui, sans-serif";
        ctx.fillStyle = C_TEXT;
        ctx.fillText(p.title, PAD_L, p.y + 10);

        // left axis line
        ctx.strokeStyle = C_AXIS;
        ctx.beginPath();
        ctx.moveTo(PAD_L + 0.5, py0);
        ctx.lineTo(PAD_L + 0.5, py1);
        ctx.stroke();
      }

      // --- shared time grid + axis labels under the bottom panel ---
      const tStep = niceStep(winS, 5);
      ctx.font = "10px system-ui, sans-serif";
      ctx.textAlign = "center";
      for (let k = 0; k * tStep <= winS + 1e-9; k++) {
        const age = k * tStep; // seconds before "now"
        const x = Math.round(xOf(now - age)) + 0.5;
        if (x < PAD_L - 1) continue;
        ctx.strokeStyle = C_GRID;
        ctx.beginPath();
        ctx.moveTo(x, yTrack + HEADER);
        ctx.lineTo(x, yVolt + hVolt);
        ctx.stroke();
        ctx.fillStyle = C_DIM;
        ctx.fillText(age === 0 ? "now" : `−${trimNum(age)}s`, x, cssH - 6);
      }
      ctx.textAlign = "left";

      if (view.length >= 2) {
        // --- panel 1 traces ---
        const p1 = panels[0];
        const y1 = mapper(p1);
        drawSeries(ctx, view, xOf, (s) => y1(setOf(s)), C_SET, 1.75, [5, 4]);
        drawSeries(ctx, view, xOf, (s) => y1(actOf(s)), C_ACT, 2.25, null);

        // --- panel 2: error, filled to zero so the sign reads at a glance ---
        const p2 = panels[1];
        const y2 = mapper(p2);
        fillToBaseline(ctx, view, xOf, (s) => y2(setOf(s) - actOf(s)), y2(0), C_ERR, 0.16);
        drawSeries(ctx, view, xOf, (s) => y2(setOf(s) - actOf(s)), C_ERR, 2, null);

        // --- panel 3: voltage, with the saturation rails and any time spent on them ---
        const p3 = panels[2];
        const y3 = mapper(p3);
        shadeSaturation(ctx, view, xOf, p3.y + HEADER, p3.y + p3.h);
        ctx.strokeStyle = C_RAIL;
        ctx.globalAlpha = 0.55;
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 4]);
        for (const v of [-12, 12]) {
          const y = Math.round(y3(v)) + 0.5;
          ctx.beginPath();
          ctx.moveTo(PAD_L, y);
          ctx.lineTo(PAD_L + plotW, y);
          ctx.stroke();
        }
        ctx.setLineDash([]);
        ctx.globalAlpha = 1;
        drawSeries(ctx, view, xOf, (s) => y3(s.volts), C_VOLT, 1.75, null);

        // --- per-panel legend + live value, right-aligned in the header strip ---
        const last = view[view.length - 1];
        const room = (title: string) => {
          ctx.font = "10px system-ui, sans-serif";
          return plotW - ctx.measureText(title).width - 16;
        };
        headerReadout(
          ctx,
          PAD_L + plotW,
          yTrack + 10,
          [
            { color: C_SET, label: "setpoint", value: fmt(setOf(last), decimalsFor(sc1.step) + 1) },
            { color: C_ACT, label: "actual", value: fmt(actOf(last), decimalsFor(sc1.step) + 1) },
          ],
          room(panels[0].title),
        );
        headerReadout(
          ctx,
          PAD_L + plotW,
          yErr + 10,
          [{ color: C_ERR, label: "error", value: fmt(setOf(last) - actOf(last), decimalsFor(sc2.step) + 1) }],
          room(panels[1].title),
        );
        headerReadout(
          ctx,
          PAD_L + plotW,
          yVolt + 10,
          [
            { color: C_VOLT, label: "commanded", value: `${fmt(last.volts, 2)} V` },
            { color: C_RAIL, label: "±12 = saturated", value: "" },
          ],
          room(panels[2].title),
        );
      } else {
        ctx.fillStyle = C_DIM;
        ctx.font = "11px system-ui, sans-serif";
        ctx.fillText("waiting for data…", PAD_L + 8, yTrack + HEADER + 18);
      }

      // --- metrics strip, throttled: React does not need 60 updates a second ---
      if (now - metricsAtRef.current > 0.2 || now < metricsAtRef.current) {
        metricsAtRef.current = now;
        setMetrics(computeMetrics(view, setOf, actOf, unit));
      }

      function mapper(p: (typeof panels)[number]) {
        const py0 = p.y + HEADER;
        const py1 = p.y + p.h;
        return (v: number) => py1 - ((v - p.sc.lo) / (p.sc.hi - p.sc.lo)) * (py1 - py0);
      }
    },
  }));

  return (
    <div className="rounded-lg bg-slate-950 border border-slate-800 p-2 space-y-2">
      <div className="flex items-center gap-2 flex-wrap text-xs">
        <span className="font-semibold text-slate-300">Telemetry</span>
        <div className="ml-auto flex items-center gap-1">
          <span className="text-slate-500 text-[10px] uppercase tracking-wide mr-1">window</span>
          {WINDOWS.map((w) => (
            <button
              key={w}
              onClick={() => setWindowS(w)}
              className={
                "rounded px-2 py-0.5 text-[11px] font-mono " +
                (w === windowS ? "bg-sky-600 text-white" : "bg-slate-800 text-slate-300 hover:bg-slate-700")
              }
            >
              {w}s
            </button>
          ))}
          <button
            onClick={() => setPaused((p) => !p)}
            className={
              "ml-2 rounded px-2 py-0.5 text-[11px] font-medium " +
              (paused ? "bg-amber-500 text-slate-900" : "bg-slate-800 text-slate-300 hover:bg-slate-700")
            }
          >
            {paused ? "▶ resume" : "⏸ freeze"}
          </button>
        </div>
      </div>

      <div className="w-full h-72 sm:h-80">
        <canvas ref={canvasRef} className="w-full h-full" />
      </div>

      <div className="grid grid-cols-3 gap-2 text-center">
        <Metric
          label="steady error"
          value={metrics.settled == null ? "—" : fmt(metrics.settled, 3)}
          unit={metrics.unit}
          hint={`mean error over the last ${SETTLE_TAIL}s — this is the number kI drives to zero`}
        />
        <Metric
          label="worst error"
          value={metrics.worst == null ? "—" : fmt(metrics.worst, 3)}
          unit={metrics.unit}
          hint="largest |error| anywhere in the window"
        />
        <Metric
          label="saturated"
          value={fmt(metrics.satPct, 0)}
          unit="% of window"
          hint="fraction of the window spent pinned at ±12 V — above zero, more gain buys you nothing"
        />
      </div>
    </div>
  );
});

function Metric({
  label,
  value,
  unit,
  hint,
}: {
  label: string;
  value: string;
  unit: string;
  hint: string;
}) {
  return (
    <div className="rounded-md bg-slate-900/70 px-2 py-1.5" title={hint}>
      <div className="text-slate-400 text-[10px] uppercase tracking-wide">{label}</div>
      <div className="font-mono text-sm text-white">{value}</div>
      <div className="text-slate-500 text-[10px]">{unit}</div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Canvas helpers
// ---------------------------------------------------------------------------

function drawSeries(
  ctx: CanvasRenderingContext2D,
  data: TelemetrySample[],
  x: (t: number) => number,
  y: (s: TelemetrySample) => number,
  color: string,
  width: number,
  dash: number[] | null,
) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineJoin = "round";
  ctx.setLineDash(dash ?? []);
  ctx.beginPath();
  data.forEach((s, i) => {
    const px = x(s.t);
    const py = y(s);
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  });
  ctx.stroke();
  ctx.setLineDash([]);
}

function fillToBaseline(
  ctx: CanvasRenderingContext2D,
  data: TelemetrySample[],
  x: (t: number) => number,
  y: (s: TelemetrySample) => number,
  baseY: number,
  color: string,
  alpha: number,
) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x(data[0].t), baseY);
  for (const s of data) ctx.lineTo(x(s.t), y(s));
  ctx.lineTo(x(data[data.length - 1].t), baseY);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/** Vertical bands wherever the command was pinned at a rail. */
function shadeSaturation(
  ctx: CanvasRenderingContext2D,
  data: TelemetrySample[],
  x: (t: number) => number,
  top: number,
  bottom: number,
) {
  ctx.save();
  ctx.fillStyle = C_RAIL;
  ctx.globalAlpha = 0.13;
  let runStart: number | null = null;
  for (let i = 0; i < data.length; i++) {
    const sat = Math.abs(data[i].volts) >= SAT_V;
    if (sat && runStart === null) runStart = data[i].t;
    if ((!sat || i === data.length - 1) && runStart !== null) {
      const x0 = x(runStart);
      const x1 = x(data[i].t);
      ctx.fillRect(x0, top, Math.max(1, x1 - x0), bottom - top);
      runStart = null;
    }
  }
  ctx.restore();
}

interface ReadoutEntry {
  color: string;
  label: string;
  value: string;
}

/**
 * Legend and live value in one: a colour swatch, what the colour means, and where that
 * series is right now. Laid out from the right edge and measured, so it never runs off
 * the panel; the labels drop first when the canvas is narrow.
 */
function headerReadout(
  ctx: CanvasRenderingContext2D,
  right: number,
  baseline: number,
  entries: ReadoutEntry[],
  avail: number,
) {
  ctx.font = "10px system-ui, sans-serif";
  const withLabels = entries.map((e) => `${e.label}${e.value ? ` ${e.value}` : ""}`);
  const onlyValues = entries.map((e) => e.value || e.label);
  const widthOf = (texts: string[]) =>
    texts.reduce((acc, t) => acc + 12 + ctx.measureText(t).width + 10, 0);
  const texts = widthOf(withLabels) <= avail ? withLabels : onlyValues;

  let x = right - widthOf(texts) + 10;
  ctx.textAlign = "left";
  entries.forEach((e, i) => {
    ctx.fillStyle = e.color;
    ctx.fillRect(x, baseline - 6, 8, 3);
    x += 12;
    ctx.fillStyle = e.color;
    ctx.fillText(texts[i], x, baseline);
    x += ctx.measureText(texts[i]).width + 10;
  });
}

// ---------------------------------------------------------------------------
// Formatting + metrics
// ---------------------------------------------------------------------------

/**
 * Decimals needed to tell two ticks `step` apart — 0 for a step of 1, 3 for a step of
 * 0.001. Getting this wrong is how a 2 mm steady-state error ends up printed as
 * "0.00" on the axis that exists to show it.
 */
function decimalsFor(step: number): number {
  if (!(step > 0)) return 2;
  return Math.max(0, Math.min(5, -Math.floor(Math.log10(step) + 1e-12)));
}

function tickLabel(v: number, step: number): string {
  const d = decimalsFor(step);
  const s = v.toFixed(d);
  return s === `-${(0).toFixed(d)}` ? (0).toFixed(d) : s;
}

function trimNum(v: number): string {
  return parseFloat(v.toPrecision(4)).toString();
}

function computeMetrics(
  view: TelemetrySample[],
  setOf: (s: TelemetrySample) => number,
  actOf: (s: TelemetrySample) => number,
  unit: string,
): Metrics {
  if (view.length < 2) return { settled: null, worst: null, satPct: 0, unit };
  const now = view[view.length - 1].t;
  let worst = 0;
  let sat = 0;
  let tailSum = 0;
  let tailN = 0;
  for (const s of view) {
    const e = setOf(s) - actOf(s);
    worst = Math.max(worst, Math.abs(e));
    if (Math.abs(s.volts) >= SAT_V) sat++;
    if (s.t >= now - SETTLE_TAIL) {
      tailSum += e;
      tailN++;
    }
  }
  return {
    settled: tailN ? tailSum / tailN : null,
    worst,
    satPct: (100 * sat) / view.length,
    unit,
  };
}

TelemetryPlot.displayName = "TelemetryPlot";
export default TelemetryPlot;
