"""Server-side deterministic animation renderer.

Runs the numpy engine for a config, then draws a mechanism animation next to a
telemetry plot and encodes it to MP4 or GIF for dropping into slides.
See MODEL_SPEC.md; the physics here is identical to the browser's.
"""

import math
import os
import subprocess
import tempfile

import numpy as np
import matplotlib

matplotlib.use("Agg")  # headless
import matplotlib.pyplot as plt
from matplotlib.animation import FuncAnimation, FFMpegWriter

from sim.engine import simulate
from sim.mechanisms import MECHANISMS

# Point matplotlib at the bundled ffmpeg (imageio-ffmpeg), so the container needs
# no system ffmpeg.
FFMPEG = "ffmpeg"
try:
    import imageio_ffmpeg

    FFMPEG = imageio_ffmpeg.get_ffmpeg_exe()
    matplotlib.rcParams["animation.ffmpeg_path"] = FFMPEG
except Exception:  # pragma: no cover - falls back to system ffmpeg if present
    pass

# The sim produces one sample per control step (50 Hz). We resample (interpolate) the
# trajectory to a higher, uniform frame rate so fast motion looks smooth and stays
# real-time. MP4 gets 60 fps; GIF stays at 25 to keep the file small.
MP4_FPS = 60
GIF_FPS = 25

BLUE = "#0ea5e9"
AMBER = "#f59e0b"
GREEN = "#a3e635"
BG = "#0b1020"
FG = "#e5e7eb"
GRID = "#334155"


def _visual_of(key):
    return {
        "arm": "sidearm", "wrist": "sidearm", "hood": "sidearm",
        "turret": "rotor", "swerveSteer": "rotor",
        "flywheel": "wheel", "intakeRoller": "wheel",
        "elevator": "elevator", "drivetrain": "drivetrain",
        "climber": "climber",
    }.get(key, "sidearm")


def _disp(mech, q, qdot):
    """Return (value, label) in display units for the plotted primary signal."""
    is_vel = mech["mode"] == "velocity"
    if mech["units"] == "rot":
        if is_vel:
            return qdot * 60 / (2 * math.pi), "speed (RPM)"
        return math.degrees(q), "angle (deg)"
    if is_vel:
        return qdot, "speed (m/s)"
    return q, "position (m)"


# A 16:9 canvas fills a slide edge-to-edge. dpi sets the pixel resolution; fonts are
# sized in points for the 16-inch-wide canvas so they stay legible at any dpi.
FIGSIZE = (16, 9)
RES_DPI = {"1080p": 120, "4k": 240}  # -> 1920x1080, 3840x2160

# GIFs are palette (256-colour) images, so they get their own, smaller geometry: we
# rasterise a bit above the delivered size and let a good downscale filter do the
# antialiasing, which reads far sharper than rasterising straight to GIF_WIDTH.
GIF_DPI = 100  # -> 1600x900 source
GIF_WIDTH = 1200

# --- x264 settings -------------------------------------------------------------
# Measured on a 4 s arm clip at 1080p, RGB PSNR against a lossless (FFV1/RGB) render
# of the identical animation:
#
#   4:2:0, CRF 12, all-intra (-g 1 -bf 0)  41.23 dB   7027 KB  <- what we used to ship
#   4:2:0, CRF 6,  normal GOP              41.61 dB    183 KB  <- what we ship now
#   4:2:0, mathematically lossless         41.64 dB    224 KB  <- the 4:2:0 ceiling
#   4:4:4, CRF 12, normal GOP              50.66 dB    134 KB
#
# Two things follow. First, quantisation was never what limited this content: a
# mathematically lossless 4:2:0 encode scores only 0.4 dB above the old settings, so
# all-intra was paying ~38x the file size for less quality than CRF 6 delivers. (It
# was there to stop a rotating bar shimmering, but that shimmer is chroma
# subsampling, which coding every frame as a keyframe does not touch.) CRF 6 lands
# 0.03 dB off lossless, i.e. visually transparent.
#
# Second, 4:2:0 chroma is the real ceiling, 9 dB below 4:4:4 -- saturated cyan/amber
# strokes on a near-black field are the worst case for half-resolution chroma. We
# still ship 4:2:0 High profile, because H.264 High 4:4:4 Predictive does not play in
# PowerPoint, Keynote, QuickTime or Safari, and these clips exist to go into slides.
# The mitigation is resolution: at 4K the chroma plane is itself 1920x1080, so a clip
# shown at 1080p gets effectively full-resolution colour. That is why 4K is the
# default. The smaller file helps independently -- slide tools re-compress big
# embedded video, and a 15 MB clip comes back visibly worse than a 1 MB one.
X264_ARGS = [
    "-preset", "slow",
    "-crf", "6",
    "-g", "60", "-keyint_min", "12",  # ~1s keyframes: scrubbing in a deck stays snappy
    "-profile:v", "high",
    "-pix_fmt", "yuv420p",
    # Describe the colour, so players stop guessing: untagged HD/UHD H.264 is widely
    # *assumed* to be bt709, but swscale converts RGB->YUV with the bt601 matrix and
    # ignores out_color_matrix when fed raw RGB (verified: pure red encodes to Y=81,
    # the bt601 value; bt709 would be Y=63). Tagging bt709 would therefore describe
    # these pixels incorrectly. smpte170m is what we actually emit, so that is what we
    # declare; primaries/transfer are bt709, which sRGB shares.
    "-colorspace", "smpte170m", "-color_range", "tv",
    # Primaries and transfer have to go through -x264-params: libx264 silently drops
    # ffmpeg's -color_primaries/-color_trc and writes only the matrix into the VUI.
    "-x264-params", "colorprim=bt709:transfer=bt709",
    "-movflags", "+faststart",  # start playing before the whole file is buffered
]


