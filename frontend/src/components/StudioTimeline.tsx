import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { EASE_EXIT, POPOVER_MOTION, SPRING_SNAPPY } from "../lib/motion";
import {
  Captions,
  Eye,
  EyeOff,
  Film,
  GripVertical,
  Layers,
  Lock,
  Music,
  Plus,
  Sparkles,
  Trash2,
  Type,
  Unlock,
  Volume2,
  VolumeX,
} from "lucide-react";
import { formatTimecode } from "../lib/editorPresets";
import { getPlayhead, subscribePlayhead, usePlayhead } from "../lib/playheadStore";
import {
  findFreeStartOnTrack,
  hasOverlapOnTrack,
  isClipCompatibleWithTrack,
  reorderTracksInGroup,
  trackReorderGroup,
} from "../lib/studioDragHelpers";
import {
  clampFadesForDuration,
  findAdjacentCutPairs,
  findSnapTime,
  findTrackGaps,
  MIN_CLIP_DUR,
  sliceSubtitleContent,
} from "../lib/studioHelpers";
import { sliceKeyframes } from "../lib/studioKeyframes";
import { PrecisionSlider } from "./ui/PrecisionSlider";
import { StudioClipContextMenu } from "./StudioClipContextMenu";
import { MobileStudioSheet } from "./StudioMobileChrome";
import { StudioTimelineClip } from "./StudioTimelineClip";
import { StudioTimelineToolbar } from "./StudioTimelineToolbar";
import type { AutoCutStyleId } from "../lib/studioAutoCut";
import {
  getProjectDuration,
  makeClipId,
  TRANSITION_OPTIONS,
  type StudioChapter,
  type StudioClip,
  type StudioTrack,
  type StudioTransition,
} from "../types/studio";

export interface TimelineDropIndicator {
  trackId: string;
  timeSec: number;
  valid: boolean;
  label?: string;
}

interface StudioTimelineProps {
  tracks: StudioTrack[];
  clips: StudioClip[];
  selectedClipId: string | null;
  selectedClipIds: Set<string>;
  activeTrackId?: string | null;
  missingPaths: Set<string>;
  localUrlMap?: Record<string, string>;
  localOnlyPaths?: Set<string>;
  linkedMode: boolean;
  rippleMode?: boolean;
  canUndo: boolean;
  canRedo: boolean;
  canPaste?: boolean;
  canPasteStyle?: boolean;
  busyAutoCut: boolean;
  busyHook?: boolean;
  heightPx: number;
  isMobile?: boolean;
  playing?: boolean;
  autoCutDb: number;
  autoCutMinSec: number;
  autoCutPunchIn: boolean;
  autoCutStyle?: AutoCutStyleId;
  autoCutAutoDb?: boolean;
  autoCutLeadPad?: number;
  autoCutTailPad?: number;
  autoCutMinKeep?: number;
  autoCutMicroFade?: number;
  dropIndicator?: TimelineDropIndicator | null;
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
  onSelectClip: (id: string | null) => void;
  onSelectClips: (ids: Set<string>, primaryId: string | null) => void;
  onSelectTrack?: (id: string) => void;
  onSeek: (sec: number) => void;
  onToggleLinked: () => void;
  onToggleRippleMode?: () => void;
  onCloseGap?: (start: number, end: number, trackId: string) => void;
  onCompactGaps?: () => void;
  onUpdateClipsLive: (clips: StudioClip[]) => void;
  onCommitClips: (beforeClips: StudioClip[], afterClips: StudioClip[]) => void;
  onRippleTrimCommit?: (beforeClips: StudioClip[], afterClips: StudioClip[], removedRange: [number, number]) => void;
  onReorderTracks: (nextTracks: StudioTrack[]) => void;
  onToggleTrack: (trackId: string, field: "muted" | "hidden" | "locked" | "solo") => void;
  onRenameTrack?: (trackId: string, label: string) => void;
  onDeleteTrack?: (trackId: string) => void;
  onClearSubTrack?: (trackId: string) => void;
  onGenerateSubsForClip?: (clipId: string) => void;
  subsBusy?: boolean;
  onToggleClipMute: (clipId: string) => void;
  onAddTrack: (kind: "video" | "audio" | "text" | "subtitle") => void;
  onSplit: () => void;
  onCopy?: () => void;
  onCut?: () => void;
  onPaste?: () => void;
  onCopyStyle?: () => void;
  onPasteStyle?: () => void;
  onDuplicate: () => void;
  onDetachAudio: () => void;
  onDelete: () => void;
  onRippleDelete: () => void;
  onFreezeFrame: () => void;
  onDramaticZoom?: () => void;
  onBleepAtPlayhead?: () => void;
  rangeIn: number | null;
  rangeOut: number | null;
  beatMarkers: number[];
  chapters?: StudioChapter[];
  busyBeats: boolean;
  busyVoiceover?: boolean;
  busyProxy?: boolean;
  busyScenes?: boolean;
  onDetectBeats: () => void;
  onClearBeats: () => void;
  onSetRangeIn: () => void;
  onSetRangeOut: () => void;
  onClearRange: () => void;
  onAutoCut: () => void;
  onCaptureThumb: () => void;
  onAddBlurRegion?: () => void;
  onAddChapter?: () => void;
  onOpenSlideshow?: () => void;
  onGenerateProxies?: () => void;
  onDetectScenes?: () => void;
  onOpenRecorder?: () => void;
  isRecordingVoice: boolean;
  voiceCountdown?: number | null;
  onToggleVoiceover: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onSetClipTransition?: (clipId: string, transitionIn: StudioTransition, transitionDur: number) => void;
  onApplyTransitionToAll?: (trackId: string, transitionIn: StudioTransition, transitionDur: number) => void;
}

type DragMode = "move" | "trim-l" | "trim-r";

interface DragState {
  mode: DragMode;
  clipId: string;
  startX: number;
  startY: number;
  startScrollLeft: number;
  beforeClips: StudioClip[];
  originMap: Map<string, StudioClip>;
  movingIds: Set<string>;
  duplicateMode: boolean;
  lastCursor: { x: number; y: number };
  lastShift: boolean;
  lastAlt: boolean;
}

interface MarqueeState {
  startX: number;
  startY: number;
  curX: number;
  curY: number;
}

function trackMeta(t: StudioTrack) {
  if (t.id === "v1") return { label: "Video", icon: Film, color: "var(--studio-video)", height: 52 };
  if (t.kind === "video") {
    const m = /^V(\d+)$/i.exec(t.label);
    const label = m ? `Capa ${m[1]}` : t.label || "Capa";
    return { label, icon: Layers, color: "var(--studio-overlay)", height: 40 };
  }
  if (t.kind === "text") return { label: t.label || "Texto", icon: Type, color: "var(--studio-text-track)", height: 28 };
  if (t.kind === "subtitle") return { label: t.label || "Subs", icon: Captions, color: "var(--studio-sub)", height: 28 };
  const am = /^A(\d+)$/i.exec(t.label);
  const label = am ? (am[1] === "1" ? "Audio" : `Audio ${am[1]}`) : t.label || "Audio";
  return { label, icon: Music, color: "var(--studio-audio)", height: 40 };
}

function TimelinePlayhead({ pxPerSec, isMobile, onStartScrub }: { pxPerSec: number; isMobile?: boolean; onStartScrub: (e: React.PointerEvent) => void }) {
  const currentTime = usePlayhead();
  return (
    <div
      style={{ transform: `translateX(${currentTime * pxPerSec}px)` }}
      className="absolute top-0 bottom-0 left-0 w-[1.5px] bg-[var(--studio-playhead)] pointer-events-none z-20 will-change-transform"
    >
      <div
        onPointerDown={onStartScrub}
        title="Arrastra el cabezal"
        className={
          isMobile
            ? "pointer-events-auto touch-none relative w-8 h-7 -ml-[15.25px] flex items-start justify-center cursor-ew-resize"
            : "pointer-events-auto touch-none relative w-6 h-6 -ml-[11.25px] flex items-start justify-center cursor-ew-resize"
        }
      >
        <span
          className={
            isMobile
              ? "w-[14px] h-[12px] bg-[var(--studio-playhead)] rounded-b-[4px] shadow-md border border-white/40"
              : "w-[11px] h-[9px] bg-[var(--studio-playhead)] rounded-b-[3px] shadow-md border border-white/30"
          }
        />
      </div>
    </div>
  );
}

