import { memo, useEffect, useRef } from "react";
import { usePlayhead } from "../lib/playheadStore";
import type { StudioBlurRegion } from "../types/studio";

type Corner = "nw" | "ne" | "sw" | "se";

interface StudioBlurLayerProps {
  regions: StudioBlurRegion[];
  selectedBlurId: string | null;
  frameRef: React.RefObject<HTMLDivElement | null>;
  onSelectBlur: (id: string) => void;
  onUpdateLive: (id: string, patch: Partial<StudioBlurRegion>) => void;
  onCommit: (id: string, before: StudioBlurRegion, patch: Partial<StudioBlurRegion>) => void;
}

function getBlurStyle(r: StudioBlurRegion): React.CSSProperties {
  if (r.mode === "solid") {
    return { backgroundColor: r.color || "#090a0d" };
  }
  if (r.mode === "pixel") {
    const px = Math.round(7 + r.strength * 2.1);
    const blur = Math.max(6, Math.round(r.strength * 2.4));
    return {
      backdropFilter: `blur(${blur}px) contrast(1.12) saturate(0.95)`,
      WebkitBackdropFilter: `blur(${blur}px) contrast(1.12) saturate(0.95)`,
      backgroundImage: `linear-gradient(to right, rgba(10,12,18,0.28) 1px, transparent 1px), linear-gradient(to bottom, rgba(10,12,18,0.28) 1px, transparent 1px)`,
      backgroundSize: `${px}px ${px}px`,
      backgroundColor: "rgba(18, 20, 26, 0.28)",
    };
  }
  const blurPx = Math.round(4 + r.strength * 2.8);
  return {
    backdropFilter: `blur(${blurPx}px)`,
    WebkitBackdropFilter: `blur(${blurPx}px)`,
    backgroundColor: "rgba(255,255,255,0.03)",
  };
}

