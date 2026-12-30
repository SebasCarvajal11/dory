# ── Stage 1: Build React/Vite frontend ──────────────────────────────────────
FROM node:22-slim AS frontend-builder
RUN corepack enable && corepack prepare pnpm@11.1.1 --activate
WORKDIR /app/frontend
COPY frontend/package.json frontend/pnpm-lock.yaml frontend/pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY frontend/ ./
RUN pnpm build

# ── Stage 2: Build Rust Axum backend ────────────────────────────────────────
FROM rust:slim-bookworm AS backend-builder
RUN apt-get update && apt-get install -y --no-install-recommends \
    pkg-config ca-certificates \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app/backend
COPY backend/Cargo.toml backend/Cargo.lock ./
COPY backend/src ./src
RUN cargo build --release --locked

# ── Stage 3: Minimal runtime image with FFmpeg, fonts & AI engines ──────────
FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg fontconfig fonts-dejavu-core fonts-liberation2 fonts-noto-core \
    fonts-noto-color-emoji python3 python3-venv libglib2.0-0 libgomp1 \
    ca-certificates curl tini \
  && rm -rf /var/lib/apt/lists/* \
  && fc-cache -fv

# Isolated Python AI runtime: Whisper (subtitles), OpenCV 4.x (reframe + Haar cascades),
# ONNX U2Net (bg remove), Pillow (emojis). Full transitive lockfile keeps ARM64 builds
# reproducible and prevents OpenCV 5.x from dropping cv2.CascadeClassifier / Haar XML files.
COPY requirements.lock /tmp/requirements.lock
RUN python3 -m venv /opt/venv \
  && /opt/venv/bin/pip install --no-cache-dir pip==26.3.1 \
  && /opt/venv/bin/pip install --no-cache-dir --no-deps -r /tmp/requirements.lock \
  && rm -f /tmp/requirements.lock \
  && /opt/venv/bin/python -c "import os, cv2, numpy, PIL, onnxruntime, faster_whisper; hc = cv2.data.haarcascades; assert hasattr(cv2, 'CascadeClassifier'); assert all(os.path.isfile(os.path.join(hc, n)) and not cv2.CascadeClassifier(os.path.join(hc, n)).empty() for n in ('haarcascade_frontalface_default.xml', 'haarcascade_profileface.xml'))"

# Pre-download lightweight U2Netp ONNX model (~4.5 MB) for instant background removal
# and Kim_Vocal_2.onnx (~64 MB) for CapCut-grade vocal separation before Whisper subtitles.
# Verify exact SHA-256 digests so tampered or truncated downloads fail the build immediately.
RUN mkdir -p /opt/models \
  && curl -fsSL --retry 3 --retry-delay 2 -o /opt/models/u2netp.onnx \
     "https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2netp.onnx" \
  && curl -fsSL -L --retry 3 --retry-delay 2 -o /opt/models/Kim_Vocal_2.onnx \
     "https://huggingface.co/Blane187/all_public_uvr_models/resolve/main/Kim_Vocal_2.onnx" \
  && printf '%s  %s\n' \
     "309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8" "/opt/models/u2netp.onnx" \
     "ce74ef3b6a6024ce44211a07be9cf8bc6d87728cc852a68ab34eb8e58cde9c8b" "/opt/models/Kim_Vocal_2.onnx" \
     | sha256sum -c -

RUN useradd -r -u 10001 -m -d /home/dory -s /usr/sbin/nologin dory

WORKDIR /app
COPY --from=backend-builder /app/backend/target/release/dory-backend /usr/local/bin/dory-backend
COPY --from=frontend-builder /app/frontend/dist /app/static

RUN mkdir -p /data/sessions /data/cache/whisper \
  && chown -R dory:dory /data

ENV DORY_PORT=8088 \
    DORY_DATA_DIR=/data \
    DORY_STATIC_DIR=/app/static \
    DORY_PYTHON_BIN=/opt/venv/bin/python \
    DORY_BG_MODEL_PATH=/opt/models/u2netp.onnx \
    DORY_VOCAL_MODEL_PATH=/opt/models/Kim_Vocal_2.onnx \
    DORY_WHISPER_CACHE=/data/cache/whisper \
    HOME=/home/dory \
    RUST_LOG=dory_backend=info,tower_http=info

USER dory

EXPOSE 8088

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD curl -fsS http://127.0.0.1:8088/api/health || exit 1

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["/usr/local/bin/dory-backend"]
