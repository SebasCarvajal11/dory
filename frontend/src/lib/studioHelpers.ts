import type { EditSegment, SubtitleCue, WordTiming } from "../types/system";
import {
  DEFAULT_CLIP_FX,
  makeClipId,
  type StudioBlurRegion,
  type StudioChapter,
  type StudioClip,
  type StudioProject,
} from "../types/studio";
import { sliceKeyframes } from "./studioKeyframes";

export const MIN_CLIP_DUR = 0.25;
export const SNAP_TOLERANCE_SEC = 0.18;

export function recalcDurationForSpeed(clip: StudioClip, nextSpeed: number): number {
  const prevSpeed = Math.max(0.5, clip.speed || 1);
  const safeNext = Math.min(2, Math.max(0.5, nextSpeed));
  const scaled = (clip.duration * prevSpeed) / safeNext;
  const maxDur =
    clip.sourceDuration > 0
      ? Math.max(MIN_CLIP_DUR, (clip.sourceDuration - clip.sourceStart) / safeNext)
      : 3600;
  return Number(Math.max(MIN_CLIP_DUR, Math.min(maxDur, scaled)).toFixed(3));
}

export function sliceSubtitleContent(
  clip: StudioClip,
  localStart: number,
  localEnd: number,
  mode: "split" | "trim" = "split"
): { text: string; words: WordTiming[] } {
  if (clip.kind !== "subtitle") return { text: clip.text, words: clip.words };
  if (clip.words.length > 0) {
    const outSpan = Math.max(0.05, localEnd - localStart);
    const picked = clip.words
      .filter((w) => {
        if (mode === "trim") {
          const overlap = Math.min(w.end, localEnd) - Math.max(w.start, localStart);
          const minOv = Math.min(0.04, Math.max(0.01, (w.end - w.start) * 0.1));
          return overlap >= minOv;
        }
        const mid = (w.start + w.end) / 2;
        return mid >= localStart && mid < localEnd;
      })
      .map((w) => {
        const s = Math.max(0, Math.min(outSpan - 0.01, Number((w.start - localStart).toFixed(3))));
        const e = Math.min(outSpan, Math.max(s + 0.05, Number((w.end - localStart).toFixed(3))));
        return { word: w.word, start: s, end: e };
      });
    return {
      text: picked.length > 0 ? picked.map((w) => w.word).join(" ") : "",
      words: picked,
    };
  }
  const tokens = clip.text.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0 || clip.duration <= 0.05) return { text: clip.text, words: [] };
  const clampedStart = Math.max(0, localStart);
  const clampedEnd = Math.min(clip.duration, localEnd);
  if (tokens.length === 1) {
    // In trim mode keep single word while clip remains; in split mode assign to longer half only (T-12)
    const keep = mode === "trim" ? true : (clampedEnd - clampedStart) >= clip.duration * 0.5;
    return { text: keep ? tokens[0] : "", words: [] };
  }
  const sIdx = Math.min(tokens.length, Math.max(0, Math.round((clampedStart / clip.duration) * tokens.length)));
  const eIdx = Math.min(tokens.length, Math.max(sIdx, Math.round((clampedEnd / clip.duration) * tokens.length)));
  return { text: tokens.slice(sIdx, eIdx).join(" "), words: [] };
}

function sliceBeats(beats: number[] | undefined, localStart: number, localEnd: number): number[] | undefined {
  if (!beats || beats.length === 0) return beats;
  return beats
    .filter((b) => b >= localStart - 0.01 && b <= localEnd + 0.01)
    .map((b) => Number(Math.max(0, b - localStart).toFixed(2)));
}

export function splitClipAtTime(
  clip: StudioClip,
  timeSec: number
): [StudioClip, StudioClip] | null {
  const local = timeSec - clip.timelineStart;
  if (local < MIN_CLIP_DUR || clip.duration - local < MIN_CLIP_DUR) {
    return null;
  }
  const speed = clip.speed || 1;
  const isMedia = clip.kind === "video" || clip.kind === "audio";
  const leftSub = sliceSubtitleContent(clip, 0, local);
  const rightSub = sliceSubtitleContent(clip, local, clip.duration);

  const firstDur = Number(local.toFixed(3));
  const secondDur = Number((clip.duration - local).toFixed(3));
  const first: StudioClip = {
    ...clip,
    id: makeClipId(clip.kind),
    duration: firstDur,
    fadeIn: clampFadesForDuration(clip.fadeIn, 0, firstDur).fadeIn,
    fadeOut: 0,
    sourceStart: isMedia && clip.reversed
      ? Number((clip.sourceStart + (clip.duration - local) * speed).toFixed(3))
      : clip.sourceStart,
    text: clip.kind === "subtitle" ? leftSub.text : clip.text,
    words: clip.kind === "subtitle" ? leftSub.words : clip.words,
    beats: sliceBeats(clip.beats, 0, local),
    keyframes: sliceKeyframes(clip, 0, local),
    linkedClipId: undefined,
  };
  const second: StudioClip = {
    ...clip,
    id: makeClipId(clip.kind),
    timelineStart: Number(timeSec.toFixed(3)),
    duration: secondDur,
    fadeIn: 0,
    fadeOut: clampFadesForDuration(0, clip.fadeOut, secondDur).fadeOut,
    sourceStart: isMedia
      ? clip.reversed
        ? clip.sourceStart
        : Number((clip.sourceStart + local * speed).toFixed(3))
      : 0,
    text: clip.kind === "subtitle" ? rightSub.text : clip.text,
    words: clip.kind === "subtitle" ? rightSub.words : clip.words,
    beats: sliceBeats(clip.beats, local, clip.duration),
    keyframes: sliceKeyframes(clip, local, clip.duration),
    linkedClipId: undefined,
    transitionIn: "none",
  };
  return [first, second];
}

