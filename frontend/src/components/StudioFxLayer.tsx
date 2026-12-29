import { useEffect, useRef } from "react";
import { safeConvertFileSrc as convertFileSrc } from "../lib/tauriWindow";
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
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const isVideoMask = clip.kind === "video" && Boolean(clip.bgMaskPath);
  const latestRef = useRef({ clip, project, compareOriginal, lutAsset, cropMode, aspect, fitMode, isVideoMask });
  latestRef.current = { clip, project, compareOriginal, lutAsset, cropMode, aspect, fitMode, isVideoMask };
  const lastDrawKeyRef = useRef("");
  const drawFrameRef = useRef<() => void>(() => {});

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
    return () => {
      el.removeEventListener("webglcontextlost", onLost);
      el.removeEventListener("webglcontextrestored", onRestored);
      rendererRef.current?.dispose();
      rendererRef.current = null;
    };
  }, []);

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
    const effRate = Math.min(4, Math.max(0.25, clip.speed * (playbackRate > 0 ? playbackRate : 1)));
    mv.playbackRate = effRate;
    if (clip.reversed || playbackRate < 0 || compareOriginal || cropMode) {
      if (!mv.paused) mv.pause();
      if (Math.abs(mv.currentTime - target) > 0.08) mv.currentTime = target;
      return;
    }
    const seekTol = playing ? Math.max(0.18, 0.2 * effRate) : 0.04;
    const syncMask = () => {
      if (mv.readyState >= 1 && Math.abs(mv.currentTime - target) > seekTol) {
        mv.currentTime = target;
      }
    };
    syncMask();
    mv.addEventListener("loadedmetadata", syncMask);
    if (playing && mv.paused) void mv.play().catch(() => {});
    if (!playing && !mv.paused) mv.pause();
    return () => {
      mv.removeEventListener("loadedmetadata", syncMask);
    };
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
          const cap = cur.project.previewQuality === "quarter" ? 420 : cur.project.previewQuality === "half" ? 640 : 960;
          const dpr = Math.min(2, window.devicePixelRatio || 1);
          const safeAspect = Math.max(0.05, cur.aspect || nw / Math.max(1, nh));
          let rawW = Math.max(64, canvas.clientWidth * dpr * qScale);
          let rawH = cur.fitMode === "none" ? rawW / safeAspect : Math.max(64, canvas.clientHeight * dpr * qScale);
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
          if (!force && !resized && playing && drawKey === lastDrawKeyRef.current) {
            raf = requestAnimationFrame(() => render(false));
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

  useEffect(() => {
    lastDrawKeyRef.current = "";
    drawFrameRef.current();
  }, [playing, playhead, clip, project, compareOriginal, lutAsset, cropMode, aspect, fitMode]);

  const maskSrc = isVideoMask ? convertFileSrc(clip.bgMaskPath || "") : "";
  const canvasStyle: React.CSSProperties | undefined =
    fitMode === "none" ? { aspectRatio: String(Math.max(0.05, aspect)) } : undefined;
  return (
    <>
      <canvas ref={canvasRef} className={className} style={canvasStyle} />
      {isVideoMask && maskSrc && (
        <video ref={maskVidRef} src={maskSrc} crossOrigin="anonymous" muted playsInline preload="auto" className="hidden" />
      )}
    </>
  );
}
