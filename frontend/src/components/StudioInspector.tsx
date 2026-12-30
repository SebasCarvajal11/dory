import { useEffect, useState } from "react";
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Copy,
  Crop,
  EyeOff,
  Flag,
  FlipHorizontal2,
  Link2,
  Lock,
  Navigation,
  Palette,
  Rewind,
  RotateCcw,
  RotateCw,
  ScanFace,
  Scissors,
  Snowflake,
  Sparkles,
  Trash2,
  Unlink2,
  Volume2,
  VolumeX,
} from "lucide-react";
import { ASPECT_OPTIONS, formatTimecode } from "../lib/editorPresets";
import { hasClipColorAdjust } from "../lib/studioColor";
import { clampFadesForDuration, findAdjacentCutPairs, isClipCropped } from "../lib/studioHelpers";
import { getAnimatedClipState, hasKeyframesFor, reverseKeyframes, sliceKeyframes, upsertKeyframe } from "../lib/studioKeyframes";
import { LAYOUT_PRESETS } from "../lib/studioLayouts";
import { getClipPanBounds, MAX_CLIP_SCALE, MIN_CLIP_SCALE } from "../lib/studioReframe";
import { SPEED_RAMP_PRESETS, type SpeedRampId } from "../lib/studioSpeedRamp";
import { getPlayhead, usePlayhead } from "../lib/playheadStore";
import { StudioKeyframeStrip } from "./StudioKeyframeStrip";
import {
  getProjectDuration,
  MASK_OPTIONS,
  MOTION_OPTIONS,
  TRANSITION_OPTIONS,
  VOICE_EFFECT_OPTIONS,
  VOICE_EQ_OPTIONS,
  type StudioBlurRegion,
  type StudioClip,
  type StudioProject,
} from "../types/studio";
import { LayoutGroup, motion } from "motion/react";
import { SPRING_DETENT } from "../lib/motion";
import { Switch } from "./ui/Switch";
import { PrecisionSlider } from "./ui/PrecisionSlider";

type InspectorTab = "basic" | "fx" | "speed" | "audio";

interface StudioInspectorProps {
  project: StudioProject;
  selectedClip: StudioClip | null;
  selectedBlurId?: string | null;
  trackLocked?: boolean;
  cropMode: boolean;
  busyReframe?: boolean;
  busyBgRemove?: boolean;
  busyAutoEnhance?: boolean;
  busyScenes?: boolean;
  widthPx: number;
  mobileSheet?: boolean;
  requestedTab?: { tab: InspectorTab; nonce: number } | null;
  onActiveTabChange?: (tab: InspectorTab) => void;
  missingCount: number;
  missingPaths: Set<string>;
  localOnlyPaths?: Set<string>;
  fonts?: string[];
  selectedCount?: number;
  onNotify?: (text: string, tone?: "ok" | "error" | "info") => void;
  onRelinkClip: (clip: StudioClip) => void;
  onToggleCropMode: () => void;
  onUpdateProject: (patch: Partial<StudioProject>) => void;
  onUpdateClip: (id: string, patch: Partial<StudioClip>) => void;
  onUpdateClipsBatch?: (patches: { id: string; patch: Partial<StudioClip> }[]) => void;
  onSelectClip: (id: string) => void;
  onSeek: (sec: number) => void;
  onCutSubClip: (clipId: string) => void;
  onDuplicateClip: () => void;
  onDetachAudio: () => void;
  onFitAudioToVideo?: (clipId: string) => void;
  onFreezeFrame: () => void;
  onRippleDelete: () => void;
  onDeleteClip: () => void;
  onApplySpeedRamp: (preset: SpeedRampId) => void;
  onChangeClipSpeed: (id: string, speed: number) => void;
  onAutoReframe: () => void;
  onRemoveBg: () => void;
  onAutoEnhanceClip?: (clipId: string) => void;
  onOpenColorTab?: () => void;
  onDetectScenes?: (clipId: string) => void;
  onApplyTransitionToAll?: (trackId: string, transitionIn: StudioClip["transitionIn"], transitionDur: number) => void;
  onAddBlurRegion?: () => void;
  onSelectBlur?: (id: string | null) => void;
  onUpdateBlur?: (id: string, patch: Partial<StudioBlurRegion>) => void;
  onDuplicateBlur?: (id: string) => void;
  onDeleteBlur?: (id: string) => void;
  onAddChapter?: () => void;
  onUpdateChapter?: (id: string, label: string) => void;
  onDeleteChapter?: (id: string) => void;
  onCopyChapters?: () => void;
  onCreateChapterTitles?: () => void;
}