export function splitClipsWithLink(
  clips: StudioClip[],
  clipId: string,
  timeSec: number,
  lockedTrackIds: Set<string> = new Set(),
  useLink = true
): { nextClips: StudioClip[]; selectedId: string } | null {
  const target = clips.find((c) => c.id === clipId);
  if (!target || lockedTrackIds.has(target.trackId)) return null;
  const pair = splitClipAtTime(target, timeSec);
  if (!pair) return null;

  const linked = useLink && target.linkedClipId
    ? clips.find((c) => c.id === target.linkedClipId && !lockedTrackIds.has(c.trackId))
    : undefined;
  const linkedPair = linked ? splitClipAtTime(linked, timeSec) : null;

  if (linked && linkedPair) {
    pair[0].linkedClipId = linkedPair[0].id;
    linkedPair[0].linkedClipId = pair[0].id;
    pair[1].linkedClipId = linkedPair[1].id;
    linkedPair[1].linkedClipId = pair[1].id;
  }

  const keptPair =
    target.kind === "subtitle"
      ? pair.filter((h) => h.text.trim().length > 0)
      : pair;
  const safePair = keptPair.length > 0 ? keptPair : [pair[0]];
  const nextClips = clips.flatMap((c) => {
    if (c.id === target.id) return safePair;
    if (linked && linkedPair && c.id === linked.id) return linkedPair;
    if (c.linkedClipId === target.id && !(linked && linkedPair)) {
      return [{ ...c, linkedClipId: undefined }];
    }
    return [c];
  });
  return { nextClips, selectedId: safePair[safePair.length - 1].id };
}

export function findSnapTime(
  target: number,
  otherClips: StudioClip[],
  playhead: number,
  tolerance = SNAP_TOLERANCE_SEC,
  extraMarks: number[] = []
): { snapped: number; line: number | null } {
  const candidates: number[] = [0, playhead, ...extraMarks];
  for (const c of otherClips) {
    candidates.push(c.timelineStart, c.timelineStart + c.duration);
  }
  let best = target;
  let bestDist = tolerance;
  let line: number | null = null;
  for (const pt of candidates) {
    const d = Math.abs(target - pt);
    if (d < bestDist) {
      bestDist = d;
      best = pt;
      line = pt;
    }
  }
  return { snapped: Math.max(0, Number(best.toFixed(3))), line };
}

export function cuesToSubtitleClips(
  cues: SubtitleCue[],
  trackId = "s1",
  offset = 0,
  speed = 1
): StudioClip[] {
  const sp = Math.max(0.5, speed || 1);
  return cues.map((cue, idx) => {
    const start = offset + cue.start / sp;
    const rawDur = Math.max(MIN_CLIP_DUR, (cue.end - cue.start) / sp);
    const nextCue = cues[idx + 1];
    const maxDur = nextCue && nextCue.start > cue.start ? (nextCue.start - cue.start) / sp : rawDur;
    const dur = Math.max(0.1, Math.min(rawDur, maxDur));
    return {
      id: makeClipId("sub"),
      trackId,
      kind: "subtitle",
      name: cue.text.slice(0, 24),
      src: "",
      text: cue.text,
      timelineStart: Number(start.toFixed(3)),
      duration: Number(dur.toFixed(3)),
      sourceStart: 0,
      sourceDuration: 0,
      speed: 1,
      volume: 1,
      muted: false,
      hasEmbeddedAudio: false,
      scale: 1,
      posX: 50,
      posY: 85,
      opacity: 1,
      color: "#FFFFFF",
      fontSize: 34,
      words: (cue.words ?? []).map((w) => {
        const ws = Math.max(0, Number(((w.start - cue.start) / sp).toFixed(3)));
        const rawWe = Math.max(ws + 0.05, Number(((w.end - cue.start) / sp).toFixed(3)));
        const we = Math.min(rawWe, Number((ws + 1.6 / sp).toFixed(3)));
        return { word: w.word, start: ws, end: Math.max(ws + 0.05, we) };
      }),
      ...DEFAULT_CLIP_FX,
    };
  });
}

export function subtitleClipsToCues(clips: StudioClip[]): SubtitleCue[] {
  return clips
    .filter((c) => c.kind === "subtitle")
    .sort((a, b) => a.timelineStart - b.timelineStart)
    .map((c, idx) => ({
      id: c.id || `cue-${idx + 1}`,
      start: c.timelineStart,
      end: c.timelineStart + c.duration,
      text: c.text,
      words: c.words,
    }));
}

export function isClipCropped(c: StudioClip): boolean {
  return c.cropX > 0.002 || c.cropY > 0.002 || c.cropW < 0.998 || c.cropH < 0.998;
}

export function computeCropCss(c: StudioClip): React.CSSProperties {
  if (!isClipCropped(c)) return {};
  const top = (c.cropY * 100).toFixed(2);
  const right = ((1 - c.cropX - c.cropW) * 100).toFixed(2);
  const bottom = ((1 - c.cropY - c.cropH) * 100).toFixed(2);
  const left = (c.cropX * 100).toFixed(2);
  return { clipPath: `inset(${top}% ${right}% ${bottom}% ${left}%)` };
}

export function computeMaskCss(c: StudioClip): React.CSSProperties {
  switch (c.mask) {
    case "circle":
      return { clipPath: "circle(48% at 50% 50%)" };
    case "rounded":
      return { borderRadius: "16%", overflow: "hidden" };
    case "linear":
      return {
        WebkitMaskImage: "linear-gradient(to bottom, #000 55%, transparent 100%)",
        maskImage: "linear-gradient(to bottom, #000 55%, transparent 100%)",
      };
    default:
      return {};
  }
}

export function computeTransitionCss(c: StudioClip, playhead: number): { opacity: number; transform: string } {
  if (c.transitionIn === "none") return { opacity: 1, transform: "" };
  const td = Math.max(0.15, Math.min(c.transitionDur || 0.5, c.duration * 0.85));
  const local = playhead - c.timelineStart;
  if (local >= td || local < 0) return { opacity: 1, transform: "" };
  const p = Math.min(1, Math.max(0, local / td));
  const ease = 1 - Math.pow(1 - p, 2);
  const inv = 1 - ease;
  switch (c.transitionIn) {
    case "dissolve":
      return { opacity: p * p * (3 - 2 * p), transform: "" };
    case "fade":
      return { opacity: ease, transform: "" };
    case "slideleft":
      return { opacity: 1, transform: `translateX(${(inv * 100).toFixed(1)}%)` };
    case "slideright":
      return { opacity: 1, transform: `translateX(${(-inv * 100).toFixed(1)}%)` };
    case "slideup":
      return { opacity: 1, transform: `translateY(${(inv * 100).toFixed(1)}%)` };
    case "zoom":
      return {
        opacity: Math.min(1, ease * 1.25),
        transform: `translateY(${(inv * 7).toFixed(1)}%) scale(${(0.92 + ease * 0.08).toFixed(3)})`,
      };
    default:
      return { opacity: 1, transform: "" };
  }
}

