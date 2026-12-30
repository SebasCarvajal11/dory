# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users
Students and young creators editing class presentations, Reels, TikToks, Shorts, explainers, and quick clips on mobile phones (one-handed portrait and landscape), tablets, and desktop browsers without installing heavy desktop NLE software.

## Product Purpose
DORY gives students a fast, browser-based multitrack video editor backed by a lightweight Rust (Axum) server and local-first browser storage, making quick cuts, accurate Spanish subtitles, silence removal, voiceovers, color adjustments, and size-capped exports effortless from any device. Success means a student can import, edit, subtitle, and export cleanly on a phone or laptop without lag, data loss, or confusing technical jargon.

## Positioning
A single self-hosted student video toolkit combining a native-feeling mobile/desktop multitrack editor with local-first playback (OPFS/IndexedDB copies + smart preview proxies + media relinking), Whisper `large-v3-turbo` Spanish subtitles, silence AutoCut, ONNX background removal, and Rust/FFmpeg exports—isolated per browser session without requiring user accounts or cloud lock-in.

## Operating Context
- Mixed day/night usage across phones, tablets, and laptops; video editing demands a deep neutral dark studio canvas so footage colors stay accurate and controls recede behind the frame.
- Deployed as a Docker container behind Nginx on an ARM64 OCI instance (`http://155.248.207.47/dory/`). Currently served over plain HTTP until a custom domain is added; HTTPS-only browser APIs (OPFS, mobile `getUserMedia` voiceover, full Service Worker, `Secure` cookies) are explicitly deferred until then.
- Surface mode: **Operate** — scanability, precision, tactile clarity, and calm one-tap recovery outrank decorative flourishes.

## Capabilities and Constraints
- **Core features (strictly real):** multitrack timeline (video, overlay, image, audio, text, subtitles) with filmstrips/waveforms, ripple and linked modes, undo/redo, keyframes, speed ramps; Whisper auto-subtitles with real-phase progress, inline editing, karaoke timings, SRT/TXT import/export, filler removal; silence AutoCut and hook detection; color grading (per-clip/project), `.cube` LUTs, auto-enhance, crop/rotate/flip, masks, chroma key, privacy blur regions, ONNX background removal; voiceover recording, SFX, beat detection, audio EQ/effects, loudness normalization; slideshow builder, thumbnail frame picker, chapters; exports for Original, 9:16 Social, WhatsApp size cap (10/16/20 MB two-pass), Batch, GIF, and Audio-only.
- **Technical constraints:** Rust (Axum) backend only; `pnpm` package manager (never `npm`); session-isolated storage with 7-day sliding cookie; no permanent server storage of large user videos beyond session TTL and quota.
- **Terminology:** Plain Spanish throughout the UI. Controls name their real action (`Exportar`, `Nuevo video`, `Reconectar`), never raw internal enum values (`ORIGINAL`).
- **Explicitly deferred:** HTTPS / custom domain configuration.

## Brand Commitments
- **Name:** DORY (editor surface: `DORY STUDIO`).
- **Logo:** Unified `DoryMark` geometric stylized fish emblem paired with clean `DORY` wordmark; no legacy `Aura` marks.
- **Voice:** Direct, friendly, reassuring Spanish; concise labels and actionable recovery copy.
- **Visual anchor (confirmed by user):** Refined dark studio across the entire app with DORY Cobalt Blue (`#2563eb` / `#7cb3ff`) and warm Playhead Coral (`#ff4d2e`).

## Evidence on Hand
- Live codebase at `D:\dory` (`frontend/` React/Vite + `backend/` Rust/Axum).
- Real visual captures from mobile Safari provided by the user during review (showing Home reference, dark editor mobile view, and media sheet).
- Verified assets: `frontend/public/icon.svg`, `frontend/public/manifest.webmanifest`, `frontend/src/components/desktop/DoryMark.tsx`, `frontend/src/index.css`.
- Absences not to fabricate: no customer testimonials, no public pricing tiers, no marketing benchmarks, no automated Safari/iOS visual screenshots from this Windows host (no `DevToolsActivePort`).

## Product Principles
- **Clarity before density:** surface only real DORY features with obvious hierarchy; hide advanced encoding/audio parameters behind progressive disclosure.
- **One mark, one language:** keep brand identity, icons, terminology, and dark studio surfaces consistent from Home Hub to the deepest modal.
- **Calm recovery under failure:** unavailable media, slow uploads, or long AI jobs show clear progress, preserve edits, and offer one-tap recovery (`Reconectar`, `Cancelar`) instead of harsh alarms.
- **Mobile thumb-first, desktop precise:** generous touch targets and bottom-dock ergonomics on phones alongside keyboard shortcuts and fine sliders on desktop.
- **Truthful feedback:** report real phases, real percentages, and real limitations rather than optimistic stubs or synthetic placeholders.

## Accessibility & Inclusion
- Target WCAG AA contrast (`>= 4.5:1`) for body, placeholder, muted, and active accent text on dark studio surfaces.
- Prevent iOS Safari input auto-zoom (`font-size >= 16px` on `< 768px`).
- Respect `prefers-reduced-motion`, preserve visible `:focus-visible` rings, logical keyboard navigation, ARIA roles/labels, and `tabular-nums` for timecodes and metrics.