function parseFinite(raw: string, fallback: number, min: number, max = Number.POSITIVE_INFINITY): number {
  if (raw.trim() === "") return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function rebuildWordsForText(clip: StudioClip, nextText: string) {
  const tokens = nextText.trim().split(/\s+/).filter(Boolean);
  if (clip.kind !== "subtitle" || tokens.length === 0) return [];
  if (clip.words.length === tokens.length) {
    return clip.words.map((w, idx) => ({ ...w, word: tokens[idx] }));
  }
  if (clip.words.length > 0) {
    // Preserve matching prefix and suffix timings; interpolate only the edited middle span
    let pre = 0;
    while (pre < tokens.length && pre < clip.words.length && tokens[pre] === clip.words[pre].word) pre++;
    let suf = 0;
    while (
      suf < tokens.length - pre &&
      suf < clip.words.length - pre &&
      tokens[tokens.length - 1 - suf] === clip.words[clip.words.length - 1 - suf].word
    ) suf++;
    const midCount = tokens.length - pre - suf;
    const spanStart = pre > 0 ? clip.words[pre - 1].end : clip.words[0].start;
    const spanEnd = suf > 0 ? clip.words[clip.words.length - suf].start : clip.words[clip.words.length - 1].end;
    const safeEnd = Math.max(spanStart + 0.05 * Math.max(1, midCount), spanEnd);
    const step = midCount > 0 ? (safeEnd - spanStart) / midCount : 0;
    return [
      ...clip.words.slice(0, pre),
      ...tokens.slice(pre, pre + midCount).map((word, idx) => ({
        word,
        start: Number((spanStart + idx * step).toFixed(3)),
        end: Number((spanStart + (idx + 1) * step).toFixed(3)),
      })),
      ...clip.words.slice(clip.words.length - suf),
    ];
  }
  return [];
}

function AspectGlyph({ id }: { id: string }) {
  const cls =
    id === "9:16" ? "w-2.5 h-4"
      : id === "4:5" ? "w-3 h-3.5"
        : id === "1:1" ? "w-3.5 h-3.5"
          : "w-4 h-2.5";
  return <span className={`${cls} rounded-[2px] border border-current inline-block shrink-0`} />;
}

function TransformSlidersBody({
  clip: c,
  aspect,
  isOverlay,
  anim,
  onUpdateClip,
}: {
  clip: StudioClip;
  aspect: StudioProject["aspect"];
  isOverlay: boolean;
  anim: { scale: number; posX: number; posY: number; opacity: number };
  onUpdateClip: (id: string, patch: Partial<StudioClip>) => void;
}) {
  const pb = getClipPanBounds({ ...c, scale: anim.scale }, aspect);
  return (
    <>
      <PrecisionSlider label="Escala" value={anim.scale} min={MIN_CLIP_SCALE} max={MAX_CLIP_SCALE} step={0.02} defaultValue={isOverlay ? 0.45 : 1} formatValue={(v) => `${Math.round(v * 100)}%`} parseInput={(s) => Number(s.replace(/[^0-9.-]/g, "")) / 100} onChange={(scale) => {
        const curLt = Math.max(0, Math.min(c.duration, getPlayhead() - c.timelineStart));
        onUpdateClip(c.id, hasKeyframesFor(c, "scale") ? { scale, keyframes: upsertKeyframe(c.keyframes, { time: curLt, prop: "scale", value: scale }) } : { scale });
      }} />
      <PrecisionSlider label="Posición X" value={anim.posX} min={pb.x.min} max={pb.x.max} step={1} defaultValue={50} formatValue={(v) => `${Math.round(v)}%`} onChange={(posX) => {
        const curLt = Math.max(0, Math.min(c.duration, getPlayhead() - c.timelineStart));
        onUpdateClip(c.id, hasKeyframesFor(c, "posX") ? { posX, keyframes: upsertKeyframe(c.keyframes, { time: curLt, prop: "posX", value: posX }) } : { posX });
      }} />
      <PrecisionSlider label="Posición Y" value={anim.posY} min={pb.y.min} max={pb.y.max} step={1} defaultValue={50} formatValue={(v) => `${Math.round(v)}%`} onChange={(posY) => {
        const curLt = Math.max(0, Math.min(c.duration, getPlayhead() - c.timelineStart));
        onUpdateClip(c.id, hasKeyframesFor(c, "posY") ? { posY, keyframes: upsertKeyframe(c.keyframes, { time: curLt, prop: "posY", value: posY }) } : { posY });
      }} />
      <PrecisionSlider label="Opacidad" value={anim.opacity} min={0} max={1} step={0.05} defaultValue={1} formatValue={(v) => `${Math.round(v * 100)}%`} parseInput={(s) => Number(s.replace(/[^0-9.-]/g, "")) / 100} onChange={(opacity) => {
        const curLt = Math.max(0, Math.min(c.duration, getPlayhead() - c.timelineStart));
        onUpdateClip(c.id, hasKeyframesFor(c, "opacity") ? { opacity, keyframes: upsertKeyframe(c.keyframes, { time: curLt, prop: "opacity", value: opacity }) } : { opacity });
      }} />
    </>
  );
}

function AnimatedTransformSliders(props: {
  clip: StudioClip;
  aspect: StudioProject["aspect"];
  isOverlay: boolean;
  onUpdateClip: (id: string, patch: Partial<StudioClip>) => void;
}) {
  const playhead = usePlayhead();
  const lt = Math.max(0, Math.min(props.clip.duration, playhead - props.clip.timelineStart));
  const anim = getAnimatedClipState(props.clip, lt);
  return <TransformSlidersBody {...props} anim={anim} />;
}

function ClipTransformSliders(props: {
  clip: StudioClip;
  aspect: StudioProject["aspect"];
  isOverlay: boolean;
  onUpdateClip: (id: string, patch: Partial<StudioClip>) => void;
}) {
  // Only subscribe to 60fps playhead updates when the clip actually has transform/opacity keyframes
  const isAnimated =
    hasKeyframesFor(props.clip, "scale") ||
    hasKeyframesFor(props.clip, "posX") ||
    hasKeyframesFor(props.clip, "posY") ||
    hasKeyframesFor(props.clip, "opacity");
  if (isAnimated) return <AnimatedTransformSliders {...props} />;
  return <TransformSlidersBody {...props} anim={props.clip} />;
}

function VolumeSliderBody({
  clip: c,
  val,
  onUpdateClip,
}: {
  clip: StudioClip;
  val: number;
  onUpdateClip: (id: string, patch: Partial<StudioClip>) => void;
}) {
  return (
    <PrecisionSlider label="Volumen" value={val} min={0} max={2} step={0.05} defaultValue={1} formatValue={(v) => `${Math.round(v * 100)}%`} parseInput={(s) => Number(s.replace(/[^0-9.-]/g, "")) / 100} onChange={(volume) => {
      const curLt = Math.max(0, Math.min(c.duration, getPlayhead() - c.timelineStart));
      onUpdateClip(c.id, hasKeyframesFor(c, "volume") ? { volume, keyframes: upsertKeyframe(c.keyframes, { time: curLt, prop: "volume", value: volume }) } : { volume });
    }} />
  );
}

function AnimatedVolumeSlider({ clip, onUpdateClip }: { clip: StudioClip; onUpdateClip: (id: string, patch: Partial<StudioClip>) => void }) {
  const playhead = usePlayhead();
  const lt = Math.max(0, Math.min(clip.duration, playhead - clip.timelineStart));
  return <VolumeSliderBody clip={clip} val={getAnimatedClipState(clip, lt).volume} onUpdateClip={onUpdateClip} />;
}

function ClipVolumeSlider({
  clip: c,
  onUpdateClip,
}: {
  clip: StudioClip;
  onUpdateClip: (id: string, patch: Partial<StudioClip>) => void;
}) {
  if (hasKeyframesFor(c, "volume")) return <AnimatedVolumeSlider clip={c} onUpdateClip={onUpdateClip} />;
  return <VolumeSliderBody clip={c} val={c.volume} onUpdateClip={onUpdateClip} />;
}

export function StudioInspector(p: StudioInspectorProps) {
  const { project, selectedClip, trackLocked = false } = p;
  const [tab, setTab] = useState<InspectorTab>("basic");

  useEffect(() => {
    if (p.requestedTab) {
      setTab(p.requestedTab.tab);
    }
  }, [p.requestedTab?.nonce]);

  useEffect(() => {
    p.onActiveTabChange?.(tab);
  }, [tab]);
  const [startDraft, setStartDraft] = useState("");
  const [durDraft, setDurDraft] = useState("");
  const [blurStartDraft, setBlurStartDraft] = useState("");
  const [blurDurDraft, setBlurDurDraft] = useState("");
  const [fontSizeDraft, setFontSizeDraft] = useState("");
  const totalDur = getProjectDuration(project.clips);

  useEffect(() => {
    if (!selectedClip) return;
    setStartDraft(String(Number(selectedClip.timelineStart.toFixed(2))));
    setDurDraft(String(Number(selectedClip.duration.toFixed(2))));
    setFontSizeDraft(String(Math.round(selectedClip.fontSize)));
  }, [selectedClip?.id, selectedClip?.timelineStart, selectedClip?.duration, selectedClip?.fontSize]);

  const selectedBlur = p.selectedBlurId
    ? (project.blurRegions ?? []).find((r) => r.id === p.selectedBlurId) ?? null
    : null;

  useEffect(() => {
    if (!selectedBlur) return;
    setBlurStartDraft(String(Number(selectedBlur.start.toFixed(2))));
    setBlurDurDraft(String(Number(selectedBlur.duration.toFixed(2))));
  }, [selectedBlur?.id, selectedBlur?.start, selectedBlur?.duration]);

  useEffect(() => {
    if (!selectedClip) return;
    if (selectedClip.kind === "audio") setTab("audio");
    else if (tab === "audio" && !(selectedClip.kind === "video" && selectedClip.hasEmbeddedAudio)) setTab("basic");
  }, [selectedClip?.id, selectedClip?.kind]);

  if (selectedBlur && p.onUpdateBlur && p.onDeleteBlur) {
    const b = selectedBlur;
    return (
      <aside
        aria-label="Inspector de área oculta"
        style={p.mobileSheet ? undefined : { width: p.widthPx }}
        className={
          p.mobileSheet
            ? "flex-1 min-h-0 w-full bg-[var(--studio-panel)] p-3.5 flex flex-col gap-3 overflow-y-auto studio-scroll"
            : "shrink-0 border-l border-[var(--studio-border)] bg-[var(--studio-panel)] p-3.5 flex flex-col gap-3 overflow-y-auto studio-scroll min-w-[230px] max-w-[380px]"
        }
      >
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-[12px] font-medium text-[var(--accent-text)] flex items-center gap-1.5">
            <EyeOff className="w-3.5 h-3.5" /> Privacidad
          </span>
          <button
            type="button"
            onClick={() => p.onSelectBlur?.(null)}
            className="text-[11px] text-[var(--studio-text-secondary)] hover:text-[var(--studio-text)] cursor-pointer"
          >
            Cerrar
          </button>
        </div>

        <label className="flex flex-col gap-1 text-[11px] text-white/65">
          Etiqueta
          <input
            type="text"
            value={b.label}
            onChange={(e) => p.onUpdateBlur?.(b.id, { label: e.target.value })}
            placeholder="Ej: Contraseña, rostro, placa…"
            className="px-2 py-1.5 rounded-[6px] bg-white/6 border border-white/10 text-[12px] text-white"
          />
        </label>

        <div>
          <div className="text-[11px] font-semibold text-white/65 mb-1.5">Efecto</div>
          <div className="grid grid-cols-3 gap-1">
            {([
              { id: "blur", label: "Difuminar" },
              { id: "pixel", label: "Pixelar" },
              { id: "solid", label: "Tapar" },
            ] as const).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => p.onUpdateBlur?.(b.id, { mode: m.id })}
                className={`h-7 rounded-[6px] text-[11px] border cursor-pointer transition-colors ${
                  b.mode === m.id
                    ? "bg-[var(--accent-soft)] text-[var(--studio-text)] border-[var(--accent)] font-medium"
                    : "bg-[var(--studio-elevated)] border-[var(--studio-border)] text-[var(--studio-text-secondary)]"
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
          {b.mode === "pixel" && (
            <p className="text-[10.5px] text-[var(--studio-text-muted)] mt-1 leading-snug">
              En vista previa se muestra suavizado; al exportar se aplica mosaico pixelado exacto.
            </p>
          )}
        </div>

        <div>
          <div className="text-[11px] font-semibold text-white/65 mb-1.5">Forma</div>
          <div className="grid grid-cols-2 gap-1">
            {([
              { id: "rect", label: "Rectángulo" },
              { id: "circle", label: "Óvalo / Círculo" },
            ] as const).map((sh) => (
              <button
                key={sh.id}
                type="button"
                onClick={() => p.onUpdateBlur?.(b.id, { shape: sh.id })}
                className={`h-7 rounded-[6px] text-[11px] border cursor-pointer transition-colors ${
                  b.shape === sh.id
                    ? "bg-[var(--accent-soft)] text-[var(--studio-text)] border-[var(--accent)] font-medium"
                    : "bg-[var(--studio-elevated)] border-[var(--studio-border)] text-[var(--studio-text-secondary)]"
                }`}
              >
                {sh.label}
              </button>
            ))}
          </div>
        </div>

        {b.mode === "solid" ? (
          <label className="flex items-center justify-between text-[11.5px] text-white/80">
            Color del parche
            <input
              type="color"
              value={b.color || "#090a0d"}
              onChange={(e) => p.onUpdateBlur?.(b.id, { color: e.target.value })}
              className="w-10 h-6 rounded cursor-pointer bg-transparent"
            />
          </label>
        ) : (
          <PrecisionSlider
            label="Intensidad"
            value={b.strength}
            min={1}
            max={10}
            step={1}
            defaultValue={6}
            formatValue={(v) => `${Math.round(v)}/10`}
            onChange={(strength) => p.onUpdateBlur?.(b.id, { strength })}
          />
        )}

        <div className="grid grid-cols-2 gap-1.5 text-[11px]">
          <label className="flex flex-col gap-1 text-white/60">
            Inicio (s)
            <input
              type="number"
              step="0.1"
              min="0"
              value={blurStartDraft}
              onChange={(e) => setBlurStartDraft(e.target.value)}
              onBlur={() => {
                const next = parseFinite(blurStartDraft, b.start, 0);
                setBlurStartDraft(String(Number(next.toFixed(2))));
                if (next !== b.start) p.onUpdateBlur?.(b.id, { start: next });
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") (e.target as HTMLInputElement).blur();
              }}
              className="px-2 py-1 rounded-[6px] bg-white/6 border border-white/10 text-white tabular"
            />
          </label>
          <label className="flex flex-col gap-1 text-white/60">
            Duración (s)
            <input
              type="number"
              step="0.1"
              min="0.2"
              value={blurDurDraft}
              onChange={(e) => setBlurDurDraft(e.target.value)}
              onBlur={() => {
                const next = parseFinite(blurDurDraft, b.duration, 0.2);
                setBlurDurDraft(String(Number(next.toFixed(2))));
                if (next !== b.duration) p.onUpdateBlur?.(b.id, { duration: next });
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") (e.target as HTMLInputElement).blur();
              }}
              className="px-2 py-1 rounded-[6px] bg-white/6 border border-white/10 text-white tabular"
            />
          </label>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => p.onSeek(b.start)}
            className="py-1.5 rounded-[6px] border border-white/10 bg-white/5 hover:bg-white/10 text-[11px] text-white/85 flex items-center justify-center gap-1 cursor-pointer"
          >
            <Navigation className="w-3 h-3" /> Ir al inicio
          </button>
          <button
            type="button"
            onClick={() => p.onUpdateBlur?.(b.id, { start: 0, duration: Math.max(1, Number(totalDur.toFixed(2))) })}
            className="py-1.5 rounded-[6px] border border-white/10 bg-white/5 hover:bg-white/10 text-[11px] text-white/85 cursor-pointer"
          >
            Todo el video
          </button>
        </div>

        <div className="mt-auto pt-2 border-t border-white/8 flex flex-col gap-1.5">
          {p.onDuplicateBlur && (
            <button
              type="button"
              onClick={() => p.onDuplicateBlur?.(b.id)}
              className="w-full py-1.5 rounded-[7px] border border-white/12 bg-white/5 hover:bg-white/10 text-[11.5px] font-medium text-white/90 flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5" /> Duplicar área
            </button>
          )}
          <button
            type="button"
            onClick={() => p.onDeleteBlur?.(b.id)}
            className="w-full py-1.5 rounded-[7px] border border-[#ff6b6b]/35 bg-[#ff6b6b]/10 hover:bg-[#ff6b6b]/20 text-[11.5px] font-medium text-[#ff8585] flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" /> Eliminar área
          </button>
        </div>
      </aside>
    );
  }

  if (!selectedClip) {
    return (
      <aside
        aria-label="Inspector del lienzo"
        style={p.mobileSheet ? undefined : { width: p.widthPx }}
        className={
          p.mobileSheet
            ? "flex-1 min-h-0 w-full bg-[var(--studio-panel)] p-3.5 flex flex-col gap-4 overflow-y-auto studio-scroll"
            : "shrink-0 border-l border-[var(--studio-border)] bg-[var(--studio-panel)] p-3.5 flex flex-col gap-4 overflow-y-auto studio-scroll min-w-[230px] max-w-[380px]"
        }
      >
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-[0.05em] text-[var(--studio-text-muted)] mb-2">
            Formato del lienzo
          </div>
          <div className="grid grid-cols-2 gap-1.5" role="radiogroup" aria-label="Formato del lienzo">
            {ASPECT_OPTIONS.map((a) => {
              const active = project.aspect === a.id;
              return (
                <button
                  key={a.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => p.onUpdateProject({ aspect: a.id })}
                  className="p-2 rounded-[8px] flex items-center gap-2 text-left border cursor-pointer transition-colors"
                  style={
                    active
                      ? { background: "var(--accent-soft)", borderColor: "var(--accent)", color: "var(--studio-text)" }
                      : { background: "var(--studio-elevated)", borderColor: "var(--studio-border)", color: "var(--studio-text-secondary)" }
                  }
                >
                  <AspectGlyph id={a.id} />
                  <div className="min-w-0">
                    <div className="text-[11.5px] font-medium leading-tight text-[var(--studio-text)]">{a.label}</div>
                    <div className="text-[11px] text-[var(--studio-text-muted)] truncate">{a.sub}</div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <div className="text-[11px] font-semibold uppercase tracking-[0.05em] text-[var(--studio-text-muted)] mb-2">
            Ajuste del video
          </div>
          <div className="grid grid-cols-3 gap-1" role="radiogroup" aria-label="Ajuste del video">
            {(["blur", "cover", "fit"] as const).map((m) => {
              const active = project.fitMode === m;
              return (
                <button
                  key={m}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => p.onUpdateProject({ fitMode: m })}
                  className="h-7 rounded-[7px] text-[11.5px] font-medium cursor-pointer border transition-colors"
                  style={
                    active
                      ? { background: "var(--accent-soft)", borderColor: "var(--accent)", color: "var(--studio-text)" }
                      : { background: "var(--studio-elevated)", borderColor: "var(--studio-border)", color: "var(--studio-text-secondary)" }
                  }
                >
                  {m === "blur" ? "Fondo dif." : m === "cover" ? "Llenar" : "Ajustar"}
                </button>
              );
            })}
          </div>
        </div>

        <div className="h-px bg-[var(--studio-border)]" />
        <div className="text-[12px] text-[var(--studio-text-secondary)] flex flex-col gap-2">
          <div className="flex justify-between">
            <span>Duración</span>
            <span className="font-mono tabular text-[var(--studio-text)]">{formatTimecode(totalDur)}</span>
          </div>
          <div className="flex justify-between">
            <span>Pistas</span>
            <span className="font-mono tabular text-[var(--studio-text)]">{project.tracks.length}</span>
          </div>
          <div className="flex justify-between">
            <span>Clips</span>
            <span className="font-mono tabular text-[var(--studio-text)]">{project.clips.length}</span>
          </div>
        {p.missingCount > 0 && (
            <div className="flex justify-between text-[var(--danger)]">
              <span>Medios faltantes</span>
              <span className="font-mono tabular font-semibold">{p.missingCount}</span>
            </div>
          )}
        </div>

        {p.onAddBlurRegion && (
          <div className="pt-2 border-t border-[var(--studio-border)] flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-[0.05em] text-[var(--studio-text-muted)]">
                Privacidad ({project.blurRegions?.length ?? 0})
              </span>
              <button
                type="button"
                onClick={p.onAddBlurRegion}
                className="text-[11px] font-medium text-[var(--accent-text)] hover:underline cursor-pointer"
              >
                + Ocultar área
              </button>
            </div>
            {(project.blurRegions ?? []).length > 0 && (
              <div className="flex flex-col gap-1">
                {(project.blurRegions ?? []).map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => { p.onSelectBlur?.(r.id); p.onSeek(r.start); }}
                    className="px-2 py-1.5 rounded-[6px] bg-white/5 hover:bg-white/10 flex items-center justify-between gap-2 text-left cursor-pointer text-[11px]"
                  >
                    <span className="truncate text-white/90 flex items-center gap-1.5">
                      <EyeOff className="w-3 h-3 text-[var(--accent-text)] shrink-0" /> {r.label}
                    </span>
                    <span className="font-mono text-[10.5px] text-[var(--studio-text-muted)] shrink-0">
                      {formatTimecode(r.start)}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {p.onAddChapter && (
          <div className="pt-2 border-t border-[var(--studio-border)] flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-[0.05em] text-[var(--studio-text-muted)] flex items-center gap-1">
                <Flag className="w-3 h-3 text-[#34d399]" /> Capítulos ({project.chapters?.length ?? 0})
              </span>
              <button
                type="button"
                onClick={p.onAddChapter}
                className="text-[11px] font-medium text-[var(--accent-text)] hover:underline cursor-pointer"
              >
                + Marcar (M)
              </button>
            </div>
            {(project.chapters ?? []).length > 0 ? (
              <>
                <div className="flex flex-col gap-1">
                  {[...(project.chapters ?? [])]
                    .sort((a, b) => a.time - b.time)
                    .map((ch) => (
                      <div key={ch.id} className="px-1.5 py-1 rounded-[6px] bg-white/5 flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => p.onSeek(ch.time)}
                          className="font-mono text-[10.5px] text-[#34d399] hover:underline shrink-0 cursor-pointer tabular"
                        >
                          {formatTimecode(ch.time)}
                        </button>
                        <input
                          type="text"
                          value={ch.label}
                          aria-label="Nombre del capítulo"
                          onChange={(e) => p.onUpdateChapter?.(ch.id, e.target.value)}
                          className="flex-1 min-w-0 bg-transparent text-[11px] text-white/90 outline-none focus:bg-white/10 rounded px-1"
                        />
                        <button
                          type="button"
                          aria-label="Eliminar capítulo"
                          onClick={() => p.onDeleteChapter?.(ch.id)}
                          className="p-0.5 text-[var(--studio-text-muted)] hover:text-[var(--danger)] cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={p.onCopyChapters}
                    className="py-1.5 rounded-[6px] border border-[var(--studio-border-strong)] bg-[var(--studio-elevated)] hover:bg-[var(--studio-hover)] text-[10.5px] font-medium text-[var(--studio-text)] cursor-pointer"
                  >
                    Copiar p/ YouTube
                  </button>
                  <button
                    type="button"
                    onClick={p.onCreateChapterTitles}
                    className="py-1.5 rounded-[6px] border border-[var(--studio-border-strong)] bg-[var(--studio-elevated)] hover:bg-[var(--studio-hover)] text-[10.5px] font-medium text-[var(--studio-text)] cursor-pointer"
                  >
                    Crear títulos
                  </button>
                </div>
              </>
            ) : (
              <p className="text-[11px] text-[var(--studio-text-muted)] leading-snug">
                Marca secciones (ej. Intro, Desarrollo) para navegar o copiar a YouTube.
              </p>
            )}
          </div>
        )}
      </aside>
    );
  }

  const c = selectedClip;
  const isVisual = c.kind === "video" || c.kind === "image";
  const isOverlay = isVisual && c.trackId !== "v1";
  const isAudioLike = c.kind === "audio" || (c.kind === "video" && c.hasEmbeddedAudio);
  const isTextLike = c.kind === "text" || c.kind === "subtitle";
  const isMedia = c.kind === "video" || c.kind === "audio";
  const maxDur =
    isMedia && c.sourceDuration > 0
      ? c.reversed
        ? Math.max(0.25, Number((c.duration + c.sourceStart / (c.speed || 1)).toFixed(2)))
        : Math.max(0.25, Number(((c.sourceDuration - c.sourceStart) / (c.speed || 1)).toFixed(2)))
      : Number.POSITIVE_INFINITY;

  const sameKindSiblings = c.kind === "subtitle"
    ? project.clips.filter((x) => x.kind === "subtitle" && x.trackId === c.trackId).sort((a, b) => a.timelineStart - b.timelineStart)
    : [];
  const subIdx = sameKindSiblings.findIndex((x) => x.id === c.id);

  const visibleTabs: { id: InspectorTab; label: string }[] = isVisual
    ? [
        { id: "basic", label: "Básico" },
        { id: "fx", label: "Efectos" },
        ...(c.kind === "video" ? [{ id: "speed" as const, label: "Veloc." }] : []),
        ...(isAudioLike ? [{ id: "audio" as const, label: "Audio" }] : []),
      ]
    : c.kind === "audio"
      ? [
          { id: "audio", label: "Audio" },
          { id: "speed", label: "Veloc." },
        ]
      : [];

  const activeTab = visibleTabs.some((t) => t.id === tab) ? tab : (visibleTabs[0]?.id ?? "audio");

  return (
    <aside
      aria-label="Inspector del clip"
      style={p.mobileSheet ? undefined : { width: p.widthPx }}
      className={
        p.mobileSheet
          ? "flex-1 min-h-0 w-full bg-[var(--studio-panel)] p-3.5 flex flex-col gap-3 overflow-y-auto studio-scroll"
          : "shrink-0 border-l border-[var(--studio-border)] bg-[var(--studio-panel)] p-3.5 flex flex-col gap-3 overflow-y-auto studio-scroll min-w-[230px] max-w-[380px]"
      }
    >
      <div>
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-[12px] font-medium text-[var(--accent-text)]">
            {c.kind === "video" ? "Video" : c.kind === "image" ? "Imagen" : c.kind === "audio" ? "Audio" : c.kind === "subtitle" ? "Subtítulo" : "Texto"}
            {" · "}{c.trackId.toUpperCase()}
          </span>
          {trackLocked && (
            <span className="text-[11px] font-medium px-1.5 py-0.5 rounded bg-[var(--accent-soft)] text-[var(--studio-text)] flex items-center gap-1">
              <Lock className="w-3 h-3" /> Bloqueada
            </span>
          )}
        </div>
        <div className="text-[13px] font-semibold text-[var(--studio-text)] truncate mt-0.5">{c.text || c.name}</div>
        {(p.selectedCount ?? 1) > 1 && (
          <div className="mt-1 px-2 py-1 rounded-[6px] bg-[var(--accent-soft)] border border-[var(--accent-border)] text-[11px] text-[var(--studio-text)]">
            {p.selectedCount} clips seleccionados
          </div>
        )}
        {c.src && !p.missingPaths.has(c.src) && p.localOnlyPaths?.has(c.src) && (
          <div className="mt-1.5 px-2 py-1.5 rounded-[7px] bg-sky-500/12 border border-sky-400/35 flex items-center gap-1.5 text-[11px] text-sky-200">
            <span className="w-1.5 h-1.5 rounded-full bg-sky-400 shrink-0" />
            <span>Solo en este dispositivo · se subirá al exportar o usar IA</span>
          </div>
        )}
        {c.src && p.missingPaths.has(c.src) && (
          <div className="mt-1.5 p-2 rounded-[7px] bg-[#ff453a]/15 border border-[#ff453a]/45 flex flex-col gap-1.5">
            <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#ffc4c0]">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-[#ff6b6b]" />
              Archivo no encontrado en disco
            </div>
            <button
              type="button"
              onClick={() => p.onRelinkClip(c)}
              className="w-full py-1 rounded-[5px] bg-[var(--danger-fill)] hover:brightness-110 text-[11px] font-medium text-white flex items-center justify-center gap-1 cursor-pointer"
            >
              <Link2 className="w-3 h-3" /> Buscar archivo
            </button>
          </div>
        )}
        {c.kind === "video" &&
          c.bgMaskPath &&
          !p.missingPaths.has(c.bgMaskPath) &&
          c.bgMaskSourceStart !== null &&
          c.bgMaskSourceStart !== undefined &&
          (c.sourceStart + 0.05 < c.bgMaskSourceStart ||
            (c.bgMaskSourceDuration !== null &&
              c.bgMaskSourceDuration !== undefined &&
              c.sourceStart + c.duration * c.speed > c.bgMaskSourceStart + c.bgMaskSourceDuration + 0.05)) && (
          <div className="mt-1.5 p-2 rounded-[7px] bg-amber-500/12 border border-amber-500/40 flex flex-col gap-1.5">
            <div className="flex items-center gap-1.5 text-[11px] font-medium text-amber-200">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-400" />
              Recorte de fondo desfasado
            </div>
            <button
              type="button"
              disabled={p.busyBgRemove || trackLocked}
              onClick={p.onRemoveBg}
              className="w-full py-1 rounded-[5px] bg-[var(--accent)] hover:brightness-110 disabled:opacity-40 text-[10.5px] font-medium text-white cursor-pointer"
            >
              Actualizar recorte
            </button>
          </div>
        )}
        {c.bgMaskPath && p.missingPaths.has(c.bgMaskPath) && (
          <div className="mt-1.5 p-2 rounded-[7px] bg-amber-500/12 border border-amber-500/40 flex flex-col gap-1.5">
            <div className="flex items-center gap-1.5 text-[11px] font-medium text-amber-200">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-400" />
              Falta el recorte de fondo
            </div>
            <div className="grid grid-cols-2 gap-1">
              <button
                type="button"
                onClick={() => p.onUpdateClip(c.id, { bgMaskPath: null, bgMaskSourceStart: null, bgMaskSourceDuration: null })}
                className="py-1 rounded-[5px] bg-white/10 hover:bg-white/15 text-[10.5px] font-medium text-white cursor-pointer"
              >
                Restaurar fondo
              </button>
              <button
                type="button"
                disabled={p.busyBgRemove || (Boolean(c.src) && p.missingPaths.has(c.src))}
                onClick={p.onRemoveBg}
                className="py-1 rounded-[5px] bg-[var(--accent)] hover:brightness-110 disabled:opacity-40 text-[10.5px] font-medium text-white cursor-pointer"
              >
                Rehacer
              </button>
            </div>
          </div>
        )}
        {isMedia && c.sourceDuration > 0 && (
          <div className="font-mono text-[11px] tabular text-[var(--studio-text-muted)] mt-0.5">
            Tramo: {formatTimecode(c.sourceStart)} – {formatTimecode(Math.min(c.sourceDuration, c.sourceStart + c.duration * c.speed))} / {formatTimecode(c.sourceDuration)}
          </div>
        )}
      </div>

      {visibleTabs.length > 1 && (
        <LayoutGroup id="studio-inspector-tabs">
          <div
            role="tablist"
            aria-label="Pestañas del inspector"
            className="grid gap-0.5 p-0.5 rounded-[8px] bg-[var(--studio-bg)] border border-[var(--studio-border)]"
            style={{ gridTemplateColumns: `repeat(${visibleTabs.length}, 1fr)` }}
          >
            {visibleTabs.map((t) => {
              const isAct = activeTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={isAct}
                  onClick={() => setTab(t.id)}
                  className={`relative h-7 rounded-[6px] text-[11px] font-medium cursor-pointer transition-colors ${
                    isAct
                      ? "text-[var(--studio-text)]"
                      : "text-[var(--studio-text-muted)] hover:text-[var(--studio-text)]"
                  }`}
                >
                  {isAct && (
                    <motion.span
                      layoutId="studio-inspector-tab-pill"
                      transition={SPRING_DETENT}
                      aria-hidden="true"
                      className="absolute inset-0 rounded-[7px] bg-[var(--studio-elevated)] border border-[var(--studio-border-strong)] shadow-[var(--specular-top)]"
                    />
                  )}
                  <span className="relative z-10">{t.label}</span>
                </button>
              );
            })}
          </div>
        </LayoutGroup>
      )}

      <fieldset disabled={trackLocked} className="flex flex-col gap-3 disabled:opacity-50 min-w-0 border-0 p-0 m-0">
        {(!isVisual || activeTab === "basic") && (
          <div className="grid grid-cols-2 gap-1.5 text-[11px]">
            <label className="flex flex-col gap-1 text-white/60">
              Inicio (s)
              <input
                type="number" step="0.1" min="0"
                value={startDraft}
                onChange={(e) => setStartDraft(e.target.value)}
                onBlur={() => {
                  let val = parseFinite(startDraft, c.timelineStart, 0);
                  if (c.trackId === "v1") {
                    const prevEnd = project.clips
                      .filter((o) => o.trackId === "v1" && o.id !== c.id && o.timelineStart + o.duration <= c.timelineStart + 0.02)
                      .reduce((m, o) => Math.max(m, o.timelineStart + o.duration), 0);
                    const nextStart = project.clips
                      .filter((o) => o.trackId === "v1" && o.id !== c.id && o.timelineStart >= c.timelineStart + c.duration - 0.02)
                      .reduce((m, o) => Math.min(m, o.timelineStart), Number.POSITIVE_INFINITY);
                    val = Math.max(prevEnd, Math.min(Math.max(prevEnd, nextStart - c.duration), val));
                  }
                  setStartDraft(String(Number(val.toFixed(2))));
                  if (Math.abs(val - c.timelineStart) > 0.005) p.onUpdateClip(c.id, { timelineStart: val });
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") (e.currentTarget as HTMLInputElement).blur();
                }}
                className="px-2 py-1 rounded-[6px] bg-white/6 border border-white/10 text-white tabular"
              />
            </label>
            <label className="flex flex-col gap-1 text-white/60">
              Duración (s)
              <input
                type="number" step="0.1" min="0.25" max={maxDur}
                value={durDraft}
                onChange={(e) => setDurDraft(e.target.value)}
                onBlur={() => {
                  const linked = c.linkedClipId
                    ? project.clips.find((o) => o.id === c.linkedClipId)
                    : undefined;
                  const linkedUnlocked = Boolean(linked && !project.tracks.some((t) => t.id === linked.trackId && t.locked));
                  const linkedMaxDur = linked && linkedUnlocked && linked.sourceDuration > 0
                    ? linked.reversed
                      ? linked.duration + linked.sourceStart / (linked.speed || 1)
                      : (linked.sourceDuration - linked.sourceStart) / (linked.speed || 1)
                    : Number.POSITIVE_INFINITY;
                  const v1Cap = c.trackId === "v1"
                    ? project.clips
                        .filter((o) => o.trackId === "v1" && o.id !== c.id && o.timelineStart >= c.timelineStart + c.duration - 0.02)
                        .reduce((m, o) => Math.min(m, o.timelineStart), Number.POSITIVE_INFINITY) - c.timelineStart
                    : Number.POSITIVE_INFINITY;
                  const cap = Math.max(0.25, Math.min(maxDur, v1Cap, linkedMaxDur));
                  const val = parseFinite(durDraft, c.duration, 0.25, cap);
                  setDurDraft(String(Number(val.toFixed(2))));
                  if (Math.abs(val - c.duration) > 0.005) {
                    const ratio = val / Math.max(0.05, c.duration);
                    const speed = c.speed || 1;
                    const fades = clampFadesForDuration(c.fadeIn, c.fadeOut, val);
                    const patch: Partial<StudioClip> = {
                      duration: val,
                      fadeIn: fades.fadeIn,
                      fadeOut: fades.fadeOut,
                      ...(isMedia && c.reversed
                        ? { sourceStart: Math.max(0, Number((c.sourceStart + (c.duration - val) * speed).toFixed(3))) }
                        : {}),
                      ...(c.beats && val < c.duration
                        ? { beats: c.beats.filter((b) => b >= 0 && b <= val + 0.01) }
                        : {}),
                      ...(c.keyframes && c.keyframes.length > 0 && val < c.duration
                        ? { keyframes: sliceKeyframes(c, 0, val) }
                        : {}),
                      ...(c.kind === "subtitle" && c.words.length > 0
                        ? { words: c.words.map((w) => ({ ...w, start: Number((w.start * ratio).toFixed(3)), end: Number((w.end * ratio).toFixed(3)) })) }
                        : {}),
                    };
                    if (linked && linkedUnlocked) {
                      const lSpeed = linked.speed || 1;
                      const lFades = clampFadesForDuration(linked.fadeIn, linked.fadeOut, val);
                      const lPatch: Partial<StudioClip> = {
                        duration: val,
                        fadeIn: lFades.fadeIn,
                        fadeOut: lFades.fadeOut,
                        ...(linked.reversed
                          ? { sourceStart: Math.max(0, Number((linked.sourceStart + (linked.duration - val) * lSpeed).toFixed(3))) }
                          : {}),
                        ...(linked.beats && val < linked.duration
                          ? { beats: linked.beats.filter((b) => b >= 0 && b <= val + 0.01) }
                          : {}),
                        ...(linked.keyframes && linked.keyframes.length > 0 && val < linked.duration
                          ? { keyframes: sliceKeyframes(linked, 0, val) }
                          : {}),
                      };
                      // Commit both linked clips atomically as a single undo step (T-3)
                      if (p.onUpdateClipsBatch) {
                        p.onUpdateClipsBatch([{ id: c.id, patch }, { id: linked.id, patch: lPatch }]);
                      } else {
                        p.onUpdateClip(c.id, patch);
                        p.onUpdateClip(linked.id, lPatch);
                      }
                    } else {
                      p.onUpdateClip(c.id, patch);
                    }
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") (e.currentTarget as HTMLInputElement).blur();
                }}
                className="px-2 py-1 rounded-[6px] bg-white/6 border border-white/10 text-white tabular"
              />
            </label>
          </div>
        )}

        {isVisual && activeTab === "basic" && (
          <div className="flex flex-col gap-2.5">
            <div className="flex items-center justify-between text-[11px] font-semibold text-white/65">
              <span>Recorte y giro</span>
              {isClipCropped(c) && (
                <button type="button" onClick={() => p.onUpdateClip(c.id, { cropX: 0, cropY: 0, cropW: 1, cropH: 1 })} className="text-[10.5px] font-normal text-white/65 hover:text-white flex items-center gap-1 cursor-pointer">
                  <RotateCcw className="w-2.5 h-2.5" /> Reset
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={p.onToggleCropMode}
              className={`w-full py-1.5 rounded-[7px] border text-[11.5px] font-medium flex items-center justify-center gap-1.5 cursor-pointer transition ${
                p.cropMode ? "bg-[var(--accent)] border-[var(--accent)] text-white" : "bg-[var(--studio-elevated)] border-[var(--studio-border-strong)] text-[var(--studio-text)] hover:bg-[var(--studio-hover)]"
              }`}
            >
              <Crop className="w-3.5 h-3.5" /> {p.cropMode ? "Recortando en lienzo…" : "Recortar en lienzo"}
            </button>
            {c.kind === "video" && (
              <button
                type="button"
                disabled={p.busyReframe}
                onClick={p.onAutoReframe}
                className="w-full py-1.5 rounded-[7px] border border-[var(--studio-border)] bg-[var(--studio-elevated)] hover:bg-[var(--studio-hover)] disabled:opacity-45 text-[11.5px] font-medium text-[var(--studio-text)] flex items-center justify-center gap-1.5 cursor-pointer transition"
              >
                <ScanFace className="w-3.5 h-3.5 text-[var(--accent-text)]" />
                {p.busyReframe ? "Buscando rostro…" : "Seguir rostro"}
              </button>
            )}
            <div className="grid grid-cols-2 gap-1.5">
              <button type="button" onClick={() => p.onUpdateClip(c.id, { rotation: (((c.rotation + 90) % 360) + 360) % 360 })} className="py-1.5 rounded-[6px] border border-white/10 bg-white/5 hover:bg-white/10 text-[11px] text-white/85 flex items-center justify-center gap-1 cursor-pointer">
                <RotateCw className="w-3 h-3" /> {c.rotation ? `${c.rotation}°` : "Rotar 90°"}
              </button>
              <button type="button" onClick={() => p.onUpdateClip(c.id, { flipH: !c.flipH })} className={`py-1.5 rounded-[6px] border text-[11px] flex items-center justify-center gap-1 cursor-pointer ${c.flipH ? "bg-white text-[#09090B] border-white font-semibold" : "border-white/10 bg-white/5 hover:bg-white/10 text-white/85"}`}>
                <FlipHorizontal2 className="w-3 h-3" /> Voltear
              </button>
            </div>

            <div className="flex flex-col gap-2 pt-1">
              <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-[0.05em] text-[var(--studio-text-muted)]">
                <span>Posición y tamaño</span>
                <button type="button" onClick={() => {
                  const keptKfs = (c.keyframes ?? []).filter((k) => k.prop === "volume");
                  p.onUpdateClip(c.id, { scale: isOverlay ? 0.45 : 1, posX: 50, posY: 50, opacity: 1, keyframes: keptKfs });
                }} className="text-[11px] font-normal normal-case tracking-normal text-[var(--studio-text-secondary)] hover:text-[var(--studio-text)] cursor-pointer">Reset</button>
              </div>
              <ClipTransformSliders clip={c} aspect={project.aspect} isOverlay={isOverlay} onUpdateClip={p.onUpdateClip} />
            </div>

            <StudioKeyframeStrip clip={c} onUpdateClip={p.onUpdateClip} onSeek={p.onSeek} />

            <div className="flex flex-col gap-1.5 pt-1 border-t border-[var(--studio-border)]">
              <div className="text-[11px] font-semibold uppercase tracking-[0.05em] text-[var(--studio-text-muted)] pt-1">
                Diseños rápidos
              </div>
              <div className="grid grid-cols-3 gap-1">
                {LAYOUT_PRESETS.filter((lp) => lp.group === "pip").map((lp) => (
                  <button
                    key={lp.id}
                    type="button"
                    onClick={() => p.onUpdateClip(c.id, lp.patch)}
                    className="h-6 px-1.5 rounded-[5px] border border-[var(--studio-border)] bg-[var(--studio-elevated)] hover:bg-[var(--studio-hover)] text-[10.5px] font-medium text-[var(--studio-text)] cursor-pointer truncate"
                  >
                    {lp.label}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-4 gap-1">
                {LAYOUT_PRESETS.filter((lp) => lp.group === "split" || lp.group === "grid").map((lp) => (
                  <button
                    key={lp.id}
                    type="button"
                    onClick={() => p.onUpdateClip(c.id, lp.patch)}
                    className="h-6 px-1 rounded-[5px] border border-[var(--studio-border)] bg-[var(--studio-elevated)] hover:bg-[var(--studio-hover)] text-[10px] font-medium text-[var(--studio-text-secondary)] hover:text-[var(--studio-text)] cursor-pointer truncate"
                  >
                    {lp.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {isVisual && activeTab === "fx" && (
          <div className="flex flex-col gap-3">
            <div>
              <div className="flex items-center justify-between text-[11px] font-semibold text-white/65 mb-1.5">
                <span>Transición de entrada</span>
                {c.transitionIn !== "none" && <button type="button" onClick={() => p.onUpdateClip(c.id, { transitionIn: "none" })} className="text-[10.5px] font-normal text-white/60 hover:text-white cursor-pointer">Quitar</button>}
              </div>
              <div className="grid grid-cols-3 gap-1">
                {TRANSITION_OPTIONS.map((tr) => (
                  <button key={tr.id} type="button" onClick={() => p.onUpdateClip(c.id, { transitionIn: tr.id })} className={`h-7 rounded-[6px] text-[11px] border cursor-pointer transition-colors ${c.transitionIn === tr.id ? "bg-[var(--accent-soft)] text-[var(--studio-text)] border-[var(--accent)] font-medium" : "bg-[var(--studio-elevated)] border-[var(--studio-border)] text-[var(--studio-text-secondary)] hover:bg-[var(--studio-hover)]"}`}>
                    {tr.label}
                  </button>
                ))}
              </div>
              {c.transitionIn !== "none" && (
                <div className="mt-2 flex flex-col gap-2">
                  <PrecisionSlider label="Duración" value={c.transitionDur} min={0.2} max={1.5} step={0.1} defaultValue={0.5} formatValue={(v) => `${v.toFixed(1)}s`} onChange={(transitionDur) => p.onUpdateClip(c.id, { transitionDur })} />
                  {p.onApplyTransitionToAll && findAdjacentCutPairs(project.clips, c.trackId).length > 1 && (
                    <button
                      type="button"
                      onClick={() => p.onApplyTransitionToAll?.(c.trackId, c.transitionIn, c.transitionDur || 0.5)}
                      className="w-full py-1.5 rounded-[6px] border border-[var(--studio-border-strong)] bg-[var(--studio-elevated)] hover:bg-[var(--studio-hover)] text-[11px] font-medium text-[var(--studio-text)] cursor-pointer"
                    >
                      Aplicar a todos los cortes
                    </button>
                  )}
                </div>
              )}
            </div>

            <div>
              <div className="text-[11px] font-semibold text-white/65 mb-1.5">Movimiento suave</div>
              <div className="grid grid-cols-3 gap-1">
                {MOTION_OPTIONS.map((m) => (
                  <button key={m.id} type="button" onClick={() => p.onUpdateClip(c.id, { motion: m.id })} className={`h-7 rounded-[6px] text-[11px] border cursor-pointer transition-colors ${c.motion === m.id ? "bg-[var(--accent-soft)] text-[var(--studio-text)] border-[var(--accent)] font-medium" : "bg-[var(--studio-elevated)] border-[var(--studio-border)] text-[var(--studio-text-secondary)] hover:bg-[var(--studio-hover)]"}`}>
                    {m.label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="text-[11px] font-semibold text-white/65 mb-1.5">Forma</div>
              <div className="grid grid-cols-4 gap-1">
                {MASK_OPTIONS.map((m) => (
                  <button key={m.id} type="button" onClick={() => p.onUpdateClip(c.id, { mask: m.id })} className={`h-7 rounded-[6px] text-[11px] border cursor-pointer transition-colors ${c.mask === m.id ? "bg-[var(--accent-soft)] text-[var(--studio-text)] border-[var(--accent)] font-medium" : "bg-[var(--studio-elevated)] border-[var(--studio-border)] text-[var(--studio-text-secondary)] hover:bg-[var(--studio-hover)]"}`}>
                    {m.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="p-2.5 rounded-[7px] border border-white/10 bg-white/4 flex flex-col gap-2">
              <div className="flex items-center justify-between text-[11.5px] font-medium text-white/90">
                <span className="flex items-center gap-1.5">
                  <Palette className="w-3.5 h-3.5 text-[#38bdf8]" /> Color del clip
                </span>
                {hasClipColorAdjust(c.colorAdjust) && (
                  <button
                    type="button"
                    onClick={() => p.onUpdateClip(c.id, { colorAdjust: null })}
                    className="text-[10.5px] text-white/60 hover:text-white cursor-pointer"
                  >
                    Reset
                  </button>
                )}
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  disabled={Boolean(p.busyAutoEnhance)}
                  onClick={() => p.onAutoEnhanceClip?.(c.id)}
                  className="py-1.5 rounded-[6px] aura-btn-accent disabled:opacity-45 text-[11px] font-medium flex items-center justify-center gap-1 cursor-pointer"
                >
                  <Sparkles className="w-3 h-3" />
                  {p.busyAutoEnhance ? "Analizando…" : "Auto-mejorar"}
                </button>
                <button
                  type="button"
                  onClick={() => p.onOpenColorTab?.()}
                  className="py-1.5 rounded-[6px] border border-[var(--studio-border-strong)] bg-[var(--studio-bg)] hover:bg-[var(--studio-hover)] text-[11px] font-medium text-[var(--studio-text)] cursor-pointer"
                >
                  Ajustar
                </button>
              </div>
              <span className="text-[10.5px] text-[var(--studio-text-muted)] leading-snug">
                {hasClipColorAdjust(c.colorAdjust)
                  ? c.colorAdjust?.autoEnhanced
                    ? "Mejorado automáticamente. Puedes afinar luz y color."
                    : "Este clip tiene ajuste de color propio."
                  : "Corrige solo este clip sin afectar al resto."}
              </span>
            </div>

            {p.onAddBlurRegion && (
              <div className="p-2.5 rounded-[7px] border border-white/10 bg-white/4 flex flex-col gap-1.5">
                <div className="flex items-center justify-between text-[11.5px] font-medium text-white/90">
                  <span className="flex items-center gap-1.5">
                    <EyeOff className="w-3.5 h-3.5 text-[var(--accent-text)]" /> Privacidad
                  </span>
                  {(project.blurRegions?.length ?? 0) > 0 && (
                    <span className="font-mono text-[10.5px] text-[var(--studio-text-muted)]">
                      {project.blurRegions?.length} activa(s)
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={p.onAddBlurRegion}
                  className="w-full py-1.5 rounded-[6px] border border-[var(--studio-border-strong)] bg-[var(--studio-bg)] hover:bg-[var(--studio-hover)] text-[11px] font-medium text-[var(--studio-text)] cursor-pointer"
                >
                  Ocultar / Difuminar área
                </button>
                <span className="text-[10.5px] text-[var(--studio-text-muted)] leading-snug">
                  Tapa contraseñas, correos, placas o rostros directo en el lienzo.
                </span>
              </div>
            )}

            <div className="p-2.5 rounded-[7px] border border-white/10 bg-white/4 flex flex-col gap-2">
              <div className="flex items-center justify-between text-[11.5px] font-medium text-white/90">
                <span className="flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-[var(--accent-text)]" /> Quitar fondo
                </span>
                {c.bgMaskPath && (
                  <button
                    type="button"
                    onClick={() => p.onUpdateClip(c.id, { bgMaskPath: null, bgMaskSourceStart: null, bgMaskSourceDuration: null })}
                    className="text-[10.5px] text-[var(--danger)] hover:underline cursor-pointer"
                  >
                    Restaurar
                  </button>
                )}
              </div>
              <button
                type="button"
                disabled={p.busyBgRemove}
                onClick={p.onRemoveBg}
                className="w-full py-1.5 rounded-[6px] border border-[var(--studio-border-strong)] bg-[var(--studio-bg)] hover:bg-[var(--studio-hover)] disabled:opacity-45 text-[11px] font-medium text-[var(--studio-text)] cursor-pointer"
              >
                {p.busyBgRemove
                  ? "Quitando fondo…"
                  : c.bgMaskPath
                    ? "Actualizar recorte"
                    : "Quitar fondo automáticamente"}
              </button>
              <span className="text-[10.5px] text-[var(--studio-text-muted)] leading-snug">
                {c.bgMaskPath
                  ? "Fondo quitado y listo para exportar."
                  : c.kind === "video"
                    ? "Funciona sin pantalla verde ni internet (máx. 90 s por clip)."
                    : "Funciona sin pantalla verde ni internet."}
              </span>
            </div>

            {c.kind === "video" && (
              <div className="p-2.5 rounded-[7px] border border-white/10 bg-white/4 flex flex-col gap-2">
                <div className="flex items-center justify-between text-[11.5px] font-medium text-white/90">
                  <span>Estabilizar video</span>
                  <Switch
                    label="Estabilizar video al exportar"
                    checked={Boolean(c.stabilize)}
                    onChange={(stabilize) => p.onUpdateClip(c.id, { stabilize })}
                  />
                </div>
                <span className="text-[10.5px] text-[var(--studio-text-muted)] leading-snug -mt-1">
                  Suaviza el temblor de cámara al exportar (sin afectar fluidez al editar).
                </span>
                {p.onDetectScenes && (
                  <button
                    type="button"
                    disabled={Boolean(p.busyScenes)}
                    onClick={() => p.onDetectScenes?.(c.id)}
                    className="w-full py-1.5 rounded-[6px] border border-[var(--studio-border-strong)] bg-[var(--studio-bg)] hover:bg-[var(--studio-hover)] disabled:opacity-45 text-[11px] font-medium text-[var(--studio-text)] flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Scissors className="w-3 h-3 text-[var(--accent-text)]" />
                    {p.busyScenes ? "Analizando escenas…" : "Dividir por cambios de escena"}
                  </button>
                )}
              </div>
            )}

            <div className="p-2.5 rounded-[7px] border border-white/10 bg-white/4 flex flex-col gap-2">
              <div className="flex items-center justify-between text-[11.5px] font-medium text-white/90">
                <span>Pantalla verde (Chroma)</span>
                <Switch label="Quitar color de fondo" checked={c.chromaEnabled} onChange={(chromaEnabled) => p.onUpdateClip(c.id, { chromaEnabled })} />
              </div>
              {c.chromaEnabled && (
                <div className="flex flex-col gap-2 text-[11px] text-[var(--studio-text-secondary)]">
                  <label className="flex items-center justify-between">
                    Color a quitar
                    <input type="color" value={c.chromaColor} onChange={(e) => p.onUpdateClip(c.id, { chromaColor: e.target.value })} className="w-8 h-6 rounded cursor-pointer bg-transparent" />
                  </label>
                  <PrecisionSlider label="Tolerancia" value={c.chromaSimilarity} min={0.05} max={0.55} step={0.01} defaultValue={0.22} formatValue={(v) => `${Math.round(v * 100)}%`} parseInput={(s) => Number(s.replace(/[^0-9.-]/g, "")) / 100} onChange={(chromaSimilarity) => p.onUpdateClip(c.id, { chromaSimilarity })} />
                  <PrecisionSlider label="Bordes suaves" value={c.chromaBlend} min={0} max={0.3} step={0.01} defaultValue={0.08} formatValue={(v) => `${Math.round(v * 100)}%`} parseInput={(s) => Number(s.replace(/[^0-9.-]/g, "")) / 100} onChange={(chromaBlend) => p.onUpdateClip(c.id, { chromaBlend })} />
                </div>
              )}
            </div>
          </div>
        )}

        {isMedia && activeTab === "speed" && (
          <div className="flex flex-col gap-2.5 text-[11px] text-white/65">
            <div className="flex justify-between items-center">
              <span className="font-semibold">Velocidad</span>
              <span className="tabular text-white font-semibold">{c.speed}×</span>
            </div>
            <div className="grid grid-cols-5 gap-1">
              {[0.5, 0.75, 1, 1.5, 2].map((sp) => (
                <button key={sp} type="button" onClick={() => p.onChangeClipSpeed(c.id, sp)} className={`h-7 rounded-[6px] font-mono text-[11px] tabular border cursor-pointer transition-colors ${c.speed === sp ? "bg-[var(--accent-soft)] text-[var(--studio-text)] border-[var(--accent)] font-medium" : "bg-[var(--studio-elevated)] border-[var(--studio-border)] text-[var(--studio-text-secondary)]"}`}>
                  {sp}×
                </button>
              ))}
            </div>
            <PrecisionSlider
              label="Ajuste fino"
              value={c.speed}
              min={0.5}
              max={2}
              step={0.05}
              defaultValue={1}
              formatValue={(v) => `${v.toFixed(2)}×`}
              onChange={(sp) => p.onChangeClipSpeed(c.id, sp)}
            />
            {c.kind === "video" && c.speed < 0.85 && (
              <p className="text-[10.5px] text-[var(--studio-text-muted)] leading-snug -mt-1">
                Cámara lenta: en calidades altas de exportación aplica interpolación de fotogramas (más tiempo de render).
              </p>
            )}
            <div className="pt-2 border-t border-[var(--studio-border)] flex flex-col gap-1.5">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-[11px] text-[var(--studio-text-secondary)]">Velocidad variable</span>
                <span className="text-[10px] text-[var(--studio-text-muted)]">Tono natural</span>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {SPEED_RAMP_PRESETS.map((rp) => (
                  <button
                    key={rp.id}
                    type="button"
                    onClick={() => p.onApplySpeedRamp(rp.id)}
                    className="p-2 rounded-[7px] border border-[var(--studio-border)] bg-[var(--studio-elevated)] hover:bg-[var(--studio-hover)] text-left flex flex-col gap-1 cursor-pointer transition-colors"
                  >
                    <svg viewBox="0 0 48 24" className="w-full h-5" fill="none">
                      <path d={rp.svgPath} stroke="var(--accent)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                    <div className="text-[11px] font-medium text-[var(--studio-text)] leading-none">{rp.label}</div>
                    <div className="text-[10px] text-[var(--studio-text-muted)] leading-none truncate">{rp.desc}</div>
                  </button>
                ))}
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                if (!c.reversed && c.duration * (c.speed || 1) > 45.05) {
                  p.onNotify?.("La reversa admite hasta 45 s por clip. Divide el clip en tramos más cortos antes de activarla.", "error");
                  return;
                }
                p.onUpdateClip(c.id, { reversed: !c.reversed, keyframes: reverseKeyframes(c.keyframes, c.duration) });
              }}
              className={`py-1.5 rounded-[6px] border text-[11.5px] flex items-center justify-center gap-1.5 cursor-pointer ${c.reversed ? "bg-white text-[#09090B] border-white font-semibold" : "bg-white/5 border-white/10 text-white/85 hover:bg-white/10"}`}
            >
              <Rewind className="w-3.5 h-3.5" /> Reversa {c.reversed ? "(activa · máx. 45s)" : "(máx. 45s)"}
            </button>
            {c.kind === "video" && (
              <button type="button" onClick={p.onFreezeFrame} className="py-1.5 rounded-[6px] border border-white/10 bg-white/5 hover:bg-white/10 text-[11.5px] text-white/85 flex items-center justify-center gap-1.5 cursor-pointer">
                <Snowflake className="w-3.5 h-3.5" /> Congelar fotograma (2.5 s)
              </button>
            )}
          </div>
        )}

        {isAudioLike && (!isVisual || activeTab === "audio") && (
          <div className="flex flex-col gap-2.5">
            <div className="flex items-center justify-between text-[11px] text-[var(--studio-text-muted)]">
              <span className="font-semibold uppercase tracking-[0.05em]">Nivel</span>
              <button
                type="button"
                aria-label={c.muted ? "Activar sonido del clip" : "Silenciar clip"}
                aria-pressed={c.muted}
                onClick={() => p.onUpdateClip(c.id, { muted: !c.muted })}
                className={`w-6 h-6 rounded flex items-center justify-center hover:bg-[var(--studio-hover)] cursor-pointer ${c.muted ? "text-[var(--danger)]" : "text-[var(--studio-text-secondary)]"}`}
              >
                {c.muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
              </button>
            </div>
            <ClipVolumeSlider clip={c} onUpdateClip={p.onUpdateClip} />
            <StudioKeyframeStrip clip={c} defaultProp="volume" onUpdateClip={p.onUpdateClip} onSeek={p.onSeek} />
            <div className="grid grid-cols-2 gap-2">
              <PrecisionSlider label="Entrada suave" value={Math.min(c.fadeIn, Math.min(3, Math.max(0.2, Number((c.duration * 0.48).toFixed(2)))))} min={0} max={Math.min(3, Math.max(0.2, Number((c.duration * 0.48).toFixed(2))))} step={0.1} defaultValue={0} formatValue={(v) => `${v.toFixed(1)}s`} onChange={(fadeIn) => p.onUpdateClip(c.id, { fadeIn })} />
              <PrecisionSlider label="Salida suave" value={Math.min(c.fadeOut, Math.min(3, Math.max(0.2, Number((c.duration * 0.48).toFixed(2)))))} min={0} max={Math.min(3, Math.max(0.2, Number((c.duration * 0.48).toFixed(2))))} step={0.1} defaultValue={0} formatValue={(v) => `${v.toFixed(1)}s`} onChange={(fadeOut) => p.onUpdateClip(c.id, { fadeOut })} />
            </div>
            {c.kind === "video" && c.hasEmbeddedAudio && (
              <button type="button" onClick={p.onDetachAudio} className="w-full py-1.5 rounded-[7px] border border-white/12 bg-white/6 hover:bg-white/12 text-[11.5px] text-white flex items-center justify-center gap-1.5 cursor-pointer">
                <Unlink2 className="w-3.5 h-3.5" /> Separar audio
              </button>
            )}
            {c.kind === "audio" && p.onFitAudioToVideo && (
              <button
                type="button"
                onClick={() => p.onFitAudioToVideo?.(c.id)}
                title="Recorta el audio al final del video, añade salida suave y activa el ajuste automático bajo la voz"
                className="w-full py-1.5 rounded-[7px] border border-[var(--accent)]/50 bg-[var(--accent-soft)] hover:brightness-110 text-[11.5px] font-medium text-[var(--studio-text)] flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5 text-[var(--accent-text)]" /> Ajustar al video
              </button>
            )}
            <div className="flex items-center justify-between text-[11px] font-semibold text-white/65 pt-1">
              <span>Estilo de voz</span>
              {(c.voiceEq !== "none" || c.voiceEffect !== "none") && (
                <button type="button" onClick={() => p.onUpdateClip(c.id, { voiceEq: "none", voiceEffect: "none" })} className="text-[10px] font-normal text-white/60 hover:text-white cursor-pointer">Reset</button>
              )}
            </div>
            <div className="grid grid-cols-3 gap-1">
              {VOICE_EQ_OPTIONS.map((eq) => (
                <button key={eq.id} type="button" onClick={() => p.onUpdateClip(c.id, { voiceEq: eq.id })} className={`h-7 rounded-[6px] text-[11px] border cursor-pointer transition-colors ${c.voiceEq === eq.id ? "bg-[var(--accent-soft)] text-[var(--studio-text)] border-[var(--accent)] font-medium" : "bg-[var(--studio-elevated)] border-[var(--studio-border)] text-[var(--studio-text-secondary)] hover:bg-[var(--studio-hover)]"}`}>
                  {eq.label}
                </button>
              ))}
            </div>
            <div className="text-[11px] font-semibold text-white/65">Efecto de voz</div>
            <div className="grid grid-cols-3 gap-1">
              {VOICE_EFFECT_OPTIONS.map((ef) => (
                <button key={ef.id} type="button" onClick={() => p.onUpdateClip(c.id, { voiceEffect: ef.id })} className={`h-7 rounded-[6px] text-[11px] border cursor-pointer transition-colors ${c.voiceEffect === ef.id ? "bg-[var(--accent-soft)] text-[var(--studio-text)] border-[var(--accent)] font-medium" : "bg-[var(--studio-elevated)] border-[var(--studio-border)] text-[var(--studio-text-secondary)] hover:bg-[var(--studio-hover)]"}`}>
                  {ef.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {isTextLike && (
          <div className="flex flex-col gap-2 text-[11px] text-white/65">
            {c.kind === "subtitle" && sameKindSiblings.length > 1 && (
              <div className="flex items-center justify-between gap-1">
                <button
                  type="button"
                  disabled={subIdx <= 0}
                  onClick={() => {
                    const prev = sameKindSiblings[subIdx - 1];
                    if (prev) { p.onSelectClip(prev.id); p.onSeek(prev.timelineStart); }
                  }}
                  className="flex-1 py-1 rounded-[6px] bg-white/5 hover:bg-white/10 disabled:opacity-35 text-[11px] flex items-center justify-center gap-1 cursor-pointer"
                >
                  <ChevronLeft className="w-3 h-3" /> Anterior
                </button>
                <button
                  type="button"
                  disabled={subIdx >= sameKindSiblings.length - 1}
                  onClick={() => {
                    const next = sameKindSiblings[subIdx + 1];
                    if (next) { p.onSelectClip(next.id); p.onSeek(next.timelineStart); }
                  }}
                  className="flex-1 py-1 rounded-[6px] bg-white/5 hover:bg-white/10 disabled:opacity-35 text-[11px] flex items-center justify-center gap-1 cursor-pointer"
                >
                  Siguiente <ChevronRight className="w-3 h-3" />
                </button>
              </div>
            )}
            <label className="flex flex-col gap-1">
              Contenido
              <textarea
                rows={3}
                value={c.text}
                onChange={(e) => {
                  const nextText = e.target.value;
                  p.onUpdateClip(c.id, {
                    text: nextText,
                    words: rebuildWordsForText(c, nextText),
                    ...(c.kind === "subtitle" ? { edited: true } : {}),
                  });
                }}
                className="p-2 rounded-[7px] bg-white/6 border border-white/10 text-[12px] text-white resize-none"
              />
            </label>
            <button type="button" onClick={() => p.onSeek(c.timelineStart)} className="w-full py-1.5 rounded-[6px] bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] text-white/85 flex items-center justify-center gap-1.5 cursor-pointer">
              <Navigation className="w-3 h-3" /> Ir al inicio del texto
            </button>
            {c.kind === "subtitle" && (
              <div className="flex flex-col gap-1">
                <button type="button" disabled={Boolean((project.tracks.find((t) => t.id === "v1") ?? project.tracks.find((t) => t.kind === "video"))?.locked)} onClick={() => p.onCutSubClip(c.id)} className="w-full py-1.5 rounded-[6px] bg-[#ff6b6b]/12 hover:bg-[#ff6b6b]/22 disabled:opacity-35 disabled:cursor-not-allowed border border-[#ff6b6b]/35 text-[11px] text-[#ffb0b0] flex items-center justify-center gap-1.5 cursor-pointer">
                  <Scissors className="w-3 h-3" /> Recortar este tramo del video
                </button>
                <span className="text-[10px] text-[var(--studio-text-muted)] text-center leading-tight">
                  Corta también la imagen y el audio de este momento. Para borrar solo el texto usa «Eliminar».
                </span>
              </div>
            )}
            {c.kind === "text" && (() => {
              const installedFonts = p.fonts && p.fonts.length > 0 ? p.fonts : ["Segoe UI", "Arial", "Impact"];
              const curFont = c.fontFamily || project.subtitleStyle.fontFamily;
              const fontMissing = Boolean(curFont && !installedFonts.includes(curFont));
              const maxTextFade = Math.min(2, Math.max(0.15, Number((c.duration * 0.48).toFixed(2))));
              return (
              <>
                <select
                  value={curFont}
                  onChange={(e) => p.onUpdateClip(c.id, { fontFamily: e.target.value })}
                  aria-label="Tipografía del título"
                  className="px-2 py-1.5 rounded-[6px] bg-white/8 text-[11px] text-white"
                >
                  {fontMissing && (
                    <option value={curFont} className="bg-[#18181c]">{curFont} (no instalada)</option>
                  )}
                  {installedFonts.map((f) => (
                    <option key={f} value={f} className="bg-[#18181c]">{f}</option>
                  ))}
                </select>
                <div className="grid grid-cols-4 gap-1">
                  {([
                    { w: 400, label: "Normal" },
                    { w: 600, label: "Semi" },
                    { w: 700, label: "Negrita" },
                    { w: 800, label: "Extra" },
                  ] as const).map((fw) => (
                    <button
                      key={fw.w}
                      type="button"
                      onClick={() => p.onUpdateClip(c.id, { fontWeight: fw.w })}
                      className={`h-6 rounded-[5px] text-[10.5px] border cursor-pointer ${(c.fontWeight ?? 700) === fw.w ? "bg-[var(--accent-soft)] border-[var(--accent)] text-white font-medium" : "bg-white/5 border-white/10 text-white/70"}`}
                    >
                      {fw.label}
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-3 gap-1">
                  {([
                    { id: "left", label: "Izq." },
                    { id: "center", label: "Centro" },
                    { id: "right", label: "Der." },
                  ] as const).map((al) => (
                    <button
                      key={al.id}
                      type="button"
                      onClick={() => p.onUpdateClip(c.id, { textAlign: al.id })}
                      className={`h-6 rounded-[5px] text-[10.5px] border cursor-pointer ${(c.textAlign ?? "center") === al.id ? "bg-[var(--accent-soft)] border-[var(--accent)] text-white" : "bg-white/5 border-white/10 text-white/70"}`}
                    >
                      {al.label}
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <label className="flex flex-col gap-1">Color<input type="color" value={c.color || "#FFFFFF"} onChange={(e) => p.onUpdateClip(c.id, { color: e.target.value })} className="w-full h-7 rounded cursor-pointer bg-transparent" /></label>
                  <label className="flex flex-col gap-1">Tamaño<input type="number" min={14} max={96} value={fontSizeDraft} onChange={(e) => setFontSizeDraft(e.target.value)} onBlur={() => {
                    const next = parseFinite(fontSizeDraft, c.fontSize, 14, 96);
                    setFontSizeDraft(String(Math.round(next)));
                    if (next !== c.fontSize) p.onUpdateClip(c.id, { fontSize: next });
                  }} onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} className="px-2 py-1 rounded-[6px] bg-white/6 border border-white/10 text-white tabular" /></label>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <label className="flex flex-col gap-1">Fondo<input type="color" value={c.bgColor || "#000000"} onChange={(e) => p.onUpdateClip(c.id, { bgColor: e.target.value })} className="w-full h-6 rounded cursor-pointer bg-transparent" /></label>
                  <PrecisionSlider label="Opac. fondo" value={c.bgOpacity ?? 0.65} min={0} max={1} step={0.05} defaultValue={0.65} formatValue={(v) => `${Math.round(v * 100)}%`} parseInput={(raw) => { const n = Number(raw.replace(/[^0-9.-]/g, "")); return Number.isFinite(n) ? n / 100 : null; }} onChange={(bgOpacity) => p.onUpdateClip(c.id, { bgOpacity })} />
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <PrecisionSlider label="Entrada suave" value={Math.min(c.fadeIn, maxTextFade)} min={0} max={maxTextFade} step={0.05} defaultValue={0} formatValue={(v) => `${v.toFixed(2)}s`} onChange={(fadeIn) => p.onUpdateClip(c.id, { fadeIn })} />
                  <PrecisionSlider label="Salida suave" value={Math.min(c.fadeOut, maxTextFade)} min={0} max={maxTextFade} step={0.05} defaultValue={0} formatValue={(v) => `${v.toFixed(2)}s`} onChange={(fadeOut) => p.onUpdateClip(c.id, { fadeOut })} />
                </div>
                <PrecisionSlider label="Rotación" value={c.rotation} min={0} max={359} step={1} defaultValue={0} formatValue={(v) => `${Math.round(v)}°`} onChange={(rotation) => p.onUpdateClip(c.id, { rotation })} />
                <TextPosSliders clip={c} onUpdateClip={p.onUpdateClip} />
              </>
              );
            })()}
            <StudioKeyframeStrip clip={c} onUpdateClip={p.onUpdateClip} onSeek={p.onSeek} />
          </div>
        )}
      </fieldset>

      <div className="mt-auto pt-2 border-t border-white/8 flex flex-col gap-1.5">
        <button type="button" disabled={trackLocked} onClick={p.onDuplicateClip} className="w-full py-1.5 rounded-[7px] border border-white/12 bg-white/5 hover:bg-white/10 disabled:opacity-35 text-[11.5px] font-medium text-white/90 flex items-center justify-center gap-1.5 cursor-pointer">
          <Copy className="w-3.5 h-3.5" /> Duplicar clip
        </button>
        <div className={c.kind === "subtitle" ? "grid grid-cols-1 gap-1.5" : "grid grid-cols-2 gap-1.5"}>
          <button type="button" disabled={trackLocked} onClick={p.onDeleteClip} className="py-1.5 rounded-[7px] border border-[#ff6b6b]/35 bg-[#ff6b6b]/10 hover:bg-[#ff6b6b]/20 disabled:opacity-35 text-[11px] font-medium text-[#ff8585] flex items-center justify-center gap-1 cursor-pointer">
            <Trash2 className="w-3 h-3" /> {c.kind === "subtitle" ? "Eliminar subtítulo" : "Eliminar"}
          </button>
          {c.kind !== "subtitle" && (
            <button type="button" disabled={trackLocked} onClick={p.onRippleDelete} title="Eliminar y cerrar hueco (Shift+Supr)" className="py-1.5 rounded-[7px] border border-[#ff6b6b]/35 bg-[#ff6b6b]/10 hover:bg-[#ff6b6b]/20 disabled:opacity-35 text-[11px] font-medium text-[#ffb0b0] cursor-pointer">
              Cerrar hueco
            </button>
          )}
        </div>
      </div>
    </aside>
  );
}

function TextPosSliders({ clip: c, onUpdateClip }: { clip: StudioClip; onUpdateClip: (id: string, patch: Partial<StudioClip>) => void }) {
  const hasX = hasKeyframesFor(c, "posX");
  const hasY = hasKeyframesFor(c, "posY");
  if (hasX || hasY) {
    return <AnimatedTextPosSliders clip={c} hasX={hasX} hasY={hasY} onUpdateClip={onUpdateClip} />;
  }
  return (
    <>
      <PrecisionSlider
        label="Posición X"
        value={c.posX}
        min={5}
        max={95}
        step={1}
        defaultValue={50}
        formatValue={(v) => `${Math.round(v)}%`}
        onChange={(posX) => onUpdateClip(c.id, { posX })}
      />
      <PrecisionSlider
        label="Posición Y"
        value={c.posY}
        min={5}
        max={95}
        step={1}
        defaultValue={50}
        formatValue={(v) => `${Math.round(v)}%`}
        onChange={(posY) => onUpdateClip(c.id, { posY })}
      />
    </>
  );
}

function AnimatedTextPosSliders({
  clip: c,
  hasX,
  hasY,
  onUpdateClip,
}: {
  clip: StudioClip;
  hasX: boolean;
  hasY: boolean;
  onUpdateClip: (id: string, patch: Partial<StudioClip>) => void;
}) {
  const ph = usePlayhead();
  const lt = Math.max(0, Math.min(c.duration, ph - c.timelineStart));
  const anim = getAnimatedClipState(c, lt);
  return (
    <>
      <PrecisionSlider
        label="Posición X"
        value={hasX ? anim.posX : c.posX}
        min={5}
        max={95}
        step={1}
        defaultValue={50}
        formatValue={(v) => `${Math.round(v)}%`}
        onChange={(posX) => {
          const curLt = Math.max(0, Math.min(c.duration, getPlayhead() - c.timelineStart));
          onUpdateClip(c.id, hasX ? { posX, keyframes: upsertKeyframe(c.keyframes, { time: curLt, prop: "posX", value: posX }) } : { posX });
        }}
      />
      <PrecisionSlider
        label="Posición Y"
        value={hasY ? anim.posY : c.posY}
        min={5}
        max={95}
        step={1}
        defaultValue={50}
        formatValue={(v) => `${Math.round(v)}%`}
        onChange={(posY) => {
          const curLt = Math.max(0, Math.min(c.duration, getPlayhead() - c.timelineStart));
          onUpdateClip(c.id, hasY ? { posY, keyframes: upsertKeyframe(c.keyframes, { time: curLt, prop: "posY", value: posY }) } : { posY });
        }}
      />
    </>
  );
}