export const MOTION_PAN_SCALE = 1.16;
/** Edge-to-edge pan offset in pre-scale CSS % matching FFmpeg (iw-ow)*p exactly (S-12). */
export const MOTION_PAN_HALF_PCT = 6.89;

export function computeMotionOnlyTransform(c: StudioClip, playhead: number): string {
  const p = Math.min(1, Math.max(0, (playhead - c.timelineStart) / Math.max(0.2, c.duration)));
  switch (c.motion) {
    case "zoom-in":
      return `scale(${(1 + p * 0.16).toFixed(3)})`;
    case "zoom-out":
      return `scale(${(1.16 - p * 0.16).toFixed(3)})`;
    case "pan-left":
      return `scale(${MOTION_PAN_SCALE}) translateX(${(MOTION_PAN_HALF_PCT - p * MOTION_PAN_HALF_PCT * 2).toFixed(2)}%)`;
    case "pan-right":
      return `scale(${MOTION_PAN_SCALE}) translateX(${(-MOTION_PAN_HALF_PCT + p * MOTION_PAN_HALF_PCT * 2).toFixed(2)}%)`;
    default:
      return "";
  }
}

export function computeMotionTransform(c: StudioClip, playhead: number): string {
  const parts: string[] = [];
  const mot = computeMotionOnlyTransform(c, playhead);
  if (mot) parts.push(mot);
  if (c.rotation) parts.push(`rotate(${c.rotation}deg)`);
  if (c.flipH) parts.push("scaleX(-1)");
  return parts.join(" ");
}

export function computeAudioEnvelope(c: StudioClip, playhead: number, ducked: boolean): number {
  const local = playhead - c.timelineStart;
  if (local < 0 || local > c.duration) return 0;
  let gain = c.volume;
  if (c.fadeIn > 0.008 && local < c.fadeIn) {
    gain *= Math.max(0, Math.sin((local / c.fadeIn) * (Math.PI / 2)));
  }
  const rem = c.duration - local;
  if (c.fadeOut > 0.008 && rem < c.fadeOut) {
    gain *= Math.max(0, Math.sin((rem / c.fadeOut) * (Math.PI / 2)));
  }
  if (ducked) gain *= 0.35;
  return Math.max(0, gain);
}

export function duplicateClip(c: StudioClip): StudioClip {
  return {
    ...c,
    id: makeClipId(c.kind),
    timelineStart: Number((c.timelineStart + c.duration + 0.1).toFixed(2)),
    linkedClipId: undefined,
  };
}

export function shiftMarksForRanges(marks: number[], ranges: [number, number][]): number[] {
  const ordered = [...ranges].sort((a, b) => b[0] - a[0]);
  let result = [...marks];
  for (const [rs, re] of ordered) {
    const gap = re - rs;
    if (gap <= 0.04) continue;
    result = result
      .filter((t) => t < rs || t >= re)
      .map((t) => (t >= re ? Number((t - gap).toFixed(3)) : t));
  }
  return result;
}

export function shiftTimelineForInsert(
  clips: StudioClip[],
  insertAt: number,
  delta: number,
  lockedTrackIds: Set<string> = new Set()
): StudioClip[] {
  if (delta <= 0) return clips;
  return clips.map((c) => {
    if (lockedTrackIds.has(c.trackId)) return c;
    if (c.timelineStart >= insertAt - 0.01) {
      return { ...c, timelineStart: Number((c.timelineStart + delta).toFixed(3)) };
    }
    return c;
  });
}

export function clampFadesForDuration(
  fadeIn: number,
  fadeOut: number,
  duration: number
): { fadeIn: number; fadeOut: number } {
  const safeDur = Math.max(0.05, duration);
  let fi = Math.max(0, Math.min(fadeIn || 0, safeDur));
  let fo = Math.max(0, Math.min(fadeOut || 0, safeDur));
  if (fi + fo > safeDur * 0.96) {
    const k = (safeDur * 0.96) / Math.max(0.001, fi + fo);
    fi *= k;
    fo *= k;
  }
  return { fadeIn: Number(fi.toFixed(3)), fadeOut: Number(fo.toFixed(3)) };
}

/** Finds empty timeline gaps inside a track (including leading gap starting at 0s). */
export function findTrackGaps(
  clips: StudioClip[],
  trackId: string,
  minGapSec = 0.08
): [number, number][] {
  const lane = clips
    .filter((c) => c.trackId === trackId)
    .sort((a, b) => a.timelineStart - b.timelineStart);
  if (lane.length === 0) return [];
  const gaps: [number, number][] = [];
  let cursor = 0;
  for (const c of lane) {
    if (c.timelineStart - cursor >= minGapSec) {
      gaps.push([Number(cursor.toFixed(3)), Number(c.timelineStart.toFixed(3))]);
    }
    cursor = Math.max(cursor, c.timelineStart + c.duration);
  }
  return gaps;
}

/**
 * Single source of truth for removing time ranges from the project timeline.
 * Slices overlapping primary/linked/subtitle clips cleanly, shifts subsequent items,
 * cleans broken link IDs, applies optional anti-click micro-fades, and syncs
 * beatMarkers, chapters, blurRegions, rangeIn/rangeOut.
 */
