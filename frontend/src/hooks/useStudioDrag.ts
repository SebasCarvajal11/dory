import { useCallback, useEffect, useRef, useState } from "react";
import type { StudioSubStyle } from "../types/studio";

export type StudioDragPayload =
  | {
      type: "media-asset";
      src: string;
      name: string;
      kind: "video" | "image" | "audio";
      duration?: number;
      width?: number;
      height?: number;
      hasAudio?: boolean;
    }
  | {
      type: "text-template";
      name: string;
      text: string;
      fontSize: number;
      posX?: number;
      posY: number;
      color: string;
      bgColor?: string;
      bgOpacity?: number;
      fontWeight?: number;
      textAlign?: "left" | "center" | "right";
      duration?: number;
      fadeIn?: number;
      fadeOut?: number;
    }
  | {
      type: "subtitle-style";
      label: string;
      style: Partial<StudioSubStyle>;
    }
  | {
      type: "filter-preset";
      id: string;
      label: string;
    };

export interface StudioDropTarget {
  zone: string;
  trackId?: string;
  trackKind?: string;
  trackLocked?: boolean;
  clipId?: string;
  clipKind?: string;
  clientX: number;
  clientY: number;
  altKey: boolean;
  rect: DOMRect;
}

export interface ActiveDragState {
  payload: StudioDragPayload;
  clientX: number;
  clientY: number;
  altKey: boolean;
  target: StudioDropTarget | null;
}

export function resolveDropTarget(clientX: number, clientY: number, altKey: boolean): StudioDropTarget | null {
  const el = document.elementFromPoint(clientX, clientY) as HTMLElement | null;
  if (!el) return null;
  const clipEl = el.closest<HTMLElement>("[data-clip-id]");
  const zoneEl = el.closest<HTMLElement>("[data-drop-zone]");
  if (!zoneEl) return null;
  return {
    zone: zoneEl.dataset.dropZone ?? "",
    trackId: zoneEl.dataset.trackId,
    trackKind: zoneEl.dataset.trackKind,
    trackLocked: zoneEl.dataset.trackLocked === "true",
    clipId: clipEl?.dataset.clipId,
    clipKind: clipEl?.dataset.clipKind,
    clientX,
    clientY,
    altKey,
    rect: zoneEl.getBoundingClientRect(),
  };
}

export function isPayloadCompatibleWithTrack(payload: StudioDragPayload, trackKind?: string): boolean {
  if (!trackKind) return false;
  if (payload.type === "media-asset") {
    if (payload.kind === "audio") return trackKind === "audio";
    return trackKind === "video";
  }
  if (payload.type === "text-template") return trackKind === "text";
  if (payload.type === "subtitle-style") return trackKind === "subtitle";
  return false;
}

export function useStudioDrag(onDrop: (payload: StudioDragPayload, target: StudioDropTarget) => void) {
  const [active, setActive] = useState<ActiveDragState | null>(null);
  const onDropRef = useRef(onDrop);
  onDropRef.current = onDrop;
  const suppressNextClickRef = useRef(false);
  const suppressTimerRef = useRef<number | null>(null);
  const pendingRef = useRef<{
    payload: StudioDragPayload;
    startX: number;
    startY: number;
    started: boolean;
    threshold: number;
    target: StudioDropTarget | null;
    pointerId: number;
  } | null>(null);

  const cancel = useCallback(() => {
    pendingRef.current = null;
    setActive(null);
  }, []);

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const st = pendingRef.current;
      if (!st || e.pointerId !== st.pointerId) return;
      if (!st.started) {
        if (Math.hypot(e.clientX - st.startX, e.clientY - st.startY) < st.threshold) return;
        st.started = true;
      }
      const target = resolveDropTarget(e.clientX, e.clientY, e.altKey);
      st.target = target;
      setActive({ payload: st.payload, clientX: e.clientX, clientY: e.clientY, altKey: e.altKey, target });
    };

    const onUp = (e: PointerEvent) => {
      const st = pendingRef.current;
      if (!st || e.pointerId !== st.pointerId) return;
      pendingRef.current = null;
      if (!st.started) {
        setActive(null);
        return;
      }
      // Prevent accidental click on the source button after finishing a drag
      suppressNextClickRef.current = true;
      if (suppressTimerRef.current) window.clearTimeout(suppressTimerRef.current);
      suppressTimerRef.current = window.setTimeout(() => {
        suppressNextClickRef.current = false;
        suppressTimerRef.current = null;
      }, 60);

      const finalTarget = resolveDropTarget(e.clientX, e.clientY, e.altKey) ?? st.target;
      setActive(null);
      if (finalTarget) onDropRef.current(st.payload, finalTarget);
    };

    const onClickCapture = (e: MouseEvent) => {
      if (!suppressNextClickRef.current) return;
      suppressNextClickRef.current = false;
      e.preventDefault();
      e.stopPropagation();
    };

    const onCancel = (e: PointerEvent) => {
      const st = pendingRef.current;
      if (!st || e.pointerId !== st.pointerId) return;
      cancel();
    };

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && pendingRef.current) {
        e.preventDefault();
        e.stopPropagation();
        cancel();
      }
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("blur", cancel);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("click", onClickCapture, true);
    return () => {
      if (suppressTimerRef.current) {
        window.clearTimeout(suppressTimerRef.current);
        suppressTimerRef.current = null;
      }
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("blur", cancel);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("click", onClickCapture, true);
    };
  }, [cancel]);

  const beginDrag = useCallback((e: React.PointerEvent, payload: StudioDragPayload) => {
    if (e.button !== 0) return;
    // On mobile phones (< 768px), use tap-to-add instead of cross-panel touch drag
    if (e.pointerType === "touch" && window.innerWidth < 768) return;
    // Do NOT call setPointerCapture on the source item: WebView2 fires pointercancel
    // on unmount/re-render and routes drop/click events back onto the source button.
    // Window-level pointermove/pointerup listeners handle cross-panel drags cleanly.
    pendingRef.current = {
      payload,
      startX: e.clientX,
      startY: e.clientY,
      started: false,
      threshold: e.pointerType === "touch" ? 14 : 4,
      target: null,
      pointerId: e.pointerId,
    };
  }, []);

  return { activeDrag: active, beginDrag, cancelDrag: cancel };
}
