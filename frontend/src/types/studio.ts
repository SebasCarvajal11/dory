import type { WordTiming } from "./system";

export type StudioTrackKind = "video" | "audio" | "text" | "subtitle";
export type StudioClipKind = "video" | "image" | "audio" | "text" | "subtitle";
export type StudioTransition = "none" | "dissolve" | "fade" | "slideleft" | "slideright" | "slideup" | "zoom";
export type StudioMotion = "none" | "zoom-in" | "zoom-out" | "pan-left" | "pan-right";
export type StudioMask = "none" | "circle" | "rounded" | "linear";
export type VoiceEq = "none" | "natural" | "podcast" | "clarity" | "broadcast";
export type VoiceEffect = "none" | "radio" | "phone" | "deep" | "high" | "echo";
export type KeyframeProp = "posX" | "posY" | "scale" | "opacity" | "volume";
export type KeyframeEasing = "linear" | "ease-in" | "ease-out" | "ease-in-out";

export interface StudioKeyframe {
  id: string;
  time: number;
  prop: KeyframeProp;
  value: number;
  easing: KeyframeEasing;
}

export interface StudioWatermark {
  path: string;
  corner: "tl" | "tr" | "bl" | "br";
  sizePct: number; // width % of canvas [5..35]
  opacity: number; // [0.1..1]
  marginPct: number; // [1..12]
  enabled: boolean;
}

export interface StudioChapter {
  id: string;
  time: number;
  label: string;
}

export interface StudioBlurRegion {
  id: string;
  label: string;
  mode: "blur" | "pixel" | "solid";
  shape: "rect" | "circle";
  posX: number; // center X in canvas % [0..100]
  posY: number; // center Y in canvas % [0..100]
  widthPct: number; // width in canvas % [4..100]
  heightPct: number; // height in canvas % [4..100]
  start: number; // timeline start in seconds
  duration: number; // seconds
  strength: number; // [1..10]
  color?: string; // used when mode === "solid"
}

export interface StudioClipColor {
  filterPreset?: string;
  brightness: number;
  contrast: number;
  saturation: number;
  temperature: number;
  tint: number;
  sharpness: number;
  shadows: number;
  highlights: number;
  autoEnhanced?: boolean;
}

export interface StudioTrack {
  id: string;
  label: string;
  kind: StudioTrackKind;
  muted: boolean;
  solo?: boolean;
  volume?: number;
  hidden: boolean;
  locked: boolean;
}

export interface StudioExportOptions {
  codec: "h264" | "hevc" | "av1" | "prores" | "copy";
  container: "mp4" | "mkv" | "mov";
  bitDepth: 8 | 10;
  audioCodec: "aac" | "opus" | "flac";
  audioBitrateKbps: 128 | 192 | 256 | 320;
  audioSampleRate?: 44100 | 48000 | 96000 | null;
  videoBitrateKbps?: number | null;
  upscaleSharpen: boolean;
  includeChapters: boolean;
  matchSourceColor: boolean;
  outputDir?: string | null;
  fileStem?: string | null;
  gifFps?: 10 | 12 | 15 | 20 | 24;
  gifWidth?: 360 | 540 | 720 | 960;
  gifQuality?: "standard" | "high";
  audioExportBitrateKbps?: 128 | 192 | 256 | 320;
  maxSizeMb?: number | null;
}

export const DEFAULT_EXPORT_OPTIONS: StudioExportOptions = {
  codec: "h264",
  container: "mp4",
  bitDepth: 8,
  audioCodec: "aac",
  audioBitrateKbps: 256,
  audioSampleRate: null,
  videoBitrateKbps: null,
  upscaleSharpen: true,
  includeChapters: true,
  matchSourceColor: true,
  outputDir: null,
  fileStem: null,
  gifFps: 15,
  gifWidth: 540,
  gifQuality: "high",
  audioExportBitrateKbps: 256,
};

export interface StudioMediaFingerprint {
  originalName?: string;
  sizeBytes?: number;
  durationSec?: number;
  width?: number;
  height?: number;
}

