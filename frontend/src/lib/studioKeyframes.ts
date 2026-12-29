import type { KeyframeEasing, KeyframeProp, StudioClip, StudioKeyframe } from "../types/studio";

export const KEYFRAME_PROPS: { id: KeyframeProp; label: string; min: number; max: number; step: number }[] = [
  { id: "scale", label: "Escala", min: 0.15, max: 3.5, step: 0.02 },
  { id: "posX", label: "Pos X", min: -150, max: 250, step: 1 },
  { id: "posY", label: "Pos Y", min: -150, max: 250, step: 1 },
  { id: "opacity", label: "Opacidad", min: 0, max: 1, step: 0.05 },
  { id: "volume", label: "Volumen", min: 0, max: 2, step: 0.05 },
];

export const EASING_OPTIONS: { id: KeyframeEasing; label: string }[] = [
  { id: "linear", label: "Lineal" },
  { id: "ease-in", label: "Acelera" },
  { id: "ease-out", label: "Frena" },
  { id: "ease-in-out", label: "Suave" },
];

function applyEasing(u: number, easing: KeyframeEasing): number {
  const t = Math.max(0, Math.min(1, u));
  switch (easing) {
    case "ease-in":
      return t * t;
    case "ease-out":
      return 1 - (1 - t) * (1 - t);
    case "ease-in-out":
      return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
    default:
      return t;
  }
}

export function getPropKeyframes(clip: StudioClip, prop: KeyframeProp): StudioKeyframe[] {
  const list = clip.keyframes;
  if (!list || list.length === 0) return [];
  return list.filter((k) => k.prop === prop).sort((a, b) => a.time - b.time);
}

export function hasKeyframesFor(clip: StudioClip, prop?: KeyframeProp): boolean {
  const list = clip.keyframes;
  if (!list || list.length === 0) return false;
  return prop ? list.some((k) => k.prop === prop) : true;
}

export function evaluateKeyframeProp(
  clip: StudioClip,
  prop: KeyframeProp,
  localTime: number,
  fallback: number
): number {
  const kfs = getPropKeyframes(clip, prop);
  if (kfs.length === 0) return fallback;
  if (localTime <= kfs[0].time) return kfs[0].value;
  if (localTime >= kfs[kfs.length - 1].time) return kfs[kfs.length - 1].value;
  for (let i = 0; i < kfs.length - 1; i++) {
    const a = kfs[i];
    const b = kfs[i + 1];
    if (localTime >= a.time && localTime <= b.time) {
      const span = Math.max(0.0001, b.time - a.time);
      const e = applyEasing((localTime - a.time) / span, a.easing);
      return a.value + (b.value - a.value) * e;
    }
  }
  return fallback;
}

export function getAnimatedClipState(clip: StudioClip, localTime: number) {
  const hasKf = hasKeyframesFor(clip);
  if (!hasKf) {
    return {
      posX: clip.posX,
      posY: clip.posY,
      scale: clip.scale,
      opacity: clip.opacity,
      volume: clip.volume,
    };
  }
  return {
    posX: evaluateKeyframeProp(clip, "posX", localTime, clip.posX),
    posY: evaluateKeyframeProp(clip, "posY", localTime, clip.posY),
    scale: evaluateKeyframeProp(clip, "scale", localTime, clip.scale),
    opacity: evaluateKeyframeProp(clip, "opacity", localTime, clip.opacity),
    volume: evaluateKeyframeProp(clip, "volume", localTime, clip.volume),
  };
}

