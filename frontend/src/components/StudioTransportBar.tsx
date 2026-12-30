import { memo, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { POPOVER_MOTION } from "../lib/motion";
import {
  ChevronLeft,
  ChevronRight,
  Grid3x3,
  Pause,
  Play,
  Repeat,
  Shield,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from "lucide-react";
import { ASPECT_OPTIONS } from "../lib/editorPresets";
import { getPlayhead, usePlayhead } from "../lib/playheadStore";
import type { StudioProject } from "../types/studio";

interface StudioTransportBarProps {
  totalDur: number;
  fps: number;
  aspect: StudioProject["aspect"];
  playing: boolean;
  looping?: boolean;
  playbackRate?: number;
  previewQuality?: "full" | "half" | "quarter";
  safeZones: boolean;
  showGuides: boolean;
  masterVolume: number;
  masterMuted: boolean;
  onTogglePlay: () => void;
  onToggleLoop?: () => void;
  onChangePreviewQuality?: (q: "full" | "half" | "quarter") => void;
  onSeek: (sec: number) => void;
  onChangeAspect: (aspect: StudioProject["aspect"]) => void;
  onToggleSafeZones: () => void;
  onToggleGuides: () => void;
  onMasterVolumeChange: (v: number) => void;
  onToggleMasterMute: () => void;
}

function formatTimecodeFrames(sec: number, fps: number): string {
  const s = Number.isFinite(sec) && sec > 0 ? sec : 0;
  const safeFps = Math.max(12, Math.round(fps || 30));
  const m = Math.floor(s / 60);
  const rem = Math.floor(s % 60);
  const f = Math.min(safeFps - 1, Math.floor((s - Math.floor(s)) * safeFps + 1e-6));
  return `${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}:${String(f).padStart(2, "0")}`;
}

function TransportTimecode({ totalDur, fps }: { totalDur: number; fps: number }) {
  const currentTime = usePlayhead();
  return (
    <span className="font-mono text-[11.5px] font-medium tabular text-[var(--studio-text)] whitespace-nowrap">
      {formatTimecodeFrames(currentTime, fps)}{" "}
      <span className="text-[var(--studio-text-muted)]">/ {formatTimecodeFrames(totalDur, fps)}</span>
    </span>
  );
}

export const StudioTransportBar = memo(function StudioTransportBar(p: StudioTransportBarProps) {
  const [aspectOpen, setAspectOpen] = useState(false);
  const [aspectMenuPos, setAspectMenuPos] = useState<{ left: number; top: number }>({ left: 12, top: 0 });
  const aspectBtnRef = useRef<HTMLButtonElement>(null);
  const frameStep = 1 / Math.max(15, p.fps || 30);
  const activeAspectLabel = ASPECT_OPTIONS.find((a) => a.id === p.aspect)?.label ?? p.aspect;

  const toggleAspectMenu = () => {
    if (aspectOpen) {
      setAspectOpen(false);
      return;
    }
    const r = aspectBtnRef.current?.getBoundingClientRect();
    if (r) {
      const w = 148;
      const estH = ASPECT_OPTIONS.length * 36 + 12;
      const left = Math.max(8, Math.min(window.innerWidth - w - 8, r.right - w));
      const top = Math.max(52, r.top - estH > 48 ? r.top - estH - 6 : r.bottom + 6);
      setAspectMenuPos({ left, top });
    }
    setAspectOpen(true);
  };

  useEffect(() => {
    if (!aspectOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setAspectOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [aspectOpen]);

  return (
    <div
      className="no-scrollbar mt-2 md:mt-2.5 w-full max-w-[780px] px-2.5 md:px-3 py-1.5 rounded-full border border-white/12 bg-[#0f141f]/94 shadow-[inset_0_1px_0_rgba(255,255,255,0.09),0_12px_30px_-10px_rgba(0,0,0,0.85)] backdrop-blur-xl flex flex-nowrap items-center justify-between gap-x-1.5 md:gap-x-2 overflow-x-auto min-w-0"
      style={{
        WebkitMaskImage: "linear-gradient(to right, black calc(100% - 12px), transparent 100%)",
        maskImage: "linear-gradient(to right, black calc(100% - 12px), transparent 100%)",
      }}
    >
      <div className="flex items-center gap-0.5 md:gap-1 shrink-0">
        <button
          type="button"
          onClick={() => p.onSeek(0)}
          title="Ir al inicio"
          aria-label="Ir al inicio"
          className="hidden sm:flex w-6 h-6 rounded-[6px] items-center justify-center hover:bg-[var(--studio-hover)] text-[var(--studio-text-secondary)] hover:text-[var(--studio-text)] cursor-pointer transition-colors"
        >
          <SkipBack className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => p.onSeek(Math.max(0, getPlayhead() - frameStep))}
          title="Cuadro anterior"
          aria-label="Cuadro anterior"
          className="w-8 h-8 md:w-6 md:h-6 rounded-[7px] flex items-center justify-center hover:bg-[var(--studio-hover)] text-[var(--studio-text-secondary)] hover:text-[var(--studio-text)] cursor-pointer transition-colors"
        >
          <ChevronLeft className="w-4 h-4 md:w-3.5 md:h-3.5" />
        </button>
        <button
          type="button"
          onClick={p.onTogglePlay}
          title="Reproducir / Pausar (Espacio)"
          aria-label={p.playing ? "Pausar" : "Reproducir"}
          className="w-10 h-10 md:w-8 md:h-8 rounded-full bg-white text-[#070a10] shadow-[0_6px_18px_-4px_rgba(255,255,255,0.28)] flex items-center justify-center hover:opacity-92 active:scale-[0.94] transition-[opacity,transform] cursor-pointer mx-0.5"
        >
          {p.playing ? <Pause className="w-4 h-4 md:w-3.5 md:h-3.5 fill-current" /> : <Play className="w-4 h-4 md:w-3.5 md:h-3.5 ml-0.5 fill-current" />}
        </button>
        <button
          type="button"
          onClick={() => p.onSeek(Math.min(p.totalDur, getPlayhead() + frameStep))}
          title="Cuadro siguiente"
          aria-label="Cuadro siguiente"
          className="w-8 h-8 md:w-6 md:h-6 rounded-[6px] flex items-center justify-center hover:bg-[var(--studio-hover)] text-[var(--studio-text-secondary)] hover:text-[var(--studio-text)] cursor-pointer"
        >
          <ChevronRight className="w-4 h-4 md:w-3.5 md:h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => p.onSeek(p.totalDur)}
          title="Ir al final"
          aria-label="Ir al final"
          className="hidden sm:flex w-6 h-6 rounded-[6px] items-center justify-center hover:bg-[var(--studio-hover)] text-[var(--studio-text-secondary)] hover:text-[var(--studio-text)] cursor-pointer"
        >
          <SkipForward className="w-3.5 h-3.5" />
        </button>
        <span className="w-px h-4 bg-[var(--studio-border)] mx-1 shrink-0" aria-hidden="true" />
        <TransportTimecode totalDur={p.totalDur} fps={p.fps} />
        {p.playbackRate !== undefined && p.playbackRate !== 1 && (
          <span className="ml-1 font-mono text-[10.5px] font-semibold px-1.5 py-0.5 rounded bg-[var(--accent-soft)] text-[var(--accent-text)] tabular">
            {`${p.playbackRate}×`}
          </span>
        )}
        {p.onToggleLoop && (
          <button
            type="button"
            onClick={p.onToggleLoop}
            title="Reproducir en bucle"
            aria-label="Reproducir en bucle"
            aria-pressed={Boolean(p.looping)}
            className={`ml-0.5 w-8 h-8 md:w-7 md:h-7 lg:w-6 lg:h-6 rounded-[6px] flex items-center justify-center cursor-pointer transition-colors shrink-0 ${
              p.looping
                ? "bg-[var(--accent-soft)] text-[var(--accent-text)]"
                : "hover:bg-[var(--studio-hover)] text-[var(--studio-text-secondary)] hover:text-[var(--studio-text)]"
            }`}
          >
            <Repeat className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      <div className="flex items-center gap-1 shrink-0">
        {p.onChangePreviewQuality && (
          <button
            type="button"
            onClick={() => {
              const order = ["full", "half", "quarter"] as const;
              const idx = order.indexOf(p.previewQuality ?? "full");
              p.onChangePreviewQuality?.(order[(idx + 1) % order.length]);
            }}
            title="Calidad de vista previa (no afecta exportación)"
            aria-label="Calidad de vista previa"
            className="h-8 md:h-7 lg:h-6 px-2 lg:px-1.5 rounded-[6px] bg-[var(--studio-elevated)] hover:bg-[var(--studio-hover)] border border-[var(--studio-border)] font-mono text-[10.5px] font-medium text-[var(--studio-text-secondary)] hover:text-[var(--studio-text)] cursor-pointer whitespace-nowrap"
          >
            {p.previewQuality === "quarter" ? "¼" : p.previewQuality === "half" ? "½" : "1:1"}
          </button>
        )}
        <div className="relative">
          <button
            ref={aspectBtnRef}
            type="button"
            aria-haspopup="menu"
            aria-expanded={aspectOpen}
            onClick={toggleAspectMenu}
            title="Cambiar proporción del lienzo"
            className="h-8 md:h-7 lg:h-6 px-2 rounded-[6px] bg-[var(--studio-elevated)] hover:bg-[var(--studio-hover)] border border-[var(--studio-border)] text-[11px] font-medium text-[var(--studio-text)] cursor-pointer whitespace-nowrap"
          >
            {activeAspectLabel}
          </button>
          <AnimatePresence>
            {aspectOpen && (
              <>
                <div className="fixed inset-0 z-[950]" onClick={() => setAspectOpen(false)} />
                <motion.div
                  {...POPOVER_MOTION}
                  role="menu"
                  aria-label="Proporción del lienzo"
                  style={{ left: aspectMenuPos.left, top: aspectMenuPos.top }}
                  className="fixed z-[960] w-[148px] rounded-[10px] border border-[var(--studio-border-strong)] bg-[var(--studio-elevated)] p-1 shadow-[var(--shadow-float)] origin-bottom-right"
                >
                  {ASPECT_OPTIONS.map((a) => (
                    <button
                      key={a.id}
                      type="button"
                      role="menuitemradio"
                      aria-checked={p.aspect === a.id}
                      onClick={() => {
                        p.onChangeAspect(a.id);
                        setAspectOpen(false);
                      }}
                      className={`w-full min-h-[36px] lg:min-h-0 text-left px-2.5 py-2 lg:py-1.5 rounded-[6px] text-[12px] lg:text-[11.5px] cursor-pointer ${
                        p.aspect === a.id
                          ? "bg-[var(--accent-soft)] text-[var(--studio-text)] font-medium"
                          : "text-[var(--studio-text-secondary)] hover:bg-[var(--studio-hover)] hover:text-[var(--studio-text)]"
                      }`}
                    >
                      {a.label}
                    </button>
                  ))}
                </motion.div>
              </>
            )}
          </AnimatePresence>
        </div>

        <button
          type="button"
          onClick={p.onToggleSafeZones}
          title="Zonas seguras (Reels / TikTok / Shorts)"
          aria-label="Zonas seguras"
          aria-pressed={p.safeZones}
          className={`w-8 h-8 md:w-7 md:h-7 lg:w-6 lg:h-6 rounded-[6px] flex items-center justify-center cursor-pointer transition-colors ${
            p.safeZones
              ? "bg-[var(--accent-soft)] text-[var(--accent-text)]"
              : "hover:bg-[var(--studio-hover)] text-[var(--studio-text-secondary)]"
          }`}
        >
          <Shield className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={p.onToggleGuides}
          title="Guías de tercios y centro"
          aria-label="Guías de encuadre"
          aria-pressed={p.showGuides}
          className={`w-8 h-8 md:w-7 md:h-7 lg:w-6 lg:h-6 rounded-[6px] flex items-center justify-center cursor-pointer transition-colors ${
            p.showGuides
              ? "bg-[var(--accent-soft)] text-[var(--accent-text)]"
              : "hover:bg-[var(--studio-hover)] text-[var(--studio-text-secondary)]"
          }`}
        >
          <Grid3x3 className="w-3.5 h-3.5" />
        </button>

        <span className="w-px h-4 bg-[var(--studio-border)] mx-0.5 shrink-0" aria-hidden="true" />

        <button
          type="button"
          onClick={p.onToggleMasterMute}
          title={p.masterMuted ? "Activar sonido de vista previa" : "Silenciar vista previa"}
          aria-label={p.masterMuted ? "Activar sonido de vista previa" : "Silenciar vista previa"}
          aria-pressed={p.masterMuted}
          className={`w-8 h-8 md:w-7 md:h-7 lg:w-6 lg:h-6 rounded-[6px] flex items-center justify-center cursor-pointer transition-colors ${
            p.masterMuted
              ? "text-[var(--danger)] hover:bg-[var(--studio-hover)]"
              : "text-[var(--studio-text-secondary)] hover:bg-[var(--studio-hover)] hover:text-[var(--studio-text)]"
          }`}
        >
          {p.masterMuted || p.masterVolume <= 0.01 ? (
            <VolumeX className="w-3.5 h-3.5" />
          ) : (
            <Volume2 className="w-3.5 h-3.5" />
          )}
        </button>
        <div className="hidden sm:flex relative items-center w-[62px] h-6 touch-none">
          <div className="w-full h-[3px] rounded-full bg-[var(--studio-track)] overflow-hidden">
            <div
              className="h-full rounded-full bg-[var(--accent)]"
              style={{ width: `${Math.round((p.masterMuted ? 0 : p.masterVolume) * 100)}%` }}
            />
          </div>
          <span
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-[10px] h-[10px] rounded-full bg-[var(--studio-text)] border border-black/45"
            style={{ left: `${Math.round((p.masterMuted ? 0 : p.masterVolume) * 100)}%` }}
          />
          <input
            id="studio-preview-volume"
            name="preview-volume"
            type="range"
            min={0}
            max={1}
            step={0.05}
            aria-label="Volumen de vista previa"
            value={p.masterMuted ? 0 : p.masterVolume}
            onChange={(e) => p.onMasterVolumeChange(Number(e.target.value))}
            className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
          />
        </div>
      </div>
    </div>
  );
});
