import { sanitizeClipColor } from "./studioColor";
import { scaleKeyframesForDuration } from "./studioKeyframes";
import {
  DEFAULT_CLIP_FX,
  DEFAULT_EXPORT_OPTIONS,
  DEFAULT_SUB_STYLE,
  EMPTY_STUDIO_PROJECT,
  getProjectDuration,
  type StudioBlurRegion,
  type StudioChapter,
  type StudioClip,
  type StudioExportOptions,
  type StudioLookPreset,
  type StudioMediaAsset,
  type StudioMediaFingerprint,
  type StudioProject,
  type StudioSubMeta,
  type StudioWatermark,
} from "../types/studio";

export const AUTOSAVE_KEY = "aura-studio-autosave-v1";
export const AUTOSAVE_DISK_ONLY_KEY = "aura-studio-autosave-disk-only-v1";
export const AUTOSAVE_SID_KEY = "dory-studio-autosave-sid-v1";
export const PROJECT_PATH_KEY = "aura-studio-project-path-v1";
export const PRESETS_KEY = "aura-studio-presets-v1";

export function clearLocalAutosave(): void {
  try {
    localStorage.removeItem(AUTOSAVE_KEY);
    localStorage.removeItem(AUTOSAVE_DISK_ONLY_KEY);
    localStorage.removeItem("aura-studio-autosave-dirty");
    localStorage.removeItem(PROJECT_PATH_KEY);
    localStorage.removeItem(AUTOSAVE_SID_KEY);
  } catch {
    // Non-fatal
  }
}

function numOr(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

export function sanitizeFingerprint(raw: unknown): StudioMediaFingerprint | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const obj = raw as Record<string, unknown>;
  const fp: StudioMediaFingerprint = {};
  if (typeof obj.originalName === "string" && obj.originalName.trim()) {
    fp.originalName = obj.originalName.trim();
  }
  if (typeof obj.sizeBytes === "number" && Number.isFinite(obj.sizeBytes) && obj.sizeBytes > 0) {
    fp.sizeBytes = Math.round(obj.sizeBytes);
  }
  if (typeof obj.durationSec === "number" && Number.isFinite(obj.durationSec) && obj.durationSec > 0) {
    fp.durationSec = Number(obj.durationSec.toFixed(3));
  }
  if (typeof obj.width === "number" && Number.isFinite(obj.width) && obj.width > 0) {
    fp.width = Math.round(obj.width);
  }
  if (typeof obj.height === "number" && Number.isFinite(obj.height) && obj.height > 0) {
    fp.height = Math.round(obj.height);
  }
  return Object.keys(fp).length > 0 ? fp : undefined;
}

export function mergeMediaFingerprint(
  base: StudioMediaFingerprint | undefined,
  next: StudioMediaFingerprint | undefined
): StudioMediaFingerprint | undefined {
  const b = sanitizeFingerprint(base);
  const n = sanitizeFingerprint(next);
  if (!b && !n) return undefined;
  return sanitizeFingerprint({
    originalName: n?.originalName ?? b?.originalName,
    sizeBytes: n?.sizeBytes ?? b?.sizeBytes,
    durationSec: n?.durationSec ?? b?.durationSec,
    width: n?.width ?? b?.width,
    height: n?.height ?? b?.height,
  });
}

export function doesMediaFingerprintMatch(
  clip: StudioClip,
  next: StudioMediaAsset
): boolean {
  const oldSize = clip.fingerprint?.sizeBytes;
  const newSize = next.fingerprint?.sizeBytes;
  const hasBothSizes =
    typeof oldSize === "number" && oldSize > 0 && typeof newSize === "number" && newSize > 0;
  if (hasBothSizes && oldSize !== newSize) {
    return false;
  }

  const oldW = clip.sourceWidth ?? clip.fingerprint?.width;
  const oldH = clip.sourceHeight ?? clip.fingerprint?.height;
  const newW = next.width ?? next.fingerprint?.width;
  const newH = next.height ?? next.fingerprint?.height;
  const hasBothDims =
    typeof oldW === "number" && oldW > 0 && typeof oldH === "number" && oldH > 0 &&
    typeof newW === "number" && newW > 0 && typeof newH === "number" && newH > 0;
  if (hasBothDims && (oldW !== newW || oldH !== newH)) {
    return false;
  }

  const oldDur = clip.sourceDuration || clip.fingerprint?.durationSec || 0;
  const newDur = next.duration || next.fingerprint?.durationSec || 0;
  const isTimed = clip.kind === "video" || clip.kind === "audio";
  const hasBothDurs = isTimed && oldDur > 0 && newDur > 0;
  if (hasBothDurs && Math.abs(oldDur - newDur) > 0.15) {
    return false;
  }

  if (clip.kind === "image") {
    return hasBothSizes || (hasBothDims && Boolean(clip.fingerprint?.originalName && next.fingerprint?.originalName && clip.fingerprint.originalName.toLowerCase() === next.fingerprint.originalName.toLowerCase()));
  }
  if (clip.kind === "video") {
    // Require strong agreement: matching size (with compatible dims/dur) OR both matching duration AND resolution
    if (hasBothSizes && (hasBothDurs || hasBothDims)) return true;
    return hasBothDurs && hasBothDims;
  }
  return hasBothSizes && hasBothDurs;
}