export interface StudioClip {
  id: string;
  trackId: string;
  kind: StudioClipKind;
  name: string;
  src: string;
  text: string;
  timelineStart: number;
  duration: number;
  sourceStart: number;
  sourceDuration: number;
  sourceWidth?: number;
  sourceHeight?: number;
  sourceFps?: number;
  sourceVideoBitrateKbps?: number;
  sourceAudioBitrateKbps?: number;
  sourceSampleRate?: number;
  sourceChannels?: number;
  sourceVideoCodec?: string;
  sourceAudioCodec?: string;
  sourcePixFmt?: string;
  sourceColorSpace?: string;
  sourceColorPrimaries?: string;
  sourceColorTransfer?: string;
  sourceColorRange?: string;
  speed: number;
  volume: number;
  muted: boolean;
  hasEmbeddedAudio: boolean;
  isVoice?: boolean;
  isSfx?: boolean;
  audioRole?: "voice" | "music" | "sfx";
  linkedClipId?: string;
  scale: number;
  posX: number;
  posY: number;
  opacity: number;
  color: string;
  fontSize: number;
  fontFamily?: string;
  fontWeight?: number;
  textAlign?: "left" | "center" | "right";
  bgColor?: string;
  bgOpacity?: number;
  emphasisWords?: string[];
  beats?: number[];
  words: WordTiming[];
  cropX: number;
  cropY: number;
  cropW: number;
  cropH: number;
  transitionIn: StudioTransition;
  transitionDur: number;
  fadeIn: number;
  fadeOut: number;
  rotation: number;
  flipH: boolean;
  motion: StudioMotion;
  reversed: boolean;
  mask: StudioMask;
  chromaEnabled: boolean;
  chromaColor: string;
  chromaSimilarity: number;
  chromaBlend: number;
  voiceEq: VoiceEq;
  voiceEffect: VoiceEffect;
  keyframes?: StudioKeyframe[];
  bgMaskPath?: string | null;
  bgMaskSourceStart?: number | null;
  bgMaskSourceDuration?: number | null;
  colorAdjust?: StudioClipColor | null;
  stabilize?: boolean;
  edited?: boolean;
  fingerprint?: StudioMediaFingerprint;
}

export const DEFAULT_CLIP_FX = {
  cropX: 0,
  cropY: 0,
  cropW: 1,
  cropH: 1,
  transitionIn: "none" as StudioTransition,
  transitionDur: 0.5,
  fadeIn: 0,
  fadeOut: 0,
  rotation: 0,
  flipH: false,
  motion: "none" as StudioMotion,
  reversed: false,
  mask: "none" as StudioMask,
  chromaEnabled: false,
  chromaColor: "#00FF00",
  chromaSimilarity: 0.22,
  chromaBlend: 0.08,
  voiceEq: "none" as VoiceEq,
  voiceEffect: "none" as VoiceEffect,
};

export const VOICE_EQ_OPTIONS: { id: VoiceEq; label: string }[] = [
  { id: "none", label: "Original" },
  { id: "natural", label: "Natural" },
  { id: "podcast", label: "Podcast" },
  { id: "clarity", label: "Claridad" },
  { id: "broadcast", label: "Estudio" },
];

export const VOICE_EFFECT_OPTIONS: { id: VoiceEffect; label: string }[] = [
  { id: "none", label: "Normal" },
  { id: "radio", label: "Radio" },
  { id: "phone", label: "Teléf." },
  { id: "deep", label: "Grave" },
  { id: "high", label: "Aguda" },
  { id: "echo", label: "Eco" },
];

export const MASK_OPTIONS: { id: StudioMask; label: string }[] = [
  { id: "none", label: "Ninguna" },
  { id: "circle", label: "Círculo" },
  { id: "rounded", label: "Redond." },
  { id: "linear", label: "Lineal" },
];

export interface StudioLookPreset {
  id: string;
  name: string;
  filterPreset: string;
  brightness: number;
  contrast: number;
  saturation: number;
  vignette: boolean;
  temperature: number;
  tint: number;
  sharpness: number;
  shadows: number;
  highlights: number;
  lutPath: string | null;
  enhanceVoice: boolean;
  normalizeLufs: boolean;
  autoDucking: boolean;
  subtitleStyle: StudioSubStyle;
}

export const MOTION_OPTIONS: { id: StudioMotion; label: string }[] = [
  { id: "none", label: "Fijo" },
  { id: "zoom-in", label: "Zoom +" },
  { id: "zoom-out", label: "Zoom −" },
  { id: "pan-left", label: "Pan ←" },
  { id: "pan-right", label: "Pan →" },
];

export const TRANSITION_OPTIONS: { id: StudioTransition; label: string }[] = [
  { id: "none", label: "Ninguna" },
  { id: "dissolve", label: "Disolver" },
  { id: "fade", label: "Negro" },
  { id: "slideleft", label: "Izq." },
  { id: "slideright", label: "Der." },
  { id: "slideup", label: "Arriba" },
  { id: "zoom", label: "Zoom" },
];

export interface StudioSubStyle {
  fontFamily: string;
  fontSize: number;
  textColor: string;
  highlightColor: string;
  outlineColor: string;
  outlineWidth: number;
  bgBox: boolean;
  bold: boolean;
  uppercase: boolean;
  position: "top" | "center" | "bottom";
  karaoke: boolean;
  animation: "none" | "pop" | "elastic" | "fade" | "slide";
}

export interface StudioSubMeta {
  model: string;
  lang: string;
  maxWords?: number;
  count?: number;
  generatedAt?: number;
}

