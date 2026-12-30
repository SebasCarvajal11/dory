---
name: DORY Studio
description: Refined dark student video editor built for phones, tablets, and desktop browsers.
colors:
  cobalt-signal: "#2563eb"
  cobalt-hover: "#3b82f6"
  cobalt-text: "#7cb3ff"
  playhead-coral: "#ff4d2e"
  studio-recess: "oklch(0.118 0.008 260)"
  studio-bg: "oklch(0.148 0.009 260)"
  studio-panel: "oklch(0.178 0.010 260)"
  studio-elevated: "oklch(0.214 0.011 260)"
  studio-hover: "oklch(0.252 0.012 260)"
  text-primary: "oklch(0.976 0.004 260)"
  text-secondary: "oklch(0.820 0.009 260)"
  text-muted: "oklch(0.700 0.011 260)"
  status-danger: "#f87171"
  status-danger-fill: "#c82828"
  status-success: "#34d399"
  status-warning: "#fbbf24"
  track-video: "#3b82f6"
  track-overlay: "#6366f1"
  track-text: "#f59e0b"
  track-sub: "#a855f7"
  track-audio: "#10b981"
typography:
  headline:
    fontFamily: "Plus Jakarta Sans Variable, -apple-system, BlinkMacSystemFont, system-ui, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 600
    lineHeight: 1.25
    letterSpacing: "-0.025em"
  title:
    fontFamily: "Plus Jakarta Sans Variable, -apple-system, BlinkMacSystemFont, system-ui, sans-serif"
    fontSize: "0.96875rem"
    fontWeight: 600
    lineHeight: 1.3
    letterSpacing: "-0.015em"
  body:
    fontFamily: "Plus Jakarta Sans Variable, -apple-system, BlinkMacSystemFont, system-ui, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 500
    lineHeight: 1.45
    letterSpacing: "-0.011em"
  label:
    fontFamily: "Plus Jakarta Sans Variable, -apple-system, BlinkMacSystemFont, system-ui, sans-serif"
    fontSize: "0.71875rem"
    fontWeight: 500
    lineHeight: 1.2
    letterSpacing: "0em"
  mono-data:
    fontFamily: "JetBrains Mono Variable, SF Mono, ui-monospace, monospace"
    fontSize: "0.71875rem"
    fontWeight: 500
    lineHeight: 1.2
    letterSpacing: "0em"
    fontFeature: "tnum"
rounded:
  xs: "6px"
  sm: "7px"
  md: "9px"
  lg: "12px"
  xl: "14px"
  sheet: "18px"
  pill: "999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "24px"
components:
  button-accent:
    backgroundColor: "{colors.cobalt-signal}"
    textColor: "#ffffff"
    rounded: "{rounded.md}"
    padding: "8px 14px"
  button-accent-hover:
    backgroundColor: "{colors.cobalt-hover}"
  button-secondary:
    backgroundColor: "{colors.studio-elevated}"
    textColor: "{colors.text-primary}"
    rounded: "{rounded.md}"
    padding: "6px 12px"
  button-secondary-hover:
    backgroundColor: "{colors.studio-hover}"
  button-primary:
    backgroundColor: "{colors.text-primary}"
    textColor: "{colors.studio-recess}"
    rounded: "{rounded.md}"
    padding: "8px 14px"
  card-studio:
    backgroundColor: "{colors.studio-panel}"
    textColor: "{colors.text-primary}"
    rounded: "{rounded.lg}"
    padding: "16px"
  dock-item-active:
    backgroundColor: "color-mix(in srgb, #2563eb 18%, transparent)"
    textColor: "{colors.cobalt-text}"
    rounded: "{rounded.lg}"
    padding: "6px 10px"
  modal-panel:
    backgroundColor: "{colors.studio-panel}"
    textColor: "{colors.text-primary}"
    rounded: "{rounded.sheet}"
    padding: "20px"
  toast-surface:
    backgroundColor: "{colors.studio-elevated}"
    textColor: "{colors.text-primary}"
    rounded: "{rounded.md}"
    padding: "10px 14px"
---

# Design System: DORY Studio