export function applyRangesToProject(
  project: StudioProject,
  ranges: [number, number][],
  opts?: {
    primaryTrackId?: string;
    microFadeSec?: number;
    sliceMode?: "cut" | "shift-only";
    playhead?: number;
    syncLinked?: boolean;
  }
): { project: StudioProject; nextPlayhead?: number; mergedRanges: [number, number][] } {
  const merged = mergeRanges(ranges.filter(([s, e]) => e - s > 0.04));
  if (merged.length === 0) {
    return { project, nextPlayhead: opts?.playhead, mergedRanges: [] };
  }
  const primaryTrackId = opts?.primaryTrackId ?? "v1";
  const microFadeSec = opts?.microFadeSec ?? 0;
  const locked = new Set(project.tracks.filter((t) => t.locked).map((t) => t.id));
  const nextClips = rippleCutRanges(project.clips, merged, locked, primaryTrackId, microFadeSec, opts?.syncLinked ?? true);
  const hasRangeIn = project.rangeIn !== null && project.rangeIn !== undefined;
  const hasRangeOut = project.rangeOut !== null && project.rangeOut !== undefined;
  const nextIn = hasRangeIn ? remapBoundForRanges(project.rangeIn as number, merged) : project.rangeIn;
  const nextOut = hasRangeOut ? remapBoundForRanges(project.rangeOut as number, merged) : project.rangeOut;
  // When an entire [rangeIn, rangeOut] collapses inside a removed range, clear BOTH bounds (T-6)
  const rangeCollapsed =
    hasRangeIn &&
    hasRangeOut &&
    nextIn !== null &&
    nextIn !== undefined &&
    nextOut !== null &&
    nextOut !== undefined &&
    nextOut <= nextIn + 0.1;
  const nextProject: StudioProject = {
    ...project,
    clips: nextClips,
    beatMarkers: shiftMarksForRanges(project.beatMarkers, merged),
    chapters: shiftChaptersForRanges(project.chapters, merged),
    blurRegions: shiftBlurRegionsForRanges(project.blurRegions, merged),
    rangeIn: rangeCollapsed ? null : nextIn,
    rangeOut: rangeCollapsed ? null : nextOut,
  };
  const nextPlayhead =
    opts?.playhead !== undefined ? remapBoundForRanges(opts.playhead, merged) : undefined;
  return { project: nextProject, nextPlayhead, mergedRanges: merged };
}

/**
 * Single source of truth for resolving the primary video track (matching studio_export.rs):
 * prefers visible "v1" when it contains video/image clips, otherwise the first visible visual track.
 */
export function resolvePrimaryVideoTrackId(project: Pick<StudioProject, "clips" | "tracks">): string | null {
  const hidden = new Set(project.tracks.filter((t) => t.hidden).map((t) => t.id));
  const hasVisibleV1 = project.clips.some(
    (c) => c.trackId === "v1" && (c.kind === "video" || c.kind === "image") && !hidden.has(c.trackId)
  );
  if (hasVisibleV1) return "v1";
  const firstVisual = project.clips.find(
    (c) => (c.kind === "video" || c.kind === "image") && !hidden.has(c.trackId)
  );
  if (firstVisual) return firstVisual.trackId;
  return project.tracks.find((t) => t.id === "v1")?.id ?? project.tracks.find((t) => t.kind === "video")?.id ?? null;
}

/** Closes one specific empty gap on a track, keeping all unlocked tracks synced if trackId is the primary video track. */
export function closeGapOnTrack(
  project: StudioProject,
  gapStart: number,
  gapEnd: number,
  trackId?: string,
  playhead?: number
): { project: StudioProject; nextPlayhead?: number } {
  const primaryId = resolvePrimaryVideoTrackId(project) ?? "v1";
  const targetTrackId = trackId ?? primaryId;
  if (gapEnd - gapStart < 0.04) return { project, nextPlayhead: playhead };
  const locked = new Set(project.tracks.filter((t) => t.locked).map((t) => t.id));
  if (locked.has(targetTrackId)) return { project, nextPlayhead: playhead };
  if (targetTrackId === primaryId) {
    const res = applyRangesToProject(project, [[gapStart, gapEnd]], {
      primaryTrackId: primaryId,
      microFadeSec: 0,
      playhead,
    });
    return { project: res.project, nextPlayhead: res.nextPlayhead };
  }
  const gap = gapEnd - gapStart;
  const nextClips = project.clips.map((c) => {
    if (c.trackId !== targetTrackId || c.timelineStart < gapEnd - 0.02) return c;
    return { ...c, timelineStart: Math.max(0, Number((c.timelineStart - gap).toFixed(3))) };
  });
  return { project: { ...project, clips: nextClips }, nextPlayhead: playhead };
}

/** Compacts all empty gaps on a track in a single undoable operation. */
export function compactTrackGaps(
  project: StudioProject,
  trackId?: string,
  playhead?: number
): { project: StudioProject; removedSec: number; gapCount: number; nextPlayhead?: number } {
  const primaryId = resolvePrimaryVideoTrackId(project) ?? "v1";
  const targetTrackId = trackId ?? primaryId;
  const locked = new Set(project.tracks.filter((t) => t.locked).map((t) => t.id));
  if (locked.has(targetTrackId)) {
    return { project, removedSec: 0, gapCount: 0, nextPlayhead: playhead };
  }
  const gaps = findTrackGaps(project.clips, targetTrackId, 0.08);
  if (gaps.length === 0) {
    return { project, removedSec: 0, gapCount: 0, nextPlayhead: playhead };
  }
  const removedSec = gaps.reduce((acc, [s, e]) => acc + (e - s), 0);
  if (targetTrackId === primaryId) {
    const res = applyRangesToProject(project, gaps, {
      primaryTrackId: primaryId,
      microFadeSec: 0,
      playhead,
    });
    return {
      project: res.project,
      removedSec: Number(removedSec.toFixed(2)),
      gapCount: gaps.length,
      nextPlayhead: res.nextPlayhead,
    };
  }
  const ordered = [...gaps].sort((a, b) => b[0] - a[0]);
  let nextClips = project.clips;
  for (const [rs, re] of ordered) {
    const gap = re - rs;
    nextClips = nextClips.map((c) =>
      c.trackId === targetTrackId && c.timelineStart >= re - 0.02
        ? { ...c, timelineStart: Math.max(0, Number((c.timelineStart - gap).toFixed(3))) }
        : c
    );
  }
  return {
    project: { ...project, clips: nextClips },
    removedSec: Number(removedSec.toFixed(2)),
    gapCount: gaps.length,
    nextPlayhead: playhead,
  };
}

