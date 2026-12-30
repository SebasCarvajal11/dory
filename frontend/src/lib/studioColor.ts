import { FILTER_PRESETS } from "./editorPresets";
import { safeConvertFileSrc as convertFileSrc } from "./tauriWindow";
import type { StudioClip, StudioClipColor, StudioProject } from "../types/studio";

export const DEFAULT_CLIP_COLOR: StudioClipColor = {
  filterPreset: "none",
  brightness: 0,
  contrast: 1,
  saturation: 1,
  temperature: 0,
  tint: 0,
  sharpness: 0,
  shadows: 0,
  highlights: 0,
  autoEnhanced: false,
};

export interface EffectiveColorParams {
  filterPreset: string;
  clipFilterPreset: string;
  brightness: number;
  contrast: number;
  saturation: number;
  temperature: number;
  tint: number;
  sharpness: number;
  shadows: number;
  highlights: number;
}

export function hasClipColorAdjust(cc?: StudioClipColor | null): boolean {
  if (!cc) return false;
  return (
    Boolean(cc.filterPreset && cc.filterPreset !== "none") ||
    Math.abs(cc.brightness) > 0.005 ||
    Math.abs(cc.contrast - 1) > 0.005 ||
    Math.abs(cc.saturation - 1) > 0.005 ||
    Math.abs(cc.temperature) > 0.005 ||
    Math.abs(cc.tint) > 0.005 ||
    cc.sharpness > 0.05 ||
    Math.abs(cc.shadows) > 0.005 ||
    Math.abs(cc.highlights) > 0.005
  );
}

export function needsClipWebglColor(cc?: StudioClipColor | null): boolean {
  if (!cc) return false;
  return (
    cc.filterPreset === "cinema" ||
    cc.filterPreset === "warm" ||
    cc.filterPreset === "cold" ||
    cc.filterPreset === "vintage" ||
    Math.abs(cc.brightness) > 0.005 ||
    Math.abs(cc.temperature) > 0.01 ||
    Math.abs(cc.tint) > 0.01 ||
    Math.abs(cc.shadows) > 0.01 ||
    Math.abs(cc.highlights) > 0.01 ||
    cc.sharpness > 0.05
  );
}

export function sanitizeClipColor(raw: Partial<StudioClipColor> | null | undefined): StudioClipColor | null {
  if (!raw || typeof raw !== "object") return null;
  const num = (v: unknown, fb: number, min: number, max: number) =>
    typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fb;
  const clean: StudioClipColor = {
    filterPreset: typeof raw.filterPreset === "string" && raw.filterPreset ? raw.filterPreset : "none",
    brightness: num(raw.brightness, 0, -0.4, 0.4),
    contrast: num(raw.contrast, 1, 0.6, 1.6),
    saturation: num(raw.saturation, 1, 0, 2),
    temperature: num(raw.temperature, 0, -1, 1),
    tint: num(raw.tint, 0, -1, 1),
    sharpness: num(raw.sharpness, 0, 0, 2),
    shadows: num(raw.shadows, 0, -0.5, 0.5),
    highlights: num(raw.highlights, 0, -0.5, 0.5),
    autoEnhanced: Boolean(raw.autoEnhanced),
  };
  return hasClipColorAdjust(clean) ? clean : null;
}

function presetAdjust(id: string) {
  switch (id) {
    case "cinema": return { b: -0.02, c: 1.12, s: 0.88, rs: -0.04, gs: 0.01, bs: 0.06 };
    case "warm": return { b: 0.02, c: 1, s: 1.12, rs: 0.06, gs: 0.01, bs: -0.05 };
    case "cold": return { b: 0, c: 1.05, s: 0.92, rs: -0.04, gs: 0.01, bs: 0.06 };
    case "bw": return { b: 0, c: 1.2, s: 0, rs: 0, gs: 0, bs: 0 };
    case "vintage": return { b: 0.03, c: 0.95, s: 0.72, rs: 0, gs: 0, bs: 0 };
    case "vivid": return { b: 0, c: 1.08, s: 1.32, rs: 0, gs: 0, bs: 0 };
    case "matte": return { b: 0.04, c: 0.88, s: 0.86, rs: 0, gs: 0, bs: 0 };
    default: return { b: 0, c: 1, s: 1, rs: 0, gs: 0, bs: 0 };
  }
}

