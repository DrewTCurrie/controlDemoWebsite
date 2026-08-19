# Controls Demo

An interactive teaching web app for a FIRST Robotics Competition (FRC) software
training lecture. Three tools in one small container:

1. **Units & coordinate frames** — a dimension-checked converter, a live
   gear-reduction unit chain, and a coordinate-frame playground (field- vs
   robot-relative, Cartesian vs polar aiming).
2. **PID + feedforward tuning** — drag PID and feedforward gains and watch a
   realistic FRC mechanism respond in real time.
3. **Animation recording** — export a clean, deterministic MP4/GIF of any run to
   drop straight into presentation slides.

No accounts, no cookies, nothing stored. Refreshing the page resets everything.

---

## Quick start (Docker)

```bash
docker compose up --build
# open http://localhost:8000
```

or with plain Docker:

```bash
docker build -t controls-demo .
docker run --rm -p 8000:8000 controls-demo
```

The image is fully self-contained — `ffmpeg` is bundled via `imageio-ffmpeg`, so
it runs on any host (e.g. an AWS EC2 instance) with just a port mapping.

## Local development

Two terminals:

```bash
# backend (Flask API on :8000)
cd backend
python -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt
python app.py

# frontend (Vite dev server on :5173, proxies /api to :8000)
cd frontend
npm install
npm run dev
```

Open http://localhost:5173. In production the Flask app serves the built React
bundle itself, so there is only one origin and one port.

---

## How it works

- **Live simulation runs in the browser** (`frontend/src/sim/`) at a fixed 50 Hz
  control rate with 1 ms RK4 physics substeps, so tuning feels instant.
- **Telemetry** is three stacked panels on a shared time axis — tracking, error
  on its own scale, and commanded voltage with the saturation rails shaded. The
  axes only rescale when the data actually escapes them, so the trace stays
  still enough to read while you talk over it.
- **Recording runs the identical model in Python** (`backend/sim/`) and renders it
  with matplotlib. The two engines are kept in lockstep by a single source of
  truth, `shared/MODEL_SPEC.md`, and a parity test that asserts they agree to
  1e-6 (currently exact).

```
frontend/src/sim/   TypeScript engine (live)   ─┐
backend/sim/        Python engine (recording)  ─┤ same equations, same dt
shared/MODEL_SPEC.md  the spec both implement   ─┘
```

### Verify the two engines still match

```bash
python backend/tests/parity_check.py   # needs node + frontend deps installed
```

---

## Mechanisms

Ten presets, each a preset of one of a few physics archetypes
(`frontend/src/sim/mechanisms.ts` and the matching `backend/sim/mechanisms.py`):

| Preset        | Teaches                                             |
|---------------|-----------------------------------------------------|
| Arm           | Gravity that varies with angle; `kG` = `cos(θ)` term |
| Wrist         | Low inertia + high ratio → easy to make it oscillate |
| Hood          | Small precise moves                                  |
| Elevator      | Constant gravity load; `kG` = constant hold voltage  |
| Turret        | No gravity, just inertia + friction                  |
| Swerve steer  | Fast azimuth axis (MK4i-style 21.4:1)                |
| Flywheel      | Velocity control; `kV` does most of the work         |
| Intake roller | Velocity control with gear reduction + inertia       |
| Drivetrain    | Point-to-point move with a motion profile            |
| Climber       | Dry friction + an unmodeled load — the case for `kI` |

"Holding a game piece" and "gravity on/off" toggles let you show load effects.
Two different disturbances demonstrate two different fixes:

- **Knock** injects a one-time velocity impulse — `kP` and `kD` recover from it.
- **Sustained load** applies a constant, unmodeled torque/force that never goes
  away: a defender leaning on the drivetrain, a note dragging through the
  shooter, a heavier-than-expected robot on the climber. Feedforward can't
  cancel it (the model doesn't know it's there) and `kP` only trades error
  against gain, so the mechanism parks at a fixed error and stays there. `kI` is
  the only term that closes it.

Every mechanism also has dry (Coulomb) friction, which unlike viscous damping
does not vanish at zero speed. It gives each preset a small dead-band — an arm
that settles 0.3° short, a drivetrain auto that stops 2 cm short — and it's why
you can't just keep raising `kP` until the error goes away.

### Adding or tuning a mechanism

Edit the preset in **both** `frontend/src/sim/mechanisms.ts` and
`backend/sim/mechanisms.py` (keep the numbers identical), then run the parity
check. Values are "realistic enough" for teaching, not lab-measured.

---

## Lecture tie-ins (scope: ~20–30 min, high-school level)

- **Units:** every `conversionFactor` in robot code is the gear chain on screen.
  The converter refusing rev/min → m/s is the Mars Climate Orbiter lesson in
  miniature.
- **Coordinate frames:** aiming a turret is a triangle in field coordinates but a
  subtraction in a robot-relative polar frame — the same rotation matrix behind
  field-relative swerve driving.
- **PID:** raise `kP` until it oscillates, add `kD` to damp it; watch integral
  windup and voltage saturation on the plot.
- **Feedforward:** turn on the motion profile, then show that good `kS/kG/kV/kA`
  make the arm track the profile before PID does much of anything.
- **Integral:** pick the Climber. It ships with a load `kG` was not tuned for, so
  it stops ~1.5 cm short and the error trace goes flat — no amount of waiting
  fixes it. Untick `kI`, then tick it back on, and watch that flat line walk to
  zero. Push `kI` too far and it winds up and overshoots instead. The Flywheel
  tells the same story in velocity: add a game-piece drag and the RPM sags by a
  fixed amount until `kI` picks it back up.

This app intentionally stays intuitive — no state-space, no Bode plots.
