import type { StudioClip, StudioClipKind, StudioMediaAsset, StudioTrack, StudioTrackKind } from "../types/studio";

export function isClipCompatibleWithTrack(clipKind: StudioClipKind, trackKind: StudioTrackKind): boolean {
  if (clipKind === "audio") return trackKind === "audio";
  if (clipKind === "text") return trackKind === "text";
  if (clipKind === "subtitle") return trackKind === "subtitle";
  return trackKind === "video";
}

export function trackReorderGroup(track: StudioTrack): "overlay" | "audio" | null {
  if (track.kind === "video" && track.id !== "v1") return "overlay";
  if (track.kind === "audio") return "audio";
  return null;
}

export function reorderTracksInGroup(
  tracks: StudioTrack[],
  fromId: string,
  toId: string
): StudioTrack[] {
  if (fromId === toId) return tracks;
  const fromIdx = tracks.findIndex((t) => t.id === fromId);
  const toIdx = tracks.findIndex((t) => t.id === toId);
  if (fromIdx < 0 || toIdx < 0) return tracks;
  const gFrom = trackReorderGroup(tracks[fromIdx]);
  const gTo = trackReorderGroup(tracks[toIdx]);
  if (!gFrom || gFrom !== gTo) return tracks;

  const next = [...tracks];
  const [moved] = next.splice(fromIdx, 1);
  next.splice(toIdx, 0, moved);
  return next;
}

export function hasOverlapOnTrack(
  start: number,
  duration: number,
  trackId: string,
  clips: StudioClip[],
  excludeIds: Set<string>
): boolean {
  const end = start + duration;
  return clips.some((c) => {
    if (c.trackId !== trackId || excludeIds.has(c.id)) return false;
    return c.timelineStart < end - 0.005 && c.timelineStart + c.duration > start + 0.005;
  });
}

export function findFreeStartOnTrack(
  desiredStart: number,
  duration: number,
  trackId: string,
  clips: StudioClip[],
  excludeIds: Set<string>
): number {
  const safeStart = Math.max(0, Number(desiredStart.toFixed(3)));
  const lane = clips
    .filter((c) => c.trackId === trackId && !excludeIds.has(c.id))
    .sort((a, b) => a.timelineStart - b.timelineStart);

  if (lane.length === 0) return safeStart;

  const overlapsAt = (s: number) =>
    lane.some((c) => c.timelineStart < s + duration - 0.005 && c.timelineStart + c.duration > s + 0.005);

  if (!overlapsAt(safeStart)) return safeStart;

  const candidates: number[] = [];
  if (lane[0].timelineStart >= duration - 0.005) {
    candidates.push(0, Math.max(0, lane[0].timelineStart - duration));
  }
  for (let i = 0; i < lane.length; i++) {
    const after = Number((lane[i].timelineStart + lane[i].duration).toFixed(3));
    if (!overlapsAt(after)) candidates.push(after);
    if (i > 0) {
      const before = Number((lane[i].timelineStart - duration).toFixed(3));
      if (before >= 0 && !overlapsAt(before)) candidates.push(before);
    }
  }
  if (candidates.length === 0) {
    const last = lane[lane.length - 1];
    return Number((last.timelineStart + last.duration).toFixed(3));
  }
  let best = candidates[0];
  let bestDist = Math.abs(best - safeStart);
  for (const c of candidates) {
    const d = Math.abs(c - safeStart);
    if (d < bestDist) {
      best = c;
      bestDist = d;
    }
  }
  return best;
}

export function mergeMediaAsset(
  bin: StudioMediaAsset[] | undefined,
  asset: StudioMediaAsset
): StudioMediaAsset[] {
  const list = bin ? [...bin] : [];
  const idx = list.findIndex((a) => a.src === asset.src);
  if (idx >= 0) {
    const prev = list[idx];
    const mergedFp =
      prev.fingerprint || asset.fingerprint
        ? {
            originalName: asset.fingerprint?.originalName ?? prev.fingerprint?.originalName,
            sizeBytes: asset.fingerprint?.sizeBytes ?? prev.fingerprint?.sizeBytes,
            durationSec: asset.fingerprint?.durationSec ?? prev.fingerprint?.durationSec,
            width: asset.fingerprint?.width ?? prev.fingerprint?.width,
            height: asset.fingerprint?.height ?? prev.fingerprint?.height,
          }
        : undefined;
    list[idx] = { ...prev, ...asset, ...(mergedFp ? { fingerprint: mergedFp } : {}) };
    return list;
  }
  return [asset, ...list];
}

export function deriveMediaLibrary(
  clips: StudioClip[],
  bin: StudioMediaAsset[] | undefined
): Array<StudioMediaAsset & { count: number; firstId: string | null; firstStart: number }> {
  const map = new Map<string, StudioMediaAsset & { count: number; firstId: string | null; firstStart: number }>();
  for (const a of bin ?? []) {
    map.set(a.src, { ...a, count: 0, firstId: null, firstStart: 0 });
  }
  for (const c of clips) {
    if (!c.src || c.kind === "subtitle" || c.kind === "text") continue;
    const prev = map.get(c.src);
    if (prev) {
      prev.count += 1;
      if (!prev.firstId || c.timelineStart < prev.firstStart) {
        prev.firstId = c.id;
        prev.firstStart = c.timelineStart;
      }
      if (!prev.duration && c.sourceDuration) prev.duration = c.sourceDuration;
      if (!prev.width && c.sourceWidth) prev.width = c.sourceWidth;
      if (!prev.height && c.sourceHeight) prev.height = c.sourceHeight;
      if (prev.hasAudio === undefined && c.kind === "video") prev.hasAudio = c.hasEmbeddedAudio;
    } else {
      map.set(c.src, {
        src: c.src,
        name: c.name,
        kind: c.kind === "audio" ? "audio" : c.kind === "image" ? "image" : "video",
        duration: c.sourceDuration || c.duration,
        width: c.sourceWidth,
        height: c.sourceHeight,
        hasAudio: c.kind === "video" ? c.hasEmbeddedAudio : undefined,
        count: 1,
        firstId: c.id,
        firstStart: c.timelineStart,
      });
    }
  }
  return Array.from(map.values());
}

export function computeDropTimeFromClientX(
  clientX: number,
  laneRectLeft: number,
  pxPerSec: number
): number {
  return Math.max(0, Number(((clientX - laneRectLeft) / Math.max(1, pxPerSec)).toFixed(2)));
}

export function computePosPctFromClient(
  clientX: number,
  clientY: number,
  rect: DOMRect
): { posX: number; posY: number } {
  const posX = Math.max(0, Math.min(100, ((clientX - rect.left) / Math.max(1, rect.width)) * 100));
  const posY = Math.max(0, Math.min(100, ((clientY - rect.top) / Math.max(1, rect.height)) * 100));
  return { posX: Number(posX.toFixed(1)), posY: Number(posY.toFixed(1)) };
}