export function mergeEffectiveColor(
  project: StudioProject,
  clip?: StudioClip | null
): EffectiveColorParams {
  const cc = clip?.colorAdjust;
  return {
    filterPreset: project.filterPreset,
    clipFilterPreset: cc?.filterPreset && cc.filterPreset !== "none" ? cc.filterPreset : "none",
    brightness: project.brightness + (cc?.brightness ?? 0),
    contrast: project.contrast * (cc?.contrast ?? 1),
    saturation: project.saturation * (cc?.saturation ?? 1),
    temperature: Math.max(-1, Math.min(1, project.temperature + (cc?.temperature ?? 0))),
    tint: Math.max(-1, Math.min(1, project.tint + (cc?.tint ?? 0))),
    sharpness: Math.max(0, Math.min(2, project.sharpness + (cc?.sharpness ?? 0))),
    shadows: Math.max(-0.5, Math.min(0.5, project.shadows + (cc?.shadows ?? 0))),
    highlights: Math.max(-0.5, Math.min(0.5, project.highlights + (cc?.highlights ?? 0))),
  };
}

export function buildCssFilterForClip(
  project: StudioProject,
  clip: StudioClip | null | undefined,
  compareOriginal: boolean
): string {
  if (compareOriginal) return "none";
  const m = mergeEffectiveColor(project, clip);
  const isBw = m.filterPreset === "bw" || m.clipFilterPreset === "bw";
  const pCss = FILTER_PRESETS.find((f) => f.id === m.filterPreset)?.css ?? "";
  const cCss = FILTER_PRESETS.find((f) => f.id === m.clipFilterPreset)?.css ?? "";
  const tempSepia = !isBw && m.temperature > 0 ? `sepia(${(m.temperature * 0.25).toFixed(2)})` : "";
  const tempHue = !isBw && m.temperature < 0 ? `hue-rotate(${(m.temperature * 18).toFixed(1)}deg)` : "";
  const tintHue = !isBw && Math.abs(m.tint) > 0.02 ? `hue-rotate(${(m.tint * 14).toFixed(1)}deg)` : "";
  const bAdj = m.brightness + m.shadows * 0.18 + m.highlights * 0.18;
  const cAdj = m.contrast + (m.highlights - m.shadows) * 0.15 + m.sharpness * 0.04;
  const satVal = isBw ? 0 : Math.max(0, m.saturation);
  return `${pCss} ${cCss} ${tempSepia} ${tempHue} ${tintHue} brightness(${Math.max(0.2, 1 + bAdj).toFixed(2)}) contrast(${Math.max(0.2, cAdj).toFixed(2)}) saturate(${satVal.toFixed(2)})`
    .replace(/\s+/g, " ")
    .trim();
}

export function buildColorUniformsForClip(
  project: StudioProject,
  clip: StudioClip | null | undefined,
  compareOriginal: boolean
) {
  if (compareOriginal) {
    return {
      brightness: 0,
      contrast: 1,
      saturation: 1,
      balMid: [0, 0, 0] as [number, number, number],
      balSh: [0, 0, 0] as [number, number, number],
      balHi: [0, 0, 0] as [number, number, number],
      sharpness: 0,
    };
  }
  const m = mergeEffectiveColor(project, clip);
  const isBw = m.filterPreset === "bw" || m.clipFilterPreset === "bw";
  const gp = presetAdjust(m.filterPreset);
  const cp = presetAdjust(m.clipFilterPreset);
  const b = m.brightness + gp.b + cp.b;
  const c = m.contrast * gp.c * cp.c;
  const s = isBw ? 0 : m.saturation * gp.s * cp.s;
  const temp = isBw ? 0 : m.temperature * 0.28;
  const tint = isBw ? 0 : m.tint * 0.25;
  const sh = m.shadows * 0.4;
  const hi = m.highlights * 0.4;
  return {
    brightness: b,
    contrast: c,
    saturation: s,
    balMid: isBw ? ([0, 0, 0] as [number, number, number]) : ([temp, -tint, -temp] as [number, number, number]),
    balSh: isBw
      ? ([sh, sh, sh] as [number, number, number])
      : ([gp.rs + cp.rs + sh, gp.gs + cp.gs + sh, gp.bs + cp.bs + sh] as [number, number, number]),
    balHi: [hi, hi, hi] as [number, number, number],
    sharpness: m.sharpness,
  };
}

function clampRound(val: number, min: number, max: number, step = 0.01): number {
  const clamped = Math.max(min, Math.min(max, val));
  return Number((Math.round(clamped / step) * step).toFixed(2));
}

