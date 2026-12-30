import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { mediaCrossOrigin, safeConvertFileSrc as convertFileSrc } from "../lib/tauriWindow";
import { AlertTriangle, Film, Link2, Upload } from "lucide-react";
import { api } from "../lib/api";
import { getPlayhead, registerMasterClock, usePlayhead } from "../lib/playheadStore";
import { applyStudioAudioFx, disposeStudioAudioFx } from "../lib/studioAudioFx";
import { buildCssFilterForClip, needsClipWebglColor } from "../lib/studioColor";
import { computeAudioEnvelope, computeCropCss, computeMaskCss, computeMotionOnlyTransform, computeMotionTransform, computeTransitionCss, isClipCropped, isOverlapTransition } from "../lib/studioHelpers";
import { evaluateKeyframeProp, getAnimatedClipState, hasKeyframesFor, upsertKeyframe } from "../lib/studioKeyframes";
import { computeContainBoxSize, computeCoverScale, effectiveSourceAspect, getClipPanBounds, MAX_CLIP_SCALE, MIN_CLIP_SCALE, resolveCanvasAspect } from "../lib/studioReframe";
import { parseLutCubeText, type LutCubeAsset } from "../lib/studioWebglRenderer";
import { localMediaStore } from "../lib/localMediaStore";
import { StudioBlurLayer } from "./StudioBlurLayer";
import { StudioCropOverlay } from "./StudioCropOverlay";
import { StudioFxCanvas } from "./StudioFxLayer";
import { StudioTransportBar } from "./StudioTransportBar";
import { getProjectDuration, type StudioBlurRegion, type StudioClip, type StudioProject } from "../types/studio";

interface StudioPreviewProps {
  project: StudioProject;
  selectedClipId: string | null;
  selectedBlurId?: string | null;
  cropMode: boolean;
  playing: boolean;
  looping?: boolean;
  playbackRate?: number;
  compareOriginal?: boolean;
  safeZones: boolean;
  showGuides: boolean;
  proxyMap?: Record<string, string>;
  onProxyError?: (src: string, badProxyPath: string) => void;
  localUrlMap?: Record<string, string>;
  onLocalUrlError?: (src: string, badLocalUrl: string) => void;
  localOnlyPaths?: Set<string>;
  missingPaths?: Set<string>;
  onOpenRelink?: (src?: string) => void;
  masterVolume: number;
  masterMuted: boolean;
  internalDragOver?: boolean;
  onTogglePlay: () => void;
  onToggleLoop?: () => void;
  onChangePreviewQuality?: (q: "full" | "half" | "quarter") => void;
  onSeek: (sec: number) => void;
  onImportVideo: () => void;
  onSelectClip: (id: string) => void;
  onDeselectAll?: () => void;
  onSelectBlur?: (id: string) => void;
  onUpdateBlurLive?: (id: string, patch: Partial<StudioBlurRegion>) => void;
  onCommitBlur?: (id: string, before: StudioBlurRegion, patch: Partial<StudioBlurRegion>) => void;
  onUpdateProject: (patch: Partial<StudioProject>) => void;
  onUpdateClipLive: (id: string, patch: Partial<StudioClip>) => void;
  onCommitClipPatch: (before: StudioClip, patch: Partial<StudioClip>) => void;
  onExitCropMode: () => void;
  onEnterCropMode?: () => void;
  onToggleSafeZones: () => void;
  onToggleGuides: () => void;
  onMasterVolumeChange: (v: number) => void;
  onToggleMasterMute: () => void;
}

const MAX_REV_AUDIO_CACHE = 24;
const reversedAudioCache = new Map<string, string>();
const reversedAudioPending = new Map<string, Promise<string | null>>();

function putBoundedRevAudio(key: string, url: string) {
  if (reversedAudioCache.has(key)) reversedAudioCache.delete(key);
  else if (reversedAudioCache.size >= MAX_REV_AUDIO_CACHE) {
    const oldest = reversedAudioCache.keys().next().value;
    if (oldest !== undefined) reversedAudioCache.delete(oldest);
  }
  reversedAudioCache.set(key, url);
}

const SUPPORTS_CTX_FILTER = (() => {
  if (typeof document === "undefined") return false;
  try {
    const c = document.createElement("canvas");
    const ctx = c.getContext("2d");
    if (!ctx || !("filter" in ctx)) return false;
    ctx.filter = "blur(4px)";
    return ctx.filter === "blur(4px)" || ctx.filter !== "none";
  } catch {
    return false;
  }
})();