export function sanitizeClip(raw: Partial<StudioClip>): StudioClip {
  const cropX = Math.min(0.9, Math.max(0, numOr(raw.cropX, 0)));
  const cropY = Math.min(0.9, Math.max(0, numOr(raw.cropY, 0)));
  const cropW = Math.min(1 - cropX, Math.max(0.08, numOr(raw.cropW, 1 - cropX)));
  const cropH = Math.min(1 - cropY, Math.max(0.08, numOr(raw.cropH, 1 - cropY)));
  const normRot = ((Math.round(numOr(raw.rotation, 0)) % 360) + 360) % 360;
  return {
    ...DEFAULT_CLIP_FX,
    ...raw,
    id: typeof raw.id === "string" && raw.id.trim() ? raw.id : `clip-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    trackId: typeof raw.trackId === "string" ? raw.trackId : "v1",
    kind: raw.kind ?? "video",
    name: typeof raw.name === "string" ? raw.name : "Clip",
    src: typeof raw.src === "string" ? raw.src : "",
    text: typeof raw.text === "string" ? raw.text : "",
    timelineStart: Math.max(0, numOr(raw.timelineStart, 0)),
    duration: Math.max(0.1, numOr(raw.duration, 1)),
    sourceStart: Math.max(0, numOr(raw.sourceStart, 0)),
    sourceDuration: Math.max(0, numOr(raw.sourceDuration, 0)),
    speed: Math.min(2, Math.max(0.5, numOr(raw.speed, 1))),
    volume: Math.min(2, Math.max(0, numOr(raw.volume, 1))),
    muted: Boolean(raw.muted),
    hasEmbeddedAudio: Boolean(raw.hasEmbeddedAudio),
    scale: Math.min(3.5, Math.max(0.15, numOr(raw.scale, 1))),
    posX: Math.min(250, Math.max(-150, numOr(raw.posX, 50))),
    posY: Math.min(250, Math.max(-150, numOr(raw.posY, 50))),
    opacity: Math.min(1, Math.max(0, numOr(raw.opacity, 1))),
    bgOpacity: raw.bgOpacity !== undefined ? Math.min(1, Math.max(0, numOr(raw.bgOpacity, 0.65))) : undefined,
    color: typeof raw.color === "string" ? raw.color : "#FFFFFF",
    fontSize: Math.max(14, Math.min(96, Math.round(numOr(raw.fontSize, 32)))),
    words: Array.isArray(raw.words)
      ? raw.words.filter((w) => Boolean(w && typeof w.word === "string" && Number.isFinite(w.start) && Number.isFinite(w.end)))
      : [],
    cropX,
    cropY,
    cropW,
    cropH,
    transitionDur: Math.min(2, Math.max(0.15, numOr(raw.transitionDur, 0.5))),
    fadeIn: Math.max(0, numOr(raw.fadeIn, 0)),
    fadeOut: Math.max(0, numOr(raw.fadeOut, 0)),
    rotation: normRot,
    flipH: Boolean(raw.flipH),
    reversed: Boolean(raw.reversed),
    chromaEnabled: Boolean(raw.chromaEnabled),
    chromaColor: typeof raw.chromaColor === "string" ? raw.chromaColor : "#00FF00",
    chromaSimilarity: Math.min(0.55, Math.max(0.05, numOr(raw.chromaSimilarity, 0.22))),
    chromaBlend: Math.min(0.35, Math.max(0, numOr(raw.chromaBlend, 0.08))),
    keyframes: Array.isArray(raw.keyframes)
      ? raw.keyframes
          .filter(
            (k) =>
              Boolean(k) &&
              typeof k.time === "number" &&
              Number.isFinite(k.time) &&
              typeof k.value === "number" &&
              Number.isFinite(k.value) &&
              typeof k.prop === "string" &&
              (k.prop === "posX" || k.prop === "posY" || k.prop === "scale" || k.prop === "opacity" || k.prop === "volume")
          )
          .map((k) => ({
            ...k,
            id: typeof k.id === "string" && k.id.trim() ? k.id : `kf-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            time: Math.max(0, k.time),
            easing:
              k.easing === "linear" || k.easing === "ease-in" || k.easing === "ease-out" || k.easing === "ease-in-out"
                ? k.easing
                : "ease-in-out",
          }))
      : [],
    bgMaskPath: typeof raw.bgMaskPath === "string" && raw.bgMaskPath ? raw.bgMaskPath : null,
    bgMaskSourceStart:
      typeof raw.bgMaskSourceStart === "number" && Number.isFinite(raw.bgMaskSourceStart)
        ? Math.max(0, raw.bgMaskSourceStart)
        : null,
    bgMaskSourceDuration:
      typeof raw.bgMaskSourceDuration === "number" && Number.isFinite(raw.bgMaskSourceDuration)
        ? Math.max(0, raw.bgMaskSourceDuration)
        : null,
    colorAdjust: sanitizeClipColor(raw.colorAdjust),
    stabilize: Boolean(raw.stabilize),
    edited: raw.edited ? true : undefined,
    fingerprint: (() => {
      const explicit = sanitizeFingerprint(raw.fingerprint);
      const srcStr = typeof raw.src === "string" ? raw.src.trim() : "";
      if (!srcStr && !explicit) return undefined;
      const inferredDur =
        typeof raw.sourceDuration === "number" && Number.isFinite(raw.sourceDuration) && raw.sourceDuration > 0
          ? raw.sourceDuration
          : undefined;
      return mergeMediaFingerprint(
        srcStr
          ? {
              originalName: typeof raw.name === "string" && raw.name.trim() ? raw.name.trim() : undefined,
              durationSec: inferredDur,
              width: raw.sourceWidth,
              height: raw.sourceHeight,
            }
          : undefined,
        explicit
      );
    })(),
  };
}

