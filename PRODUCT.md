# DORY — Product Context

## What It Is
DORY is a fast, local-first student video editing toolkit (Rust/Axum backend + React/Vite frontend) built to run smoothly on mobile phones, tablets, and desktop browsers without installing heavy NLE software.

## Audience & Use Scene
- **Primary users:** Students and young creators editing class presentations, Reels/TikToks/Shorts, quick explainers, and social clips on phones (one-handed portrait/landscape) and laptops.
- **Lighting & environment:** Mixed day/night usage; editing video requires a **deep neutral dark studio canvas** so footage colors stay accurate and controls recede behind the frame.
- **Surface mode:** **Operate** — scanability, precision, tactile clarity, and fast one-tap recovery outrank decorative flourishes.

## Core Capabilities (strictly real features)
- Multitrack timeline editing (video, overlays, images, audio, text, subtitles) with filmstrips, waveforms, ripple/linked modes, undo/redo, keyframes, and speed ramps.
- Auto-subtitles with Whisper (`large-v3-turbo`), inline script editing, karaoke word timing, SRT/TXT import & export, and filler removal.
- Smart silence removal (AutoCut) and hook detection.
- Color grading (per-clip and project), `.cube` LUTs, auto-enhance, vignette, crop/rotate/flip, masks, chroma key, privacy blur regions, and background removal (ONNX).
- Voiceover recording, SFX library, beat detection, audio EQ/effects, and loudness normalization.
- Slideshow builder, thumbnail frame picker, chapter markers, and presets export (Original, 9:16 Social, WhatsApp size cap, Batch, GIF, Audio-only).
- Session-isolated storage, OPFS/IndexedDB local-first copies, draft recovery, and smart media relinking.

## Brand Principles
- **One mark:** Always use the unified `DoryMark` emblem (no legacy "Aura" marks).
- **Plain Spanish copy:** Every control names its action clearly (e.g., `Exportar`, never raw enum values like `ORIGINAL`).
- **Calm under pressure:** Unavailable media, slow uploads, and AI processing show clear status and one-tap recovery instead of harsh red alarms.
