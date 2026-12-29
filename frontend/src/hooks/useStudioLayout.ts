import { useCallback, useEffect, useRef, useState } from "react";

const LAYOUT_KEY = "aura_studio_layout_v1";
const MIN_PREVIEW_W = 320;
const MIN_SIDE_WIDTH = 230;

export const DEFAULT_LAYOUT = {
  leftWidth: 280,
  rightWidth: 264,
  timelineHeight: 256,
};

type PanelKey = "left" | "right" | "timeline";

interface LayoutState {
  leftWidth: number;
  rightWidth: number;
  timelineHeight: number;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(v)));
}

function clampToViewport(st: LayoutState): LayoutState {
  const maxSides = Math.max(MIN_SIDE_WIDTH * 2, window.innerWidth - MIN_PREVIEW_W);
  const leftWidth = clamp(st.leftWidth, MIN_SIDE_WIDTH, Math.min(420, maxSides - MIN_SIDE_WIDTH));
  const rightWidth = clamp(st.rightWidth, MIN_SIDE_WIDTH, Math.min(400, maxSides - leftWidth));
  const maxTimeline = Math.max(180, Math.min(440, window.innerHeight - 260));
  return { leftWidth, rightWidth, timelineHeight: clamp(st.timelineHeight, 180, maxTimeline) };
}

function loadLayout(): LayoutState {
  try {
    const raw = localStorage.getItem(LAYOUT_KEY);
    if (!raw) return DEFAULT_LAYOUT;
    const parsed = JSON.parse(raw) as Partial<LayoutState>;
    return clampToViewport({
      leftWidth: Number(parsed.leftWidth) || DEFAULT_LAYOUT.leftWidth,
      rightWidth: Number(parsed.rightWidth) || DEFAULT_LAYOUT.rightWidth,
      timelineHeight: Number(parsed.timelineHeight) || DEFAULT_LAYOUT.timelineHeight,
    });
  } catch (err) {
    if (import.meta.env.DEV) console.warn("[studio] loadLayout failed:", err);
    return DEFAULT_LAYOUT;
  }
}

function persistLayout(next: LayoutState): void {
  try {
    localStorage.setItem(LAYOUT_KEY, JSON.stringify(next));
  } catch (err) {
    if (import.meta.env.DEV) console.warn("[studio] persistLayout failed:", err);
  }
}

export function useStudioLayout() {
  const [layout, setLayout] = useState<LayoutState>(loadLayout);
  const [dragging, setDragging] = useState<PanelKey | null>(null);
  const latestRef = useRef<LayoutState>(layout);
  latestRef.current = layout;
  const resizeCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const onResize = () => setLayout((prev) => clampToViewport(prev));
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      resizeCleanupRef.current?.();
      resizeCleanupRef.current = null;
    };
  }, []);

  const startResize = useCallback((panel: PanelKey, e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const targetEl = e.currentTarget as HTMLElement;
    const pointerId = e.pointerId;
    try {
      targetEl.setPointerCapture(pointerId);
    } catch {
      // Synthetic pointer events may not support capture
    }
    resizeCleanupRef.current?.();
    setDragging(panel);
    const startX = e.clientX;
    const startY = e.clientY;
    const init = latestRef.current;

    const cleanup = (commit: boolean) => {
      setDragging(null);
      if (commit) persistLayout(latestRef.current);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("blur", cancel);
      window.removeEventListener("keydown", onKey, true);
      try { targetEl.releasePointerCapture(pointerId); } catch { /* ignore */ }
      if (resizeCleanupRef.current === cancelRef) resizeCleanupRef.current = null;
    };

    const onUp = () => cleanup(true);

    const cancel = () => {
      setLayout(init);
      cleanup(false);
    };
    const cancelRef = () => cleanup(false);
    resizeCleanupRef.current = cancelRef;

    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        cancel();
      }
    };

    const onMove = (ev: PointerEvent) => {
      if (ev.buttons === 0) {
        cleanup(true);
        return;
      }
      setLayout((prev) => {
        const next =
          panel === "left"
            ? clampToViewport({ ...prev, leftWidth: init.leftWidth + (ev.clientX - startX) })
            : panel === "right"
            ? clampToViewport({ ...prev, rightWidth: init.rightWidth - (ev.clientX - startX) })
            : clampToViewport({ ...prev, timelineHeight: init.timelineHeight - (ev.clientY - startY) });
        latestRef.current = next;
        return next;
      });
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("blur", cancel);
    window.addEventListener("keydown", onKey, true);
  }, []);

  const resetPanel = useCallback((panel: PanelKey) => {
    setLayout((prev) => {
      const next =
        panel === "left"
          ? clampToViewport({ ...prev, leftWidth: DEFAULT_LAYOUT.leftWidth })
          : panel === "right"
          ? clampToViewport({ ...prev, rightWidth: DEFAULT_LAYOUT.rightWidth })
          : clampToViewport({ ...prev, timelineHeight: DEFAULT_LAYOUT.timelineHeight });
      persistLayout(next);
      return next;
    });
  }, []);

  const nudgePanel = useCallback((panel: PanelKey, delta: number) => {
    setLayout((prev) => {
      const next =
        panel === "left"
          ? clampToViewport({ ...prev, leftWidth: prev.leftWidth + delta })
          : panel === "right"
          ? clampToViewport({ ...prev, rightWidth: prev.rightWidth + delta })
          : clampToViewport({ ...prev, timelineHeight: prev.timelineHeight + delta });
      persistLayout(next);
      return next;
    });
  }, []);

  return { layout, dragging, startResize, resetPanel, nudgePanel };
}
