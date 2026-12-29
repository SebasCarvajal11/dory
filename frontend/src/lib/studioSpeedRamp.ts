import { makeClipId, type StudioClip } from "../types/studio";
import { sliceKeyframes } from "./studioKeyframes";

export type SpeedRampId = "hero" | "bullet" | "jump" | "flash";

export interface SpeedRampPreset {
  id: SpeedRampId;
  label: string;
  desc: string;
  svgPath: string;
  flashPeak?: boolean;
  steps: { frac: number; speed: number }[];
}

export const SPEED_RAMP_PRESETS: SpeedRampPreset[] = [
  {
    id: "hero",
    label: "Épico",
    desc: "Rápido → lento → rápido",
    svgPath: "M2 6 L12 6 Q18 6 20 18 L28 18 Q30 6 36 6 L46 6",
    steps: [
      { frac: 0.14, speed: 1.65 },
      { frac: 0.14, speed: 1.25 },
      { frac: 0.14, speed: 0.78 },
      { frac: 0.16, speed: 0.55 },
      { frac: 0.14, speed: 0.78 },
      { frac: 0.14, speed: 1.25 },
      { frac: 0.14, speed: 1.65 },
    ],
  },
  {
    id: "bullet",
    label: "Cámara lenta",
    desc: "Normal → lento → normal",
    svgPath: "M2 12 L10 12 Q16 12 18 20 L30 20 Q32 12 38 12 L46 12",
    steps: [
      { frac: 0.18, speed: 1.0 },
      { frac: 0.14, speed: 0.74 },
      { frac: 0.36, speed: 0.5 },
      { frac: 0.14, speed: 0.74 },
      { frac: 0.18, speed: 1.0 },
    ],
  },
  {
    id: "jump",
    label: "Entrada rápida",
    desc: "Acelerado → normal",
    svgPath: "M2 4 L22 4 Q28 4 30 13 L46 13",
    steps: [
      { frac: 0.25, speed: 2.0 },
      { frac: 0.20, speed: 1.65 },
      { frac: 0.18, speed: 1.3 },
      { frac: 0.37, speed: 1.0 },
    ],
  },
  {
    id: "flash",
    label: "Impacto",
    desc: "Rápido → pausa + zoom",
    svgPath: "M2 5 L12 5 L16 19 L32 19 L36 5 L46 5",
    flashPeak: true,
    steps: [
      { frac: 0.16, speed: 1.8 },
      { frac: 0.12, speed: 1.2 },
      { frac: 0.12, speed: 0.76 },
      { frac: 0.20, speed: 0.6 },
      { frac: 0.12, speed: 0.76 },
      { frac: 0.12, speed: 1.2 },
      { frac: 0.16, speed: 1.8 },
    ],
  },
];

export function buildSpeedRampClips(source: StudioClip, presetId: SpeedRampId): StudioClip[] {
  const preset = SPEED_RAMP_PRESETS.find((p) => p.id === presetId);
  if (!preset || (source.kind !== "video" && source.kind !== "audio")) return [source];

  const baseSpeed = Math.max(0.5, source.speed || 1);
  const totalSrc = source.duration * baseSpeed;
  const minTotalSrc = Math.max(
    0.9,
    ...preset.steps.map((s) => (0.25 * s.speed) / Math.max(0.05, s.frac))
  );
  if (totalSrc < minTotalSrc) return [source];

  const peakIdx = Math.floor(preset.steps.length / 2);
  let srcCursor = source.reversed ? source.sourceStart + totalSrc : source.sourceStart;
  let origElapsedSrc = 0;
  let tlCursor = source.timelineStart;
  const out: StudioClip[] = [];

  for (let i = 0; i < preset.steps.length; i++) {
    const step = preset.steps[i];
    const isLast = i === preset.steps.length - 1;
    const srcSpan = isLast
      ? source.reversed
        ? srcCursor - source.sourceStart
        : source.sourceStart + totalSrc - srcCursor
      : totalSrc * step.frac;
    const segSourceStart = source.reversed
      ? Math.max(source.sourceStart, srcCursor - srcSpan)
      : srcCursor;
    const dur = Number(Math.max(0.25, srcSpan / step.speed).toFixed(3));
    // Track original timeline progress in source units so reversed clips don't drift with variable speed
    const localStartOrig = origElapsedSrc / baseSpeed;
    const localEndOrig = (origElapsedSrc + srcSpan) / baseSpeed;
    const rawSliced = sliceKeyframes(source, localStartOrig, localEndOrig);
    const ratio = dur / Math.max(0.001, localEndOrig - localStartOrig);
    const remappedKfs = rawSliced?.map((k) => ({
      ...k,
      time: Math.max(0, Math.min(dur, Number((k.time * ratio).toFixed(3)))),
    }));

    const isFlashMid = Boolean(preset.flashPeak && source.kind === "video" && i === peakIdx);
    const hasUserScale = Boolean(remappedKfs?.some((k) => k.prop === "scale"));
    const hasUserOpacity = Boolean(remappedKfs?.some((k) => k.prop === "opacity"));
    const flashT = Math.min(0.16, dur * 0.35);
    const baseScale = source.scale || 1;
    const extraFlash = isFlashMid
      ? [
          ...(hasUserScale
            ? []
            : [
                { id: makeClipId("kf"), time: 0, prop: "scale" as const, value: Number(Math.min(3.5, baseScale * 1.12).toFixed(3)), easing: "ease-out" as const },
                { id: makeClipId("kf"), time: flashT, prop: "scale" as const, value: baseScale, easing: "ease-out" as const },
              ]),
          ...(hasUserOpacity
            ? []
            : [
                { id: makeClipId("kf"), time: 0, prop: "opacity" as const, value: Number(Math.max(0, (source.opacity ?? 1) * 0.65).toFixed(3)), easing: "ease-out" as const },
                { id: makeClipId("kf"), time: flashT, prop: "opacity" as const, value: Number((source.opacity ?? 1).toFixed(3)), easing: "ease-out" as const },
              ]),
        ]
      : [];
    const keyframes = extraFlash.length > 0
      ? [...(remappedKfs ?? []), ...extraFlash].sort((a, b) => a.time - b.time)
      : remappedKfs;
    const maxSegFade = Number((dur * 0.48).toFixed(2));

    out.push({
      ...source,
      id: makeClipId(source.kind === "audio" ? "aud" : "vid"),
      timelineStart: Number(tlCursor.toFixed(3)),
      duration: dur,
      fadeIn: i === 0 ? Math.min(source.fadeIn, maxSegFade) : 0,
      fadeOut: isLast ? Math.min(source.fadeOut, maxSegFade) : 0,
      beats: source.beats
        ? source.beats
            .filter((b) => b >= localStartOrig - 0.01 && b <= localEndOrig + 0.01)
            .map((b) => Number(Math.max(0, (b - localStartOrig) * ratio).toFixed(2)))
        : source.beats,
      sourceStart: Number(segSourceStart.toFixed(3)),
      speed: step.speed,
      transitionIn: i === 0 ? source.transitionIn : "none",
      linkedClipId: undefined,
      keyframes,
    });
    srcCursor = source.reversed ? segSourceStart : srcCursor + srcSpan;
    origElapsedSrc += srcSpan;
    tlCursor += dur;
  }
  return out;
}