export interface StudioProject {
  name?: string;
  aspect: "original" | "16:9" | "9:16" | "1:1" | "4:5";
  fitMode: "blur" | "cover" | "fit";
  quality: "original" | "higher" | "master" | "compact" | "balanced" | "high" | "whatsapp";
  filterPreset: string;
  brightness: number;
  contrast: number;
  saturation: number;
  vignette: boolean;
  temperature: number;
  tint: number;
  sharpness: number;
  shadows: number;
  highlights: number;
  lutPath: string | null;
  enhanceVoice: boolean;
  normalizeLufs: boolean;
  autoDucking: boolean;
  resolution: "original" | "720p" | "1080p" | "2k" | "4k";
  fps: number;
  fpsMode?: "original" | "custom";
  previewQuality?: "full" | "half" | "quarter";
  rangeIn?: number | null;
  rangeOut?: number | null;
  beatMarkers: number[];
  chapters?: StudioChapter[];
  blurRegions?: StudioBlurRegion[];
  watermark?: StudioWatermark | null;
  exportOptions?: StudioExportOptions;
  mediaBin?: StudioMediaAsset[];
  subtitleStyle: StudioSubStyle;
  subMeta?: StudioSubMeta | null;
  tracks: StudioTrack[];
  clips: StudioClip[];
}

export interface StudioMediaAsset {
  src: string;
  name: string;
  kind: "video" | "image" | "audio";
  duration: number;
  width?: number;
  height?: number;
  fps?: number;
  videoBitrateKbps?: number;
  audioBitrateKbps?: number;
  sampleRate?: number;
  channels?: number;
  videoCodec?: string;
  audioCodec?: string;
  pixFmt?: string;
  colorSpace?: string;
  colorPrimaries?: string;
  colorTransfer?: string;
  colorRange?: string;
  hasAudio?: boolean;
  fingerprint?: StudioMediaFingerprint;
}

export interface StudioExportResult {
  name: string;
  path: string;
  sizeBytes: number;
  durationSeconds: number;
  codecLabel?: string | null;
  width?: number | null;
  height?: number | null;
  fps?: number | null;
}

export interface ExportEncoderInfo {
  label: string;
  isHardware: boolean;
  warning: string | null;
  codecs: string[];
  hwHevc: boolean;
  hwAv1: boolean;
  hasProres: boolean;
  hasLibx265: boolean;
  hasSvtAv1: boolean;
}

export const DEFAULT_TRACKS: StudioTrack[] = [
  { id: "v2", label: "V2", kind: "video", muted: false, hidden: false, locked: false },
  { id: "v1", label: "V1", kind: "video", muted: false, hidden: false, locked: false },
  { id: "t1", label: "T1", kind: "text", muted: false, hidden: false, locked: false },
  { id: "s1", label: "S1", kind: "subtitle", muted: false, hidden: false, locked: false },
  { id: "a1", label: "A1", kind: "audio", muted: false, hidden: false, locked: false },
];

export const DEFAULT_SUB_STYLE: StudioSubStyle = {
  fontFamily: "Segoe UI",
  fontSize: 34,
  textColor: "#FFFFFF",
  highlightColor: "#0066FF",
  outlineColor: "#000000",
  outlineWidth: 3,
  bgBox: false,
  bold: true,
  uppercase: true,
  position: "bottom",
  karaoke: true,
  animation: "pop",
};

export const EMPTY_STUDIO_PROJECT: StudioProject = {
  aspect: "original",
  fitMode: "blur",
  quality: "original",
  filterPreset: "none",
  brightness: 0,
  contrast: 1,
  saturation: 1,
  vignette: false,
  temperature: 0,
  tint: 0,
  sharpness: 0,
  shadows: 0,
  highlights: 0,
  lutPath: null,
  enhanceVoice: false,
  normalizeLufs: false,
  autoDucking: false,
  resolution: "original",
  fps: 30,
  fpsMode: "original",
  rangeIn: null,
  rangeOut: null,
  beatMarkers: [],
  chapters: [],
  blurRegions: [],
  watermark: null,
  exportOptions: { ...DEFAULT_EXPORT_OPTIONS },
  mediaBin: [],
  subtitleStyle: DEFAULT_SUB_STYLE,
  subMeta: null,
  tracks: DEFAULT_TRACKS,
  clips: [],
};

export function fileBaseName(path: string): string {
  const parts = path.split(/[\\/]/);
  return parts[parts.length - 1] || path;
}

export function getProjectDuration(clips: StudioClip[]): number {
  return clips.reduce((max, c) => Math.max(max, c.timelineStart + c.duration), 0);
}

/** Single source of truth for export duration: ignores trailing clips on hidden/muted-only tracks. */
export function getActiveExportDuration(clips: StudioClip[], tracks: StudioTrack[]): number {
  const anySolo = tracks.some((t) => t.solo);
  const hidden = new Set(tracks.filter((t) => t.hidden).map((t) => t.id));
  const muted = new Set(tracks.filter((t) => t.muted || (anySolo && !t.solo)).map((t) => t.id));
  const active = clips.reduce((max, c) => {
    const isActive = c.kind === "audio" ? !c.muted && !muted.has(c.trackId) : !hidden.has(c.trackId);
    return isActive ? Math.max(max, c.timelineStart + c.duration) : max;
  }, 0);
  return active >= 0.2 ? active : getProjectDuration(clips);
}

export function makeClipId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}
