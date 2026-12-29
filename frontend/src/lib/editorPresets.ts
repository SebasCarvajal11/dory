import type { StudioSubStyle } from "../types/studio";

export const FILTER_PRESETS = [
  { id: "none", label: "Original", css: "", swatch: "linear-gradient(135deg,#999,#ddd)" },
  { id: "cinema", label: "Cine", css: "contrast(1.12) saturate(0.88) brightness(0.98)", swatch: "linear-gradient(135deg,#2c3e50,#4ca1af)" },
  { id: "warm", label: "Cálido", css: "saturate(1.14) brightness(1.03) sepia(0.14)", swatch: "linear-gradient(135deg,#f12711,#f5af19)" },
  { id: "cold", label: "Frío", css: "saturate(0.92) contrast(1.05)", swatch: "linear-gradient(135deg,#2193b0,#6dd5ed)" },
  { id: "bw", label: "B&N", css: "grayscale(1) contrast(1.2)", swatch: "linear-gradient(135deg,#111,#bbb)" },
  { id: "vintage", label: "Vintage", css: "contrast(0.95) saturate(0.72) brightness(1.03)", swatch: "linear-gradient(135deg,#8d6e63,#e6ccb2)" },
  { id: "vivid", label: "Vívido", css: "saturate(1.36) contrast(1.08)", swatch: "linear-gradient(135deg,#ff0080,#ff8c00)" },
  { id: "matte", label: "Mate", css: "contrast(0.88) brightness(1.05) saturate(0.84)", swatch: "linear-gradient(135deg,#7f7fd5,#c9d6ff)" },
] as const;

export const SUBTITLE_PRESETS: { id: string; label: string; style: Partial<StudioSubStyle> }[] = [
  {
    id: "hormozi",
    label: "Hormozi",
    style: { textColor: "#FFFFFF", highlightColor: "#FFE600", outlineColor: "#000000", outlineWidth: 4, bgBox: false, bold: true, uppercase: true, fontSize: 38, animation: "elastic", karaoke: true },
  },
  {
    id: "iman",
    label: "Iman",
    style: { textColor: "#FFFFFF", highlightColor: "#38BDF8", outlineColor: "#000000", outlineWidth: 2, bgBox: false, bold: true, uppercase: false, fontSize: 32, animation: "pop", karaoke: true },
  },
  {
    id: "netflix",
    label: "Netflix",
    style: { textColor: "#F8F8F2", highlightColor: "#FFE600", outlineColor: "#000000", outlineWidth: 2, bgBox: true, bold: false, uppercase: false, fontSize: 26, animation: "fade", karaoke: false },
  },
  {
    id: "apple",
    label: "Apple",
    style: { textColor: "#FFFFFF", highlightColor: "#FFFFFF", outlineColor: "#000000", outlineWidth: 1, bgBox: true, bold: false, uppercase: false, fontSize: 28, animation: "fade", karaoke: false },
  },
  {
    id: "neon",
    label: "Neón",
    style: { textColor: "#00F5FF", highlightColor: "#FF2E97", outlineColor: "#110022", outlineWidth: 4, bgBox: false, bold: true, uppercase: true, fontSize: 34, animation: "pop", karaoke: true },
  },
  {
    id: "cinema",
    label: "Cine",
    style: { textColor: "#F5F5F0", highlightColor: "#F5F5F0", outlineColor: "#000000", outlineWidth: 2, bgBox: false, bold: false, uppercase: false, fontSize: 26, animation: "none", karaoke: false },
  },
];

export const ASPECT_OPTIONS = [
  { id: "original", label: "Original", sub: "Nativo", ratio: "16/10" },
  { id: "9:16", label: "9:16", sub: "Reels / TikTok", ratio: "9/16" },
  { id: "16:9", label: "16:9", sub: "YouTube", ratio: "16/9" },
  { id: "1:1", label: "1:1", sub: "Cuadrado", ratio: "1/1" },
  { id: "4:5", label: "4:5", sub: "Feed", ratio: "4/5" },
] as const;

export function formatTimecode(sec: number): string {
  const safe = Math.max(0, Number.isFinite(sec) ? sec : 0);
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, "0")}:${s.toFixed(1).padStart(4, "0")}`;
}