let blurScratchCanvas: HTMLCanvasElement | null = null;
function drawBlurredBackdrop(
  ctx: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement,
  vid: HTMLVideoElement,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  blurFilter?: string
) {
  ctx.save();
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (SUPPORTS_CTX_FILTER && blurFilter && blurFilter !== "none") {
    ctx.filter = blurFilter;
    ctx.drawImage(vid, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  } else {
    // Fallback for iOS/Safari where ctx.filter is ignored or unavailable:
    // multi-stage downscale -> upscale creates a smooth soft blur with zero dependencies.
    if (!blurScratchCanvas) blurScratchCanvas = document.createElement("canvas");
    const tw = Math.max(16, Math.min(48, Math.round(canvas.width / 8)));
    const th = Math.max(16, Math.min(48, Math.round(canvas.height / 8)));
    if (blurScratchCanvas.width !== tw || blurScratchCanvas.height !== th) {
      blurScratchCanvas.width = tw;
      blurScratchCanvas.height = th;
    }
    const sctx = blurScratchCanvas.getContext("2d");
    if (sctx) {
      sctx.imageSmoothingEnabled = true;
      sctx.drawImage(vid, sx, sy, sw, sh, 0, 0, tw, th);
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(blurScratchCanvas, 0, 0, tw, th, 0, 0, canvas.width, canvas.height);
    } else {
      ctx.drawImage(vid, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
    }
  }
  ctx.restore();
}

function useReversedAudioSrc(
  clip: StudioClip,
  enabled: boolean,
  isLocalOnly = false,
  localUrlMap?: Record<string, string>
): string | null {
  const key = `${clip.src}|${clip.sourceStart.toFixed(2)}|${(clip.duration * clip.speed).toFixed(2)}`;
  const [revSrc, setRevSrc] = useState<string | null>(() => reversedAudioCache.get(key) ?? null);
  useEffect(() => {
    const revLocalHit = localUrlMap?.[`rev:${key}`];
    if (revLocalHit) {
      setRevSrc(revLocalHit);
      return;
    }
    if (!enabled || isLocalOnly || !clip.src || clip.duration * clip.speed > 45.05) {
      setRevSrc(null);
      return;
    }
    const cached = reversedAudioCache.get(key);
    if (cached) { setRevSrc(cached); return; }
    let alive = true;
    let req = reversedAudioPending.get(key);
    if (!req) {
      req = api
        .extractReversedAudio(clip.src, clip.sourceStart, clip.duration * clip.speed)
        .then((p) => {
          reversedAudioPending.delete(key);
          const u = localUrlMap?.[p] || convertFileSrc(p);
          if (u) putBoundedRevAudio(key, u);
          return u || null;
        })
        .catch(() => {
          reversedAudioPending.delete(key);
          return null;
        });
      reversedAudioPending.set(key, req);
    }
    void req.then((u) => { if (alive) setRevSrc(u); });
    return () => { alive = false; };
  }, [enabled, isLocalOnly, key, clip.src, clip.sourceStart, clip.duration, clip.speed, localUrlMap]);
  return revSrc;
}

function shouldUseWebglFx(
  clip: StudioClip,
  project: StudioProject,
  lutAsset: LutCubeAsset | null,
  compareOriginal: boolean,
  cropMode: boolean
): boolean {
  if (clip.kind === "video" && clip.bgMaskPath && !compareOriginal) return true;
  if (clip.chromaEnabled && !compareOriginal) return true;
  // Route ALL cropped, rotated, flipped, or masked clips through WebGL so preview matches FFmpeg (S-2, S-5, S-11)
  if (!cropMode && clip.mask !== "none") return true;
  if (!cropMode && isClipCropped(clip)) return true;
  const normRot = ((Math.round(clip.rotation || 0) % 360) + 360) % 360;
  if (!cropMode && (normRot !== 0 || clip.flipH)) return true;
  if (!compareOriginal) {
    if (needsClipWebglColor(clip.colorAdjust)) return true;
    if (lutAsset) return true;
    if (project.filterPreset === "cinema" || project.filterPreset === "warm" || project.filterPreset === "cold" || project.filterPreset === "vintage") return true;
    if (Math.abs(project.brightness) > 0.005) return true;
    if (Math.abs(project.temperature) > 0.01) return true;
    if (Math.abs(project.tint) > 0.01) return true;
    if (Math.abs(project.shadows) > 0.01) return true;
    if (Math.abs(project.highlights) > 0.01) return true;
    if (project.sharpness > 0.05) return true;
  }
  return false;
}

function clampSeekTarget(el: HTMLMediaElement, target: number): number {
  const safe = Math.max(0, Number.isFinite(target) ? target : 0);
  if (Number.isFinite(el.duration) && el.duration > 0) {
    return Math.min(Math.max(0, el.duration - 0.01), safe);
  }
  return safe;
}

function UpcomingPreloadVideo({
  clip,
  proxySrc,
  localUrl,
  isLocalOnly = false,
  useProxy,
  onProxyError,
  onLocalUrlError,
}: {
  clip: StudioClip;
  proxySrc?: string;
  localUrl?: string;
  isLocalOnly?: boolean;
  useProxy: boolean;
  onProxyError?: (src: string, badProxyPath: string) => void;
  onLocalUrlError?: (src: string, badLocalUrl: string) => void;
}) {
  const [localFailed, setLocalFailed] = useState(false);
  const [proxyFailed, setProxyFailed] = useState(false);
  useEffect(() => {
    setLocalFailed(false);
  }, [clip.src, localUrl]);
  useEffect(() => {
    setProxyFailed(false);
  }, [clip.src, proxySrc]);
  const activeLocal = Boolean(localUrl && !localFailed);
  if (isLocalOnly && !activeLocal) return null;
  const activeProxy = Boolean(!activeLocal && useProxy && proxySrc && !proxyFailed);
  const upUrl = activeLocal ? localUrl! : convertFileSrc(activeProxy ? proxySrc! : clip.src);
  if (!upUrl) return null;
  return (
    <video
      src={upUrl}
      crossOrigin={mediaCrossOrigin(upUrl)}
      playsInline
      preload="metadata"
      muted
      onError={() => {
        if (activeLocal && localUrl) {
          setLocalFailed(true);
          onLocalUrlError?.(clip.src, localUrl);
          return;
        }
        if (activeProxy && proxySrc) {
          setProxyFailed(true);
          onProxyError?.(clip.src, proxySrc);
        }
      }}
      className="hidden"
    />
  );
}

function SyncedVideo({
  clip,
  project,
  playhead,
  playing,
  playbackRate = 1,
  muted,
  ducked = false,
  masterGain,
  className,
  style,
  blurCanvasRef,
  blurFilter,
  useWebgl,
  lutAsset,
  compareOriginal,
  cropMode,
  aspect,
  fitMode = "none",
  proxySrc,
  onProxyError,
  localUrl,
  localUrlMap,
  onLocalUrlError,
  isLocalOnly = false,
  isMissing = false,
  onOpenRelink,
}: {
  clip: StudioClip;
  project: StudioProject;
  playhead: number;
  playing: boolean;
  playbackRate?: number;
  muted: boolean;
  ducked?: boolean;
  masterGain: number;
  className?: string;
  style?: React.CSSProperties;
  blurCanvasRef?: React.RefObject<HTMLCanvasElement | null>;
  blurFilter?: string;
  useWebgl?: boolean;
  lutAsset?: LutCubeAsset | null;
  compareOriginal?: boolean;
  cropMode?: boolean;
  aspect?: number;
  fitMode?: "none" | "contain" | "cover";
  proxySrc?: string;
  onProxyError?: (src: string, badProxyPath: string) => void;
  localUrl?: string;
  localUrlMap?: Record<string, string>;
  onLocalUrlError?: (src: string, badLocalUrl: string) => void;
  isLocalOnly?: boolean;
  isMissing?: boolean;
  onOpenRelink?: (src?: string) => void;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const revAudRef = useRef<HTMLAudioElement>(null);
  const lastSeekAtRef = useRef(0);
  const playInFlightRef = useRef(false);
  const playCooldownUntilRef = useRef(0);
  const revLastSeekAtRef = useRef(0);
  const revPlayInFlightRef = useRef(false);
  const revPlayCooldownUntilRef = useRef(0);
  const revTargetRef = useRef(0);
  const playingRef = useRef(playing);
  playingRef.current = playing;
  const clipSyncPendingRef = useRef(false);
  const lastPausedBlurKeyRef = useRef("");
  const prevMissingRef = useRef(isMissing);
  const [webglFailed, setWebglFailed] = useState(false);
  const [mediaError, setMediaError] = useState(false);
  const [proxyFailed, setProxyFailed] = useState(false);
  const [localFailed, setLocalFailed] = useState(false);
  const glActive = Boolean(useWebgl) && !webglFailed;
  const local = Math.max(0, playhead - clip.timelineStart);
  const target = clip.reversed
    ? Math.max(0, clip.sourceStart + Math.max(0, clip.duration - local) * clip.speed)
    : Math.max(0, local * clip.speed + clip.sourceStart);
  const targetRef = useRef(target);
  targetRef.current = target;
  const animVol = hasKeyframesFor(clip, "volume")
    ? getAnimatedClipState(clip, Math.max(0, local)).volume
    : clip.volume;
  const envVol = computeAudioEnvelope({ ...clip, volume: animVol }, playhead, ducked) * masterGain;
  const revAudioSrc = useReversedAudioSrc(clip, clip.reversed && !muted && clip.hasEmbeddedAudio, isLocalOnly, localUrlMap);
  const useLocal = Boolean(localUrl && !localFailed);
  const useProxy = Boolean(!useLocal && proxySrc && !proxyFailed && project.previewQuality && project.previewQuality !== "full");
  const serverVideoSrc = convertFileSrc(useProxy ? proxySrc! : clip.src) || undefined;
  const videoSrc = useLocal ? localUrl : (isLocalOnly ? undefined : serverVideoSrc);
  const fxCfg = useMemo(
    () => ({
      voiceEq: clip.voiceEq,
      voiceEffect: clip.voiceEffect,
      enhanceVoice: project.enhanceVoice,
      normalizeLufs: project.normalizeLufs,
      isSpeech: true,
    }),
    [clip.voiceEq, clip.voiceEffect, project.enhanceVoice, project.normalizeLufs]
  );

  // Reset WebGL / local / proxy / media error flags cleanly
  useEffect(() => {
    setWebglFailed(false);
  }, [clip.id, clip.src]);
  useEffect(() => {
    setLocalFailed(false);
  }, [clip.src, localUrl]);
  useEffect(() => {
    setProxyFailed(false);
  }, [clip.src, proxySrc, isMissing]);
  useEffect(() => {
    const becameAvailable = prevMissingRef.current && !isMissing;
    prevMissingRef.current = isMissing;
    const hadError = mediaError;
    setMediaError(false);
    playCooldownUntilRef.current = 0;
    lastPausedBlurKeyRef.current = "";
    const el = ref.current;
    if (el && !isMissing && videoSrc && (becameAvailable || hadError)) {
      el.load();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [videoSrc, isMissing]);
  // Reset seek cooldown on clip cut or play state toggle so jump cuts seek immediately
  useEffect(() => {
    lastSeekAtRef.current = 0;
    revLastSeekAtRef.current = 0;
    playCooldownUntilRef.current = 0;
    revPlayCooldownUntilRef.current = 0;
    const el = ref.current;
    if (el && (Math.abs(el.currentTime - targetRef.current) > 0.25 || el.ended)) {
      clipSyncPendingRef.current = true;
    } else {
      clipSyncPendingRef.current = false;
    }
  }, [clip.id, playing]);

  useEffect(() => {
    const el = ref.current;
    return () => {
      disposeStudioAudioFx(el);
    };
  }, []);

  useEffect(() => {
    const ra = revAudRef.current;
    return () => {
      disposeStudioAudioFx(ra);
    };
  }, [revAudioSrc]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const effRate = Math.min(4, Math.max(0.25, clip.speed * (playbackRate > 0 ? playbackRate : 1)));
    if (Math.abs(el.playbackRate - effRate) > 0.001) el.playbackRate = effRate;
    applyStudioAudioFx(el, envVol, muted || clip.reversed || playbackRate < 0, fxCfg);
  }, [clip.speed, clip.reversed, playbackRate, envVol, muted, fxCfg]);

  // Bind reversed audio catch-up listener once per source (not every playhead tick)
  useEffect(() => {
    const ra = revAudRef.current;
    if (!ra || !revAudioSrc) return;
    const onLoaded = () => {
      const clamped = clampSeekTarget(ra, revTargetRef.current);
      if (ra.readyState >= 1 && !ra.seeking && Math.abs(ra.currentTime - clamped) > 0.04) {
        ra.currentTime = clamped;
      }
    };
    const onSeeked = () => {
      // Only catch up on seeked while paused to avoid infinite seek storms during playback
      if (playingRef.current) return;
      const clamped = clampSeekTarget(ra, revTargetRef.current);
      if (ra.readyState >= 1 && !ra.seeking && Math.abs(ra.currentTime - clamped) > 0.04) {
        ra.currentTime = clamped;
      }
    };
    ra.addEventListener("loadedmetadata", onLoaded);
    ra.addEventListener("seeked", onSeeked);
    return () => {
      ra.removeEventListener("loadedmetadata", onLoaded);
      ra.removeEventListener("seeked", onSeeked);
    };
  }, [revAudioSrc]);

  useEffect(() => {
    const ra = revAudRef.current;
    if (!ra || !clip.reversed) return;
    const effRate = Math.min(4, Math.max(0.25, clip.speed * (playbackRate > 0 ? playbackRate : 1)));
    if (Math.abs(ra.playbackRate - effRate) > 0.001) ra.playbackRate = effRate;
    applyStudioAudioFx(ra, envVol, muted || playbackRate < 0, fxCfg);
    const revT = Math.max(0, local * clip.speed);
    revTargetRef.current = revT;
    const now = performance.now();
    const seekTol = playing ? Math.max(0.25, 0.25 * effRate) : 0.04;
    if (playbackRate < 0 || !playing) {
      if (!ra.paused) ra.pause();
      if (ra.readyState >= 1 && !ra.seeking && Math.abs(ra.currentTime - revT) > seekTol) {
        revLastSeekAtRef.current = now;
        ra.currentTime = revT;
      }
      return;
    }
    if (ra.readyState >= 1 && !ra.seeking && Math.abs(ra.currentTime - revT) > seekTol && now - revLastSeekAtRef.current >= 250) {
      revLastSeekAtRef.current = now;
      ra.currentTime = revT;
    }
    if (playing && ra.paused && !revPlayInFlightRef.current && now >= revPlayCooldownUntilRef.current) {
      revPlayInFlightRef.current = true;
      void ra.play().catch(() => {
        revPlayCooldownUntilRef.current = performance.now() + 500;
      }).finally(() => {
        revPlayInFlightRef.current = false;
      });
    }
  }, [revAudioSrc, clip.reversed, clip.speed, playbackRate, envVol, muted, fxCfg, local, playing]);

  useEffect(() => {
    const el = ref.current;
    if (!el || !playing || clip.reversed || mediaError) return;
    const hasAud = !muted && clip.hasEmbeddedAudio;
    const priority = clip.trackId === "v1" ? (hasAud ? 10 : 7) : (hasAud ? 6 : 4);
    return registerMasterClock(`vid-${clip.id}`, priority, () => {
      if (clipSyncPendingRef.current) {
        const clampedTarget = clampSeekTarget(el, targetRef.current);
        if (!el.seeking && !el.ended && el.readyState >= 3 && Math.abs(el.currentTime - clampedTarget) <= 0.35) {
          clipSyncPendingRef.current = false;
        } else {
          // Hold playhead until reused <video> finishes seeking into the new clip (even if el.ended was true on prior clip)
          if (el.paused && performance.now() < playCooldownUntilRef.current) return null;
          return { time: getPlayhead(), buffering: true };
        }
      }
      if (el.ended) return null;
      if (el.paused && performance.now() < playCooldownUntilRef.current) return null;
      if (el.seeking || el.readyState < 3) {
        return { time: getPlayhead(), buffering: true };
      }
      if (el.paused) return null;
      const rawTimelineT = clip.timelineStart + (el.currentTime - clip.sourceStart) / Math.max(0.25, clip.speed || 1);
      // Guard against stale currentTime when reusing <video> across jump cuts before seek finishes
      if (rawTimelineT < clip.timelineStart - 0.25) {
        return { time: getPlayhead(), buffering: true };
      }
      if (rawTimelineT > clip.timelineStart + clip.duration + 0.5) {
        return null;
      }
      return { time: Math.max(clip.timelineStart, rawTimelineT), buffering: false };
    });
  }, [playing, clip.id, clip.trackId, clip.reversed, muted, clip.hasEmbeddedAudio, clip.timelineStart, clip.sourceStart, clip.duration, clip.speed, mediaError]);

  // Restore exact frame when switching proxy/full source or after seek finishes while paused
  useEffect(() => {
    const el = ref.current;
    if (!el || !videoSrc) return;
    const onLoaded = () => {
      const clamped = clampSeekTarget(el, targetRef.current);
      if (el.readyState >= 1 && !el.seeking && Math.abs(el.currentTime - clamped) > 0.03) {
        el.currentTime = clamped;
      }
    };
    const onSeeked = () => {
      const clamped = clampSeekTarget(el, targetRef.current);
      if (clipSyncPendingRef.current && !el.ended && Math.abs(el.currentTime - clamped) <= 0.35) {
        clipSyncPendingRef.current = false;
      }
      if (playingRef.current) return;
      if (el.readyState >= 1 && !el.seeking && Math.abs(el.currentTime - clamped) > 0.04) {
        el.currentTime = clamped;
      }
    };
    el.addEventListener("loadedmetadata", onLoaded);
    el.addEventListener("loadeddata", onLoaded);
    el.addEventListener("seeked", onSeeked);
    return () => {
      el.removeEventListener("loadedmetadata", onLoaded);
      el.removeEventListener("loadeddata", onLoaded);
      el.removeEventListener("seeked", onSeeked);
    };
  }, [videoSrc]);

  useEffect(() => {
    const el = ref.current;
    if (!el || mediaError) return;
    const now = performance.now();
    if (clip.reversed || playbackRate < 0) {
      if (!el.paused) el.pause();
      if (el.readyState >= 1 && !el.seeking && Math.abs(el.currentTime - target) > 0.08) {
        if (!playing || now - lastSeekAtRef.current >= 100) {
          lastSeekAtRef.current = now;
          el.currentTime = target;
        }
      }
      return;
    }
    const effRate = Math.min(4, Math.max(0.25, clip.speed * (playbackRate > 0 ? playbackRate : 1)));
    const seekTol = playing ? Math.max(0.25, 0.25 * effRate) : 0.04;
    if (el.readyState >= 1 && !el.seeking && Math.abs(el.currentTime - target) > seekTol) {
      if (!playing || now - lastSeekAtRef.current >= 250) {
        lastSeekAtRef.current = now;
        el.currentTime = target;
      }
    }
    if (playing && el.paused && !playInFlightRef.current && now >= playCooldownUntilRef.current) {
      playInFlightRef.current = true;
      void el.play().catch(() => {
        playCooldownUntilRef.current = performance.now() + 500;
      }).finally(() => {
        playInFlightRef.current = false;
      });
    }
    if (!playing && !el.paused) el.pause();
  }, [target, playing, playbackRate, clip.reversed, clip.speed, mediaError, videoSrc]);

  useEffect(() => {
    const canvas = blurCanvasRef?.current;
    const vid = ref.current;
    if (!canvas || !vid) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    let raf = 0;
    let lastVidT = -1;
    let lastPaintAt = 0;
    const paint = (force = false) => {
      if (vid.readyState < 2 || vid.seeking) return;
      const now = performance.now();
      if (!force && (now - lastPaintAt < 80 || Math.abs(vid.currentTime - lastVidT) < 0.04)) return;
      lastPaintAt = now;
      lastVidT = vid.currentTime;
      const vw = vid.videoWidth || canvas.width;
      const vh = vid.videoHeight || canvas.height;
      const sx = Math.max(0, Math.min(vw - 1, Math.round(vw * (clip.cropX || 0))));
      const sy = Math.max(0, Math.min(vh - 1, Math.round(vh * (clip.cropY || 0))));
      const sw = Math.max(1, Math.min(vw - sx, Math.round(vw * (clip.cropW || 1))));
      const sh = Math.max(1, Math.min(vh - sy, Math.round(vh * (clip.cropH || 1))));
      drawBlurredBackdrop(ctx, canvas, vid, sx, sy, sw, sh, blurFilter);
    };
    const draw = () => {
      if (!vid.paused) paint(false);
      if (playing) raf = requestAnimationFrame(draw);
    };
    const onEvent = () => paint(true);
    vid.addEventListener("loadeddata", onEvent);
    vid.addEventListener("seeked", onEvent);
    paint(true);
    if (playing) raf = requestAnimationFrame(draw);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      vid.removeEventListener("loadeddata", onEvent);
      vid.removeEventListener("seeked", onEvent);
    };
  }, [blurCanvasRef, blurFilter, playing, clip.cropX, clip.cropY, clip.cropW, clip.cropH]);

  useEffect(() => {
    if (playing) return;
    const canvas = blurCanvasRef?.current;
    const vid = ref.current;
    if (!canvas || !vid || vid.readyState < 2 || vid.seeking) return;
    const key = `${videoSrc || ""}|${canvas.width}x${canvas.height}|${vid.currentTime.toFixed(3)}|${blurFilter || ""}|${clip.cropX}|${clip.cropY}|${clip.cropW}|${clip.cropH}`;
    if (key === lastPausedBlurKeyRef.current) return;
    lastPausedBlurKeyRef.current = key;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      const vw = vid.videoWidth || canvas.width;
      const vh = vid.videoHeight || canvas.height;
      const sx = Math.max(0, Math.min(vw - 1, Math.round(vw * (clip.cropX || 0))));
      const sy = Math.max(0, Math.min(vh - 1, Math.round(vh * (clip.cropY || 0))));
      const sw = Math.max(1, Math.min(vw - sx, Math.round(vw * (clip.cropW || 1))));
      const sh = Math.max(1, Math.min(vh - sy, Math.round(vh * (clip.cropH || 1))));
      drawBlurredBackdrop(ctx, canvas, vid, sx, sy, sw, sh, blurFilter);
    }
  }, [blurCanvasRef, blurFilter, playing, target, clip.cropX, clip.cropY, clip.cropW, clip.cropH]);

  return (
    <>
      <video
        ref={ref}
        src={isMissing ? undefined : videoSrc}
        crossOrigin={mediaCrossOrigin(videoSrc)}
        playsInline
        preload="auto"
        onError={() => {
          if (isMissing) return;
          if (useLocal && localUrl) {
            setLocalFailed(true);
            onLocalUrlError?.(clip.src, localUrl);
            if (isLocalOnly) setMediaError(true);
            return;
          }
          if (useProxy && proxySrc) {
            setProxyFailed(true);
            onProxyError?.(clip.src, proxySrc);
            return;
          }
          setMediaError(true);
        }}
        className={glActive ? "absolute w-[2px] h-[2px] opacity-[0.001] pointer-events-none" : className}
        style={glActive ? undefined : style}
      />
      {isLocalOnly && !mediaError && !isMissing && useLocal && (
        <span
          title="Reproduciendo copia local desde este dispositivo (sin archivo en el servidor)"
          className="pointer-events-none absolute top-2 left-2 z-20 px-1.5 py-0.5 rounded-[4px] bg-sky-500/80 border border-sky-300/45 text-[9.5px] font-semibold tracking-wide text-white shadow-sm"
        >
          Local
        </span>
      )}
      {(mediaError || isMissing) && (
        <div
          className="dory-hatch-bg absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-[#0c1018]/96 p-5 text-center overflow-hidden"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <span aria-hidden="true" className="pointer-events-none absolute top-3 left-3 w-3.5 h-3.5 border-t border-l border-white/25" />
          <span aria-hidden="true" className="pointer-events-none absolute top-3 right-3 w-3.5 h-3.5 border-t border-r border-white/25" />
          <span aria-hidden="true" className="pointer-events-none absolute bottom-3 left-3 w-3.5 h-3.5 border-b border-l border-white/25" />
          <span aria-hidden="true" className="pointer-events-none absolute bottom-3 right-3 w-3.5 h-3.5 border-b border-r border-white/25" />
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[16px] border border-[var(--warning)]/35 bg-[var(--warning-soft)] text-[var(--warning)] shadow-[0_10px_24px_-8px_rgba(0,0,0,0.75)]">
            <AlertTriangle className="w-5 h-5" />
          </span>
          <div className="flex flex-col gap-1 max-w-[92%]">
            <span className="text-[14px] font-bold tracking-[-0.015em] text-white leading-tight">
              Clip sin archivo
            </span>
            <span className="mx-auto max-w-full rounded-full border border-white/10 bg-white/[0.06] px-2.5 py-0.5 font-mono text-[10.5px] text-[var(--studio-text-secondary)] truncate">
              {clip.fingerprint?.originalName || clip.name}
            </span>
          </div>
          {onOpenRelink && (
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                onOpenRelink(clip.src);
              }}
              className="aura-btn-accent mt-0.5 rounded-full px-4 py-2 text-[12px] flex items-center gap-1.5 cursor-pointer"
            >
              <Link2 className="w-3.5 h-3.5" /> Reconectar archivo
            </button>
          )}
        </div>
      )}
      {glActive && !mediaError && !isMissing && (
        <StudioFxCanvas
          clip={clip}
          project={project}
          compareOriginal={Boolean(compareOriginal)}
          lutAsset={lutAsset ?? null}
          cropMode={Boolean(cropMode)}
          playing={playing}
          playbackRate={playbackRate}
          playhead={playhead}
          mediaRef={ref}
          className={className}
          aspect={aspect ?? effectiveSourceAspect(clip)}
          fitMode={fitMode}
          onError={() => setWebglFailed(true)}
        />
      )}
      {clip.reversed && revAudioSrc && <audio ref={revAudRef} src={revAudioSrc} crossOrigin={mediaCrossOrigin(revAudioSrc)} preload="auto" />}
    </>
  );
}

