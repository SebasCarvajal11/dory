import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { POPOVER_MOTION } from "../lib/motion";
import {
  ArrowLeftToLine,
  Camera,
  ChevronDown,
  Copy,
  EyeOff,
  Flag,
  Gauge,
  Images,
  Link2,
  Magnet,
  Mic,
  Minus,
  MoreHorizontal,
  Music2,
  Plus,
  Redo2,
  Scissors,
  SlidersHorizontal,
  Snowflake,
  Sparkles,
  Trash2,
  Undo2,
  Unlink2,
  Video,
  Wand2,
  X,
} from "lucide-react";
import { PrecisionSlider } from "./ui/PrecisionSlider";
import { Switch } from "./ui/Switch";
import { AUTO_CUT_PRESETS, getAutoCutPreset, type AutoCutStyleId } from "../lib/studioAutoCut";

interface StudioTimelineToolbarProps {
  hasSelected: boolean;
  selectedLocked: boolean;
  selectedIsVideo: boolean;
  canDetach: boolean;
  hasAnyVideo: boolean;
  hasAnyImages?: boolean;
  hasAnyAudio: boolean;
  linkedMode: boolean;
  rippleMode?: boolean;
  v1GapCount?: number;
  v1GapTotalSec?: number;
  v1Locked?: boolean;
  canUndo: boolean;
  canRedo: boolean;
  busyAutoCut: boolean;
  busyHook?: boolean;
  busyBeats: boolean;
  busyVoiceover?: boolean;
  busyProxy?: boolean;
  busyScenes?: boolean;
  isRecordingVoice: boolean;
  voiceCountdown?: number | null;
  rangeIn: number | null;
  rangeOut: number | null;
  beatCount: number;
  pxPerSec: number;
  isMobile?: boolean;
  onOpenTracksSheet?: () => void;
  autoCutDb: number;
  autoCutMinSec: number;
  autoCutPunchIn: boolean;
  autoCutStyle?: AutoCutStyleId;
  autoCutAutoDb?: boolean;
  autoCutLeadPad?: number;
  autoCutTailPad?: number;
  autoCutMinKeep?: number;
  autoCutMicroFade?: number;
  onAutoCutDbChange: (v: number) => void;
  onAutoCutMinSecChange: (v: number) => void;
  onAutoCutPunchInChange: (v: boolean) => void;
  onAutoCutStyleChange?: (id: AutoCutStyleId) => void;
  onAutoCutAutoDbChange?: (v: boolean) => void;
  onAutoCutLeadPadChange?: (v: number) => void;
  onAutoCutTailPadChange?: (v: number) => void;
  onAutoCutMinKeepChange?: (v: number) => void;
  onAutoCutMicroFadeChange?: (v: number) => void;
  onDetectHook: () => void;
  onSplit: () => void;
  onDuplicate: () => void;
  onDetachAudio: () => void;
  onDelete: () => void;
  onRippleDelete: () => void;
  onFreezeFrame: () => void;
  onDramaticZoom?: () => void;
  onBleepAtPlayhead?: () => void;
  onSetRangeIn: () => void;
  onSetRangeOut: () => void;
  onClearRange: () => void;
  onToggleLinked: () => void;
  onToggleRippleMode?: () => void;
  onCompactGaps?: () => void;
  onAutoCut: () => void;
  onDetectBeats: () => void;
  onClearBeats: () => void;
  onCaptureThumb: () => void;
  onAddBlurRegion?: () => void;
  onAddChapter?: () => void;
  onOpenSlideshow?: () => void;
  onGenerateProxies?: () => void;
  onDetectScenes?: () => void;
  onOpenRecorder?: () => void;
  onToggleVoiceover: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onZoomOut: () => void;
  onFitZoom: () => void;
  onZoomIn: () => void;
}

const BTN =
  "h-7 px-2 rounded-[6px] hover:bg-[var(--studio-hover)] disabled:opacity-35 text-[11.5px] font-medium text-[var(--studio-text)] flex items-center gap-1.5 cursor-pointer transition-colors shrink-0";

