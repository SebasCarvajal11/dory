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

<!-- impeccable:design-map -->
Name: DORY Studio
Colors: primary: cobalt-signal #2563eb; secondary: playhead-coral #ff4d2e; neutral: studio-recess oklch(0.118 0.008 260); primary: cobalt-hover #3b82f6; primary: cobalt-text #7cb3ff (+7 more in the sidecar)
Fonts: Plus Jakarta Sans Variable (headline, title, body, label); JetBrains Mono Variable (mono-data)
Type sizes: headline 1.125rem, title 0.96875rem, body 0.8125rem, label 0.71875rem, mono-data 0.71875rem
Spacing: xs 4px, sm 8px, md 12px, lg 16px, xl 24px
Radius: xs 6px, sm 7px, md 9px, lg 12px, xl 14px, sheet 18px, pill 999px
North Star: "The Pocket Grading Suite"
Rules:
- The Accessible Ink Rule. On dark studio panels, accent-colored text and icons always use Cobalt Text (`#7cb3ff`), never Cobalt Signal (`#2563eb`).
- The Coral Scarcity Rule. Playhead Coral (`#ff4d2e`) marks live position or live recording only—never generic buttons, tags, or decorative accents.
Elevation:
- Card Shadow (`--shadow-card`): inset 0 1px 0 oklch(1 0 0 / 0.09), 0 1px 2px oklch(0 0 0 / 0.36)
- Float Shadow (`--shadow-float`): inset 0 1px 0 oklch(1 0 0 / 0.09), 0 26px 68px -16px oklch(0 0 0 / 0.78), 0 0 0 1px var(--studio-border-strong)
Don't:
- Don't use raw `#2563eb` (`text-[var(--accent)]`) or low-alpha `text-white/40–50` on dark backgrounds.
- Don't reintroduce legacy `AuraMark` emblems, `#111622` hardcoded panes, or raw enum labels like `ORIGINAL` in primary buttons.
- Don't stack duplicate modal headers or nest dark boxes inside primary cobalt cards.
- Don't decorate quick-tool grids with rainbow icon colors that compete with footage and selection states.
- Don't use harsh red full-bleed panels for missing session media; use calm neutral framing with a clear `Reconectar` action.
Do:
- Do use `Cobalt Text` (`#7cb3ff`) for text and icons on dark surfaces so contrast stays above 4.5:1.
- Do keep all mobile form inputs at `>= 16px` (`< 768px`) to prevent iOS Safari auto-zoom.
- Do label every control with its real user action in plain Spanish (`Exportar`, `Reconectar`, `Crear video`).
- Do reuse `DoryMark` and `--studio-*` semantic tokens across every surface and modal.
- Do format timecodes, sizes, zoom ratios, and progress percentages with `JetBrains Mono Variable` and `tabular-nums`.
Components (7): Transport Bar, Timeline Clips, Dialogs & Settings, Accent Button, Secondary Button, Studio Card, Unavailable Media Card
Full: .impeccable/design-full.md (read a section when you need its detail)
