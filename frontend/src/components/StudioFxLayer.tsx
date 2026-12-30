import { useEffect, useRef } from "react";
import { mediaCrossOrigin, safeConvertFileSrc as convertFileSrc } from "../lib/tauriWindow";
import { hexToRgbNorm, StudioWebglRenderer, type LutCubeAsset } from "../lib/studioWebglRenderer";
import type { StudioClip, StudioProject } from "../types/studio";
import { buildColorUniformsForClip } from "../lib/studioColor";

interface StudioFxCanvasProps {
  clip: StudioClip;
  project: StudioProject;
  compareOriginal: boolean;
  lutAsset: LutCubeAsset | null;
  cropMode: boolean;
  playing: boolean;
  playbackRate?: number;
  playhead: number;
  mediaRef: React.RefObject<HTMLVideoElement | HTMLImageElement | null>;
  className?: string;
  aspect: number;
  fitMode?: "none" | "contain" | "cover";
  onError?: () => void;
}

function maskTypeNum(mask: StudioClip["mask"]): 0 | 1 | 2 | 3 {
  if (mask === "circle") return 1;
  if (mask === "rounded") return 2;
  if (mask === "linear") return 3;
  return 0;
}

export function StudioFxCanvas({
  clip,
  project,
  compareOriginal,
  lutAsset,
  cropMode,
  playing,
  playbackRate = 1,
  playhead,
  mediaRef,
  className,
  aspect,
  fitMode = "none",
  onError,
}: StudioFxCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const maskVidRef = useRef<HTMLVideoElement>(null);
  const rendererRef = useRef<StudioWebglRenderer | null>(null);
  const canvasCssSizeRef = useRef<{ w: number; h: number }>({ w: 0, h: 0 });
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const isVideoMask = clip.kind === "video" && Boolean(clip.bgMaskPath);
  const latestRef = useRef({ clip, project, compareOriginal, lutAsset, cropMode, aspect, fitMode, isVideoMask });
  latestRef.current = { clip, project, compareOriginal, lutAsset, cropMode, aspect, fitMode, isVideoMask };
  const lastDrawKeyRef = useRef("");
  const drawFrameRef = useRef<() => void>(() => {});
  const maskTargetRef = useRef(0);
  const maskLastSeekAtRef = useRef(0);
  const maskPlayInFlightRef = useRef(false);
  const maskPlayCooldownUntilRef = useRef(0);
  const playingRef = useRef(playing);
  playingRef.current = playing;

  const maskSrc = isVideoMask ? convertFileSrc(clip.bgMaskPath || "") : "";

  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    try {
      rendererRef.current = new StudioWebglRenderer(el);
    } catch {
      rendererRef.current = null;
      onErrorRef.current?.();
      return;
    }
    const onLost = (ev: Event) => {
      ev.preventDefault();
      rendererRef.current = null;
      // Keep canvas mounted so `webglcontextrestored` can recover cleanly instead of permanently degrading
    };
    const onRestored = () => {
      try {
        rendererRef.current = new StudioWebglRenderer(el);
        lastDrawKeyRef.current = "";
        drawFrameRef.current();
      } catch {
        rendererRef.current = null;
        onErrorRef.current?.();
      }
    };
    el.addEventListener("webglcontextlost", onLost);
    el.addEventListener("webglcontextrestored", onRestored);
    const updateCssSize = () => {
      canvasCssSizeRef.current = { w: el.clientWidth, h: el.clientHeight };
    };
    updateCssSize();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(updateCssSize) : null;
    ro?.observe(el);
    return () => {
      ro?.disconnect();
      el.removeEventListener("webglcontextlost", onLost);
      el.removeEventListener("webglcontextrestored", onRestored);
      rendererRef.current?.dispose();
      rendererRef.current = null;
    };
  }, []);

  // Reset seek cooldown when switching clip or mask source
  useEffect(() => {
    maskLastSeekAtRef.current = 0;
    maskPlayCooldownUntilRef.current = 0;
  }, [clip.id, maskSrc, playing]);

  // Bind metadata/seeked catch-up listener once per mask source (not every playhead tick)
  useEffect(() => {
    if (!isVideoMask) return;
    const mv = maskVidRef.current;
    if (!mv) return;
    const clampTarget = (t: number) => {
      const safe = Math.max(0, Number.isFinite(t) ? t : 0);
      if (Number.isFinite(mv.duration) && mv.duration > 0) {
        return Math.min(Math.max(0, mv.duration - 0.01), safe);
      }
      return safe;
    };
    const onLoaded = () => {
      const clamped = clampTarget(maskTargetRef.current);
      if (mv.readyState >= 1 && !mv.seeking && Math.abs(mv.currentTime - clamped) > 0.04) {
        mv.currentTime = clamped;
      }
    };
    const onSeeked = () => {
      // Only catch up on seeked while paused to avoid infinite seek storms during playback
      if (playingRef.current) return;
      const clamped = clampTarget(maskTargetRef.current);
      if (mv.readyState >= 1 && !mv.seeking && Math.abs(mv.currentTime - clamped) > 0.04) {
        mv.currentTime = clamped;
      }
    };
    mv.addEventListener("loadedmetadata", onLoaded);
    mv.addEventListener("seeked", onSeeked);
    return () => {
      mv.removeEventListener("loadedmetadata", onLoaded);
      mv.removeEventListener("seeked", onSeeked);
    };
  }, [isVideoMask, maskSrc]);

  useEffect(() => {
    if (!isVideoMask) return;
    const mv = maskVidRef.current;
    if (!mv) return;
    const local = Math.max(0, playhead - clip.timelineStart);
    const origin = clip.bgMaskSourceStart ?? clip.sourceStart;
    const effSrc = clip.reversed
      ? clip.sourceStart + Math.max(0, clip.duration - local) * clip.speed
      : local * clip.speed + clip.sourceStart;
    const target = Math.max(0, effSrc - origin);
    maskTargetRef.current = target;
    const effRate = Math.min(4, Math.max(0.25, clip.speed * (playbackRate > 0 ? playbackRate : 1)));
    if (Math.abs(mv.playbackRate - effRate) > 0.001) mv.playbackRate = effRate;
    const now = performance.now();
    if (clip.reversed || playbackRate < 0 || compareOriginal || cropMode) {
      if (!mv.paused) mv.pause();
      if (mv.readyState >= 1 && !mv.seeking && Math.abs(mv.currentTime - target) > 0.08) {
        if (!playing || now - maskLastSeekAtRef.current >= 100) {
          maskLastSeekAtRef.current = now;
          mv.currentTime = target;
        }
      }
      return;
    }
    const seekTol = playing ? Math.max(0.25, 0.25 * effRate) : 0.04;
    if (mv.readyState >= 1 && !mv.seeking && Math.abs(mv.currentTime - target) > seekTol) {
      if (!playing || now - maskLastSeekAtRef.current >= 250) {
        maskLastSeekAtRef.current = now;
        mv.currentTime = target;
      }
    }
    if (playing && mv.paused && !maskPlayInFlightRef.current && now >= maskPlayCooldownUntilRef.current) {
      maskPlayInFlightRef.current = true;
      void mv.play().catch(() => {
        maskPlayCooldownUntilRef.current = performance.now() + 500;
      }).finally(() => {
        maskPlayInFlightRef.current = false;
      });
    }
    if (!playing && !mv.paused) mv.pause();
  }, [isVideoMask, playhead, playing, playbackRate, compareOriginal, cropMode, clip.timelineStart, clip.sourceStart, clip.duration, clip.speed, clip.reversed, clip.bgMaskSourceStart]);

  useEffect(() => {
    let raf = 0;
    const render = (force = false) => {
      const r = rendererRef.current;
      const src = mediaRef.current;
      const canvas = canvasRef.current;
      const cur = latestRef.current;
      if (r && src && canvas) {
        const ready =
          src instanceof HTMLVideoElement
            ? src.readyState >= 2
            : src.complete && src.naturalWidth > 0;
        if (ready) {
          const nw = src instanceof HTMLVideoElement ? src.videoWidth : src.naturalWidth;
          const nh = src instanceof HTMLVideoElement ? src.videoHeight : src.naturalHeight;
          const qScale = cur.project.previewQuality === "quarter" ? 0.35 : cur.project.previewQuality === "half" ? 0.6 : 1;
          const cap = cur.project.previewQuality === "quarter" ? 420 : cur.project.previewQuality === "half" ? 720 : 1920;
          const dpr = Math.min(2, window.devicePixelRatio || 1);
          const safeAspect = Math.max(0.05, cur.aspect || nw / Math.max(1, nh));
          const cssW = canvasCssSizeRef.current.w || canvas.clientWidth;
          const cssH = canvasCssSizeRef.current.h || canvas.clientHeight;
          let rawW = Math.max(64, cssW * dpr * qScale);
          let rawH = cur.fitMode === "none" ? rawW / safeAspect : Math.max(64, cssH * dpr * qScale);
          const maxDim = Math.max(rawW, rawH);
          if (maxDim > cap) {
            const k = cap / maxDim;
            rawW *= k;
            rawH *= k;
          }
          const targetW = Math.max(64, Math.round(rawW));
          const targetH = Math.max(64, Math.round(rawH));
          const resized = Math.abs(canvas.width - targetW) > 2 || Math.abs(canvas.height - targetH) > 2;
          if (resized) {
            canvas.width = targetW;
            canvas.height = targetH;
          }
          const maskEl = cur.isVideoMask && maskVidRef.current && maskVidRef.current.readyState >= 2 ? maskVidRef.current : null;
          const drawKey = `${src instanceof HTMLVideoElement ? src.currentTime.toFixed(4) : src.currentSrc}|${maskEl instanceof HTMLVideoElement ? maskEl.currentTime.toFixed(4) : ""}|${canvas.width}x${canvas.height}|${cur.compareOriginal}|${cur.cropMode}|${cur.clip.id}`;
          if (!force && !resized && drawKey === lastDrawKeyRef.current) {
            if (playing) raf = requestAnimationFrame(() => render(false));
            return;
          }
          lastDrawKeyRef.current = drawKey;
          const color = buildColorUniformsForClip(cur.project, cur.clip, cur.compareOriginal);
          const canvasAspect = canvas.width / Math.max(1, canvas.height);
          const fitNum: 0 | 1 | 2 = cur.fitMode === "contain" ? 1 : cur.fitMode === "cover" ? 2 : 0;
          const showMaskAndChroma = !cur.cropMode && !cur.compareOriginal;
          try {
            r.draw(src, maskEl, nw, nh, {
              crop: cur.cropMode ? [0, 0, 1, 1] : [cur.clip.cropX, cur.clip.cropY, cur.clip.cropW, cur.clip.cropH],
              flipH: cur.cropMode ? false : cur.clip.flipH,
              rotation: cur.cropMode ? 0 : cur.clip.rotation,
              useBgMask: cur.isVideoMask && showMaskAndChroma,
              chromaOn: cur.clip.chromaEnabled && showMaskAndChroma,
              chromaRgb: hexToRgbNorm(cur.clip.chromaColor),
              chromaSim: cur.clip.chromaSimilarity,
              chromaBlend: cur.clip.chromaBlend,
              maskType: cur.cropMode ? 0 : maskTypeNum(cur.clip.mask),
              aspect: cur.cropMode ? nw / Math.max(1, nh) : safeAspect,
              canvasAspect,
              fitMode: cur.cropMode ? 1 : fitNum,
              lutAsset: cur.compareOriginal ? null : cur.lutAsset,
              ...color,
              opacity: 1,
              ignoreColor: false,
            });
          } catch {
            lastDrawKeyRef.current = "";
          }
        }
      }
      if (playing) raf = requestAnimationFrame(() => render(false));
    };
    drawFrameRef.current = () => render(true);
    render(true);
    const srcEl = mediaRef.current;
    const onReady = () => render(true);
    srcEl?.addEventListener("load", onReady);
    srcEl?.addEventListener("loadeddata", onReady);
    srcEl?.addEventListener("seeked", onReady);
    const mvEl = maskVidRef.current;
    mvEl?.addEventListener("loadeddata", onReady);
    mvEl?.addEventListener("seeked", onReady);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      srcEl?.removeEventListener("load", onReady);
      srcEl?.removeEventListener("loadeddata", onReady);
      srcEl?.removeEventListener("seeked", onReady);
      mvEl?.removeEventListener("loadeddata", onReady);
      mvEl?.removeEventListener("seeked", onReady);
    };
  }, [playing, isVideoMask, mediaRef]);

  // Only invalidate draw cache when visual/color/geometry properties actually change —
  // NOT on playhead ticks or unrelated project edits (name, subtitles, chapters).
  useEffect(() => {
    lastDrawKeyRef.current = "";
    drawFrameRef.current();
  }, [
    playing,
    clip.id,
    clip.src,
    clip.cropX,
    clip.cropY,
    clip.cropW,
    clip.cropH,
    clip.flipH,
    clip.rotation,
    clip.mask,
    clip.chromaEnabled,
    clip.chromaColor,
    clip.chromaSimilarity,
    clip.chromaBlend,
    clip.bgMaskPath,
    clip.colorAdjust,
    project.previewQuality,
    project.filterPreset,
    project.brightness,
    project.contrast,
    project.saturation,
    project.temperature,
    project.tint,
    project.sharpness,
    project.shadows,
    project.highlights,
    project.vignette,
    project.lutPath,
    compareOriginal,
    lutAsset,
    cropMode,
    aspect,
    fitMode,
  ]);

  const canvasStyle: React.CSSProperties | undefined =
    fitMode === "none" ? { aspectRatio: String(Math.max(0.05, aspect)) } : undefined;
  return (
    <>
      <canvas ref={canvasRef} className={className} style={canvasStyle} />
      {isVideoMask && maskSrc && (
        <video ref={maskVidRef} src={maskSrc} crossOrigin={mediaCrossOrigin(maskSrc)} muted playsInline preload="auto" className="hidden" />
      )}
    </>
  );
}