def render(cfg, fmt="mp4", duration=4.0, resolution="4k"):
    mech = MECHANISMS[cfg["mechanismKey"]]
    duration = float(max(0.5, min(12.0, duration)))
    traj = simulate(cfg, duration)
    t = traj["t"]
    is_vel = mech["mode"] == "velocity"

    # primary signal in display units
    if mech["units"] == "rot":
        prim = (traj["qdot"] * 60 / (2 * math.pi)) if is_vel else np.degrees(traj["q"])
        setp = (traj["spv"] * 60 / (2 * math.pi)) if is_vel else np.degrees(traj["spq"])
    else:
        prim = traj["qdot"] if is_vel else traj["q"]
        setp = traj["spv"] if is_vel else traj["spq"]
    prim = np.asarray(prim, dtype=float)
    setp = np.asarray(setp, dtype=float)
    _, ylabel = _disp(mech, 0, 0)

    # Resample the 50 Hz trajectory to a uniform, higher frame rate. Linear
    # interpolation between control steps keeps fast motion smooth and real-time.
    render_fps = GIF_FPS if fmt == "gif" else MP4_FPS
    n_frames = max(2, int(round(duration * render_fps)) + 1)
    tr = np.linspace(0.0, duration, n_frames)
    qi = np.interp(tr, t, traj["q"])
    spqi = np.interp(tr, t, traj["spq"])
    primi = np.interp(tr, t, prim)
    setpi = np.interp(tr, t, setp)

    # MP4 honors the requested resolution (up to 4K); GIFs ignore it and use their own
    # geometry, because a 256-colour GIF at 4K would be enormous.
    dpi = GIF_DPI if fmt == "gif" else RES_DPI.get(resolution, RES_DPI["4k"])
    plt.rcParams.update({"figure.facecolor": BG, "axes.facecolor": "#0f172a"})
    fig, (axm, axp) = plt.subplots(
        1, 2, figsize=FIGSIZE, dpi=dpi, gridspec_kw={"width_ratios": [1, 1.3]}
    )
    fig.subplots_adjust(left=0.02, right=0.965, top=0.9, bottom=0.1, wspace=0.16)
    fig.suptitle(mech["name"], color=FG, fontsize=24, y=0.97)

    visual = _visual_of(cfg["mechanismKey"])
    updater = _setup_mechanism(axm, visual, mech, qi, spqi)

    # telemetry plot
    axp.set_facecolor("#0f172a")
    for spine in axp.spines.values():
        spine.set_color(GRID)
    axp.tick_params(colors=FG, labelsize=15)
    axp.set_xlabel("time (s)", color=FG, fontsize=18)
    axp.set_ylabel(ylabel, color=FG, fontsize=18)
    axp.set_xlim(0, duration)
    lo = float(min(prim.min(), setp.min()))
    hi = float(max(prim.max(), setp.max()))
    pad = (hi - lo) * 0.12 or 1
    axp.set_ylim(lo - pad, hi + pad)
    axp.grid(True, color=GRID, alpha=0.3)
    axp.plot(tr, setpi, color=AMBER, lw=3.5, ls="--", label="setpoint")
    (actual_line,) = axp.plot([], [], color=BLUE, lw=4.5, label="actual")
    (cursor,) = axp.plot([], [], "o", color=BLUE, ms=12)
    axp.legend(loc="best", fontsize=15, facecolor="#0f172a", edgecolor=GRID, labelcolor=FG)

    def update(i):
        arts = updater(i)
        actual_line.set_data(tr[: i + 1], primi[: i + 1])
        cursor.set_data([tr[i]], [primi[i]])
        return arts + [actual_line, cursor]

    anim = FuncAnimation(fig, update, frames=n_frames, interval=1000 / render_fps, blit=False)

    # The figure already carries BG (set via rcParams above), so the writers pick it up
    # without a savefig_kwargs override.
    try:
        if fmt == "gif":
            return _encode_gif(anim, render_fps)
        return _encode_mp4(anim, render_fps)
    finally:
        plt.close(fig)


