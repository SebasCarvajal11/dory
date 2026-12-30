import { useEffect, useRef } from "react";
import { Check, RotateCcw } from "lucide-react";
import type { StudioClip } from "../types/studio";

interface StudioCropOverlayProps {
  clip: StudioClip;
  locked?: boolean;
  mediaBox?: { left: number; top: number; width: number; height: number } | null;
  onChange: (patch: Partial<StudioClip>) => void;
  onCommit: (before: StudioClip, after: Partial<StudioClip>) => void;
  onDone: () => void;
}

type HandleMode = "move" | "nw" | "ne" | "sw" | "se" | "n" | "s" | "e" | "w";

export function StudioCropOverlay({ clip, locked = false, mediaBox, onChange, onCommit, onDone }: StudioCropOverlayProps) {
  const boxRef = useRef<HTMLDivElement>(null);
  const callbacksRef = useRef({ onChange, onCommit });
  callbacksRef.current = { onChange, onCommit };
  const dragRef = useRef<{
    mode: HandleMode;
    startX: number;
    startY: number;
    before: StudioClip;
    lastPatch: Partial<StudioClip> | null;
    captureEl: HTMLElement | null;
    cx: number;
    cy: number;
    cw: number;
    ch: number;
    rectW: number;
    rectH: number;
  } | null>(null);

  useEffect(() => {
    const cancel = () => {
      const d = dragRef.current;
      dragRef.current = null;
      if (d) {
        callbacksRef.current.onChange({
          cropX: d.before.cropX,
          cropY: d.before.cropY,
          cropW: d.before.cropW,
          cropH: d.before.cropH,
        });
      }
    };

    const onMove = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      const dx = (e.clientX - d.startX) / Math.max(1, d.rectW);
      const dy = (e.clientY - d.startY) / Math.max(1, d.rectH);
      let { cx, cy, cw, ch } = d;
      const minSize = 0.08;

      if (d.mode === "move") {
        cx = Math.max(0, Math.min(1 - cw, d.cx + dx));
        cy = Math.max(0, Math.min(1 - ch, d.cy + dy));
      } else {
        if (d.mode.includes("w")) {
          const clamped = Math.max(-d.cx, Math.min(d.cw - minSize, dx));
          cx = d.cx + clamped;
          cw = d.cw - clamped;
        }
        if (d.mode.includes("e")) cw = Math.max(minSize, Math.min(1 - d.cx, d.cw + dx));
        if (d.mode.includes("n")) {
          const clamped = Math.max(-d.cy, Math.min(d.ch - minSize, dy));
          cy = d.cy + clamped;
          ch = d.ch - clamped;
        }
        if (d.mode.includes("s")) ch = Math.max(minSize, Math.min(1 - d.cy, d.ch + dy));

        // Shift locks aspect ratio while dragging corner handles without bouncing or violating minSize (S-10)
        const isCorner = d.mode.length === 2;
        if (isCorner && e.shiftKey && d.cw > 0 && d.ch > 0) {
          const aspect = d.cw / d.ch;
          const anchorX = d.mode.includes("w") ? d.cx + d.cw : d.cx;
          const anchorY = d.mode.includes("n") ? d.cy + d.ch : d.cy;
          const availW = d.mode.includes("w") ? anchorX : 1 - anchorX;
          const availH = d.mode.includes("n") ? anchorY : 1 - anchorY;
          const maxW = Math.min(availW, availH * aspect);
          const minW = Math.max(minSize, minSize * aspect);
          const targetW = Math.max(minW, Math.min(maxW, Math.max(cw, ch * aspect)));
          const safeW = maxW >= minW ? targetW : maxW;
          const safeH = safeW / aspect;
          cw = safeW;
          ch = safeH;
          cx = d.mode.includes("w") ? anchorX - cw : anchorX;
          cy = d.mode.includes("n") ? anchorY - ch : anchorY;
        }
      }

      const patch: Partial<StudioClip> = {
        cropX: Number(cx.toFixed(4)),
        cropY: Number(cy.toFixed(4)),
        cropW: Number(cw.toFixed(4)),
        cropH: Number(ch.toFixed(4)),
      };
      d.lastPatch = patch;
      callbacksRef.current.onChange(patch);
    };

    const onUp = (e: PointerEvent) => {
      const d = dragRef.current;
      dragRef.current = null;
      if (d?.captureEl) {
        try {
          if (d.captureEl.hasPointerCapture(e.pointerId)) {
            d.captureEl.releasePointerCapture(e.pointerId);
          }
        } catch {
          // Ignore if already released
        }
      }
      if (d?.lastPatch) callbacksRef.current.onCommit(d.before, d.lastPatch);
    };

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && dragRef.current) {
        e.preventDefault();
        e.stopPropagation();
        cancel();
      }
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("blur", cancel);
    window.addEventListener("keydown", onKey, true);
    return () => {
      cancel();
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("blur", cancel);
      window.removeEventListener("keydown", onKey, true);
    };
  }, []);

  const start = (e: React.PointerEvent, mode: HandleMode) => {
    if (e.button !== 0 || locked) return;
    e.stopPropagation();
    const rect = boxRef.current?.getBoundingClientRect();
    if (!rect || rect.width < 10 || rect.height < 10) return;
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      // Synthetic pointer events may not support capture
    }
    dragRef.current = {
      mode,
      startX: e.clientX,
      startY: e.clientY,
      before: clip,
      lastPatch: null,
      captureEl: e.currentTarget as HTMLElement,
      cx: clip.cropX,
      cy: clip.cropY,
      cw: clip.cropW,
      ch: clip.cropH,
      rectW: rect.width,
      rectH: rect.height,
    };
  };

  const containerStyle: React.CSSProperties = mediaBox
    ? { left: mediaBox.left, top: mediaBox.top, width: mediaBox.width, height: mediaBox.height }
    : { inset: 0 };

  return (
    <div className="absolute inset-0 z-30 select-none">
      <div ref={boxRef} style={containerStyle} className="absolute overflow-visible">
        <div
          onPointerDown={(e) => start(e, "move")}
          style={{
            left: `${clip.cropX * 100}%`,
            top: `${clip.cropY * 100}%`,
            width: `${clip.cropW * 100}%`,
            height: `${clip.cropH * 100}%`,
            boxShadow: "0 0 0 9999px rgba(0,0,0,0.58)",
          }}
          className="touch-none absolute border border-white/90 cursor-move"
        >
          <div className="absolute inset-0 pointer-events-none">
            <div className="absolute left-1/3 top-0 bottom-0 w-px bg-white/25" />
            <div className="absolute left-2/3 top-0 bottom-0 w-px bg-white/25" />
            <div className="absolute top-1/3 left-0 right-0 h-px bg-white/25" />
            <div className="absolute top-2/3 left-0 right-0 h-px bg-white/25" />
          </div>

          {(["nw", "ne", "sw", "se"] as const).map((h) => (
            <div
              key={h}
              onPointerDown={(e) => start(e, h)}
              title="Arrastra para recortar · Shift mantiene proporción"
              className={`touch-none absolute w-9 h-9 flex items-center justify-center ${
                h.includes("n") ? "-top-[18px]" : "-bottom-[18px]"
              } ${h.includes("w") ? "-left-[18px]" : "-right-[18px]"} ${
                h === "nw" || h === "se" ? "cursor-nwse-resize" : "cursor-nesw-resize"
              }`}
            >
              <span className="w-4 h-4 sm:w-3.5 sm:h-3.5 bg-[var(--accent)] border-2 border-white rounded-[3px] shadow pointer-events-none" />
            </div>
          ))}
          {(["n", "s", "e", "w"] as const).map((h) => (
            <div
              key={h}
              onPointerDown={(e) => start(e, h)}
              title="Arrastra este borde para recortar"
              className={`touch-none absolute flex items-center justify-center ${
                h === "n" || h === "s"
                  ? `w-11 h-7 left-1/2 -translate-x-1/2 cursor-ns-resize ${h === "n" ? "-top-[14px]" : "-bottom-[14px]"}`
                  : `w-7 h-11 top-1/2 -translate-y-1/2 cursor-ew-resize ${h === "w" ? "-left-[14px]" : "-right-[14px]"}`
              }`}
            >
              <span
                className={`bg-white border border-[var(--accent)] rounded-full pointer-events-none ${
                  h === "n" || h === "s" ? "w-7 h-1.5" : "w-1.5 h-7"
                }`}
              />
            </div>
          ))}
        </div>
      </div>

      <div className="absolute bottom-3 left-1/2 -translate-x-1/2 flex items-center gap-1.5 px-2 py-1.5 rounded-[10px] bg-[#121216]/95 border border-white/15 backdrop-blur-md max-w-[calc(100%-16px)]">
        <button
          type="button"
          disabled={locked}
          onClick={() => onCommit(clip, { cropX: 0, cropY: 0, cropW: 1, cropH: 1 })}
          className="h-8 sm:h-7 px-2.5 rounded-[6px] text-[11.5px] text-white/85 hover:bg-white/10 disabled:opacity-35 disabled:cursor-not-allowed flex items-center gap-1 cursor-pointer whitespace-nowrap"
        >
          <RotateCcw className="w-3.5 h-3.5" /> Restablecer
        </button>
        <button
          type="button"
          onClick={onDone}
          className="aura-btn-accent h-8 sm:h-7 px-3 text-[12px] flex items-center gap-1 cursor-pointer whitespace-nowrap"
        >
          <Check className="w-3.5 h-3.5" /> Listo
        </button>
      </div>
    </div>
  );
}