export const StudioTimeline = memo(function StudioTimeline(props: StudioTimelineProps) {
  const { tracks, clips, selectedClipId, selectedClipIds, linkedMode, beatMarkers } = props;
  const [pxPerSec, setPxPerSec] = useState(64);
  const [snapLine, setSnapLine] = useState<number | null>(null);
  const [hoverTrack, setHoverTrack] = useState<{ id: string; valid: boolean } | null>(null);
  const [trackDrag, setTrackDrag] = useState<{ fromId: string; overId: string | null } | null>(null);
  const [marquee, setMarquee] = useState<MarqueeState | null>(null);
  const [addMenuPos, setAddMenuPos] = useState<{ left: number; top: number } | null>(null);
  const [ctxMenu, setCtxMenu] = useState<{ clipId: string; x: number; y: number } | null>(null);
  const [tracksSheetOpen, setTracksSheetOpen] = useState(false);
  const pinchRef = useRef<{ startDist: number; startPx: number; anchorX: number; anchorSec: number } | null>(null);
  const touchTapRef = useRef<{ x: number; y: number; sec: number } | null>(null);
  const userScrollPauseUntilRef = useRef<number>(0);
  const [trMenu, setTrMenu] = useState<{ clipId: string; trackId: string; x: number; y: number } | null>(null);
  const [renamingTrackId, setRenamingTrackId] = useState<string | null>(null);
  const [trackNameDraft, setTrackNameDraft] = useState("");
  const [floatTip, setFloatTip] = useState<{ text: string; x: number; y: number; tone?: "ok" | "bad" | "alt" } | null>(null);
  const [viewRange, setViewRange] = useState<{ start: number; end: number }>({ start: 0, end: 2400 });
  const scrollRafRef = useRef(0);
  const pinchRafRef = useRef(0);
  const scrollerMetricsRef = useRef<{ viewW: number; maxScroll: number; scrollLeft: number; measuredAt: number }>({
    viewW: 0,
    maxScroll: 0,
    scrollLeft: 0,
    measuredAt: 0,
  });

  const sectionRef = useRef<HTMLElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const headerScrollRef = useRef<HTMLDivElement>(null);
  const lanesRef = useRef<HTMLDivElement>(null);
  const addBtnRef = useRef<HTMLButtonElement>(null);
  const rulerRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState | null>(null);
  const trackDragRef = useRef<{ fromId: string; overId: string | null } | null>(null);
  const marqueeRef = useRef<MarqueeState | null>(null);
  const scrubbingRef = useRef(false);
  const scrubCursorRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const renameCommittedRef = useRef(false);
  const autoScrollRafRef = useRef<number | null>(null);
  const latestClipsRef = useRef<StudioClip[]>(clips);
  const kfDragBeforeRef = useRef<StudioClip[] | null>(null);
  const kfDragIdsRef = useRef<Set<string> | null>(null);
  const liveStateRef = useRef({ pxPerSec, linkedMode, beatMarkers, tracks, props, selectedClipIds });
  latestClipsRef.current = clips;
  liveStateRef.current = { pxPerSec, linkedMode, beatMarkers, tracks, props, selectedClipIds };

  const totalDur = useMemo(() => Math.max(12, getProjectDuration(clips) + 4), [clips]);
  const timelineWidth = Math.max(760, Math.ceil(totalDur * pxPerSec));
  const clipsByTrack = useMemo(() => {
    const map = new Map<string, StudioClip[]>();
    for (const c of clips) {
      const arr = map.get(c.trackId);
      if (arr) arr.push(c);
      else map.set(c.trackId, [c]);
    }
    return map;
  }, [clips]);
  const syncViewRange = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const viewW = el.clientWidth;
    const scrollLeft = el.scrollLeft;
    const maxScroll = Math.max(0, el.scrollWidth - viewW);
    scrollerMetricsRef.current = { viewW, maxScroll, scrollLeft, measuredAt: performance.now() };
    const overscan = 800;
    const start = Math.max(0, scrollLeft - overscan);
    const end = scrollLeft + viewW + overscan;
    setViewRange((prev) =>
      Math.abs(prev.start - start) < 300 && Math.abs(prev.end - end) < 300 ? prev : { start, end }
    );
  }, []);
  useEffect(() => {
    syncViewRange();
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(syncViewRange);
    ro.observe(el);
    return () => {
      ro.disconnect();
      if (scrollRafRef.current) cancelAnimationFrame(scrollRafRef.current);
      if (pinchRafRef.current) cancelAnimationFrame(pinchRafRef.current);
    };
  }, [syncViewRange, timelineWidth]);
  const selectedClip = clips.find((c) => c.id === selectedClipId) ?? null;
  const selectedLocked = Boolean(selectedClip && tracks.find((t) => t.id === selectedClip.trackId)?.locked);
  const canDetach = Boolean(selectedClip && !selectedLocked && selectedClip.kind === "video" && selectedClip.hasEmbeddedAudio);

  const rulerStep = pxPerSec >= 110 ? 1 : pxPerSec >= 45 ? 2 : pxPerSec >= 22 ? 5 : pxPerSec >= 10 ? 10 : pxPerSec >= 5 ? 30 : 60;
  const ticks = useMemo(() => {
    const minT = Math.max(0, Math.floor(viewRange.start / pxPerSec / rulerStep) * rulerStep);
    const maxT = Math.min(totalDur, Math.ceil(viewRange.end / pxPerSec / rulerStep) * rulerStep);
    const arr: number[] = [];
    for (let t = minT; t <= maxT; t += rulerStep) arr.push(t);
    return arr;
  }, [totalDur, rulerStep, viewRange.start, viewRange.end, pxPerSec]);

  const effectiveBeats = useMemo(() => {
    const set = new Set<number>();
    for (const b of beatMarkers) set.add(Number(b.toFixed(2)));
    for (const c of clips) {
      if (!c.beats || c.beats.length === 0) continue;
      for (const rel of c.beats) {
        const abs = c.timelineStart + rel;
        if (abs >= c.timelineStart - 0.01 && abs <= c.timelineStart + c.duration + 0.01) {
          set.add(Number(abs.toFixed(2)));
        }
      }
    }
    return Array.from(set).sort((a, b) => a - b);
  }, [beatMarkers, clips]);

  const snapMarks = useMemo(() => {
    const chTimes = (props.chapters ?? []).map((ch) => Number(ch.time.toFixed(2)));
    return chTimes.length > 0 ? [...effectiveBeats, ...chTimes] : effectiveBeats;
  }, [effectiveBeats, props.chapters]);

  const v1Gaps = useMemo(() => findTrackGaps(clips, "v1", 0.12), [clips]);
  const v1GapTotalSec = useMemo(
    () => v1Gaps.reduce((acc, [s, e]) => acc + (e - s), 0),
    [v1Gaps]
  );
  const liveSnapMarksRef = useRef<number[]>(snapMarks);
  liveSnapMarksRef.current = snapMarks;

  const stopAutoScroll = () => {
    if (autoScrollRafRef.current) {
      cancelAnimationFrame(autoScrollRafRef.current);
      autoScrollRafRef.current = null;
    }
  };

  const applyClipDragAt = (clientX: number, clientY: number, shiftKey: boolean, altKey: boolean) => {
    const d = dragRef.current;
    if (!d) return;
    d.lastCursor = { x: clientX, y: clientY };
    d.lastShift = shiftKey;
    d.lastAlt = altKey;
    const st = liveStateRef.current;
    const scrollDelta = (scrollRef.current?.scrollLeft ?? d.startScrollLeft) - d.startScrollLeft;
    const totalDx = clientX - d.startX + scrollDelta;
    let dt = totalDx / st.pxPerSec;
    const dy = clientY - d.startY;
    const mainOrig = d.originMap.get(d.clipId);
    if (!mainOrig) return;

    const axisLockX = shiftKey && Math.abs(totalDx) >= Math.abs(dy);
    const axisLockY = shiftKey && !axisLockX;
    if (axisLockY && d.mode === "move") dt = 0;

    // Resolve hovered track when moving vertically
    let targetTrack: StudioTrack | undefined = st.tracks.find((t) => t.id === mainOrig.trackId);
    let trackValid = true;
    if (d.mode === "move" && !axisLockX) {
      const el = document.elementFromPoint(clientX, clientY) as HTMLElement | null;
      const laneEl = el?.closest<HTMLElement>("[data-track-id]");
      if (laneEl?.dataset.trackId) {
        const cand = st.tracks.find((t) => t.id === laneEl.dataset.trackId);
        if (cand) {
          targetTrack = cand;
          trackValid = !cand.locked && isClipCompatibleWithTrack(mainOrig.kind, cand.kind);
        }
      }
    }
    const effectiveTrackId = targetTrack && trackValid ? targetTrack.id : mainOrig.trackId;
    setHoverTrack(d.mode === "move" && targetTrack && targetTrack.id !== mainOrig.trackId ? { id: targetTrack.id, valid: trackValid } : null);

    const others = d.beforeClips.filter((c) => !d.movingIds.has(c.id));
    let nextSnap: number | null = null;
    let tipSec = mainOrig.timelineStart;
    const altDup = d.mode === "move" && altKey;
    d.duplicateMode = altDup;

    let appliedDt = dt;
    if (d.mode === "move") {
      let minOrigStart = Infinity;
      for (const id of d.movingIds) {
        const oc = d.originMap.get(id);
        if (oc) minOrigStart = Math.min(minOrigStart, oc.timelineStart);
      }
      appliedDt = Math.max(-minOrigStart, dt);

      const rawStart = Math.max(0, mainOrig.timelineStart + appliedDt);
      const ph = getPlayhead();
      const marks = liveSnapMarksRef.current;
      const snapTol = Math.min(0.45, Math.max(0.05, 10 / Math.max(1, liveStateRef.current.pxPerSec)));
      const snapStart = findSnapTime(rawStart, others, ph, snapTol, marks);
      const snapEnd = findSnapTime(rawStart + mainOrig.duration, others, ph, snapTol, marks);
      if (snapStart.line !== null) {
        const clampedDt = Math.max(-minOrigStart, snapStart.snapped - mainOrig.timelineStart);
        appliedDt = clampedDt;
        if (Math.abs(clampedDt - (snapStart.snapped - mainOrig.timelineStart)) < 0.005) nextSnap = snapStart.line;
      } else if (snapEnd.line !== null) {
        const clampedDt = Math.max(-minOrigStart, snapEnd.snapped - mainOrig.duration - mainOrig.timelineStart);
        appliedDt = clampedDt;
        if (Math.abs(clampedDt - (snapEnd.snapped - mainOrig.duration - mainOrig.timelineStart)) < 0.005) nextSnap = snapEnd.line;
      }

      // Prevent silent overlap on V1 (primary base lane), including Alt+Drag duplicates
      if (effectiveTrackId === "v1") {
        const desired = Math.max(0, mainOrig.timelineStart + appliedDt);
        const free = findFreeStartOnTrack(
          desired,
          mainOrig.duration,
          "v1",
          d.beforeClips,
          altDup ? new Set() : d.movingIds
        );
        if (Math.abs(free - desired) > 0.005) nextSnap = null;
        appliedDt = free - mainOrig.timelineStart;
      }
      tipSec = Math.max(0, Number((mainOrig.timelineStart + appliedDt).toFixed(2)));
    }

    const isTrim = d.mode === "trim-l" || d.mode === "trim-r";
    const snapTol = Math.min(0.45, Math.max(0.05, 10 / Math.max(1, st.pxPerSec)));
    // Compute shared strictest bounds across the entire moving/linked group so linked pairs never desync (T-1)
    let sharedTrimShift = 0;
    let sharedTrimDelta = 0;
    if (d.mode === "trim-l") {
      let groupMinShift = -Infinity;
      let groupMaxShift = Infinity;
      for (const id of d.movingIds) {
        const orig = d.originMap.get(id);
        if (!orig) continue;
        const speed = orig.speed || 1;
        const isMedia = orig.kind === "video" || orig.kind === "audio";
        const maxShift = orig.duration - MIN_CLIP_DUR;
        const prevEnd = orig.trackId === "v1"
          ? others
              .filter((o) => o.trackId === "v1" && o.timelineStart + o.duration <= orig.timelineStart + 0.02)
              .reduce((m, o) => Math.max(m, o.timelineStart + o.duration), 0)
          : 0;
        const minByNeighbor = prevEnd - orig.timelineStart;
        const minBySource = isMedia
          ? orig.reversed
            ? orig.sourceDuration > 0
              ? -Math.max(0, (orig.sourceDuration - (orig.sourceStart + orig.duration * speed)) / speed)
              : -orig.timelineStart
            : -orig.sourceStart / speed
          : -orig.timelineStart;
        groupMinShift = Math.max(groupMinShift, minByNeighbor, -orig.timelineStart, minBySource);
        groupMaxShift = Math.min(groupMaxShift, maxShift);
      }
      if (groupMinShift > groupMaxShift) {
        sharedTrimShift = 0;
      } else {
        const rawShift = Math.max(groupMinShift, Math.min(groupMaxShift, dt));
        const rawStart = mainOrig.timelineStart + rawShift;
        const snapped = findSnapTime(rawStart, others, getPlayhead(), snapTol, liveSnapMarksRef.current);
        sharedTrimShift = Math.max(groupMinShift, Math.min(groupMaxShift, snapped.snapped - mainOrig.timelineStart));
        if (snapped.line !== null && Math.abs((mainOrig.timelineStart + sharedTrimShift) - snapped.snapped) < 0.005) {
          nextSnap = snapped.line;
        }
      }
    } else if (d.mode === "trim-r") {
      let groupMinDelta = -Infinity;
      let groupMaxDelta = Infinity;
      for (const id of d.movingIds) {
        const orig = d.originMap.get(id);
        if (!orig) continue;
        const speed = orig.speed || 1;
        const isMedia = orig.kind === "video" || orig.kind === "audio";
        const nextStart = orig.trackId === "v1"
          ? others
              .filter((o) => o.trackId === "v1" && o.timelineStart >= orig.timelineStart + orig.duration - 0.02)
              .reduce((m, o) => Math.min(m, o.timelineStart), Number.MAX_SAFE_INTEGER)
          : Number.MAX_SAFE_INTEGER;
        const maxByNeighbor = Math.max(MIN_CLIP_DUR, nextStart - orig.timelineStart);
        const maxBySource = isMedia
          ? orig.reversed
            ? orig.duration + orig.sourceStart / speed
            : orig.sourceDuration > 0
              ? Math.max(MIN_CLIP_DUR, (orig.sourceDuration - orig.sourceStart) / speed)
              : Number.MAX_SAFE_INTEGER
          : Number.MAX_SAFE_INTEGER;
        const maxDur = Math.min(maxByNeighbor, maxBySource);
        groupMinDelta = Math.max(groupMinDelta, MIN_CLIP_DUR - orig.duration);
        groupMaxDelta = Math.min(groupMaxDelta, maxDur - orig.duration);
      }
      if (groupMinDelta > groupMaxDelta) {
        sharedTrimDelta = 0;
      } else {
        const rawDelta = Math.max(groupMinDelta, Math.min(groupMaxDelta, dt));
        const rawEnd = mainOrig.timelineStart + mainOrig.duration + rawDelta;
        const snappedEnd = findSnapTime(rawEnd, others, getPlayhead(), snapTol, liveSnapMarksRef.current);
        sharedTrimDelta = Math.max(
          groupMinDelta,
          Math.min(groupMaxDelta, snappedEnd.snapped - (mainOrig.timelineStart + mainOrig.duration))
        );
        if (snappedEnd.line !== null && Math.abs((mainOrig.timelineStart + mainOrig.duration + sharedTrimDelta) - snappedEnd.snapped) < 0.005) {
          nextSnap = snappedEnd.line;
        }
      }
    }

    const updated = d.beforeClips.map((c) => {
      if (!d.movingIds.has(c.id)) return c;
      const orig = d.originMap.get(c.id);
      if (!orig) return c;
      const speed = orig.speed || 1;
      const isMedia = orig.kind === "video" || orig.kind === "audio";

      if (d.mode === "move") {
        const canSwitchThis =
          effectiveTrackId !== mainOrig.trackId &&
          targetTrack !== undefined &&
          isClipCompatibleWithTrack(orig.kind, targetTrack.kind) &&
          !targetTrack.locked &&
          orig.trackId === mainOrig.trackId;
        const nextTrackId = canSwitchThis ? effectiveTrackId : orig.trackId;
        return { ...c, trackId: nextTrackId, timelineStart: Math.max(0, Number((orig.timelineStart + appliedDt).toFixed(3))) };
      }

      if (d.mode === "trim-l") {
        const shift = sharedTrimShift;
        const clampedStart = Math.max(0, orig.timelineStart + shift);
        const nextDur = Number(Math.max(MIN_CLIP_DUR, orig.duration - shift).toFixed(3));
        const subSlice = orig.kind === "subtitle" ? sliceSubtitleContent(orig, Math.max(0, shift), orig.duration, "trim") : null;
        const fades = clampFadesForDuration(orig.fadeIn, orig.fadeOut, nextDur);
        if (c.id === d.clipId) tipSec = nextDur;
        return {
          ...c,
          timelineStart: Number(clampedStart.toFixed(3)),
          duration: nextDur,
          fadeIn: fades.fadeIn,
          fadeOut: fades.fadeOut,
          sourceStart: isMedia
            ? orig.reversed
              ? orig.sourceStart
              : Math.max(0, Number((orig.sourceStart + shift * speed).toFixed(3)))
            : 0,
          text: subSlice && subSlice.text.trim() ? subSlice.text : c.text,
          words: subSlice && subSlice.text.trim() ? subSlice.words : c.words,
          beats: orig.beats
            ? orig.beats
                .map((b) => Number((b - shift).toFixed(2)))
                .filter((b) => b >= 0 && b <= nextDur + 0.01)
            : orig.beats,
          keyframes: sliceKeyframes(orig, Math.max(0, shift), orig.duration),
        };
      }

      const newDur = Number(Math.max(MIN_CLIP_DUR, orig.duration + sharedTrimDelta).toFixed(3));
      const subSlice = orig.kind === "subtitle" ? sliceSubtitleContent(orig, 0, Math.min(orig.duration, newDur), "trim") : null;
      const fades = clampFadesForDuration(orig.fadeIn, orig.fadeOut, newDur);
      if (c.id === d.clipId) tipSec = newDur;
      return {
        ...c,
        duration: newDur,
        fadeIn: fades.fadeIn,
        fadeOut: fades.fadeOut,
        sourceStart: isMedia && orig.reversed
          ? Math.max(0, Number((orig.sourceStart + (orig.duration - newDur) * speed).toFixed(3)))
          : c.sourceStart,
        text: subSlice && subSlice.text.trim() ? subSlice.text : c.text,
        words: subSlice && subSlice.text.trim() ? subSlice.words : c.words,
        beats: orig.beats ? orig.beats.filter((b) => b >= 0 && b <= newDur + 0.01) : orig.beats,
        keyframes: newDur < orig.duration ? sliceKeyframes(orig, 0, newDur) : orig.keyframes,
      };
    });

    setSnapLine(nextSnap);
    const metaLabel = targetTrack ? trackMeta(targetTrack).label : "";
    const deltaStr = `${appliedDt >= 0 ? "+" : ""}${appliedDt.toFixed(2)}s`;
    const willRippleTrim =
      isTrim &&
      mainOrig.trackId === "v1" &&
      (altKey ? !(st.props.rippleMode ?? true) : Boolean(st.props.rippleMode ?? true)) &&
      tipSec < mainOrig.duration - 0.05;
    const tipText =
      !trackValid && targetTrack
        ? `${metaLabel}: ${targetTrack.locked ? "Bloqueada" : "Incompatible"}`
        : d.mode === "move"
          ? `${altDup ? "+ Duplicar · " : ""}${metaLabel} · ${formatTimecode(tipSec)} (${deltaStr})`
          : willRippleTrim
            ? `Recortar y ajustar · ${formatTimecode(tipSec)} (−${(mainOrig.duration - tipSec).toFixed(2)}s)`
            : `Dur. ${formatTimecode(tipSec)}`;
    setFloatTip({
      text: tipText,
      x: clientX,
      y: clientY - 30,
      tone: !trackValid ? "bad" : altDup ? "alt" : "ok",
    });
    if (!altDup) {
      latestClipsRef.current = updated;
      st.props.onUpdateClipsLive(updated);
    } else {
      // Preview duplication live by appending ghost copies onto beforeClips
      const copies = updated
        .filter((c) => d.movingIds.has(c.id))
        .map((c) => ({ ...c, id: `dup-preview-${c.id}`, linkedClipId: undefined }));
      const withCopies = [...d.beforeClips, ...copies];
      latestClipsRef.current = withCopies;
      st.props.onUpdateClipsLive(withCopies);
    }
  };

  const activePointerIdRef = useRef<number | null>(null);

  const releaseTimelineCapture = () => {
    const pid = activePointerIdRef.current;
    activePointerIdRef.current = null;
    if (pid === null) return;
    try {
      const host = lanesRef.current;
      if (host && host.hasPointerCapture(pid)) host.releasePointerCapture(pid);
    } catch {
      // Ignore if pointer capture is already released
    }
  };

  const captureTimelinePointer = (pointerId: number) => {
    activePointerIdRef.current = pointerId;
    try {
      lanesRef.current?.setPointerCapture(pointerId);
    } catch {
      // Synthetic pointer events may not support capture
    }
  };

  useEffect(() => {
    const startAutoScrollLoop = () => {
      if (autoScrollRafRef.current) return;
      const step = () => {
        const scroller = scrollRef.current;
        const d = dragRef.current;
        const m = marqueeRef.current;
        if (!scroller || (!d && !scrubbingRef.current && !m)) {
          autoScrollRafRef.current = null;
          return;
        }
        const rect = scroller.getBoundingClientRect();
        const cx = d ? d.lastCursor.x : m ? m.curX : scrubCursorRef.current.x;
        const cy = d ? d.lastCursor.y : m ? m.curY : scrubCursorRef.current.y;
        const edge = 44;
        let dx = 0;
        let dy = 0;
        if (cx < rect.left + edge) dx = -Math.ceil(((rect.left + edge - cx) / edge) * 10);
        else if (cx > rect.right - edge) dx = Math.ceil(((cx - (rect.right - edge)) / edge) * 10);
        if (!scrubbingRef.current) {
          if (cy < rect.top + edge && cy > rect.top - 20) dy = -6;
          else if (cy > rect.bottom - edge && cy < rect.bottom + 20) dy = 6;
        }
        const prevL = scroller.scrollLeft;
        const prevT = scroller.scrollTop;
        if (dx !== 0) scroller.scrollLeft += dx;
        if (dy !== 0) scroller.scrollTop += dy;
        const actualDx = scroller.scrollLeft - prevL;
        const actualDy = scroller.scrollTop - prevT;
        if (actualDx !== 0 && d) {
          applyClipDragAt(d.lastCursor.x, d.lastCursor.y, d.lastShift, d.lastAlt);
        }
        if (actualDx !== 0 && scrubbingRef.current && rulerRef.current) {
          const rRect = rulerRef.current.getBoundingClientRect();
          const sec = Number((Math.max(0, scrubCursorRef.current.x - rRect.left) / liveStateRef.current.pxPerSec).toFixed(2));
          liveStateRef.current.props.onSeek(sec);
          setFloatTip({ text: formatTimecode(sec), x: scrubCursorRef.current.x, y: rRect.top - 26 });
        }
        if ((actualDx !== 0 || actualDy !== 0) && m) {
          const next = { ...m, startX: m.startX - actualDx, startY: m.startY - actualDy };
          marqueeRef.current = next;
          setMarquee(next);
        }
        autoScrollRafRef.current = requestAnimationFrame(step);
      };
      autoScrollRafRef.current = requestAnimationFrame(step);
    };

    const cancelAll = () => {
      stopAutoScroll();
      releaseTimelineCapture();
      scrubbingRef.current = false;
      setFloatTip(null);
      setSnapLine(null);
      setHoverTrack(null);
      if (dragRef.current) {
        const before = dragRef.current.beforeClips;
        dragRef.current = null;
        liveStateRef.current.props.onUpdateClipsLive(before);
      }
      if (trackDragRef.current) {
        trackDragRef.current = null;
        setTrackDrag(null);
      }
      if (marqueeRef.current) {
        marqueeRef.current = null;
        setMarquee(null);
      }
    };

    const onMove = (e: PointerEvent) => {
      if (e.pointerType === "mouse" && e.buttons === 0 && (dragRef.current || scrubbingRef.current || trackDragRef.current || marqueeRef.current)) {
        onUp(e);
        return;
      }
      if (dragRef.current) {
        applyClipDragAt(e.clientX, e.clientY, e.shiftKey, e.altKey);
        startAutoScrollLoop();
        return;
      }
      if (scrubbingRef.current && rulerRef.current) {
        scrubCursorRef.current = { x: e.clientX, y: e.clientY };
        const rect = rulerRef.current.getBoundingClientRect();
        const sec = Number((Math.max(0, e.clientX - rect.left) / liveStateRef.current.pxPerSec).toFixed(2));
        liveStateRef.current.props.onSeek(sec);
        setFloatTip({ text: formatTimecode(sec), x: e.clientX, y: rect.top - 26 });
        startAutoScrollLoop();
        return;
      }
      if (trackDragRef.current) {
        const el = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
        const headerEl = el?.closest<HTMLElement>("[data-track-header-id]");
        const overId = headerEl?.dataset.trackHeaderId ?? null;
        const fromTrack = liveStateRef.current.tracks.find((t) => t.id === trackDragRef.current!.fromId);
        const overTrack = overId ? liveStateRef.current.tracks.find((t) => t.id === overId) : undefined;
        const validOver = fromTrack && overTrack && trackReorderGroup(fromTrack) === trackReorderGroup(overTrack) ? overId : null;
        trackDragRef.current.overId = validOver;
        setTrackDrag({ fromId: trackDragRef.current.fromId, overId: validOver });
        return;
      }
      if (marqueeRef.current) {
        const next = { ...marqueeRef.current, curX: e.clientX, curY: e.clientY };
        marqueeRef.current = next;
        setMarquee(next);
        startAutoScrollLoop();
      }
    };

    const onUp = (e: PointerEvent) => {
      stopAutoScroll();
      releaseTimelineCapture();
      scrubbingRef.current = false;
      setFloatTip(null);
      setHoverTrack(null);

      if (dragRef.current) {
        const d = dragRef.current;
        if (d.mode === "move" && e.altKey !== d.duplicateMode) {
          applyClipDragAt(e.clientX, e.clientY, e.shiftKey, e.altKey);
        }
        dragRef.current = null;
        setSnapLine(null);
        if (d.duplicateMode) {
          const previewCopies = latestClipsRef.current.filter((c) => c.id.startsWith("dup-preview-"));
          const idRemap = new Map<string, string>();
          for (const cp of previewCopies) {
            idRemap.set(cp.id.replace("dup-preview-", ""), makeClipId(cp.kind));
          }
          const finalCopies = previewCopies.map((cp) => {
            const origId = cp.id.replace("dup-preview-", "");
            const orig = d.originMap.get(origId);
            return {
              ...cp,
              id: idRemap.get(origId) ?? makeClipId(cp.kind),
              linkedClipId: orig?.linkedClipId ? idRemap.get(orig.linkedClipId) : undefined,
            };
          });
          if (finalCopies.length > 0) {
            const after = [...d.beforeClips, ...finalCopies];
            liveStateRef.current.props.onCommitClips(d.beforeClips, after);
            liveStateRef.current.props.onSelectClip(finalCopies[0].id);
          } else {
            liveStateRef.current.props.onUpdateClipsLive(d.beforeClips);
          }
        } else if (latestClipsRef.current !== d.beforeClips) {
          const orig = d.originMap.get(d.clipId);
          const after = latestClipsRef.current.find((c) => c.id === d.clipId);
          const isTrim = d.mode === "trim-l" || d.mode === "trim-r";
          const useRipple =
            isTrim &&
            orig?.trackId === "v1" &&
            (e.altKey ? !(liveStateRef.current.props.rippleMode ?? true) : Boolean(liveStateRef.current.props.rippleMode ?? true));
          if (useRipple && orig && after && liveStateRef.current.props.onRippleTrimCommit) {
            let removedRange: [number, number] | null = null;
            if (d.mode === "trim-l" && after.timelineStart > orig.timelineStart + 0.05) {
              removedRange = [orig.timelineStart, after.timelineStart];
            } else if (d.mode === "trim-r" && after.timelineStart + after.duration < orig.timelineStart + orig.duration - 0.05) {
              removedRange = [after.timelineStart + after.duration, orig.timelineStart + orig.duration];
            }
            if (removedRange) {
              liveStateRef.current.props.onRippleTrimCommit(d.beforeClips, latestClipsRef.current, removedRange);
            } else {
              liveStateRef.current.props.onCommitClips(d.beforeClips, latestClipsRef.current);
            }
          } else {
            liveStateRef.current.props.onCommitClips(d.beforeClips, latestClipsRef.current);
          }
        }
      }

      if (trackDragRef.current) {
        const td = trackDragRef.current;
        trackDragRef.current = null;
        setTrackDrag(null);
        if (td.overId && td.overId !== td.fromId) {
          const next = reorderTracksInGroup(liveStateRef.current.tracks, td.fromId, td.overId);
          if (next !== liveStateRef.current.tracks) liveStateRef.current.props.onReorderTracks(next);
        }
      }

      if (marqueeRef.current) {
        const m = marqueeRef.current;
        marqueeRef.current = null;
        setMarquee(null);
        const minX = Math.min(m.startX, m.curX);
        const maxX = Math.max(m.startX, m.curX);
        const minY = Math.min(m.startY, m.curY);
        const maxY = Math.max(m.startY, m.curY);
        if (maxX - minX > 6 || maxY - minY > 6) {
          const hit = new Set<string>();
          const lanesRect = lanesRef.current?.getBoundingClientRect();
          if (lanesRect) {
            const lockedSet = new Set(
              liveStateRef.current.tracks.filter((t) => t.locked).map((t) => t.id)
            );
            const rowBounds = new Map<string, { top: number; bottom: number }>();
            lanesRef.current?.querySelectorAll<HTMLElement>("[data-track-id]").forEach((el) => {
              const tid = el.dataset.trackId;
              if (tid) {
                const r = el.getBoundingClientRect();
                rowBounds.set(tid, { top: r.top, bottom: r.bottom });
              }
            });
            const pps = Math.max(1, liveStateRef.current.pxPerSec);
            for (const c of latestClipsRef.current) {
              if (lockedSet.has(c.trackId)) continue;
              const row = rowBounds.get(c.trackId);
              if (!row) continue;
              const clipLeft = lanesRect.left + c.timelineStart * pps;
              const clipRight = clipLeft + Math.max(18, c.duration * pps);
              if (clipRight >= minX && clipLeft <= maxX && row.bottom >= minY && row.top <= maxY) {
                hit.add(c.id);
              }
            }
          }
          if (hit.size > 0) liveStateRef.current.props.onSelectClips(hit, Array.from(hit)[0]);
          else liveStateRef.current.props.onSelectClips(new Set(), null);
        }
      }
    };

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && (dragRef.current || trackDragRef.current || marqueeRef.current)) {
        e.preventDefault();
        e.stopPropagation();
        cancelAll();
      }
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", cancelAll);
    window.addEventListener("blur", cancelAll);
    window.addEventListener("keydown", onKey, true);
    return () => {
      stopAutoScroll();
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", cancelAll);
      window.removeEventListener("blur", cancelAll);
      window.removeEventListener("keydown", onKey, true);
    };
  }, []);

  useEffect(() => {
    if (!addMenuPos && !trMenu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setAddMenuPos(null);
        setTrMenu(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [addMenuPos, trMenu]);

  const beginScrub = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    if (!rulerRef.current) return;
    // Capture on the stable lanes container (never unmounts mid-scrub)
    captureTimelinePointer(e.pointerId);
    scrubbingRef.current = true;
    scrubCursorRef.current = { x: e.clientX, y: e.clientY };
    const rect = rulerRef.current.getBoundingClientRect();
    const sec = Number((Math.max(0, e.clientX - rect.left) / pxPerSec).toFixed(2));
    props.onSeek(sec);
    setFloatTip({ text: formatTimecode(sec), x: e.clientX, y: rect.top - 26 });
  };

  const startDrag = useCallback((e: React.PointerEvent, clip: StudioClip, mode: DragMode) => {
    if (e.button !== 0) return;
    const st = liveStateRef.current;
    const curClips = latestClipsRef.current;
    const track = st.tracks.find((t) => t.id === clip.trackId);
    if (track?.locked) return;
    e.stopPropagation();

    if (e.shiftKey && mode === "move") {
      const next = new Set(st.selectedClipIds);
      if (st.props.selectedClipId) next.add(st.props.selectedClipId);
      if (next.has(clip.id)) next.delete(clip.id);
      else next.add(clip.id);
      const nextPrimary = next.has(clip.id) ? clip.id : Array.from(next)[0] ?? null;
      st.props.onSelectClips(next, nextPrimary);
      return;
    }

    const activeGroup =
      mode === "move" && st.selectedClipIds.has(clip.id)
        ? new Set(st.selectedClipIds)
        : new Set([clip.id]);
    if (!st.selectedClipIds.has(clip.id)) st.props.onSelectClips(new Set([clip.id]), clip.id);
    if (st.linkedMode && mode !== "trim-l" && mode !== "trim-r") {
      for (const id of Array.from(activeGroup)) {
        const c = curClips.find((x) => x.id === id);
        if (c?.linkedClipId) activeGroup.add(c.linkedClipId);
      }
    } else if (st.linkedMode && clip.linkedClipId) {
      activeGroup.add(clip.linkedClipId);
    }

    // Never drag clips that sit on locked tracks
    const lockedSet = new Set(st.tracks.filter((t) => t.locked).map((t) => t.id));
    for (const id of Array.from(activeGroup)) {
      const c = curClips.find((x) => x.id === id);
      if (!c || lockedSet.has(c.trackId)) activeGroup.delete(id);
    }
    if (activeGroup.size === 0) return;
    // Capture on the stable lanes container only after confirming drag begins
    captureTimelinePointer(e.pointerId);

    const originMap = new Map<string, StudioClip>();
    for (const c of curClips) {
      if (activeGroup.has(c.id)) originMap.set(c.id, c);
    }

    dragRef.current = {
      mode,
      clipId: clip.id,
      startX: e.clientX,
      startY: e.clientY,
      startScrollLeft: scrollRef.current?.scrollLeft ?? 0,
      beforeClips: curClips,
      originMap,
      movingIds: activeGroup,
      duplicateMode: false,
      lastCursor: { x: e.clientX, y: e.clientY },
      lastShift: e.shiftKey,
      lastAlt: e.altKey,
    };
  }, []);

  const handleClipContextMenu = useCallback((e: React.MouseEvent, clipId: string) => {
    const st = liveStateRef.current;
    if (!st.selectedClipIds.has(clipId)) {
      st.props.onSelectClips(new Set([clipId]), clipId);
    } else {
      st.props.onSelectClips(new Set(st.selectedClipIds), clipId);
    }
    setCtxMenu({ clipId, x: e.clientX, y: e.clientY });
  }, []);

  const fitZoom = () => {
    const viewW = Math.max(320, (scrollRef.current?.clientWidth ?? 800) - 40);
    const dur = Math.max(4, getProjectDuration(clips) + 1);
    setPxPerSec(Math.max(2, Math.min(200, Math.floor(viewW / dur))));
  };

  const toggleAddMenu = () => {
    if (addMenuPos) return setAddMenuPos(null);
    const r = addBtnRef.current?.getBoundingClientRect();
    if (r) {
      const top = r.top - 150 > 52 ? r.top - 150 : r.bottom + 4;
      setAddMenuPos({ left: Math.max(8, r.left), top });
    }
  };

  const ctxClip = ctxMenu ? clips.find((c) => c.id === ctxMenu.clipId) ?? null : null;
  const ctxTrackLocked = Boolean(ctxClip && tracks.find((t) => t.id === ctxClip.trackId)?.locked);
  const dropInd = props.dropIndicator;

  // Auto-follow playhead during playback so the user always sees where they are
  useEffect(() => {
    if (!props.playing) return;
    let wasPausedForUser = false;
    const follow = () => {
      const scroller = scrollRef.current;
      if (!scroller) return;
      if (scrubbingRef.current || dragRef.current || marqueeRef.current || pinchRef.current) return;
      if (Date.now() < userScrollPauseUntilRef.current) {
        wasPausedForUser = true;
        return;
      }
      const now = performance.now();
      const metrics = scrollerMetricsRef.current;
      // Only measure layout dimensions occasionally (ResizeObserver & scroll keep them fresh)
      if (metrics.viewW < 60 || now - metrics.measuredAt > 1000) {
        const viewW = scroller.clientWidth;
        const scrollLeft = scroller.scrollLeft;
        const maxScroll = Math.max(0, scroller.scrollWidth - viewW);
        metrics.viewW = viewW;
        metrics.maxScroll = maxScroll;
        metrics.scrollLeft = scrollLeft;
        metrics.measuredAt = now;
        wasPausedForUser = false;
      } else if (wasPausedForUser) {
        metrics.scrollLeft = scroller.scrollLeft;
        wasPausedForUser = false;
      }
      const { viewW, maxScroll } = metrics;
      if (viewW < 60 || maxScroll <= 1) return;
      const px = liveStateRef.current.pxPerSec;
      const phX = getPlayhead() * px;
      const curLeft = metrics.scrollLeft;

      let nextLeft: number | null = null;
      if (liveStateRef.current.props.isMobile) {
        // CapCut-style continuous center follow on mobile phones (coalesced to >=3px steps)
        const desired = Math.max(0, Math.min(maxScroll, phX - viewW * 0.42));
        if (phX < curLeft + 24 || Math.abs(desired - curLeft) >= 3) {
          nextLeft = desired;
        }
      } else {
        // Smooth page-follow on tablet/desktop (keep head inside [8%, 82%] window)
        const rightLimit = curLeft + viewW * 0.82;
        const leftLimit = curLeft + viewW * 0.04;
        if (phX > rightLimit || phX < curLeft) {
          nextLeft = Math.max(0, Math.min(maxScroll, phX - viewW * 0.18));
        } else if (phX < leftLimit && curLeft > 0) {
          nextLeft = Math.max(0, Math.min(maxScroll, phX - viewW * 0.18));
        }
      }

      if (nextLeft !== null && Math.abs(nextLeft - curLeft) >= 1) {
        metrics.scrollLeft = nextLeft;
        scroller.scrollLeft = nextLeft;
      }
    };
    follow();
    return subscribePlayhead(follow);
  }, [props.playing]);

  // Prevent browser page zoom during 2-finger pinch on timeline
  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length === 2 && pinchRef.current && e.cancelable) {
        e.preventDefault();
      }
    };
    scroller.addEventListener("touchmove", onTouchMove, { passive: false });
    return () => scroller.removeEventListener("touchmove", onTouchMove);
  }, []);

  useEffect(() => {
    const el = sectionRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const scroller = scrollRef.current;
      const rect = scroller?.getBoundingClientRect();
      const anchorX = scroller && rect ? Math.max(0, e.clientX - rect.left) : 0;
      const prevPx = liveStateRef.current.pxPerSec;
      const nextPx = Math.max(2, Math.min(220, prevPx + (e.deltaY < 0 ? 12 : -12)));
      if (nextPx === prevPx) return;
      if (scroller) {
        const anchorTime = (scroller.scrollLeft + anchorX) / Math.max(1, prevPx);
        setPxPerSec(nextPx);
        requestAnimationFrame(() => {
          if (scrollRef.current) {
            scrollRef.current.scrollLeft = Math.max(0, anchorTime * nextPx - anchorX);
          }
        });
      } else {
        setPxPerSec(nextPx);
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  return (
    <section
      ref={sectionRef}
      style={{ height: props.heightPx }}
      data-px-per-sec={pxPerSec}
      className="shrink-0 border-t border-[var(--studio-border)] bg-[var(--studio-bg)] flex flex-col select-none"
    >
      <StudioTimelineToolbar
        hasSelected={Boolean(selectedClip)}
        selectedLocked={selectedLocked}
        selectedIsVideo={selectedClip?.kind === "video"}
        canDetach={canDetach}
        hasAnyVideo={clips.some((c) => c.kind === "video")}
        hasAnyImages={clips.some((c) => c.kind === "image")}
        hasAnyAudio={clips.some((c) => c.kind === "audio" || c.hasEmbeddedAudio)}
        linkedMode={linkedMode}
        rippleMode={props.rippleMode ?? true}
        v1GapCount={v1Gaps.length}
        v1GapTotalSec={v1GapTotalSec}
        v1Locked={Boolean(tracks.find((t) => t.id === "v1")?.locked)}
        canUndo={props.canUndo}
        canRedo={props.canRedo}
        busyAutoCut={props.busyAutoCut}
        busyHook={props.busyHook}
        busyBeats={props.busyBeats}
        busyVoiceover={props.busyVoiceover}
        busyProxy={props.busyProxy}
        busyScenes={props.busyScenes}
        isRecordingVoice={props.isRecordingVoice}
        voiceCountdown={props.voiceCountdown}
        rangeIn={props.rangeIn}
        rangeOut={props.rangeOut}
        beatCount={effectiveBeats.length}
        pxPerSec={pxPerSec}
        isMobile={props.isMobile}
        onOpenTracksSheet={() => setTracksSheetOpen(true)}
        autoCutDb={props.autoCutDb}
        autoCutMinSec={props.autoCutMinSec}
        autoCutPunchIn={props.autoCutPunchIn}
        autoCutStyle={props.autoCutStyle}
        autoCutAutoDb={props.autoCutAutoDb}
        autoCutLeadPad={props.autoCutLeadPad}
        autoCutTailPad={props.autoCutTailPad}
        autoCutMinKeep={props.autoCutMinKeep}
        autoCutMicroFade={props.autoCutMicroFade}
        onAutoCutDbChange={props.onAutoCutDbChange}
        onAutoCutMinSecChange={props.onAutoCutMinSecChange}
        onAutoCutPunchInChange={props.onAutoCutPunchInChange}
        onAutoCutStyleChange={props.onAutoCutStyleChange}
        onAutoCutAutoDbChange={props.onAutoCutAutoDbChange}
        onAutoCutLeadPadChange={props.onAutoCutLeadPadChange}
        onAutoCutTailPadChange={props.onAutoCutTailPadChange}
        onAutoCutMinKeepChange={props.onAutoCutMinKeepChange}
        onAutoCutMicroFadeChange={props.onAutoCutMicroFadeChange}
        onDetectHook={props.onDetectHook}
        onSplit={props.onSplit}
        onDuplicate={props.onDuplicate}
        onDetachAudio={props.onDetachAudio}
        onDelete={props.onDelete}
        onRippleDelete={props.onRippleDelete}
        onFreezeFrame={props.onFreezeFrame}
        onDramaticZoom={props.onDramaticZoom}
        onBleepAtPlayhead={props.onBleepAtPlayhead}
        onSetRangeIn={props.onSetRangeIn}
        onSetRangeOut={props.onSetRangeOut}
        onClearRange={props.onClearRange}
        onToggleLinked={props.onToggleLinked}
        onToggleRippleMode={props.onToggleRippleMode}
        onCompactGaps={props.onCompactGaps}
        onAutoCut={props.onAutoCut}
        onDetectBeats={props.onDetectBeats}
        onClearBeats={props.onClearBeats}
        onCaptureThumb={props.onCaptureThumb}
        onAddBlurRegion={props.onAddBlurRegion}
        onAddChapter={props.onAddChapter}
        onOpenSlideshow={props.onOpenSlideshow}
        onGenerateProxies={props.onGenerateProxies}
        onDetectScenes={props.onDetectScenes}
        onOpenRecorder={props.onOpenRecorder}
        onToggleVoiceover={props.onToggleVoiceover}
        onUndo={props.onUndo}
        onRedo={props.onRedo}
        onZoomOut={() => setPxPerSec((z) => Math.max(2, z - (z <= 16 ? 4 : 16)))}
        onFitZoom={fitZoom}
        onZoomIn={() => setPxPerSec((z) => Math.min(220, z + (z < 16 ? 4 : 16)))}
      />

      <div className="flex-1 flex min-h-0 overflow-hidden bg-[var(--studio-bg)]">
        {/* Track Headers (hidden on mobile — managed via Pistas bottom sheet) */}
        {!props.isMobile && (
        <div className="w-[164px] shrink-0 border-r border-[var(--studio-border)] bg-[var(--studio-panel)] flex flex-col">
          <div className="h-[28px] shrink-0 border-b border-[var(--studio-border)] px-2.5 flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-[0.05em] text-[var(--studio-text-muted)]">Pistas</span>
            <button
              ref={addBtnRef}
              type="button"
              onClick={toggleAddMenu}
              className="w-6 h-6 rounded-[5px] flex items-center justify-center text-[var(--studio-text-secondary)] hover:bg-[var(--studio-hover)] hover:text-[var(--studio-text)] cursor-pointer"
              title="Añadir pista"
              aria-label="Añadir pista"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>
          <div ref={headerScrollRef} className="flex-1 overflow-hidden">
            {tracks.map((t) => {
              const meta = trackMeta(t);
              const Icon = meta.icon;
              const isAudio = t.kind === "audio";
              const isActive = props.activeTrackId === t.id;
              const canReorder = trackReorderGroup(t) !== null;
              const isDropTarget = trackDrag?.overId === t.id && trackDrag.fromId !== t.id;
              return (
                <div
                  key={t.id}
                  data-track-header-id={t.id}
                  style={{ height: meta.height, borderLeftColor: meta.color }}
                  onClick={() => props.onSelectTrack?.(t.id)}
                  className={`relative pl-1.5 pr-1 flex items-center justify-between border-b border-[var(--studio-border)] border-l-2 cursor-pointer transition-colors ${
                    isActive ? "bg-[var(--accent-soft)]" : "hover:bg-[var(--studio-hover)]/45"
                  } ${trackDrag?.fromId === t.id ? "opacity-50" : ""}`}
                >
                  {isDropTarget && (() => {
                    const fromIdx = trackDrag ? tracks.findIndex((x) => x.id === trackDrag.fromId) : -1;
                    const toIdx = tracks.findIndex((x) => x.id === t.id);
                    const placeBelow = fromIdx >= 0 && toIdx > fromIdx;
                    return <div className={`absolute inset-x-0 ${placeBelow ? "bottom-0" : "top-0"} h-[2px] bg-[var(--accent)] z-20`} />;
                  })()}
                  <div className="flex items-center gap-1 min-w-0">
                    {canReorder ? (
                      <div
                        onPointerDown={(e) => {
                          if (e.button !== 0) return;
                          e.stopPropagation();
                          trackDragRef.current = { fromId: t.id, overId: null };
                          setTrackDrag({ fromId: t.id, overId: null });
                        }}
                        title="Arrastra para reordenar capa"
                        className="touch-none p-0.5 text-[var(--studio-text-muted)] hover:text-[var(--studio-text)] cursor-grab active:cursor-grabbing shrink-0"
                      >
                        <GripVertical className="w-3 h-3" />
                      </div>
                    ) : (
                      <span className="w-4 shrink-0" />
                    )}
                    <Icon className="w-3 h-3 shrink-0" style={{ color: t.hidden || t.muted ? "var(--studio-text-muted)" : meta.color }} />
                    {renamingTrackId === t.id ? (
                      <input
                        autoFocus
                        value={trackNameDraft}
                        onChange={(e) => setTrackNameDraft(e.target.value)}
                        onClick={(e) => e.stopPropagation()}
                        onBlur={() => {
                          if (renameCommittedRef.current) {
                            renameCommittedRef.current = false;
                            return;
                          }
                          const clean = trackNameDraft.trim();
                          if (clean) props.onRenameTrack?.(t.id, clean);
                          setRenamingTrackId(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            e.stopPropagation();
                            renameCommittedRef.current = true;
                            const clean = trackNameDraft.trim();
                            if (clean) props.onRenameTrack?.(t.id, clean);
                            setRenamingTrackId(null);
                          } else if (e.key === "Escape") {
                            e.preventDefault();
                            e.stopPropagation();
                            renameCommittedRef.current = true;
                            setRenamingTrackId(null);
                          }
                        }}
                        className="w-[58px] px-1 py-0 text-[10.5px] rounded bg-[var(--studio-bg)] border border-[var(--accent)] text-[var(--studio-text)] outline-none"
                      />
                    ) : (
                      <span
                        onDoubleClick={(e) => {
                          if (t.id === "v1") return;
                          e.stopPropagation();
                          setRenamingTrackId(t.id);
                          renameCommittedRef.current = false;
                          setTrackNameDraft(t.label);
                        }}
                        title={t.id === "v1" ? "Pista principal" : "Doble clic para renombrar"}
                        className={`text-[11px] font-medium truncate ${t.hidden || t.muted ? "text-[var(--studio-text-muted)]" : isActive ? "text-[var(--studio-text)]" : "text-[var(--studio-text-secondary)]"}`}
                      >
                        {meta.label}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-0.5 shrink-0">
                    {isAudio ? (
                      <>
                        <button
                          type="button"
                          aria-label={t.solo ? `Quitar Solo de ${meta.label}` : `Solo ${meta.label}`}
                          aria-pressed={Boolean(t.solo)}
                          onClick={(e) => { e.stopPropagation(); props.onToggleTrack(t.id, "solo"); }}
                          className={`w-5 h-5 rounded text-[9.5px] font-bold flex items-center justify-center hover:bg-[var(--studio-hover)] cursor-pointer ${t.solo ? "bg-amber-500/25 text-amber-300" : "text-[var(--studio-text-muted)] hover:text-[var(--studio-text)]"}`}
                          title="Solo"
                        >
                          S
                        </button>
                        <button
                          type="button"
                          aria-label={t.muted ? `Activar sonido de ${meta.label}` : `Silenciar ${meta.label}`}
                          aria-pressed={t.muted}
                          onClick={(e) => { e.stopPropagation(); props.onToggleTrack(t.id, "muted"); }}
                          className={`w-5 h-5 rounded flex items-center justify-center hover:bg-[var(--studio-hover)] cursor-pointer ${t.muted ? "text-[var(--danger)]" : "text-[var(--studio-text-muted)] hover:text-[var(--studio-text)]"}`}
                          title={t.muted ? "Activar sonido" : "Silenciar pista"}
                        >
                          {t.muted ? <VolumeX className="w-3 h-3" /> : <Volume2 className="w-3 h-3" />}
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        aria-label={t.hidden ? `Mostrar capa ${meta.label}` : `Ocultar capa ${meta.label}`}
                        aria-pressed={t.hidden}
                        onClick={(e) => { e.stopPropagation(); props.onToggleTrack(t.id, "hidden"); }}
                        className={`w-5 h-5 rounded flex items-center justify-center hover:bg-[var(--studio-hover)] cursor-pointer ${t.hidden ? "text-[var(--studio-text-muted)] opacity-60" : "text-[var(--studio-text-muted)] hover:text-[var(--studio-text)]"}`}
                        title={t.hidden ? "Mostrar capa" : "Ocultar capa"}
                      >
                        {t.hidden ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                      </button>
                    )}
                    <button
                      type="button"
                      aria-label={t.locked ? `Desbloquear ${meta.label}` : `Bloquear ${meta.label}`}
                      aria-pressed={t.locked}
                      onClick={(e) => { e.stopPropagation(); props.onToggleTrack(t.id, "locked"); }}
                      className={`w-5 h-5 rounded flex items-center justify-center hover:bg-[var(--studio-hover)] cursor-pointer ${t.locked ? "text-[var(--accent)]" : "text-[var(--studio-text-muted)] hover:text-[var(--studio-text)]"}`}
                      title={t.locked ? "Desbloquear pista" : "Bloquear pista"}
                    >
                      {t.locked ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                    </button>
                    {t.id === "s1" && props.onClearSubTrack && clips.some((cl) => cl.trackId === t.id && cl.kind === "subtitle") && (
                      <button
                        type="button"
                        disabled={t.locked}
                        aria-label={`Vaciar subtítulos de ${meta.label}`}
                        onClick={(e) => { e.stopPropagation(); props.onClearSubTrack?.(t.id); }}
                        className="w-5 h-5 rounded flex items-center justify-center hover:bg-[var(--danger-soft)] disabled:opacity-30 text-[var(--studio-text-muted)] hover:text-[var(--danger)] cursor-pointer disabled:cursor-not-allowed"
                        title={t.locked ? "Desbloquea la pista para vaciarla" : `Vaciar subtítulos de ${meta.label}`}
                      >
                        <Trash2 className="w-2.5 h-2.5" />
                      </button>
                    )}
                    {t.id !== "v1" && t.id !== "a1" && t.id !== "s1" && t.id !== "t1" && props.onDeleteTrack && (
                      <button
                        type="button"
                        disabled={t.locked}
                        aria-label={`Eliminar pista ${meta.label}`}
                        onClick={(e) => { e.stopPropagation(); props.onDeleteTrack?.(t.id); }}
                        className="w-5 h-5 rounded flex items-center justify-center hover:bg-[var(--danger-soft)] disabled:opacity-30 text-[var(--studio-text-muted)] hover:text-[var(--danger)] cursor-pointer disabled:cursor-not-allowed"
                        title={t.locked ? "Desbloquea la pista para eliminarla" : "Eliminar pista"}
                      >
                        <Trash2 className="w-2.5 h-2.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
        )}

        {/* Scrollable Lanes */}
        <div
          ref={scrollRef}
          onWheel={(e) => {
            if (!e.ctrlKey && !e.metaKey) userScrollPauseUntilRef.current = Date.now() + 1400;
          }}
          onTouchStart={(e) => {
            userScrollPauseUntilRef.current = Date.now() + 1400;
            if (e.touches.length === 2) {
              // Cancel any in-progress single-finger drag or scrub so pinch zooming never mutates clips
              if (dragRef.current) {
                const before = dragRef.current.beforeClips;
                dragRef.current = null;
                releaseTimelineCapture();
                stopAutoScroll();
                setFloatTip(null);
                setSnapLine(null);
                setHoverTrack(null);
                liveStateRef.current.props.onUpdateClipsLive(before);
              }
              if (scrubbingRef.current) {
                scrubbingRef.current = false;
                releaseTimelineCapture();
                stopAutoScroll();
                setFloatTip(null);
              }
              const dx = e.touches[0].clientX - e.touches[1].clientX;
              const dy = e.touches[0].clientY - e.touches[1].clientY;
              const scroller = scrollRef.current;
              const rect = scroller?.getBoundingClientRect();
              const midX = (e.touches[0].clientX + e.touches[1].clientX) / 2;
              const anchorX = scroller && rect ? Math.max(0, midX - rect.left) : 0;
              const anchorSec = scroller ? (scroller.scrollLeft + anchorX) / Math.max(1, pxPerSec) : 0;
              pinchRef.current = { startDist: Math.hypot(dx, dy), startPx: pxPerSec, anchorX, anchorSec };
            }
          }}
          onTouchMove={(e) => {
            userScrollPauseUntilRef.current = Date.now() + 1400;
            if (e.touches.length === 2 && pinchRef.current) {
              const dx = e.touches[0].clientX - e.touches[1].clientX;
              const dy = e.touches[0].clientY - e.touches[1].clientY;
              const dist = Math.hypot(dx, dy);
              if (pinchRef.current.startDist > 12) {
                const { startDist, startPx, anchorX, anchorSec } = pinchRef.current;
                const ratio = dist / startDist;
                const next = Math.max(2, Math.min(220, Math.round(startPx * ratio)));
                if (next !== liveStateRef.current.pxPerSec) {
                  setPxPerSec(next);
                }
                const scroller = scrollRef.current;
                if (scroller) {
                  if (pinchRafRef.current) cancelAnimationFrame(pinchRafRef.current);
                  pinchRafRef.current = requestAnimationFrame(() => {
                    pinchRafRef.current = 0;
                    const targetLeft = Math.max(0, anchorSec * next - anchorX);
                    scroller.scrollLeft = targetLeft;
                    scrollerMetricsRef.current.scrollLeft = targetLeft;
                  });
                }
              }
            }
          }}
          onTouchEnd={(e) => {
            if (e.touches.length < 2) pinchRef.current = null;
          }}
          onTouchCancel={() => {
            pinchRef.current = null;
          }}
          onScroll={(e) => {
            if (headerScrollRef.current) headerScrollRef.current.scrollTop = e.currentTarget.scrollTop;
            if (!scrollRafRef.current) {
              scrollRafRef.current = requestAnimationFrame(() => {
                scrollRafRef.current = 0;
                syncViewRange();
              });
            }
          }}
          className="flex-1 overflow-x-auto overflow-y-auto relative studio-scroll"
        >
          <div ref={lanesRef} style={{ width: timelineWidth, minWidth: "100%" }} className="relative min-h-full">
            <div
              ref={rulerRef}
              onPointerDown={beginScrub}
              className="touch-none h-[28px] sticky top-0 z-10 border-b border-[var(--studio-border)] bg-[var(--studio-panel)] cursor-ew-resize"
            >
              {ticks.map((t) => (
                <div
                  key={t}
                  style={{ left: t * pxPerSec }}
                  className="absolute top-0 bottom-0 border-l border-[var(--studio-border-strong)] pl-1.5 pt-[10px] font-mono text-[11px] leading-none tabular text-[var(--studio-text-muted)] pointer-events-none"
                >
                  {formatTimecode(t)}
                </div>
              ))}
              {(props.chapters ?? []).map((ch) => {
                const cx = ch.time * pxPerSec;
                if (cx < viewRange.start - 60 || cx > viewRange.end + 60) return null;
                return (
                  <button
                    key={ch.id}
                    type="button"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      props.onSeek(ch.time);
                    }}
                    style={{ left: cx }}
                    title={`Capítulo: ${ch.label} (${formatTimecode(ch.time)})`}
                    className="absolute top-[2px] -translate-x-[1px] z-20 px-1 py-[1px] rounded-[3px] bg-[#10b981] text-[#042318] text-[9px] font-bold leading-none max-w-[92px] truncate cursor-pointer hover:brightness-110 shadow"
                  >
                    {ch.label}
                  </button>
                );
              })}
            </div>

            {tracks.map((track) => {
              const meta = trackMeta(track);
              const laneClips = clipsByTrack.get(track.id) ?? [];
              const isClipHover = hoverTrack?.id === track.id;
              const isDropInd = dropInd?.trackId === track.id;
              return (
                <div
                  key={track.id}
                  data-drop-zone="timeline-lane"
                  data-track-id={track.id}
                  data-track-kind={track.kind}
                  data-track-locked={track.locked ? "true" : "false"}
                  data-px-per-sec={pxPerSec}
                  style={{ height: meta.height }}
                  onPointerDown={(e) => {
                    if (e.button !== 0) return;
                    const rect = e.currentTarget.getBoundingClientRect();
                    const x = Math.max(0, e.clientX - rect.left);
                    const sec = Number((x / pxPerSec).toFixed(2));
                    if (e.pointerType === "touch") {
                      // Defer seek/deselect until pointerUp so horizontal scrolling stays clean
                      touchTapRef.current = { x: e.clientX, y: e.clientY, sec };
                      return;
                    }
                    props.onSelectClips(new Set(), null);
                    props.onSeek(sec);
                    marqueeRef.current = { startX: e.clientX, startY: e.clientY, curX: e.clientX, curY: e.clientY };
                    setMarquee(marqueeRef.current);
                  }}
                  onPointerUp={(e) => {
                    if (e.pointerType === "touch" && touchTapRef.current) {
                      const moved = Math.hypot(e.clientX - touchTapRef.current.x, e.clientY - touchTapRef.current.y);
                      if (moved < 8) {
                        props.onSelectClips(new Set(), null);
                        props.onSeek(touchTapRef.current.sec);
                      }
                      touchTapRef.current = null;
                    }
                  }}
                  onPointerCancel={() => {
                    touchTapRef.current = null;
                  }}
                  className={`relative border-b border-white/6 transition-colors ${track.hidden || track.muted ? "opacity-45" : ""} ${
                    isClipHover
                      ? hoverTrack.valid ? "bg-[var(--accent-soft)]" : "bg-[var(--danger-soft)]"
                      : isDropInd
                        ? dropInd.valid ? "bg-[var(--accent-soft)]" : "bg-[var(--danger-soft)]"
                        : ""
                  }`}
                >
                  {isDropInd && (
                    <div
                      style={{ left: dropInd.timeSec * pxPerSec }}
                      className={`pointer-events-none absolute top-0 bottom-0 w-[2px] z-30 ${dropInd.valid ? "bg-[var(--accent)]" : "bg-[var(--danger)]"}`}
                    >
                      <div className={`px-1.5 py-0.5 -ml-1 rounded font-mono text-[10.5px] font-semibold whitespace-nowrap text-white ${dropInd.valid ? "bg-[var(--accent)]" : "bg-[#C82828]"}`}>
                        {dropInd.label || formatTimecode(dropInd.timeSec)}
                      </div>
                    </div>
                  )}

                  {track.id === "v1" && !track.locked && props.onCloseGap && v1Gaps.map(([gs, ge]) => {
                    const gx = gs * pxPerSec;
                    const gw = (ge - gs) * pxPerSec;
                    if (gx + gw < viewRange.start - 20 || gx > viewRange.end + 20 || gw < 10) return null;
                    const gDur = ge - gs;
                    return (
                      <button
                        key={`gap-${gs}-${ge}`}
                        type="button"
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          props.onCloseGap?.(gs, ge, "v1");
                        }}
                        style={{
                          left: gx,
                          width: gw,
                          backgroundImage:
                            "repeating-linear-gradient(-45deg, rgba(245,158,11,0.10) 0px, rgba(245,158,11,0.10) 5px, rgba(0,0,0,0) 5px, rgba(0,0,0,0) 10px)",
                        }}
                        title={`Espacio vacío (${gDur.toFixed(2)} s) — clic para cerrar hueco y sincronizar pistas`}
                        aria-label={`Cerrar hueco de ${gDur.toFixed(1)} segundos`}
                        className="group absolute top-[2px] bottom-[2px] rounded-[5px] border border-dashed border-amber-500/45 hover:border-amber-400 hover:bg-amber-500/15 flex items-center justify-center cursor-pointer transition-colors z-[8] overflow-hidden"
                      >
                        {gw >= 54 && (
                          <span className="px-1.5 py-[1px] rounded bg-[#14120c]/85 border border-amber-500/40 text-[10px] font-mono font-medium text-amber-300 group-hover:text-amber-100 whitespace-nowrap">
                            Cerrar −{gDur.toFixed(1)}s
                          </span>
                        )}
                      </button>
                    );
                  })}

                  {laneClips.map((c) => {
                    const selected = c.id === selectedClipId || selectedClipIds.has(c.id);
                    const leftPx = c.timelineStart * pxPerSec;
                    const w = Math.max(18, c.duration * pxPerSec);
                    const keepMounted = selected || c.id.startsWith("dup-preview-");
                    if (!keepMounted && (leftPx + w < viewRange.start || leftPx > viewRange.end)) {
                      return null;
                    }
                    const isMissing = Boolean(
                      (c.src && props.missingPaths.has(c.src)) ||
                      (c.bgMaskPath && props.missingPaths.has(c.bgMaskPath))
                    );
                    const isLocalOnly = Boolean(c.src && !isMissing && props.localOnlyPaths?.has(c.src));
                    const isOverlap = track.id !== "v1" && hasOverlapOnTrack(c.timelineStart, c.duration, track.id, laneClips, new Set([c.id]));
                    return (
                      <StudioTimelineClip
                        key={c.id}
                        clip={c}
                        pxPerSec={pxPerSec}
                        selected={selected}
                        isMissing={isMissing}
                        isLocalOnly={isLocalOnly}
                        localUrl={c.src ? props.localUrlMap?.[c.src] : undefined}
                        isOverlap={isOverlap}
                        locked={track.locked}
                        linkedMode={linkedMode}
                        isMobile={props.isMobile}
                        onStartDrag={startDrag}
                        onTapSelect={(cid) => props.onSelectClip(cid)}
                        onContextMenu={handleClipContextMenu}
                        onLongPress={(cid, x, y) => {
                          props.onSelectClip(cid);
                          setCtxMenu({ clipId: cid, x, y });
                        }}
                        onSeekKeyframe={(cid, tSec) => { props.onSelectClip(cid); props.onSeek(tSec); }}
                        onMoveKeyframe={(cid, oldT, newT, done, cancel) => {
                          if (done) {
                            const before = kfDragBeforeRef.current;
                            kfDragBeforeRef.current = null;
                            kfDragIdsRef.current = null;
                            if (cancel) {
                              if (before) {
                                latestClipsRef.current = before;
                                props.onUpdateClipsLive(before);
                              }
                              return;
                            }
                            if (before && before !== latestClipsRef.current) {
                              props.onCommitClips(before, latestClipsRef.current);
                            }
                            return;
                          }
                          if (!kfDragBeforeRef.current) {
                            kfDragBeforeRef.current = latestClipsRef.current;
                            const targetClip = latestClipsRef.current.find((item) => item.id === cid);
                            const matched = new Set<string>();
                            if (targetClip?.keyframes) {
                              for (const k of targetClip.keyframes) {
                                if (Math.abs(k.time - oldT) <= 0.005) matched.add(k.id);
                              }
                              if (matched.size === 0) {
                                for (const k of targetClip.keyframes) {
                                  if (Math.abs(k.time - oldT) <= 0.05) matched.add(k.id);
                                }
                              }
                            }
                            kfDragIdsRef.current = matched;
                          }
                          const dragIds = kfDragIdsRef.current;
                          if (!dragIds || dragIds.size === 0) return;
                          const next = latestClipsRef.current.map((item) => {
                            if (item.id !== cid || !item.keyframes) return item;
                            return {
                              ...item,
                              keyframes: item.keyframes
                                .map((k) => (dragIds.has(k.id) ? { ...k, time: newT } : k))
                                .sort((a, b) => a.time - b.time),
                            };
                          });
                          latestClipsRef.current = next;
                          props.onUpdateClipsLive(next);
                        }}
                        onRemoveKeyframe={(cid, kt) => {
                          const before = latestClipsRef.current;
                          const after = before.map((item) => {
                            if (item.id !== cid || !item.keyframes) return item;
                            const hasExact = item.keyframes.some((k) => Math.abs(k.time - kt) <= 0.005);
                            const tol = hasExact ? 0.005 : 0.05;
                            return { ...item, keyframes: item.keyframes.filter((k) => Math.abs(k.time - kt) > tol) };
                          });
                          props.onCommitClips(before, after);
                        }}
                      />
                    );
                  })}

                  {track.kind === "video" && !track.locked && props.onSetClipTransition && findAdjacentCutPairs(laneClips, track.id).map(({ prev, next, cutTime }) => {
                    const cutX = cutTime * pxPerSec;
                    if (cutX < viewRange.start - 20 || cutX > viewRange.end + 20) return null;
                    if (prev.duration * pxPerSec < 28 || next.duration * pxPerSec < 28) return null;
                    const activeTr = next.transitionIn !== "none";
                    return (
                      <button
                        key={`tr-${prev.id}-${next.id}`}
                        type="button"
                        data-cut-btn="true"
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          const r = (e.currentTarget as HTMLButtonElement).getBoundingClientRect();
                          setTrMenu({ clipId: next.id, trackId: track.id, x: r.left + r.width / 2, y: r.top });
                        }}
                        style={{ left: cutX - (props.isMobile ? 14 : 10) }}
                        title={
                          activeTr
                            ? `Transición: ${TRANSITION_OPTIONS.find((o) => o.id === next.transitionIn)?.label ?? next.transitionIn} (${next.transitionDur.toFixed(1)}s) — clic para cambiar`
                            : "Añadir transición entre clips"
                        }
                        aria-label={activeTr ? "Cambiar transición del corte" : "Añadir transición entre clips"}
                        className={`absolute top-1/2 -translate-y-1/2 z-25 ${
                          props.isMobile ? "w-7 h-7 rounded-[7px]" : "w-5 h-5 rounded-[5px]"
                        } border flex items-center justify-center cursor-pointer transition-[transform,opacity,background-color] hover:scale-110 ${
                          activeTr
                            ? "bg-[var(--accent)] border-white/80 text-white shadow-md"
                            : "bg-[var(--studio-elevated)]/90 border-white/30 text-white/80 opacity-80 md:opacity-65 hover:opacity-100 hover:bg-[var(--accent)] hover:border-white"
                        }`}
                      >
                        {activeTr ? <Sparkles className="w-3 h-3" /> : <Plus className="w-3 h-3" />}
                      </button>
                    );
                  })}
                </div>
              );
            })}

            {effectiveBeats.map((bt, idx) => (
              <div key={idx} style={{ left: bt * pxPerSec }} className="absolute top-0 bottom-0 w-px border-l border-dashed border-[#f59e0b]/45 pointer-events-none z-[12]">
                <div className="w-[5px] h-[5px] -ml-[3px] mt-[19px] rounded-full bg-[#fbbf24]" />
              </div>
            ))}

            {(props.rangeIn !== null || props.rangeOut !== null) && (() => {
              const projDur = getProjectDuration(clips);
              const s = Math.max(0, Math.min(projDur, props.rangeIn ?? 0));
              const e = Math.max(s + 0.1, Math.min(Math.max(projDur, s + 0.1), props.rangeOut ?? projDur));
              return (
                <div style={{ left: s * pxPerSec, width: Math.max(4, (e - s) * pxPerSec) }} className="absolute top-0 bottom-0 bg-[var(--accent-soft)] border-x border-[var(--accent)]/75 pointer-events-none z-[15]" />
              );
            })()}

            <AnimatePresence>
              {snapLine !== null && (
                <motion.div
                  key={`snap-${snapLine}`}
                  initial={{ opacity: 0.35, scaleX: 2.2 }}
                  animate={{ opacity: 1, scaleX: 1, transition: SPRING_SNAPPY }}
                  exit={{ opacity: 0, transition: EASE_EXIT }}
                  style={{
                    left: snapLine * pxPerSec,
                    boxShadow: "0 0 10px color-mix(in srgb, var(--accent) 75%, transparent)",
                  }}
                  className="pointer-events-none absolute top-0 bottom-0 w-[1.5px] bg-[var(--accent)] z-20"
                />
              )}
            </AnimatePresence>

            <TimelinePlayhead pxPerSec={pxPerSec} isMobile={props.isMobile} onStartScrub={beginScrub} />
          </div>
        </div>
      </div>

      {/* Marquee Selection Box */}
      {marquee && Math.abs(marquee.curX - marquee.startX) + Math.abs(marquee.curY - marquee.startY) > 6 && (() => {
        const sr = scrollRef.current?.getBoundingClientRect();
        const rawL = Math.min(marquee.startX, marquee.curX);
        const rawT = Math.min(marquee.startY, marquee.curY);
        const rawR = Math.max(marquee.startX, marquee.curX);
        const rawB = Math.max(marquee.startY, marquee.curY);
        const left = sr ? Math.max(sr.left, rawL) : rawL;
        const top = sr ? Math.max(sr.top, rawT) : rawT;
        const right = sr ? Math.min(sr.right, rawR) : rawR;
        const bottom = sr ? Math.min(sr.bottom, rawB) : rawB;
        if (right <= left || bottom <= top) return null;
        return (
          <div
            style={{
              left,
              top,
              width: right - left,
              height: bottom - top,
            }}
            className="fixed z-40 pointer-events-none border border-[var(--accent)] bg-[var(--accent-soft)] rounded-[2px]"
          />
        );
      })()}

      {/* Add Track Fixed Popover */}
      <AnimatePresence>
        {addMenuPos && (
          <>
            <div className="fixed inset-0 z-40" onClick={() => setAddMenuPos(null)} />
            <motion.div
              {...POPOVER_MOTION}
              role="menu"
              aria-label="Añadir nueva pista"
              style={{ left: addMenuPos.left, top: addMenuPos.top }}
              className="fixed z-50 w-[164px] rounded-[10px] border border-[var(--studio-border-strong)] bg-[var(--studio-elevated)] p-1 shadow-[var(--shadow-float)]"
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => { props.onAddTrack("video"); setAddMenuPos(null); }}
                className="w-full text-left px-2.5 py-1.5 rounded-[6px] text-[12px] text-[var(--studio-text)] hover:bg-[var(--studio-hover)] flex items-center gap-2 cursor-pointer"
              >
                <Layers className="w-3.5 h-3.5 text-[#818cf8]" /> Capa extra
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => { props.onAddTrack("audio"); setAddMenuPos(null); }}
                className="w-full text-left px-2.5 py-1.5 rounded-[6px] text-[12px] text-[var(--studio-text)] hover:bg-[var(--studio-hover)] flex items-center gap-2 cursor-pointer"
              >
                <Music className="w-3.5 h-3.5 text-[#34d399]" /> Pista de Audio
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => { props.onAddTrack("text"); setAddMenuPos(null); }}
                className="w-full text-left px-2.5 py-1.5 rounded-[6px] text-[12px] text-[var(--studio-text)] hover:bg-[var(--studio-hover)] flex items-center gap-2 cursor-pointer"
              >
                <Type className="w-3.5 h-3.5 text-[#f59e0b]" /> Pista de Texto
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => { props.onAddTrack("subtitle"); setAddMenuPos(null); }}
                className="w-full text-left px-2.5 py-1.5 rounded-[6px] text-[12px] text-[var(--studio-text)] hover:bg-[var(--studio-hover)] flex items-center gap-2 cursor-pointer"
              >
                <Captions className="w-3.5 h-3.5 text-[#c084fc]" /> Pista de Subtítulos
              </button>
            </motion.div>
          </>
        )}
      </AnimatePresence>

      {/* Floating Timecode Tooltip */}
      {floatTip && (
        <div
          style={{ left: Math.max(8, Math.min(window.innerWidth - 180, floatTip.x - 42)), top: Math.max(8, floatTip.y) }}
          className={`fixed z-50 px-2 py-0.5 rounded-[5px] text-white font-mono text-[11px] font-semibold tabular pointer-events-none shadow-lg ${
            floatTip.tone === "bad" ? "bg-[var(--danger-fill)]" : floatTip.tone === "alt" ? "bg-[var(--warning)]" : "bg-[var(--accent)]"
          }`}
        >
          {floatTip.text}
        </div>
      )}

      {/* Cut Transition Popover */}
      <AnimatePresence>
        {trMenu && (() => {
          const targetClip = clips.find((c) => c.id === trMenu.clipId);
          if (!targetClip) return null;
          const trackCuts = findAdjacentCutPairs(clipsByTrack.get(trMenu.trackId) ?? [], trMenu.trackId);
          const hasAnyActive = trackCuts.some((p) => p.next.transitionIn !== "none");
          const estH = 248;
          const left = Math.max(8, Math.min(window.innerWidth - 260, trMenu.x - 126));
          const top = Math.max(8, Math.min(window.innerHeight - estH - 8, trMenu.y - estH > 12 ? trMenu.y - estH : trMenu.y + 18));
          return (
            <>
              <div className={`fixed inset-0 z-[950] ${props.isMobile ? "bg-black/45" : ""}`} onClick={() => setTrMenu(null)} />
              <motion.div
                {...(props.isMobile
                  ? { initial: { y: "100%" }, animate: { y: 0 }, exit: { y: "100%" }, transition: { duration: 0.22, ease: [0.16, 1, 0.3, 1] as const } }
                  : POPOVER_MOTION)}
                role="dialog"
                aria-label="Transición entre clips"
                style={
                  props.isMobile
                    ? { paddingBottom: "calc(16px + env(safe-area-inset-bottom, 0px))" }
                    : { left, top, width: 252 }
                }
                className={
                  props.isMobile
                    ? "fixed inset-x-0 bottom-0 z-[960] max-h-[70dvh] overflow-y-auto studio-scroll rounded-t-[18px] border-t border-[var(--studio-border-strong)] bg-[var(--studio-elevated)] p-4 shadow-[0_-18px_48px_rgba(0,0,0,0.65)] flex flex-col gap-3"
                    : "fixed z-[960] rounded-[11px] border border-[var(--studio-border-strong)] bg-[var(--studio-elevated)] p-3 shadow-[var(--shadow-float)] flex flex-col gap-2.5"
                }
              >
                {props.isMobile && <div className="mx-auto -mt-1 h-1 w-10 rounded-full bg-white/22 shrink-0" />}
                <div className="flex items-center justify-between">
                  <span className="text-[12px] font-semibold text-[var(--studio-text)] flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-[var(--accent)]" /> Transición del corte
                  </span>
                  {hasAnyActive && props.onApplyTransitionToAll && (
                    <button
                      type="button"
                      onClick={() => {
                        props.onApplyTransitionToAll?.(trMenu.trackId, "none", 0.5);
                        setTrMenu(null);
                      }}
                      className="text-[10.5px] text-[var(--studio-text-muted)] hover:text-[var(--danger)] cursor-pointer"
                    >
                      Quitar todas
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-3 gap-1">
                  {TRANSITION_OPTIONS.map((tr) => {
                    const active = targetClip.transitionIn === tr.id;
                    return (
                      <button
                        key={tr.id}
                        type="button"
                        onClick={() => {
                          props.onSetClipTransition?.(
                            targetClip.id,
                            tr.id,
                            targetClip.transitionDur || 0.5
                          );
                        }}
                        className={`h-7 rounded-[6px] text-[11px] border cursor-pointer transition-colors ${
                          active
                            ? "bg-[var(--accent)] text-white border-[var(--accent)] font-medium"
                            : "bg-[var(--studio-bg)] border-[var(--studio-border)] text-[var(--studio-text-secondary)] hover:bg-[var(--studio-hover)] hover:text-[var(--studio-text)]"
                        }`}
                      >
                        {tr.label}
                      </button>
                    );
                  })}
                </div>
                {targetClip.transitionIn !== "none" && (
                  <PrecisionSlider
                    label="Duración"
                    value={targetClip.transitionDur || 0.5}
                    min={0.2}
                    max={1.5}
                    step={0.1}
                    defaultValue={0.5}
                    formatValue={(v) => `${v.toFixed(1)}s`}
                    onChange={(d) => props.onSetClipTransition?.(targetClip.id, targetClip.transitionIn, d)}
                  />
                )}
                {trackCuts.length > 1 && props.onApplyTransitionToAll && (
                  <button
                    type="button"
                    onClick={() => {
                      props.onApplyTransitionToAll?.(
                        trMenu.trackId,
                        targetClip.transitionIn,
                        targetClip.transitionDur || 0.5
                      );
                      setTrMenu(null);
                    }}
                    className="w-full py-1.5 rounded-[7px] aura-btn-accent text-[11.5px] font-medium cursor-pointer"
                  >
                    Aplicar a todos los cortes ({trackCuts.length})
                  </button>
                )}
              </motion.div>
            </>
          );
        })()}
      </AnimatePresence>

      {/* Clip Right-Click Context Menu */}
      {ctxClip && ctxMenu && (
        <StudioClipContextMenu
          clip={ctxClip}
          x={ctxMenu.x}
          y={ctxMenu.y}
          locked={ctxTrackLocked}
          canDetach={!ctxTrackLocked && ctxClip.kind === "video" && ctxClip.hasEmbeddedAudio}
          canPaste={props.canPaste}
          canPasteStyle={props.canPasteStyle}
          isMobile={props.isMobile}
          onClose={() => setCtxMenu(null)}
          onSplit={props.onSplit}
          onCopy={props.onCopy}
          onCut={props.onCut}
          onPaste={props.onPaste}
          onCopyStyle={props.onCopyStyle}
          onPasteStyle={props.onPasteStyle}
          onDuplicate={props.onDuplicate}
          onDetachAudio={props.onDetachAudio}
          onFreezeFrame={props.onFreezeFrame}
          onToggleMute={() => props.onToggleClipMute(ctxClip.id)}
          onGenerateSubsForClip={props.onGenerateSubsForClip ? () => props.onGenerateSubsForClip?.(ctxClip.id) : undefined}
          hasOverlappingSubs={clips.some(
            (cl) =>
              cl.kind === "subtitle" &&
              cl.timelineStart + cl.duration > ctxClip.timelineStart + 0.05 &&
              cl.timelineStart < ctxClip.timelineStart + ctxClip.duration - 0.05
          )}
          subsBusy={props.subsBusy}
          onDelete={props.onDelete}
          onRippleDelete={props.onRippleDelete}
        />
      )}

      {/* Mobile Tracks Bottom Sheet */}
      {props.isMobile && (
        <MobileStudioSheet
          open={tracksSheetOpen}
          title="Gestionar pistas"
          onClose={() => setTracksSheetOpen(false)}
        >
          <div className="flex-1 overflow-y-auto studio-scroll p-3.5 space-y-2">
            {tracks.map((t) => {
              const meta = trackMeta(t);
              const Icon = meta.icon;
              const isAudio = t.kind === "audio";
              const isActive = props.activeTrackId === t.id;
              return (
                <div
                  key={t.id}
                  onClick={() => props.onSelectTrack?.(t.id)}
                  className={`flex items-center justify-between gap-2 rounded-xl border p-2.5 ${
                    isActive
                      ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                      : "border-white/10 bg-white/[0.04]"
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg"
                      style={{ backgroundColor: "rgba(255,255,255,0.08)", color: meta.color }}
                    >
                      <Icon className="h-4 w-4" />
                    </span>
                    <span className="truncate text-[13px] font-medium text-white">
                      {meta.label}
                    </span>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {isAudio && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          props.onToggleTrack(t.id, "solo");
                        }}
                        aria-label={t.solo ? `Quitar Solo de ${meta.label}` : `Solo ${meta.label}`}
                        className={`flex h-9 w-9 items-center justify-center rounded-lg text-[12px] font-bold ${
                          t.solo ? "bg-amber-500/25 text-amber-300" : "bg-white/8 text-white/80"
                        }`}
                      >
                        S
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        props.onToggleTrack(t.id, "muted");
                      }}
                      aria-label={t.muted ? `Activar audio de ${meta.label}` : `Silenciar ${meta.label}`}
                      className={`flex h-9 w-9 items-center justify-center rounded-lg ${
                        t.muted ? "bg-[#ef4444]/20 text-[#fca5a5]" : "bg-white/8 text-white/80"
                      }`}
                    >
                      {t.muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
                    </button>
                    {!isAudio && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          props.onToggleTrack(t.id, "hidden");
                        }}
                        aria-label={t.hidden ? `Mostrar ${meta.label}` : `Ocultar ${meta.label}`}
                        className={`flex h-9 w-9 items-center justify-center rounded-lg ${
                          t.hidden ? "bg-amber-500/20 text-amber-200" : "bg-white/8 text-white/80"
                        }`}
                      >
                        {t.hidden ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        props.onToggleTrack(t.id, "locked");
                      }}
                      aria-label={t.locked ? `Desbloquear ${meta.label}` : `Bloquear ${meta.label}`}
                      className={`flex h-9 w-9 items-center justify-center rounded-lg ${
                        t.locked ? "bg-amber-500/20 text-amber-200" : "bg-white/8 text-white/80"
                      }`}
                    >
                      {t.locked ? <Lock className="h-4 w-4" /> : <Unlock className="h-4 w-4" />}
                    </button>
                    {t.id === "s1" && props.onClearSubTrack && clips.some((cl) => cl.trackId === t.id && cl.kind === "subtitle") && (
                      <button
                        type="button"
                        disabled={t.locked}
                        onClick={(e) => {
                          e.stopPropagation();
                          props.onClearSubTrack?.(t.id);
                        }}
                        aria-label={`Vaciar subtítulos de ${meta.label}`}
                        className="flex h-9 w-9 items-center justify-center rounded-lg bg-white/8 text-white/75 disabled:opacity-35 active:bg-[#ef4444]/25 active:text-[#fca5a5]"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                    {t.id !== "v1" && t.id !== "a1" && t.id !== "s1" && t.id !== "t1" && props.onDeleteTrack && (
                      <button
                        type="button"
                        disabled={t.locked}
                        onClick={(e) => {
                          e.stopPropagation();
                          props.onDeleteTrack?.(t.id);
                        }}
                        aria-label={`Eliminar pista ${meta.label}`}
                        className="flex h-9 w-9 items-center justify-center rounded-lg bg-white/8 text-white/75 disabled:opacity-35 active:bg-[#ef4444]/25 active:text-[#fca5a5]"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
            <div className="pt-2 border-t border-white/10">
              <div className="text-[11px] font-semibold text-white/55 mb-2">Añadir nueva pista</div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => { props.onAddTrack("video"); setTracksSheetOpen(false); }}
                  className="flex h-10 items-center justify-center gap-2 rounded-xl bg-white/8 text-[12.5px] font-medium text-white active:bg-white/16"
                >
                  <Layers className="h-4 w-4 text-[var(--studio-overlay)]" /> Video
                </button>
                <button
                  type="button"
                  onClick={() => { props.onAddTrack("audio"); setTracksSheetOpen(false); }}
                  className="flex h-10 items-center justify-center gap-2 rounded-xl bg-white/8 text-[12.5px] font-medium text-white active:bg-white/16"
                >
                  <Music className="h-4 w-4 text-[var(--studio-audio)]" /> Audio
                </button>
                <button
                  type="button"
                  onClick={() => { props.onAddTrack("text"); setTracksSheetOpen(false); }}
                  className="flex h-10 items-center justify-center gap-2 rounded-xl bg-white/8 text-[12.5px] font-medium text-white active:bg-white/16"
                >
                  <Type className="h-4 w-4 text-[var(--studio-text-track)]" /> Texto
                </button>
                <button
                  type="button"
                  onClick={() => { props.onAddTrack("subtitle"); setTracksSheetOpen(false); }}
                  className="flex h-10 items-center justify-center gap-2 rounded-xl bg-white/8 text-[12.5px] font-medium text-white active:bg-white/16"
                >
                  <Captions className="h-4 w-4 text-[var(--studio-sub)]" /> Subs
                </button>
              </div>
            </div>
          </div>
        </MobileStudioSheet>
      )}
    </section>
  );
});