def _temp_path(suffix):
    """An empty temp file we own; matplotlib's writers need a real path to write to."""
    fd, path = tempfile.mkstemp(suffix=suffix)
    os.close(fd)
    return path


def _save_animation(anim, suffix, writer):
    """Run `anim` through `writer` into a temp file and return the bytes.

    Nothing here can stream, so we read the result back and delete it, which keeps the
    server stateless.
    """
    path = _temp_path(suffix)
    try:
        anim.save(path, writer=writer)
        with open(path, "rb") as f:
            return f.read()
    finally:
        if os.path.exists(path):
            os.remove(path)


def _encode_mp4(anim, fps):
    return _save_animation(
        anim, ".mp4", FFMpegWriter(fps=fps, codec="libx264", extra_args=list(X264_ARGS))
    )


def _encode_gif(anim, fps):
    """Two-pass palette GIF.

    Pillow's writer quantises each frame independently to its own 256 colours, which
    is what makes its GIFs crawl and band. Instead we rasterise once to a lossless
    intermediate, build one palette over the whole clip, then map every frame through
    it. The downscale to GIF_WIDTH happens before quantisation, so edges are
    antialiased against the real colours rather than against palette entries.

    Dithering is off deliberately. It exists to fake colours a palette cannot hold,
    but this figure is flat fills plus antialiased strokes drawn from a handful of
    hues -- 256 entries cover it outright, so any dither only stipples visible noise
    across the large flat background. Undithered is both cleaner and smaller here.
    """
    raw, out = _temp_path(".mkv"), _temp_path(".gif")
    try:
        anim.save(raw, writer=FFMpegWriter(fps=fps, codec="ffv1", extra_args=["-pix_fmt", "bgr0"]))
        vf = (
            f"scale={GIF_WIDTH}:-2:flags=lanczos,split[a][b];"
            # stats_mode=full, not diff: the static background is most of the frame and
            # has to come back exactly, and `diff` biases the palette toward whatever
            # moves.
            "[a]palettegen=max_colors=256:stats_mode=full[p];"
            "[b][p]paletteuse=dither=none:diff_mode=rectangle"
        )
        proc = subprocess.run(
            [FFMPEG, "-y", "-v", "error", "-i", raw, "-lavfi", vf, "-loop", "0", out],
            capture_output=True,
            text=True,
        )
        if proc.returncode != 0:
            # app.py hands the exception text to the client, so include ffmpeg's own
            # message rather than a bare "exit status 1".
            raise RuntimeError(f"ffmpeg palette pass failed: {proc.stderr.strip()[:500]}")
        with open(out, "rb") as f:
            return f.read()
    finally:
        for p in (raw, out):
            if os.path.exists(p):
                os.remove(p)


def _style_mech_ax(ax):
    ax.set_facecolor("#0f172a")
    ax.set_xticks([])
    ax.set_yticks([])
    for spine in ax.spines.values():
        spine.set_color(GRID)


