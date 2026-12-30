import { memo, useEffect, useRef } from "react";
import { Link2, Sparkles, VolumeX } from "lucide-react";
import { getUniqueKeyframeTimes } from "../lib/studioKeyframes";
import { hasClipColorAdjust } from "../lib/studioColor";
import { FilmstripBackdrop, WaveformBackdrop } from "./StudioClipMedia";
import type { StudioClip, StudioClipKind } from "../types/studio";

const CLIP_STYLE: Record<StudioClipKind, string> = {
  video: "bg-[#172236] border-[#3b82f6]/55 text-[#e8f0ff]",
  image: "bg-[#1e2138] border-[#6366f1]/55 text-[#eceeff]",
  audio: "bg-[#132620] border-[#10b981]/50 text-[#d6f5e8]",
  text: "bg-[#292114] border-[#f59e0b]/50 text-[#faebd0]",
  subtitle: "bg-[#241a30] border-[#a855f7]/50 text-[#efe3fc]",
};

interface StudioTimelineClipProps {
  clip: StudioClip;
  pxPerSec: number;
  selected: boolean;
  isMissing: boolean;
  isLocalOnly?: boolean;
  localUrl?: string;
  isOverlap: boolean;
  locked: boolean;
  linkedMode: boolean;
  isMobile?: boolean;
  onStartDrag: (e: React.PointerEvent, clip: StudioClip, mode: "move" | "trim-l" | "trim-r") => void;
  onTapSelect?: (clipId: string) => void;
  onContextMenu: (e: React.MouseEvent, clipId: string) => void;
  onLongPress?: (clipId: string, x: number, y: number) => void;
  onSeekKeyframe?: (clipId: string, timeSec: number) => void;
  onMoveKeyframe?: (clipId: string, oldTime: number, newTime: number, done: boolean, cancel?: boolean) => void;
  onRemoveKeyframe?: (clipId: string, time: number) => void;
}