export function rippleDeleteClipsDetailed(
  clips: StudioClip[],
  dropIds: Set<string>,
  lockedTrackIds: Set<string> = new Set(),
  microFadeSec = 0,
  primaryTrackId = "v1"
): { clips: StudioClip[]; globalRanges: [number, number][] } {
  const removed = clips.filter((c) => dropIds.has(c.id) && !lockedTrackIds.has(c.trackId));
  if (removed.length === 0) return { clips, globalRanges: [] };
  const remaining = clips.filter((c) => !dropIds.has(c.id) || lockedTrackIds.has(c.trackId));
  const survivingIds = new Set(remaining.map((c) => c.id));
  const cleanDangling = (c: StudioClip): StudioClip =>
    c.linkedClipId && !survivingIds.has(c.linkedClipId) ? { ...c, linkedClipId: undefined } : c;

  const hasPrimaryRemoved = removed.some((r) => r.trackId === primaryTrackId);
  if (hasPrimaryRemoved) {
    // Delegate to the single canonical rippleCutRanges engine so subtitles/SFX/overlays
    // that cross the deleted region are properly sliced instead of left drifting!
    const primaryRanges: [number, number][] = removed
      .filter((r) => r.trackId === primaryTrackId)
      .map((r) => [r.timelineStart, r.timelineStart + r.duration]);
    const merged = mergeRanges(primaryRanges);
    const cleanedRemaining = remaining.map(cleanDangling);
    const next = rippleCutRanges(cleanedRemaining, merged, lockedTrackIds, primaryTrackId, microFadeSec);
    return { clips: next, globalRanges: merged };
  }

  // Subtitles are anchored to spoken time: collapsing a subtitle lane would desync every
  // later line from the video/audio. Leave surviving subtitles at their exact timestamps.
  const rangesByTrack = new Map<string, [number, number][]>();
  for (const r of removed) {
    if (r.kind === "subtitle") continue;
    const list = rangesByTrack.get(r.trackId) ?? [];
    list.push([r.timelineStart, r.timelineStart + r.duration]);
    rangesByTrack.set(r.trackId, list);
  }
  const mergedByTrack = new Map<string, [number, number][]>();
  for (const [tid, raw] of rangesByTrack.entries()) {
    mergedByTrack.set(tid, mergeRanges(raw));
  }
  const next = remaining.map((c) => {
    const cleaned = cleanDangling(c);
    if (cleaned.kind === "subtitle") return cleaned;
    const laneRanges = mergedByTrack.get(c.trackId);
    if (!laneRanges || lockedTrackIds.has(c.trackId)) return cleaned;
    let shift = 0;
    for (const [rs, re] of laneRanges) {
      if (re <= c.timelineStart + 0.01) shift += re - rs;
    }
    if (shift <= 0.001) return cleaned;
    return {
      ...cleaned,
      timelineStart: Math.max(0, Number((c.timelineStart - shift).toFixed(3))),
    };
  });
  return { clips: next, globalRanges: [] };
}

function mergeRanges(raw: [number, number][]): [number, number][] {
  const sorted = [...raw].sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const [s, e] of sorted) {
    const prev = merged[merged.length - 1];
    if (prev && s <= prev[1] + 0.02) prev[1] = Math.max(prev[1], e);
    else merged.push([s, e]);
  }
  return merged;
}

const FILLER_WORDS = new Set([
  "eh", "ehh", "ehhh", "em", "emm", "mmm", "mm", "hm", "hmm",
  "uh", "um", "uhm", "er", "erm", "ah", "ahh",
  "este", "pues", "bueno", "digamos", "entonces", "like", "actually", "literally",
]);

const FILLER_PHRASES: [string, string][] = [
  ["o", "sea"],
  ["como", "que"],
  ["a", "ver"],
  ["you", "know"],
  ["i", "mean"],
];

function normalizeWord(raw: string): string {
  return raw.toLowerCase().replace(/[^a-záéíóúüñ]/gi, "");
}

function estimateWordsForClip(clip: StudioClip): WordTiming[] {
  if (clip.words.length > 0) return clip.words;
  const tokens = clip.text.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0 || clip.duration <= 0.1) return [];
  const step = clip.duration / tokens.length;
  return tokens.map((word, i) => ({
    word,
    start: Number((i * step).toFixed(3)),
    end: Number(((i + 1) * step).toFixed(3)),
  }));
}

export function findFillerRanges(clips: StudioClip[], excludedTrackIds: Set<string> = new Set()): [number, number][] {
  const raw: [number, number][] = [];
  for (const c of clips) {
    if (c.kind !== "subtitle" || excludedTrackIds.has(c.trackId)) continue;
    const words = estimateWordsForClip(c);
    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      const norm = normalizeWord(w.word);
      if (FILLER_WORDS.has(norm)) {
        const s = Number((c.timelineStart + w.start).toFixed(3));
        const e = Number((c.timelineStart + w.end).toFixed(3));
        if (e - s >= 0.08) raw.push([s, e]);
      }
      if (i + 1 < words.length) {
        const nextNorm = normalizeWord(words[i + 1].word);
        if (FILLER_PHRASES.some(([a, b]) => norm === a && nextNorm === b)) {
          const s = Number((c.timelineStart + w.start).toFixed(3));
          const e = Number((c.timelineStart + words[i + 1].end).toFixed(3));
          if (e - s >= 0.12) raw.push([s, e]);
        }
      }
    }
  }
  return mergeRanges(raw);
}

export function remapBoundForRanges(value: number, ranges: [number, number][]): number {
  const ordered = [...ranges].sort((a, b) => b[0] - a[0]);
  let result = value;
  for (const [rs, re] of ordered) {
    const gap = re - rs;
    if (gap <= 0.04) continue;
    if (result >= re) result -= gap;
    else if (result > rs) result = rs;
  }
  return Math.max(0, Number(result.toFixed(3)));
}

export function keptSourceSegmentsToRemovedTimelineRanges(
  clip: StudioClip,
  keptSourceSegs: EditSegment[]
): [number, number][] {
  const speed = Math.max(0.5, clip.speed || 1);
  const srcStart = clip.sourceStart;
  const srcEnd = srcStart + clip.duration * speed;
  const clamped: [number, number][] = keptSourceSegs
    .map((s): [number, number] => [Math.max(srcStart, s.start), Math.min(srcEnd, s.end)])
    .filter(([s, e]) => e - s > 0.02);
  const kept = mergeRanges(clamped);
  if (kept.length === 0) return [];

  const removed: [number, number][] = [];
  const pushRemoved = (a: number, b: number) => {
    if (b - a <= 0.05 * speed) return;
    const tlS = clip.reversed
      ? Number((clip.timelineStart + clip.duration - (b - srcStart) / speed).toFixed(3))
      : Number((clip.timelineStart + (a - srcStart) / speed).toFixed(3));
    const tlE = clip.reversed
      ? Number((clip.timelineStart + clip.duration - (a - srcStart) / speed).toFixed(3))
      : Number((clip.timelineStart + (b - srcStart) / speed).toFixed(3));
    if (tlE - tlS > 0.05) removed.push([Math.max(clip.timelineStart, tlS), Math.min(clip.timelineStart + clip.duration, tlE)]);
  };
  let cursor = srcStart;
  for (const [ks, ke] of kept) {
    pushRemoved(cursor, ks);
    cursor = Math.max(cursor, ke);
  }
  pushRemoved(cursor, srcEnd);
  return removed.sort((a, b) => a[0] - b[0]);
}