export function StudioTimelineToolbar(p: StudioTimelineToolbarProps) {
  const [autoCutOpen, setAutoCutOpen] = useState(false);
  const [autoCutFineOpen, setAutoCutFineOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [menuPos, setMenuPos] = useState<{ left: number; top: number }>({ left: 12, top: 0 });
  const autoCutRef = useRef<HTMLButtonElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!autoCutOpen && !moreOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setAutoCutOpen(false);
        setMoreOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [autoCutOpen, moreOpen]);

  const openAnchored = (
    btn: HTMLButtonElement | null,
    width: number,
    estHeight: number,
    openFn: (v: boolean) => void,
    closeOther: () => void
  ) => {
    closeOther();
    if (btn) {
      const r = btn.getBoundingClientRect();
      const left = Math.max(8, Math.min(window.innerWidth - width - 8, r.left));
      const maxH = Math.min(estHeight, window.innerHeight - 64);
      const rawTop = r.top - maxH > 52 ? r.top - maxH - 6 : r.bottom + 6;
      const top = Math.max(52, Math.min(window.innerHeight - maxH - 8, rawTop));
      setMenuPos({ left, top });
    }
    openFn(true);
  };

  const hasRange = p.rangeIn !== null || p.rangeOut !== null;
  const canAutoCut = p.hasSelected && !p.selectedLocked && p.selectedIsVideo && !p.busyAutoCut;
  const zoomPct = Math.round((p.pxPerSec / 64) * 100);

  return (
    <div className="h-[44px] md:h-[42px] shrink-0 px-2 md:px-2.5 flex items-center justify-between gap-1.5 md:gap-2 border-b border-[var(--studio-border)] bg-[var(--studio-panel)] relative z-20">
      <div
        className="flex items-center gap-1 md:gap-0.5 min-w-0 overflow-x-auto no-scrollbar pr-2"
        style={{
          WebkitMaskImage: "linear-gradient(to right, black calc(100% - 14px), transparent 100%)",
          maskImage: "linear-gradient(to right, black calc(100% - 14px), transparent 100%)",
        }}
      >
        {p.isMobile && p.onOpenTracksSheet && (
          <button
            type="button"
            onClick={p.onOpenTracksSheet}
            className="h-8 px-2.5 mr-0.5 rounded-[7px] bg-[var(--studio-elevated)] border border-[var(--studio-border-strong)] text-[11.5px] font-medium text-[var(--studio-text)] flex items-center gap-1.5 shrink-0 active:scale-95"
          >
            <SlidersHorizontal className="w-3.5 h-3.5 text-[var(--accent-text)]" />
            Pistas
          </button>
        )}
        {!p.isMobile && (
          <>
            <button type="button" onClick={p.onSplit} disabled={!p.hasSelected || p.selectedLocked} title="Dividir en cabezal (S)" className={BTN}>
              <Scissors className="w-3.5 h-3.5 text-[var(--studio-text-secondary)]" /> Dividir
            </button>
            <button type="button" onClick={p.onDuplicate} disabled={!p.hasSelected || p.selectedLocked} title="Duplicar clip (Ctrl+D)" className={BTN}>
              <Copy className="w-3.5 h-3.5 text-[var(--studio-text-secondary)]" /> Duplicar
            </button>
            <button
              type="button"
              onClick={p.onDelete}
              disabled={!p.hasSelected || p.selectedLocked}
              title="Eliminar clip (Supr)"
              className="h-7 px-2 rounded-[6px] hover:bg-[var(--danger-soft)] disabled:opacity-35 text-[11.5px] font-medium text-[var(--danger)] flex items-center gap-1.5 cursor-pointer transition-colors shrink-0"
            >
              <Trash2 className="w-3.5 h-3.5" /> Eliminar
            </button>
            <button type="button" onClick={p.onRippleDelete} disabled={!p.hasSelected || p.selectedLocked} title="Eliminar y cerrar hueco (Shift+Supr)" className={BTN}>
              <ArrowLeftToLine className="w-3.5 h-3.5 text-[var(--danger)]" /> <span className="hidden lg:inline">Cerrar hueco</span>
            </button>
          </>
        )}
        {(p.v1GapCount ?? 0) > 0 && p.onCompactGaps && (
          <button
            type="button"
            disabled={p.v1Locked}
            onClick={p.onCompactGaps}
            title={
              p.v1Locked
                ? "Desbloquea la pista principal (V1) para ajustar la cinta"
                : `Cerrar todos los espacios vacíos en la cinta principal (${p.v1GapCount} hueco(s), −${(p.v1GapTotalSec ?? 0).toFixed(1)} s)`
            }
            className="h-8 md:h-7 px-2 rounded-[6px] bg-amber-500/15 hover:bg-amber-500/25 disabled:opacity-40 disabled:cursor-not-allowed border border-amber-500/35 text-[11.5px] font-medium text-amber-200 flex items-center gap-1.5 cursor-pointer transition-colors shrink-0"
          >
            <ArrowLeftToLine className="w-3.5 h-3.5 text-amber-300" />
            {p.isMobile ? p.v1GapCount : `Ajustar cinta (${p.v1GapCount})`}
          </button>
        )}

        {!p.isMobile && (
          <>
            <span className="w-px h-4 bg-[var(--studio-border)] mx-1.5 shrink-0" aria-hidden="true" />

            <div className="flex items-center rounded-[7px] bg-[var(--studio-bg)] border border-[var(--studio-border)] p-0.5 shrink-0">
              <button
                type="button"
                onClick={p.onSetRangeIn}
                title="Marcar inicio de exportación (I)"
                className={`h-6 px-2 rounded-[5px] text-[11px] font-medium cursor-pointer transition-colors ${
                  p.rangeIn !== null
                    ? "bg-[var(--accent-soft)] text-[var(--studio-text)]"
                    : "hover:bg-[var(--studio-hover)] text-[var(--studio-text-secondary)]"
                }`}
              >
                Inicio
              </button>
              <button
                type="button"
                onClick={p.onSetRangeOut}
                title="Marcar fin de exportación (O)"
                className={`h-6 px-2 rounded-[5px] text-[11px] font-medium cursor-pointer transition-colors ${
                  p.rangeOut !== null
                    ? "bg-[var(--accent-soft)] text-[var(--studio-text)]"
                    : "hover:bg-[var(--studio-hover)] text-[var(--studio-text-secondary)]"
                }`}
              >
                Fin
              </button>
              {hasRange && (
                <button
                  type="button"
                  onClick={p.onClearRange}
                  title="Limpiar rango"
                  aria-label="Limpiar rango"
                  className="w-6 h-6 rounded-[5px] flex items-center justify-center hover:bg-[var(--studio-hover)] text-[var(--studio-text-secondary)] cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          </>
        )}

        <button
          ref={autoCutRef}
          type="button"
          aria-haspopup="dialog"
          aria-expanded={autoCutOpen}
          onClick={() =>
            autoCutOpen
              ? setAutoCutOpen(false)
              : openAnchored(autoCutRef.current, 286, autoCutFineOpen ? 465 : 295, setAutoCutOpen, () => setMoreOpen(false))
          }
          title="Quitar silencios automáticamente"
          className={`h-8 md:h-7 px-2 rounded-[6px] text-[11.5px] font-medium flex items-center gap-1 cursor-pointer transition-colors shrink-0 ${
            autoCutOpen || p.busyAutoCut
              ? "bg-[var(--accent-soft)] text-[var(--studio-text)]"
              : "hover:bg-[var(--studio-hover)] text-[var(--studio-text)]"
          }`}
        >
          <Wand2 className="w-3.5 h-3.5 text-[var(--studio-text-secondary)]" />
          <span className={p.isMobile ? "hidden min-[400px]:inline" : ""}>
            {p.busyAutoCut ? "…" : "Silencios"}
          </span>
          {!p.isMobile && <ChevronDown className="w-3 h-3 text-[var(--studio-text-muted)]" />}
        </button>

        <button
          type="button"
          disabled={p.busyVoiceover}
          onClick={p.onToggleVoiceover}
          className={`h-8 md:h-7 px-2 rounded-[6px] text-[11.5px] font-medium flex items-center gap-1 cursor-pointer disabled:opacity-50 transition-colors shrink-0 ${
            p.isRecordingVoice || p.voiceCountdown !== null && p.voiceCountdown !== undefined
              ? "bg-[var(--danger-fill)] text-white"
              : "hover:bg-[var(--studio-hover)] text-[var(--studio-text)]"
          }`}
          title={
            p.voiceCountdown
              ? `Preparando micrófono (${p.voiceCountdown}) — Clic para cancelar`
              : "Grabar voz en off desde el cabezal"
          }
          aria-label={
            p.voiceCountdown
              ? `Cancelando cuenta atrás ${p.voiceCountdown}`
              : p.isRecordingVoice
                ? "Detener grabación de voz"
                : "Grabar voz en off"
          }
        >
          <Mic className="w-3.5 h-3.5" />
          <span className={p.isMobile ? "hidden min-[430px]:inline" : ""}>
            {p.busyVoiceover
              ? "…"
              : p.voiceCountdown
                ? `${p.voiceCountdown}s`
                : p.isRecordingVoice
                  ? "Parar"
                  : "Voz"}
          </span>
        </button>

        <button
          ref={moreRef}
          type="button"
          aria-haspopup="menu"
          aria-expanded={moreOpen}
          onClick={() =>
            moreOpen
              ? setMoreOpen(false)
              : openAnchored(moreRef.current, 220, 390, setMoreOpen, () => setAutoCutOpen(false))
          }
          title="Más acciones"
          aria-label="Más acciones del timeline"
          className={`h-8 md:h-7 px-2 rounded-[6px] text-[11.5px] font-medium flex items-center gap-1 cursor-pointer transition-colors shrink-0 ${
            moreOpen || p.beatCount > 0
              ? "bg-[var(--studio-elevated)] text-[var(--studio-text)]"
              : "hover:bg-[var(--studio-hover)] text-[var(--studio-text-secondary)]"
          }`}
        >
          <MoreHorizontal className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Más</span>
          {p.beatCount > 0 && <span className="w-1.5 h-1.5 rounded-full bg-[var(--warning)]" />}
        </button>
      </div>

      <div className="flex items-center gap-0.5 md:gap-1 shrink-0">
        {!p.isMobile && p.onToggleRippleMode && (
          <button
            type="button"
            aria-pressed={Boolean(p.rippleMode)}
            onClick={p.onToggleRippleMode}
            className={`h-7 px-2 rounded-[6px] text-[11.5px] font-medium flex items-center gap-1.5 cursor-pointer transition-colors border ${
              p.rippleMode
                ? "bg-[var(--accent-soft)] text-[var(--studio-text)] border-[var(--accent-border)]"
                : "hover:bg-[var(--studio-hover)] text-[var(--studio-text-secondary)] border-transparent"
            }`}
            title="Auto-ajustar cinta: al eliminar o recortar en Video principal se cierran los huecos y se sincronizan las pistas (Alt invierte temporalmente)"
          >
            <Magnet className="w-3.5 h-3.5" />
            <span className="hidden xl:inline">{p.rippleMode ? "Auto-ajustar" : "Huecos libres"}</span>
          </button>
        )}
        {!p.isMobile && (
          <>
            <button
              type="button"
              aria-pressed={p.linkedMode}
              onClick={p.onToggleLinked}
              className={`h-7 px-2 rounded-[6px] text-[11.5px] font-medium flex items-center gap-1.5 cursor-pointer transition-colors border ${
                p.linkedMode
                  ? "bg-[var(--accent-soft)] text-[var(--studio-text)] border-[var(--accent-border)]"
                  : "hover:bg-[var(--studio-hover)] text-[var(--studio-text-secondary)] border-transparent"
              }`}
              title="Mover video y audio juntos o por separado"
            >
              <Link2 className="w-3.5 h-3.5" />
              <span className="hidden lg:inline">{p.linkedMode ? "Enlazados" : "Sueltos"}</span>
            </button>
            <span className="w-px h-4 bg-[var(--studio-border)] mx-0.5" aria-hidden="true" />
          </>
        )}
        <button
          type="button"
          onClick={p.onUndo}
          disabled={!p.canUndo}
          title="Deshacer (Ctrl+Z)"
          aria-label="Deshacer"
          className="w-8 h-8 md:w-7 md:h-7 rounded-[6px] flex items-center justify-center hover:bg-[var(--studio-hover)] disabled:opacity-30 text-[var(--studio-text-secondary)] hover:text-[var(--studio-text)] cursor-pointer"
        >
          <Undo2 className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={p.onRedo}
          disabled={!p.canRedo}
          title="Rehacer (Ctrl+Y)"
          aria-label="Rehacer"
          className="w-8 h-8 md:w-7 md:h-7 rounded-[6px] flex items-center justify-center hover:bg-[var(--studio-hover)] disabled:opacity-30 text-[var(--studio-text-secondary)] hover:text-[var(--studio-text)] cursor-pointer"
        >
          <Redo2 className="w-3.5 h-3.5" />
        </button>
        <span className="w-px h-4 bg-[var(--studio-border)] mx-0.5" aria-hidden="true" />
        {!p.isMobile && (
          <button
            type="button"
            onClick={p.onZoomOut}
            aria-label="Alejar zoom del timeline"
            title="Alejar zoom"
            className="w-7 h-7 lg:w-6 lg:h-6 rounded-[6px] flex items-center justify-center hover:bg-[var(--studio-hover)] text-[var(--studio-text-secondary)] hover:text-[var(--studio-text)] cursor-pointer"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
        )}
        <button
          type="button"
          onClick={p.onFitZoom}
          title="Ajustar línea de tiempo al ancho disponible"
          className="h-8 md:h-7 lg:h-6 px-1.5 md:px-2 rounded-[6px] hover:bg-[var(--studio-hover)] font-mono text-[11px] font-medium tabular text-[var(--studio-text-secondary)] hover:text-[var(--studio-text)] cursor-pointer min-w-[42px] text-center"
        >
          {zoomPct}%
        </button>
        {!p.isMobile && (
          <button
            type="button"
            onClick={p.onZoomIn}
            aria-label="Acercar zoom del timeline"
            title="Acercar zoom"
            className="w-7 h-7 lg:w-6 lg:h-6 rounded-[6px] flex items-center justify-center hover:bg-[var(--studio-hover)] text-[var(--studio-text-secondary)] hover:text-[var(--studio-text)] cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      <AnimatePresence>
        {autoCutOpen && (
          <>
            <div className={`fixed inset-0 z-[950] ${p.isMobile ? "bg-black/45" : ""}`} onClick={() => setAutoCutOpen(false)} />
            <motion.div
              {...(p.isMobile
                ? { initial: { y: "100%" }, animate: { y: 0 }, exit: { y: "100%" }, transition: { duration: 0.22, ease: [0.16, 1, 0.3, 1] as const } }
                : POPOVER_MOTION)}
              role="dialog"
              aria-label="Quitar silencios"
              style={
                p.isMobile
                  ? { paddingBottom: "calc(16px + env(safe-area-inset-bottom, 0px))" }
                  : { left: menuPos.left, top: menuPos.top }
              }
              className={
                p.isMobile
                  ? "fixed inset-x-0 bottom-0 z-[960] max-h-[80dvh] overflow-y-auto studio-scroll rounded-t-[18px] border-t border-[var(--studio-border-strong)] bg-[var(--studio-elevated)] p-4 shadow-[0_-18px_48px_rgba(0,0,0,0.65)] flex flex-col gap-3"
                  : "fixed z-[960] w-[286px] max-h-[82vh] overflow-y-auto studio-scroll rounded-[11px] border border-[var(--studio-border-strong)] bg-[var(--studio-elevated)] p-3.5 shadow-[var(--shadow-float)] flex flex-col gap-2.5"
              }
            >
              {p.isMobile && <div className="mx-auto -mt-1 mb-0.5 h-1 w-10 rounded-full bg-white/22 shrink-0" />}
              <div className="flex items-center justify-between gap-1.5 text-[12px] font-semibold text-[var(--studio-text)]">
                <span className="flex items-center gap-1.5">
                  <SlidersHorizontal className="w-3.5 h-3.5 text-[var(--accent)]" /> Cortes naturales
                </span>
                <span className="text-[10px] font-normal text-[var(--studio-text-muted)]">Anti-click</span>
              </div>
              {p.onAutoCutStyleChange && (
                <div className="flex flex-col gap-1">
                  <div className="grid grid-cols-3 gap-1">
                    {AUTO_CUT_PRESETS.map((pr) => {
                      const active = (p.autoCutStyle ?? "balanced") === pr.id;
                      return (
                        <button
                          key={pr.id}
                          type="button"
                          onClick={() => p.onAutoCutStyleChange?.(pr.id)}
                          className={`h-7 rounded-[6px] text-[11px] border cursor-pointer transition-colors ${
                            active
                              ? "bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--studio-text)] font-medium"
                              : "bg-[var(--studio-bg)] border-[var(--studio-border)] text-[var(--studio-text-secondary)] hover:bg-[var(--studio-hover)]"
                          }`}
                        >
                          {pr.label}
                        </button>
                      );
                    })}
                  </div>
                  <span className="text-[10.5px] text-[var(--studio-text-muted)]">
                    {getAutoCutPreset(p.autoCutStyle ?? "balanced").desc}
                  </span>
                </div>
              )}
              {p.onAutoCutAutoDbChange && (
                <div className="flex items-center justify-between gap-2 text-[11.5px] text-[var(--studio-text-secondary)]">
                  <span>Detectar ruido automático</span>
                  <Switch label="Detectar ruido automático" checked={p.autoCutAutoDb ?? true} onChange={p.onAutoCutAutoDbChange} />
                </div>
              )}
              <div className="flex items-center justify-between gap-2 text-[11.5px] text-[var(--studio-text-secondary)]">
                <span>Zoom sutil en cortes</span>
                <Switch label="Zoom sutil en cortes" checked={p.autoCutPunchIn} onChange={p.onAutoCutPunchInChange} />
              </div>
              <button
                type="button"
                onClick={() => {
                  const nextFine = !autoCutFineOpen;
                  setAutoCutFineOpen(nextFine);
                  if (autoCutRef.current) {
                    const r = autoCutRef.current.getBoundingClientRect();
                    const estH = Math.min(nextFine ? 480 : 295, window.innerHeight - 64);
                    const left = Math.max(8, Math.min(window.innerWidth - 286 - 8, r.left));
                    const rawTop = r.top - estH > 52 ? r.top - estH - 6 : r.bottom + 6;
                    const top = Math.max(52, Math.min(window.innerHeight - estH - 8, rawTop));
                    setMenuPos({ left, top });
                  }
                }}
                className="flex items-center justify-between text-[11px] text-[var(--studio-text-muted)] hover:text-[var(--studio-text)] cursor-pointer pt-0.5"
              >
                <span>Ajuste fino</span>
                <ChevronDown className={`w-3.5 h-3.5 transition-transform ${autoCutFineOpen ? "rotate-180" : ""}`} />
              </button>
              {autoCutFineOpen && (
                <div className="flex flex-col gap-2.5 p-2 rounded-[7px] bg-[var(--studio-bg)] border border-[var(--studio-border)]">
                  {!(p.autoCutAutoDb ?? true) && (
                    <PrecisionSlider
                      label="Sensibilidad"
                      value={p.autoCutDb}
                      min={-50}
                      max={-15}
                      step={1}
                      defaultValue={-32}
                      formatValue={(v) => `${v} dB`}
                      onChange={p.onAutoCutDbChange}
                    />
                  )}
                  <PrecisionSlider
                    label="Pausa mínima"
                    value={p.autoCutMinSec}
                    min={0.25}
                    max={2}
                    step={0.05}
                    defaultValue={0.5}
                    formatValue={(v) => `${v.toFixed(2)} s`}
                    onChange={p.onAutoCutMinSecChange}
                  />
                  {p.onAutoCutLeadPadChange && (
                    <PrecisionSlider
                      label="Aire al empezar"
                      value={p.autoCutLeadPad ?? 0.09}
                      min={0.02}
                      max={0.35}
                      step={0.01}
                      defaultValue={0.09}
                      formatValue={(v) => `${Math.round(v * 1000)} ms`}
                      onChange={p.onAutoCutLeadPadChange}
                    />
                  )}
                  {p.onAutoCutTailPadChange && (
                    <PrecisionSlider
                      label="Aire al terminar"
                      value={p.autoCutTailPad ?? 0.17}
                      min={0.04}
                      max={0.45}
                      step={0.01}
                      defaultValue={0.17}
                      formatValue={(v) => `${Math.round(v * 1000)} ms`}
                      onChange={p.onAutoCutTailPadChange}
                    />
                  )}
                  {p.onAutoCutMinKeepChange && (
                    <PrecisionSlider
                      label="Mínimo hablado"
                      value={p.autoCutMinKeep ?? 0.4}
                      min={0.2}
                      max={1.2}
                      step={0.05}
                      defaultValue={0.4}
                      formatValue={(v) => `${v.toFixed(2)} s`}
                      onChange={p.onAutoCutMinKeepChange}
                    />
                  )}
                  {p.onAutoCutMicroFadeChange && (
                    <PrecisionSlider
                      label="Suavizado anti-click"
                      value={p.autoCutMicroFade ?? 0.035}
                      min={0.01}
                      max={0.08}
                      step={0.005}
                      defaultValue={0.035}
                      formatValue={(v) => `${Math.round(v * 1000)} ms`}
                      onChange={p.onAutoCutMicroFadeChange}
                    />
                  )}
                </div>
              )}
              <button
                type="button"
                disabled={!canAutoCut}
                onClick={() => {
                  setAutoCutOpen(false);
                  p.onAutoCut();
                }}
                className="aura-btn-accent w-full py-1.5 text-[12px] cursor-pointer"
              >
                {canAutoCut ? "Recortar silencios" : "Selecciona un video"}
              </button>
              <button
                type="button"
                disabled={!p.hasSelected || !p.selectedIsVideo || p.busyHook}
                onClick={() => {
                  setAutoCutOpen(false);
                  p.onDetectHook();
                }}
                className="w-full py-1.5 rounded-[7px] border border-[var(--studio-border-strong)] bg-[var(--studio-bg)] hover:bg-[var(--studio-hover)] disabled:opacity-35 text-[11.5px] font-medium text-[var(--studio-text)] flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5 text-[var(--accent)]" />
                {p.busyHook ? "Analizando…" : "Buscar mejor inicio (3 s)"}
              </button>
            </motion.div>
          </>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {moreOpen && (
          <>
            <div className={`fixed inset-0 z-[950] ${p.isMobile ? "bg-black/45" : ""}`} onClick={() => setMoreOpen(false)} />
            <motion.div
              {...(p.isMobile
                ? { initial: { y: "100%" }, animate: { y: 0 }, exit: { y: "100%" }, transition: { duration: 0.22, ease: [0.16, 1, 0.3, 1] as const } }
                : POPOVER_MOTION)}
              role="menu"
              aria-label="Más acciones del timeline"
              style={
                p.isMobile
                  ? { paddingBottom: "calc(12px + env(safe-area-inset-bottom, 0px))" }
                  : { left: menuPos.left, top: menuPos.top }
              }
              className={
                p.isMobile
                  ? "fixed inset-x-0 bottom-0 z-[960] max-h-[75dvh] overflow-y-auto studio-scroll rounded-t-[18px] border-t border-[var(--studio-border-strong)] bg-[var(--studio-elevated)] p-2.5 shadow-[0_-18px_48px_rgba(0,0,0,0.65)] flex flex-col gap-0.5 [&_button]:min-h-[42px] [&_button]:text-[13.5px]"
                  : "fixed z-[960] w-[220px] max-h-[82vh] overflow-y-auto studio-scroll rounded-[10px] border border-[var(--studio-border-strong)] bg-[var(--studio-elevated)] p-1 shadow-[var(--shadow-float)] flex flex-col"
              }
            >
              {p.isMobile && (
                <>
                  <div className="mx-auto mb-1.5 mt-0.5 h-1 w-10 rounded-full bg-white/22 shrink-0" />
                  <div className="px-2.5 pb-1.5 flex items-center justify-between border-b border-[var(--studio-border)] mb-1">
                    <span className="text-[12.5px] font-semibold text-[var(--studio-text)]">Más herramientas</span>
                    <button type="button" onClick={() => setMoreOpen(false)} aria-label="Cerrar menú" className="min-h-0 h-8 w-8 rounded-lg flex items-center justify-center text-[var(--studio-text-secondary)]">
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5 px-1 pb-2 border-b border-[var(--studio-border)] mb-1">
                    <button type="button" onClick={() => { p.onSetRangeIn(); setMoreOpen(false); }} className={`px-3 rounded-[8px] border text-[12px] font-medium flex items-center justify-center ${p.rangeIn !== null ? "bg-[var(--accent-soft)] border-[var(--accent)] text-white" : "bg-[var(--studio-bg)] border-[var(--studio-border)] text-[var(--studio-text)]"}`}>
                      Marcar inicio
                    </button>
                    <button type="button" onClick={() => { p.onSetRangeOut(); setMoreOpen(false); }} className={`px-3 rounded-[8px] border text-[12px] font-medium flex items-center justify-center ${p.rangeOut !== null ? "bg-[var(--accent-soft)] border-[var(--accent)] text-white" : "bg-[var(--studio-bg)] border-[var(--studio-border)] text-[var(--studio-text)]"}`}>
                      Marcar fin
                    </button>
                    {hasRange && (
                      <button type="button" onClick={() => { p.onClearRange(); setMoreOpen(false); }} className="col-span-2 px-3 rounded-[8px] bg-white/6 text-[12px] text-[var(--studio-text-secondary)]">
                        Limpiar rango de exportación
                      </button>
                    )}
                    {p.onToggleRippleMode && (
                      <button type="button" onClick={() => { p.onToggleRippleMode?.(); }} className={`px-3 rounded-[8px] border text-[12px] flex items-center justify-center gap-1.5 ${p.rippleMode ? "bg-[var(--accent-soft)] border-[var(--accent)] text-white" : "bg-[var(--studio-bg)] border-[var(--studio-border)] text-[var(--studio-text-secondary)]"}`}>
                        <Magnet className="w-3.5 h-3.5" /> Auto-ajustar
                      </button>
                    )}
                    <button type="button" onClick={() => p.onToggleLinked()} className={`px-3 rounded-[8px] border text-[12px] flex items-center justify-center gap-1.5 ${p.linkedMode ? "bg-[var(--accent-soft)] border-[var(--accent)] text-white" : "bg-[var(--studio-bg)] border-[var(--studio-border)] text-[var(--studio-text-secondary)]"}`}>
                      <Link2 className="w-3.5 h-3.5" /> Enlazados
                    </button>
                  </div>
                </>
              )}
              <button type="button" role="menuitem" disabled={!p.canDetach} onClick={() => { setMoreOpen(false); p.onDetachAudio(); }} className="px-2.5 py-1.5 rounded-[6px] hover:bg-[var(--studio-hover)] disabled:opacity-35 text-[12px] text-[var(--studio-text)] flex items-center gap-2 cursor-pointer text-left">
                <Unlink2 className="w-3.5 h-3.5 text-[var(--studio-text-muted)]" /> Separar audio
              </button>
              <button type="button" role="menuitem" disabled={!p.hasAnyVideo} onClick={() => { setMoreOpen(false); p.onFreezeFrame(); }} className="px-2.5 py-1.5 rounded-[6px] hover:bg-[var(--studio-hover)] disabled:opacity-35 text-[12px] text-[var(--studio-text)] flex items-center gap-2 cursor-pointer text-left">
                <Snowflake className="w-3.5 h-3.5 text-[var(--studio-text-muted)]" /> Congelar fotograma
              </button>
              {p.onDramaticZoom && (
                <button type="button" role="menuitem" disabled={!p.hasSelected || !p.selectedIsVideo || p.selectedLocked} onClick={() => { setMoreOpen(false); p.onDramaticZoom?.(); }} className="px-2.5 py-1.5 rounded-[6px] hover:bg-[var(--studio-hover)] disabled:opacity-35 text-[12px] text-[var(--studio-text)] flex items-center gap-2 cursor-pointer text-left">
                  <Sparkles className="w-3.5 h-3.5 text-[var(--accent)]" /> Zoom dramático aquí
                </button>
              )}
              {p.onBleepAtPlayhead && (
                <button type="button" role="menuitem" onClick={() => { setMoreOpen(false); p.onBleepAtPlayhead?.(); }} className="px-2.5 py-1.5 rounded-[6px] hover:bg-[var(--studio-hover)] text-[12px] text-[var(--studio-text)] flex items-center gap-2 cursor-pointer text-left">
                  <Music2 className="w-3.5 h-3.5 text-[#f59e0b]" /> Censurar («Piiii»)
                </button>
              )}
              {p.onAddBlurRegion && (
                <button type="button" role="menuitem" onClick={() => { setMoreOpen(false); p.onAddBlurRegion?.(); }} className="px-2.5 py-1.5 rounded-[6px] hover:bg-[var(--studio-hover)] text-[12px] text-[var(--studio-text)] flex items-center gap-2 cursor-pointer text-left">
                  <EyeOff className="w-3.5 h-3.5 text-[var(--accent)]" /> Ocultar área (difuminar)
                </button>
              )}
              {p.onAddChapter && (
                <button type="button" role="menuitem" onClick={() => { setMoreOpen(false); p.onAddChapter?.(); }} className="px-2.5 py-1.5 rounded-[6px] hover:bg-[var(--studio-hover)] text-[12px] text-[var(--studio-text)] flex items-center justify-between gap-2 cursor-pointer text-left">
                  <span className="flex items-center gap-2"><Flag className="w-3.5 h-3.5 text-[#34d399]" /> Marcar capítulo</span>
                  <span className="font-mono text-[10.5px] text-[var(--studio-text-muted)]">M</span>
                </button>
              )}
              {p.onOpenSlideshow && (
                <button type="button" role="menuitem" disabled={!p.hasAnyImages} onClick={() => { setMoreOpen(false); p.onOpenSlideshow?.(); }} className="px-2.5 py-1.5 rounded-[6px] hover:bg-[var(--studio-hover)] disabled:opacity-35 text-[12px] text-[var(--studio-text)] flex items-center gap-2 cursor-pointer text-left">
                  <Images className="w-3.5 h-3.5 text-[#c084fc]" /> Presentación de fotos
                </button>
              )}
              <div className="h-px bg-[var(--studio-border)] my-1" role="separator" />
              <button type="button" role="menuitem" disabled={p.busyBeats || !p.hasAnyAudio} onClick={() => { setMoreOpen(false); p.onDetectBeats(); }} className="px-2.5 py-1.5 rounded-[6px] hover:bg-[var(--studio-hover)] disabled:opacity-35 text-[12px] text-[var(--studio-text)] flex items-center gap-2 cursor-pointer text-left">
                <Music2 className={`w-3.5 h-3.5 ${p.beatCount > 0 ? "text-[var(--warning)]" : "text-[var(--studio-text-muted)]"}`} />
                {p.busyBeats ? "Detectando ritmo…" : p.beatCount > 0 ? `Actualizar ritmo (${p.beatCount})` : "Detectar ritmo"}
              </button>
              {p.beatCount > 0 && (
                <button type="button" role="menuitem" onClick={() => { setMoreOpen(false); p.onClearBeats(); }} className="px-2.5 py-1.5 rounded-[6px] hover:bg-[var(--studio-hover)] text-[12px] text-[var(--warning)] flex items-center gap-2 cursor-pointer text-left">
                  <X className="w-3.5 h-3.5" /> Limpiar marcas de ritmo
                </button>
              )}
              <button type="button" role="menuitem" disabled={!p.hasAnyVideo} onClick={() => { setMoreOpen(false); p.onCaptureThumb(); }} className="px-2.5 py-1.5 rounded-[6px] hover:bg-[var(--studio-hover)] disabled:opacity-35 text-[12px] text-[var(--studio-text)] flex items-center gap-2 cursor-pointer text-left">
                <Camera className="w-3.5 h-3.5 text-[var(--studio-text-muted)]" /> Capturar miniatura
              </button>
              {p.onGenerateProxies && (
                <button type="button" role="menuitem" disabled={!p.hasAnyVideo || p.busyProxy} onClick={() => { setMoreOpen(false); p.onGenerateProxies?.(); }} className="px-2.5 py-1.5 rounded-[6px] hover:bg-[var(--studio-hover)] disabled:opacity-35 text-[12px] text-[var(--studio-text)] flex items-center gap-2 cursor-pointer text-left">
                  <Gauge className="w-3.5 h-3.5 text-[var(--studio-text-muted)]" />
                  {p.busyProxy ? "Creando copias ligeras…" : "Modo fluido (copias ligeras)"}
                </button>
              )}
              {p.onDetectScenes && (
                <button type="button" role="menuitem" disabled={!p.hasSelected || !p.selectedIsVideo || p.selectedLocked || p.busyScenes} onClick={() => { setMoreOpen(false); p.onDetectScenes?.(); }} className="px-2.5 py-1.5 rounded-[6px] hover:bg-[var(--studio-hover)] disabled:opacity-35 text-[12px] text-[var(--studio-text)] flex items-center gap-2 cursor-pointer text-left">
                  <Scissors className="w-3.5 h-3.5 text-[var(--studio-text-muted)]" />
                  {p.busyScenes ? "Detectando escenas…" : "Dividir por escenas"}
                </button>
              )}
              {p.onOpenRecorder && (
                <>
                  <div className="h-px bg-[var(--studio-border)] my-1" role="separator" />
                  <button type="button" role="menuitem" onClick={() => { setMoreOpen(false); p.onOpenRecorder?.(); }} className="px-2.5 py-1.5 rounded-[6px] hover:bg-[var(--studio-hover)] text-[12px] text-[var(--studio-text)] flex items-center gap-2 cursor-pointer text-left">
                    <Video className="w-3.5 h-3.5 text-[var(--accent)]" /> Grabar pantalla / cámara
                  </button>
                </>
              )}
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </div>
  );
}