export const StudioTimelineClip = memo(function StudioTimelineClip({
  clip: c,
  pxPerSec,
  selected,
  isMissing,
  isLocalOnly = false,
  localUrl,
  isOverlap,
  locked,
  linkedMode,
  isMobile = false,
  onStartDrag,
  onTapSelect,
  onContextMenu,
  onLongPress,
  onSeekKeyframe,
  onMoveKeyframe,
  onRemoveKeyframe,
}: StudioTimelineClipProps) {
  const hasAudioFade = c.kind === "audio" || (c.kind === "video" && c.hasEmbeddedAudio);
  const w = Math.max(isMobile ? 28 : 18, c.duration * pxPerSec);
  // Adaptive handle width: big thumb-friendly handles on mobile, while always reserving
  // a draggable center region on short clips (<= 48px).
  const handleW = isMobile
    ? selected
      ? w <= 48
        ? Math.max(6, Math.floor((w - 16) / 2))
        : 24
      : 0
    : w < 38
      ? 4
      : w < 68
        ? 7
        : 10;
  const kfCleanupRef = useRef<(() => void) | null>(null);
  const lpTimerRef = useRef<number | null>(null);
  const lpStartRef = useRef<{ x: number; y: number; fired: boolean } | null>(null);

  const clearLongPress = () => {
    if (lpTimerRef.current !== null) {
      window.clearTimeout(lpTimerRef.current);
      lpTimerRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      clearLongPress();
      kfCleanupRef.current?.();
      kfCleanupRef.current = null;
    };
  }, []);

  return (
    <div
      data-clip-id={c.id}
      data-clip-kind={c.kind}
      style={{ left: c.timelineStart * pxPerSec, width: w }}
      onPointerDown={(e) => {
        if (isMobile && e.pointerType === "touch") {
          clearLongPress();
          lpStartRef.current = { x: e.clientX, y: e.clientY, fired: false };
          lpTimerRef.current = window.setTimeout(() => {
            lpTimerRef.current = null;
            if (lpStartRef.current) lpStartRef.current.fired = true;
            // Cancel any in-progress touch drag on an already-selected clip before opening menu
            window.dispatchEvent(new PointerEvent("pointercancel", { pointerId: e.pointerId }));
            onLongPress?.(c.id, e.clientX, e.clientY);
          }, 480);
          // Let unselected clips pan horizontally instead of blocking touch scroll
          if (!selected) return;
        }
        onStartDrag(e, c, "move");
      }}
      onPointerMove={(e) => {
        if (lpStartRef.current && lpTimerRef.current !== null) {
          const dx = Math.abs(e.clientX - lpStartRef.current.x);
          const dy = Math.abs(e.clientY - lpStartRef.current.y);
          if (dx > 8 || dy > 8) clearLongPress();
        }
      }}
      onPointerUp={() => clearLongPress()}
      onPointerCancel={() => clearLongPress()}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onContextMenu(e, c.id);
      }}
      onClick={(e) => {
        e.stopPropagation();
        if (lpStartRef.current?.fired) {
          lpStartRef.current.fired = false;
          return;
        }
        if (isMobile && !selected) {
          onTapSelect?.(c.id);
        }
      }}
      className={`group ${isMobile && !selected ? "touch-pan-x" : "touch-none"} absolute top-[2px] bottom-[2px] rounded-[7px] border flex items-center overflow-hidden shadow-[inset_0_1px_0_rgba(255,255,255,0.12)] ${
        locked ? "cursor-not-allowed" : "cursor-grab active:cursor-grabbing"
      } ${
        isMissing ? "bg-[#241c1d] border-[var(--warning)]/65 text-[var(--studio-text)]" : CLIP_STYLE[c.kind]
      } ${
        selected
          ? "ring-[1.5px] ring-[var(--accent-hover)] border-[var(--accent-hover)] z-10 shadow-[0_2px_10px_rgba(0,0,0,0.45)]"
          : isOverlap
            ? "ring-1 ring-[var(--warning)]/75"
            : "hover:brightness-112"
      } ${c.id.startsWith("dup-preview-") ? "opacity-75 ring-1 ring-[var(--warning)]" : ""}`}
    >
      {(c.kind === "video" || c.kind === "image") && <FilmstripBackdrop clip={c} widthPx={w} localUrl={localUrl} localOnly={isLocalOnly} />}
      {c.kind === "audio" && <WaveformBackdrop clip={c} widthPx={w} localOnly={isLocalOnly} localUrl={localUrl} />}
      {c.kind === "video" && c.hasEmbeddedAudio && <WaveformBackdrop clip={c} widthPx={w} compact localOnly={isLocalOnly} localUrl={localUrl} />}

      {c.transitionIn !== "none" && (
        <div
          title={`Transición: ${c.transitionIn} (${c.transitionDur}s)`}
          style={{ width: Math.max(8, Math.min(w * 0.4, c.transitionDur * pxPerSec)) }}
          className="absolute left-0 top-0 bottom-0 bg-gradient-to-r from-[var(--accent)]/55 to-transparent pointer-events-none border-l-2 border-[var(--accent)]"
        />
      )}
      {hasAudioFade && c.fadeIn > 0.05 && (
        <div
          style={{
            width: Math.max(8, Math.min(w * 0.45, c.fadeIn * pxPerSec)),
            clipPath: "polygon(0 0, 100% 0, 0 100%)",
          }}
          className="absolute left-0 top-0 bottom-0 bg-black/50 pointer-events-none"
        />
      )}
      {hasAudioFade && c.fadeOut > 0.05 && (
        <div
          style={{
            width: Math.max(8, Math.min(w * 0.45, c.fadeOut * pxPerSec)),
            clipPath: "polygon(0 0, 100% 0, 100% 100%)",
          }}
          className="absolute right-0 top-0 bottom-0 bg-black/50 pointer-events-none"
        />
      )}

      {!locked && handleW > 0 && (
        <div
          style={{ width: handleW }}
          title="Arrastra para recortar inicio (Alt invierte auto-ajuste)"
          onPointerDown={(e) => {
            clearLongPress();
            onStartDrag(e, c, "trim-l");
          }}
          className={`touch-none relative z-10 h-full shrink-0 cursor-ew-resize flex items-center justify-center transition-colors ${
            selected
              ? "bg-[var(--accent)]/60 hover:bg-[var(--accent)]/90"
              : "hover:bg-[var(--accent)]/70"
          }`}
        >
          {handleW >= 7 && (
            <span
              className={`${isMobile ? "w-[3px] h-6" : "w-[2px] h-3.5"} rounded-full pointer-events-none transition-opacity ${
                selected ? "bg-white opacity-100" : "bg-white/75 opacity-0 group-hover:opacity-100"
              }`}
            />
          )}
        </div>
      )}
      <div className="relative z-10 flex items-center gap-1 px-1 min-w-0 flex-1 pointer-events-none">
        {c.kind === "subtitle" && <Sparkles className="w-2.5 h-2.5 shrink-0 opacity-75" />}
        <span className="text-[11px] font-medium truncate px-1.5 py-[1px] rounded-[4px] bg-[#0b0d12]/88 text-[var(--studio-text)]">
          {c.text || c.name}
        </span>
        {c.muted && (c.kind === "audio" || c.hasEmbeddedAudio) && (
          <VolumeX className="w-2.5 h-2.5 text-[#ff8a8a] shrink-0" />
        )}
        {c.reversed && (
          <span className="font-mono text-[9.5px] font-bold px-1 rounded-[3px] bg-white/90 text-[#09090B] shrink-0">
            REV
          </span>
        )}
        {c.chromaEnabled && (
          <span className="font-mono text-[9.5px] font-bold px-1 rounded-[3px] bg-[#22c55e] text-[#052e16] shrink-0">
            KEY
          </span>
        )}
        {isLocalOnly && !isMissing && (
          <span
            title="Solo en este dispositivo · reproducción local activa"
            className="font-mono text-[8.5px] font-semibold px-1 rounded-[3px] bg-sky-500/80 text-white shrink-0"
          >
            LOCAL
          </span>
        )}
        {hasClipColorAdjust(c.colorAdjust) && (
          <span
            title={c.colorAdjust?.autoEnhanced ? "Color auto-mejorado" : "Color ajustado"}
            className="w-2 h-2 rounded-full bg-[#38bdf8] border border-black/60 shrink-0"
          />
        )}
        {c.linkedClipId && linkedMode && <Link2 className="w-2.5 h-2.5 shrink-0 opacity-80 ml-auto" />}
      </div>
      {!locked && handleW > 0 && (
        <div
          style={{ width: handleW }}
          title="Arrastra para recortar final (Alt invierte auto-ajuste)"
          onPointerDown={(e) => {
            clearLongPress();
            onStartDrag(e, c, "trim-r");
          }}
          className={`touch-none relative z-10 h-full shrink-0 cursor-ew-resize flex items-center justify-center transition-colors ${
            selected
              ? "bg-[var(--accent)]/60 hover:bg-[var(--accent)]/90"
              : "hover:bg-[var(--accent)]/70"
          }`}
        >
          {handleW >= 7 && (
            <span
              className={`${isMobile ? "w-[3px] h-6" : "w-[2px] h-3.5"} rounded-full pointer-events-none transition-opacity ${
                selected ? "bg-white opacity-100" : "bg-white/75 opacity-0 group-hover:opacity-100"
              }`}
            />
          )}
        </div>
      )}
      {getUniqueKeyframeTimes(c).map((kt) => (
        <button
          key={kt.toFixed(3)}
          type="button"
          title={`Punto de animación ${kt.toFixed(2)}s · Arrastra para mover · Clic derecho para quitar`}
          aria-label={`Punto de animación en ${kt.toFixed(2)} segundos`}
          onPointerDown={(e) => {
            if (e.button !== 0 || locked) return;
            e.stopPropagation();
            kfCleanupRef.current?.();
            const startX = e.clientX;
            let moved = false;
            let lastT = kt;
            let finished = false;
            const cleanup = () => {
              window.removeEventListener("pointermove", onMove);
              window.removeEventListener("pointerup", onUp);
              window.removeEventListener("pointercancel", onCancel);
              window.removeEventListener("blur", onCancel);
              window.removeEventListener("keydown", onKeyDown, true);
              if (kfCleanupRef.current === cleanup) kfCleanupRef.current = null;
            };
            const finish = (commit: boolean) => {
              if (finished) return;
              finished = true;
              cleanup();
              if (commit) {
                if (moved) onMoveKeyframe?.(c.id, lastT, lastT, true, false);
                else onSeekKeyframe?.(c.id, c.timelineStart + kt);
              } else if (moved) {
                onMoveKeyframe?.(c.id, lastT, kt, true, true);
              }
            };
            const onMove = (ev: PointerEvent) => {
              if (ev.buttons === 0) {
                finish(true);
                return;
              }
              const dt = (ev.clientX - startX) / Math.max(1, pxPerSec);
              if (Math.abs(dt) > 0.03) moved = true;
              if (moved && onMoveKeyframe) {
                const nt = Math.max(0, Math.min(c.duration, Number((kt + dt).toFixed(2))));
                if (Math.abs(nt - lastT) >= 0.005) {
                  onMoveKeyframe(c.id, lastT, nt, false);
                  lastT = nt;
                }
              }
            };
            const onUp = () => finish(true);
            const onCancel = () => finish(false);
            const onKeyDown = (ev: KeyboardEvent) => {
              if (ev.key === "Escape") {
                ev.preventDefault();
                ev.stopPropagation();
                finish(false);
              }
            };
            kfCleanupRef.current = cleanup;
            window.addEventListener("pointermove", onMove);
            window.addEventListener("pointerup", onUp);
            window.addEventListener("pointercancel", onCancel);
            window.addEventListener("blur", onCancel);
            window.addEventListener("keydown", onKeyDown, true);
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            if (!locked) onRemoveKeyframe?.(c.id, kt);
          }}
          style={{ left: Math.max(0, Math.min(w - (isMobile ? 24 : 10), kt * pxPerSec - (isMobile ? 12 : 4))) }}
          className={`absolute ${isMobile ? "bottom-0 w-6 h-6 flex items-end justify-center pb-[2px] bg-transparent border-0" : "bottom-[2px] w-[8px] h-[8px] rotate-45 bg-[#fbbf24] hover:bg-white border border-black/80 p-0"} z-20 cursor-ew-resize`}
        >
          {isMobile && (
            <span className="w-[9px] h-[9px] rotate-45 bg-[#fbbf24] border border-black/80 pointer-events-none block" />
          )}
        </button>
      ))}
    </div>
  );
});