export const StudioBlurLayer = memo(function StudioBlurLayer({
  regions,
  selectedBlurId,
  frameRef,
  onSelectBlur,
  onUpdateLive,
  onCommit,
}: StudioBlurLayerProps) {
  const playhead = usePlayhead();
  const cleanupRef = useRef<(() => void) | null>(null);
  const activeCommitRef = useRef<(() => void) | null>(null);
  useEffect(() => () => {
    activeCommitRef.current?.();
    cleanupRef.current?.();
  }, []);

  const active = regions.filter(
    (r) => playhead >= r.start && playhead < r.start + r.duration
  );
  if (active.length === 0) return null;

  const startDrag = (
    e: React.PointerEvent,
    region: StudioBlurRegion,
    mode: "move" | "resize",
    corner: Corner = "se"
  ) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    onSelectBlur(region.id);
    const rect = frameRef.current?.getBoundingClientRect();
    if (!rect || rect.width < 10 || rect.height < 10) return;
    const targetEl = e.currentTarget as HTMLElement;
    const pid = e.pointerId;
    try {
      targetEl.setPointerCapture(pid);
    } catch {
      // Synthetic pointer events may not support capture
    }

    const sx = e.clientX;
    const sy = e.clientY;
    const orig = { ...region };
    let lastPatch: Partial<StudioBlurRegion> | null = null;
    let settled = false;

    const clampCenter = (pos: number, sizePct: number) => {
      // Keep at least 20% of the region inside the canvas so corner handles stay accessible
      const minC = Math.max(0, 20 - sizePct / 2);
      const maxC = Math.min(100, 80 + sizePct / 2);
      const safeMin = Math.min(sizePct / 2, minC);
      const safeMax = Math.max(100 - sizePct / 2, maxC);
      return Math.max(safeMin, Math.min(safeMax, pos));
    };

    const onMove = (ev: PointerEvent) => {
      const dxPct = ((ev.clientX - sx) / rect.width) * 100;
      const dyPct = ((ev.clientY - sy) / rect.height) * 100;
      if (mode === "move") {
        let nx = clampCenter(orig.posX + dxPct, orig.widthPct);
        let ny = clampCenter(orig.posY + dyPct, orig.heightPct);
        if (Math.abs(nx - 50) <= 1.5) nx = 50;
        if (Math.abs(ny - 50) <= 1.5) ny = 50;
        lastPatch = { posX: Number(nx.toFixed(1)), posY: Number(ny.toFixed(1)) };
      } else {
        const signX = corner.includes("w") ? -1 : 1;
        const signY = corner.includes("n") ? -1 : 1;
        // Anchor the opposite edge so resizing against the canvas boundary never shifts it
        const anchorX = orig.posX - (orig.widthPct / 2) * signX;
        const anchorY = orig.posY - (orig.heightPct / 2) * signY;
        const maxW = signX > 0 ? Math.max(4, 100 - anchorX) : Math.max(4, anchorX);
        const maxH = signY > 0 ? Math.max(4, 100 - anchorY) : Math.max(4, anchorY);
        const nw = Math.max(4, Math.min(maxW, orig.widthPct + dxPct * signX));
        const nh = Math.max(4, Math.min(maxH, orig.heightPct + dyPct * signY));
        const cx = anchorX + (nw / 2) * signX;
        const cy = anchorY + (nh / 2) * signY;
        lastPatch = {
          widthPct: Number(nw.toFixed(1)),
          heightPct: Number(nh.toFixed(1)),
          posX: Number(cx.toFixed(1)),
          posY: Number(cy.toFixed(1)),
        };
      }
      onUpdateLive(region.id, lastPatch);
    };

    const cleanup = () => {
      try {
        if (targetEl.hasPointerCapture(pid)) targetEl.releasePointerCapture(pid);
      } catch {
        // Ignore already released capture
      }
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("blur", onCancel);
      window.removeEventListener("keydown", onKey, true);
      cleanupRef.current = null;
      activeCommitRef.current = null;
    };
    const commitIfNeeded = () => {
      if (settled) return;
      settled = true;
      const committed = lastPatch;
      cleanup();
      if (committed) onCommit(region.id, orig, committed);
    };
    const onUp = () => commitIfNeeded();
    const onCancel = () => {
      if (settled) return;
      settled = true;
      cleanup();
      onUpdateLive(region.id, orig);
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        onCancel();
      }
    };
    activeCommitRef.current = commitIfNeeded;
    cleanupRef.current = cleanup;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("blur", onCancel);
    window.addEventListener("keydown", onKey, true);
  };

  return (
    <>
      {active.map((r) => {
        const isSel = r.id === selectedBlurId;
        return (
          <div
            key={r.id}
            onPointerDown={(e) => startDrag(e, r, "move")}
            title={`${r.label || "Área oculta"} (${r.mode === "pixel" ? "Pixelar · exacto al exportar" : r.mode === "solid" ? "Tapar" : "Difuminar"}) — Arrastra para mover`}
            style={{
              left: `${r.posX}%`,
              top: `${r.posY}%`,
              width: `${r.widthPct}%`,
              height: `${r.heightPct}%`,
              transform: "translate(-50%, -50%)",
              ...getBlurStyle(r),
            }}
            className={`touch-none absolute z-[22] cursor-move ${
              r.shape === "circle" ? "rounded-full" : "rounded-[6px]"
            } ${
              isSel
                ? "ring-2 ring-[var(--accent)] border border-white/80"
                : "border border-white/25 hover:border-[var(--accent)]/80"
            }`}
          >
            {isSel && (
              <>
                <span className="pointer-events-none absolute -top-5 left-1/2 -translate-x-1/2 px-1.5 py-0.5 rounded-[4px] bg-[var(--accent)] text-white text-[9.5px] font-semibold whitespace-nowrap shadow">
                  {r.label || "Área oculta"}
                </span>
                {(["nw", "ne", "sw", "se"] as const).map((corner) => (
                  <div
                    key={corner}
                    onPointerDown={(e) => startDrag(e, r, "resize", corner)}
                    className={`touch-none absolute w-9 h-9 flex items-center justify-center ${
                      corner.includes("n") ? "-top-[18px]" : "-bottom-[18px]"
                    } ${corner.includes("w") ? "-left-[18px]" : "-right-[18px]"} ${
                      corner === "nw" || corner === "se" ? "cursor-nwse-resize" : "cursor-nesw-resize"
                    }`}
                  >
                    <span className="w-3.5 h-3.5 sm:w-3 sm:h-3 rounded-[3px] bg-[var(--accent)] border-2 border-white shadow pointer-events-none" />
                  </div>
                ))}
              </>
            )}
          </div>
        );
      })}
    </>
  );
});
