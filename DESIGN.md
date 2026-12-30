# DORY — Design System

## Visual Direction
**Refined Dark Studio** — deep neutral obsidian/graphite surfaces (`oklch` hue `260`) engineered for accurate video preview, generous contrast, and effortless mobile thumb reach. Restraint over decoration: crisp hairlines, specular top edges, subtle offset shadows, and zero rainbow icon clutter.

## Brand Identity
- **Mark:** `DoryMark` — single geometric stylized fish silhouette paired with clean `DORY` wordmark (`DORY · STUDIO` inside the editor header).
- **Primary Signal:** DORY Cobalt (`--accent: #2563eb`, `--accent-hover: #3b82f6`, `--accent-text: #60a5fa`).
- **Secondary Warm Signal:** Playhead Coral (`--studio-playhead: #ff4d2e`) reserved strictly for the timeline playhead, active recording dot, and live frame markers.
- **No legacy brand marks:** `AuraMark` delegates/renders the unified `DoryMark` emblem so Hub, Editor, Favicon, and PWA share one identity.

## Surface Elevation Scale
| Token | Value | Role |
|---|---|---|
| `--studio-recess` | `oklch(0.118 0.008 260)` | Preview stage backdrop & deepest well |
| `--studio-bg` | `oklch(0.148 0.009 260)` | App canvas, Hub background, inputs |
| `--studio-panel` | `oklch(0.178 0.010 260)` | Chrome bars, side panels, sheets, modals |
| `--studio-elevated` | `oklch(0.214 0.011 260)` | Tool tiles, cards, popovers, active tab pills |
| `--studio-hover` | `oklch(0.252 0.012 260)` | Hover / pressed control states |

## Borders, Shadows & Hairlines
- `--studio-border`: `oklch(1 0 0 / 0.085)`
- `--studio-border-strong`: `oklch(1 0 0 / 0.155)`
- `--specular-top`: `inset 0 1px 0 oklch(1 0 0 / 0.09)`
- `--shadow-card`: specular top + `0 1px 2px oklch(0 0 0 / 0.34)`
- `--shadow-float`: specular top + `0 24px 64px -16px oklch(0 0 0 / 0.78), 0 0 0 1px var(--studio-border-strong)`
- Zero-offset colored halos are prohibited; elevation uses real offset + soft blur.

## Text & Contrast Floor (WCAG AA ≥ 4.5:1)
- `--studio-text`: `oklch(0.975 0.004 260)` (~16:1 on panel)
- `--studio-text-secondary`: `oklch(0.815 0.009 260)` (~10:1 on panel)
- `--studio-text-muted`: `oklch(0.695 0.011 260)` (~6.3:1 on panel, ≥ 4.8:1 on elevated)

## Typography
- **UI & Display:** `Plus Jakarta Sans Variable` (tracking `-0.012em` default, `-0.025em` headings).
- **Timecodes, specs & counters:** `JetBrains Mono Variable` with `font-variant-numeric: tabular-nums`.
- **iOS zoom guard:** all form inputs stay `>= 16px` on `< 768px`.

## Track Semantic Palette
- Video: `#3b82f6` (`--studio-video`)
- Overlay / Image: `#6366f1` (`--studio-overlay`)
- Text: `#f59e0b` (`--studio-text-track`)
- Subtitles: `#a855f7` (`--studio-sub`)
- Audio: `#10b981` (`--studio-audio`)

## Interaction & Touch Floor
- Mobile interactive targets ≥ `40–44px` height; bottom dock uses active pill + crisp top accent line.
- Sheet grabbers stay subtle (`36×4px`), `max-h` preserves preview visibility.
- `prefers-reduced-motion` softens all animations to opacity/color crossfades.
- All scrollbars, focus rings, carets, and text selections theme from DORY tokens.

## Component Rules
- Primary action buttons name the real action (`Exportar`, `Nuevo video`, `Reconectar`).
- Never nest duplicate modal headers (`Dialog` title vs `SystemApp` header).
- Empty & unavailable media states use calm neutral studio framing with one clear CTA.
