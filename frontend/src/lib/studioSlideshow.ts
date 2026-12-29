import {
  DEFAULT_CLIP_FX,
  makeClipId,
  type StudioChapter,
  type StudioClip,
  type StudioMotion,
  type StudioTransition,
} from "../types/studio";
import { scaleKeyframesForDuration } from "./studioKeyframes";

export interface SlideshowOptions {
  durationSec: number;
  motionMode: "alternate" | "zoom-in" | "zoom-out" | "pan" | "none";
  transitionIn: StudioTransition;
  transitionDur: number;
  useBeats: boolean;
  beatMarkers: number[];
  selectedIds?: Set<string>;
}

const ALTERNATE_MOTIONS: StudioMotion[] = ["zoom-in", "pan-right", "zoom-out", "pan-left"];
const PAN_MOTIONS: StudioMotion[] = ["pan-left", "pan-right"];

function pickMotion(mode: SlideshowOptions["motionMode"], idx: number): StudioMotion {
  if (mode === "alternate") return ALTERNATE_MOTIONS[idx % ALTERNATE_MOTIONS.length];
  if (mode === "pan") return PAN_MOTIONS[idx % PAN_MOTIONS.length];
  return mode;
}

export function collectSlideshowImages(
  clips: StudioClip[],
  selectedIds?: Set<string>,
  lockedTrackIds: Set<string> = new Set()
): StudioClip[] {
  const unlockedImages = clips.filter(
    (c) => c.kind === "image" && !lockedTrackIds.has(c.trackId)
  );
  if (selectedIds && selectedIds.size >= 2) {
    const picked = unlockedImages.filter((c) => selectedIds.has(c.id));
    if (picked.length >= 2) {
      return picked.sort((a, b) => a.timelineStart - b.timelineStart);
    }
  }
  const onV1 = unlockedImages.filter((c) => c.trackId === "v1");
  const pool = onV1.length > 0 ? onV1 : unlockedImages;
  return pool.sort((a, b) => a.timelineStart - b.timelineStart);
}

export function applySlideshowLayout(
  clips: StudioClip[],
  opts: SlideshowOptions,
  lockedTrackIds: Set<string> = new Set()
): { clips: StudioClip[]; count: number; usedBeats: boolean } {
  const targets = collectSlideshowImages(clips, opts.selectedIds, lockedTrackIds);
  if (targets.length === 0) return { clips, count: 0, usedBeats: false };

  const targetIds = new Set(targets.map((c) => c.id));
  const v1Locked = lockedTrackIds.has("v1");
  const hasNonImageOnV1 = clips.some(
    (c) => c.trackId === "v1" && !targetIds.has(c.id) && c.kind !== "image"
  );
  const hasExplicitOverlaySelection = Boolean(
    opts.selectedIds && opts.selectedIds.size >= 2 && targets.some((c) => c.trackId !== "v1")
  );
  // Move photos onto V1 only when not explicitly targeting overlay photos, so V2 layouts are preserved
  const moveToV1 = !hasExplicitOverlaySelection && !v1Locked && !hasNonImageOnV1;

  const baseDur = Math.max(0.8, Math.min(15, Number(opts.durationSec.toFixed(2))));
  const cleanBeats = [...opts.beatMarkers]
    .filter((b) => Number.isFinite(b) && b >= 0)
    .sort((a, b) => a - b);
  const canUseBeats = opts.useBeats && cleanBeats.length >= 2;

  let cursor = moveToV1 ? 0 : targets[0].timelineStart;
  if (canUseBeats && cursor < cleanBeats[0] && cleanBeats[0] <= 2.5) {
    cursor = 0;
  }

  let beatIdx = 0;
  const patchedMap = new Map<string, StudioClip>();
  let usedBeats = false;

  targets.forEach((orig, i) => {
    let dur = baseDur;
    if (canUseBeats) {
      while (beatIdx < cleanBeats.length && cleanBeats[beatIdx] < cursor + 0.8) {
        beatIdx += 1;
      }
      if (beatIdx < cleanBeats.length) {
        dur = Math.max(0.8, Math.min(12, Number((cleanBeats[beatIdx] - cursor).toFixed(2))));
        beatIdx += 1;
        usedBeats = true;
      }
    }
    const maxTd = Math.max(0.2, Number((dur * 0.45).toFixed(2)));
    const td = Math.min(opts.transitionDur || 0.6, maxTd);
    const maxFade = Number((dur * 0.48).toFixed(2));
    const baseKfs = moveToV1 && orig.trackId !== "v1"
      ? orig.keyframes?.filter((k) => k.prop !== "posX" && k.prop !== "posY" && k.prop !== "scale")
      : orig.keyframes;
    patchedMap.set(orig.id, {
      ...orig,
      trackId: moveToV1 ? "v1" : orig.trackId,
      timelineStart: Number(cursor.toFixed(3)),
      duration: dur,
      fadeIn: Math.min(orig.fadeIn, maxFade),
      fadeOut: Math.min(orig.fadeOut, maxFade),
      keyframes: scaleKeyframesForDuration(baseKfs, orig.duration, dur),
      motion: pickMotion(opts.motionMode, i),
      transitionIn: i === 0 && opts.transitionIn === "dissolve" ? "fade" : opts.transitionIn,
      transitionDur: td,
      scale: moveToV1 ? 1 : orig.scale,
      posX: moveToV1 ? 50 : orig.posX,
      posY: moveToV1 ? 50 : orig.posY,
    });
    cursor += dur;
  });

  const next = clips.map((c) => patchedMap.get(c.id) ?? c);
  return { clips: next, count: targets.length, usedBeats };
}

function fmtChapterTime(sec: number): string {
  const total = Math.max(0, Math.floor(sec));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function formatChaptersForYouTube(chapters: StudioChapter[]): string {
  const sorted = [...chapters]
    .filter((c) => c.label.trim().length > 0 && Number.isFinite(c.time))
    .sort((a, b) => a.time - b.time);
  if (sorted.length === 0) return "";
  const lines: string[] = [];
  if (sorted[0].time > 2) {
    lines.push("00:00 Inicio");
  }
  for (const ch of sorted) {
    lines.push(`${fmtChapterTime(ch.time)} ${ch.label.trim()}`);
  }
  return lines.join("\n");
}

export function buildChapterTitleClips(
  chapters: StudioChapter[],
  trackId: string,
  duration = 2.6
): StudioClip[] {
  return [...chapters]
    .filter((c) => c.label.trim().length > 0)
    .sort((a, b) => a.time - b.time)
    .map((ch) => ({
      id: makeClipId("txt"),
      trackId,
      kind: "text",
      name: `Capítulo: ${ch.label.trim().slice(0, 18)}`,
      src: "",
      text: ch.label.trim(),
      timelineStart: Number(Math.max(0, ch.time).toFixed(2)),
      duration,
      sourceStart: 0,
      sourceDuration: 0,
      speed: 1,
      volume: 1,
      muted: false,
      hasEmbeddedAudio: false,
      scale: 1,
      posX: 50,
      posY: 16,
      opacity: 1,
      color: "#FFFFFF",
      fontSize: 32,
      fontWeight: 700,
      bgColor: "#090a0d",
      bgOpacity: 0.72,
      words: [],
      ...DEFAULT_CLIP_FX,
      fadeIn: 0.25,
      fadeOut: 0.35,
    }));
}
