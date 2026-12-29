# ── Stage 1: Build React/Vite frontend ──────────────────────────────────────
FROM node:22-slim AS frontend-builder
RUN corepack enable && corepack prepare pnpm@10 --activate
WORKDIR /app/frontend
COPY frontend/package.json frontend/pnpm-lock.yaml* frontend/pnpm-workspace.yaml ./
RUN pnpm install --no-frozen-lockfile
COPY frontend/ ./
RUN pnpm build

# ── Stage 2: Build Rust Axum backend ────────────────────────────────────────
FROM rust:1.86-slim-bookworm AS backend-builder
RUN apt-get update && apt-get install -y --no-install-recommends \
    pkg-config ca-certificates \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app/backend
COPY backend/Cargo.toml backend/Cargo.lock* ./
COPY backend/src ./src
RUN cargo build --release --locked 2>/dev/null || cargo build --release

# ── Stage 3: Minimal runtime image with FFmpeg & fonts ──────────────────────
FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg fontconfig fonts-dejavu-core fonts-liberation2 fonts-noto-core \
    ca-certificates curl tini \
  && rm -rf /var/lib/apt/lists/* \
  && fc-cache -fv

WORKDIR /app
COPY --from=backend-builder /app/backend/target/release/dory-backend /usr/local/bin/dory-backend
COPY --from=frontend-builder /app/frontend/dist /app/static

RUN mkdir -p /data/uploads /data/exports /data/cache /data/projects

ENV DORY_PORT=8088 \
    DORY_DATA_DIR=/data \
    DORY_STATIC_DIR=/app/static \
    RUST_LOG=dory_backend=info,tower_http=info

EXPOSE 8088

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD curl -fsS http://127.0.0.1:8088/api/health || exit 1

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["/usr/local/bin/dory-backend"]
