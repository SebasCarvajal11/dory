import { useEffect, useId, useMemo, useState } from "react";
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Cpu,
  Download,
  FileAudio,
  Film,
  FolderOpen,
  ImagePlay,
  Layers,
  RotateCcw,
  Send,
  Smartphone,
  Sparkles,
  X,
} from "lucide-react";
import { api } from "../lib/api";
import { formatTimecode } from "../lib/editorPresets";
import type { BatchExportOptions } from "../lib/studioLayouts";
import {
  DEFAULT_EXPORT_OPTIONS,
  getActiveExportDuration,
  type ExportEncoderInfo,
  type StudioClip,
  type StudioExportOptions,
  type StudioProject,
} from "../types/studio";
import { Dialog } from "./ui/Dialog";

type ExportKind = "video" | "batch" | "gif" | "audio";
type AudioFormat = "mp3" | "m4a" | "wav" | "flac";

interface StudioExportModalProps {
  open: boolean;
  project: StudioProject;
  totalDur: number;
  canExportMedia: boolean;
  canExportGif?: boolean;
  canExportAudio?: boolean;
  hasVideo: boolean;
  hasSubs: boolean;
  missingCount?: number;
  localOnlyCount?: number;
  busy?: string | null;
  onClose: () => void;
  onUpdateProject: (patch: Partial<StudioProject>) => void;
  onExportMp4: () => void;
  onExportBatch: (opts: BatchExportOptions) => void;
  onExportGif: () => void;
  onExportAudio: (format: AudioFormat) => void;
}

const FORMAT_CARDS: { id: ExportKind; label: string; desc: string; icon: typeof Film }[] = [
  { id: "video", label: "Video", desc: "MP4 · MKV · MOV", icon: Film },
  { id: "batch", label: "Lote", desc: "Varios formatos y SRT", icon: Layers },
  { id: "gif", label: "Clip GIF", desc: "Animación de hasta 20 s", icon: ImagePlay },
  { id: "audio", label: "Solo Audio", desc: "MP3 · M4A · WAV · FLAC", icon: FileAudio },
];

const BATCH_ASPECT_OPTIONS: { id: StudioProject["aspect"]; label: string }[] = [
  { id: "original", label: "Original" },
  { id: "9:16", label: "9:16" },
  { id: "4:5", label: "4:5" },
  { id: "1:1", label: "1:1" },
  { id: "16:9", label: "16:9" },
];

function formatFps(fps: number): string {
  return Math.abs(fps - Math.round(fps)) < 0.05 ? `${Math.round(fps)}` : fps.toFixed(2);
}

import { effectiveClipDims as effectiveClipDimsRaw } from "../lib/studioReframe";

function effectiveClipDims(c: StudioClip): { w: number; h: number } | null {
  const d = effectiveClipDimsRaw(c);
  if (!d) return null;
  return { w: d.width, h: d.height };
}

function computeTargetDims(
  aspect: StudioProject["aspect"],
  resolution: StudioProject["resolution"],
  orig: { w: number; h: number } | null
): { w: number; h: number } {
  const even = (v: number) => Math.floor(Math.max(2, Math.round(v)) / 2) * 2;
  if (resolution === "original" && orig) {
    if (aspect === "original") return { w: even(orig.w), h: even(orig.h) };
    const s = even(Math.max(240, Math.min(orig.w, orig.h)));
    if (aspect === "9:16") return { w: s, h: even((s * 16) / 9) };
    if (aspect === "1:1") return { w: s, h: s };
    if (aspect === "4:5") return { w: s, h: even((s * 5) / 4) };
    return { w: even((s * 16) / 9), h: s };
  }
  const s = resolution === "720p" ? 720 : resolution === "2k" ? 1440 : resolution === "4k" ? 2160 : 1080;
  if (aspect === "9:16") return { w: s, h: even((s * 16) / 9) };
  if (aspect === "1:1") return { w: s, h: s };
  if (aspect === "4:5") return { w: s, h: even((s * 5) / 4) };
  if (aspect === "original" && orig) {
    const ratio = orig.w / Math.max(1, orig.h);
    return orig.w >= orig.h ? { w: even(s * ratio), h: s } : { w: s, h: even(s / ratio) };
  }
  return { w: even((s * 16) / 9), h: s };
}

function estimateSizeLabel(
  dur: number,
  project: StudioProject,
  opts: StudioExportOptions,
  origClip: StudioClip | null,
  targetDims: { w: number; h: number },
  targetFps: number,
  kind: ExportKind,
  audioFmt: AudioFormat
): string {
  const d = Math.max(0.5, dur);
  if (kind === "audio") {
    if (audioFmt === "wav") {
      const sr = opts.audioSampleRate || origClip?.sourceSampleRate || 48000;
      return `~${((d * sr * 2 * 3) / (1024 * 1024)).toFixed(1)} MB`;
    }
    if (audioFmt === "flac") return `~${((d * 900) / 8 / 1024).toFixed(1)} MB`;
    const kbps = opts.audioExportBitrateKbps ?? 256;
    return `~${((d * kbps) / 8 / 1024).toFixed(1)} MB`;
  }
  if (kind === "gif") {
    const gd = Math.min(20, d);
    const fps = opts.gifFps ?? 15;
    const width = opts.gifWidth ?? 540;
    const hq = opts.gifQuality !== "standard" ? 1.28 : 0.9;
    const scale = (width / 540) ** 1.65;
    return `~${Math.max(0.3, Math.min(80, gd * (fps / 12) * scale * hq * 0.72)).toFixed(1)} MB`;
  }
  if (project.quality === "whatsapp") {
    const capMb = opts.maxSizeMb && opts.maxSizeMb >= 2 ? opts.maxSizeMb : 16;
    const targetMb = Math.max(1.8, capMb * 0.9);
    const maxV = capMb > 25 ? 8000 : 4500;
    const aKbpsCap = d > 420 ? 64 : d > 240 || capMb <= 10.5 ? 96 : 128;
    const vKbpsCap = Math.max(180, Math.min(maxV, (targetMb * 8 * 1024) / Math.max(1, d) - aKbpsCap));
    const est = (d * (vKbpsCap + aKbpsCap)) / 8 / 1024;
    return est > capMb * 0.98 ? `~${est.toFixed(1)} MB (excede ${capMb} MB)` : `~${est.toFixed(1)} MB (límite ${capMb} MB)`;
  }
  const pixels = targetDims.w * targetDims.h;
  const pxFactor = pixels / (1920 * 1080);
  const fpsFactor = Math.max(0.75, Math.min(2.2, targetFps / 30));
  const codecEff =
    opts.codec === "prores" ? 11.5
    : opts.codec === "av1" ? 0.62
    : opts.codec === "hevc" ? 0.72
    : 1.0;

  let vKbps: number;
  if (opts.codec === "copy" && origClip?.sourceVideoBitrateKbps) {
    vKbps = origClip.sourceVideoBitrateKbps;
  } else if (opts.videoBitrateKbps && opts.videoBitrateKbps >= 200) {
    vKbps = opts.videoBitrateKbps;
  } else if ((project.quality === "original" || project.quality === "higher") && origClip?.sourceVideoBitrateKbps) {
    const mult = project.quality === "higher" ? 1.38 : 1.08;
    const floor = (project.quality === "higher" ? 12000 : 6500) * pxFactor * fpsFactor * codecEff;
    vKbps = Math.max(origClip.sourceVideoBitrateKbps * mult * codecEff, floor);
  } else {
    const baseKbps =
      project.quality === "master" ? 22000
      : project.quality === "higher" ? 14000
      : project.quality === "high" || project.quality === "original" ? 9500
      : project.quality === "compact" ? 2400
      : 4800;
    vKbps = baseKbps * pxFactor * fpsFactor * codecEff;
  }
  const aKbps =
    opts.codec === "prores" ? 2304
    : opts.audioCodec === "flac" ? 900
    : opts.audioBitrateKbps || 256;
  const mb = (d * (vKbps + aKbps)) / 8 / 1024;
  return mb >= 1024 ? `~${(mb / 1024).toFixed(2)} GB` : `~${mb.toFixed(1)} MB`;
}

