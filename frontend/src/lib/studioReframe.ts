import type { StudioClip, StudioProject } from "../types/studio";

export const MIN_CLIP_SCALE = 0.15;
export const MAX_CLIP_SCALE = 3.5;

export function aspectNumeric(
  aspect: StudioProject["aspect"],
  sourceWidth?: number,
  sourceHeight?: number
): number {
  switch (aspect) {
    case "9:16":
      return 9 / 16;
    case "4:5":
      return 4 / 5;
    case "1:1":
      return 1;
    case "original":
      if (sourceWidth && sourceHeight && sourceHeight > 0) return sourceWidth / sourceHeight;
      return 16 / 9;
    default:
      return 16 / 9;
  }
}

export function effectiveSourceAspect(clip: StudioClip): number {
  const rot90 = Math.abs(clip.rotation % 180) === 90;
  const baseW = (rot90 ? clip.sourceHeight : clip.sourceWidth) || 16;
  const baseH = (rot90 ? clip.sourceWidth : clip.sourceHeight) || 9;
  const cropW = Math.max(0.08, clip.cropW || 1);
  const cropH = Math.max(0.08, clip.cropH || 1);
  return Math.max(0.1, (baseW * cropW) / Math.max(1, baseH * cropH));
}

export function computeCoverScale(
  canvasAspect: number,
  srcAspect: number
): number {
  const raw = srcAspect / Math.max(0.1, canvasAspect);
  // Ceiling to 2 decimals guarantees rh >= 1 (zero 1px black-bar slit after rounding)
  return Number(Math.min(MAX_CLIP_SCALE, Math.max(1, Math.ceil(raw * 100) / 100)).toFixed(2));
}

export function getPanBoundsForAxis(renderRatio: number): { min: number; max: number } {
  // When the clip is wider/taller than the canvas (renderRatio > 1), allow panning up to edges without black bars
  if (renderRatio >= 1) {
    const half = 50 * renderRatio;
    return {
      min: Number((100 - half).toFixed(1)),
      max: Number(half.toFixed(1)),
    };
  }
  return { min: 0, max: 100 };
}

export function effectiveClipDims(clip: StudioClip): { width: number; height: number } | null {
  const sw = clip.sourceWidth;
  const sh = clip.sourceHeight;
  if (!sw || !sh || sw < 2 || sh < 2) return null;
  const cx = Math.min(0.9, Math.max(0, clip.cropX || 0));
  const cy = Math.min(0.9, Math.max(0, clip.cropY || 0));
  const cw = Math.min(1 - cx, Math.max(0.08, clip.cropW || 1));
  const ch = Math.min(1 - cy, Math.max(0.08, clip.cropH || 1));
  let w = Math.max(2, Math.round(sw * cw));
  let h = Math.max(2, Math.round(sh * ch));
  const rotNorm = ((Math.round(clip.rotation || 0) % 360) + 360) % 360;
  if (rotNorm === 90 || rotNorm === 270) {
    const tmp = w;
    w = h;
    h = tmp;
  }
  return { width: w, height: h };
}

/** Shared canvas aspect ratio resolver honoring crop & rotation when aspect === "original" (S-7, S-13). */
export function resolveCanvasAspect(
  aspect: StudioProject["aspect"],
  baseClip?: StudioClip | null
): number {
  if (aspect === "original" && baseClip) {
    const dims = effectiveClipDims(baseClip);
    if (dims) return dims.width / Math.max(1, dims.height);
  }
  return aspectNumeric(aspect, baseClip?.sourceWidth, baseClip?.sourceHeight);
}

/**
 * Computes rendered media box size matching FFmpeg `scale=W*s:H*s:force_original_aspect_ratio=decrease`
 * so overlays and freeTransform clips scale identically in Preview and Export (S-4).
 */
export function computeContainBoxSize(
  canvasW: number,
  canvasH: number,
  srcAspect: number,
  scale = 1
): { width: number; height: number } {
  const boxW = Math.max(1, canvasW * scale);
  const boxH = Math.max(1, canvasH * scale);
  const boxAspect = boxW / boxH;
  const safeSrc = Math.max(0.1, srcAspect);
  if (safeSrc >= boxAspect) {
    return { width: boxW, height: boxW / safeSrc };
  }
  return { width: boxH * safeSrc, height: boxH };
}

export function getClipPanBounds(
  clip: StudioClip,
  aspect: StudioProject["aspect"],
  baseClip?: StudioClip | null
): { x: { min: number; max: number }; y: { min: number; max: number } } {
  const sa = effectiveSourceAspect(clip);
  const ca = aspect === "original"
    ? resolveCanvasAspect("original", baseClip ?? clip)
    : aspectNumeric(aspect, baseClip?.sourceWidth ?? clip.sourceWidth, baseClip?.sourceHeight ?? clip.sourceHeight);
  const rw = Math.max(MIN_CLIP_SCALE, Math.min(MAX_CLIP_SCALE, clip.scale));
  const rh = rw * (ca / sa);
  return {
    x: getPanBoundsForAxis(rw),
    y: getPanBoundsForAxis(rh),
  };
}

export function projectFaceToCanvas(params: {
  faceX: number;
  faceY: number;
  scale: number;
  canvasAspect: number;
  srcAspect: number;
  flipH?: boolean;
  targetY?: number;
}): { posX: number; posY: number } {
  const rw = Math.max(MIN_CLIP_SCALE, Math.min(MAX_CLIP_SCALE, params.scale));
  const rh = rw * (params.canvasAspect / Math.max(0.1, params.srcAspect));
  const ux = params.flipH ? 1 - params.faceX / 100 : params.faceX / 100;
  const uy = params.faceY / 100;
  const bx = getPanBoundsForAxis(rw);
  const by = getPanBoundsForAxis(rh);
  const targetY = params.targetY ?? 48;

  const idealX = 50 + (0.5 - ux) * 100 * rw;
  const idealY = targetY + (0.5 - uy) * 100 * rh;

  const posX = rw >= 1
    ? Math.max(bx.min, Math.min(bx.max, idealX))
    : Math.max(0, Math.min(100, idealX));
  const posY = rh >= 1
    ? Math.max(by.min, Math.min(by.max, idealY))
    : Math.max(0, Math.min(100, idealY));

  return {
    posX: Number(posX.toFixed(1)),
    posY: Number(posY.toFixed(1)),
  };
}