function SyncedImage({
  clip,
  project,
  className,
  style,
  useWebgl,
  lutAsset,
  compareOriginal,
  cropMode,
  aspect,
  fitMode = "none",
  localUrl,
  onLocalUrlError,
  isLocalOnly = false,
  isMissing = false,
  onOpenRelink,
}: {
  clip: StudioClip;
  project: StudioProject;
  className?: string;
  style?: React.CSSProperties;
  useWebgl: boolean;
  lutAsset: LutCubeAsset | null;
  compareOriginal: boolean;
  cropMode: boolean;
  aspect: number;
  fitMode?: "none" | "contain" | "cover";
  localUrl?: string;
  onLocalUrlError?: (src: string, badLocalUrl: string) => void;
  isLocalOnly?: boolean;
  isMissing?: boolean;
  onOpenRelink?: (src?: string) => void;
}) {
  const ref = useRef<HTMLImageElement>(null);
  const [webglFailed, setWebglFailed] = useState(false);
  const [maskBroken, setMaskBroken] = useState(false);
  const [localFailed, setLocalFailed] = useState(false);
  const [imgError, setImgError] = useState(false);
  useEffect(() => {
    setWebglFailed(false);
    setMaskBroken(false);
    setImgError(false);
  }, [clip.id, clip.src, isMissing]);
  useEffect(() => {
    setLocalFailed(false);
  }, [clip.src, localUrl]);
  const glActive = useWebgl && !webglFailed;
  const usingMask = Boolean(!compareOriginal && !cropMode && !maskBroken && clip.bgMaskPath);
  const usingLocal = Boolean(!usingMask && localUrl && !localFailed);
  const src = usingMask
    ? convertFileSrc(clip.bgMaskPath!)
    : usingLocal
      ? localUrl
      : (isLocalOnly ? undefined : (convertFileSrc(clip.src) || undefined));
  const showMissing = isMissing || imgError || !src;
  return (
    <>
      {src && !showMissing && (
        <img
          ref={ref}
          src={src}
          crossOrigin={mediaCrossOrigin(src)}
          alt={clip.name}
          draggable={false}
          onError={() => {
            if (usingMask) {
              setMaskBroken(true);
              return;
            }
            if (usingLocal && localUrl) {
              setLocalFailed(true);
              onLocalUrlError?.(clip.src, localUrl);
              if (isLocalOnly) setImgError(true);
              return;
            }
            setImgError(true);
          }}
          className={glActive ? "absolute w-[2px] h-[2px] opacity-[0.001] pointer-events-none" : className}
          style={glActive ? undefined : style}
        />
      )}
      {isLocalOnly && !showMissing && usingLocal && (
        <span
          title="Mostrando copia local desde este dispositivo (sin archivo en el servidor)"
          className="pointer-events-none absolute top-2 left-2 z-20 px-1.5 py-0.5 rounded-[4px] bg-sky-500/80 border border-sky-300/45 text-[9.5px] font-semibold tracking-wide text-white shadow-sm"
        >
          Local
        </span>
      )}
      {showMissing && (
        <div
          className="dory-hatch-bg absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-[#0c1018]/96 p-5 text-center overflow-hidden"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <span aria-hidden="true" className="pointer-events-none absolute top-3 left-3 w-3.5 h-3.5 border-t border-l border-white/25" />
          <span aria-hidden="true" className="pointer-events-none absolute top-3 right-3 w-3.5 h-3.5 border-t border-r border-white/25" />
          <span aria-hidden="true" className="pointer-events-none absolute bottom-3 left-3 w-3.5 h-3.5 border-b border-l border-white/25" />
          <span aria-hidden="true" className="pointer-events-none absolute bottom-3 right-3 w-3.5 h-3.5 border-b border-r border-white/25" />
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[16px] border border-[var(--warning)]/35 bg-[var(--warning-soft)] text-[var(--warning)] shadow-[0_10px_24px_-8px_rgba(0,0,0,0.75)]">
            <AlertTriangle className="w-5 h-5" />
          </span>
          <div className="flex flex-col gap-1 max-w-[92%]">
            <span className="text-[14px] font-bold tracking-[-0.015em] text-white leading-tight">
              Imagen sin archivo
            </span>
            <span className="mx-auto max-w-full rounded-full border border-white/10 bg-white/[0.06] px-2.5 py-0.5 font-mono text-[10.5px] text-[var(--studio-text-secondary)] truncate">
              {clip.fingerprint?.originalName || clip.name}
            </span>
          </div>
          {onOpenRelink && (
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                onOpenRelink(clip.src);
              }}
              className="aura-btn-accent mt-0.5 rounded-full px-4 py-2 text-[12px] flex items-center gap-1.5 cursor-pointer"
            >
              <Link2 className="w-3.5 h-3.5" /> Reconectar archivo
            </button>
          )}
        </div>
      )}
      {glActive && !showMissing && (
        <StudioFxCanvas
          clip={clip}
          project={project}
          compareOriginal={compareOriginal}
          lutAsset={lutAsset}
          cropMode={cropMode}
          playing={false}
          playhead={0}
          mediaRef={ref}
          className={className}
          aspect={aspect}
          fitMode={fitMode}
          onError={() => setWebglFailed(true)}
        />
      )}
    </>
  );
}

function SyncedAudio({
  clip,
  project,
  playhead,
  playing,
  playbackRate = 1,
  muted,
  ducked,
  masterGain,
  localUrl,
  localUrlMap,
  onLocalUrlError,
  isLocalOnly = false,
}: {
  clip: StudioClip;
  project: StudioProject;
  playhead: number;
  playing: boolean;
  playbackRate?: number;
  muted: boolean;
  ducked: boolean;
  masterGain: number;
  localUrl?: string;
  localUrlMap?: Record<string, string>;
  onLocalUrlError?: (src: string, badLocalUrl: string) => void;
  isLocalOnly?: boolean;
}) {
  const ref = useRef<HTMLAudioElement>(null);
  const lastSeekAtRef = useRef(0);
  const playInFlightRef = useRef(false);
  const playCooldownUntilRef = useRef(0);
  const targetRef = useRef(0);
  const playingRef = useRef(playing);
  playingRef.current = playing;
  const [localFailed, setLocalFailed] = useState(false);
  useEffect(() => {
    setLocalFailed(false);
  }, [clip.src, localUrl]);
  const revAudioSrc = useReversedAudioSrc(clip, clip.reversed && !muted, isLocalOnly, localUrlMap);
  const local = Math.max(0, playhead - clip.timelineStart);
  const target = clip.reversed
    ? Math.max(0, local * clip.speed)
    : Math.max(0, local * clip.speed + clip.sourceStart);
  targetRef.current = target;
  const animVol = hasKeyframesFor(clip, "volume")
    ? getAnimatedClipState(clip, Math.max(0, local)).volume
    : clip.volume;
  const envVol = computeAudioEnvelope({ ...clip, volume: animVol }, playhead, ducked) * masterGain;
  const fxCfg = useMemo(
    () => ({
      voiceEq: clip.voiceEq,
      voiceEffect: clip.voiceEffect,
      enhanceVoice: project.enhanceVoice,
      normalizeLufs: project.normalizeLufs,
      isSpeech: Boolean(clip.isVoice),
    }),
    [clip.voiceEq, clip.voiceEffect, project.enhanceVoice, project.normalizeLufs, clip.isVoice]
  );
  const usingLocal = Boolean(!clip.reversed && localUrl && !localFailed);
  const audioSrc = clip.reversed
    ? (revAudioSrc || undefined)
    : usingLocal
      ? localUrl
      : (isLocalOnly ? undefined : (convertFileSrc(clip.src) || undefined));

  useEffect(() => {
    const el = ref.current;
    return () => {
      disposeStudioAudioFx(el);
    };
  }, []);

  useEffect(() => {
    lastSeekAtRef.current = 0;
    playCooldownUntilRef.current = 0;
  }, [clip.id, audioSrc, playing]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const effRate = Math.min(4, Math.max(0.25, clip.speed * (playbackRate > 0 ? playbackRate : 1)));
    if (Math.abs(el.playbackRate - effRate) > 0.001) el.playbackRate = effRate;
    applyStudioAudioFx(el, envVol, muted || playbackRate < 0, fxCfg);
  }, [clip.speed, playbackRate, envVol, muted, fxCfg]);

  useEffect(() => {
    const el = ref.current;
    if (!el || !playing || clip.reversed || muted) return;
    return registerMasterClock(`aud-${clip.id}`, clip.isVoice ? 8 : 3, () => {
      if (el.ended) return null;
      if (el.paused && performance.now() < playCooldownUntilRef.current) return null;
      if (el.seeking || el.readyState < 3) {
        return { time: getPlayhead(), buffering: true };
      }
      if (el.paused) return null;
      const rawTimelineT = clip.timelineStart + (el.currentTime - clip.sourceStart) / Math.max(0.25, clip.speed || 1);
      if (rawTimelineT < clip.timelineStart - 0.25) {
        return { time: getPlayhead(), buffering: true };
      }
      if (rawTimelineT > clip.timelineStart + clip.duration + 0.5) {
        return null;
      }
      return { time: Math.max(clip.timelineStart, rawTimelineT), buffering: false };
    });
  }, [playing, clip.id, clip.isVoice, clip.reversed, muted, clip.timelineStart, clip.sourceStart, clip.duration, clip.speed]);

  // Bind metadata/seeked catch-up once per audio source
  useEffect(() => {
    const el = ref.current;
    if (!el || !audioSrc) return;
    const onLoaded = () => {
      const clamped = clampSeekTarget(el, targetRef.current);
      if (el.readyState >= 1 && !el.seeking && Math.abs(el.currentTime - clamped) > 0.04) {
        el.currentTime = clamped;
      }
    };
    const onSeeked = () => {
      // Only catch up on seeked while paused to avoid infinite seek storms during playback
      if (playingRef.current) return;
      const clamped = clampSeekTarget(el, targetRef.current);
      if (el.readyState >= 1 && !el.seeking && Math.abs(el.currentTime - clamped) > 0.04) {
        el.currentTime = clamped;
      }
    };
    el.addEventListener("loadedmetadata", onLoaded);
    el.addEventListener("seeked", onSeeked);
    return () => {
      el.removeEventListener("loadedmetadata", onLoaded);
      el.removeEventListener("seeked", onSeeked);
    };
  }, [audioSrc]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if ((clip.reversed && !revAudioSrc) || playbackRate < 0) {
      if (!el.paused) el.pause();
      return;
    }
    const effRate = Math.min(4, Math.max(0.25, clip.speed * (playbackRate > 0 ? playbackRate : 1)));
    const seekTol = playing ? Math.max(0.25, 0.25 * effRate) : 0.04;
    const now = performance.now();
    if (el.readyState >= 1 && !el.seeking && Math.abs(el.currentTime - target) > seekTol) {
      if (!playing || now - lastSeekAtRef.current >= 250) {
        lastSeekAtRef.current = now;
        el.currentTime = target;
      }
    }
    if (playing && el.paused && !playInFlightRef.current && now >= playCooldownUntilRef.current) {
      playInFlightRef.current = true;
      void el.play().catch(() => {
        playCooldownUntilRef.current = performance.now() + 500;
      }).finally(() => {
        playInFlightRef.current = false;
      });
    }
    if (!playing && !el.paused) el.pause();
  }, [target, playing, playbackRate, clip.speed, clip.reversed, revAudioSrc]);

  return (
    <audio
      ref={ref}
      src={audioSrc}
      crossOrigin={mediaCrossOrigin(audioSrc)}
      preload="auto"
      onError={() => {
        if (usingLocal && localUrl) {
          setLocalFailed(true);
          onLocalUrlError?.(clip.src, localUrl);
        }
      }}
    />
  );
}

function computeRenderedMediaBox(
  frameW: number,
  frameH: number,
  clip: StudioClip,
  fitMode: StudioProject["fitMode"]
) {
  const isRotated90 = Math.abs(clip.rotation % 180) === 90;
  const rawW = (isRotated90 ? clip.sourceHeight : clip.sourceWidth) || 0;
  const rawH = (isRotated90 ? clip.sourceWidth : clip.sourceHeight) || 0;
  // Fallback to 16:9 when source metadata is missing instead of distorting to frame aspect (S-15)
  const sw = rawW > 0 && rawH > 0 ? rawW : 16;
  const sh = rawW > 0 && rawH > 0 ? rawH : 9;
  if (fitMode === "cover") return { left: 0, top: 0, width: frameW, height: frameH };
  const mediaRatio = sw / sh;
  const frameRatio = frameW / Math.max(1, frameH);
  if (mediaRatio > frameRatio) {
    const h = frameW / mediaRatio;
    return { left: 0, top: (frameH - h) / 2, width: frameW, height: h };
  }
  const w = frameH * mediaRatio;
  return { left: (frameW - w) / 2, top: 0, width: w, height: frameH };
}