## Overview
**Creative North Star: "The Pocket Grading Suite"**

DORY Studio is a quiet, precision-first dark room engineered so student footage remains the brightest, truest surface on screen. Every surface recedes through disciplined neutral obsidian steps (`oklch` hue `260`) separated by whisper hairlines and subtle top specular edges rather than loud borders or decorative glows.

On phones, the chrome borrows the immediate thumb clarity of modern mobile editors—clean hero action, calm 4×2 tool grid, tactile bottom dock with top active indicator, and compact bottom sheets—without importing rainbow icon noise or fake features.

**Key Characteristics:**
- Neutral dark obsidian canvas (`oklch` hue `260`) keeping video color judgment accurate day or night.
- Single unified `DoryMark` emblem paired with `DORY` / `STUDIO` typography across Hub, Editor, Favicon, and PWA.
- DORY Cobalt Signal for interactive focus and primary actions; Playhead Coral strictly for live time/recording markers.
- Tabular monospace numerals (`JetBrains Mono Variable`) for timecodes, storage sizes, zoom percentages, and progress.
- Calm, neutral unavailable-media and empty states with a single clear recovery action.

## Colors
Restrained monochrome dark-room foundations accented by cobalt blue for control, coral strictly for live temporal focus, and five low-saturation track colors inside the timeline.

### Primary
- **Cobalt Signal** (`#2563eb`): Primary CTA fills (`Exportar`, `Nuevo video`, active switches, upload progress bar).
- **Cobalt Hover** (`#3b82f6`): Hover/focus state for cobalt fills and active top dock indicator bar.
- **Cobalt Text** (`#7cb3ff`): Accessible accent ink on dark panels (~7.4:1 contrast); always used instead of raw `#2563eb` for icons, links, and active tab labels.

### Secondary
- **Playhead Coral** (`#ff4d2e`): Strictly reserved for the timeline playhead needle, live voiceover recording dot, and temporal markers.

### Neutral
- **Studio Recess** (`oklch(0.118 0.008 260)`): Preview stage backdrop and deepest well.
- **Studio Bg** (`oklch(0.148 0.009 260)`): App canvas, Home Hub ground, inputs, and inset cards.
- **Studio Panel** (`oklch(0.178 0.010 260)`): Header bars, side panels, sheets, modals, and bottom navigation bars.
- **Studio Elevated** (`oklch(0.214 0.011 260)`): Tool tiles, popovers, active tab pills, and floating toasts.
- **Studio Hover** (`oklch(0.252 0.012 260)`): Hover and pressed interactive states.
- **Text Primary / Secondary / Muted** (`oklch(0.976)` / `0.820` / `0.700`): Primary copy, secondary labels, and metadata keeping WCAG AA contrast (`>= 4.5:1`) on panel and elevated grounds.

### Named Rules
**The Accessible Ink Rule.** On dark studio panels, accent-colored text and icons always use Cobalt Text (`#7cb3ff`), never Cobalt Signal (`#2563eb`).

**The Coral Scarcity Rule.** Playhead Coral (`#ff4d2e`) marks live position or live recording only—never generic buttons, tags, or decorative accents.

## Typography
**UI & Display:** `Plus Jakarta Sans Variable` (`-apple-system, BlinkMacSystemFont, system-ui, sans-serif`) for warm, crisp legibility at compact mobile sizes. **Data & Timecodes:** `JetBrains Mono Variable` (`ui-monospace, monospace`) with `font-variant-numeric: tabular-nums` so counters never jitter during playback.

### Hierarchy
- **Headline** (600, 18px, -0.025em): Home Hub section headings (`Proyectos`), empty-canvas title.
- **Title** (600, 15.5px, -0.015em): Modal titles, mobile project name, hero card label.
- **Body** (500, 13px, -0.011em): Controls, cards, descriptions, rows.
- **Label** (500, 11.5px, 0em): Tool grid names, tabs, compact dock labels (minimum 11px).
- **Mono Data** (500, 11.5px, tabular): Timecodes, file sizes, FPS, percentages, and keyboard shortcuts.