export function sanitizeProject(parsed: Partial<StudioProject>): StudioProject {
  const validTracks = Array.isArray(parsed.tracks)
    ? parsed.tracks.filter((t) => Boolean(t && typeof t.id === "string" && typeof t.kind === "string"))
    : [];
  const tracks = validTracks.length > 0 ? validTracks : EMPTY_STUDIO_PROJECT.tracks;
  const trackIds = new Set(tracks.map((t) => t.id));
  const fallbackTrackFor = (kind: StudioClip["kind"]): string | null => {
    const desired =
      kind === "audio" ? "audio" : kind === "text" ? "text" : kind === "subtitle" ? "subtitle" : "video";
    return tracks.find((t) => t.kind === desired)?.id ?? tracks[0]?.id ?? null;
  };
  const clips = Array.isArray(parsed.clips)
    ? parsed.clips
        .map(sanitizeClip)
        .map((c) => {
          if (trackIds.has(c.trackId)) return c;
          const fb = fallbackTrackFor(c.kind);
          return fb ? { ...c, trackId: fb } : null;
        })
        .filter((c): c is StudioClip => c !== null)
    : [];
  const rawIn = typeof parsed.rangeIn === "number" && Number.isFinite(parsed.rangeIn) ? Math.max(0, parsed.rangeIn) : null;
  const rawOut = typeof parsed.rangeOut === "number" && Number.isFinite(parsed.rangeOut) ? Math.max(0, parsed.rangeOut) : null;
  const validRange = rawIn !== null && rawOut !== null && rawOut > rawIn + 0.1;
  const safeRangeIn = validRange ? rawIn : rawOut === null ? rawIn : null;
  const safeRangeOut = validRange ? rawOut : rawIn === null ? rawOut : null;
  return {
    ...EMPTY_STUDIO_PROJECT,
    ...parsed,
    name: typeof parsed.name === "string" && parsed.name.trim() ? parsed.name.trim() : "Proyecto sin título",
    brightness: numOr(parsed.brightness, 0),
    contrast: numOr(parsed.contrast, 1),
    saturation: numOr(parsed.saturation, 1),
    temperature: numOr(parsed.temperature, 0),
    tint: numOr(parsed.tint, 0),
    sharpness: numOr(parsed.sharpness, 0),
    shadows: numOr(parsed.shadows, 0),
    highlights: numOr(parsed.highlights, 0),
    lutPath: typeof parsed.lutPath === "string" && parsed.lutPath ? parsed.lutPath : null,
    rangeIn: safeRangeIn,
    rangeOut: safeRangeOut,
    beatMarkers: Array.isArray(parsed.beatMarkers)
      ? parsed.beatMarkers.filter((b) => typeof b === "number" && Number.isFinite(b))
      : [],
    chapters: Array.isArray(parsed.chapters)
      ? parsed.chapters
          .filter((ch): ch is StudioChapter => Boolean(ch && typeof ch.id === "string" && Number.isFinite(ch.time)))
          .map((ch) => ({
            id: ch.id,
            time: Math.max(0, numOr(ch.time, 0)),
            label: typeof ch.label === "string" && ch.label.trim() ? ch.label.trim() : "Capítulo",
          }))
          .sort((a, b) => a.time - b.time)
      : [],
    blurRegions: Array.isArray(parsed.blurRegions)
      ? parsed.blurRegions
          .filter((r): r is StudioBlurRegion => Boolean(r && typeof r.id === "string"))
          .map((r) => ({
            id: r.id,
            label: typeof r.label === "string" && r.label.trim() ? r.label.trim() : "Área oculta",
            mode: r.mode === "pixel" || r.mode === "solid" ? r.mode : "blur",
            shape: r.shape === "circle" ? "circle" : "rect",
            posX: Math.min(100, Math.max(0, numOr(r.posX, 50))),
            posY: Math.min(100, Math.max(0, numOr(r.posY, 50))),
            widthPct: Math.min(100, Math.max(4, numOr(r.widthPct, 24))),
            heightPct: Math.min(100, Math.max(4, numOr(r.heightPct, 18))),
            start: Math.max(0, numOr(r.start, 0)),
            duration: Math.max(0.2, numOr(r.duration, 3)),
            strength: Math.min(10, Math.max(1, numOr(r.strength, 6))),
            color: typeof r.color === "string" && r.color ? r.color : "#090a0d",
          }))
      : [],
    watermark: parsed.watermark && typeof parsed.watermark.path === "string" && parsed.watermark.path.trim()
      ? ({
          path: parsed.watermark.path,
          corner:
            parsed.watermark.corner === "tl" ||
            parsed.watermark.corner === "bl" ||
            parsed.watermark.corner === "br"
              ? parsed.watermark.corner
              : "tr",
          sizePct: Math.min(35, Math.max(5, numOr(parsed.watermark.sizePct, 12))),
          opacity: Math.min(1, Math.max(0.1, numOr(parsed.watermark.opacity, 0.8))),
          marginPct: Math.min(12, Math.max(1, numOr(parsed.watermark.marginPct, 3.5))),
          enabled: parsed.watermark.enabled !== false,
        } satisfies StudioWatermark)
      : null,
    mediaBin: Array.isArray(parsed.mediaBin)
      ? parsed.mediaBin
          .filter(
            (a): a is StudioMediaAsset =>
              Boolean(a && typeof a.src === "string" && a.src.trim() && (a.kind === "video" || a.kind === "image" || a.kind === "audio"))
          )
          .map((a) => ({
            ...a,
            fingerprint: mergeMediaFingerprint(
              {
                originalName: a.name,
                durationSec: a.kind !== "image" && a.duration > 0 ? a.duration : undefined,
                width: a.width,
                height: a.height,
              },
              a.fingerprint
            ),
          }))
      : [],
    exportOptions: parsed.exportOptions
      ? ({
          ...DEFAULT_EXPORT_OPTIONS,
          ...parsed.exportOptions,
          codec:
            parsed.exportOptions.codec === "h264" ||
            parsed.exportOptions.codec === "hevc" ||
            parsed.exportOptions.codec === "av1" ||
            parsed.exportOptions.codec === "prores" ||
            parsed.exportOptions.codec === "copy"
              ? parsed.exportOptions.codec
              : DEFAULT_EXPORT_OPTIONS.codec,
          container:
            parsed.exportOptions.container === "mp4" ||
            parsed.exportOptions.container === "mkv" ||
            parsed.exportOptions.container === "mov"
              ? parsed.exportOptions.container
              : DEFAULT_EXPORT_OPTIONS.container,
          bitDepth:
            parsed.exportOptions.bitDepth === 8 || parsed.exportOptions.bitDepth === 10
              ? parsed.exportOptions.bitDepth
              : DEFAULT_EXPORT_OPTIONS.bitDepth,
          audioCodec:
            parsed.exportOptions.audioCodec === "aac" ||
            parsed.exportOptions.audioCodec === "opus" ||
            parsed.exportOptions.audioCodec === "flac"
              ? parsed.exportOptions.audioCodec
              : DEFAULT_EXPORT_OPTIONS.audioCodec,
          audioExportBitrateKbps:
            parsed.exportOptions.audioExportBitrateKbps === 128 ||
            parsed.exportOptions.audioExportBitrateKbps === 192 ||
            parsed.exportOptions.audioExportBitrateKbps === 256 ||
            parsed.exportOptions.audioExportBitrateKbps === 320
              ? parsed.exportOptions.audioExportBitrateKbps
              : DEFAULT_EXPORT_OPTIONS.audioExportBitrateKbps,
          gifQuality:
            parsed.exportOptions.gifQuality === "standard" ||
            parsed.exportOptions.gifQuality === "high"
              ? parsed.exportOptions.gifQuality
              : DEFAULT_EXPORT_OPTIONS.gifQuality,
          videoBitrateKbps:
            typeof parsed.exportOptions.videoBitrateKbps === "number" &&
            Number.isFinite(parsed.exportOptions.videoBitrateKbps) &&
            parsed.exportOptions.videoBitrateKbps > 0
              ? Math.min(200_000, Math.max(100, Math.round(parsed.exportOptions.videoBitrateKbps)))
              : null,
          audioBitrateKbps:
            parsed.exportOptions.audioBitrateKbps === 128 ||
            parsed.exportOptions.audioBitrateKbps === 192 ||
            parsed.exportOptions.audioBitrateKbps === 256 ||
            parsed.exportOptions.audioBitrateKbps === 320
              ? parsed.exportOptions.audioBitrateKbps
              : DEFAULT_EXPORT_OPTIONS.audioBitrateKbps,
          audioSampleRate:
            parsed.exportOptions.audioSampleRate === 44100 ||
            parsed.exportOptions.audioSampleRate === 48000 ||
            parsed.exportOptions.audioSampleRate === 96000 ||
            parsed.exportOptions.audioSampleRate === null
              ? parsed.exportOptions.audioSampleRate
              : DEFAULT_EXPORT_OPTIONS.audioSampleRate,
          gifFps:
            parsed.exportOptions.gifFps === 10 ||
            parsed.exportOptions.gifFps === 12 ||
            parsed.exportOptions.gifFps === 15 ||
            parsed.exportOptions.gifFps === 20 ||
            parsed.exportOptions.gifFps === 24
              ? parsed.exportOptions.gifFps
              : DEFAULT_EXPORT_OPTIONS.gifFps,
          gifWidth:
            parsed.exportOptions.gifWidth === 360 ||
            parsed.exportOptions.gifWidth === 540 ||
            parsed.exportOptions.gifWidth === 720 ||
            parsed.exportOptions.gifWidth === 960
              ? parsed.exportOptions.gifWidth
              : DEFAULT_EXPORT_OPTIONS.gifWidth,
          outputDir:
            typeof parsed.exportOptions.outputDir === "string" && parsed.exportOptions.outputDir.trim()
              ? parsed.exportOptions.outputDir.trim()
              : null,
          fileStem:
            typeof parsed.exportOptions.fileStem === "string" && parsed.exportOptions.fileStem.trim()
              ? parsed.exportOptions.fileStem.trim()
              : null,
        } satisfies StudioExportOptions)
      : { ...DEFAULT_EXPORT_OPTIONS },
    fps: typeof parsed.fps === "number" && Number.isFinite(parsed.fps) ? Math.min(120, Math.max(12, parsed.fps)) : 30,
    fpsMode: parsed.fpsMode === "custom" ? "custom" : "original",
    subtitleStyle: { ...DEFAULT_SUB_STYLE, ...(parsed.subtitleStyle ?? {}) },
    subMeta:
      parsed.subMeta && typeof parsed.subMeta.model === "string" && parsed.subMeta.model.trim()
        ? ({
            model: parsed.subMeta.model.trim(),
            lang: typeof parsed.subMeta.lang === "string" ? parsed.subMeta.lang : "auto",
            maxWords:
              typeof parsed.subMeta.maxWords === "number" && Number.isFinite(parsed.subMeta.maxWords)
                ? parsed.subMeta.maxWords
                : undefined,
            count:
              typeof parsed.subMeta.count === "number" && Number.isFinite(parsed.subMeta.count)
                ? parsed.subMeta.count
                : undefined,
            generatedAt:
              typeof parsed.subMeta.generatedAt === "number" && Number.isFinite(parsed.subMeta.generatedAt)
                ? parsed.subMeta.generatedAt
                : undefined,
          } satisfies StudioSubMeta)
        : null,
    tracks,
    clips,
  };
}