const SNAP_POINTS = [0, 25, 33.3, 50, 66.7, 75, 100];
function snapPct(v: number): { val: number; line: number | null } {
  for (const pt of SNAP_POINTS) {
    if (Math.abs(v - pt) <= 2.2) return { val: pt, line: pt };
  }
  return { val: Number(v.toFixed(1)), line: null };
}

function isCustomTransform(c: StudioClip): boolean {
  return Math.abs(c.scale - 1) > 0.005 || Math.abs(c.posX - 50) > 0.1 || Math.abs(c.posY - 50) > 0.1;
}

type ResizeCorner = "nw" | "ne" | "sw" | "se";

function CornerResizeHandles({
  onStart,
}: {
  onStart: (e: React.PointerEvent, corner: ResizeCorner) => void;
}) {
  return (
    <>
      {(["nw", "ne", "sw", "se"] as const).map((corner) => (
        <div
          key={corner}
          onPointerDown={(e) => onStart(e, corner)}
          title="Arrastra para redimensionar · Doble clic en el clip para recortar"
          className={`touch-none absolute w-3 h-3 rounded-[3px] bg-[var(--accent)] border-2 border-white z-20 ${
            corner.includes("n") ? "-top-1.5" : "-bottom-1.5"
          } ${corner.includes("w") ? "-left-1.5" : "-right-1.5"} ${
            corner === "nw" || corner === "se" ? "cursor-nwse-resize" : "cursor-nesw-resize"
          }`}
        />
      ))}
    </>
  );
}

interface PreviewActiveLayersProps {
  project: StudioProject;
  trackMap: Map<string, { t: StudioProject["tracks"][number]; i: number }>;
  hasV1Clips: boolean;
  selectedClipId: string | null;
  cropMode: boolean;
  playing: boolean;
  playbackRate: number;
  compareOriginal: boolean;
  lutAsset: LutCubeAsset | null;
  proxyMap?: Record<string, string>;
  onProxyError?: (src: string, badProxyPath: string) => void;
  localUrlMap?: Record<string, string>;
  onLocalUrlError?: (src: string, badLocalUrl: string) => void;
  localOnlyPaths?: Set<string>;
  missingPaths?: Set<string>;
  onOpenRelink?: (src?: string) => void;
  masterGain: number;
  frameSize: { w: number; h: number };
  fontScale: number;
  subPos: string;
  editingTextId: string | null;
  editingDraft: string;
  setEditingTextId: (id: string | null) => void;
  setEditingDraft: (v: string) => void;
  cancelEditRef: React.MutableRefObject<boolean>;
  startCanvasDrag: (e: React.PointerEvent, clip: StudioClip, mode?: "move" | "resize", corner?: ResizeCorner) => void;
  commitInlineText: (clip: StudioClip) => void;
  onUpdateClipLive: (id: string, patch: Partial<StudioClip>) => void;
  onCommitClipPatch: (before: StudioClip, patch: Partial<StudioClip>) => void;
  onExitCropMode: () => void;
  onEnterCropMode?: () => void;
  onSelectClip: (id: string) => void;
}