function slicedSubtitlePatch(
  clip: StudioClip,
  localStart: number,
  localEnd: number
): { text: string; words: WordTiming[] } | null {
  if (clip.kind !== "subtitle") return { text: clip.text, words: clip.words };
  const sliced = sliceSubtitleContent(clip, localStart, localEnd);
  if (clip.words.length > 0 && sliced.words.length === 0) return null;
  if (!sliced.text.trim()) return null;
  return sliced;
}

export function rippleCutRanges(
  clips: StudioClip[],
  ranges: [number, number][],
  lockedTrackIds: Set<string> = new Set(),
  primaryTrackId = "v1",
  microFadeSec = 0,
  syncLinked = true
): StudioClip[] {
  const safeMicroFade = Math.max(0, Math.min(0.12, microFadeSec));
  const clampFade = (val: number, dur: number) =>
    Number(Math.min(Math.max(0, val), Math.max(0, dur * 0.42)).toFixed(3));
  const ordered = [...ranges].sort((a, b) => b[0] - a[0]);
  let result = clips;
  for (const [rs, re] of ordered) {
    const gap = re - rs;
    if (gap <= 0.04) continue;
    const primaryIds = new Set(result.filter((c) => c.trackId === primaryTrackId).map((c) => c.id));
    const linkedToPrimary = syncLinked
      ? new Set(
          result
            .filter((c) => (c.linkedClipId && primaryIds.has(c.linkedClipId)) || (primaryIds.has(c.id) && c.linkedClipId))
            .flatMap((c) => [c.id, ...(c.linkedClipId ? [c.linkedClipId] : [])])
        )
      : new Set<string>();
    const idRemapLeft = new Map<string, string>();
    const idRemapRight = new Map<string, string>();
    const next: StudioClip[] = [];
    for (const c of result) {
      if (lockedTrackIds.has(c.trackId)) {
        next.push(c);
        continue;
      }
      const ce = c.timelineStart + c.duration;
      const isPrimaryOrLinked = c.trackId === primaryTrackId || linkedToPrimary.has(c.id);
      const isSfxHit = c.kind === "audio" && (c.isSfx || c.audioRole === "sfx" || c.name.startsWith("SFX ·"));
      // When cutting on the primary video track (even if != "v1"), sync subtitles, text, voiceovers & overlays (T-5, T-8)
      const shouldCut =
        isPrimaryOrLinked ||
        c.kind === "subtitle" ||
        c.kind === "text" ||
        (c.kind === "audio" && Boolean(c.isVoice)) ||
        c.kind === "video" ||
        c.kind === "image";
      const isShiftOnly = !shouldCut && isSfxHit;
      if (isShiftOnly) {
        if (c.timelineStart >= rs - 0.01 && ce <= re + 0.01) {
          continue;
        }
        if (c.timelineStart >= re - 0.01) {
          next.push({ ...c, timelineStart: Math.max(0, Number((c.timelineStart - gap).toFixed(3))) });
        } else {
          next.push(c);
        }
        continue;
      }
      if (!shouldCut || ce <= rs + 0.01) {
        next.push(c);
        continue;
      }
      if (c.timelineStart >= re - 0.01) {
        next.push({ ...c, timelineStart: Math.max(0, Number((c.timelineStart - gap).toFixed(3))) });
      } else if (c.timelineStart >= rs - 0.01 && ce <= re + 0.01) {
        // Removed entirely inside cut range
      } else if (c.timelineStart < rs && ce > re) {
        const speed = c.speed || 1;
        const isMedia = c.kind === "video" || c.kind === "audio";
        const leftDur = Number((rs - c.timelineStart).toFixed(3));
        const rightDur = Number((ce - re).toFixed(3));
        const leftId = makeClipId(c.kind);
        const rightId = makeClipId(c.kind);
        if (leftDur >= 0.05) {
          const subL = slicedSubtitlePatch(c, 0, leftDur);
          if (subL) {
            idRemapLeft.set(c.id, leftId);
            const hasAudioL = c.kind === "audio" || (c.kind === "video" && c.hasEmbeddedAudio);
            const fiL = clampFade(c.fadeIn, leftDur);
            const foL = hasAudioL && safeMicroFade > 0 ? clampFade(safeMicroFade, leftDur) : 0;
            next.push({
              ...c,
              id: leftId,
              duration: leftDur,
              fadeIn: fiL,
              fadeOut: foL,
              sourceStart: isMedia && c.reversed
                ? Number((c.sourceStart + (c.duration - leftDur) * speed).toFixed(3))
                : c.sourceStart,
              text: subL.text,
              words: subL.words,
              beats: sliceBeats(c.beats, 0, leftDur),
              keyframes: sliceKeyframes(c, 0, leftDur),
            });
          }
        }
        if (rightDur >= 0.05) {
          const trimOffset = re - c.timelineStart;
          const subR = slicedSubtitlePatch(c, trimOffset, c.duration);
          if (subR) {
            idRemapRight.set(c.id, rightId);
            const hasAudioR = c.kind === "audio" || (c.kind === "video" && c.hasEmbeddedAudio);
            const fiR = hasAudioR && safeMicroFade > 0 ? clampFade(safeMicroFade, rightDur) : 0;
            const foR = clampFade(c.fadeOut, rightDur);
            next.push({
              ...c,
              id: rightId,
              timelineStart: Number(rs.toFixed(3)),
              duration: rightDur,
              fadeIn: fiR,
              fadeOut: foR,
              sourceStart: isMedia
                ? c.reversed
                  ? c.sourceStart
                  : Number((c.sourceStart + trimOffset * speed).toFixed(3))
                : 0,
              text: subR.text,
              words: subR.words,
              beats: sliceBeats(c.beats, trimOffset, c.duration),
              keyframes: sliceKeyframes(c, trimOffset, c.duration),
              transitionIn: "none",
            });
          }
        }
      } else if (c.timelineStart < rs) {
        const newDur = Number((rs - c.timelineStart).toFixed(3));
        if (newDur >= 0.05) {
          const subL = slicedSubtitlePatch(c, 0, newDur);
          if (subL) {
            const hasAudioL = c.kind === "audio" || (c.kind === "video" && c.hasEmbeddedAudio);
            const fiL = clampFade(c.fadeIn, newDur);
            // Internal cut at rs must NOT inherit original long fadeOut (T-4)
            const foL = hasAudioL && safeMicroFade > 0 ? clampFade(safeMicroFade, newDur) : 0;
            next.push({
              ...c,
              duration: newDur,
              fadeIn: fiL,
              fadeOut: foL,
              sourceStart: c.kind === "video" || c.kind === "audio"
                ? c.reversed
                  ? Number((c.sourceStart + (c.duration - newDur) * (c.speed || 1)).toFixed(3))
                  : c.sourceStart
                : 0,
              text: subL.text,
              words: subL.words,
              beats: sliceBeats(c.beats, 0, newDur),
              keyframes: sliceKeyframes(c, 0, newDur),
            });
          }
        }
      } else {
        const speed = c.speed || 1;
        const trimL = re - c.timelineStart;
        const newDur = Number((ce - re).toFixed(3));
        const isMedia = c.kind === "video" || c.kind === "audio";
        if (newDur >= 0.05) {
          const subR = slicedSubtitlePatch(c, trimL, c.duration);
          if (subR) {
            const hasAudioR = c.kind === "audio" || (c.kind === "video" && c.hasEmbeddedAudio);
            // Internal cut at re must NOT inherit original long fadeIn (T-4)
            const fiR = hasAudioR && safeMicroFade > 0 ? clampFade(safeMicroFade, newDur) : 0;
            const foR = clampFade(c.fadeOut, newDur);
            next.push({
              ...c,
              timelineStart: Number(rs.toFixed(3)),
              duration: newDur,
              fadeIn: fiR,
              fadeOut: foR,
              sourceStart: isMedia
                ? c.reversed
                  ? c.sourceStart
                  : Number((c.sourceStart + trimL * speed).toFixed(3))
                : 0,
              text: subR.text,
              words: subR.words,
              beats: sliceBeats(c.beats, trimL, c.duration),
              keyframes: sliceKeyframes(c, trimL, c.duration),
              transitionIn: "none",
            });
          }
        }
      }
    }
    const leftNewIds = new Set(idRemapLeft.values());
    const rightNewIds = new Set(idRemapRight.values());
    const existingIds = new Set(next.map((o) => o.id));
    result = next.map((c) => {
      if (!c.linkedClipId) return c;
      if (idRemapLeft.has(c.linkedClipId) && leftNewIds.has(c.id)) {
        return { ...c, linkedClipId: idRemapLeft.get(c.linkedClipId) };
      }
      if (idRemapRight.has(c.linkedClipId) && rightNewIds.has(c.id)) {
        return { ...c, linkedClipId: idRemapRight.get(c.linkedClipId) };
      }
      return existingIds.has(c.linkedClipId) ? c : { ...c, linkedClipId: undefined };
    });
  }
  return result;
}