export function analyzeImageDataForAutoEnhance(data: Uint8ClampedArray): StudioClipColor {
  const pxCount = Math.floor(data.length / 4);
  if (pxCount < 16) return { ...DEFAULT_CLIP_COLOR, brightness: 0.04, contrast: 1.08, saturation: 1.1, sharpness: 0.2, autoEnhanced: true };

  const hist = new Uint32Array(256);
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let sumLuma = 0;
  let sumSat = 0;
  let used = 0;

  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    if (a < 32) continue;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const luma = Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b);
    hist[luma] += 1;
    sumR += r;
    sumG += g;
    sumB += b;
    sumLuma += luma;
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    sumSat += maxC > 0 ? (maxC - minC) / maxC : 0;
    used += 1;
  }

  if (used < 16) return { ...DEFAULT_CLIP_COLOR, autoEnhanced: true };

  const meanLuma = sumLuma / used / 255;
  const meanSat = sumSat / used;
  const p05Target = used * 0.05;
  const p95Target = used * 0.95;
  let acc = 0;
  let p05 = 0;
  let p05Found = false;
  let p95 = 255;
  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (!p05Found && acc >= p05Target) {
      p05 = v;
      p05Found = true;
    }
    if (acc >= p95Target) { p95 = v; break; }
  }
  const dynRange = Math.max(0.15, (p95 - p05) / 255);

  // Conservative, natural exposure correction
  const brightness = clampRound((0.50 - meanLuma) * 0.48, -0.18, 0.22, 0.02);
  // Lift murky dark shadows gently without washing out bright shots
  const shadows = meanLuma < 0.42 ? clampRound((0.42 - meanLuma) * 0.9, 0, 0.25, 0.05) : 0;
  // Pull back harsh highlights slightly
  const highlights = p95 > 240 ? clampRound(-0.15, -0.25, 0, 0.05) : 0;
  // Gentle contrast boost only when footage looks flat
  const contrast = clampRound(dynRange < 0.65 ? 1 + (0.72 - dynRange) * 0.45 : 1.04, 0.94, 1.24, 0.02);
  // Subtle vibrance boost for dull phone/webcam shots
  const saturation = clampRound(meanSat < 0.30 ? 1 + (0.34 - meanSat) * 0.8 : 1.05, 0.95, 1.28, 0.05);

  // Mild gray-world white balance (capped to avoid distorting warm sunsets/neon)
  const avgR = sumR / used;
  const avgG = sumG / used;
  const avgB = sumB / used;
  const avgGray = (avgR + avgG + avgB) / 3;
  const tempRaw = avgGray > 25 ? (avgB - avgR) / avgGray * 0.55 : 0;
  const tintRaw = avgGray > 25 ? (avgG - (avgR + avgB) * 0.5) / avgGray * 0.45 : 0;
  const temperature = clampRound(tempRaw, -0.25, 0.25, 0.05);
  const tint = clampRound(tintRaw, -0.15, 0.15, 0.05);

  return {
    filterPreset: "none",
    brightness,
    contrast,
    saturation,
    temperature,
    tint,
    shadows,
    highlights,
    sharpness: 0.2,
    autoEnhanced: true,
  };
}

export async function autoEnhanceClipFrame(
  clip: StudioClip,
  playheadSec: number
): Promise<StudioClipColor> {
  const url = convertFileSrc(clip.src);
  if (!url) throw new Error("No se pudo acceder al archivo del clip.");

  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 36;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("No se pudo analizar la imagen.");

  if (clip.kind === "image") {
    const img = new Image();
    img.crossOrigin = "anonymous";
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("No se pudo cargar la imagen para analizarla."));
      img.src = url;
    });
    ctx.drawImage(img, 0, 0, 64, 36);
  } else {
    const vid = document.createElement("video");
    vid.crossOrigin = "anonymous";
    vid.muted = true;
    vid.playsInline = true;
    vid.preload = "auto";
    const inClipRange =
      playheadSec >= clip.timelineStart + 0.1 &&
      playheadSec < clip.timelineStart + clip.duration - 0.1;
    // Sample midpoint frame when playhead is outside the clip or right on fade-in/out boundaries
    const local = inClipRange ? playheadSec - clip.timelineStart : clip.duration * 0.5;
    const targetSrcTime = clip.reversed
      ? Math.max(0, clip.sourceStart + Math.max(0, clip.duration - local) * (clip.speed || 1))
      : Math.max(0, clip.sourceStart + local * (clip.speed || 1));

    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error("Tiempo de espera analizando el fotograma.")), 5000);
      vid.onloadeddata = () => {
        const safeT = Math.min(Math.max(0, (vid.duration || 1) - 0.05), targetSrcTime);
        if (Math.abs(vid.currentTime - safeT) < 0.05) {
          window.clearTimeout(timer);
          resolve();
        } else {
          vid.currentTime = safeT;
        }
      };
      vid.onseeked = () => {
        window.clearTimeout(timer);
        resolve();
      };
      vid.onerror = () => {
        window.clearTimeout(timer);
        reject(new Error("No se pudo leer el fotograma del video."));
      };
      vid.src = url;
    });
    ctx.drawImage(vid, 0, 0, 64, 36);
    vid.removeAttribute("src");
    vid.load();
  }

  let pixels: Uint8ClampedArray;
  try {
    pixels = ctx.getImageData(0, 0, 64, 36).data;
  } catch {
    throw new Error("El visor bloqueó la lectura del fotograma. Intenta de nuevo en modo imagen o recarga el clip.");
  }
  return analyzeImageDataForAutoEnhance(pixels);
}