export function sanitizePreset(raw: Partial<StudioLookPreset>): StudioLookPreset {
  return {
    id: typeof raw.id === "string" ? raw.id : `prs-${Date.now()}`,
    name: typeof raw.name === "string" && raw.name.trim() ? raw.name : "Preset",
    filterPreset: typeof raw.filterPreset === "string" ? raw.filterPreset : "none",
    brightness: numOr(raw.brightness, 0),
    contrast: numOr(raw.contrast, 1),
    saturation: numOr(raw.saturation, 1),
    vignette: Boolean(raw.vignette),
    temperature: numOr(raw.temperature, 0),
    tint: numOr(raw.tint, 0),
    sharpness: numOr(raw.sharpness, 0),
    shadows: numOr(raw.shadows, 0),
    highlights: numOr(raw.highlights, 0),
    lutPath: typeof raw.lutPath === "string" && raw.lutPath ? raw.lutPath : null,
    enhanceVoice: Boolean(raw.enhanceVoice),
    normalizeLufs: Boolean(raw.normalizeLufs),
    autoDucking: Boolean(raw.autoDucking),
    subtitleStyle: { ...DEFAULT_SUB_STYLE, ...(raw.subtitleStyle ?? {}) },
  };
}

export function loadSavedPresets(): StudioLookPreset[] {
  try {
    const raw = localStorage.getItem(PRESETS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(sanitizePreset) : [];
  } catch {
    return [];
  }
}

export function readRecoverableLocalDraft(): {
  project: StudioProject;
  storedSid: string | null;
} | null {
  try {
    const raw = localStorage.getItem(AUTOSAVE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StudioProject>;
    if (!Array.isArray(parsed.tracks) || !Array.isArray(parsed.clips) || parsed.clips.length === 0) {
      return null;
    }
    const storedSid = localStorage.getItem(AUTOSAVE_SID_KEY);
    return { project: sanitizeProject(parsed), storedSid };
  } catch {
    return null;
  }
}

export function loadAutosavedProject(): StudioProject {
  try {
    // Do NOT silently delete drafts missing AUTOSAVE_SID_KEY; let EditorStudioWindow offer recovery.
    if (!localStorage.getItem(AUTOSAVE_SID_KEY)) {
      return EMPTY_STUDIO_PROJECT;
    }
    const raw = localStorage.getItem(AUTOSAVE_KEY);
    if (!raw) return EMPTY_STUDIO_PROJECT;
    const parsed = JSON.parse(raw) as Partial<StudioProject>;
    if (!Array.isArray(parsed.tracks) || !Array.isArray(parsed.clips)) return EMPTY_STUDIO_PROJECT;
    return sanitizeProject(parsed);
  } catch {
    return EMPTY_STUDIO_PROJECT;
  }
}

export function collectProjectPaths(project: StudioProject): string[] {
  const set = new Set<string>();
  for (const c of project.clips) {
    if (c.src && c.src.trim()) set.add(c.src);
    if (c.bgMaskPath && c.bgMaskPath.trim()) set.add(c.bgMaskPath);
  }
  for (const a of project.mediaBin ?? []) {
    if (a.src && a.src.trim()) set.add(a.src);
  }
  if (project.lutPath && project.lutPath.trim()) set.add(project.lutPath);
  if (project.watermark?.enabled && project.watermark.path.trim()) set.add(project.watermark.path);
  return Array.from(set);
}

/** Remaps server relative paths in place (e.g. after transparent on-demand upload) without altering edits or portable relative structure. */
export function remapProjectMediaPaths(
  project: StudioProject,
  pathMap: Map<string, string>
): StudioProject {
  if (pathMap.size === 0) return project;
  let changed = false;
  const mapOne = (p: string): string => {
    const next = pathMap.get(p);
    if (next && next !== p) {
      changed = true;
      return next;
    }
    return p;
  };
  const nextClips = project.clips.map((c) => {
    const nextSrc = c.src ? mapOne(c.src) : c.src;
    if (nextSrc === c.src) return c;
    return { ...c, src: nextSrc };
  });
  const seenBin = new Set<string>();
  const nextBin: StudioMediaAsset[] = [];
  for (const a of project.mediaBin ?? []) {
    const nextSrc = a.src ? mapOne(a.src) : a.src;
    if (seenBin.has(nextSrc)) {
      changed = true;
      continue;
    }
    seenBin.add(nextSrc);
    nextBin.push(nextSrc === a.src ? a : { ...a, src: nextSrc });
  }
  const nextLut = project.lutPath ? mapOne(project.lutPath) : project.lutPath;
  const nextWatermark =
    project.watermark && project.watermark.path
      ? (() => {
          const wp = mapOne(project.watermark!.path);
          return wp === project.watermark!.path ? project.watermark : { ...project.watermark!, path: wp };
        })()
      : project.watermark;
  if (!changed) return project;
  return {
    ...project,
    clips: nextClips,
    mediaBin: nextBin,
    lutPath: nextLut,
    watermark: nextWatermark,
  };
}

export function collectExportRequiredPaths(
  project: StudioProject,
  opts?: { audioOnly?: boolean }
): {
  mediaPaths: string[];
  maskPaths: string[];
  lutPath: string | null;
} {
  const audioOnly = Boolean(opts?.audioOnly);
  const totalDur = getProjectDuration(project.clips);
  const outStart = Math.max(0, Math.min(Math.max(0, totalDur - 0.2), project.rangeIn ?? 0));
  const outEnd = Math.max(outStart + 0.2, Math.min(totalDur, project.rangeOut ?? totalDur));
  const anySolo = project.tracks.some((t) => t.solo);
  const hidden = new Set(project.tracks.filter((t) => t.hidden).map((t) => t.id));
  const muted = new Set(project.tracks.filter((t) => t.muted || (anySolo && !t.solo)).map((t) => t.id));

  const media = new Set<string>();
  const masks = new Set<string>();
  for (const c of project.clips) {
    if (!c.src || !c.src.trim()) continue;
    if (c.timelineStart + c.duration <= outStart || c.timelineStart >= outEnd) continue;
    const isVisual = c.kind === "video" || c.kind === "image";
    const isAudio = c.kind === "audio" || (c.kind === "video" && c.hasEmbeddedAudio);
    const visualActive = !audioOnly && isVisual && !hidden.has(c.trackId);
    const audioActive = isAudio && !c.muted && !muted.has(c.trackId);
    if (visualActive || audioActive) media.add(c.src);
    if (visualActive && c.bgMaskPath && c.bgMaskPath.trim()) masks.add(c.bgMaskPath);
  }
  const lutPath = !audioOnly && project.lutPath && project.lutPath.trim() ? project.lutPath : null;
  if (!audioOnly && project.watermark?.enabled && project.watermark.path.trim()) media.add(project.watermark.path);
  return { mediaPaths: Array.from(media), maskPaths: Array.from(masks), lutPath };
}

function isAbsoluteWinOrPosix(p: string): boolean {
  return /^[a-zA-Z]:[\\/]/.test(p) || p.startsWith("\\\\") || p.startsWith("/");
}

function resolveRelativePath(baseFile: string, maybeRel: string): string {
  if (!maybeRel || isAbsoluteWinOrPosix(maybeRel)) return maybeRel;
  const sep = baseFile.includes("\\") ? "\\" : "/";
  const idx = Math.max(baseFile.lastIndexOf("\\"), baseFile.lastIndexOf("/"));
  if (idx < 0) return maybeRel;
  const dir = baseFile.slice(0, idx);
  const rawJoined = `${dir}${sep}${maybeRel.replace(/^\.[\\/]/, "")}`;
  const isUnc = rawJoined.startsWith("\\\\");
  const drivePrefix = isUnc ? "\\\\" : (/^[a-zA-Z]:/.exec(rawJoined)?.[0] ?? "");
  const rest = rawJoined.slice(drivePrefix.length).split(/[\\/]+/);
  const stack: string[] = [];
  for (const part of rest) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (stack.length > 0 && stack[stack.length - 1] !== "..") stack.pop();
    } else {
      stack.push(part);
    }
  }
  const leading = !isUnc && rawJoined.slice(drivePrefix.length).startsWith(sep) ? sep : "";
  return `${drivePrefix}${leading}${stack.join(sep)}`;
}