export function isOverlapTransition(t: StudioClip["transitionIn"]): boolean {
  return t === "dissolve" || t === "slideleft" || t === "slideright" || t === "slideup" || t === "zoom";
}

export function findAdjacentCutPairs(
  clips: StudioClip[],
  trackId: string,
  maxGapSec = 0.15
): { prev: StudioClip; next: StudioClip; cutTime: number }[] {
  const sorted = clips
    .filter((c) => c.trackId === trackId && (c.kind === "video" || c.kind === "image"))
    .sort((a, b) => a.timelineStart - b.timelineStart);
  const out: { prev: StudioClip; next: StudioClip; cutTime: number }[] = [];
  for (let i = 0; i < sorted.length - 1; i++) {
    const prev = sorted[i];
    const next = sorted[i + 1];
    const gap = next.timelineStart - (prev.timelineStart + prev.duration);
    if (Math.abs(gap) <= maxGapSec) {
      out.push({ prev, next, cutTime: next.timelineStart });
    }
  }
  return out;
}

export function shiftChaptersForRanges(
  chapters: StudioChapter[] | undefined,
  ranges: [number, number][]
): StudioChapter[] {
  if (!chapters || chapters.length === 0) return [];
  const ordered = [...ranges].filter(([s, e]) => e - s > 0.04).sort((a, b) => b[0] - a[0]);
  if (ordered.length === 0) return chapters;
  const out: StudioChapter[] = [];
  for (const ch of chapters) {
    let t = ch.time;
    let dropped = false;
    for (const [rs, re] of ordered) {
      if (t >= rs + 0.05 && t < re - 0.02) {
        dropped = true;
        break;
      }
      if (t >= re - 0.02) {
        t = Math.max(0, t - (re - rs));
      }
    }
    if (!dropped) out.push({ ...ch, time: Number(t.toFixed(3)) });
  }
  return out.sort((a, b) => a.time - b.time);
}

export function shiftBlurRegionsForRanges(
  regions: StudioBlurRegion[] | undefined,
  ranges: [number, number][]
): StudioBlurRegion[] {
  if (!regions || regions.length === 0) return [];
  const ordered = [...ranges].filter(([s, e]) => e - s > 0.04).sort((a, b) => b[0] - a[0]);
  if (ordered.length === 0) return regions;
  const out: StudioBlurRegion[] = [];
  for (const r of regions) {
    let s = r.start;
    let e = r.start + r.duration;
    for (const [rs, re] of ordered) {
      const gap = re - rs;
      if (e <= rs) {
        continue;
      } else if (s >= re) {
        s -= gap;
        e -= gap;
      } else if (s >= rs && e <= re) {
        s = 0;
        e = 0;
        break;
      } else if (s < rs && e > re) {
        e -= gap;
      } else if (s < rs && e <= re) {
        e = rs;
      } else {
        s = rs;
        e = rs + (e - re);
      }
    }
    const dur = e - s;
    if (dur >= 0.2) {
      out.push({
        ...r,
        start: Math.max(0, Number(s.toFixed(3))),
        duration: Number(dur.toFixed(3)),
      });
    }
  }
  return out;
}

