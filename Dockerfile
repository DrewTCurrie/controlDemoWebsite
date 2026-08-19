# ---- Stage 1: build the React frontend ----
FROM node:22-slim AS frontend
WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# ---- Stage 2: Python runtime serving the app ----
FROM python:3.12-slim AS runtime
WORKDIR /app/backend

# libgomp1 is needed by numpy's bundled OpenBLAS on slim images.
RUN apt-get update \
    && apt-get install -y --no-install-recommends libgomp1 \
    && rm -rf /var/lib/apt/lists/*

COPY backend/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY backend/ ./
# Built frontend goes where Flask serves static files from (STATIC_DIR default).
COPY --from=frontend /app/frontend/dist ./static

ENV PYTHONUNBUFFERED=1
EXPOSE 8000

# 2 workers x 2 threads; long timeout so a heavy 4K render never gets killed mid-encode.
CMD ["gunicorn", "-w", "2", "-k", "gthread", "--threads", "2", "-t", "600", "-b", "0.0.0.0:8000", "app:app"]