const PreviewActiveLayers = memo(function PreviewActiveLayers(l: PreviewActiveLayersProps) {
  const { project, trackMap, hasV1Clips, selectedClipId, cropMode, playing, playbackRate, masterGain, frameSize, fontScale, subPos } = l;
  const { clips } = project;
  const sub = project.subtitleStyle;
  const currentTime = usePlayhead();
  const blurCanvasRef = useRef<HTMLCanvasElement>(null);

  const isActiveAt = (c: StudioClip, t: number) => t >= c.timelineStart && t < c.timelineStart + c.duration;
  const anySolo = useMemo(() => project.tracks.some((t) => t.solo), [project.tracks]);
  const upcomingLimit = project.previewQuality === "quarter" ? 0 : 1;

  // Precompute sorted structural boundary timestamps once per project edit (O(log N) lookup per frame
  // instead of 7 full-array .filter().sort() passes at 60fps during playback).
  const layerBounds = useMemo(() => {
    const pts: number[] = [];
    for (const c of clips) {
      pts.push(c.timelineStart, c.timelineStart + c.duration);
      if (c.kind === "video" && upcomingLimit > 0) {
        pts.push(Math.max(0, c.timelineStart - 2.5));
      }
      if (isOverlapTransition(c.transitionIn)) {
        const td = Math.max(0.15, Math.min(c.transitionDur || 0.5, c.duration * 0.85));
        pts.push(c.timelineStart + td);
      }
    }
    pts.sort((a, b) => a - b);
    const dedup: number[] = [];
    for (const v of pts) {
      if (dedup.length === 0 || v - dedup[dedup.length - 1] > 0.0005) dedup.push(v);
    }
    return dedup;
  }, [clips, upcomingLimit]);

  let layerBucket = 0;
  {
    let lo = 0;
    let hi = layerBounds.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (layerBounds[mid] <= currentTime) lo = mid + 1;
      else hi = mid;
    }
    layerBucket = lo;
  }

  const bucketData = useMemo(() => {
    const t = currentTime;
    const isVisible = (c: StudioClip) => !trackMap.get(c.trackId)?.t.hidden;
    const isAudibleTrack = (trackId: string) => {
      const tr = trackMap.get(trackId)?.t;
      if (!tr || tr.muted) return false;
      return !anySolo || Boolean(tr.solo);
    };
    const byTrackDesc = (a: StudioClip, b: StudioClip) =>
      (trackMap.get(b.trackId)?.i ?? 0) - (trackMap.get(a.trackId)?.i ?? 0);

    let primaryBase: StudioClip | null = null;
    const visualFallbacks: StudioClip[] = [];
    const textList: StudioClip[] = [];
    const subList: StudioClip[] = [];
    const audioList: StudioClip[] = [];
    const upcomingCandidates: StudioClip[] = [];

    for (const c of clips) {
      const active = isActiveAt(c, t);
      if (c.kind === "video" || c.kind === "image") {
        if (active && isVisible(c)) {
          if (c.trackId === "v1" && !primaryBase) primaryBase = c;
          else visualFallbacks.push(c);
        } else if (c.kind === "video" && c.src && upcomingLimit > 0 && c.timelineStart > t && c.timelineStart - t <= 2.5) {
          upcomingCandidates.push(c);
        }
      } else if (c.kind === "text") {
        if (active && isVisible(c)) textList.push(c);
      } else if (c.kind === "subtitle") {
        if (active && isVisible(c) && c.text.trim().length > 0) subList.push(c);
      } else if (c.kind === "audio") {
        if (active && !c.muted && isAudibleTrack(c.trackId)) audioList.push(c);
      }
    }

    let base: StudioClip | null = primaryBase;
    if (!base && !hasV1Clips && visualFallbacks.length > 0) {
      visualFallbacks.sort(byTrackDesc);
      base = visualFallbacks[0];
    }

    // Outgoing visual clip held underneath incoming clip during seamless dissolve/slide/zoom cuts
    let underBase: StudioClip | null = null;
    if (base && !cropMode && isOverlapTransition(base.transitionIn)) {
      const td = Math.max(0.15, Math.min(base.transitionDur || 0.5, base.duration * 0.85));
      const local = t - base.timelineStart;
      if (local >= 0 && local < td) {
        let bestEnd = -1;
        for (const c of clips) {
          if (
            c.id !== base.id &&
            c.trackId === base.trackId &&
            (c.kind === "video" || c.kind === "image") &&
            isVisible(c) &&
            Math.abs(c.timelineStart + c.duration - base.timelineStart) <= 0.15
          ) {
            const end = c.timelineStart + c.duration;
            if (end > bestEnd) { bestEnd = end; underBase = c; }
          }
        }
      }
    }

    const ovList = visualFallbacks
      .filter((c) => c.id !== base?.id && c.trackId !== "v1")
      .sort(byTrackDesc);

    const upOut: StudioClip[] = [];
    if (upcomingLimit > 0 && upcomingCandidates.length > 0) {
      upcomingCandidates.sort((a, b) => a.timelineStart - b.timelineStart);
      const seenSrc = new Set<string>();
      for (const c of upcomingCandidates) {
        if (seenSrc.has(c.src)) continue;
        seenSrc.add(c.src);
        upOut.push(c);
        if (upOut.length >= upcomingLimit) break;
      }
    }

    textList.sort(byTrackDesc);
    subList.sort(byTrackDesc);

    let ducked = false;
    if (project.autoDucking) {
      const hasEmbeddedVoice = Boolean(
        (base && base.kind === "video" && base.hasEmbeddedAudio && !base.muted && base.volume > 0.02 && isAudibleTrack(base.trackId)) ||
        ovList.some((o) => o.kind === "video" && o.hasEmbeddedAudio && !o.muted && o.volume > 0.02 && isAudibleTrack(o.trackId))
      );
      const hasVoiceover = audioList.some((a) => a.isVoice && a.volume > 0.02);
      ducked = hasVoiceover || subList.length > 0 || hasEmbeddedVoice;
    }

    return {
      baseClip: base,
      underBaseClip: underBase,
      overlays: ovList,
      upcomingVideos: upOut,
      activeTexts: textList,
      activeSubs: subList,
      activeAudios: audioList,
      voiceActive: ducked,
    };
  }, [layerBucket, clips, trackMap, hasV1Clips, anySolo, cropMode, upcomingLimit, project.autoDucking]);

  const { baseClip, underBaseClip, overlays, upcomingVideos, activeTexts, activeSubs, activeAudios, voiceActive } = bucketData;
  const isTrackAudible = (trackId: string) => {
    const tr = trackMap.get(trackId)?.t;
    if (!tr || tr.muted) return false;
    return !anySolo || Boolean(tr.solo);
  };
  const trackGainFor = (trackId: string) => Math.max(0, Math.min(2, trackMap.get(trackId)?.t.volume ?? 1));

  const baseMuted = !baseClip || baseClip.muted || !baseClip.hasEmbeddedAudio || !isTrackAudible(baseClip.trackId);
  const cropTarget = cropMode
    ? clips.find((c) => c.id === selectedClipId && (c.kind === "video" || c.kind === "image") && isActiveAt(c, currentTime)) ?? null
    : null;
  const visibleOverlays = cropTarget && cropTarget.trackId === "v1" ? [] : overlays;

  return (
    <>
      {underBaseClip && (() => {
        const heldTime = Math.max(underBaseClip.timelineStart, underBaseClip.timelineStart + underBaseClip.duration - 0.04);
        const uAnim = getAnimatedClipState(underBaseClip, Math.max(0, heldTime - underBaseClip.timelineStart));
        const uFree = isCustomTransform(underBaseClip) || hasKeyframesFor(underBaseClip, "posX") || hasKeyframesFor(underBaseClip, "posY") || hasKeyframesFor(underBaseClip, "scale");
        const uWebgl = shouldUseWebglFx(underBaseClip, project, l.lutAsset, l.compareOriginal, false);
        const uCss = uWebgl ? undefined : buildCssFilterForClip(project, underBaseClip, l.compareOriginal);
        const uCrop = uWebgl ? {} : computeCropCss(underBaseClip);
        const uMot = uWebgl ? computeMotionOnlyTransform(underBaseClip, heldTime) : computeMotionTransform(underBaseClip, heldTime);
        const uAspect = uWebgl ? effectiveSourceAspect(underBaseClip) : effectiveSourceAspect({ ...underBaseClip, rotation: 0 });
        const uFit: "none" | "contain" | "cover" = uFree ? "none" : project.fitMode === "cover" ? "cover" : "contain";
        const uMediaClass = uFree ? "w-full h-full pointer-events-none" : `w-full h-full pointer-events-none ${project.fitMode === "cover" ? "object-cover" : "object-contain"}`;
        const uBox = uFree ? computeContainBoxSize(frameSize.w, frameSize.h, uAspect, uAnim.scale) : null;
        const uWrapStyle: React.CSSProperties = uFree && uBox
          ? {
              position: "absolute",
              left: `${uAnim.posX}%`,
              top: `${uAnim.posY}%`,
              width: `${uBox.width}px`,
              height: `${uBox.height}px`,
              opacity: uAnim.opacity,
              transform: `translate(-50%, -50%) ${uMot}`.trim(),
            }
          : { opacity: uAnim.opacity, transform: uMot || undefined };
        const uMask = (() => {
          if (uWebgl) return {};
          if (underBaseClip.mask !== "rounded") return computeMaskCss(underBaseClip);
          const bw = uFree && uBox ? uBox.width : frameSize.w;
          const bh = uFree && uBox ? uBox.height : frameSize.h;
          return { borderRadius: `${Math.round(Math.min(bw, bh) * 0.16)}px`, overflow: "hidden" };
        })();
        return (
          <div className={uFree ? "pointer-events-none z-[1]" : "pointer-events-none absolute inset-0 z-[1]"} style={uWrapStyle}>
            <div className={uFree ? "w-full" : "w-full h-full"} style={uCrop}>
              {underBaseClip.kind === "video" ? (
                <SyncedVideo
                  key={`under-${underBaseClip.id}`}
                  clip={underBaseClip}
                  project={project}
                  playhead={heldTime}
                  playing={false}
                  muted
                  masterGain={0}
                  useWebgl={uWebgl}
                  lutAsset={l.lutAsset}
                  compareOriginal={l.compareOriginal}
                  cropMode={false}
                  aspect={uAspect}
                  fitMode={uFit}
                  proxySrc={l.proxyMap?.[underBaseClip.src]}
                  onProxyError={l.onProxyError}
                  localUrl={l.localUrlMap?.[underBaseClip.src]}
                  onLocalUrlError={l.onLocalUrlError}
                  isLocalOnly={Boolean(l.localOnlyPaths?.has(underBaseClip.src))}
                  isMissing={Boolean(l.missingPaths?.has(underBaseClip.src))}
                  className={uMediaClass}
                  style={{ filter: uCss, ...uMask }}
                />
              ) : (
                <SyncedImage
                  clip={underBaseClip}
                  project={project}
                  useWebgl={uWebgl}
                  lutAsset={l.lutAsset}
                  compareOriginal={l.compareOriginal}
                  cropMode={false}
                  aspect={uAspect}
                  fitMode={uFit}
                  localUrl={l.localUrlMap?.[underBaseClip.src]}
                  onLocalUrlError={l.onLocalUrlError}
                  isLocalOnly={Boolean(l.localOnlyPaths?.has(underBaseClip.src))}
                  isMissing={Boolean(l.missingPaths?.has(underBaseClip.src))}
                  className={uMediaClass}
                  style={{ filter: uCss, ...uMask }}
                />
              )}
            </div>
          </div>
        );
      })()}

      {baseClip && (() => {
        const isCroppingThis = Boolean(cropTarget && cropTarget.id === baseClip.id);
        const anim = getAnimatedClipState(baseClip, Math.max(0, currentTime - baseClip.timelineStart));
        const hasBaseKf = hasKeyframesFor(baseClip, "posX") || hasKeyframesFor(baseClip, "posY") || hasKeyframesFor(baseClip, "scale");
        const freeBase = isCustomTransform(baseClip) || hasBaseKf;
        const tr = isCroppingThis ? { opacity: 1, transform: "" } : computeTransitionCss(baseClip, currentTime);
        const useWebgl = shouldUseWebglFx(baseClip, project, l.lutAsset, l.compareOriginal, isCroppingThis);
        const mot = isCroppingThis ? "" : useWebgl ? computeMotionOnlyTransform(baseClip, currentTime) : computeMotionTransform(baseClip, currentTime);
        const baseCssFilter = useWebgl ? undefined : buildCssFilterForClip(project, baseClip, l.compareOriginal);
        const blurCssFilter = buildCssFilterForClip(project, baseClip, l.compareOriginal);
        const cropCss = useWebgl || isCroppingThis ? {} : computeCropCss(baseClip);
        const effAspect = effectiveSourceAspect(baseClip);
        const glAspect = isCroppingThis ? effectiveSourceAspect({ ...baseClip, rotation: 0, cropX: 0, cropY: 0, cropW: 1, cropH: 1 }) : effAspect;
        const maskCss = (() => {
          if (useWebgl || isCroppingThis) return {};
          if (baseClip.mask !== "rounded") return computeMaskCss(baseClip);
          const bw = freeBase ? Math.max(15, anim.scale * 100) / 100 * frameSize.w : frameSize.w;
          const bh = freeBase ? bw / effAspect : frameSize.h;
          return { borderRadius: `${Math.round(Math.min(bw, bh) * 0.16)}px`, overflow: "hidden" };
        })();
        const isSel = baseClip.id === selectedClipId && !cropMode;
        const baseLocked = Boolean(trackMap.get(baseClip.trackId)?.t.locked);
        const openCrop = () => {
          if (baseLocked) return;
          l.onSelectClip(baseClip.id);
          l.onEnterCropMode?.();
        };
        const baseBox = freeBase ? computeContainBoxSize(frameSize.w, frameSize.h, glAspect, anim.scale) : null;
        const baseStyle: React.CSSProperties = freeBase && baseBox
          ? {
              position: "absolute",
              left: `${anim.posX}%`,
              top: `${anim.posY}%`,
              width: `${baseBox.width}px`,
              height: `${baseBox.height}px`,
              opacity: anim.opacity * tr.opacity,
              transform: `translate(-50%, -50%) ${tr.transform} ${mot}`.trim(),
            }
          : { opacity: anim.opacity * tr.opacity, transform: `${tr.transform} ${mot}`.trim() || undefined };
        const baseClass = freeBase
          ? `touch-none ${baseLocked ? "cursor-not-allowed" : "cursor-move"} ${isSel ? "ring-1 ring-[var(--accent)] rounded-[4px] z-[5]" : "z-[2]"}`
          : `relative w-full h-full z-[2] touch-none ${baseLocked ? "cursor-not-allowed" : "cursor-move"} ${isSel ? "ring-1 ring-inset ring-[var(--accent)]" : ""}`;
        const effMediaFit = isCroppingThis ? "contain" : project.fitMode;
        const mediaClass = freeBase
          ? "w-full h-full pointer-events-none"
          : `w-full h-full pointer-events-none ${effMediaFit === "cover" ? "object-cover" : "object-contain"}`;
        const showBlurBackdrop = project.fitMode === "blur" && project.aspect !== "original" && !isCroppingThis;
        const baseFitMode: "none" | "contain" | "cover" = freeBase
          ? "none"
          : isCroppingThis
            ? "contain"
            : project.fitMode === "cover"
              ? "cover"
              : "contain";
        const blurRotNorm = ((Math.round(baseClip.rotation || 0) % 360) + 360) % 360;
        const blurRot90 = blurRotNorm === 90 || blurRotNorm === 270;
        const blurCoverBoost = blurRot90
          ? Math.max(frameSize.w / Math.max(1, frameSize.h), frameSize.h / Math.max(1, frameSize.w)) * 1.12
          : 1.12;
        const blurTransform = `scale(${blurCoverBoost.toFixed(3)}) ${blurRotNorm ? `rotate(${blurRotNorm}deg) ` : ""}${baseClip.flipH ? "scaleX(-1)" : ""}`.trim();
        const blurCanvasW = 64;
        const blurCanvasH = Math.max(24, Math.min(128, Math.round(64 / Math.max(0.25, effAspect))));
        const blurOpacity = anim.opacity * tr.opacity;
        return (
          <>
            {showBlurBackdrop && baseClip.kind === "image" && !l.missingPaths?.has(baseClip.src) && (l.localUrlMap?.[baseClip.src] || (!l.localOnlyPaths?.has(baseClip.src) && convertFileSrc(baseClip.src))) && (() => {
              const blurLocalUrl = l.localUrlMap?.[baseClip.src];
              const blurSrc = blurLocalUrl || convertFileSrc(baseClip.src);
              return (
                <img
                  src={blurSrc}
                  crossOrigin={mediaCrossOrigin(blurSrc)}
                  alt=""
                  onError={() => {
                    if (blurLocalUrl) l.onLocalUrlError?.(baseClip.src, blurLocalUrl);
                  }}
                  style={{
                    filter: `${blurCssFilter && blurCssFilter !== "none" ? blurCssFilter + " " : ""}blur(24px)`,
                    transform: blurTransform,
                    opacity: blurOpacity * 0.75,
                    ...computeCropCss(baseClip),
                  }}
                  className="absolute inset-0 w-full h-full object-cover will-change-transform pointer-events-none"
                />
              );
            })()}
            {showBlurBackdrop && baseClip.kind === "video" && (
              <canvas
                ref={blurCanvasRef}
                width={blurCanvasW}
                height={blurCanvasH}
                style={{
                  transform: blurTransform,
                  opacity: blurOpacity * 0.7,
                }}
                className="absolute inset-0 w-full h-full object-cover blur-xl pointer-events-none"
              />
            )}
            <div
              onPointerDown={(e) => l.startCanvasDrag(e, baseClip)}
              onDoubleClick={(e) => { e.stopPropagation(); openCrop(); }}
              title={baseLocked ? "Pista bloqueada" : "Arrastra para mover · Esquinas redimensionan · Doble clic recorta"}
              style={baseStyle}
              className={baseClass}
            >
              <div className="w-full h-full" style={cropCss}>
                {baseClip.kind === "video" ? (
                  <SyncedVideo
                    key={`${baseClip.trackId}:${baseClip.src}`}
                    clip={baseClip}
                    project={project}
                    playhead={currentTime}
                    playing={playing}
                    playbackRate={playbackRate}
                    muted={baseMuted}
                    masterGain={masterGain * trackGainFor(baseClip.trackId)}
                    useWebgl={useWebgl}
                    lutAsset={l.lutAsset}
                    compareOriginal={l.compareOriginal}
                    cropMode={isCroppingThis}
                    aspect={glAspect}
                    fitMode={baseFitMode}
                    proxySrc={l.proxyMap?.[baseClip.src]}
                    onProxyError={l.onProxyError}
                    localUrl={l.localUrlMap?.[baseClip.src]}
                    localUrlMap={l.localUrlMap}
                    onLocalUrlError={l.onLocalUrlError}
                    isLocalOnly={Boolean(l.localOnlyPaths?.has(baseClip.src))}
                    isMissing={Boolean(l.missingPaths?.has(baseClip.src))}
                    onOpenRelink={l.onOpenRelink}
                    blurCanvasRef={showBlurBackdrop ? blurCanvasRef : undefined}
                    blurFilter={blurCssFilter}
                    className={mediaClass}
                    style={{ filter: baseCssFilter, ...maskCss }}
                  />
                ) : (
                  <SyncedImage
                    clip={baseClip}
                    project={project}
                    useWebgl={useWebgl}
                    lutAsset={l.lutAsset}
                    compareOriginal={l.compareOriginal}
                    cropMode={isCroppingThis}
                    aspect={glAspect}
                    fitMode={baseFitMode}
                    localUrl={l.localUrlMap?.[baseClip.src]}
                    onLocalUrlError={l.onLocalUrlError}
                    isLocalOnly={Boolean(l.localOnlyPaths?.has(baseClip.src))}
                    isMissing={Boolean(l.missingPaths?.has(baseClip.src))}
                    onOpenRelink={l.onOpenRelink}
                    className={mediaClass}
                    style={{ filter: baseCssFilter, ...maskCss }}
                  />
                )}
              </div>
              {isSel && !baseLocked && (
                <CornerResizeHandles onStart={(e, corner) => l.startCanvasDrag(e, baseClip, "resize", corner)} />
              )}
            </div>
          </>
        );
      })()}

      {visibleOverlays.map((ov) => {
        const isCroppingOv = Boolean(cropTarget && cropTarget.id === ov.id);
        const anim = getAnimatedClipState(ov, Math.max(0, currentTime - ov.timelineStart));
        const tr = isCroppingOv ? { opacity: 1, transform: "" } : computeTransitionCss(ov, currentTime);
        const useWebgl = shouldUseWebglFx(ov, project, l.lutAsset, l.compareOriginal, isCroppingOv);
        const mot = isCroppingOv ? "" : useWebgl ? computeMotionOnlyTransform(ov, currentTime) : computeMotionTransform(ov, currentTime);
        const ovCssFilter = useWebgl ? undefined : buildCssFilterForClip(project, ov, l.compareOriginal);
        const cropCss = useWebgl || isCroppingOv ? {} : computeCropCss(ov);
        const effAspect = effectiveSourceAspect(ov);
        const maskCss = (() => {
          if (useWebgl || isCroppingOv) return {};
          if (ov.mask !== "rounded") return computeMaskCss(ov);
          const bw = Math.max(15, anim.scale * 100) / 100 * frameSize.w;
          const bh = bw / effAspect;
          return { borderRadius: `${Math.round(Math.min(bw, bh) * 0.16)}px`, overflow: "hidden" };
        })();
        // Hold outgoing overlay tail frame underneath incoming overlay during dissolve/slide/zoom cuts
        const underOv = (() => {
          if (cropMode || !isOverlapTransition(ov.transitionIn)) return null;
          const td = Math.max(0.15, Math.min(ov.transitionDur || 0.5, ov.duration * 0.85));
          const local = currentTime - ov.timelineStart;
          if (local < 0 || local >= td) return null;
          return (
            clips
              .filter(
                (c) =>
                  c.id !== ov.id &&
                  c.trackId === ov.trackId &&
                  (c.kind === "video" || c.kind === "image") &&
                  !trackMap.get(c.trackId)?.t.hidden &&
                  Math.abs(c.timelineStart + c.duration - ov.timelineStart) <= 0.15
              )
              .sort((a, b) => b.timelineStart + b.duration - (a.timelineStart + a.duration))[0] ?? null
          );
        })();
        const renderUnderOv = underOv ? (() => {
          const uHeld = Math.max(underOv.timelineStart, underOv.timelineStart + underOv.duration - 0.04);
          const uAnim = getAnimatedClipState(underOv, Math.max(0, uHeld - underOv.timelineStart));
          const uWebgl = shouldUseWebglFx(underOv, project, l.lutAsset, l.compareOriginal, false);
          const uCss = uWebgl ? undefined : buildCssFilterForClip(project, underOv, l.compareOriginal);
          const uCrop = uWebgl ? {} : computeCropCss(underOv);
          const uMot = uWebgl ? computeMotionOnlyTransform(underOv, uHeld) : computeMotionTransform(underOv, uHeld);
          const uAspect = uWebgl ? effectiveSourceAspect(underOv) : effectiveSourceAspect({ ...underOv, rotation: 0 });
          const uBox = computeContainBoxSize(frameSize.w, frameSize.h, uAspect, uAnim.scale);
          const uWrap: React.CSSProperties = {
            position: "absolute", left: `${uAnim.posX}%`, top: `${uAnim.posY}%`,
            width: `${uBox.width}px`, height: `${uBox.height}px`, opacity: uAnim.opacity,
            transform: `translate(-50%, -50%) ${uMot}`.trim(),
          };
          const uMask = (() => {
            if (uWebgl) return {};
            if (underOv.mask !== "rounded") return computeMaskCss(underOv);
            return { borderRadius: `${Math.round(Math.min(uBox.width, uBox.height) * 0.16)}px`, overflow: "hidden" };
          })();
          return (
            <div key={`uov-${underOv.id}-${ov.id}`} style={uWrap} className="pointer-events-none z-[4]">
              <div className="w-full h-full" style={uCrop}>
                {underOv.kind === "image" ? (
                  <SyncedImage
                    clip={underOv}
                    project={project}
                    useWebgl={uWebgl}
                    lutAsset={l.lutAsset}
                    compareOriginal={l.compareOriginal}
                    cropMode={false}
                    aspect={uAspect}
                    localUrl={l.localUrlMap?.[underOv.src]}
                    onLocalUrlError={l.onLocalUrlError}
                    isLocalOnly={Boolean(l.localOnlyPaths?.has(underOv.src))}
                    isMissing={Boolean(l.missingPaths?.has(underOv.src))}
                    style={{ filter: uCss, ...uMask }}
                    className="w-full h-full rounded-[4px] pointer-events-none"
                  />
                ) : (
                  <SyncedVideo
                    clip={underOv}
                    project={project}
                    playhead={uHeld}
                    playing={false}
                    muted
                    masterGain={0}
                    useWebgl={uWebgl}
                    lutAsset={l.lutAsset}
                    compareOriginal={l.compareOriginal}
                    cropMode={false}
                    aspect={uAspect}
                    proxySrc={l.proxyMap?.[underOv.src]}
                    onProxyError={l.onProxyError}
                    localUrl={l.localUrlMap?.[underOv.src]}
                    onLocalUrlError={l.onLocalUrlError}
                    isLocalOnly={Boolean(l.localOnlyPaths?.has(underOv.src))}
                    isMissing={Boolean(l.missingPaths?.has(underOv.src))}
                    style={{ filter: uCss, ...uMask }}
                    className="w-full h-full rounded-[4px] pointer-events-none"
                  />
                )}
              </div>
            </div>
          );
        })() : null;
        const isSel = ov.id === selectedClipId && !cropMode;
        const ovLocked = Boolean(trackMap.get(ov.trackId)?.t.locked);
        const openOvCrop = () => {
          if (ovLocked) return;
          l.onSelectClip(ov.id);
          l.onEnterCropMode?.();
        };
        const ovGlAspect = isCroppingOv ? effectiveSourceAspect({ ...ov, rotation: 0, cropX: 0, cropY: 0, cropW: 1, cropH: 1 }) : effAspect;
        const ovBox = computeContainBoxSize(frameSize.w, frameSize.h, ovGlAspect, anim.scale);
        const wrapStyle: React.CSSProperties = {
          position: "absolute", left: `${anim.posX}%`, top: `${anim.posY}%`,
          width: `${ovBox.width}px`, height: `${ovBox.height}px`, opacity: anim.opacity * tr.opacity,
          transform: `translate(-50%, -50%) ${tr.transform} ${mot}`.trim(),
        };
        const handles = isSel && !ovLocked ? (
          <CornerResizeHandles onStart={(e, corner) => l.startCanvasDrag(e, ov, "resize", corner)} />
        ) : null;
        if (ov.kind === "image") {
          return (
            <div key={ov.id} className="contents">
            {renderUnderOv}
            <div
              onPointerDown={(e) => l.startCanvasDrag(e, ov)}
              onDoubleClick={(e) => { e.stopPropagation(); openOvCrop(); }}
              title={ovLocked ? "Pista bloqueada" : "Arrastra para mover · Esquinas redimensionan · Doble clic recorta"}
              style={wrapStyle}
              className={`touch-none ${ovLocked ? "cursor-not-allowed" : "cursor-move"} ${isSel ? "ring-1 ring-[var(--accent)] rounded-[4px] z-10" : "z-[5]"}`}
            >
              <div className="w-full h-full" style={cropCss}>
                <SyncedImage
                  clip={ov}
                  project={project}
                  useWebgl={useWebgl}
                  lutAsset={l.lutAsset}
                  compareOriginal={l.compareOriginal}
                  cropMode={isCroppingOv}
                  aspect={ovGlAspect}
                  localUrl={l.localUrlMap?.[ov.src]}
                  onLocalUrlError={l.onLocalUrlError}
                  isLocalOnly={Boolean(l.localOnlyPaths?.has(ov.src))}
                  isMissing={Boolean(l.missingPaths?.has(ov.src))}
                  onOpenRelink={l.onOpenRelink}
                  style={{ filter: ovCssFilter, ...maskCss }}
                  className="w-full h-full rounded-[4px] pointer-events-none"
                />
              </div>
              {handles}
            </div>
            </div>
          );
        }
        const ovMuted = ov.muted || !ov.hasEmbeddedAudio || !isTrackAudible(ov.trackId);
        return (
          <div key={ov.id} className="contents">
          {renderUnderOv}
          <div
            onPointerDown={(e) => l.startCanvasDrag(e, ov)}
            onDoubleClick={(e) => { e.stopPropagation(); openOvCrop(); }}
            title={ovLocked ? "Pista bloqueada" : "Arrastra para mover · Esquinas redimensionan · Doble clic recorta"}
            style={wrapStyle}
            className={`touch-none ${ovLocked ? "cursor-not-allowed" : "cursor-move"} ${isSel ? "ring-1 ring-[var(--accent)] rounded-[4px] z-10" : "z-[5]"}`}
          >
            <div className="w-full h-full" style={cropCss}>
              <SyncedVideo
                clip={ov}
                project={project}
                playhead={currentTime}
                playing={playing}
                playbackRate={playbackRate}
                muted={ovMuted}
                ducked={voiceActive && !ov.isVoice}
                masterGain={masterGain * trackGainFor(ov.trackId)}
                useWebgl={useWebgl}
                lutAsset={l.lutAsset}
                compareOriginal={l.compareOriginal}
                cropMode={isCroppingOv}
                aspect={ovGlAspect}
                proxySrc={l.proxyMap?.[ov.src]}
                onProxyError={l.onProxyError}
                localUrl={l.localUrlMap?.[ov.src]}
                localUrlMap={l.localUrlMap}
                onLocalUrlError={l.onLocalUrlError}
                isLocalOnly={Boolean(l.localOnlyPaths?.has(ov.src))}
                isMissing={Boolean(l.missingPaths?.has(ov.src))}
                onOpenRelink={l.onOpenRelink}
                style={{ filter: ovCssFilter, ...maskCss }}
                className="w-full h-full rounded-[4px] pointer-events-none"
              />
            </div>
            {handles}
          </div>
          </div>
        );
      })}

      {/* Vignette strictly above video/image layers and BELOW titles & subtitles */}
      {project.vignette && !l.compareOriginal && (
        <div
          className="pointer-events-none absolute inset-0 z-15"
          style={{ background: "radial-gradient(circle, transparent 48%, rgba(0,0,0,0.6) 100%)" }}
        />
      )}

      {activeTexts.map((t) => {
        const isSel = t.id === selectedClipId && !cropMode;
        const isEditing = l.editingTextId === t.id;
        const txtLocked = Boolean(trackMap.get(t.trackId)?.t.locked);
        const localT = Math.max(0, currentTime - t.timelineStart);
        const animT = getAnimatedClipState(t, localT);
        const clampedX = Math.max(5, Math.min(95, animT.posX));
        const clampedY = Math.max(5, Math.min(95, animT.posY));
        const fadeInGain = t.fadeIn > 0.01 ? Math.min(1, Math.max(0, localT / t.fadeIn)) : 1;
        const fadeOutGain = t.fadeOut > 0.01 ? Math.min(1, Math.max(0, (t.duration - localT) / t.fadeOut)) : 1;
        const effOpacity = animT.opacity * Math.min(fadeInGain, fadeOutGain);
        const bgOp = t.bgOpacity ?? 0.65;
        const bgHex = t.bgColor || "#000000";
        const bgAlphaHex = Math.round(Math.max(0, Math.min(1, bgOp)) * 255).toString(16).padStart(2, "0");
        return (
          <div
            key={t.id}
            onPointerDown={(e) => l.startCanvasDrag(e, t)}
            onDoubleClick={(e) => {
              if (txtLocked) return;
              e.stopPropagation();
              l.cancelEditRef.current = false;
              l.setEditingTextId(t.id);
              l.setEditingDraft(t.text);
            }}
            title={txtLocked ? "Pista de texto bloqueada" : "Arrastra para mover (Shift bloquea eje) · Doble clic para editar"}
            style={{
              left: `${clampedX}%`,
              top: `${clampedY}%`,
              color: t.color || "#FFFFFF",
              fontSize: `${Math.max(10, t.fontSize * (animT.scale ?? 1) * fontScale)}px`,
              fontFamily: t.fontFamily || sub.fontFamily,
              fontWeight: t.fontWeight ?? 700,
              textAlign: t.textAlign ?? "center",
              backgroundColor: bgOp <= 0.02 ? "transparent" : `${bgHex}${bgAlphaHex}`,
              opacity: effOpacity,
              transform: `translate(-50%, -50%) rotate(${t.rotation || 0}deg)`,
            }}
            className={`touch-none absolute max-w-[90%] px-3 py-1 rounded-[3px] whitespace-pre-wrap break-words leading-tight z-25 ${txtLocked ? "cursor-not-allowed" : "cursor-move"} ${isSel ? "ring-1 ring-[var(--accent)]" : ""}`}
          >
            {isEditing ? (
              <textarea
                autoFocus
                rows={Math.max(1, l.editingDraft.split("\n").length)}
                value={l.editingDraft}
                onChange={(e) => l.setEditingDraft(e.target.value)}
                onPointerDown={(e) => e.stopPropagation()}
                onBlur={() => {
                  if (l.cancelEditRef.current) {
                    l.cancelEditRef.current = false;
                    return;
                  }
                  l.commitInlineText(t);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    l.commitInlineText(t);
                  } else if (e.key === "Escape") {
                    e.preventDefault();
                    e.stopPropagation();
                    l.cancelEditRef.current = true;
                    l.setEditingTextId(null);
                  }
                }}
                style={{ color: t.color || "#FFFFFF", fontSize: "inherit", fontFamily: "inherit" }}
                className="bg-black/80 outline-none border border-[var(--accent)] rounded px-1 min-w-[100px] text-center resize-none"
              />
            ) : t.text}
            {isSel && !isEditing && !txtLocked && (
              <div
                onPointerDown={(e) => l.startCanvasDrag(e, t, "resize")}
                title="Arrastra para cambiar tamaño de fuente"
                className="touch-none absolute -right-1.5 -bottom-1.5 w-3.5 h-3.5 rounded-[2px] bg-[var(--accent)] border border-white cursor-nwse-resize z-20"
              />
            )}
          </div>
        );
      })}

      {cropTarget && (() => {
        const target = cropTarget;
        const targetLocked = Boolean(trackMap.get(target.trackId)?.t.locked);
        const hasTargetKf =
          hasKeyframesFor(target, "posX") ||
          hasKeyframesFor(target, "posY") ||
          hasKeyframesFor(target, "scale");
        const isBaseFit = baseClip?.id === target.id && !isCustomTransform(target) && !hasTargetKf;
        let mediaBox;
        if (isBaseFit) {
          // cropMode always displays the full uncropped/unrotated frame in "fit" (contain) mode (S-1)
          mediaBox = computeRenderedMediaBox(frameSize.w, frameSize.h, { ...target, rotation: 0 }, "fit");
        } else {
          const animCrop = getAnimatedClipState(target, Math.max(0, currentTime - target.timelineStart));
          const rawAspect = effectiveSourceAspect({ ...target, rotation: 0, cropX: 0, cropY: 0, cropW: 1, cropH: 1 });
          const ovBox = computeContainBoxSize(frameSize.w, frameSize.h, rawAspect, animCrop.scale);
          mediaBox = {
            left: (animCrop.posX / 100) * frameSize.w - ovBox.width / 2,
            top: (animCrop.posY / 100) * frameSize.h - ovBox.height / 2,
            width: ovBox.width,
            height: ovBox.height,
          };
        }
        return (
          <StudioCropOverlay
            clip={target}
            locked={targetLocked}
            mediaBox={mediaBox}
            onChange={(patch) => l.onUpdateClipLive(target.id, patch)}
            onCommit={l.onCommitClipPatch}
            onDone={l.onExitCropMode}
          />
        );
      })()}

      {activeSubs.length > 0 && (
        <div className={`pointer-events-none absolute left-4 right-4 flex flex-col items-center gap-1.5 text-center z-25 ${subPos}`}>
          {activeSubs.map((activeSub) => {
            const localT = currentTime - activeSub.timelineStart;
            const remT = Math.max(0, activeSub.duration - localT);
            const enterP = Math.min(1, Math.max(0, localT / 0.22));
            const subOpacity =
              sub.animation === "fade"
                ? Math.min(1, localT / 0.15, remT / 0.13)
                : sub.animation === "slide"
                  ? Math.min(1, localT / 0.12, remT / 0.1)
                  : 1;
            const subScale =
              sub.animation === "pop"
                ? 0.8 + Math.min(1, localT / 0.16) * 0.2
                : sub.animation === "elastic"
                  ? enterP < 0.43
                    ? 0.7 + (enterP / 0.43) * 0.44
                    : enterP < 0.71
                      ? 1.14 - ((enterP - 0.43) / 0.28) * 0.18
                      : 0.96 + ((enterP - 0.71) / 0.29) * 0.04
                  : 1;
            const subY = sub.animation === "slide" ? (1 - Math.min(1, localT / 0.16)) * (frameSize.h * 0.025) : 0;
            const strokePx = !sub.bgBox && sub.outlineWidth > 0 ? Math.max(0.8, sub.outlineWidth * fontScale).toFixed(1) : undefined;
            const strokeStyle = strokePx ? `${strokePx}px ${sub.outlineColor}` : undefined;
            return (
              <span
                key={activeSub.id}
                className={`leading-tight ${sub.bgBox ? "px-2.5 py-1 rounded-[5px] bg-black/65" : ""}`}
                style={{
                  fontFamily: sub.fontFamily,
                  fontSize: `${Math.max(11, sub.fontSize * fontScale)}px`,
                  color: sub.textColor,
                  fontWeight: sub.bold ? 800 : 500,
                  textTransform: sub.uppercase ? "uppercase" : "none",
                  opacity: Math.max(0, subOpacity),
                  transform: `translateY(${subY.toFixed(1)}px) scale(${subScale.toFixed(3)})`,
                  WebkitTextStroke: strokeStyle,
                  paintOrder: "stroke fill",
                  textShadow: strokePx ? "0 1px 2px rgba(0,0,0,0.4)" : "none",
                }}
              >
                {sub.karaoke && activeSub.words.length > 0
                  ? activeSub.words.map((w, idx) => {
                      const span = Math.max(0.05, w.end - w.start);
                      const pct = Math.max(0, Math.min(100, ((localT - w.start) / span) * 100));
                      const cleanW = w.word.replace(/[^a-zA-Z0-9áéíóúüñÁÉÍÓÚÜÑ$%]/g, "").toLowerCase();
                      const isEmph = (activeSub.emphasisWords ?? []).includes(cleanW);
                      const partial = pct > 0 && pct < 100;
                      return (
                        <span key={idx}>
                          <span
                            className="relative inline-block"
                            style={{
                              color: pct >= 100 || (isEmph && !partial) ? sub.highlightColor : sub.textColor,
                              transform: isEmph ? "scale(1.12)" : undefined,
                              marginInline: isEmph ? "0.14em" : undefined,
                            }}
                          >
                            {w.word}
                            {partial && (
                              <span
                                aria-hidden="true"
                                className="absolute inset-0 overflow-hidden whitespace-nowrap"
                                style={{
                                  width: `${pct.toFixed(1)}%`,
                                  color: sub.highlightColor,
                                  WebkitTextStroke: "0 transparent",
                                  textShadow: "none",
                                }}
                              >
                                {w.word}
                              </span>
                            )}
                          </span>
                          {idx < activeSub.words.length - 1 ? " " : null}
                        </span>
                      );
                    })
                  : activeSub.text.split(/\s+/).map((tok, idx, arr) => {
                      const cleanW = tok.replace(/[^a-zA-Z0-9áéíóúüñÁÉÍÓÚÜÑ$%]/g, "").toLowerCase();
                      const isEmph = (activeSub.emphasisWords ?? []).includes(cleanW);
                      return (
                        <span key={idx}>
                          <span
                            style={
                              isEmph
                                ? { color: sub.highlightColor, display: "inline-block", transform: "scale(1.12)", marginInline: "0.14em" }
                                : undefined
                            }
                          >
                            {tok}
                          </span>
                          {idx < arr.length - 1 ? " " : null}
                        </span>
                      );
                    })}
              </span>
            );
          })}
        </div>
      )}

      {upcomingVideos.map((uv) => {
        if (uv.id === baseClip?.id || uv.src === baseClip?.src) return null;
        if (l.missingPaths?.has(uv.src)) return null;
        const usePx = Boolean(project.previewQuality && project.previewQuality !== "full" && l.proxyMap?.[uv.src]);
        return (
          <UpcomingPreloadVideo
            key={`pre-${uv.src}`}
            clip={uv}
            proxySrc={l.proxyMap?.[uv.src]}
            localUrl={l.localUrlMap?.[uv.src]}
            isLocalOnly={Boolean(l.localOnlyPaths?.has(uv.src))}
            useProxy={usePx}
            onProxyError={l.onProxyError}
            onLocalUrlError={l.onLocalUrlError}
          />
        );
      })}

      {activeAudios.map((a) => {
        const isSfx = Boolean(a.isSfx || a.audioRole === "sfx" || a.name.startsWith("SFX ·"));
        if (l.missingPaths?.has(a.src)) return null;
        return (
          <SyncedAudio
            key={a.id}
            clip={a}
            project={project}
            playhead={currentTime}
            playing={playing}
            playbackRate={playbackRate}
            muted={false}
            ducked={voiceActive && !a.isVoice && !isSfx}
            masterGain={masterGain * trackGainFor(a.trackId)}
            localUrl={l.localUrlMap?.[a.src]}
            localUrlMap={l.localUrlMap}
            onLocalUrlError={l.onLocalUrlError}
            isLocalOnly={Boolean(l.localOnlyPaths?.has(a.src))}
          />
        );
      })}
    </>
  );
});

