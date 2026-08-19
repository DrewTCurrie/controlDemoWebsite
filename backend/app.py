"""Flask app: serves the built React bundle and the recording API.

Stateless. No database, no sessions, no cookies. Every request carries its full
config; the render endpoint streams a file back and keeps nothing.
"""

import os

from flask import Flask, request, send_from_directory, Response, jsonify

from sim.mechanisms import MECHANISMS
from render import render

# In the Docker image the built frontend is copied next to this file at ./static.
STATIC_DIR = os.environ.get(
    "STATIC_DIR", os.path.join(os.path.dirname(os.path.abspath(__file__)), "static")
)

app = Flask(__name__, static_folder=None)

VALID_FORMATS = {"mp4", "gif"}
VALID_RESOLUTIONS = {"1080p", "4k"}
MIME = {"mp4": "video/mp4", "gif": "image/gif"}


@app.get("/api/health")
def health():
    return jsonify(status="ok", mechanisms=list(MECHANISMS.keys()))


@app.post("/api/record")
def record():
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return _bad("Expected a JSON body.")

    key = data.get("mechanismKey")
    if key not in MECHANISMS:
        return _bad(f"Unknown mechanism '{key}'.")
    if not isinstance(data.get("gains"), dict):
        return _bad("Missing 'gains'.")
    if not isinstance(data.get("scenario"), dict):
        return _bad("Missing 'scenario'.")

    fmt = data.get("format", "mp4")
    if fmt not in VALID_FORMATS:
        return _bad(f"Format must be one of {sorted(VALID_FORMATS)}.")

    resolution = data.get("resolution", "4k")
    if resolution not in VALID_RESOLUTIONS:
        return _bad(f"Resolution must be one of {sorted(VALID_RESOLUTIONS)}.")

    try:
        duration = float(data.get("duration", 4.0))
    except (TypeError, ValueError):
        return _bad("'duration' must be a number.")

    # Fill gain defaults defensively so a partial payload still renders.
    gains = {k: float(data["gains"].get(k, 0.0)) for k in ["kP", "kI", "kD", "kS", "kG", "kV", "kA"]}
    cfg = {"mechanismKey": key, "gains": gains, "scenario": data["scenario"]}
    if "disturbance" in data:
        cfg["disturbance"] = data["disturbance"]

    try:
        blob = render(cfg, fmt=fmt, duration=duration, resolution=resolution)
    except Exception as e:  # keep the client informed instead of a bare 500
        return _bad(f"Render failed: {e}", 500)

    return Response(
        blob,
        mimetype=MIME[fmt],
        headers={"Content-Disposition": f'attachment; filename="{key}.{fmt}"'},
    )


def _bad(msg, code=400):
    return Response(msg, status=code, mimetype="text/plain")


# ---- static frontend (production) --------------------------------------------


@app.get("/")
def index():
    return send_from_directory(STATIC_DIR, "index.html")


@app.get("/<path:path>")
def static_proxy(path):
    full = os.path.join(STATIC_DIR, path)
    if os.path.isfile(full):
        return send_from_directory(STATIC_DIR, path)
    # SPA fallback: unknown non-API paths return index.html
    return send_from_directory(STATIC_DIR, "index.html")


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=8000, debug=True)
