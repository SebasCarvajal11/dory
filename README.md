# DORY — Kit de Herramientas para Estudiantes

Escritorio web inspirado en **macOS** con herramientas para estudiantes y creadores, impulsado por un backend en **Rust (Axum + Tokio + FFmpeg)**.

## Aplicaciones

- **Dory Studio** *(activa)* — Editor de video multipista migrado desde Aura Studio (proxy, filmstrips, waveforms, corte de silencios, detección de escenas y ritmo, subtítulos SRT, filtros/LUTs, exportación MP4/HEVC/AV1/ProRes/GIF/Audio/Miniatura con progreso en tiempo real por SSE).
- **Ajustes y Servidor** *(activa)* — Salud del backend Rust, versión de FFmpeg, gestión de caché, archivos subidos, exportaciones y selector de fondos.
- **Notas, Pomodoro, Flashcards, PDF & Apuntes, Calculadora** — Espacios diseñados y listos para implementar sus módulos en Rust.

## Estructura

- `backend/` — Servidor HTTP/SSE en **Rust + Axum** con streaming HTTP Range (`206 Partial Content`) y motor FFmpeg aislado dentro de `DORY_DATA_DIR`.
- `frontend/` — Interfaz **React 19 + TypeScript + Vite + Tailwind CSS v4** con barra de menú, escritorio, ventanas arrastrables, Dock con magnificación y lanzador Spotlight (`Ctrl+K`).
- `Dockerfile` / `docker-compose.yml` — Despliegue autocontenido en puerto `8088` con FFmpeg y fuentes del sistema.

## Desarrollo local

```powershell
# Backend Rust
cd backend
cargo run

# Frontend (en otra terminal)
cd frontend
pnpm install
pnpm dev
```

## Despliegue con Docker

```bash
docker compose up -d --build
```