export function StudioPreview(p: StudioPreviewProps) {
  const { project, selectedClipId, cropMode, playing, compareOriginal = false } = p;
  const { tracks, clips } = project;
  const stageRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const canvasPinchRef = useRef<{
    clip: StudioClip;
    startDist: number;
    startScale: number;
    lastScale: number;
    localT: number;
  } | null>(null);
  const cancelEditRef = useRef(false);
  const [stageSize, setStageSize] = useState({ w: 720, h: 480 });
  const [frameSize, setFrameSize] = useState({ w: 360, h: 640 });
  const [snapGuide, setSnapGuide] = useState<{ x: number | null; y: number | null }>({ x: null, y: null });
  const [editingTextId, setEditingTextId] = useState<string | null>(null);
  const [editingDraft, setEditingDraft] = useState("");
  const [lutAsset, setLutAsset] = useState<LutCubeAsset | null>(null);
  const totalDur = getProjectDuration(clips);
  const hasAny = clips.length > 0;
  const masterGain = p.masterMuted ? 0 : p.masterVolume;

  const lutIsLocalOnly = Boolean(project.lutPath && p.localOnlyPaths?.has(project.lutPath));
  useEffect(() => {
    const lp = project.lutPath;
    if (!lp) { setLutAsset(null); return; }
    let alive = true;
    const loadLocalLut = async (): Promise<LutCubeAsset | null> => {
      const hit = await localMediaStore.getMediaFile(lp, { kind: "lut" }).catch(() => null);
      if (!hit) return null;
      const text = await hit.file.text().catch(() => "");
      return text ? parseLutCubeText(text) : null;
    };
    const task = lutIsLocalOnly
      ? loadLocalLut()
      : api.loadLutCube(lp).catch(() => loadLocalLut());
    void task.then((data) => {
      if (alive) setLutAsset(data);
    }).catch(() => {
      if (alive) setLutAsset(null);
    });
    return () => { alive = false; };
  }, [project.lutPath, lutIsLocalOnly]);

  useEffect(() => {
    const stEl = stageRef.current;
    if (!stEl) return;
    const ro = new ResizeObserver((entries) => {
      const r = entries[0]?.contentRect;
      if (r && r.width > 0 && r.height > 0) setStageSize({ w: r.width, h: r.height });
    });
    ro.observe(stEl);
    return () => ro.disconnect();
  }, [hasAny]);

  useEffect(() => {
    const el = frameRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const r = entries[0]?.contentRect;
      if (r && r.width > 0 && r.height > 0) setFrameSize({ w: r.width, h: r.height });
    });
    ro.observe(el);
    // Prevent browser page zoom during 2-finger pinch-to-scale on canvas
    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length === 2 && canvasPinchRef.current && e.cancelable) {
        e.preventDefault();
      }
    };
    el.addEventListener("touchmove", onTouchMove, { passive: false });
    return () => {
      ro.disconnect();
      el.removeEventListener("touchmove", onTouchMove);
    };
  }, [hasAny]);

  const dragCleanupRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
      dragCleanupRef.current = null;
    };
  }, []);

  const startCanvasDrag = (e: React.PointerEvent, clip: StudioClip, mode: "move" | "resize" = "move", corner: ResizeCorner = "se") => {
    if (e.button !== 0 || cropMode || editingTextId === clip.id) return;
    if (trackMap.get(clip.trackId)?.t.locked) return;
    e.stopPropagation();
    const captureEl = e.currentTarget as HTMLElement;
    const captureId = e.pointerId;
    try {
      captureEl.setPointerCapture(captureId);
    } catch {
      // Synthetic pointer events may not support capture
    }
    dragCleanupRef.current?.();
    p.onSelectClip(clip.id);
    const rect = frameRef.current?.getBoundingClientRect();
    if (!rect) return;
    const sx = e.clientX;
    const sy = e.clientY;
    const ox = clip.posX;
    const oy = clip.posY;
    const originKeyframes = clip.keyframes;
    const kfLocalTime = Math.max(0, Math.min(clip.duration, getPlayhead() - clip.timelineStart));
    const hasPosXKf = hasKeyframesFor(clip, "posX");
    const hasPosYKf = hasKeyframesFor(clip, "posY");
    const hasScaleKf = hasKeyframesFor(clip, "scale");
    const hasTransformKf = hasPosXKf || hasPosYKf || hasScaleKf;
    const animStart = hasTransformKf ? getAnimatedClipState(clip, kfLocalTime) : null;
    const isUntouchedBase =
      clip.trackId === "v1" &&
      (clip.kind === "video" || clip.kind === "image") &&
      !isCustomTransform(clip) &&
      !hasTransformKf;
    const renderedBaseScale = (() => {
      if (!isUntouchedBase) return animStart ? animStart.scale : clip.scale;
      const ca = resolveCanvasAspect(project.aspect, clip);
      const sa = effectiveSourceAspect(clip);
      const raw = project.fitMode === "cover" ? computeCoverScale(ca, sa) : Math.min(1, sa / Math.max(0.1, ca));
      return Number(Math.max(MIN_CLIP_SCALE, Math.min(MAX_CLIP_SCALE, raw)).toFixed(2));
    })();
    const startX = animStart ? animStart.posX : ox;
    const startY = animStart ? animStart.posY : oy;
    const oScale = renderedBaseScale;
    const oFont = clip.fontSize;
    let lastPatch: Partial<StudioClip> | null = null;

    const cleanup = () => {
      setSnapGuide({ x: null, y: null });
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("blur", cancel);
      window.removeEventListener("keydown", onKey, true);
      try { captureEl.releasePointerCapture(captureId); } catch { /* ignore */ }
      if (dragCleanupRef.current === cleanup) dragCleanupRef.current = null;
    };
    dragCleanupRef.current = cleanup;
    const cancel = () => {
      p.onUpdateClipLive(
        clip.id,
        mode === "move"
          ? { posX: ox, posY: oy, scale: clip.scale, keyframes: originKeyframes }
          : { posX: ox, posY: oy, scale: clip.scale, fontSize: oFont, keyframes: originKeyframes }
      );
      lastPatch = null;
      cleanup();
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        cancel();
      }
    };
    const onMove = (ev: PointerEvent) => {
      if (mode === "resize") {
        if (clip.kind === "text") {
          // Project drag vector onto text's rotated local SE axis so rotated text resizes intuitively
          const rad = ((clip.rotation || 0) * Math.PI) / 180;
          const rawDx = ev.clientX - sx;
          const rawDy = ev.clientY - sy;
          const localDx = rawDx * Math.cos(rad) + rawDy * Math.sin(rad);
          const localDy = -rawDx * Math.sin(rad) + rawDy * Math.cos(rad);
          const delta = (localDx + localDy) * 0.5;
          const nextFont = Math.round(Math.max(14, Math.min(96, oFont + delta * 0.3)));
          lastPatch = { fontSize: nextFont };
        } else {
          const dx = (ev.clientX - sx) * (corner.includes("w") ? -1 : 1);
          const dy = (ev.clientY - sy) * (corner.includes("n") ? -1 : 1);
          const delta = Math.abs(dx) >= Math.abs(dy) ? dx : dy;
          const nextScale = Number(Math.max(MIN_CLIP_SCALE, Math.min(MAX_CLIP_SCALE, oScale + delta / Math.max(100, rect.width * 0.5))).toFixed(2));
          lastPatch = hasScaleKf
            ? { scale: nextScale, keyframes: upsertKeyframe(originKeyframes, { time: kfLocalTime, prop: "scale", value: nextScale }) }
            : isUntouchedBase
              ? { posX: 50, posY: 50, scale: nextScale }
              : { scale: nextScale };
        }
        p.onUpdateClipLive(clip.id, lastPatch);
        return;
      }
      const baseV1 = project.clips.find((o) => o.trackId === "v1" && (o.kind === "video" || o.kind === "image"));
      const panBounds = clip.kind === "text"
        ? { x: { min: 5, max: 95 }, y: { min: 5, max: 95 } }
        : getClipPanBounds(
            isUntouchedBase ? { ...clip, scale: renderedBaseScale } : { ...clip, scale: oScale },
            project.aspect,
            baseV1
          );
      let rawX = Math.max(panBounds.x.min, Math.min(panBounds.x.max, startX + ((ev.clientX - sx) / Math.max(1, rect.width)) * 100));
      let rawY = Math.max(panBounds.y.min, Math.min(panBounds.y.max, startY + ((ev.clientY - sy) / Math.max(1, rect.height)) * 100));
      if (ev.shiftKey) {
        if (Math.abs(rawX - startX) >= Math.abs(rawY - startY)) rawY = startY;
        else rawX = startX;
      }
      const sxRes = snapPct(rawX);
      const syRes = snapPct(rawY);
      setSnapGuide({ x: sxRes.line, y: syRes.line });
      let nextKfs = originKeyframes;
      if (hasPosXKf) nextKfs = upsertKeyframe(nextKfs, { time: kfLocalTime, prop: "posX", value: sxRes.val });
      if (hasPosYKf) nextKfs = upsertKeyframe(nextKfs, { time: kfLocalTime, prop: "posY", value: syRes.val });
      const kfPatch = hasPosXKf || hasPosYKf ? { keyframes: nextKfs } : {};
      lastPatch = isUntouchedBase
        ? { posX: sxRes.val, posY: syRes.val, scale: renderedBaseScale }
        : { posX: sxRes.val, posY: syRes.val, ...kfPatch };
      p.onUpdateClipLive(clip.id, lastPatch);
    };
    const onUp = () => {
      const committed = lastPatch;
      cleanup();
      if (committed) p.onCommitClipPatch(clip, committed);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("blur", cancel);
    window.addEventListener("keydown", onKey, true);
  };

  const trackMap = useMemo(() => new Map(tracks.map((t, i) => [t.id, { t, i }])), [tracks]);
  const hasV1Clips = useMemo(
    () => clips.some((c) => c.trackId === "v1" && (c.kind === "video" || c.kind === "image") && !trackMap.get(c.trackId)?.t.hidden),
    [clips, trackMap]
  );

  // Match studio_export.rs: pick first visible V1 clip (or fallback visual clip) with effective cropped/rotated aspect
  const refVisual = useMemo(() => {
    const visible = clips.filter((c) => (c.kind === "video" || c.kind === "image") && !trackMap.get(c.trackId)?.t.hidden && c.sourceWidth && c.sourceHeight);
    return visible.find((c) => c.trackId === "v1") ?? visible[0] ?? null;
  }, [clips, trackMap]);
  const canvasNumericRatio = useMemo(() => {
    return resolveCanvasAspect(project.aspect, refVisual);
  }, [project.aspect, refVisual]);

  const fittedFrameDims = useMemo(() => {
    const maxW = Math.max(120, stageSize.w);
    const maxH = Math.max(120, stageSize.h);
    const r = Math.max(0.2, Math.min(5, canvasNumericRatio));
    let w = maxW;
    let h = w / r;
    if (h > maxH) {
      h = maxH;
      w = h * r;
    }
    return { width: Math.floor(w), height: Math.floor(h) };
  }, [stageSize.w, stageSize.h, canvasNumericRatio]);

  const isPortrait = canvasNumericRatio < 0.92;
  const isSquare = canvasNumericRatio >= 0.92 && canvasNumericRatio <= 1.08;
  const fontScale = frameSize.h / 720;
  const sub = project.subtitleStyle;
  const subPos =
    sub.position === "top"
      ? "top-[9%]"
      : sub.position === "center"
        ? "top-1/2 -translate-y-1/2"
        : isPortrait
          ? "bottom-[19%]"
          : "bottom-[7.14%]";

  const commitInlineText = (clip: StudioClip) => {
    const clean = editingDraft.trim() || clip.text;
    if (clean !== clip.text) p.onCommitClipPatch(clip, { text: clean });
    setEditingTextId(null);
  };

  const handleChangeAspect = useCallback(
    (aspect: StudioProject["aspect"]) => p.onUpdateProject({ aspect }),
    [p.onUpdateProject]
  );

  const emptyAspectLabel = project.aspect === "original" ? "Original" : project.aspect;
  const emptyResLabel = project.resolution === "original" ? "Original" : project.resolution.toUpperCase();
  const emptyFpsLabel = Math.abs(project.fps - Math.round(project.fps)) < 0.05 ? String(Math.round(project.fps)) : project.fps.toFixed(2);

  return (
    <main
      data-drop-zone="preview-stage"
      onPointerDown={() => {
        if (!cropMode && !editingTextId) p.onDeselectAll?.();
      }}
      className="relative flex-1 flex flex-col items-center justify-center p-1.5 md:p-4 min-w-0 min-h-0 bg-[var(--studio-recess)]"
    >
      {!hasAny ? (
        <div className="dory-hatch-bg relative w-full max-w-[460px] aspect-[16/10] rounded-[24px] bg-[#0d111a] border border-white/12 shadow-[var(--shadow-float)] p-7 sm:p-8 flex flex-col items-center justify-center text-center">
          <span aria-hidden="true" className="pointer-events-none absolute top-4 left-4 w-4 h-4 border-t border-l border-white/25" />
          <span aria-hidden="true" className="pointer-events-none absolute top-4 right-4 w-4 h-4 border-t border-r border-white/25" />
          <span aria-hidden="true" className="pointer-events-none absolute bottom-4 left-4 w-4 h-4 border-b border-l border-white/25" />
          <span aria-hidden="true" className="pointer-events-none absolute bottom-4 right-4 w-4 h-4 border-b border-r border-white/25" />

          <div className="w-14 h-14 rounded-[18px] border border-[var(--accent-border)] bg-[var(--accent-soft)] flex items-center justify-center mb-4">
            <Film className="w-6 h-6 text-[var(--accent-text)]" strokeWidth={1.9} />
          </div>
          <h2 className="text-[20px] font-bold tracking-[-0.025em] text-white">
            Todo listo para editar
          </h2>
          <p className="text-[13px] text-[var(--studio-text-muted)] mt-1.5 max-w-[300px] leading-relaxed">
            Arrastra tus videos, fotos o audio aquí para empezar.
          </p>
          <button
            type="button"
            onClick={p.onImportVideo}
            className="aura-btn-accent mt-5 rounded-full px-5 py-2.5 text-[13px] flex items-center gap-2 cursor-pointer"
          >
            <Upload className="w-4 h-4" /> Importar medio
          </button>
          <span className="mt-4 rounded-full border border-white/10 bg-white/[0.04] px-3 py-1 font-mono text-[11px] text-[var(--studio-text-muted)] tabular">
            {emptyAspectLabel} · {emptyFpsLabel} FPS · {emptyResLabel}
          </span>
        </div>
      ) : (
        <>
          <div ref={stageRef} className="flex-1 min-h-0 w-full flex items-center justify-center overflow-hidden">
            <div
              ref={frameRef}
              data-drop-zone="preview-canvas"
              onTouchStart={(e) => {
                if (e.touches.length === 2 && !cropMode && !editingTextId && p.selectedClipId) {
                  const target = project.clips.find((c) => c.id === p.selectedClipId);
                  if (!target || (target.kind !== "video" && target.kind !== "image" && target.kind !== "text")) return;
                  const tr = project.tracks.find((t) => t.id === target.trackId);
                  if (tr?.locked) return;
                  const dx = e.touches[0].clientX - e.touches[1].clientX;
                  const dy = e.touches[0].clientY - e.touches[1].clientY;
                  const localT = Math.max(0, Math.min(target.duration, getPlayhead() - target.timelineStart));
                  const startScale = hasKeyframesFor(target, "scale")
                    ? evaluateKeyframeProp(target, "scale", localT, target.scale || 1)
                    : target.scale || 1;
                  canvasPinchRef.current = {
                    clip: target,
                    startDist: Math.hypot(dx, dy),
                    startScale,
                    lastScale: startScale,
                    localT,
                  };
                }
              }}
              onTouchMove={(e) => {
                if (e.touches.length === 2 && canvasPinchRef.current) {
                  const st = canvasPinchRef.current;
                  if (st.startDist < 12) return;
                  const dx = e.touches[0].clientX - e.touches[1].clientX;
                  const dy = e.touches[0].clientY - e.touches[1].clientY;
                  const ratio = Math.hypot(dx, dy) / st.startDist;
                  const nextScale = Number(
                    Math.max(MIN_CLIP_SCALE, Math.min(MAX_CLIP_SCALE, st.startScale * ratio)).toFixed(2)
                  );
                  st.lastScale = nextScale;
                  if (hasKeyframesFor(st.clip, "scale")) {
                    const nextKfs = upsertKeyframe(st.clip.keyframes, { time: st.localT, prop: "scale", value: nextScale });
                    p.onUpdateClipLive(st.clip.id, { keyframes: nextKfs });
                  } else {
                    p.onUpdateClipLive(st.clip.id, { scale: nextScale });
                  }
                }
              }}
              onTouchEnd={(e) => {
                if (e.touches.length < 2 && canvasPinchRef.current) {
                  const st = canvasPinchRef.current;
                  canvasPinchRef.current = null;
                  if (Math.abs(st.lastScale - st.startScale) >= 0.01) {
                    if (hasKeyframesFor(st.clip, "scale")) {
                      const nextKfs = upsertKeyframe(st.clip.keyframes, { time: st.localT, prop: "scale", value: st.lastScale });
                      p.onCommitClipPatch(st.clip, { keyframes: nextKfs });
                    } else {
                      p.onCommitClipPatch(st.clip, { scale: st.lastScale });
                    }
                  }
                }
              }}
              onTouchCancel={() => {
                const st = canvasPinchRef.current;
                canvasPinchRef.current = null;
                if (st) {
                  if (hasKeyframesFor(st.clip, "scale")) {
                    p.onUpdateClipLive(st.clip.id, { keyframes: st.clip.keyframes });
                  } else {
                    p.onUpdateClipLive(st.clip.id, { scale: st.clip.scale });
                  }
                }
              }}
              onPointerDown={(e) => {
                if (e.target === e.currentTarget && !cropMode && !editingTextId) {
                  e.stopPropagation();
                  p.onDeselectAll?.();
                }
              }}
              className={`relative rounded-[6px] overflow-hidden bg-black border shadow-[0_24px_64px_-16px_rgba(0,0,0,0.88)] transition ${
                p.internalDragOver
                  ? "border-[var(--accent)] ring-2 ring-[var(--accent)]/45"
                  : "border-[var(--studio-border-strong)]"
              }`}
              style={{ width: fittedFrameDims.width, height: fittedFrameDims.height }}
            >
              {compareOriginal && (
                <div className="pointer-events-none absolute top-2.5 left-2.5 z-30 px-2 py-0.5 rounded-[5px] bg-[var(--studio-recess)]/90 border border-[var(--studio-border-strong)] font-mono text-[11px] font-semibold text-[var(--studio-text)]">
                  Original
                </div>
              )}
              {project.lutPath && !compareOriginal && !lutAsset && (
                <div className="pointer-events-none absolute top-2.5 right-2.5 z-20 px-2 py-0.5 rounded-[5px] bg-[var(--studio-recess)]/85 border border-[var(--studio-border)] font-mono text-[11px] font-medium text-[var(--studio-text-secondary)]">
                  LUT no disponible
                </div>
              )}

              <PreviewActiveLayers
                project={project}
                trackMap={trackMap}
                hasV1Clips={hasV1Clips}
                selectedClipId={selectedClipId}
                cropMode={cropMode}
                playing={playing}
                playbackRate={p.playbackRate ?? 1}
                compareOriginal={compareOriginal}
                lutAsset={lutAsset}
                proxyMap={p.proxyMap}
                onProxyError={p.onProxyError}
                localUrlMap={p.localUrlMap}
                onLocalUrlError={p.onLocalUrlError}
                localOnlyPaths={p.localOnlyPaths}
                missingPaths={p.missingPaths}
                onOpenRelink={p.onOpenRelink}
                masterGain={masterGain}
                frameSize={frameSize}
                fontScale={fontScale}
                subPos={subPos}
                editingTextId={editingTextId}
                editingDraft={editingDraft}
                setEditingTextId={setEditingTextId}
                setEditingDraft={setEditingDraft}
                cancelEditRef={cancelEditRef}
                startCanvasDrag={startCanvasDrag}
                commitInlineText={commitInlineText}
                onUpdateClipLive={p.onUpdateClipLive}
                onCommitClipPatch={p.onCommitClipPatch}
                onExitCropMode={p.onExitCropMode}
                onEnterCropMode={p.onEnterCropMode}
                onSelectClip={p.onSelectClip}
              />

              {/* Persistent Watermark / Logo across entire video (z-26 matches FFmpeg export order: above text/subs) */}
              {!compareOriginal && project.watermark?.enabled && project.watermark.path && !p.missingPaths?.has(project.watermark.path) && (p.localUrlMap?.[project.watermark.path] || (!p.localOnlyPaths?.has(project.watermark.path) && convertFileSrc(project.watermark.path))) && (() => {
                const wm = project.watermark;
                const wmLocalUrl = p.localUrlMap?.[wm.path];
                const wmUrl = wmLocalUrl || convertFileSrc(wm.path);
                const posStyle: React.CSSProperties =
                  wm.corner === "tl" ? { top: `${wm.marginPct}%`, left: `${wm.marginPct}%` }
                    : wm.corner === "bl" ? { bottom: `${wm.marginPct}%`, left: `${wm.marginPct}%` }
                      : wm.corner === "br" ? { bottom: `${wm.marginPct}%`, right: `${wm.marginPct}%` }
                        : { top: `${wm.marginPct}%`, right: `${wm.marginPct}%` };
                return (
                  <img
                    src={wmUrl}
                    crossOrigin={mediaCrossOrigin(wmUrl)}
                    alt="Logo del video"
                    draggable={false}
                    onError={() => {
                      if (wmLocalUrl) p.onLocalUrlError?.(wm.path, wmLocalUrl);
                    }}
                    style={{
                      ...posStyle,
                      width: `${wm.sizePct}%`,
                      opacity: wm.opacity,
                    }}
                    className="pointer-events-none absolute z-[26] h-auto object-contain"
                  />
                );
              })()}

              {/* Privacy Blur / Pixelate / Solid Regions (above video/vignette, below text/subs & guides) */}
              {!compareOriginal && !cropMode && (project.blurRegions?.length ?? 0) > 0 && p.onSelectBlur && p.onUpdateBlurLive && p.onCommitBlur && (
                <StudioBlurLayer
                  regions={project.blurRegions ?? []}
                  selectedBlurId={p.selectedBlurId ?? null}
                  frameRef={frameRef}
                  onSelectBlur={p.onSelectBlur}
                  onUpdateLive={p.onUpdateBlurLive}
                  onCommit={p.onCommitBlur}
                />
              )}

              {/* Guides (rule of thirds & center) */}
              {p.showGuides && (
                <div className="pointer-events-none absolute inset-0 z-20">
                  <div className="absolute left-1/3 top-0 bottom-0 w-px bg-white/25" />
                  <div className="absolute left-2/3 top-0 bottom-0 w-px bg-white/25" />
                  <div className="absolute top-1/3 left-0 right-0 h-px bg-white/25" />
                  <div className="absolute top-2/3 left-0 right-0 h-px bg-white/25" />
                  <div className="absolute left-1/2 top-0 bottom-0 w-px bg-white/35 border-l border-dashed border-white/30" />
                  <div className="absolute top-1/2 left-0 right-0 h-px bg-white/35 border-t border-dashed border-white/30" />
                </div>
              )}

              {/* Safe Zones (adaptive for portrait, square, and landscape) */}
              {p.safeZones && (
                isPortrait ? (
                  <div className="pointer-events-none absolute inset-0 z-20">
                    <div className="absolute inset-x-0 top-0 h-[10%] bg-black/35 border-b border-dashed border-[#fbbf24]/70 flex items-center justify-center">
                      <span className="text-[8.5px] font-medium text-white/60">Búsqueda / Seguidos</span>
                    </div>
                    <div className="absolute right-1.5 top-[34%] bottom-[20%] w-[14%] bg-black/30 border border-dashed border-[#fbbf24]/60 rounded-[8px] flex flex-col items-center justify-evenly py-2">
                      <span className="w-5 h-5 rounded-full bg-white/30 border border-white/50" />
                      <span className="w-4 h-4 rounded-full bg-white/25" />
                      <span className="w-4 h-4 rounded-full bg-white/25" />
                      <span className="w-4 h-4 rounded-full bg-white/25" />
                    </div>
                    <div className="absolute inset-x-0 bottom-0 h-[18%] bg-black/40 border-t border-dashed border-[#fbbf24]/70 flex flex-col justify-end p-2.5 gap-1">
                      <span className="w-[38%] h-2 rounded-full bg-white/25" />
                      <span className="w-[68%] h-1.5 rounded-full bg-white/20" />
                      <span className="text-[9px] font-medium text-[#fbbf24]/90 mt-0.5">Evita poner texto aquí (TikTok / Reels)</span>
                    </div>
                  </div>
                ) : isSquare ? (
                  <div className="pointer-events-none absolute inset-0 z-20">
                    <div className="absolute inset-[6%] border border-dashed border-[#fbbf24]/70 rounded-[3px] flex items-end justify-center pb-1">
                      <span className="text-[9px] font-medium text-[#fbbf24]/90">Margen seguro 1:1 (Feed)</span>
                    </div>
                  </div>
                ) : (
                  <div className="pointer-events-none absolute inset-0 z-20">
                    <div className="absolute inset-[8%] border border-dashed border-[#fbbf24]/70 rounded-[3px]" />
                    <div className="absolute inset-[12%] border border-dashed border-white/30 rounded-[2px] flex items-end justify-center pb-1">
                      <span className="text-[9px] font-medium text-[#fbbf24]/90">Zona segura de títulos</span>
                    </div>
                  </div>
                )
              )}

              {/* Magnetic drag snap lines */}
              {snapGuide.x !== null && <div style={{ left: `${snapGuide.x}%` }} className="pointer-events-none absolute top-0 bottom-0 w-px bg-[var(--accent)] z-30" />}
              {snapGuide.y !== null && <div style={{ top: `${snapGuide.y}%` }} className="pointer-events-none absolute left-0 right-0 h-px bg-[var(--accent)] z-30" />}
            </div>
          </div>

          <StudioTransportBar
            totalDur={totalDur}
            fps={project.fps}
            aspect={project.aspect}
            playing={playing}
            looping={p.looping}
            playbackRate={p.playbackRate}
            previewQuality={project.previewQuality}
            safeZones={p.safeZones}
            showGuides={p.showGuides}
            masterVolume={p.masterVolume}
            masterMuted={p.masterMuted}
            onTogglePlay={p.onTogglePlay}
            onToggleLoop={p.onToggleLoop}
            onChangePreviewQuality={p.onChangePreviewQuality}
            onSeek={p.onSeek}
            onChangeAspect={handleChangeAspect}
            onToggleSafeZones={p.onToggleSafeZones}
            onToggleGuides={p.onToggleGuides}
            onMasterVolumeChange={p.onMasterVolumeChange}
            onToggleMasterMute={p.onToggleMasterMute}
          />
        </>
      )}
    </main>
  );
}