export function StudioExportModal(p: StudioExportModalProps) {
  const [kind, setKind] = useState<ExportKind>("video");
  const [audioFmt, setAudioFmt] = useState<AudioFormat>("m4a");
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [batchAspects, setBatchAspects] = useState<StudioProject["aspect"][]>(["9:16", "16:9"]);
  const [batchThumb, setBatchThumb] = useState(true);
  const [batchSrt, setBatchSrt] = useState(true);
  const [encInfo, setEncInfo] = useState<ExportEncoderInfo | null>(null);
  const titleId = useId();

  const opts: StudioExportOptions = useMemo(
    () => ({ ...DEFAULT_EXPORT_OPTIONS, ...(p.project.exportOptions ?? {}) }),
    [p.project.exportOptions]
  );

  const updateOpts = (patch: Partial<StudioExportOptions>) => {
    p.onUpdateProject({ exportOptions: { ...opts, ...patch } });
  };

  useEffect(() => {
    if (!p.open || (kind !== "video" && kind !== "batch")) return;
    let active = true;
    api.getExportEncoderInfo().then((info) => {
      if (active) setEncInfo(info);
    }).catch(() => {});
    return () => { active = false; };
  }, [p.open, kind]);

  const baseClip = useMemo(() => {
    const hidden = new Set(p.project.tracks.filter((t) => t.hidden).map((t) => t.id));
    const rIn = p.project.rangeIn ?? 0;
    const rOut = p.project.rangeOut ?? p.totalDur;
    const vis = p.project.clips.filter(
      (c) => (c.kind === "video" || c.kind === "image") && !hidden.has(c.trackId)
    );
    return (
      vis.find((c) => c.trackId === "v1" && c.timelineStart + c.duration > rIn && c.timelineStart < rOut) ??
      vis.find((c) => c.trackId === "v1") ??
      vis[0] ??
      null
    );
  }, [p.project.clips, p.project.tracks, p.project.rangeIn, p.project.rangeOut, p.totalDur]);

  const origDims = useMemo(() => (baseClip ? effectiveClipDims(baseClip) : null), [baseClip]);
  const origFps = baseClip?.sourceFps && baseClip.sourceFps >= 12 ? baseClip.sourceFps : null;
  const origBitrateMbps = baseClip?.sourceVideoBitrateKbps ? baseClip.sourceVideoBitrateKbps / 1000 : null;
  const srcIs10Bit = Boolean(baseClip?.sourcePixFmt && /10(le|be)|p010/.test(baseClip.sourcePixFmt));

  const targetDims = useMemo(
    () => computeTargetDims(p.project.aspect, p.project.resolution, origDims),
    [p.project.aspect, p.project.resolution, origDims]
  );
  const targetFps = p.project.fpsMode === "original" && origFps ? origFps : p.project.fps || 30;
  const isUpscaling = Boolean(origDims && (targetDims.w > origDims.w + 16 || targetDims.h > origDims.h + 16));
  const isDownscaling = Boolean(origDims && (targetDims.w < origDims.w - 16 || targetDims.h < origDims.h - 16));

  const activeDur = useMemo(
    () => getActiveExportDuration(p.project.clips, p.project.tracks),
    [p.project.clips, p.project.tracks]
  );
  const rIn = p.project.rangeIn ?? 0;
  const rOut = p.project.rangeOut ?? activeDur;
  const hasRange =
    (p.project.rangeIn !== null && p.project.rangeIn !== undefined) ||
    (p.project.rangeOut !== null && p.project.rangeOut !== undefined);
  const invalidRange = hasRange && (rOut <= rIn + 0.1 || rIn >= activeDur - 0.1);
  const exportDur = hasRange ? Math.max(0.2, Math.min(activeDur, rOut) - Math.max(0, rIn)) : activeDur;

  const canGif = p.canExportGif ?? p.canExportMedia;
  const canAudio = p.canExportAudio ?? p.canExportMedia;
  const effThumb = batchThumb && p.hasVideo;
  const effSrt = batchSrt && p.hasSubs;
  const batchQueueCount = batchAspects.length + (effThumb ? 1 : 0) + (effSrt ? 1 : 0);

  const toggleBatchAspect = (a: StudioProject["aspect"]) => {
    setBatchAspects((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));
  };

  const applyOriginalPreset = () => {
    p.onUpdateProject({
      aspect: "original",
      resolution: "original",
      fpsMode: "original",
      fps: origFps ? Number(origFps.toFixed(3)) : p.project.fps,
      quality: "original",
      exportOptions: {
        ...opts,
        codec: "h264",
        container: "mp4",
        bitDepth: 8,
        audioCodec: "aac",
        videoBitrateKbps: null,
        maxSizeMb: null,
        matchSourceColor: true,
        audioBitrateKbps:
          (baseClip?.sourceAudioBitrateKbps ?? 0) >= 280 ? 320
          : (baseClip?.sourceAudioBitrateKbps ?? 0) >= 220 ? 256
          : 192,
      },
    });
  };

  const applyBetterPreset = () => {
    const canHevc = encInfo?.codecs.includes("hevc") ?? true;
    p.onUpdateProject({
      aspect: "original",
      resolution: "original",
      fpsMode: "original",
      fps: origFps ? Number(origFps.toFixed(3)) : p.project.fps,
      quality: "higher",
      exportOptions: {
        ...opts,
        codec: canHevc ? "hevc" : "h264",
        container: "mp4",
        bitDepth: canHevc ? 10 : 8,
        audioCodec: "aac",
        audioBitrateKbps: 320,
        upscaleSharpen: true,
        matchSourceColor: true,
        videoBitrateKbps: null,
      },
    });
  };

  const runExport = () => {
    if (invalidRange) return;
    // Note: modal is closed by EditorStudioWindow only after asset validation passes
    if (kind === "video") p.onExportMp4();
    else if (kind === "batch") p.onExportBatch({ aspects: batchAspects, includeThumbnail: effThumb, includeSrt: effSrt });
    else if (kind === "gif") p.onExportGif();
    else p.onExportAudio(audioFmt);
  };

  const hasChapters = (p.project.chapters?.length ?? 0) > 0;
  const effectiveExtLabel = opts.codec === "prores" ? "MOV" : opts.container.toUpperCase();
  const availableCodecs = encInfo?.codecs ?? ["h264", "hevc", "av1", "prores", "copy"];

  return (
    <Dialog
      open={p.open}
      onClose={p.onClose}
      labelledBy={titleId}
      panelClassName="w-full min-w-0 max-w-[520px] max-h-[90dvh] flex flex-col rounded-t-[18px] sm:rounded-[14px] border border-[var(--studio-border-strong)] bg-[var(--studio-panel)] text-[var(--studio-text)] shadow-[var(--shadow-float)] overflow-hidden"
    >
      <div className="px-4 sm:px-5 py-3.5 border-b border-[var(--studio-border)] flex items-center justify-between gap-2 shrink-0 min-w-0">
        <div className="min-w-0 flex-1">
          <h2 id={titleId} className="text-[15px] font-semibold tracking-[-0.015em]">
            Exportar proyecto
          </h2>
          <p className="font-mono text-[11.5px] text-[var(--studio-text-secondary)] mt-0.5 truncate max-w-full">
            {p.project.name || "Proyecto sin título"} · {formatTimecode(exportDur)}
            {(kind === "video" || kind === "batch") && ` · ${targetDims.w}×${targetDims.h} · ${formatFps(targetFps)} fps`}
          </p>
        </div>
        <button
          type="button"
          onClick={p.onClose}
          aria-label="Cerrar ventana de exportación"
          className="w-7 h-7 rounded-[6px] flex items-center justify-center text-[var(--studio-text-secondary)] hover:text-[var(--studio-text)] hover:bg-[var(--studio-hover)] cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="p-4 sm:p-5 flex flex-col gap-3.5 overflow-y-auto studio-scroll">
        {(p.missingCount ?? 0) > 0 && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-[9px] border border-rose-500/40 bg-rose-500/12 px-3 py-2 text-[11.5px] text-rose-100"
          >
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
            <span>
              Hay <strong>{p.missingCount}</strong> clip(s) sin archivo disponible. Reconéctalos o elimínalos antes de exportar para evitar errores.
            </span>
          </div>
        )}
        {(p.localOnlyCount ?? 0) > 0 && (p.missingCount ?? 0) === 0 && (
          <div
            role="status"
            className="flex items-start gap-2 rounded-[9px] border border-sky-400/35 bg-sky-500/12 px-3 py-2 text-[11.5px] text-sky-100"
          >
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-300" />
            <span>
              Hay <strong>{p.localOnlyCount}</strong> clip(s) guardados solo en este dispositivo. Se subirán automáticamente al exportar.
            </span>
          </div>
        )}
        <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Formato de exportación">
          {FORMAT_CARDS.map((f) => {
            const Icon = f.icon;
            const disabled = (f.id === "gif" && !canGif) || (f.id === "audio" && !canAudio);
            const active = kind === f.id;
            return (
              <button
                key={f.id}
                type="button"
                role="radio"
                aria-checked={active}
                disabled={disabled}
                onClick={() => setKind(f.id)}
                className="p-2.5 rounded-[9px] border text-left flex items-center gap-2.5 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed transition-colors"
                style={
                  active
                    ? { background: "var(--accent-soft)", borderColor: "var(--accent)", color: "var(--studio-text)" }
                    : { background: "var(--studio-elevated)", borderColor: "var(--studio-border)", color: "var(--studio-text-secondary)" }
                }
              >
                <Icon className="w-4 h-4 shrink-0" style={{ color: active ? "var(--accent)" : "var(--studio-text-muted)" }} />
                <div className="min-w-0">
                  <div className="text-[12.5px] font-medium text-[var(--studio-text)]">{f.label}</div>
                  <div className="text-[11px] text-[var(--studio-text-muted)] truncate">{f.desc}</div>
                </div>
              </button>
            );
          })}
        </div>

        {kind === "batch" && baseClip && origDims && (
          <div className="px-3 py-2.5 rounded-[9px] border border-[var(--studio-border)] bg-[var(--studio-elevated)] flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-[10.5px] font-semibold uppercase tracking-[0.04em] text-[var(--studio-text-muted)]">
                Original detectado
              </div>
              <div className="font-mono text-[11px] text-[var(--studio-text)] mt-0.5 truncate">
                {origDims.w}×{origDims.h}
                {origFps ? ` · ${formatFps(origFps)} fps` : ""}
                {origBitrateMbps ? ` · ${origBitrateMbps.toFixed(1)} Mbps` : ""}
                {baseClip.sourceVideoCodec ? ` · ${baseClip.sourceVideoCodec.toUpperCase()}` : ""}
                {srcIs10Bit ? " 10b" : ""}
                {baseClip.sourceColorSpace ? ` · ${baseClip.sourceColorSpace.toUpperCase()}` : ""}
              </div>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={applyOriginalPreset}
                title="Igualar exactamente resolución, FPS, calidad y color del video original"
                className="px-2 py-1 rounded-[6px] border border-[var(--studio-border-strong)] bg-[var(--studio-panel)] hover:bg-[var(--studio-hover)] text-[11px] font-medium text-[var(--studio-text)] flex items-center gap-1 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" /> Original
              </button>
              <button
                type="button"
                onClick={applyBetterPreset}
                title="Exportar con calidad superior al original (más bitrate, 10-bit si está disponible y audio 320 kbps)"
                className="px-2 py-1 rounded-[6px] border border-[var(--accent)] bg-[var(--accent-soft)] hover:brightness-110 text-[11px] font-medium text-[var(--studio-text)] flex items-center gap-1 cursor-pointer"
              >
                <Sparkles className="w-3 h-3 text-[var(--accent-text)]" /> Mejorar+
              </button>
            </div>
          </div>
        )}

        {kind === "video" && (() => {
          const isOrigCard =
            p.project.aspect === "original" &&
            p.project.resolution === "original" &&
            p.project.fpsMode === "original" &&
            p.project.quality === "original";
          const isReelsCard =
            p.project.aspect === "9:16" &&
            p.project.resolution === "1080p" &&
            p.project.fps === 30 &&
            p.project.quality === "balanced";
          const isShareCard = p.project.quality === "whatsapp";
          const shareCapMb = Math.round(opts.maxSizeMb ?? 16);

          const applySharePreset = (capMb: 10 | 16 | 20) =>
            p.onUpdateProject({
              quality: "whatsapp",
              resolution: "720p",
              fpsMode: "custom",
              fps: 30,
              exportOptions: {
                ...opts,
                codec: "h264",
                bitDepth: 8,
                container: "mp4",
                audioCodec: "aac",
                maxSizeMb: capMb,
              },
            });

          const primaryCards: {
            id: "orig" | "reels" | "share";
            title: string;
            desc: string;
            spec: string;
            active: boolean;
            icon: typeof RotateCcw;
            onClick: () => void;
          }[] = [
            {
              id: "orig",
              title: "Igual al original",
              desc: "Sin perder nitidez",
              spec: origDims
                ? `${origDims.w}×${origDims.h}${origFps ? ` · ${formatFps(origFps)} fps` : ""}`
                : "Automático",
              active: isOrigCard,
              icon: RotateCcw,
              onClick: applyOriginalPreset,
            },
            {
              id: "reels",
              title: "Para redes (9:16)",
              desc: "TikTok, Reels y Shorts",
              spec: "1080×1920 · 30 fps",
              active: isReelsCard,
              icon: Smartphone,
              onClick: () =>
                p.onUpdateProject({
                  aspect: "9:16",
                  resolution: "1080p",
                  fpsMode: "custom",
                  fps: 30,
                  quality: "balanced",
                  exportOptions: {
                    ...opts,
                    codec: opts.codec === "copy" ? "h264" : opts.codec,
                    maxSizeMb: null,
                  },
                }),
            },
            {
              id: "share",
              title: "Entregar / WhatsApp",
              desc: "Ligero para enviar",
              spec: `720p · máx. ${shareCapMb} MB`,
              active: isShareCard,
              icon: Send,
              onClick: () => applySharePreset(isShareCard ? (shareCapMb === 10 || shareCapMb === 20 ? shareCapMb : 16) : 16),
            },
          ];

          return (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2" role="radiogroup" aria-label="Destino de exportación">
                {primaryCards.map((card) => {
                  const Icon = card.icon;
                  return (
                    <button
                      key={card.id}
                      type="button"
                      role="radio"
                      aria-checked={card.active}
                      onClick={card.onClick}
                      className="p-3 rounded-[10px] border text-left flex sm:flex-col items-center sm:items-start gap-2.5 sm:gap-2 cursor-pointer transition-colors"
                      style={
                        card.active
                          ? {
                              background: "var(--accent-soft)",
                              borderColor: "var(--accent)",
                              color: "var(--studio-text)",
                            }
                          : {
                              background: "var(--studio-elevated)",
                              borderColor: "var(--studio-border)",
                              color: "var(--studio-text-secondary)",
                            }
                      }
                    >
                      <span
                        className="w-7 h-7 rounded-[7px] flex items-center justify-center shrink-0 border"
                        style={
                          card.active
                            ? { background: "var(--accent)", borderColor: "var(--accent)", color: "#fff" }
                            : { background: "var(--studio-panel)", borderColor: "var(--studio-border-strong)", color: "var(--studio-text-secondary)" }
                        }
                      >
                        <Icon className="w-3.5 h-3.5" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="text-[12.5px] font-semibold text-[var(--studio-text)] leading-snug">
                          {card.title}
                        </div>
                        <div className="text-[11px] text-[var(--studio-text-secondary)] leading-snug mt-0.5">
                          {card.desc}
                        </div>
                        <div className="font-mono text-[10.5px] text-[var(--studio-text-muted)] mt-1 tabular">
                          {card.spec}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>

              {isShareCard && (
                <div className="flex items-center gap-1.5" role="radiogroup" aria-label="Límite de peso">
                  {([
                    { mb: 10 as const, label: "Discord 10 MB" },
                    { mb: 16 as const, label: "WhatsApp 16 MB" },
                    { mb: 20 as const, label: "Correo / Aula 20 MB" },
                  ]).map((cap) => {
                    const active = shareCapMb === cap.mb;
                    return (
                      <button
                        key={cap.mb}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        onClick={() => applySharePreset(cap.mb)}
                        className={`flex-1 px-2 py-1.5 rounded-[7px] border text-[11px] font-medium cursor-pointer transition-colors ${
                          active
                            ? "bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--studio-text)]"
                            : "bg-[var(--studio-elevated)] hover:bg-[var(--studio-hover)] border-[var(--studio-border)] text-[var(--studio-text-secondary)]"
                        }`}
                      >
                        {cap.label}
                      </button>
                    );
                  })}
                </div>
              )}

              {isUpscaling && (
                <div className="px-2.5 py-1.5 rounded-[7px] border border-[var(--accent-border)] bg-[var(--accent-soft)] text-[11px] text-[var(--studio-text)] flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-[var(--accent-text)] shrink-0" />
                  <span>Escalando de {origDims!.w}×{origDims!.h} → {targetDims.w}×{targetDims.h} con filtro Lanczos{opts.upscaleSharpen ? " + nitidez" : ""}.</span>
                </div>
              )}
              {isDownscaling && p.project.quality !== "whatsapp" && (
                <div className="px-2.5 py-1.5 rounded-[7px] border border-amber-500/30 bg-amber-500/10 text-[11px] text-amber-200 flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  <span>Reduciendo resolución respecto al original ({origDims!.w}×{origDims!.h}). Elige «Igual al original» para conservarla intacta.</span>
                </div>
              )}

              {(() => {
                const hiddenIds = new Set(p.project.tracks.filter((t) => t.hidden).map((t) => t.id));
                const lastVisualEnd = p.project.clips
                  .filter((c) => (c.kind === "video" || c.kind === "image") && !hiddenIds.has(c.trackId))
                  .reduce((m, c) => Math.max(m, c.timelineStart + c.duration), 0);
                const checks: { id: string; text: string; action: string; onFix: () => void }[] = [];
                if (lastVisualEnd > 0.5 && !hasRange && lastVisualEnd < activeDur - 1.5) {
                  checks.push({
                    id: "black-tail",
                    text: `Hay ${(activeDur - lastVisualEnd).toFixed(1)} s de audio/espacio negro al final del video.`,
                    action: "Recortar",
                    onFix: () => p.onUpdateProject({ rangeIn: 0, rangeOut: Number(lastVisualEnd.toFixed(2)) }),
                  });
                }
                if (origDims && origDims.h > origDims.w && p.project.aspect === "16:9") {
                  checks.push({
                    id: "portrait-in-wide",
                    text: "Tu video es vertical pero el formato está en horizontal (16:9).",
                    action: "Pasar a 9:16",
                    onFix: () => p.onUpdateProject({ aspect: "9:16" }),
                  });
                }
                if (p.project.aspect === "9:16" && p.hasSubs && p.project.subtitleStyle.position === "bottom") {
                  checks.push({
                    id: "subs-bottom-916",
                    text: "En TikTok/Reels los subtítulos abajo pueden taparse con la descripción.",
                    action: "Subir al centro",
                    onFix: () =>
                      p.onUpdateProject({
                        subtitleStyle: { ...p.project.subtitleStyle, position: "center" },
                      }),
                  });
                }
                if (baseClip && baseClip.hasEmbeddedAudio && !baseClip.muted && baseClip.volume < 0.65 && !p.project.normalizeLufs) {
                  checks.push({
                    id: "low-audio",
                    text: "El volumen del video principal está bajo.",
                    action: "Nivelar audio",
                    onFix: () => p.onUpdateProject({ normalizeLufs: true }),
                  });
                }
                if (checks.length === 0) return null;
                return (
                  <div className="p-2.5 rounded-[8px] border border-[var(--accent-border)] bg-[var(--accent-soft)]/55 flex flex-col gap-1.5 text-[11px]">
                    <span className="font-semibold text-[var(--studio-text)] flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5 text-[var(--accent-text)]" /> Chequeo rápido antes de exportar
                    </span>
                    {checks.map((ck) => (
                      <div key={ck.id} className="flex items-center justify-between gap-2 text-[var(--studio-text-secondary)]">
                        <span className="min-w-0 leading-snug">{ck.text}</span>
                        <button
                          type="button"
                          onClick={ck.onFix}
                          className="px-2 py-0.5 rounded-[6px] border border-[var(--accent)]/60 bg-[var(--studio-elevated)] hover:bg-[var(--accent-soft)] text-[var(--studio-text)] font-medium whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          {ck.action}
                        </button>
                      </div>
                    ))}
                  </div>
                );
              })()}

              <button
                type="button"
                aria-expanded={showAdvanced}
                onClick={() => setShowAdvanced((v) => !v)}
                className="flex items-center justify-between px-3 py-2 rounded-[8px] border border-[var(--studio-border)] bg-[var(--studio-elevated)] hover:bg-[var(--studio-hover)] text-[11.5px] font-medium text-[var(--studio-text-secondary)] hover:text-[var(--studio-text)] cursor-pointer transition-colors"
              >
                <span>Ajustes avanzados (resolución, FPS, calidad, codec)</span>
                {showAdvanced ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              </button>

              {showAdvanced && (
                <div className="p-3 rounded-[9px] border border-[var(--studio-border)] bg-[var(--studio-elevated)] flex flex-col gap-3 text-[11.5px]">
                  <div className="flex flex-wrap items-center justify-between gap-1.5 pb-2 border-b border-[var(--studio-border)]">
                    <span className="text-[11px] text-[var(--studio-text-secondary)]">Más ajustes:</span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={applyBetterPreset}
                        className={`px-2 py-1 rounded-[6px] border text-[11px] flex items-center gap-1 cursor-pointer ${
                          p.project.quality === "higher" && p.project.resolution === "original" && p.project.aspect === "original"
                            ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--studio-text)] font-medium"
                            : "border-[var(--studio-border-strong)] bg-[var(--studio-panel)] hover:bg-[var(--studio-hover)] text-[var(--studio-text)]"
                        }`}
                      >
                        <Sparkles className="w-3 h-3 text-[var(--accent-text)]" /> Mejorar+
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          p.onUpdateProject({
                            aspect: "original",
                            resolution: "original",
                            fpsMode: "original",
                            quality: "master",
                            exportOptions: {
                              ...opts,
                              codec: opts.codec === "copy" ? "h264" : opts.codec,
                              videoBitrateKbps: null,
                              audioBitrateKbps: 320,
                            },
                          })
                        }
                        className={`px-2 py-1 rounded-[6px] border text-[11px] cursor-pointer ${
                          p.project.quality === "master"
                            ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--studio-text)] font-medium"
                            : "border-[var(--studio-border-strong)] bg-[var(--studio-panel)] hover:bg-[var(--studio-hover)] text-[var(--studio-text)]"
                        }`}
                      >
                        Master
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          p.onUpdateProject({ aspect: "16:9", resolution: "4k", fpsMode: "custom", fps: 60, quality: "high" })
                        }
                        className={`px-2 py-1 rounded-[6px] border text-[11px] cursor-pointer ${
                          p.project.aspect === "16:9" && p.project.resolution === "4k" && p.project.fps === 60 && p.project.quality === "high"
                            ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--studio-text)] font-medium"
                            : "border-[var(--studio-border-strong)] bg-[var(--studio-panel)] hover:bg-[var(--studio-hover)] text-[var(--studio-text)]"
                        }`}
                      >
                        YouTube 4K
                      </button>
                    </div>
                  </div>

                  {baseClip && origDims && (
                    <div className="font-mono text-[10.5px] text-[var(--studio-text-muted)] truncate">
                      Archivo original: {origDims.w}×{origDims.h}
                      {origFps ? ` · ${formatFps(origFps)} fps` : ""}
                      {origBitrateMbps ? ` · ${origBitrateMbps.toFixed(1)} Mbps` : ""}
                      {baseClip.sourceVideoCodec ? ` · ${baseClip.sourceVideoCodec.toUpperCase()}` : ""}
                      {srcIs10Bit ? " 10b" : ""}
                      {baseClip.sourceColorSpace ? ` · ${baseClip.sourceColorSpace.toUpperCase()}` : ""}
                    </div>
                  )}

                  <div className="grid grid-cols-3 gap-2">
                    <label className="flex flex-col gap-1 text-[var(--studio-text-secondary)]">
                      Resolución
                      <select
                        value={p.project.resolution}
                        onChange={(e) => p.onUpdateProject({ resolution: e.target.value as StudioProject["resolution"] })}
                        className="px-2 py-1.5 rounded-[7px] bg-[var(--studio-panel)] border border-[var(--studio-border-strong)] text-[var(--studio-text)] cursor-pointer"
                      >
                        <option value="original">
                          Original{origDims ? ` (${origDims.h}p)` : ""}
                        </option>
                        <option value="720p">720p HD</option>
                        <option value="1080p">1080p FHD</option>
                        <option value="2k">2K QHD</option>
                        <option value="4k">4K UHD</option>
                      </select>
                    </label>
                    <label className="flex flex-col gap-1 text-[var(--studio-text-secondary)]">
                      FPS
                      <select
                        value={p.project.fpsMode === "original" ? "original" : String(Math.round(p.project.fps))}
                        onChange={(e) => {
                          if (e.target.value === "original") {
                            p.onUpdateProject({ fpsMode: "original", fps: origFps ? Number(origFps.toFixed(3)) : p.project.fps });
                          } else {
                            p.onUpdateProject({ fpsMode: "custom", fps: Number(e.target.value) });
                          }
                        }}
                        className="px-2 py-1.5 rounded-[7px] bg-[var(--studio-panel)] border border-[var(--studio-border-strong)] text-[var(--studio-text)] cursor-pointer"
                      >
                        <option value="original">
                          Original{origFps ? ` (${formatFps(origFps)})` : ""}
                        </option>
                        {[24, 25, 30, 50, 60, 120].map((v) => (
                          <option key={v} value={String(v)}>{v} fps</option>
                        ))}
                      </select>
                    </label>
                    <label className="flex flex-col gap-1 text-[var(--studio-text-secondary)]">
                      Calidad
                      <select
                        value={p.project.quality}
                        onChange={(e) => p.onUpdateProject({ quality: e.target.value as StudioProject["quality"] })}
                        className="px-2 py-1.5 rounded-[7px] bg-[var(--studio-panel)] border border-[var(--studio-border-strong)] text-[var(--studio-text)] cursor-pointer"
                      >
                        <option value="original">Original</option>
                        <option value="higher">Superior al orig.</option>
                        <option value="master">Master (máxima)</option>
                        <option value="high">Alta</option>
                        <option value="balanced">Estándar</option>
                        <option value="compact">Ligera</option>
                        <option value="whatsapp">Límite de peso</option>
                      </select>
                    </label>
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    <label className="flex flex-col gap-1 text-[var(--studio-text-secondary)]">
                      Codec video
                      <select
                        value={p.project.quality === "whatsapp" ? "h264" : opts.codec}
                        disabled={p.project.quality === "whatsapp"}
                        onChange={(e) => {
                          const c = e.target.value as StudioExportOptions["codec"];
                          updateOpts({
                            codec: c,
                            container: c === "prores" ? "mov" : opts.container === "mov" ? "mp4" : opts.container,
                            bitDepth: c === "h264" || c === "copy" ? 8 : opts.bitDepth,
                          });
                        }}
                        className="px-2 py-1.5 rounded-[7px] bg-[var(--studio-panel)] border border-[var(--studio-border-strong)] text-[var(--studio-text)] cursor-pointer disabled:opacity-50"
                      >
                        <option value="h264">H.264 (Universal)</option>
                        {availableCodecs.includes("hevc") && <option value="hevc">H.265 / HEVC</option>}
                        {availableCodecs.includes("av1") && <option value="av1">AV1 (Eficiente)</option>}
                        {availableCodecs.includes("prores") && <option value="prores">ProRes HQ (Edición)</option>}
                        {!availableCodecs.includes(opts.codec) && opts.codec !== "h264" && opts.codec !== "copy" && (
                          <option value={opts.codec} disabled>
                            {opts.codec.toUpperCase()} (no disponible aquí)
                          </option>
                        )}
                        <option value="copy">Copia directa</option>
                      </select>
                    </label>
                    <label className="flex flex-col gap-1 text-[var(--studio-text-secondary)]">
                      Contenedor
                      <select
                        value={opts.codec === "prores" ? "mov" : opts.container}
                        disabled={opts.codec === "prores"}
                        onChange={(e) => {
                          const nextContainer = e.target.value as StudioExportOptions["container"];
                          updateOpts({
                            container: nextContainer,
                            audioCodec:
                              nextContainer === "mov" && (opts.audioCodec === "opus" || opts.audioCodec === "flac")
                                ? "aac"
                                : opts.audioCodec,
                          });
                        }}
                        className="px-2 py-1.5 rounded-[7px] bg-[var(--studio-panel)] border border-[var(--studio-border-strong)] text-[var(--studio-text)] cursor-pointer disabled:opacity-50"
                      >
                        <option value="mp4">.MP4</option>
                        <option value="mkv">.MKV</option>
                        <option value="mov">.MOV</option>
                      </select>
                    </label>
                    <label className="flex flex-col gap-1 text-[var(--studio-text-secondary)]">
                      Color (bits)
                      <select
                        value={p.project.quality === "whatsapp" ? "8" : opts.codec === "prores" ? "10" : String(opts.bitDepth)}
                        disabled={p.project.quality === "whatsapp" || (opts.codec !== "hevc" && opts.codec !== "av1")}
                        onChange={(e) => updateOpts({ bitDepth: Number(e.target.value) as 8 | 10 })}
                        className="px-2 py-1.5 rounded-[7px] bg-[var(--studio-panel)] border border-[var(--studio-border-strong)] text-[var(--studio-text)] cursor-pointer disabled:opacity-50"
                      >
                        <option value="8">8-bit</option>
                        <option value="10">10-bit (sin banding)</option>
                      </select>
                    </label>
                  </div>

                  {opts.codec === "copy" && (
                    <p className="text-[10.5px] text-[var(--studio-text-muted)] -mt-1">
                      Copia exacta bit a bit en segundos si no hay filtros, subtítulos, recortes ni cambios de resolución. Si hay efectos activos, re-codifica automáticamente en calidad Master.
                    </p>
                  )}

                  <div className="grid grid-cols-3 gap-2">
                    <label className="flex flex-col gap-1 text-[var(--studio-text-secondary)]">
                      Audio codec
                      <select
                        value={
                          opts.codec === "prores"
                            ? "pcm"
                            : opts.container === "mov" && (opts.audioCodec === "opus" || opts.audioCodec === "flac")
                            ? "aac"
                            : opts.audioCodec
                        }
                        disabled={opts.codec === "prores"}
                        onChange={(e) => updateOpts({ audioCodec: e.target.value as StudioExportOptions["audioCodec"] })}
                        className="px-2 py-1.5 rounded-[7px] bg-[var(--studio-panel)] border border-[var(--studio-border-strong)] text-[var(--studio-text)] cursor-pointer disabled:opacity-50"
                      >
                        {opts.codec === "prores" ? (
                          <option value="pcm">PCM 24-bit (sin pérdida)</option>
                        ) : (
                          <>
                            <option value="aac">AAC</option>
                            <option value="opus" disabled={opts.container === "mov"}>
                              Opus{opts.container === "mov" ? " (no disp. en .MOV)" : ""}
                            </option>
                            <option value="flac" disabled={opts.container === "mov" || p.project.quality === "whatsapp"}>
                              FLAC (sin pérdida){opts.container === "mov" ? " (no disp. en .MOV)" : ""}
                            </option>
                          </>
                        )}
                      </select>
                    </label>
                    <label className="flex flex-col gap-1 text-[var(--studio-text-secondary)]">
                      Bitrate audio
                      <select
                        value={opts.audioBitrateKbps}
                        disabled={opts.audioCodec === "flac" || opts.codec === "prores" || p.project.quality === "whatsapp"}
                        onChange={(e) => updateOpts({ audioBitrateKbps: Number(e.target.value) as StudioExportOptions["audioBitrateKbps"] })}
                        className="px-2 py-1.5 rounded-[7px] bg-[var(--studio-panel)] border border-[var(--studio-border-strong)] text-[var(--studio-text)] cursor-pointer disabled:opacity-50"
                      >
                        <option value={128}>128 kbps</option>
                        <option value={192}>192 kbps</option>
                        <option value={256}>256 kbps</option>
                        <option value={320}>320 kbps</option>
                      </select>
                    </label>
                    <label className="flex flex-col gap-1 text-[var(--studio-text-secondary)]">
                      Frecuencia
                      <select
                        value={
                          opts.codec !== "prores" && opts.audioCodec === "opus"
                            ? "48000"
                            : opts.audioSampleRate
                            ? String(opts.audioSampleRate)
                            : "original"
                        }
                        disabled={opts.codec !== "prores" && opts.audioCodec === "opus"}
                        onChange={(e) =>
                          updateOpts({
                            audioSampleRate:
                              e.target.value === "original" ? null : (Number(e.target.value) as 44100 | 48000 | 96000),
                          })
                        }
                        className="px-2 py-1.5 rounded-[7px] bg-[var(--studio-panel)] border border-[var(--studio-border-strong)] text-[var(--studio-text)] cursor-pointer"
                      >
                        <option value="original">
                          Original{baseClip?.sourceSampleRate ? ` (${(baseClip.sourceSampleRate / 1000).toFixed(1)}k)` : ""}
                        </option>
                        <option value="44100">44.1 kHz</option>
                        <option value="48000">48 kHz</option>
                        <option value="96000">96 kHz</option>
                      </select>
                    </label>
                  </div>

                  {opts.codec !== "prores" && opts.codec !== "copy" && p.project.quality !== "whatsapp" && (
                    <label className="flex flex-col gap-1 text-[var(--studio-text-secondary)]">
                      <span className="flex items-center justify-between">
                        <span>Bitrate de video manual (opcional, Mbps)</span>
                        <span className="font-mono text-[10.5px] text-[var(--studio-text-muted)]">
                          {origBitrateMbps ? `Original: ${origBitrateMbps.toFixed(1)} Mbps` : "Vacío = automático"}
                        </span>
                      </span>
                      <input
                        type="number"
                        min={0.5}
                        max={180}
                        step={0.5}
                        placeholder="Automático según calidad"
                        value={opts.videoBitrateKbps ? Number((opts.videoBitrateKbps / 1000).toFixed(1)) : ""}
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          if (!e.target.value) {
                            updateOpts({ videoBitrateKbps: null });
                          } else if (Number.isFinite(val)) {
                            const clampedMbps = Math.max(0.5, Math.min(180, val));
                            updateOpts({ videoBitrateKbps: Math.round(clampedMbps * 1000) });
                          }
                        }}
                        className="px-2.5 py-1.5 rounded-[7px] bg-[var(--studio-panel)] border border-[var(--studio-border-strong)] text-[var(--studio-text)] font-mono text-[11.5px]"
                      />
                    </label>
                  )}

                  <div className="flex flex-wrap gap-x-4 gap-y-1.5">
                    <label className="flex items-center gap-1.5 text-[11px] text-[var(--studio-text)] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={opts.matchSourceColor}
                        onChange={(e) => updateOpts({ matchSourceColor: e.target.checked })}
                      />
                      <span>Preservar color original</span>
                    </label>
                    <label className="flex items-center gap-1.5 text-[11px] text-[var(--studio-text)] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={opts.upscaleSharpen}
                        onChange={(e) => updateOpts({ upscaleSharpen: e.target.checked })}
                      />
                      <span>Nitidez al escalar</span>
                    </label>
                    <label className={`flex items-center gap-1.5 text-[11px] text-[var(--studio-text)] ${hasChapters ? "cursor-pointer" : "opacity-45 cursor-not-allowed"}`}>
                      <input
                        type="checkbox"
                        disabled={!hasChapters}
                        checked={hasChapters && opts.includeChapters}
                        onChange={(e) => updateOpts({ includeChapters: e.target.checked })}
                      />
                      <span>Incluir capítulos ({p.project.chapters?.length ?? 0})</span>
                    </label>
                  </div>

                  <div className="grid grid-cols-2 gap-2 pt-1 border-t border-[var(--studio-border)]">
                    <label className="flex flex-col gap-1 text-[var(--studio-text-secondary)]">
                      Nombre de archivo
                      <input
                        type="text"
                        placeholder={p.project.name || "Dory_Studio"}
                        value={opts.fileStem ?? ""}
                        onChange={(e) => updateOpts({ fileStem: e.target.value || null })}
                        className="px-2 py-1.5 rounded-[7px] bg-[var(--studio-panel)] border border-[var(--studio-border-strong)] text-[var(--studio-text)] text-[11px]"
                      />
                    </label>
                    <div className="flex flex-col gap-1 text-[var(--studio-text-secondary)]">
                      <span>Destino</span>
                      <div
                        title="El archivo se guarda en tu sesión del servidor DORY y se descarga automáticamente al finalizar."
                        className="px-2 py-1.5 rounded-[7px] bg-[var(--studio-panel)]/60 border border-[var(--studio-border)] text-[var(--studio-text-secondary)] text-[11px] flex items-center gap-1.5 truncate"
                      >
                        <FolderOpen className="w-3.5 h-3.5 shrink-0 text-[var(--studio-text-muted)]" />
                        <span className="truncate">Sesión DORY + descarga</span>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </>
          );
        })()}

        {kind === "gif" && (
          <div className="flex flex-col gap-2.5 text-[11.5px]">
            <div className="grid grid-cols-3 gap-2">
              <label className="flex flex-col gap-1 text-[var(--studio-text-secondary)]">
                FPS GIF
                <select
                  value={opts.gifFps ?? 15}
                  onChange={(e) => updateOpts({ gifFps: Number(e.target.value) as StudioExportOptions["gifFps"] })}
                  className="px-2 py-1.5 rounded-[7px] bg-[var(--studio-elevated)] border border-[var(--studio-border-strong)] text-[var(--studio-text)] cursor-pointer"
                >
                  {[10, 12, 15, 20, 24].map((v) => (
                    <option key={v} value={v}>{v} fps</option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-[var(--studio-text-secondary)]">
                Tamaño máx.
                <select
                  value={opts.gifWidth ?? 540}
                  onChange={(e) => updateOpts({ gifWidth: Number(e.target.value) as StudioExportOptions["gifWidth"] })}
                  className="px-2 py-1.5 rounded-[7px] bg-[var(--studio-elevated)] border border-[var(--studio-border-strong)] text-[var(--studio-text)] cursor-pointer"
                >
                  <option value={360}>360 px</option>
                  <option value={540}>540 px</option>
                  <option value={720}>720 px</option>
                  <option value={960}>960 px</option>
                </select>
              </label>
              <label className="flex flex-col gap-1 text-[var(--studio-text-secondary)]">
                Paleta
                <select
                  value={opts.gifQuality ?? "high"}
                  onChange={(e) => updateOpts({ gifQuality: e.target.value as "standard" | "high" })}
                  className="px-2 py-1.5 rounded-[7px] bg-[var(--studio-elevated)] border border-[var(--studio-border-strong)] text-[var(--studio-text)] cursor-pointer"
                >
                  <option value="standard">Estándar (128 col.)</option>
                  <option value="high">Alta (256 col.)</option>
                </select>
              </label>
            </div>
            {exportDur > 20 && (
              <div className="px-3 py-2 rounded-[8px] border border-amber-500/35 bg-amber-500/10 flex items-start gap-2 text-[11.5px] text-amber-200">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-400" />
                <span>El GIF exporta máximo 20 s. Marca Inicio y Fin si prefieres otro tramo.</span>
              </div>
            )}
          </div>
        )}

        {kind === "audio" && (
          <div className="flex flex-col gap-2.5 text-[11.5px]">
            <div className="grid grid-cols-4 gap-1.5">
              {([
                { id: "m4a", label: "M4A", desc: "AAC" },
                { id: "mp3", label: "MP3", desc: "Universal" },
                { id: "wav", label: "WAV", desc: "Sin pérdida" },
                { id: "flac", label: "FLAC", desc: "Master" },
              ] as const).map((af) => {
                const active = audioFmt === af.id;
                return (
                  <button
                    key={af.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setAudioFmt(af.id)}
                    className="py-2 px-2 rounded-[7px] border text-center cursor-pointer transition-colors"
                    style={
                      active
                        ? { background: "var(--accent-soft)", borderColor: "var(--accent)", color: "var(--studio-text)" }
                        : { background: "var(--studio-elevated)", borderColor: "var(--studio-border)", color: "var(--studio-text-secondary)" }
                    }
                  >
                    <div className="font-semibold text-[12px] text-[var(--studio-text)]">{af.label}</div>
                    <div className="text-[10px] text-[var(--studio-text-muted)]">{af.desc}</div>
                  </button>
                );
              })}
            </div>
            {(audioFmt === "mp3" || audioFmt === "m4a") && (
              <label className="flex flex-col gap-1 text-[var(--studio-text-secondary)]">
                Calidad / Bitrate
                <select
                  value={opts.audioExportBitrateKbps ?? 256}
                  onChange={(e) =>
                    updateOpts({ audioExportBitrateKbps: Number(e.target.value) as StudioExportOptions["audioExportBitrateKbps"] })
                  }
                  className="px-2 py-1.5 rounded-[7px] bg-[var(--studio-elevated)] border border-[var(--studio-border-strong)] text-[var(--studio-text)] cursor-pointer"
                >
                  <option value={128}>128 kbps (ligero)</option>
                  <option value={192}>192 kbps (estándar)</option>
                  <option value={256}>256 kbps (alta)</option>
                  <option value={320}>320 kbps (máxima)</option>
                </select>
              </label>
            )}
          </div>
        )}

        {kind === "video" && p.project.quality === "whatsapp" && exportDur > 360 && (
          <div className="px-3 py-2 rounded-[8px] border border-amber-500/35 bg-amber-500/10 flex items-start gap-2 text-[11.5px] text-amber-200">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-400" />
            <span>
              Más de 6 min reduce la nitidez para caber en {Math.round(opts.maxSizeMb ?? 16)} MB. Prueba a recortar el tramo o subir el límite de peso.
            </span>
          </div>
        )}

        {hasRange && (
          <div
            className="px-3 py-2 rounded-[8px] border flex items-center justify-between text-[12px]"
            style={
              invalidRange
                ? { background: "rgba(239, 68, 68, 0.1)", borderColor: "rgba(239, 68, 68, 0.4)" }
                : { background: "var(--accent-soft)", borderColor: "var(--accent-border)" }
            }
          >
            <span className="font-mono text-[var(--studio-text)]">
              {invalidRange
                ? `Rango inválido (${formatTimecode(rIn)} – ${formatTimecode(rOut)})`
                : `Rango activo: ${formatTimecode(rIn)} – ${formatTimecode(rOut)}`}
            </span>
            <button
              type="button"
              onClick={() => p.onUpdateProject({ rangeIn: null, rangeOut: null })}
              className="text-[var(--studio-text)] hover:underline underline-offset-2 cursor-pointer"
            >
              Exportar todo
            </button>
          </div>
        )}

        {kind === "batch" && (
          <div className="flex flex-col gap-2.5 text-[12px]">
            <div className="text-[11.5px] font-medium text-[var(--studio-text-secondary)]">
              Elige los archivos a crear (usará la calidad y codec actuales)
            </div>
            <div className="grid grid-cols-5 gap-1.5">
              {BATCH_ASPECT_OPTIONS.map((item) => {
                const checked = batchAspects.includes(item.id);
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={checked}
                    onClick={() => toggleBatchAspect(item.id)}
                    className="py-2 px-1 rounded-[7px] border text-[11px] font-medium cursor-pointer transition-colors"
                    style={
                      checked
                        ? { background: "var(--accent-soft)", borderColor: "var(--accent)", color: "var(--studio-text)" }
                        : { background: "var(--studio-elevated)", borderColor: "var(--studio-border)", color: "var(--studio-text-secondary)" }
                    }
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <label className={`flex items-center gap-2 px-2.5 py-2 rounded-[7px] border border-[var(--studio-border)] bg-[var(--studio-elevated)] text-[11.5px] ${p.hasVideo ? "cursor-pointer" : "opacity-45 cursor-not-allowed"}`}>
                <input type="checkbox" disabled={!p.hasVideo} checked={effThumb} onChange={(e) => setBatchThumb(e.target.checked)} />
                <span>Portada PNG{!p.hasVideo ? " (sin video)" : ""}</span>
              </label>
              <label className={`flex items-center gap-2 px-2.5 py-2 rounded-[7px] border border-[var(--studio-border)] bg-[var(--studio-elevated)] text-[11.5px] ${p.hasSubs ? "cursor-pointer" : "opacity-45 cursor-not-allowed"}`}>
                <input type="checkbox" disabled={!p.hasSubs} checked={effSrt} onChange={(e) => setBatchSrt(e.target.checked)} />
                <span>Subtítulos .SRT{!p.hasSubs ? " (sin subs)" : ""}</span>
              </label>
            </div>
          </div>
        )}

        {(kind === "video" || kind === "batch") && encInfo && (
          <div
            className="px-3 py-2 rounded-[8px] border flex items-start gap-2 text-[11.5px]"
            style={
              encInfo.warning
                ? { background: "rgba(245, 158, 11, 0.08)", borderColor: "rgba(245, 158, 11, 0.3)", color: "var(--studio-text)" }
                : { background: "var(--studio-elevated)", borderColor: "var(--studio-border)", color: "var(--studio-text-secondary)" }
            }
          >
            {encInfo.warning ? (
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-400" />
            ) : (
              <Cpu className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[var(--accent-text)]" />
            )}
            <div className="min-w-0 leading-snug">
              <span className="font-medium text-[var(--studio-text)]">Motor: {encInfo.label}</span>
              <span className="text-[10.5px] text-[var(--studio-text-muted)] ml-1.5">
                {encInfo.hwHevc ? "· HEVC GPU" : ""}
                {encInfo.hwAv1 ? " · AV1 GPU" : ""}
              </span>
              {encInfo.warning && (
                <p className="text-[11px] text-[var(--studio-text-secondary)] mt-0.5">{encInfo.warning}</p>
              )}
            </div>
          </div>
        )}
      </div>

      <div className="px-5 py-3.5 border-t border-[var(--studio-border)] flex items-center justify-between shrink-0 bg-[var(--studio-panel)]">
        <span className="text-[12px] text-[var(--studio-text-secondary)] font-mono tabular">
          {kind === "batch" ? (
            <>
              Total: <strong className="text-[var(--studio-text)]">{batchQueueCount} archivo(s)</strong>
            </>
          ) : (
            <>
              Peso aprox.:{" "}
              <strong className="text-[var(--studio-text)]">
                {estimateSizeLabel(exportDur, p.project, opts, baseClip, targetDims, targetFps, kind, audioFmt)}
              </strong>
            </>
          )}
        </span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={p.onClose}
            className="px-3 py-1.5 rounded-[8px] text-[12px] text-[var(--studio-text-secondary)] hover:bg-[var(--studio-hover)] hover:text-[var(--studio-text)] cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="button"
            data-autofocus
            disabled={
              Boolean(p.busy) ||
              p.totalDur < 0.2 ||
              invalidRange ||
              (kind === "batch" && batchQueueCount === 0) ||
              (kind === "gif" && !canGif) ||
              (kind === "audio" && !canAudio) ||
              (kind === "video" && !p.canExportMedia)
            }
            onClick={runExport}
            className="aura-btn-accent px-4 py-1.5 text-[12px] flex items-center gap-1.5 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
          >
            <Download className="w-3.5 h-3.5" />{" "}
            {kind === "batch"
              ? "Exportar lote"
              : kind === "video"
                ? `Exportar ${effectiveExtLabel}`
                : kind === "audio"
                  ? `Exportar ${audioFmt.toUpperCase()}`
                  : "Exportar GIF"}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