export function resolveProjectRelativePaths(
  project: StudioProject,
  projectFilePath: string
): StudioProject {
  if (!projectFilePath) return project;
  const fix = (p: string) => resolveRelativePath(projectFilePath, p);
  return {
    ...project,
    lutPath: project.lutPath ? fix(project.lutPath) : null,
    watermark: project.watermark ? { ...project.watermark, path: fix(project.watermark.path) } : null,
    mediaBin: (project.mediaBin ?? []).map((a) => ({ ...a, src: fix(a.src) })),
    clips: project.clips.map((c) => ({
      ...c,
      src: c.src ? fix(c.src) : c.src,
      bgMaskPath: c.bgMaskPath ? fix(c.bgMaskPath) : c.bgMaskPath,
    })),
  };
}

export function suggestProjectFilename(name: string | undefined): string {
  const clean = (name ?? "mi-proyecto")
    .trim()
    .replace(/[<>:"/\\|?*']/g, "_")
    .replace(/\s+/g, "-")
    .slice(0, 48);
  const stem = clean || "mi-proyecto";
  return stem.toLowerCase().endsWith(".dory.json") ? stem : `${stem}.dory.json`;
}

export function relinkMediaPath(
  project: StudioProject,
  oldPath: string,
  next: StudioMediaAsset,
  opts?: { existingMaskPaths?: Set<string> }
): StudioProject {
  const clips = project.clips.map((c) => {
    if (c.src !== oldPath) return c;
    const isMedia = c.kind === "video" || c.kind === "audio";
    const maxSrcDur = isMedia && next.duration > 0 ? next.duration : c.sourceDuration;
    const clampedSrcStart = isMedia ? Math.min(c.sourceStart, Math.max(0, maxSrcDur - 0.25)) : 0;
    const speed = Math.max(0.5, c.speed || 1);
    const clampedDur =
      isMedia && maxSrcDur > 0
        ? Math.max(0.25, Math.min(c.duration, (maxSrcDur - clampedSrcStart) / speed))
        : c.duration;
    const nextDur = Number(clampedDur.toFixed(3));
    const maxFade = Number((nextDur * 0.48).toFixed(2));
    const shrunk = nextDur < c.duration - 0.01;
    const maskExists =
      Boolean(c.bgMaskPath) &&
      (!opts?.existingMaskPaths || opts.existingMaskPaths.has(c.bgMaskPath!));
    const keepBgMask = maskExists && doesMediaFingerprintMatch(c, next);
    const nextFingerprint = mergeMediaFingerprint(c.fingerprint, {
      originalName: next.fingerprint?.originalName ?? next.name ?? c.name,
      sizeBytes: next.fingerprint?.sizeBytes,
      durationSec: next.fingerprint?.durationSec ?? (isMedia && next.duration > 0 ? next.duration : undefined),
      width: next.fingerprint?.width ?? next.width,
      height: next.fingerprint?.height ?? next.height,
    });
    return {
      ...c,
      src: next.src,
      name: next.name || c.name,
      sourceStart: Number(clampedSrcStart.toFixed(3)),
      sourceDuration: maxSrcDur,
      duration: nextDur,
      fadeIn: Math.min(c.fadeIn, maxFade),
      fadeOut: Math.min(c.fadeOut, maxFade),
      keyframes: shrunk ? scaleKeyframesForDuration(c.keyframes, c.duration, nextDur) : c.keyframes,
      beats: c.beats ? c.beats.filter((b) => b >= 0 && b <= nextDur) : c.beats,
      sourceWidth: next.width ?? c.sourceWidth,
      sourceHeight: next.height ?? c.sourceHeight,
      sourceFps: next.fps ?? c.sourceFps,
      sourceVideoBitrateKbps: next.videoBitrateKbps ?? c.sourceVideoBitrateKbps,
      sourceAudioBitrateKbps: next.audioBitrateKbps ?? c.sourceAudioBitrateKbps,
      sourceSampleRate: next.sampleRate ?? c.sourceSampleRate,
      sourceChannels: next.channels ?? c.sourceChannels,
      sourceVideoCodec: next.videoCodec ?? c.sourceVideoCodec,
      sourceAudioCodec: next.audioCodec ?? c.sourceAudioCodec,
      sourcePixFmt: next.pixFmt ?? c.sourcePixFmt,
      sourceColorSpace: next.colorSpace ?? c.sourceColorSpace,
      sourceColorPrimaries: next.colorPrimaries ?? c.sourceColorPrimaries,
      sourceColorTransfer: next.colorTransfer ?? c.sourceColorTransfer,
      sourceColorRange: next.colorRange ?? c.sourceColorRange,
      hasEmbeddedAudio: c.kind === "video" ? Boolean(next.hasAudio) : c.hasEmbeddedAudio,
      bgMaskPath: keepBgMask ? c.bgMaskPath : null,
      bgMaskSourceStart: keepBgMask ? c.bgMaskSourceStart : null,
      bgMaskSourceDuration: keepBgMask ? c.bgMaskSourceDuration : null,
      fingerprint: nextFingerprint,
    };
  });
  const seenBin = new Set<string>();
  const bin: StudioMediaAsset[] = [];
  for (const a of (project.mediaBin ?? []).map((item) => {
    if (item.src !== oldPath) return item;
    return {
      ...item,
      ...next,
      fingerprint: mergeMediaFingerprint(item.fingerprint, {
        originalName: next.fingerprint?.originalName ?? next.name ?? item.name,
        sizeBytes: next.fingerprint?.sizeBytes,
        durationSec:
          next.fingerprint?.durationSec ??
          (next.kind !== "image" && next.duration > 0 ? next.duration : undefined),
        width: next.fingerprint?.width ?? next.width,
        height: next.fingerprint?.height ?? next.height,
      }),
    };
  })) {
    if (seenBin.has(a.src)) continue;
    seenBin.add(a.src);
    bin.push(a);
  }
  const nextWatermark =
    project.watermark && project.watermark.path === oldPath
      ? { ...project.watermark, path: next.src }
      : project.watermark;
  const nextLutPath = project.lutPath === oldPath ? next.src : project.lutPath;
  return { ...project, clips, mediaBin: bin, watermark: nextWatermark, lutPath: nextLutPath };
}

export function hasAutosavedDraft(): boolean {
  try {
    if (!localStorage.getItem(AUTOSAVE_SID_KEY)) return false;
    const raw = localStorage.getItem(AUTOSAVE_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as Partial<StudioProject>;
    return Array.isArray(parsed.clips) && parsed.clips.length > 0;
  } catch {
    return false;
  }
}

export function loadSavedProjectPath(): string | null {
  try {
    const raw = localStorage.getItem(PROJECT_PATH_KEY);
    return raw && raw.trim() ? raw.trim() : null;
  } catch {
    return null;
  }
}

export function persistProjectPath(path: string | null): void {
  try {
    if (path && path.trim()) localStorage.setItem(PROJECT_PATH_KEY, path.trim());
    else localStorage.removeItem(PROJECT_PATH_KEY);
  } catch {
    // Non-fatal; user still has the file path on disk
  }
}