def _setup_mechanism(ax, visual, mech, q, spq):
    """Draw static parts, return an update(i) -> list-of-artists closure.

    `q` and `spq` are the per-frame (already interpolated) actual and setpoint values.
    """
    _style_mech_ax(ax)
    ax.set_aspect("equal")

    if visual == "sidearm":
        ax.set_xlim(-1.3, 1.3)
        ax.set_ylim(-1.3, 1.3)
        ax.axhline(0, color=GRID, lw=1.5)
        # Setpoint shown as a thin dashed "target" pointer, not a second thick bar —
        # otherwise it peeks out behind the actual arm and looks like a rendering glitch.
        (ghost,) = ax.plot([], [], color=AMBER, lw=3, ls="--", alpha=0.8)
        (arm,) = ax.plot([], [], color=BLUE, lw=13, solid_capstyle="round")
        (tip,) = ax.plot([], [], "o", color=BLUE, ms=18)
        ax.annotate("g", xy=(1.05, -0.6), xytext=(1.05, -0.1), color="#ef4444", fontsize=18,
                    ha="center", arrowprops=dict(arrowstyle="->", color="#ef4444", lw=2))

        def upd(i):
            a = q[i]
            g = spq[i]
            ghost.set_data([0, math.cos(g)], [0, math.sin(g)])
            arm.set_data([0, math.cos(a)], [0, math.sin(a)])
            tip.set_data([math.cos(a)], [math.sin(a)])
            return [ghost, arm, tip]

        return upd

    if visual == "rotor":
        ax.set_xlim(-1.3, 1.3)
        ax.set_ylim(-1.3, 1.3)
        ax.add_patch(plt.Circle((0, 0), 1.0, fill=False, color=GRID, lw=2.5))
        (ghost,) = ax.plot([], [], color=AMBER, lw=2.5, ls="--", alpha=0.8)
        (ptr,) = ax.plot([], [], color=BLUE, lw=10, solid_capstyle="round")
        (tip,) = ax.plot([], [], "o", color=BLUE, ms=16)

        def upd(i):
            a = q[i]
            g = spq[i]
            ghost.set_data([0, math.cos(g)], [0, math.sin(g)])
            ptr.set_data([0, math.cos(a)], [0, math.sin(a)])
            tip.set_data([math.cos(a)], [math.sin(a)])
            return [ghost, ptr, tip]

        return upd

    if visual == "wheel":
        ax.set_xlim(-1.3, 1.3)
        ax.set_ylim(-1.3, 1.3)
        ax.add_patch(plt.Circle((0, 0), 1.0, fill=False, color=GRID, lw=5))
        spokes = [ax.plot([], [], color=BLUE, lw=7, solid_capstyle="round")[0] for _ in range(6)]

        def upd(i):
            a = q[i]
            for s, k in zip(spokes, range(6)):
                ang = a + k * math.pi * 2 / 6
                s.set_data([0, math.cos(ang)], [0, math.sin(ang)])
            return spokes

        return upd

    if visual == "elevator":
        travel = max(mech.get("defaultGoal", 1.0) * 1.4, 0.1)
        ax.set_xlim(-1, 1)
        ax.set_ylim(-0.1, travel)
        ax.axvline(0, color=GRID, lw=4)
        ghost = plt.Rectangle((-0.5, 0), 1.0, 0.08, color=AMBER, alpha=0.3)
        car = plt.Rectangle((-0.5, 0), 1.0, 0.1, color=BLUE)
        ax.add_patch(ghost)
        ax.add_patch(car)

        def upd(i):
            car.set_y(q[i])
            ghost.set_y(spq[i])
            return [car, ghost]

        return upd

    if visual == "climber":
        # The robot hangs off the winch line: climbing shortens the line and lifts the
        # body toward the bar. The amber ghost is where it should be; the gap is the
        # steady-state error.
        # Frame it so a completed climb parks the robot just under the bar: the gap
        # left over is the error, and it should read as a gap, not as headroom.
        travel = max(mech.get("defaultGoal", 0.5), 0.1)
        body_h = 0.16
        bar = travel + body_h + 0.05
        ax.set_xlim(-0.6, 0.6)
        ax.set_ylim(-0.08, bar + 0.06)
        ax.axhline(bar, color="#64748b", lw=5)  # the chain
        ghost = plt.Rectangle((-0.22, 0), 0.44, body_h, color=AMBER, alpha=0.3)
        body = plt.Rectangle((-0.22, 0), 0.44, body_h, color=BLUE)
        (line,) = ax.plot([], [], color="#94a3b8", lw=2.5)
        ax.add_patch(ghost)
        ax.add_patch(body)

        def upd(i):
            body.set_y(q[i])
            ghost.set_y(spq[i])
            line.set_data([0, 0], [q[i] + body_h, bar])
            return [body, ghost, line]

        return upd

    # drivetrain
    travel = max(mech.get("defaultGoal", 3.0) * 1.3, 0.5)
    ax.set_xlim(-0.3, travel)
    ax.set_ylim(-1, 1)
    ax.axhline(-0.35, color=GRID, lw=2)
    ghost = plt.Rectangle((0, -0.3), 0.05, 0.6, color=AMBER, alpha=0.5)
    box = plt.Rectangle((0, -0.25), 0.4, 0.5, color=BLUE)
    ax.add_patch(ghost)
    ax.add_patch(box)

    def upd(i):
        box.set_x(q[i] - 0.2)
        ghost.set_x(spq[i])
        return [box, ghost]

    return upd