export function shiftChaptersForInsert(
  chapters: StudioChapter[] | undefined,
  atTime: number,
  delta: number
): StudioChapter[] {
  if (!chapters || chapters.length === 0 || Math.abs(delta) < 0.005) return chapters ?? [];
  return chapters
    .map((ch) =>
      ch.time >= atTime - 0.02
        ? { ...ch, time: Math.max(0, Number((ch.time + delta).toFixed(3))) }
        : ch
    )
    .sort((a, b) => a.time - b.time);
}

export function shiftBlurRegionsForInsert(
  regions: StudioBlurRegion[] | undefined,
  atTime: number,
  delta: number
): StudioBlurRegion[] {
  if (!regions || regions.length === 0 || Math.abs(delta) < 0.005) return regions ?? [];
  const out: StudioBlurRegion[] = [];
  for (const r of regions) {
    const s = r.start;
    const e = r.start + r.duration;
    if (s >= atTime - 0.02) {
      out.push({ ...r, start: Math.max(0, Number((s + delta).toFixed(3))) });
    } else if (e > atTime + 0.02) {
      const nextDur = Math.max(0.2, r.duration + delta);
      out.push({ ...r, duration: Number(nextDur.toFixed(3)) });
    } else {
      out.push(r);
    }
  }
  return out;
}

export interface ClipStyleClipboard {
  sourceKind: StudioClip["kind"];
  sourceLabel: string;
  visual?: Partial<
    Pick<
      StudioClip,
      | "scale"
      | "posX"
      | "posY"
      | "opacity"
      | "rotation"
      | "flipH"
      | "cropX"
      | "cropY"
      | "cropW"
      | "cropH"
      | "transitionIn"
      | "transitionDur"
      | "motion"
      | "mask"
      | "chromaEnabled"
      | "chromaColor"
      | "chromaSimilarity"
      | "chromaBlend"
      | "colorAdjust"
      | "stabilize"
    >
  >;
  audio?: Partial<Pick<StudioClip, "volume" | "fadeIn" | "fadeOut" | "voiceEq" | "voiceEffect">>;
  text?: Partial<
    Pick<
      StudioClip,
      | "fontSize"
      | "fontFamily"
      | "fontWeight"
      | "textAlign"
      | "color"
      | "bgColor"
      | "bgOpacity"
      | "fadeIn"
      | "fadeOut"
      | "rotation"
      | "opacity"
      | "posX"
      | "posY"
    >
  >;
}

export function extractClipStyle(clip: StudioClip): ClipStyleClipboard {
  const out: ClipStyleClipboard = {
    sourceKind: clip.kind,
    sourceLabel: clip.text?.trim() || clip.name,
  };
  if (clip.kind === "video" || clip.kind === "image") {
    const visual: NonNullable<ClipStyleClipboard["visual"]> = {};
    if (Math.abs(clip.scale - 1) > 0.005) visual.scale = clip.scale;
    if (Math.abs(clip.posX - 50) > 0.2) visual.posX = clip.posX;
    if (Math.abs(clip.posY - 50) > 0.2) visual.posY = clip.posY;
    if (clip.opacity < 0.995) visual.opacity = clip.opacity;
    if (clip.rotation % 360 !== 0) visual.rotation = clip.rotation;
    if (clip.flipH) visual.flipH = clip.flipH;
    if (isClipCropped(clip)) {
      visual.cropX = clip.cropX;
      visual.cropY = clip.cropY;
      visual.cropW = clip.cropW;
      visual.cropH = clip.cropH;
    }
    if (clip.transitionIn !== "none") {
      visual.transitionIn = clip.transitionIn;
      visual.transitionDur = clip.transitionDur;
    }
    if (clip.motion !== "none") visual.motion = clip.motion;
    if (clip.mask !== "none") visual.mask = clip.mask;
    if (clip.chromaEnabled) {
      visual.chromaEnabled = clip.chromaEnabled;
      visual.chromaColor = clip.chromaColor;
      visual.chromaSimilarity = clip.chromaSimilarity;
      visual.chromaBlend = clip.chromaBlend;
    }
    if (clip.colorAdjust) visual.colorAdjust = { ...clip.colorAdjust };
    if (clip.stabilize) visual.stabilize = true;
    if (Object.keys(visual).length > 0) out.visual = visual;
  }
  if (clip.kind === "audio" || (clip.kind === "video" && clip.hasEmbeddedAudio)) {
    const audio: NonNullable<ClipStyleClipboard["audio"]> = {};
    if (Math.abs(clip.volume - 1) > 0.01) audio.volume = clip.volume;
    if (clip.fadeIn > 0.01) audio.fadeIn = clip.fadeIn;
    if (clip.fadeOut > 0.01) audio.fadeOut = clip.fadeOut;
    if (clip.voiceEq !== "none") audio.voiceEq = clip.voiceEq;
    if (clip.voiceEffect !== "none") audio.voiceEffect = clip.voiceEffect;
    if (Object.keys(audio).length > 0) out.audio = audio;
  }
  if (clip.kind === "text") {
    out.text = {
      fontSize: clip.fontSize,
      fontFamily: clip.fontFamily,
      fontWeight: clip.fontWeight,
      textAlign: clip.textAlign,
      color: clip.color,
      bgColor: clip.bgColor,
      bgOpacity: clip.bgOpacity,
      fadeIn: clip.fadeIn,
      fadeOut: clip.fadeOut,
      rotation: clip.rotation,
      opacity: clip.opacity,
      posX: clip.posX,
      posY: clip.posY,
    };
  }
  return out;
}

export function applyClipStyle(target: StudioClip, style: ClipStyleClipboard): StudioClip | null {
  let changed = false;
  let next: StudioClip = target;
  if (style.visual && Object.keys(style.visual).length > 0 && (target.kind === "video" || target.kind === "image")) {
    const { stabilize, colorAdjust, ...rest } = style.visual;
    next = {
      ...next,
      ...rest,
      ...(colorAdjust !== undefined ? { colorAdjust: colorAdjust ? { ...colorAdjust } : null } : {}),
      ...(target.kind === "video" && stabilize !== undefined ? { stabilize } : {}),
    };
    changed = true;
  }
  if (style.audio && Object.keys(style.audio).length > 0 && (target.kind === "audio" || (target.kind === "video" && target.hasEmbeddedAudio))) {
    next = { ...next, ...style.audio };
    changed = true;
  }
  if (style.text && target.kind === "text") {
    next = { ...next, ...style.text };
    changed = true;
  }
  return changed ? next : null;
}