export function upsertKeyframe(
  existing: StudioKeyframe[] | undefined,
  entry: { time: number; prop: KeyframeProp; value: number; easing?: KeyframeEasing }
): StudioKeyframe[] {
  const list = existing ? [...existing] : [];
  const t = Math.max(0, Number(entry.time.toFixed(3)));
  const idx = list.findIndex((k) => k.prop === entry.prop && Math.abs(k.time - t) <= 0.06);
  const easing = entry.easing ?? (idx >= 0 ? list[idx].easing : "ease-in-out");
  const next: StudioKeyframe = {
    id: idx >= 0 ? list[idx].id : `kf-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
    time: t,
    prop: entry.prop,
    value: Number(entry.value.toFixed(4)),
    easing,
  };
  if (idx >= 0) list[idx] = next;
  else list.push(next);
  return list.sort((a, b) => a.time - b.time);
}

export function removeKeyframeAt(
  existing: StudioKeyframe[] | undefined,
  prop: KeyframeProp,
  time: number
): StudioKeyframe[] {
  if (!existing) return [];
  return existing.filter((k) => !(k.prop === prop && Math.abs(k.time - time) <= 0.06));
}

export function findAdjacentKeyframeTime(
  existing: StudioKeyframe[] | undefined,
  prop: KeyframeProp,
  localTime: number,
  dir: -1 | 1
): number | null {
  if (!existing) return null;
  const times = existing
    .filter((k) => k.prop === prop)
    .map((k) => k.time)
    .sort((a, b) => a - b);
  if (dir < 0) {
    for (let i = times.length - 1; i >= 0; i--) {
      if (times[i] < localTime - 0.06) return times[i];
    }
    return null;
  }
  for (let i = 0; i < times.length; i++) {
    if (times[i] > localTime + 0.06) return times[i];
  }
  return null;
}

export function getUniqueKeyframeTimes(clip: StudioClip): number[] {
  if (!clip.keyframes || clip.keyframes.length === 0) return [];
  const out: number[] = [];
  for (const k of [...clip.keyframes].sort((a, b) => a.time - b.time)) {
    if (out.length === 0 || Math.abs(k.time - out[out.length - 1]) > 0.04) {
      out.push(k.time);
    }
  }
  return out;
}

export function scaleKeyframesForDuration(
  existing: StudioKeyframe[] | undefined,
  oldDur: number,
  newDur: number
): StudioKeyframe[] | undefined {
  if (!existing || existing.length === 0 || oldDur <= 0.001 || newDur <= 0.001) return existing;
  const ratio = newDur / oldDur;
  return existing
    .map((k) => ({ ...k, time: Math.max(0, Math.min(newDur, Number((k.time * ratio).toFixed(3)))) }))
    .sort((a, b) => a.time - b.time);
}

export function reverseKeyframes(
  existing: StudioKeyframe[] | undefined,
  duration: number
): StudioKeyframe[] | undefined {
  if (!existing || existing.length === 0) return existing;
  const flipEasing = (e: KeyframeEasing): KeyframeEasing =>
    e === "ease-in" ? "ease-out" : e === "ease-out" ? "ease-in" : e;
  const byProp = new Map<KeyframeProp, StudioKeyframe[]>();
  for (const k of existing) {
    const arr = byProp.get(k.prop);
    if (arr) arr.push(k);
    else byProp.set(k.prop, [k]);
  }
  const out: StudioKeyframe[] = [];
  for (const list of byProp.values()) {
    const sorted = [...list].sort((a, b) => a.time - b.time);
    for (let i = sorted.length - 1; i >= 0; i--) {
      const k = sorted[i];
      const prev = i > 0 ? sorted[i - 1] : null;
      out.push({
        ...k,
        time: Math.max(0, Number((duration - k.time).toFixed(3))),
        easing: prev ? flipEasing(prev.easing) : "linear",
      });
    }
  }
  return out.sort((a, b) => a.time - b.time);
}

export function sliceKeyframes(
  clip: StudioClip,
  localStart: number,
  localEnd: number
): StudioKeyframe[] | undefined {
  const list = clip.keyframes;
  if (!list || list.length === 0) return list;
  const span = Math.max(0.001, Number((localEnd - localStart).toFixed(3)));
  const props = new Set<KeyframeProp>(list.map((k) => k.prop));
  const out: StudioKeyframe[] = [];

  for (const prop of props) {
    const kfs = getPropKeyframes(clip, prop);
    if (kfs.length === 0) continue;
    const fallback =
      prop === "posX"
        ? clip.posX
        : prop === "posY"
          ? clip.posY
          : prop === "scale"
            ? clip.scale
            : prop === "opacity"
              ? clip.opacity
              : clip.volume;

    const inside = kfs
      .filter((k) => k.time > localStart + 0.01 && k.time < localEnd - 0.01)
      .map((k) => ({ ...k, time: Number((k.time - localStart).toFixed(3)) }));

    const hasBeforeOrAtStart = kfs.some((k) => k.time <= localStart + 0.01);
    const hasAfterOrAtEnd = kfs.some((k) => k.time >= localEnd - 0.01);

    const makeId = (tag: string) =>
      `kf-${tag}-${prop}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;

    const sampleSubInterval = (fromLocal: number, toLocal: number, tag: string) => {
      const segSpan = toLocal - fromLocal;
      if (segSpan <= 0.08) return;
      const steps = segSpan >= 0.6 ? 4 : 2;
      for (let i = 1; i < steps; i++) {
        const absT = fromLocal + (segSpan * i) / steps;
        out.push({
          id: makeId(`${tag}${i}`),
          time: Number((absT - localStart).toFixed(3)),
          prop,
          value: Number(evaluateKeyframeProp(clip, prop, absT, fallback).toFixed(4)),
          easing: "linear",
        });
      }
    };

    if (hasBeforeOrAtStart) {
      const startVal = Number(evaluateKeyframeProp(clip, prop, localStart, fallback).toFixed(4));
      const covering = [...kfs].reverse().find((k) => k.time <= localStart + 0.01);
      const nextAfterStart = kfs.find((k) => k.time > localStart + 0.01);
      const isSplitInsideCurve =
        Boolean(covering && covering.time < localStart - 0.01 && covering.easing !== "linear" && nextAfterStart);
      out.push({
        id: makeId("s"),
        time: 0,
        prop,
        value: startVal,
        easing: isSplitInsideCurve ? "linear" : (covering?.easing ?? "ease-in-out"),
      });
      if (isSplitInsideCurve && nextAfterStart) {
        sampleSubInterval(localStart, Math.min(localEnd, nextAfterStart.time), "sl");
      }
    }
    out.push(...inside);
    if (hasAfterOrAtEnd) {
      const lastInside = [...kfs].reverse().find((k) => k.time < localEnd - 0.01);
      const nextAfterEnd = kfs.find((k) => k.time >= localEnd - 0.01);
      if (
        lastInside &&
        lastInside.time >= localStart + 0.01 &&
        lastInside.easing !== "linear" &&
        nextAfterEnd &&
        nextAfterEnd.time > localEnd + 0.01
      ) {
        // Replace easing on the last inside knot with piecewise linear samples to preserve curve shape (T-14)
        const idx = out.findIndex((k) => k.prop === prop && Math.abs(k.time - (lastInside.time - localStart)) < 0.002);
        if (idx >= 0) out[idx] = { ...out[idx], easing: "linear" };
        sampleSubInterval(lastInside.time, localEnd, "sr");
      }
      const endVal = Number(evaluateKeyframeProp(clip, prop, localEnd, fallback).toFixed(4));
      out.push({
        id: makeId("e"),
        time: span,
        prop,
        value: endVal,
        easing: "linear",
      });
    }
  }
  return out.sort((a, b) => a.time - b.time);
}