## Layout
- Mobile-first full-viewport shell (`100dvh`, `overflow: hidden`, `overscroll-behavior: none`) respecting `env(safe-area-inset-*)` on all edges.
- Home Hub centers inside `max-w-[920px]` with `16px`/`24px` horizontal gutters and bottom clearance for the `60px` navigation bar.
- Editor switches cleanly across phone (`< 768px` stacked preview + transport + timeline + bottom dock + sheets), tablet (`drawer` panels), and desktop (resizable left panel, canvas, inspector, multitrack timeline).

## Elevation & Depth
Elevation uses tonal stepping plus a top hairline sheen (`inset 0 1px 0 oklch(1 0 0 / 0.09)`) and real offset dark shadows—never zero-offset colored halos.

- **Card Shadow (`--shadow-card`):** `inset 0 1px 0 oklch(1 0 0 / 0.09), 0 1px 2px oklch(0 0 0 / 0.36)` for cards, tiles, and transport bar.
- **Float Shadow (`--shadow-float`):** `inset 0 1px 0 oklch(1 0 0 / 0.09), 0 26px 68px -16px oklch(0 0 0 / 0.78), 0 0 0 1px var(--studio-border-strong)` for modals, menus, popovers, and toasts.

## Shapes
Clean rounded technical geometry: `6px–7px` on timeline clips and compact controls, `9px` on buttons and form cards, `12px–14px` on panels and Home Hub tiles, `18px` top corners on mobile sheets/dialogs, and full pills (`999px`) on mobile Export CTAs, status badges, and toggles.

## Components
- **Buttons (`button-accent`, `button-secondary`, `button-primary`):** Clear action copy (`Exportar`, `Reconectar`), crisp hover shift, subtle `scale(0.98)` press, disabled at `38%` opacity.
- **Home Hub Tiles & Hero Bento:** Cobalt primary card (`Nuevo video`), calm dark secondary (`Presentación`), tight right stack (`Grabar voz` with live coral dot, `Exportados` with counter badge), and monochrome 4×2 quick-tool grid.
- **Mobile Chrome & Bottom Dock:** `46px` top bar with back arrow, editable project name, and rounded-full `Exportar` button; `58px+` bottom dock with `2px` cobalt top active bar and crisp `11px` labels; swipe-dismissible bottom sheets preserving preview visibility above.
- **Transport Bar:** Tactile circular/rounded high-contrast Play button, tabular timecode, quality/aspect pills, safe-zone/guide toggles, and mute control.
- **Timeline Clips:** Semantic track fill, filmstrip/waveform backdrop, specular top sheen, readable `#0b0d12` label pill, and adaptive touch trim handles.
- **Dialogs & Settings:** Single header per modal (`SystemApp` runs `embedded` inside `App.tsx`), consistent `--studio-panel` / `--studio-border-strong` chrome, safe-area padding, and inline two-step destructive confirms.

## Do's and Don'ts
### Do:
- **Do** use `Cobalt Text` (`#7cb3ff`) for text and icons on dark surfaces so contrast stays above 4.5:1.
- **Do** keep all mobile form inputs at `>= 16px` (`< 768px`) to prevent iOS Safari auto-zoom.
- **Do** label every control with its real user action in plain Spanish (`Exportar`, `Reconectar`, `Crear video`).
- **Do** reuse `DoryMark` and `--studio-*` semantic tokens across every surface and modal.
- **Do** format timecodes, sizes, zoom ratios, and progress percentages with `JetBrains Mono Variable` and `tabular-nums`.

### Don't:
- **Don't** use raw `#2563eb` (`text-[var(--accent)]`) or low-alpha `text-white/40–50` on dark backgrounds.
- **Don't** reintroduce legacy `AuraMark` emblems, `#111622` hardcoded panes, or raw enum labels like `ORIGINAL` in primary buttons.
- **Don't** stack duplicate modal headers or nest dark boxes inside primary cobalt cards.
- **Don't** decorate quick-tool grids with rainbow icon colors that compete with footage and selection states.
- **Don't** use harsh red full-bleed panels for missing session media; use calm neutral framing with a clear `Reconectar` action.
