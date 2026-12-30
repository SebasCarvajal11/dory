import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { AlertTriangle, Link2 } from "lucide-react";
import { Dialog } from "../components/ui/Dialog";
import { ModalConfirm } from "../components/ui/ModalConfirm";
import { EASE_ENTER, EASE_EXIT } from "../lib/motion";
import { ProgressBar } from "../components/ui/ProgressBar";
import { Toast, type ToastAction, type ToastMessage } from "../components/ui/Toast";
import { getSafeWindow, safeListen } from "../lib/tauriWindow";
import { StudioDragGhost } from "../components/StudioDragGhost";
import { StudioExportModal } from "../components/StudioExportModal";
import { StudioExportsModal } from "../components/StudioExportsModal";
import { StudioInspector } from "../components/StudioInspector";
import { StudioLeftPanel, type StudioLeftTab } from "../components/StudioLeftPanel";
import { StudioRelinkModal } from "../components/StudioRelinkModal";
import { SubtitleProgressCard } from "../components/SubtitleProgressCard";
import { StudioPreview } from "../components/StudioPreview";
import { StudioShortcutsModal } from "../components/StudioShortcutsModal";
import { StudioSlideshowModal } from "../components/StudioSlideshowModal";
import { StudioThumbnailModal } from "../components/StudioThumbnailModal";
import { StudioTimeline, type TimelineDropIndicator } from "../components/StudioTimeline";
import { StudioTitlebar } from "../components/StudioTitlebar";
import type { StudioLaunchKind } from "../components/home/DoryHomeHub";
import {
  MobileStudioBottomBar,
  MobileStudioSheet,
  MobileStudioTopBar,
  type MobileInspectorTab,
  type MobileSheetKind,
} from "../components/StudioMobileChrome";
import { useViewportMode } from "../hooks/useViewportMode";
import {
  isPayloadCompatibleWithTrack,
  resolveDropTarget,
  useStudioDrag,
  type StudioDragPayload,
  type StudioDropTarget,
} from "../hooks/useStudioDrag";
import { useStudioLayout } from "../hooks/useStudioLayout";
import { useStudioVoiceover } from "../hooks/useStudioVoiceover";
import {
  api,
  cacheLocalMediaCopy,
  downloadProjectJson,
  pickLocalMediaFile,
  syncLocalMediaPathsToServer,
  uploadFileToServer,
  type SubtitleProgressPayload,
  type UploadedMediaItem,
} from "../lib/api";
import {
  inferLocalMediaKind,
  localMediaStore,
  type LocalMediaFingerprint,
  type LocalMediaKind,
} from "../lib/localMediaStore";
import {
  buildMissingMediaEntries,
  findMatchingMissingEntry,
  type MissingMediaEntry,
  type RelinkAssetKind,
} from "../lib/studioRelink";
import { formatTimecode } from "../lib/editorPresets";
import { formatBytes } from "../lib/format";
import { formatUiError } from "../lib/formatError";
import { notifyDesktop } from "../lib/notify";
import { clearPendingExternalSeek, getPendingExternalSeek, getPlayhead, readMasterClock, setPlayhead } from "../lib/playheadStore";
import {
  computeDropTimeFromClientX,
  computePosPctFromClient,
  findFreeStartOnTrack,
  isClipCompatibleWithTrack,
  mergeMediaAsset,
} from "../lib/studioDragHelpers";
import {
  autoEnhanceClipFrame,
  DEFAULT_CLIP_COLOR,
  sanitizeClipColor,
} from "../lib/studioColor";
import {
  applyContextualEmojis,
  applySmartEmphasis,
  buildTranscriptText,
  countEditedSubtitles,
  findSubtitleTargets,
  getOverlappingSubtitles,
  nextSubtitleTrackLabel,
  replaceTextInSubtitles,
  SUB_MODEL_LABELS,
  WHISPER_MODEL_ID,
} from "../lib/studioCaptions";
import { hasKeyframesFor, scaleKeyframesForDuration, upsertKeyframe } from "../lib/studioKeyframes";
import { adaptProjectForAspect, canPunchInSafely, type BatchExportOptions } from "../lib/studioLayouts";
import { computeCoverScale, effectiveSourceAspect, projectFaceToCanvas, resolveCanvasAspect } from "../lib/studioReframe";
import { buildSpeedRampClips, type SpeedRampId } from "../lib/studioSpeedRamp";
import { getAutoCutPreset, type AutoCutStyleId } from "../lib/studioAutoCut";
import type { GraphicTextPreset } from "../lib/studioGraphics";
import {
  applySlideshowLayout,
  buildChapterTitleClips,
  collectSlideshowImages,
  formatChaptersForYouTube,
  type SlideshowOptions,
} from "../lib/studioSlideshow";
import {
  applyClipStyle,
  applyRangesToProject,
  clampFadesForDuration,
  closeGapOnTrack,
  compactTrackGaps,
  cuesToSubtitleClips,
  duplicateClip,
  extractClipStyle,
  findAdjacentCutPairs,
  findFillerRanges,
  keptSourceSegmentsToRemovedTimelineRanges,
  MIN_CLIP_DUR,
  recalcDurationForSpeed,
  remapBoundForRanges,
  resolvePrimaryVideoTrackId,
  rippleDeleteClipsDetailed,
  shiftBlurRegionsForInsert,
  shiftChaptersForInsert,
  shiftTimelineForInsert,
  splitClipAtTime,
  splitClipsWithLink,
  subtitleClipsToCues,
  type ClipStyleClipboard,
} from "../lib/studioHelpers";
import {
  AUTOSAVE_DISK_ONLY_KEY,
  AUTOSAVE_KEY,
  AUTOSAVE_SID_KEY,
  clearLocalAutosave,
  collectExportRequiredPaths,
  collectProjectPaths,
  hasAutosavedDraft,
  loadAutosavedProject,
  loadSavedPresets,
  loadSavedProjectPath,
  persistProjectPath,
  PRESETS_KEY,
  readRecoverableLocalDraft,
  relinkMediaPath,
  remapProjectMediaPaths,
  resolveProjectRelativePaths,
  sanitizeProject,
  suggestProjectFilename,
} from "../lib/studioPersistence";
import {
  DEFAULT_CLIP_FX,
  EMPTY_STUDIO_PROJECT,
  fileBaseName,
  getProjectDuration,
  makeClipId,
  type StudioBlurRegion,
  type StudioChapter,
  type StudioClip,
  type StudioClipColor,
  type StudioLookPreset,
  type StudioProject,
  type StudioSubStyle,
  type StudioTransition,
  type StudioWatermark,
} from "../types/studio";

export interface StudioLaunchIntent {
  nonce: number;
  kind: StudioLaunchKind;
  recentPath?: string;
}

export function EditorStudioWindow({
  launchIntent,
  hideWindowControls = false,
}: {
  launchIntent?: StudioLaunchIntent | null;
  hideWindowControls?: boolean;
} = {}) {
  const win = useMemo(() => getSafeWindow(), []);
  const toastTimerRef = useRef<number | null>(null);
  const [project, setProject] = useState<StudioProject>(loadAutosavedProject);
  const [projectFilePath, setProjectFilePath] = useState<string | null>(loadSavedProjectPath);
  const [past, setPast] = useState<StudioProject[]>([]);
  const [future, setFuture] = useState<StudioProject[]>([]);
  const pastRef = useRef<StudioProject[]>([]);
  const futureRef = useRef<StudioProject[]>([]);
  const [exportsModalOpen, setExportsModalOpen] = useState(false);
  const [activeSid, setActiveSid] = useState<string | null>(null);
  const [colorScopeOverride, setColorScopeOverride] = useState<{ scope: "clip" | "project"; nonce: number } | null>(null);
  const clipboardClipsRef = useRef<StudioClip[]>([]);
  const [canPaste, setCanPaste] = useState(false);
  const copiedStyleRef = useRef<ClipStyleClipboard | null>(null);
  const [canPasteStyle, setCanPasteStyle] = useState(false);
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);
  const [selectedClipIds, setSelectedClipIds] = useState<Set<string>>(() => new Set());
  const [selectedBlurId, setSelectedBlurId] = useState<string | null>(null);
  const [activeTrackId, setActiveTrackId] = useState<string | null>("v1");
  const [cropMode, setCropMode] = useState(false);
  const [presets, setPresets] = useState<StudioLookPreset[]>(loadSavedPresets);
  const [linkedMode, setLinkedMode] = useState(true);
  const [rippleMode, setRippleMode] = useState(true);
  const [tab, setTab] = useState<StudioLeftTab>("media");
  const viewport = useViewportMode();
  const [mobileSheet, setMobileSheet] = useState<MobileSheetKind>(null);
  const [tabletDrawer, setTabletDrawer] = useState<"left" | "inspector" | null>(null);
  const prevViewportModeRef = useRef(viewport.mode);

  // Preserve open drawer/sheet when rotating across the 768px mobile <-> tablet boundary
  useEffect(() => {
    const prev = prevViewportModeRef.current;
    if (prev !== viewport.mode) {
      if (prev === "mobile" && viewport.mode === "tablet" && mobileSheet !== null) {
        setTabletDrawer(mobileSheet);
        setMobileSheet(null);
      } else if (prev === "tablet" && viewport.mode === "mobile" && tabletDrawer !== null) {
        setMobileSheet(tabletDrawer);
        setTabletDrawer(null);
      }
      prevViewportModeRef.current = viewport.mode;
    }
  }, [viewport.mode, mobileSheet, tabletDrawer]);
  const [activeInspectorTab, setActiveInspectorTab] = useState<MobileInspectorTab>("basic");
  const [requestedInspectorTab, setRequestedInspectorTab] = useState<{ tab: MobileInspectorTab; nonce: number } | null>(null);
  const [winHeight, setWinHeight] = useState(() => (typeof window !== "undefined" ? window.innerHeight : 800));

  useEffect(() => {
    const onResize = () => setWinHeight(window.innerHeight);
    window.addEventListener("resize", onResize);
    window.addEventListener("orientationchange", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("orientationchange", onResize);
    };
  }, []);
  const [fonts, setFonts] = useState<string[]>(["Segoe UI", "Arial", "Impact"]);
  const [hasWhisper, setHasWhisper] = useState(false);
  const [hasOpencv, setHasOpencv] = useState(false);
  const [hasBgModel, setHasBgModel] = useState(false);
  const [subLang, setSubLang] = useState("es");
  const [maxWords, setMaxWords] = useState(3);
  const [autoCutDb, setAutoCutDb] = useState(-32);
  const [autoCutMinSec, setAutoCutMinSec] = useState(0.5);
  const [autoCutPunchIn, setAutoCutPunchIn] = useState(true);
  const [autoCutStyle, setAutoCutStyle] = useState<AutoCutStyleId>("balanced");
  const [autoCutAutoDb, setAutoCutAutoDb] = useState(true);
  const [autoCutLeadPad, setAutoCutLeadPad] = useState(0.09);
  const [autoCutTailPad, setAutoCutTailPad] = useState(0.17);
  const [autoCutMinKeep, setAutoCutMinKeep] = useState(0.4);
  const [autoCutMicroFade, setAutoCutMicroFade] = useState(0.035);
  const [playing, setPlaying] = useState(false);
  const [looping, setLooping] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [busy, setBusy] = useState<string | null>(null);
  const [busyAutoEnhance, setBusyAutoEnhance] = useState(false);
  const [busyProxy, setBusyProxy] = useState(false);
  const [busyScenes, setBusyScenes] = useState(false);
  const [proxyMap, setProxyMap] = useState<Record<string, string>>({});
  const [recentProjects, setRecentProjects] = useState<{ path: string; name: string; updatedAt: number }[]>([]);
  const [exportPct, setExportPct] = useState(0);
  const [subProgress, setSubProgress] = useState<SubtitleProgressPayload | null>(null);
  const [subElapsedSec, setSubElapsedSec] = useState(0);
  const [dirty, setDirty] = useState<boolean>(() => {
    try {
      const flagged = localStorage.getItem("aura-studio-autosave-dirty");
      if (flagged === "1") return true;
      if (flagged === "0") return false;
    } catch { /* ignore */ }
    return !loadSavedProjectPath() && hasAutosavedDraft();
  });
  const savedSnapshotRef = useRef<string>(JSON.stringify(project));
  const openRecentRef = useRef<(path: string) => void>(() => {});
  const [confirmNewOpen, setConfirmNewOpen] = useState(false);
  const [confirmCloseOpen, setConfirmCloseOpen] = useState(false);
  const [pendingSrt, setPendingSrt] = useState<{ path: string; trackId: string } | null>(null);
  const [pendingDeleteTrackId, setPendingDeleteTrackId] = useState<string | null>(null);
  const [pendingSubRegen, setPendingSubRegen] = useState<{
    targets: StudioClip[];
    trackId: string;
    trackLabel: string;
    trackLocked: boolean;
    nextTrackLabel: string;
    overlapCount: number;
    totalTrackSubs: number;
    orphanCount: number;
    editedCount: number;
    editedInRangeCount: number;
  } | null>(null);
  const [regenClearAll, setRegenClearAll] = useState(false);
  const [pendingClearSubs, setPendingClearSubs] = useState<{
    trackId: string;
    trackLabel: string;
    count: number;
    editedCount: number;
  } | null>(null);
  const allowCloseRef = useRef(false);
  // projectEpochRef is strictly monotonic for cancelling stale async tasks;
  // contentRevRef tracks content identity for O(1) dirty checks across undo/redo (no JSON.stringify).
  const projectEpochRef = useRef(0);
  const contentRevRef = useRef(0);
  const nextRevSeqRef = useRef(1);
  const savedRevRef = useRef(0);
  const pastRevsRef = useRef<number[]>([]);
  const futureRevsRef = useRef<number[]>([]);
  const diskOnlyRef = useRef(false);
  const autosaveHydratedRef = useRef(false);
  const activeSidRef = useRef<string | null>(null);
  const busyOwnerRef = useRef<number>(0);
  const batchCancelRef = useRef(false);
  const batchProgressRef = useRef<{ active: boolean; basePct: number; weightPct: number }>({
    active: false,
    basePct: 0,
    weightPct: 100,
  });
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const busyRef = useRef<string | null>(busy);
  busyRef.current = busy;
  const playingRef = useRef(playing);
  playingRef.current = playing;
  const bufferingSinceRef = useRef<number | null>(null);
  const isRecordingVoiceRef = useRef(false);
  const projectFilePathRef = useRef<string | null>(projectFilePath);
  projectFilePathRef.current = projectFilePath;
  const autosaveWarnedRef = useRef(false);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [shortcutsModalOpen, setShortcutsModalOpen] = useState(false);
  const [slideshowModalOpen, setSlideshowModalOpen] = useState(false);
  const [thumbnailModalOpen, setThumbnailModalOpen] = useState(false);
  const [compareColor, setCompareColor] = useState(false);
  const [safeZones, setSafeZones] = useState(false);
  const [showGuides, setShowGuides] = useState(false);
  const [masterVolume, setMasterVolume] = useState(1);
  const [masterMuted, setMasterMuted] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [extDropZone, setExtDropZone] = useState<string | null>(null);
  const [extDropInd, setExtDropInd] = useState<TimelineDropIndicator | null>(null);
  const [pendingDropProject, setPendingDropProject] = useState<{ raw: string; path: string } | null>(null);
  const [pendingOpenAction, setPendingOpenAction] = useState<{ kind: "dialog" } | { kind: "recent"; path: string } | null>(null);
  const [serverMissingPaths, setServerMissingPaths] = useState<Set<string>>(new Set());
  const [localUrlMap, setLocalUrlMap] = useState<Record<string, string>>({});
  const localUrlMapRef = useRef<Record<string, string>>({});
  localUrlMapRef.current = localUrlMap;
  const localKeysRef = useRef<Map<string, string>>(new Map());
  const failedLocalUrlsRef = useRef<Set<string>>(new Set());
  const localLookupInFlightRef = useRef<Set<string>>(new Set());

  const localOnlyPaths = useMemo(() => {
    const next = new Set<string>();
    for (const p of serverMissingPaths) {
      if (localUrlMap[p]) next.add(p);
    }
    return next;
  }, [serverMissingPaths, localUrlMap]);

  const missingPaths = useMemo(() => {
    const next = new Set<string>();
    for (const p of serverMissingPaths) {
      if (!localUrlMap[p]) next.add(p);
    }
    return next;
  }, [serverMissingPaths, localUrlMap]);

  const buildFingerprintMap = useCallback((proj: StudioProject): Map<string, LocalMediaFingerprint> => {
    const map = new Map<string, LocalMediaFingerprint>();
    for (const a of proj.mediaBin ?? []) {
      if (!a.src) continue;
      map.set(a.src, {
        originalName: a.fingerprint?.originalName ?? a.name,
        sizeBytes: a.fingerprint?.sizeBytes,
        kind: a.kind,
      });
    }
    for (const c of proj.clips) {
      if (!c.src || (c.kind !== "video" && c.kind !== "image" && c.kind !== "audio")) continue;
      const prev = map.get(c.src);
      map.set(c.src, {
        originalName: prev?.originalName ?? c.fingerprint?.originalName ?? c.name,
        sizeBytes: prev?.sizeBytes ?? c.fingerprint?.sizeBytes,
        kind: prev?.kind ?? c.kind,
      });
    }
    if (proj.watermark?.path && !map.has(proj.watermark.path)) {
      map.set(proj.watermark.path, {
        originalName: fileBaseName(proj.watermark.path),
        kind: "image",
      });
    }
    if (proj.lutPath && !map.has(proj.lutPath)) {
      map.set(proj.lutPath, {
        originalName: fileBaseName(proj.lutPath),
        kind: "lut",
      });
    }
    return map;
  }, []);

  const cacheLocalFileAsync = useCallback((
    relPath: string,
    file: Blob,
    meta: { originalName: string; kind?: LocalMediaKind; mimeType?: string; sizeBytes?: number }
  ) => {
    if (!relPath || relPath.startsWith("blob:")) return;
    void cacheLocalMediaCopy(relPath, file, meta).then(async (saved) => {
      if (!saved) return;
      const acquired = await localMediaStore.acquireLocalUrl(relPath, {
        originalName: meta.originalName,
        sizeBytes: meta.sizeBytes || file.size,
        kind: meta.kind,
      }).catch(() => null);
      if (!acquired) return;
      if (failedLocalUrlsRef.current.has(acquired.url)) {
        localMediaStore.releaseLocalUrl(acquired.key, acquired.url);
        return;
      }
      const prevKey = localKeysRef.current.get(relPath);
      if (prevKey && prevKey !== acquired.key) {
        localMediaStore.releaseLocalUrl(prevKey);
      } else if (prevKey === acquired.key) {
        // Already holding a ref for this exact path/key; release the duplicate ref from acquireLocalUrl.
        localMediaStore.releaseLocalUrl(acquired.key);
      }
      localKeysRef.current.set(relPath, acquired.key);
      setLocalUrlMap((prev) => (prev[relPath] === acquired.url ? prev : { ...prev, [relPath]: acquired.url }));
    });
  }, []);

  const handleLocalUrlError = useCallback((src: string, badUrl: string) => {
    failedLocalUrlsRef.current.add(badUrl);
    const key = localKeysRef.current.get(src);
    if (key) {
      localKeysRef.current.delete(src);
      const stillReferenced = Array.from(localKeysRef.current.values()).includes(key);
      if (!stillReferenced) {
        localMediaStore.releaseLocalUrl(key, badUrl);
        localMediaStore.invalidateLocalUrl(key, false);
      }
    }
    setLocalUrlMap((prev) => {
      if (!(src in prev) || prev[src] !== badUrl) return prev;
      const next = { ...prev };
      delete next[src];
      return next;
    });
  }, []);

  const hydrateLocalUrlsForProject = useCallback(async (proj: StudioProject): Promise<Set<string>> => {
    const resolved = new Set<string>(Object.keys(localUrlMapRef.current));
    if (!localMediaStore.isSupported()) return resolved;
    const paths = collectProjectPaths(proj);
    const fps = buildFingerprintMap(proj);
    const updates: Record<string, string> = {};
    for (const p of paths) {
      if (localUrlMapRef.current[p] || localLookupInFlightRef.current.has(p)) continue;
      // Skip bg masks (server-generated derivative masks)
      if (proj.clips.some((c) => c.bgMaskPath === p)) continue;
      localLookupInFlightRef.current.add(p);
      try {
        const hit = await localMediaStore.acquireLocalUrl(p, fps.get(p));
        if (hit && !failedLocalUrlsRef.current.has(hit.url)) {
          localKeysRef.current.set(p, hit.key);
          updates[p] = hit.url;
          resolved.add(p);
        } else if (hit) {
          localMediaStore.releaseLocalUrl(hit.key);
        }
      } catch {
        // Ignore local read failure and fall back to server
      } finally {
        localLookupInFlightRef.current.delete(p);
      }
    }
    if (Object.keys(updates).length > 0) {
      setLocalUrlMap((prev) => ({ ...prev, ...updates }));
    }
    return resolved;
  }, [buildFingerprintMap]);

  // Keep object URLs alive only while mounted; safely release on unmount.
  useEffect(() => {
    return () => {
      for (const key of localKeysRef.current.values()) {
        localMediaStore.releaseLocalUrl(key);
      }
      localKeysRef.current.clear();
      localMediaStore.revokeUnusedUrls();
    };
  }, []);

  // Automatically resolve local copies when project media paths change.
  const projectPathsSig = useMemo(() => collectProjectPaths(project).sort().join("|"), [project]);
  useEffect(() => {
    if (!projectPathsSig) return;
    void hydrateLocalUrlsForProject(projectRef.current);
  }, [projectPathsSig, hydrateLocalUrlsForProject]);

  // Clear local URL map entries promptly if user clears local storage in SystemApp.
  useEffect(() => {
    return localMediaStore.subscribe(() => {
      void localMediaStore.listMedia().then((items) => {
        const liveKeys = new Set(items.map((it) => it.key));
        let changed = false;
        const removedPaths: string[] = [];
        for (const [p, key] of Array.from(localKeysRef.current.entries())) {
          if (!liveKeys.has(key)) {
            localKeysRef.current.delete(p);
            removedPaths.push(p);
            changed = true;
          }
        }
        if (changed) {
          setLocalUrlMap((prev) => {
            const next = { ...prev };
            for (const p of removedPaths) delete next[p];
            return next;
          });
        }
      });
    });
  }, []);
  const [relinkModalOpen, setRelinkModalOpen] = useState(false);
  const [relinkFocusPath, setRelinkFocusPath] = useState<string | null>(null);
  const [pendingSessionRecovery, setPendingSessionRecovery] = useState<{
    draft: StudioProject;
    prevSid: string | null;
    nextSid: string;
  } | null>(null);
  const [pendingUploadRelink, setPendingUploadRelink] = useState<{
    file: File;
    kind: "video" | "overlay" | "image" | "audio";
    match: MissingMediaEntry;
  } | null>(null);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const { layout, dragging, startResize, resetPanel, nudgePanel } = useStudioLayout();
  const rafRef = useRef<number | null>(null);
  const lastTsRef = useRef<number>(0);
  const projectRef = useRef<StudioProject>(project);
  projectRef.current = project;

  const dismissToast = useCallback(() => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    setToast(null);
  }, []);

  const notify = useCallback((text: string, tone: "ok" | "error" | "info" = "ok", action?: ToastAction) => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    const id = Date.now();
    const message = tone === "error" ? formatUiError(text) : text;
    setToast({ id, text: message, tone, action });
    const ms = action ? 9000 : tone === "error" ? 5000 : 3600;
    toastTimerRef.current = window.setTimeout(() => setToast((c) => (c?.id === id ? null : c)), ms);
  }, []);

  const beginBusy = useCallback((label: string): number | null => {
    if (busyRef.current !== null) {
      notify("Ya hay una tarea en curso. Espera o cancélala primero.", "info");
      return null;
    }
    const token = Date.now() + Math.random();
    busyOwnerRef.current = token;
    busyRef.current = label;
    setBusy(label);
    return token;
  }, [notify]);

  const endBusy = useCallback((token: number, resetPct = false) => {
    if (busyOwnerRef.current !== token) return;
    busyOwnerRef.current = 0;
    busyRef.current = null;
    setBusy(null);
    if (resetPct) setExportPct(0);
  }, []);

  const openRelinkModal = useCallback((focusSrc?: string | null) => {
    setRelinkFocusPath(focusSrc ?? null);
    setRelinkModalOpen(true);
  }, []);

  const verifyMediaPaths = useCallback(async (proj: StudioProject) => {
    const paths = collectProjectPaths(proj);
    if (paths.length === 0) {
      setServerMissingPaths(new Set());
      return;
    }
    const startEpoch = projectEpochRef.current;
    // Hydrate OPFS / IndexedDB local copies in parallel with server existence check
    const localPromise = hydrateLocalUrlsForProject(proj);
    // Non-blocking discovery of already-generated preview proxies on disk (survives reloads)
    const videoPaths = Array.from(
      new Set(proj.clips.filter((c) => c.kind === "video" && c.src).map((c) => c.src))
    );
    if (videoPaths.length > 0) {
      void api
        .lookupPreviewProxies(videoPaths)
        .then((found) => {
          if (projectEpochRef.current !== startEpoch) return;
          const entries = Object.entries(found);
          if (entries.length === 0) return;
          setProxyMap((prev) => {
            let changed = false;
            const next = { ...prev };
            for (const [src, pxPath] of entries) {
              if (next[src] !== pxPath) {
                next[src] = pxPath;
                changed = true;
              }
            }
            return changed ? next : prev;
          });
        })
        .catch(() => {});
    }
    // /api/media/exists returns the paths that DO exist; invert to find missing ones
    const [existing, localAvailable] = await Promise.all([
      api.checkFilesExist(paths).catch(() => null),
      localPromise,
    ]);
    if (!existing || projectEpochRef.current !== startEpoch) return;
    const existingSet = new Set(existing);
    const missingOnServer = paths.filter((p) => !existingSet.has(p));
    setServerMissingPaths(new Set(missingOnServer));
    const trulyMissing = missingOnServer.filter((p) => !localAvailable.has(p));
    const localOnlyCount = missingOnServer.length - trulyMissing.length;
    if (trulyMissing.length > 0) {
      notify(`${trulyMissing.length} archivo(s) de medio no encontrados en esta sesión.`, "error", {
        label: "Reconectar",
        onClick: () => openRelinkModal(),
      });
    } else if (localOnlyCount > 0) {
      notify(
        `${localOnlyCount} archivo(s) disponibles solo en este dispositivo (reproducción local activa).`,
        "info"
      );
    }
  }, [hydrateLocalUrlsForProject, notify, openRelinkModal]);

  const selectSingleClip = useCallback((id: string | null) => {
    setSelectedClipId(id);
    setSelectedClipIds(id ? new Set([id]) : new Set());
    setSelectedBlurId(null);
  }, []);

  const handleSelectClips = useCallback((ids: Set<string>, primaryId: string | null) => {
    const nextIds = new Set(ids);
    const nextPrimary = primaryId && nextIds.has(primaryId)
      ? primaryId
      : (Array.from(nextIds)[0] ?? null);
    setSelectedClipIds(nextIds);
    setSelectedClipId(nextPrimary);
    if (nextIds.size > 0) setSelectedBlurId(null);
    setCropMode(false);
  }, []);

  const selectBlurRegion = useCallback((id: string | null) => {
    setSelectedBlurId(id);
    if (id !== null) {
      setSelectedClipId(null);
      setSelectedClipIds(new Set());
      setCropMode(false);
    }
  }, []);

  const getEffectiveSelectedIds = useCallback((cur: StudioProject): Set<string> => {
    const valid = new Set(cur.clips.map((c) => c.id));
    const ids = new Set<string>();
    for (const id of selectedClipIds) {
      if (valid.has(id)) ids.add(id);
    }
    if (selectedClipId && valid.has(selectedClipId)) ids.add(selectedClipId);
    return ids;
  }, [selectedClipId, selectedClipIds]);

  const pruneSelectionFor = useCallback((proj: StudioProject) => {
    const valid = new Set(proj.clips.map((c) => c.id));
    setSelectedClipIds((prev) => {
      const next = new Set<string>();
      for (const id of prev) if (valid.has(id)) next.add(id);
      return next;
    });
    setSelectedClipId((prev) => (prev && valid.has(prev) ? prev : null));
    const validBlurs = new Set((proj.blurRegions ?? []).map((r) => r.id));
    setSelectedBlurId((prev) => (prev && validBlurs.has(prev) ? prev : null));
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = "dark";
    const startEpoch = projectEpochRef.current;
    let cancelled = false;

    void (async () => {
      // Ensure the browser's session cookie matches the localStorage draft before hydrating or saving
      let awaitingRecoveryChoice = false;
      try {
        const sess = await api.ensureSession();
        if (cancelled) return;
        if (sess.sessionId) {
          activeSidRef.current = sess.sessionId;
          setActiveSid(sess.sessionId);
          const storedSid = (() => {
            try { return localStorage.getItem(AUTOSAVE_SID_KEY); } catch { return null; }
          })();
          if (storedSid !== sess.sessionId) {
            const recoverable =
              projectRef.current.clips.length > 0
                ? projectRef.current
                : (readRecoverableLocalDraft()?.project ?? null);
            if (recoverable && recoverable.clips.length > 0 && projectEpochRef.current === startEpoch) {
              // Never silently delete a local draft with clips when dory_sid changes!
              // Keep autosaveHydratedRef = false until the user chooses Recover vs Start New.
              awaitingRecoveryChoice = true;
              setPendingSessionRecovery({
                draft: recoverable,
                prevSid: storedSid,
                nextSid: sess.sessionId,
              });
            } else {
              try { localStorage.setItem(AUTOSAVE_SID_KEY, sess.sessionId); } catch {}
            }
          }
        }
      } catch { /* proceed gracefully */ }
      if (cancelled) return;

      void api.listSystemFonts().then((f) => f.length > 0 && setFonts(f)).catch(() => {});
      void api.checkWhisperAvailable().then(setHasWhisper).catch(() => {});
      void api.checkOpencvAvailable().then(setHasOpencv).catch(() => {});
      void api.checkBgModelAvailable().then(setHasBgModel).catch(() => {});
      void api.listRecentStudioProjects().then(setRecentProjects).catch(() => {});

      if (awaitingRecoveryChoice) {
        return;
      }

      // Recover from server autosave when localStorage is empty OR when project crossed the 2.5 MB disk-only threshold
      const diskOnly = (() => { try { return localStorage.getItem(AUTOSAVE_DISK_ONLY_KEY) === "1"; } catch { return false; } })();
      if (projectRef.current.clips.length === 0 || diskOnly) {
        const recEpoch = projectEpochRef.current;
        try {
          const raw = await api.readStudioAutosave();
          if (cancelled || !raw) return;
          if (projectEpochRef.current !== recEpoch) return;
          if (!diskOnly && projectRef.current.clips.length > 0) return;
          const parsed = JSON.parse(raw) as Partial<StudioProject>;
          if (Array.isArray(parsed.tracks) && Array.isArray(parsed.clips) && parsed.clips.length > 0) {
            const recovered = sanitizeProject(parsed);
            projectEpochRef.current += 1;
            const recRev = nextRevSeqRef.current++;
            contentRevRef.current = recRev;
            savedRevRef.current = recRev;
            pastRevsRef.current = [];
            futureRevsRef.current = [];
            projectRef.current = recovered;
            setProject(recovered);
            savedSnapshotRef.current = raw;
            const draftDirty = (() => {
              try {
                const flagged = localStorage.getItem("aura-studio-autosave-dirty");
                if (flagged === "1") return true;
                if (flagged === "0") return false;
              } catch { /* ignore */ }
              return !loadSavedProjectPath();
            })();
            setDirty(draftDirty);
            void verifyMediaPaths(recovered);
          }
        } catch { /* ignore corrupt disk draft */ }
        finally {
          autosaveHydratedRef.current = true;
        }
      } else {
        autosaveHydratedRef.current = true;
        void verifyMediaPaths(projectRef.current);
      }
    })();

    const unlisten = safeListen<number>("dory-export-progress", (e) => {
    const bp = batchProgressRef.current;
    if (bp.active) {
      setExportPct((prev) => Math.max(prev, Math.min(99, Math.round(bp.basePct + (e.payload / 100) * bp.weightPct))));
    } else {
      setExportPct(e.payload);
    }
  });
    const unlistenSubProg = safeListen<SubtitleProgressPayload>("dory-subtitle-progress", (e) => {
      const next = e.payload;
      if (!next || typeof next.percent !== "number") return;
      setSubProgress((prev) => {
        if (!prev || next.stage === "extract" || next.clipIndex > prev.clipIndex) return next;
        const clampedPct = Math.max(prev.percent, Math.min(100, next.percent));
        return { ...next, percent: clampedPct };
      });
      setExportPct((prev) => (next.stage === "extract" ? Math.round(next.percent) : Math.max(prev, Math.round(next.percent))));
    });
    void api.takePendingOpenProject().then((p) => {
      if (p) openRecentRef.current(p);
    }).catch(() => {});
    const unlistenClose = win.onCloseRequested((ev) => {
      if (
        (dirtyRef.current || busyRef.current !== null || isRecordingVoiceRef.current) &&
        !allowCloseRef.current
      ) {
        ev.preventDefault();
        setConfirmCloseOpen(true);
      }
    });
    return () => {
      cancelled = true;
      void unlisten.then((fn) => fn());
      void unlistenSubProg.then((fn) => fn());
      void unlistenClose.then((fn) => fn());
    };
  }, [verifyMediaPaths, win]);

  // Live elapsed timer so users always see whisper progress is actively advancing
  useEffect(() => {
    if (busy !== "whisper") {
      setSubProgress(null);
      setSubElapsedSec(0);
      return;
    }
    const startedAt = Date.now();
    setSubElapsedSec(0);
    const id = window.setInterval(() => {
      setSubElapsedSec(Math.floor((Date.now() - startedAt) / 1000));
    }, 1000);
    return () => window.clearInterval(id);
  }, [busy]);

  // Mirror long-running export/AI progress into the Windows taskbar button
  useEffect(() => {
    const showBar =
      busy === "export" ||
      busy === "batch" ||
      busy === "whisper" ||
      busy === "bgremove" ||
      busy === "proxy";
    if (!showBar) {
      void win.setProgressBar(null);
      return;
    }
    void win.setProgressBar(exportPct > 0 ? exportPct : 5);
  }, [busy, exportPct, win]);

  useEffect(() => {
    try { localStorage.setItem("aura-studio-autosave-dirty", dirty ? "1" : "0"); } catch { /* ignore */ }
  }, [dirty]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (!autosaveHydratedRef.current) return;
      const json = JSON.stringify(project);
      void api.writeStudioAutosave(json).catch(() => {});
      if (activeSidRef.current) {
        try { localStorage.setItem(AUTOSAVE_SID_KEY, activeSidRef.current); } catch {}
      }
      if (json.length < 2_500_000) {
        if (!diskOnlyRef.current) {
          try {
            localStorage.setItem(AUTOSAVE_KEY, json);
            if (activeSidRef.current) localStorage.setItem(AUTOSAVE_SID_KEY, activeSidRef.current);
            localStorage.removeItem(AUTOSAVE_DISK_ONLY_KEY);
            autosaveWarnedRef.current = false;
          } catch {
            diskOnlyRef.current = true;
            try {
              localStorage.setItem(AUTOSAVE_DISK_ONLY_KEY, "1");
              if (activeSidRef.current) localStorage.setItem(AUTOSAVE_SID_KEY, activeSidRef.current);
            } catch {}
            if (!autosaveWarnedRef.current) {
              autosaveWarnedRef.current = true;
              notify("El borrador ya es muy grande para memoria rápida, pero sigue respaldado en disco.", "info");
            }
          }
        }
      } else {
        diskOnlyRef.current = true;
        try {
          localStorage.setItem(AUTOSAVE_DISK_ONLY_KEY, "1");
          if (activeSidRef.current) localStorage.setItem(AUTOSAVE_SID_KEY, activeSidRef.current);
        } catch {}
      }
    }, 2000);
    return () => window.clearTimeout(timer);
  }, [project, notify]);

  // Flush autosave immediately when the tab hides or unloads (mobile Safari / desktop close)
  useEffect(() => {
    const flushAutosave = () => {
      if (!autosaveHydratedRef.current) return;
      try {
        const json = JSON.stringify(projectRef.current);
        if (json.length < 2_500_000 && !diskOnlyRef.current) {
          localStorage.setItem(AUTOSAVE_KEY, json);
          if (activeSidRef.current) localStorage.setItem(AUTOSAVE_SID_KEY, activeSidRef.current);
        }
      } catch {
        // Ignore quota errors on unload
      }
    };
    const onVis = () => {
      if (document.visibilityState === "hidden") flushAutosave();
    };
    window.addEventListener("pagehide", flushAutosave);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.removeEventListener("pagehide", flushAutosave);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);

  const lastCommitRef = useRef<{ key: string; ts: number } | null>(null);

  const commitFn = useCallback((updater: (cur: StudioProject) => StudioProject, coalesceKey?: string) => {
    const cur = projectRef.current;
    const next = updater(cur);
    if (next === cur) return;
    const now = performance.now();
    const prevCommit = lastCommitRef.current;
    const shouldCoalesce =
      Boolean(coalesceKey) &&
      prevCommit !== null &&
      prevCommit.key === coalesceKey &&
      now - prevCommit.ts < 600;
    if (!shouldCoalesce) {
      pastRef.current = [...pastRef.current.slice(-29), cur];
      pastRevsRef.current = [...pastRevsRef.current.slice(-29), contentRevRef.current];
      setPast(pastRef.current);
    }
    contentRevRef.current = nextRevSeqRef.current++;
    lastCommitRef.current = coalesceKey ? { key: coalesceKey, ts: now } : null;
    futureRef.current = [];
    futureRevsRef.current = [];
    setFuture([]);
    projectEpochRef.current += 1;
    projectRef.current = next;
    setProject(next);
    setDirty(true);
  }, []);

  const commitProject = useCallback((next: StudioProject) => {
    commitFn(() => next);
  }, [commitFn]);

  const ensurePathsOnServer = useCallback(async (
    paths: string[],
    opts?: { silent?: boolean }
  ): Promise<{ ok: boolean; pathMap: Map<string, string>; missingOnBoth: string[]; failedUploads: string[] }> => {
    const cur = projectRef.current;
    const fps = buildFingerprintMap(cur);
    const res = await syncLocalMediaPathsToServer(paths, fps);
    if (res.uploadedCount > 0 && !opts?.silent) {
      notify(`Sincronizado(s) ${res.uploadedCount} archivo(s) local(es) con el servidor.`, "info");
    }
    if (res.failedUploads.length > 0 && !opts?.silent) {
      notify(
        `No se pudo subir ${res.failedUploads.length} copia(s) local(es) al servidor. Revisa tu conexión e inténtalo de nuevo.`,
        "error"
      );
    }
    if (res.pathMap.size > 0) {
      setLocalUrlMap((prev) => {
        const next = { ...prev };
        for (const [oldP, newP] of res.pathMap.entries()) {
          if (next[oldP] && !next[newP]) next[newP] = next[oldP];
          const oldKey = localKeysRef.current.get(oldP);
          if (oldKey) {
            // Move ownership from oldP -> newP so BlobUrlCache ref count stays balanced (1 ref = 1 entry).
            const existingNewKey = localKeysRef.current.get(newP);
            if (existingNewKey && existingNewKey !== oldKey) {
              localMediaStore.releaseLocalUrl(oldKey);
            } else {
              localKeysRef.current.set(newP, oldKey);
            }
            localKeysRef.current.delete(oldP);
          }
          if (oldP !== newP) delete next[oldP];
        }
        return next;
      });
      const remapped = remapProjectMediaPaths(projectRef.current, res.pathMap);
      if (remapped !== projectRef.current) {
        commitFn(() => remapped);
      }
    }
    setServerMissingPaths((prev) => {
      if (prev.size === 0 && res.missingOnBoth.length === 0 && res.failedUploads.length === 0) return prev;
      const next = new Set(prev);
      for (const p of paths) {
        if (!res.missingOnBoth.includes(p) && !res.failedUploads.includes(p)) next.delete(p);
      }
      for (const m of res.missingOnBoth) next.add(m);
      for (const f of res.failedUploads) next.add(f);
      return next;
    });
    return {
      ok: res.missingOnBoth.length === 0 && res.failedUploads.length === 0,
      pathMap: res.pathMap,
      missingOnBoth: res.missingOnBoth,
      failedUploads: res.failedUploads,
    };
  }, [buildFingerprintMap, commitFn, notify]);

  const addBlurRegion = useCallback(() => {
    const cur = projectRef.current;
    const sel = cur.clips.find((c) => c.id === selectedClipId);
    const t = Math.max(0, Number(getPlayhead().toFixed(2)));
    const start = sel ? sel.timelineStart : t;
    const duration = sel
      ? Math.max(0.5, Number(sel.duration.toFixed(2)))
      : Math.max(1, Math.min(3, getProjectDuration(cur.clips) - t || 3));
    const idx = (cur.blurRegions?.length ?? 0) + 1;
    const region: StudioBlurRegion = {
      id: makeClipId("blr"),
      label: `Área oculta ${idx}`,
      mode: "blur",
      shape: "rect",
      posX: 50,
      posY: 50,
      widthPct: 26,
      heightPct: 18,
      start,
      duration,
      strength: 6,
      color: "#090a0d",
    };
    commitFn((c) => ({ ...c, blurRegions: [...(c.blurRegions ?? []), region] }));
    selectBlurRegion(region.id);
    if (getPlayhead() < start || getPlayhead() >= start + duration) setPlayhead(start);
    notify("Área de privacidad añadida. Arrástrala en el lienzo.");
  }, [selectedClipId, commitFn, selectBlurRegion, notify]);

  const updateBlurRegion = useCallback((id: string, patch: Partial<StudioBlurRegion>) => {
    commitFn(
      (c) => ({
        ...c,
        blurRegions: (c.blurRegions ?? []).map((r) => (r.id === id ? { ...r, ...patch } : r)),
      }),
      `blur-${id}-${Object.keys(patch).sort().join(",")}`
    );
  }, [commitFn]);

  const duplicateBlurRegion = useCallback((id: string) => {
    const cur = projectRef.current;
    const orig = (cur.blurRegions ?? []).find((r) => r.id === id);
    if (!orig) return;
    const copy: StudioBlurRegion = {
      ...orig,
      id: makeClipId("blr"),
      label: `${orig.label} (copia)`,
      posX: Math.min(92, orig.posX + 5),
      posY: Math.min(92, orig.posY + 5),
    };
    commitFn((c) => ({ ...c, blurRegions: [...(c.blurRegions ?? []), copy] }));
    selectBlurRegion(copy.id);
    notify("Área duplicada.");
  }, [commitFn, selectBlurRegion, notify]);

  const deleteBlurRegion = useCallback((id: string) => {
    commitFn((c) => ({
      ...c,
      blurRegions: (c.blurRegions ?? []).filter((r) => r.id !== id),
    }));
    setSelectedBlurId((prev) => (prev === id ? null : prev));
    notify("Área oculta eliminada.");
  }, [commitFn, notify]);

  const addChapterAtPlayhead = useCallback(() => {
    const t = Math.max(0, Number(getPlayhead().toFixed(2)));
    const cur = projectRef.current;
    const existing = cur.chapters ?? [];
    if (existing.some((ch) => Math.abs(ch.time - t) < 0.25)) {
      return notify("Ya hay un capítulo marcado en ese segundo.", "info");
    }
    const idx = existing.length + 1;
    const chapter: StudioChapter = {
      id: makeClipId("chp"),
      time: t,
      label: t < 0.5 ? "Inicio" : `Capítulo ${idx}`,
    };
    commitFn((c) => ({
      ...c,
      chapters: [...(c.chapters ?? []), chapter].sort((a, b) => a.time - b.time),
    }));
    notify(`Capítulo marcado en ${formatTimecode(t)}.`);
  }, [commitFn, notify]);

  const updateChapterLabel = useCallback((id: string, label: string) => {
    commitFn(
      (c) => ({
        ...c,
        chapters: (c.chapters ?? []).map((ch) => (ch.id === id ? { ...ch, label } : ch)),
      }),
      `chp-${id}`
    );
  }, [commitFn]);

  const deleteChapter = useCallback((id: string) => {
    commitFn((c) => ({
      ...c,
      chapters: (c.chapters ?? []).filter((ch) => ch.id !== id),
    }));
    notify("Capítulo eliminado.");
  }, [commitFn, notify]);

  const copyChaptersToClipboard = useCallback(async () => {
    const text = formatChaptersForYouTube(projectRef.current.chapters ?? []);
    if (!text) return notify("No hay capítulos marcados todavía.", "info");
    try {
      await navigator.clipboard.writeText(text);
      notify("Capítulos copiados listos para YouTube.");
    } catch {
      notify("No se pudo acceder al portapapeles.", "error");
    }
  }, [notify]);

  const createChapterTitleClips = useCallback(() => {
    const cur = projectRef.current;
    const chaps = cur.chapters ?? [];
    if (chaps.length === 0) return notify("Marca al menos un capítulo primero.", "info");
    const txTrack = cur.tracks.find((t) => t.kind === "text");
    if (txTrack?.locked) return notify("Desbloquea la pista de texto primero.", "error");
    const trackId = txTrack?.id ?? "t1";
    const created = buildChapterTitleClips(chaps, trackId);
    if (created.length === 0) return;
    commitFn((c) => {
      const hasTrack = c.tracks.some((t) => t.id === trackId);
      const tracks = hasTrack
        ? c.tracks
        : [...c.tracks, { id: trackId, label: "T1", kind: "text" as const, muted: false, hidden: false, locked: false }];
      return { ...c, tracks, clips: [...c.clips, ...created] };
    });
    notify(`${created.length} tarjeta(s) de capítulo añadidas.`);
  }, [commitFn, notify]);

  const collectActiveBeatTimes = useCallback((cur: StudioProject): number[] => {
    const mutedOrHidden = new Set(cur.tracks.filter((t) => t.muted || t.hidden).map((t) => t.id));
    const beatSet = new Set<number>(cur.beatMarkers ?? []);
    for (const c of cur.clips) {
      if (mutedOrHidden.has(c.trackId) || c.muted) continue;
      if (c.beats) {
        for (const r of c.beats) {
          if (r >= 0 && r <= c.duration) beatSet.add(Number((c.timelineStart + r).toFixed(2)));
        }
      }
    }
    return Array.from(beatSet).sort((a, b) => a - b);
  }, []);

  const applySlideshow = useCallback((opts: Omit<SlideshowOptions, "beatMarkers" | "selectedIds">) => {
    const cur = projectRef.current;
    const locked = new Set(cur.tracks.filter((t) => t.locked).map((t) => t.id));
    const selIds = getEffectiveSelectedIds(cur);
    const res = applySlideshowLayout(
      cur.clips,
      {
        ...opts,
        beatMarkers: collectActiveBeatTimes(cur),
        selectedIds: selIds,
      },
      locked
    );
    if (res.count === 0) return notify("No hay imágenes desbloqueadas para armar la presentación.", "info");
    commitFn((c) => ({ ...c, clips: res.clips }));
    notify(
      res.usedBeats
        ? `Presentación creada con ${res.count} foto(s) sincronizadas al ritmo.`
        : `Presentación creada con ${res.count} foto(s).`
    );
  }, [commitFn, collectActiveBeatTimes, getEffectiveSelectedIds, notify]);

  const lockedTrackIds = useMemo(
    () => new Set(project.tracks.filter((t) => t.locked).map((t) => t.id)),
    [project.tracks]
  );

  const selectedClip = project.clips.find((c) => c.id === selectedClipId) ?? null;
  const selectedTrackLocked = Boolean(selectedClip && lockedTrackIds.has(selectedClip.trackId));
  const totalDur = useMemo(() => getProjectDuration(project.clips), [project.clips]);

  const saveProjectFile = useCallback(async (forceSaveAs = false) => {
    try {
      const targetPath = forceSaveAs ? null : projectFilePathRef.current;
      const suggested = suggestProjectFilename(projectRef.current.name);
      const saved = await api.saveStudioProjectFile(
        JSON.stringify(projectRef.current, null, 2),
        targetPath,
        suggested
      );
      if (saved) {
        setProjectFilePath(saved);
        persistProjectPath(saved);
        savedSnapshotRef.current = JSON.stringify(projectRef.current);
        savedRevRef.current = contentRevRef.current;
        setDirty(false);
        void api.recordRecentStudioProject(saved, projectRef.current.name || fileBaseName(saved))
          .then(setRecentProjects)
          .catch(() => {});
        notify(`Proyecto guardado: ${fileBaseName(saved)}`);
      }
    } catch (e) { notify(String(e), "error"); }
  }, [notify]);

  const loadProjectJsonString = useCallback(async (raw: string, filePath?: string | null) => {
    const parsed = JSON.parse(raw) as Partial<StudioProject>;
    if (!Array.isArray(parsed.tracks) || !Array.isArray(parsed.clips)) {
      return notify("Archivo de proyecto inválido.", "error");
    }
    const sanitized = sanitizeProject(parsed);
    const next = filePath ? resolveProjectRelativePaths(sanitized, filePath) : sanitized;
    projectEpochRef.current += 1;
    const loadedRev = nextRevSeqRef.current++;
    contentRevRef.current = loadedRev;
    savedRevRef.current = loadedRev;
    pastRef.current = [];
    futureRef.current = [];
    pastRevsRef.current = [];
    futureRevsRef.current = [];
    diskOnlyRef.current = false;
    projectRef.current = next;
    setProject(next);
    setProjectFilePath(filePath ?? null);
    persistProjectPath(filePath ?? null);
    if (filePath) {
      void api.recordRecentStudioProject(filePath, next.name || fileBaseName(filePath))
        .then(setRecentProjects)
        .catch(() => {});
    }
    savedSnapshotRef.current = JSON.stringify(next);
    setProxyMap({});
    setPast([]); setFuture([]); selectSingleClip(null); setPlayhead(0); setCropMode(false); setDirty(false);
    await verifyMediaPaths(next);
    notify("Proyecto cargado correctamente.");
  }, [notify, verifyMediaPaths, selectSingleClip]);

  const executeOpenProjectFile = useCallback(async () => {
    try {
      const loaded = await api.openStudioProjectFile();
      if (!loaded) return;
      await loadProjectJsonString(loaded.json, loaded.path);
    } catch (e) { notify(String(e), "error"); }
  }, [notify, loadProjectJsonString]);

  const openProjectFile = useCallback(() => {
    if (dirtyRef.current && projectRef.current.clips.length > 0) {
      setPendingOpenAction({ kind: "dialog" });
      return;
    }
    void executeOpenProjectFile();
  }, [executeOpenProjectFile]);

  const resetProjectConfirmed = () => {
    setConfirmNewOpen(false);
    projectEpochRef.current += 1;
    const resetRev = nextRevSeqRef.current++;
    contentRevRef.current = resetRev;
    savedRevRef.current = resetRev;
    pastRef.current = [];
    futureRef.current = [];
    pastRevsRef.current = [];
    futureRevsRef.current = [];
    diskOnlyRef.current = false;
    savedSnapshotRef.current = JSON.stringify(EMPTY_STUDIO_PROJECT);
    setPlaying(false); setPlayhead(0); selectSingleClip(null); setCropMode(false);
    setProxyMap({});
    setPast([]); setFuture([]); setDirty(false); setServerMissingPaths(new Set());
    setProjectFilePath(null);
    persistProjectPath(null);
    projectRef.current = EMPTY_STUDIO_PROJECT;
    setProject(EMPTY_STUDIO_PROJECT);
    for (const key of localKeysRef.current.values()) {
      localMediaStore.releaseLocalUrl(key);
    }
    localKeysRef.current.clear();
    setLocalUrlMap({});
    localMediaStore.revokeUnusedUrls();
    clearLocalAutosave();
    if (activeSidRef.current) {
      try { localStorage.setItem(AUTOSAVE_SID_KEY, activeSidRef.current); } catch {}
    }
    void api.clearStudioAutosave().catch(() => {});
    notify("Nuevo proyecto vacío.");
  };

  useEffect(() => {
    if (!playing) {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      bufferingSinceRef.current = null;
      clearPendingExternalSeek();
      setPlaybackRate(1);
      return;
    }
    lastTsRef.current = performance.now();
    const tick = (now: number) => {
      const rawDt = Math.min(0.1, Math.max(0, (now - lastTsRef.current) / 1000));
      lastTsRef.current = now;
      const curPh = getPlayhead();
      // Clamp forward shuttle speed so clip.speed * effRate never exceeds Chromium's 4× media cap
      let effRate = playbackRate;
      if (playbackRate > 1) {
        const activeSpeed = projectRef.current.clips
          .filter((c) => (c.kind === "video" || c.kind === "audio") && curPh >= c.timelineStart && curPh < c.timelineStart + c.duration)
          .reduce((m, c) => Math.max(m, Math.max(0.25, c.speed || 1)), 1);
        effRate = Math.min(playbackRate, Math.max(1, 4 / activeSpeed));
      }
      const dt = rawDt * effRate;
      let next = curPh + dt;
      // Lock playhead to the active audio/video hardware master clock at 1× forward speed
      if (playbackRate === 1) {
        const master = readMasterClock();
        if (master) {
          if (master.buffering) {
            // Hold playhead while active media is buffering/seeking instead of racing ahead
            if (bufferingSinceRef.current === null) bufferingSinceRef.current = now;
            rafRef.current = requestAnimationFrame(tick);
            return;
          }
          bufferingSinceRef.current = null;
          if (Number.isFinite(master.time) && master.time >= 0 && master.time <= totalDur + 0.25) {
            const extSeek = getPendingExternalSeek();
            if (extSeek && Math.abs(master.time - curPh) > 0.45 && now - extSeek.at < 1200) {
              // Avoid snapping a recent user seek / loop wrap back to stale media currentTime
              rafRef.current = requestAnimationFrame(tick);
              return;
            }
            if (extSeek) clearPendingExternalSeek();
            next = master.time;
          }
        } else {
          bufferingSinceRef.current = null;
        }
      }
      if (next >= totalDur && totalDur > 0) {
        if (looping && playbackRate > 0) {
          setPlayhead(0);
          rafRef.current = requestAnimationFrame(tick);
          return;
        }
        setPlayhead(totalDur);
        setPlaying(false);
        return;
      }
      if (next <= 0 && playbackRate < 0) {
        setPlayhead(0);
        setPlaying(false);
        return;
      }
      setPlayhead(Math.max(0, next), true);
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => { if (rafRef.current) cancelAnimationFrame(rafRef.current); };
  }, [playing, totalDur, looping, playbackRate]);

  const togglePlay = useCallback(() => {
    if (totalDur <= 0) return;
    if (!playing && getPlayhead() >= totalDur - 0.05) setPlayhead(0);
    setPlaybackRate(1);
    setPlaying((p) => !p);
  }, [playing, totalDur]);

  const undo = useCallback(() => {
    if (pastRef.current.length === 0) return;
    lastCommitRef.current = null;
    const prev = pastRef.current[pastRef.current.length - 1];
    pastRef.current = pastRef.current.slice(0, -1);
    futureRef.current = [projectRef.current, ...futureRef.current];
    const prevRev = pastRevsRef.current.pop();
    futureRevsRef.current.unshift(contentRevRef.current);
    contentRevRef.current = prevRev ?? nextRevSeqRef.current++;
    projectEpochRef.current += 1;
    projectRef.current = prev;
    setProject(prev);
    setPast(pastRef.current);
    setFuture(futureRef.current);
    pruneSelectionFor(prev);
    setDirty(contentRevRef.current !== savedRevRef.current);
  }, [pruneSelectionFor]);

  const redo = useCallback(() => {
    if (futureRef.current.length === 0) return;
    lastCommitRef.current = null;
    const next = futureRef.current[0];
    futureRef.current = futureRef.current.slice(1);
    pastRef.current = [...pastRef.current, projectRef.current];
    const nextRev = futureRevsRef.current.shift();
    pastRevsRef.current.push(contentRevRef.current);
    contentRevRef.current = nextRev ?? nextRevSeqRef.current++;
    projectEpochRef.current += 1;
    projectRef.current = next;
    setProject(next);
    setPast(pastRef.current);
    setFuture(futureRef.current);
    pruneSelectionFor(next);
    setDirty(contentRevRef.current !== savedRevRef.current);
  }, [pruneSelectionFor]);

  const splitSelected = useCallback(() => {
    const cur = projectRef.current;
    const selIds = getEffectiveSelectedIds(cur);
    if (selIds.size === 0) return;
    const locked = new Set(cur.tracks.filter((t) => t.locked).map((t) => t.id));
    const t = getPlayhead();
    let working = cur.clips;
    let splitCount = 0;
    let lastSelectedId = selectedClipId;
    const alreadyProcessed = new Set<string>();
    for (const id of selIds) {
      if (alreadyProcessed.has(id)) continue;
      const clip = working.find((c) => c.id === id);
      if (!clip || locked.has(clip.trackId)) continue;
      if (clip.linkedClipId) alreadyProcessed.add(clip.linkedClipId);
      const res = splitClipsWithLink(working, clip.id, t, locked, linkedMode);
      if (res) {
        working = res.nextClips;
        lastSelectedId = res.selectedId;
        splitCount += 1;
      }
    }
    if (splitCount === 0) {
      return notify("Coloca el cabezal dentro de un clip desbloqueado para dividirlo.", "error");
    }
    commitFn((c) => ({ ...c, clips: working }));
    selectSingleClip(lastSelectedId);
    notify(splitCount > 1 ? `${splitCount} clips divididos en ${formatTimecode(t)}.` : `Dividido en ${formatTimecode(t)}.`);
  }, [getEffectiveSelectedIds, selectedClipId, linkedMode, commitFn, notify, selectSingleClip]);

  const deleteSelected = useCallback((ripple = false) => {
    const cur = projectRef.current;
    const selIds = getEffectiveSelectedIds(cur);
    if (selIds.size === 0) return;
    const locked = new Set(cur.tracks.filter((t) => t.locked).map((t) => t.id));
    const dropIds = new Set<string>();
    for (const id of selIds) {
      const clip = cur.clips.find((c) => c.id === id);
      if (!clip || locked.has(clip.trackId)) continue;
      dropIds.add(clip.id);
      if (linkedMode && clip.linkedClipId) {
        const partner = cur.clips.find((c) => c.id === clip.linkedClipId);
        if (partner && !locked.has(partner.trackId)) dropIds.add(partner.id);
      }
    }
    if (dropIds.size === 0) return notify("La pista está bloqueada.", "error");
    const primaryId = resolvePrimaryVideoTrackId(cur) ?? "v1";
    const hasPrimaryInDrop = cur.clips.some((c) => dropIds.has(c.id) && c.trackId === primaryId);
    const effectiveRipple = ripple || (rippleMode && hasPrimaryInDrop);
    const cleanRemoved = (clips: StudioClip[]) => {
      const surviving = clips.filter((x) => !dropIds.has(x.id));
      const aliveIds = new Set(surviving.map((x) => x.id));
      return surviving.map((x) =>
        x.linkedClipId && !aliveIds.has(x.linkedClipId) ? { ...x, linkedClipId: undefined } : x
      );
    };
    if (effectiveRipple) {
      const primaryRanges: [number, number][] = cur.clips
        .filter((c) => dropIds.has(c.id) && c.trackId === primaryId)
        .map((c) => [c.timelineStart, c.timelineStart + c.duration]);
      if (primaryRanges.length > 0) {
        const microFade = Math.max(0.025, autoCutMicroFade);
        let nextPh: number | undefined;
        commitFn((c) => {
          const r = applyRangesToProject({ ...c, clips: cleanRemoved(c.clips) }, primaryRanges, {
            primaryTrackId: primaryId,
            microFadeSec: microFade,
            playhead: getPlayhead(),
            syncLinked: linkedMode,
          });
          nextPh = r.nextPlayhead;
          return r.project;
        });
        if (nextPh !== undefined) setPlayhead(nextPh);
        notify("Eliminado, hueco cerrado y pistas sincronizadas.");
      } else {
        commitFn((c) => ({
          ...c,
          clips: rippleDeleteClipsDetailed(
            c.clips,
            dropIds,
            new Set(c.tracks.filter((t) => t.locked).map((t) => t.id)),
            0,
            primaryId
          ).clips,
        }));
        notify("Eliminado y hueco cerrado en su pista.");
      }
    } else {
      commitFn((c) => ({ ...c, clips: cleanRemoved(c.clips) }));
    }
    selectSingleClip(null);
  }, [getEffectiveSelectedIds, linkedMode, rippleMode, autoCutMicroFade, commitFn, notify, selectSingleClip]);

  const setRangeIn = useCallback(() => {
    const t = Number(getPlayhead().toFixed(2));
    commitFn((c) => ({
      ...c,
      rangeIn: t,
      rangeOut: c.rangeOut !== null && c.rangeOut !== undefined && c.rangeOut <= t ? null : c.rangeOut,
    }));
    notify(`Inicio de rango: ${formatTimecode(t)}`);
  }, [commitFn, notify]);

  const setRangeOut = useCallback(() => {
    const t = Number(getPlayhead().toFixed(2));
    commitFn((c) => ({
      ...c,
      rangeIn: c.rangeIn !== null && c.rangeIn !== undefined && c.rangeIn >= t ? null : c.rangeIn,
      rangeOut: t,
    }));
    notify(`Fin de rango: ${formatTimecode(t)}`);
  }, [commitFn, notify]);

  const freezeFrameAtPlayhead = useCallback(async () => {
    const cur = projectRef.current;
    const nowT = getPlayhead();
    const activeV1 = cur.clips.find(
      (c) => c.trackId === "v1" && c.kind === "video" && nowT >= c.timelineStart && nowT < c.timelineStart + c.duration
    );
    const sel = cur.clips.find((c) => c.id === selectedClipId);
    const target = (sel?.kind === "video" ? sel : activeV1 ?? cur.clips.find((c) => c.kind === "video")) ?? null;
    if (!target) return notify("Coloca el cabezal sobre un video para congelarlo.", "error");
    if (lockedTrackIds.has(target.trackId)) return notify("La pista del video está bloqueada.", "error");
    const canSplitAtPlayhead =
      nowT - target.timelineStart >= MIN_CLIP_DUR &&
      target.timelineStart + target.duration - nowT >= MIN_CLIP_DUR;
    const captureTlTime = canSplitAtPlayhead ? nowT : target.timelineStart + target.duration;
    try {
      const syncRes = await ensurePathsOnServer([target.src]);
      if (!syncRes.ok) {
        if (syncRes.failedUploads.length === 0) {
          notify("El archivo de este clip no está disponible en el servidor ni en este dispositivo.", "error");
        }
        return;
      }
      const mappedSrc = syncRes.pathMap.get(target.src) ?? target.src;
      const local = Math.max(0, Math.min(target.duration, captureTlTime - target.timelineStart));
      const frameTime = target.reversed
        ? target.sourceStart + Math.max(0, target.duration - local) * target.speed
        : target.sourceStart + local * target.speed;
      const pngPath = await api.extractFreezeFrame(mappedSrc, frameTime);
      const freezeDur = 2.5;
      const freezeClip: StudioClip = {
        id: makeClipId("frz"), trackId: target.trackId, kind: "image",
        name: "Fotograma congelado", src: pngPath, text: "",
        timelineStart: Number(captureTlTime.toFixed(2)), duration: freezeDur,
        sourceStart: 0, sourceDuration: 0, sourceWidth: target.sourceWidth, sourceHeight: target.sourceHeight,
        speed: 1, volume: 1, muted: false, hasEmbeddedAudio: false,
        scale: target.scale, posX: target.posX, posY: target.posY, opacity: target.opacity, color: "#FFFFFF", fontSize: 32, words: [],
        ...DEFAULT_CLIP_FX,
        cropX: target.cropX, cropY: target.cropY, cropW: target.cropW, cropH: target.cropH,
        rotation: target.rotation, flipH: target.flipH,
        mask: target.mask,
        chromaEnabled: target.chromaEnabled,
        chromaColor: target.chromaColor,
        chromaSimilarity: target.chromaSimilarity,
        chromaBlend: target.chromaBlend,
        colorAdjust: target.colorAdjust ? { ...target.colorAdjust } : null,
      };
      let placedAt = Number(captureTlTime.toFixed(3));
      let inserted = false;
      commitFn((latest) => {
        const locked = new Set(latest.tracks.filter((t) => t.locked).map((t) => t.id));
        const srcClip = latest.clips.find((c) => c.id === target.id);
        if (!srcClip || locked.has(srcClip.trackId)) return latest;
        inserted = true;
        const splitRes = splitClipsWithLink(latest.clips, srcClip.id, nowT, locked, linkedMode);
        const insertAt = splitRes ? Number(nowT.toFixed(3)) : Number((srcClip.timelineStart + srcClip.duration).toFixed(3));
        placedAt = insertAt;
        const baseList = splitRes ? splitRes.nextClips : latest.clips;
        const isPrimaryTrack = srcClip.trackId === (resolvePrimaryVideoTrackId(latest) ?? "v1");
        if (!isPrimaryTrack) {
          return {
            ...latest,
            clips: [...baseList, { ...freezeClip, timelineStart: insertAt }],
          };
        }
        // Split unlocked clips crossing insertAt so subtitles/texts/overlays stay synced with the inserted freeze frame (T-11)
        const preparedList = baseList.flatMap((c) => {
          if (locked.has(c.trackId)) return [c];
          if (c.timelineStart < insertAt - 0.05 && c.timelineStart + c.duration > insertAt + 0.05) {
            const parts = splitClipAtTime(c, insertAt);
            if (parts) return parts;
          }
          return [c];
        });
        const shiftedAll = shiftTimelineForInsert(preparedList, insertAt, freezeDur, locked);
        const nextRangeIn = latest.rangeIn !== null && latest.rangeIn !== undefined && latest.rangeIn >= insertAt ? Number((latest.rangeIn + freezeDur).toFixed(3)) : latest.rangeIn;
        const nextRangeOut = latest.rangeOut !== null && latest.rangeOut !== undefined && latest.rangeOut >= insertAt ? Number((latest.rangeOut + freezeDur).toFixed(3)) : latest.rangeOut;
        return {
          ...latest,
          clips: [...shiftedAll, { ...freezeClip, timelineStart: insertAt }],
          beatMarkers: latest.beatMarkers.map((b) => (b >= insertAt ? Number((b + freezeDur).toFixed(3)) : b)),
          chapters: shiftChaptersForInsert(latest.chapters, insertAt, freezeDur),
          blurRegions: shiftBlurRegionsForInsert(latest.blurRegions, insertAt, freezeDur),
          rangeIn: nextRangeIn,
          rangeOut: nextRangeOut,
        };
      });
      if (!inserted) {
        notify("El clip cambió o su pista se bloqueó mientras se extraía el fotograma.", "error");
        return;
      }
      setPlayhead(placedAt);
      selectSingleClip(freezeClip.id);
      notify("Fotograma congelado (2.5 s) con pistas sincronizadas.");
    } catch (e) { notify(String(e), "error"); }
  }, [selectedClipId, lockedTrackIds, linkedMode, commitFn, notify, selectSingleClip]);

  const duplicateSelected = useCallback(() => {
    const cur = projectRef.current;
    if (selectedBlurId) {
      duplicateBlurRegion(selectedBlurId);
      return;
    }
    const selIds = getEffectiveSelectedIds(cur);
    if (selIds.size === 0) return;
    const locked = new Set(cur.tracks.filter((t) => t.locked).map((t) => t.id));
    const toDupIds = new Set<string>();
    for (const id of selIds) {
      const clip = cur.clips.find((c) => c.id === id);
      if (!clip || locked.has(clip.trackId)) continue;
      toDupIds.add(clip.id);
      if (linkedMode && clip.linkedClipId) {
        const partner = cur.clips.find((c) => c.id === clip.linkedClipId);
        if (partner && !locked.has(partner.trackId)) toDupIds.add(partner.id);
      }
    }
    if (toDupIds.size === 0) return notify("La pista está bloqueada.", "error");
    const originals = cur.clips.filter((c) => toDupIds.has(c.id));
    const copies: StudioClip[] = [];
    const idMap = new Map<string, string>();
    const occupiedPool: StudioClip[] = [...cur.clips];
    const v1DeltaByOrigId = new Map<string, number>();
    for (const orig of originals) {
      const rawCopy = duplicateClip(orig);
      const avoidOverlap = rawCopy.trackId === "v1" || rawCopy.kind === "subtitle";
      const start = avoidOverlap
        ? findFreeStartOnTrack(rawCopy.timelineStart, rawCopy.duration, rawCopy.trackId, occupiedPool, new Set())
        : rawCopy.timelineStart;
      if (rawCopy.trackId === "v1") v1DeltaByOrigId.set(orig.id, start - rawCopy.timelineStart);
      const copy = { ...rawCopy, timelineStart: start };
      idMap.set(orig.id, copy.id);
      copies.push(copy);
      occupiedPool.push(copy);
    }
    for (let i = 0; i < originals.length; i++) {
      const origLink = originals[i].linkedClipId;
      if (origLink && idMap.has(origLink)) {
        copies[i].linkedClipId = idMap.get(origLink);
        const partnerDelta = v1DeltaByOrigId.get(origLink);
        if (partnerDelta && originals[i].trackId !== "v1") {
          copies[i].timelineStart = Math.max(0, Number((copies[i].timelineStart + partnerDelta).toFixed(3)));
        }
      }
    }
    commitFn((c) => ({ ...c, clips: [...c.clips, ...copies] }));
    const newIds = new Set(copies.map((c) => c.id));
    handleSelectClips(newIds, copies[0]?.id ?? null);
    notify(copies.length > 1 ? `${copies.length} clips duplicados.` : "Clip duplicado.");
  }, [selectedBlurId, duplicateBlurRegion, getEffectiveSelectedIds, linkedMode, commitFn, notify, handleSelectClips]);

  const copySelected = useCallback(() => {
    const cur = projectRef.current;
    const selIds = getEffectiveSelectedIds(cur);
    if (selIds.size === 0) return false;
    const pickedIds = new Set<string>();
    for (const id of selIds) {
      const clip = cur.clips.find((c) => c.id === id);
      if (!clip) continue;
      pickedIds.add(clip.id);
      if (linkedMode && clip.linkedClipId && cur.clips.some((c) => c.id === clip.linkedClipId)) {
        pickedIds.add(clip.linkedClipId);
      }
    }
    const items = cur.clips.filter((c) => pickedIds.has(c.id));
    if (items.length === 0) return false;
    clipboardClipsRef.current = items.map((c) => ({ ...c }));
    setCanPaste(true);
    notify(items.length > 1 ? `${items.length} clips copiados.` : "Clip copiado.");
    return true;
  }, [getEffectiveSelectedIds, linkedMode, notify]);

  const cutSelected = useCallback(() => {
    const cur = projectRef.current;
    const selIds = getEffectiveSelectedIds(cur);
    if (selIds.size === 0) return;
    const locked = new Set(cur.tracks.filter((t) => t.locked).map((t) => t.id));
    const hasUnlocked = Array.from(selIds).some((id) => {
      const clip = cur.clips.find((c) => c.id === id);
      return Boolean(clip && !locked.has(clip.trackId));
    });
    if (!hasUnlocked) return notify("La pista está bloqueada.", "error");
    if (!copySelected()) return;
    deleteSelected(false);
    notify("Clip cortado y guardado en el portapapeles.");
  }, [getEffectiveSelectedIds, copySelected, deleteSelected, notify]);

  const pasteClipboard = useCallback(() => {
    const srcItems = clipboardClipsRef.current;
    if (srcItems.length === 0) return;
    const cur = projectRef.current;
    const minStart = Math.min(...srcItems.map((c) => c.timelineStart));
    const targetBase = Math.max(0, Number(getPlayhead().toFixed(3)));
    const idMap = new Map<string, string>();
    for (const orig of srcItems) idMap.set(orig.id, makeClipId(orig.kind));
    const occupiedPool: StudioClip[] = [...cur.clips];
    const pasted: StudioClip[] = [];
    let skippedLocked = 0;

    const v1PasteDelta = new Map<string, number>();
    for (const orig of srcItems) {
      const fallbackTrack = cur.tracks.find((t) => t.id === orig.trackId)
        ?? cur.tracks.find((t) => isClipCompatibleWithTrack(orig.kind, t.kind) && !t.locked);
      if (!fallbackTrack || fallbackTrack.locked) {
        skippedLocked += 1;
        continue;
      }
      const desiredStart = Math.max(0, Number((targetBase + (orig.timelineStart - minStart)).toFixed(3)));
      const timelineStart = fallbackTrack.id === "v1"
        ? findFreeStartOnTrack(desiredStart, orig.duration, "v1", occupiedPool, new Set())
        : desiredStart;
      if (fallbackTrack.id === "v1") v1PasteDelta.set(orig.id, timelineStart - desiredStart);
      const copy: StudioClip = {
        ...orig,
        id: idMap.get(orig.id) ?? makeClipId(orig.kind),
        trackId: fallbackTrack.id,
        timelineStart,
        linkedClipId: undefined,
      };
      pasted.push(copy);
      occupiedPool.push(copy);
    }
    for (const orig of srcItems) {
      if (!orig.linkedClipId) continue;
      const partnerDelta = v1PasteDelta.get(orig.linkedClipId);
      if (!partnerDelta) continue;
      const selfId = idMap.get(orig.id);
      const target = pasted.find((c) => c.id === selfId);
      if (target && target.trackId !== "v1") {
        target.timelineStart = Math.max(0, Number((target.timelineStart + partnerDelta).toFixed(3)));
      }
    }

    if (pasted.length === 0) {
      return notify("Desbloquea la pista destino antes de pegar.", "error");
    }
    const pastedIds = new Set(pasted.map((c) => c.id));
    for (const orig of srcItems) {
      if (!orig.linkedClipId) continue;
      const newA = idMap.get(orig.id);
      const newB = idMap.get(orig.linkedClipId);
      if (newA && newB && pastedIds.has(newA) && pastedIds.has(newB)) {
        const target = pasted.find((c) => c.id === newA);
        if (target) target.linkedClipId = newB;
      }
    }
    commitFn((c) => ({ ...c, clips: [...c.clips, ...pasted] }));
    handleSelectClips(pastedIds, pasted[0].id);
    if (skippedLocked > 0) {
      notify(`${pasted.length} clip(s) pegados (${skippedLocked} omitido(s) por pista bloqueada).`, "info");
    } else {
      notify(pasted.length > 1 ? `${pasted.length} clips pegados en ${formatTimecode(targetBase)}.` : `Clip pegado en ${formatTimecode(targetBase)}.`);
    }
  }, [commitFn, handleSelectClips, notify]);

  const selectAllClips = useCallback(() => {
    const cur = projectRef.current;
    const locked = new Set(cur.tracks.filter((t) => t.locked).map((t) => t.id));
    const unlocked = cur.clips.filter((c) => !locked.has(c.trackId));
    if (unlocked.length === 0) return;
    handleSelectClips(new Set(unlocked.map((c) => c.id)), unlocked[0].id);
    notify(`${unlocked.length} clip(s) seleccionados.`);
  }, [handleSelectClips, notify]);

  const copySelectedStyle = useCallback(() => {
    const cur = projectRef.current;
    const sel = cur.clips.find((c) => c.id === selectedClipId)
      ?? cur.clips.find((c) => selectedClipIds.has(c.id));
    if (!sel) return;
    if (sel.kind === "subtitle") {
      return notify("El estilo de subtítulos es global y se cambia en Subs → Estilo.", "info");
    }
    const extracted = extractClipStyle(sel);
    if (!extracted.visual && !extracted.audio && !extracted.text) {
      return notify("El clip seleccionado no tiene ajustes de estilo personalizados.", "info");
    }
    copiedStyleRef.current = extracted;
    setCanPasteStyle(true);
    notify(`Estilo copiado de "${sel.text?.trim() || sel.name}".`);
  }, [selectedClipId, selectedClipIds, notify]);

  const pasteStyleToSelected = useCallback(() => {
    const style = copiedStyleRef.current;
    if (!style) return notify("Primero copia el estilo de un clip (Ctrl+Shift+C).", "info");
    const cur = projectRef.current;
    const selIds = getEffectiveSelectedIds(cur);
    if (selIds.size === 0) return;
    const locked = new Set(cur.tracks.filter((t) => t.locked).map((t) => t.id));
    let changed = 0;
    const nextClips = cur.clips.map((c) => {
      if (!selIds.has(c.id) || locked.has(c.trackId)) return c;
      const patched = applyClipStyle(c, style);
      if (!patched) return c;
      changed += 1;
      return patched;
    });
    if (changed === 0) {
      return notify("Ningún clip seleccionado desbloqueado es compatible con ese estilo.", "info");
    }
    commitFn((c) => ({ ...c, clips: nextClips }));
    notify(changed > 1 ? `Estilo aplicado a ${changed} clips.` : "Estilo aplicado al clip.");
  }, [getEffectiveSelectedIds, commitFn, notify]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      const isRange = target.tagName === "INPUT" && (target as HTMLInputElement).type === "range";
      const typing = !isRange && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable);
      const anyModalOpen =
        exportModalOpen ||
        exportsModalOpen ||
        shortcutsModalOpen ||
        slideshowModalOpen ||
        thumbnailModalOpen ||
        relinkModalOpen ||
        confirmNewOpen ||
        confirmCloseOpen ||
        Boolean(pendingSessionRecovery) ||
        Boolean(pendingUploadRelink) ||
        Boolean(pendingDropProject) ||
        Boolean(pendingOpenAction) ||
        Boolean(pendingSrt) ||
        Boolean(pendingDeleteTrackId) ||
        Boolean(pendingSubRegen) ||
        Boolean(pendingClearSubs);
      if (anyModalOpen) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") { e.preventDefault(); void saveProjectFile(e.shiftKey); return; }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "o") { e.preventDefault(); void openProjectFile(); return; }
      if (e.key === "Escape" && cropMode) { setCropMode(false); return; }
      if (typing) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && !e.shiftKey) { e.preventDefault(); undo(); return; }
      if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === "y" || (e.shiftKey && e.key.toLowerCase() === "z"))) { e.preventDefault(); redo(); return; }
      const noMods = !e.ctrlKey && !e.metaKey && !e.altKey;
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "c") { e.preventDefault(); copySelectedStyle(); return; }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "v") { e.preventDefault(); pasteStyleToSelected(); return; }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "c") { e.preventDefault(); copySelected(); return; }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "x") { e.preventDefault(); cutSelected(); return; }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "v") { e.preventDefault(); pasteClipboard(); return; }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "a") { e.preventDefault(); selectAllClips(); return; }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "d") { e.preventDefault(); duplicateSelected(); }
      else if (e.code === "Space" && noMods) { e.preventDefault(); togglePlay(); }
      else if (noMods && e.key.toLowerCase() === "k") { e.preventDefault(); setPlaying(false); setPlaybackRate(1); }
      else if (noMods && e.key.toLowerCase() === "l") {
        e.preventDefault();
        if (totalDur > 0.05) {
          setPlaybackRate((r) => (playingRef.current && r >= 1 ? Math.min(4, r * 2) : 1));
          setPlaying(true);
        }
      }
      else if (noMods && e.key.toLowerCase() === "j") {
        e.preventDefault();
        if (totalDur > 0.05) {
          setPlaybackRate((r) => (playingRef.current && r <= -1 ? Math.max(-4, r * 2) : -1));
          setPlaying(true);
        }
      }
      else if ((noMods && !e.shiftKey && e.key.toLowerCase() === "s") || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b")) { e.preventDefault(); splitSelected(); }
      else if (noMods && e.key.toLowerCase() === "i") { e.preventDefault(); setRangeIn(); }
      else if (noMods && e.key.toLowerCase() === "o") { e.preventDefault(); setRangeOut(); }
      else if (noMods && e.key.toLowerCase() === "m") { e.preventDefault(); addChapterAtPlayhead(); }
      else if ((e.key === "Delete" || e.key === "Backspace") && !isRange) {
        e.preventDefault();
        if (selectedBlurId) deleteBlurRegion(selectedBlurId);
        else deleteSelected(e.shiftKey);
      }
      else if (e.key === "ArrowLeft" && !isRange && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        const step = e.shiftKey ? 0.5 : 1 / Math.max(15, projectRef.current.fps || 30);
        setPlayhead(Math.max(0, getPlayhead() - step));
      }
      else if (e.key === "ArrowRight" && !isRange && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        const step = e.shiftKey ? 0.5 : 1 / Math.max(15, projectRef.current.fps || 30);
        setPlayhead(Math.min(totalDur, getPlayhead() + step));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo, redo, splitSelected, duplicateSelected, deleteSelected, deleteBlurRegion, selectedBlurId, copySelected, cutSelected, pasteClipboard, selectAllClips, copySelectedStyle, pasteStyleToSelected, setRangeIn, setRangeOut, addChapterAtPlayhead, saveProjectFile, openProjectFile, togglePlay, cropMode, totalDur, exportModalOpen, exportsModalOpen, shortcutsModalOpen, slideshowModalOpen, thumbnailModalOpen, relinkModalOpen, confirmNewOpen, confirmCloseOpen, pendingSessionRecovery, pendingUploadRelink, pendingDropProject, pendingOpenAction, pendingSrt, pendingDeleteTrackId, pendingSubRegen, pendingClearSubs]);

  const resolveSubtitleTrackId = useCallback((cur: StudioProject): string => {
    const active = cur.tracks.find((t) => t.id === activeTrackId);
    if (active && active.kind === "subtitle") return active.id;
    return cur.tracks.find((t) => t.kind === "subtitle")?.id ?? "s1";
  }, [activeTrackId]);

  const ensureTrackForKind = useCallback(
    (cur: StudioProject, kind: "video" | "overlay" | "image" | "audio" | "text" | "subtitle"): { tracks: StudioProject["tracks"]; trackId: string } => {
      const active = cur.tracks.find((t) => t.id === activeTrackId);
      if (kind === "video") {
        const v1 = cur.tracks.find((t) => t.id === "v1");
        if (v1) return { tracks: cur.tracks, trackId: v1.id };
        const t = { id: "v1", label: "V1", kind: "video" as const, muted: false, hidden: false, locked: false };
        return { tracks: [...cur.tracks, t], trackId: t.id };
      }
      if (kind === "overlay" || kind === "image") {
        if (active && active.kind === "video" && active.id !== "v1") return { tracks: cur.tracks, trackId: active.id };
        const ov = cur.tracks.find((t) => t.kind === "video" && t.id !== "v1");
        if (ov) return { tracks: cur.tracks, trackId: ov.id };
        const id = `v2-${Date.now().toString(36).slice(-2)}`;
        const t = { id, label: "V2", kind: "video" as const, muted: false, hidden: false, locked: false };
        return { tracks: [t, ...cur.tracks], trackId: id };
      }
      if (kind === "audio") {
        if (active && active.kind === "audio") return { tracks: cur.tracks, trackId: active.id };
        const au = cur.tracks.find((t) => t.kind === "audio");
        if (au) return { tracks: cur.tracks, trackId: au.id };
        const id = `a1-${Date.now().toString(36).slice(-2)}`;
        const t = { id, label: "A1", kind: "audio" as const, muted: false, hidden: false, locked: false };
        return { tracks: [...cur.tracks, t], trackId: id };
      }
      if (kind === "subtitle") {
        if (active && active.kind === "subtitle") return { tracks: cur.tracks, trackId: active.id };
        const su = cur.tracks.find((t) => t.kind === "subtitle");
        if (su) return { tracks: cur.tracks, trackId: su.id };
        const id = `s1-${Date.now().toString(36).slice(-2)}`;
        const t = { id, label: "S1", kind: "subtitle" as const, muted: false, hidden: false, locked: false };
        return { tracks: [...cur.tracks, t], trackId: id };
      }
      if (active && active.kind === "text") return { tracks: cur.tracks, trackId: active.id };
      const tx = cur.tracks.find((t) => t.kind === "text");
      if (tx) return { tracks: cur.tracks, trackId: tx.id };
      const id = `t1-${Date.now().toString(36).slice(-2)}`;
      const t = { id, label: "T1", kind: "text" as const, muted: false, hidden: false, locked: false };
      return { tracks: [...cur.tracks, t], trackId: id };
    },
    [activeTrackId]
  );

  const resolveTrackId = (cur: StudioProject, kind: "video" | "overlay" | "image" | "audio" | "text"): string => {
    const active = cur.tracks.find((t) => t.id === activeTrackId);
    if (kind === "video") return "v1";
    if (kind === "overlay" || kind === "image") {
      if (active && active.kind === "video" && active.id !== "v1") return active.id;
      return cur.tracks.find((t) => t.kind === "video" && t.id !== "v1")?.id ?? "v2";
    }
    if (kind === "audio") {
      if (active && active.kind === "audio") return active.id;
      return cur.tracks.find((t) => t.kind === "audio")?.id ?? "a1";
    }
    if (active && active.kind === "text") return active.id;
    return cur.tracks.find((t) => t.kind === "text")?.id ?? "t1";
  };

  const addMedia = async (kind: "video" | "overlay" | "image" | "audio" | "text") => {
    const targetTrack = resolveTrackId(projectRef.current, kind);
    const targetLocked = Boolean(projectRef.current.tracks.find((t) => t.id === targetTrack)?.locked);
    if (kind === "text") {
      if (targetLocked) {
        return notify("Desbloquea la pista destino antes de añadir clips.", "error");
      }
      const clip: StudioClip = {
        id: makeClipId("txt"), trackId: targetTrack, kind: "text", name: "Texto", src: "",
        text: "Nuevo título", timelineStart: Number(getPlayhead().toFixed(2)), duration: 3,
        sourceStart: 0, sourceDuration: 0, speed: 1, volume: 1, muted: false, hasEmbeddedAudio: false,
        scale: 1, posX: 50, posY: 22, opacity: 1, color: "#FFFFFF", fontSize: 38, words: [],
        ...DEFAULT_CLIP_FX,
      };
      commitFn((c) => ({ ...c, clips: [...c.clips, clip] }));
      selectSingleClip(clip.id);
      return;
    }
    try {
      const file = await pickLocalMediaFile(kind === "overlay" ? "video" : kind);
      if (!file) return;
      if (missingPaths.size > 0) {
        const missingEntries = buildMissingMediaEntries(projectRef.current, missingPaths);
        const compatKind: RelinkAssetKind = kind === "overlay" ? "video" : kind;
        const match = findMatchingMissingEntry(file.name, file.size, compatKind, missingEntries);
        if (match) {
          setPendingUploadRelink({ file, kind, match });
          return;
        }
      }
      if (targetLocked) {
        return notify("Desbloquea la pista destino antes de añadir clips.", "error");
      }
      const uploaded = await uploadFileToServer(file);
      cacheLocalFileAsync(uploaded.path, file, {
        originalName: uploaded.originalName || file.name,
        kind: kind === "overlay" ? "video" : kind,
        mimeType: file.type,
        sizeBytes: uploaded.sizeBytes || file.size,
      });
      await importMediaPath(uploaded.path, {
        forcedKind: kind,
        fingerprintMeta: {
          originalName: uploaded.originalName || file.name,
          sizeBytes: uploaded.sizeBytes || file.size,
          deduplicated: uploaded.deduplicated,
        },
      });
    } catch (e) { notify(String(e), "error"); }
  };

  const importMediaPath = useCallback(async (
    path: string,
    opts?: {
      forcedKind?: "video" | "overlay" | "image" | "audio";
      targetTrackId?: string;
      timelineStart?: number;
      posX?: number;
      posY?: number;
      silent?: boolean;
      fingerprintMeta?: {
        originalName?: string;
        sizeBytes?: number;
        deduplicated?: boolean;
      };
    }
  ): Promise<{ status: "imported" | "skipped" | "error"; duration: number }> => {
    const ext = path.slice(path.lastIndexOf(".")).toLowerCase();
    if (ext === ".cube") {
      commitFn((c) => ({ ...c, lutPath: path }));
      setServerMissingPaths((prev) => {
        if (!prev.has(path)) return prev;
        const next = new Set(prev);
        next.delete(path);
        return next;
      });
      if (!opts?.silent) notify(`LUT cargado: ${fileBaseName(path)}`);
      return { status: "imported", duration: 0 };
    }
    if (ext === ".json") {
      const raw = await api.openStudioProjectPath(path);
      if (dirtyRef.current && projectRef.current.clips.length > 0) {
        setPendingDropProject({ raw, path });
      } else {
        await loadProjectJsonString(raw, path);
      }
      return { status: "imported", duration: 0 };
    }
    if (ext === ".srt") {
      const targetSubTrackId = resolveSubtitleTrackId(projectRef.current);
      if (projectRef.current.tracks.find((t) => t.id === targetSubTrackId)?.locked) {
        notify("La pista de subtítulos seleccionada está bloqueada.", "error");
        return { status: "skipped", duration: 0 };
      }
      if (projectRef.current.clips.some((x) => x.kind === "subtitle" && x.trackId === targetSubTrackId)) {
        setPendingSrt({ path, trackId: targetSubTrackId });
        return { status: "skipped", duration: 0 };
      }
      const cues = await api.importSrtFile(path);
      if (cues.length === 0) {
        notify("El archivo .SRT no contiene subtítulos válidos.", "error");
        return { status: "error", duration: 0 };
      }
      let nextProj: StudioProject | null = null;
      commitFn((c) => {
        const ensured = ensureTrackForKind(c, "subtitle");
        const trackId = ensured.tracks.some((t) => t.id === targetSubTrackId) ? targetSubTrackId : ensured.trackId;
        const locked = new Set(ensured.tracks.filter((t) => t.locked).map((t) => t.id));
        if (locked.has(trackId)) return c;
        nextProj = {
          ...c,
          tracks: ensured.tracks,
          clips: [
            ...c.clips.filter((x) => !(x.kind === "subtitle" && x.trackId === trackId)),
            ...cuesToSubtitleClips(cues, trackId),
          ],
        };
        return nextProj;
      });
      if (nextProj) pruneSelectionFor(nextProj);
      if (!opts?.silent) notify(`${cues.length} línea(s) importadas.`);
      return { status: "imported", duration: 0 };
    }

    const inferred: "video" | "overlay" | "image" | "audio" = opts?.forcedKind
      ?? ([".png", ".jpg", ".jpeg", ".webp", ".bmp"].includes(ext)
        ? "image"
        : [".mp3", ".wav", ".m4a", ".aac", ".ogg", ".flac"].includes(ext)
          ? "audio"
          : "video");

    const curNow = projectRef.current;
    const requestedTrack = opts?.targetTrackId ? curNow.tracks.find((t) => t.id === opts.targetTrackId) : undefined;
    const compatKind = inferred === "overlay" ? "video" : inferred;
    const resolvedTrackId = requestedTrack && isClipCompatibleWithTrack(compatKind, requestedTrack.kind)
      ? requestedTrack.id
      : resolveTrackId(curNow, inferred);

    if (curNow.tracks.find((t) => t.id === resolvedTrackId)?.locked) {
      notify("Desbloquea la pista destino antes de añadir clips.", "error");
      return { status: "skipped", duration: 0 };
    }

    if (inferred === "image") {
      const imgInfo = await api.probeVideoInfo(path).catch(() => null);
      const dur = 4;
      const isV1 = resolvedTrackId === "v1";
      let createdId = "";
      const imgFp = {
        originalName: opts?.fingerprintMeta?.originalName || fileBaseName(path),
        sizeBytes: opts?.fingerprintMeta?.sizeBytes || imgInfo?.sizeBytes || undefined,
        width: imgInfo?.width || undefined,
        height: imgInfo?.height || undefined,
      };
      commitFn((cur) => {
        const ensured = cur.tracks.some((t) => t.id === resolvedTrackId)
          ? { tracks: cur.tracks, trackId: resolvedTrackId }
          : ensureTrackForKind(cur, inferred);
        const rawStart = opts?.timelineStart ?? getPlayhead();
        const start = isV1 ? findFreeStartOnTrack(rawStart, dur, "v1", cur.clips, new Set()) : Math.max(0, Number(rawStart.toFixed(2)));
        const clip: StudioClip = {
          id: makeClipId("img"), trackId: ensured.trackId, kind: "image",
          name: fileBaseName(path), src: path, text: "",
          timelineStart: start, duration: dur,
          sourceStart: 0, sourceDuration: 0, sourceWidth: imgInfo?.width || undefined, sourceHeight: imgInfo?.height || undefined,
          speed: 1, volume: 1, muted: false, hasEmbeddedAudio: false,
          scale: isV1 ? 1 : 0.45, posX: opts?.posX ?? 50, posY: opts?.posY ?? 50, opacity: 1, color: "#FFFFFF", fontSize: 32, words: [],
          ...DEFAULT_CLIP_FX,
          fingerprint: imgFp,
        };
        createdId = clip.id;
        return {
          ...cur,
          tracks: ensured.tracks,
          mediaBin: mergeMediaAsset(cur.mediaBin, {
            src: path,
            name: clip.name,
            kind: "image",
            duration: dur,
            width: imgInfo?.width || undefined,
            height: imgInfo?.height || undefined,
            fingerprint: imgFp,
          }),
          clips: [...cur.clips, clip],
        };
      });
      if (createdId) selectSingleClip(createdId);
      if (opts?.fingerprintMeta?.deduplicated && !opts?.silent) {
        notify("Archivo reutilizado desde tu sesión sin crear duplicados.", "info");
      }
      return { status: "imported", duration: dur };
    }

    const info = await api.probeVideoInfo(path);
    const safeDur = Math.max(0.5, Number((info.durationSeconds > 0.1 ? info.durationSeconds : 5).toFixed(2)));
    const mediaFp = {
      originalName: opts?.fingerprintMeta?.originalName || info.name,
      sizeBytes: opts?.fingerprintMeta?.sizeBytes || info.sizeBytes || undefined,
      durationSec: safeDur,
      width: info.width || undefined,
      height: info.height || undefined,
    };
    const isV1 = resolvedTrackId === "v1" && inferred !== "audio";
    let createdVideoId = "";
    commitFn((cur) => {
      const ensured = cur.tracks.some((t) => t.id === resolvedTrackId)
        ? { tracks: cur.tracks, trackId: resolvedTrackId }
        : ensureTrackForKind(cur, inferred);
      const v1End = cur.clips.filter((c) => c.trackId === "v1").reduce((m, c) => Math.max(m, c.timelineStart + c.duration), 0);
      const rawStart = opts?.timelineStart !== undefined ? opts.timelineStart : isV1 ? v1End : getPlayhead();
      const start = isV1 ? findFreeStartOnTrack(rawStart, safeDur, "v1", cur.clips, new Set()) : Math.max(0, Number(rawStart.toFixed(2)));
      const clip: StudioClip = {
        id: makeClipId(inferred), trackId: ensured.trackId, kind: inferred === "audio" ? "audio" : "video", name: info.name, src: info.path,
        text: "", timelineStart: start,
        duration: safeDur, sourceStart: 0,
        sourceDuration: safeDur, sourceWidth: info.width || undefined, sourceHeight: info.height || undefined,
        sourceFps: info.fps || undefined,
        sourceVideoBitrateKbps: info.videoBitrateKbps ?? undefined,
        sourceAudioBitrateKbps: info.audioBitrateKbps ?? undefined,
        sourceSampleRate: info.audioSampleRate ?? undefined,
        sourceChannels: info.audioChannels ?? undefined,
        sourceVideoCodec: info.videoCodec ?? undefined,
        sourceAudioCodec: info.audioCodec ?? undefined,
        sourcePixFmt: info.pixFmt ?? undefined,
        sourceColorSpace: info.colorSpace ?? undefined,
        sourceColorPrimaries: info.colorPrimaries ?? undefined,
        sourceColorTransfer: info.colorTransfer ?? undefined,
        sourceColorRange: info.colorRange ?? undefined,
        speed: 1, volume: inferred === "audio" ? 0.5 : 1,
        muted: false, hasEmbeddedAudio: inferred !== "audio" && info.hasAudio,
        scale: isV1 ? 1 : 0.45, posX: opts?.posX ?? (isV1 ? 50 : 72), posY: opts?.posY ?? (isV1 ? 50 : 72), opacity: 1, color: "#FFFFFF", fontSize: 32, words: [],
        ...DEFAULT_CLIP_FX,
        fingerprint: mediaFp,
      };
      createdVideoId = clip.id;
      const firstVideo = cur.clips.length === 0 && isV1 && info.width > 0 && info.height > 0;
      const srcIs10Bit = Boolean(info.pixFmt && (info.pixFmt.includes("10le") || info.pixFmt.includes("10be") || info.pixFmt.includes("p010")));
      const matchedAudioKbps: 128 | 192 | 256 | 320 =
        (info.audioBitrateKbps ?? 0) >= 280 ? 320
        : (info.audioBitrateKbps ?? 0) >= 220 ? 256
        : (info.audioBitrateKbps ?? 0) >= 160 ? 192
        : 256;
      return {
        ...cur,
        tracks: ensured.tracks,
        aspect: firstVideo ? "original" : cur.aspect,
        resolution: firstVideo ? "original" : cur.resolution,
        fps: firstVideo ? Number(Math.min(120, Math.max(12, info.fps || 30)).toFixed(3)) : cur.fps,
        fpsMode: firstVideo ? "original" : cur.fpsMode,
        quality: firstVideo ? "original" : cur.quality,
        exportOptions: firstVideo
          ? {
              ...(cur.exportOptions ?? {
                codec: "h264", container: "mp4", bitDepth: 8, audioCodec: "aac",
                audioBitrateKbps: 256, audioSampleRate: null, videoBitrateKbps: null,
                upscaleSharpen: true, includeChapters: true, matchSourceColor: true,
                outputDir: null, fileStem: null, gifFps: 15, gifWidth: 540, gifQuality: "high",
                audioExportBitrateKbps: 256,
              }),
              bitDepth: srcIs10Bit ? 10 : 8,
              audioBitrateKbps: matchedAudioKbps,
              audioExportBitrateKbps: matchedAudioKbps,
              audioSampleRate:
                info.audioSampleRate === 44100 || info.audioSampleRate === 48000 || info.audioSampleRate === 96000
                  ? info.audioSampleRate
                  : null,
            }
          : cur.exportOptions,
        mediaBin: mergeMediaAsset(cur.mediaBin, {
          src: info.path,
          name: info.name,
          kind: inferred === "audio" ? "audio" : "video",
          duration: safeDur,
          width: info.width || undefined,
          height: info.height || undefined,
          fps: info.fps || undefined,
          videoBitrateKbps: info.videoBitrateKbps ?? undefined,
          audioBitrateKbps: info.audioBitrateKbps ?? undefined,
          sampleRate: info.audioSampleRate ?? undefined,
          channels: info.audioChannels ?? undefined,
          videoCodec: info.videoCodec ?? undefined,
          audioCodec: info.audioCodec ?? undefined,
          pixFmt: info.pixFmt ?? undefined,
          colorSpace: info.colorSpace ?? undefined,
          colorPrimaries: info.colorPrimaries ?? undefined,
          colorTransfer: info.colorTransfer ?? undefined,
          colorRange: info.colorRange ?? undefined,
          hasAudio: inferred !== "audio" && info.hasAudio,
          fingerprint: mediaFp,
        }),
        clips: [...cur.clips, clip],
      };
    });
    if (createdVideoId) selectSingleClip(createdVideoId);
    if (opts?.fingerprintMeta?.deduplicated && !opts?.silent) {
      notify("Archivo reutilizado desde tu sesión sin crear duplicados.", "info");
    }
    return { status: "imported", duration: safeDur };
  }, [activeTrackId, commitFn, dirty, ensureTrackForKind, loadProjectJsonString, notify, resolveSubtitleTrackId, selectSingleClip]);

  const handleInternalDrop = useCallback((payload: StudioDragPayload, target: StudioDropTarget) => {
    const cur = projectRef.current;
    if (payload.type === "filter-preset" && target.zone === "preview-canvas") {
      commitFn((c) => ({ ...c, filterPreset: payload.id }));
      notify(`Filtro aplicado: ${payload.label}`);
      return;
    }
    if (payload.type === "subtitle-style" && (target.zone === "preview-canvas" || target.trackKind === "subtitle")) {
      commitFn((c) => ({ ...c, subtitleStyle: { ...c.subtitleStyle, ...payload.style } }));
      notify(`Estilo de subtítulos: ${payload.label}`);
      return;
    }
    if (payload.type === "text-template") {
      if (target.zone === "preview-canvas") {
        const { posX, posY } = computePosPctFromClient(target.clientX, target.clientY, target.rect);
        const tTrack = resolveTrackId(cur, "text");
        if (cur.tracks.find((t) => t.id === tTrack)?.locked) return notify("Pista de texto bloqueada.", "error");
        const clip: StudioClip = {
          id: makeClipId("txt"), trackId: tTrack, kind: "text", name: payload.name, src: "",
          text: payload.text, timelineStart: Number(getPlayhead().toFixed(2)), duration: payload.duration ?? 3,
          sourceStart: 0, sourceDuration: 0, speed: 1, volume: 1, muted: false, hasEmbeddedAudio: false,
          scale: 1, posX, posY, opacity: 1, color: payload.color, fontSize: payload.fontSize,
          fontWeight: payload.fontWeight ?? 700,
          textAlign: payload.textAlign ?? "center",
          bgColor: payload.bgColor ?? "#000000",
          bgOpacity: payload.bgOpacity ?? 0.65,
          words: [],
          ...DEFAULT_CLIP_FX,
          fadeIn: payload.fadeIn ?? 0,
          fadeOut: payload.fadeOut ?? 0,
        };
        commitFn((c) => ({ ...c, clips: [...c.clips, clip] }));
        selectSingleClip(clip.id);
        return;
      }
      if (target.zone === "timeline-lane" && target.trackKind === "text" && !target.trackLocked && target.trackId) {
        const pxEl = document.querySelector<HTMLElement>("[data-px-per-sec]");
        const pxPerSec = Number(pxEl?.dataset.pxPerSec) || 64;
        const start = computeDropTimeFromClientX(target.clientX, target.rect.left, pxPerSec);
        const clip: StudioClip = {
          id: makeClipId("txt"), trackId: target.trackId, kind: "text", name: payload.name, src: "",
          text: payload.text, timelineStart: start, duration: payload.duration ?? 3,
          sourceStart: 0, sourceDuration: 0, speed: 1, volume: 1, muted: false, hasEmbeddedAudio: false,
          scale: 1, posX: payload.posX ?? 50, posY: payload.posY, opacity: 1, color: payload.color, fontSize: payload.fontSize,
          fontWeight: payload.fontWeight ?? 700,
          textAlign: payload.textAlign ?? "center",
          bgColor: payload.bgColor ?? "#000000",
          bgOpacity: payload.bgOpacity ?? 0.65,
          words: [],
          ...DEFAULT_CLIP_FX,
          fadeIn: payload.fadeIn ?? 0,
          fadeOut: payload.fadeOut ?? 0,
        };
        commitFn((c) => ({ ...c, clips: [...c.clips, clip] }));
        selectSingleClip(clip.id);
        return;
      }
      return;
    }

    if (payload.type === "media-asset") {
      if (target.zone === "timeline-lane" && target.trackId) {
        if (target.trackLocked) return notify("La pista está bloqueada.", "error");
        if (!isPayloadCompatibleWithTrack(payload, target.trackKind)) {
          return notify("Tipo de medio incompatible con esa pista.", "error");
        }
        if (target.altKey && target.clipId && target.clipKind === payload.kind) {
          const binAsset = cur.mediaBin?.find((a) => a.src === payload.src);
          commitFn((c) => ({
            ...c,
            clips: c.clips.map((cl) => {
              if (cl.id !== target.clipId) return cl;
              const isMedia = payload.kind === "video" || payload.kind === "audio";
              const newSrcDur = isMedia ? (payload.duration ?? binAsset?.duration ?? 0) : 0;
              const clampedDur = isMedia && newSrcDur > 0 ? Math.max(0.25, Math.min(cl.duration, newSrcDur / (cl.speed || 1))) : cl.duration;
              const nextDur = Number(clampedDur.toFixed(3));
              const maxFade = Number((nextDur * 0.48).toFixed(2));
              return {
                ...cl,
                src: payload.src,
                name: payload.name,
                duration: nextDur,
                fadeIn: Math.min(cl.fadeIn, maxFade),
                fadeOut: Math.min(cl.fadeOut, maxFade),
                sourceStart: 0,
                sourceDuration: newSrcDur,
                sourceWidth: payload.width ?? binAsset?.width ?? cl.sourceWidth,
                sourceHeight: payload.height ?? binAsset?.height ?? cl.sourceHeight,
                sourceFps: binAsset?.fps,
                sourceVideoBitrateKbps: binAsset?.videoBitrateKbps,
                sourceAudioBitrateKbps: binAsset?.audioBitrateKbps,
                sourceSampleRate: binAsset?.sampleRate,
                sourceChannels: binAsset?.channels,
                sourceVideoCodec: binAsset?.videoCodec,
                sourceAudioCodec: binAsset?.audioCodec,
                sourcePixFmt: binAsset?.pixFmt,
                sourceColorSpace: binAsset?.colorSpace,
                sourceColorPrimaries: binAsset?.colorPrimaries,
                sourceColorTransfer: binAsset?.colorTransfer,
                sourceColorRange: binAsset?.colorRange,
                hasEmbeddedAudio: payload.kind === "video" ? Boolean(payload.hasAudio ?? binAsset?.hasAudio) : false,
                reversed: false,
                cropX: 0,
                cropY: 0,
                cropW: 1,
                cropH: 1,
                bgMaskPath: null,
                bgMaskSourceStart: null,
                beats: undefined,
                keyframes: undefined,
              };
            }),
          }));
          notify(`Clip reemplazado por ${payload.name}`);
          return;
        }
        const pxEl = document.querySelector<HTMLElement>("[data-px-per-sec]");
        const pxPerSec = Number(pxEl?.dataset.pxPerSec) || 64;
        const rawStart = computeDropTimeFromClientX(target.clientX, target.rect.left, pxPerSec);
        const dur = Math.max(0.5, payload.duration || (payload.kind === "image" ? 4 : 5));
        const isV1 = target.trackId === "v1";
        let createdLaneId = "";
        commitFn((c) => {
          const binAsset = c.mediaBin?.find((a) => a.src === payload.src);
          const start = isV1 ? findFreeStartOnTrack(rawStart, dur, "v1", c.clips, new Set()) : rawStart;
          const clip: StudioClip = {
            id: makeClipId(payload.kind), trackId: target.trackId!, kind: payload.kind, name: payload.name, src: payload.src,
            text: "", timelineStart: start, duration: dur, sourceStart: 0,
            sourceDuration: payload.kind === "image" ? 0 : dur,
            sourceWidth: payload.width ?? binAsset?.width, sourceHeight: payload.height ?? binAsset?.height,
            sourceFps: binAsset?.fps,
            sourceVideoBitrateKbps: binAsset?.videoBitrateKbps,
            sourceAudioBitrateKbps: binAsset?.audioBitrateKbps,
            sourceSampleRate: binAsset?.sampleRate,
            sourceChannels: binAsset?.channels,
            sourceVideoCodec: binAsset?.videoCodec,
            sourceAudioCodec: binAsset?.audioCodec,
            sourcePixFmt: binAsset?.pixFmt,
            sourceColorSpace: binAsset?.colorSpace,
            sourceColorPrimaries: binAsset?.colorPrimaries,
            sourceColorTransfer: binAsset?.colorTransfer,
            sourceColorRange: binAsset?.colorRange,
            speed: 1, volume: payload.kind === "audio" ? 0.5 : 1,
            muted: false, hasEmbeddedAudio: payload.kind === "video" && Boolean(payload.hasAudio ?? binAsset?.hasAudio),
            scale: isV1 ? 1 : 0.45, posX: 50, posY: 50, opacity: 1, color: "#FFFFFF", fontSize: 32, words: [],
            ...DEFAULT_CLIP_FX,
          };
          createdLaneId = clip.id;
          return { ...c, clips: [...c.clips, clip] };
        });
        if (createdLaneId) selectSingleClip(createdLaneId);
        return;
      }
      if (target.zone === "preview-canvas") {
        const { posX, posY } = computePosPctFromClient(target.clientX, target.clientY, target.rect);
        const hasBase = cur.clips.some((c) => c.trackId === "v1");
        const isAudio = payload.kind === "audio";
        const trackId = isAudio ? resolveTrackId(cur, "audio") : hasBase ? resolveTrackId(cur, "overlay") : "v1";
        if (cur.tracks.find((t) => t.id === trackId)?.locked) return notify("La pista destino está bloqueada.", "error");
        const dur = Math.max(0.5, payload.duration || (payload.kind === "image" ? 4 : 5));
        const isV1 = trackId === "v1";
        let createdCanvasId = "";
        commitFn((c) => {
          const binAsset = c.mediaBin?.find((a) => a.src === payload.src);
          const ensured = c.tracks.some((t) => t.id === trackId)
            ? { tracks: c.tracks, trackId }
            : ensureTrackForKind(c, isAudio ? "audio" : hasBase ? "overlay" : "video");
          const clip: StudioClip = {
            id: makeClipId(payload.kind), trackId: ensured.trackId, kind: payload.kind, name: payload.name, src: payload.src,
            text: "", timelineStart: Number(getPlayhead().toFixed(2)), duration: dur, sourceStart: 0,
            sourceDuration: payload.kind === "image" ? 0 : dur,
            sourceWidth: payload.width ?? binAsset?.width, sourceHeight: payload.height ?? binAsset?.height,
            sourceFps: binAsset?.fps,
            sourceVideoBitrateKbps: binAsset?.videoBitrateKbps,
            sourceAudioBitrateKbps: binAsset?.audioBitrateKbps,
            sourceSampleRate: binAsset?.sampleRate,
            sourceChannels: binAsset?.channels,
            sourceVideoCodec: binAsset?.videoCodec,
            sourceAudioCodec: binAsset?.audioCodec,
            sourcePixFmt: binAsset?.pixFmt,
            sourceColorSpace: binAsset?.colorSpace,
            sourceColorPrimaries: binAsset?.colorPrimaries,
            sourceColorTransfer: binAsset?.colorTransfer,
            sourceColorRange: binAsset?.colorRange,
            speed: 1, volume: isAudio ? 0.5 : 1,
            muted: false, hasEmbeddedAudio: payload.kind === "video" && Boolean(payload.hasAudio ?? binAsset?.hasAudio),
            scale: isV1 ? 1 : 0.45, posX: isV1 ? 50 : posX, posY: isV1 ? 50 : posY,
            opacity: 1, color: "#FFFFFF", fontSize: 32, words: [],
            ...DEFAULT_CLIP_FX,
          };
          createdCanvasId = clip.id;
          return { ...c, tracks: ensured.tracks, clips: [...c.clips, clip] };
        });
        if (createdCanvasId) selectSingleClip(createdCanvasId);
      }
    }
  }, [activeTrackId, commitFn, ensureTrackForKind, notify, selectSingleClip]);

  const { activeDrag, beginDrag } = useStudioDrag(handleInternalDrop);

  const internalDropIndicator = useMemo<TimelineDropIndicator | null>(() => {
    if (!activeDrag?.target || activeDrag.target.zone !== "timeline-lane" || !activeDrag.target.trackId) return null;
    const t = activeDrag.target;
    const pxEl = document.querySelector<HTMLElement>("[data-px-per-sec]");
    const pxPerSec = Number(pxEl?.dataset.pxPerSec) || 64;
    const valid = !t.trackLocked && isPayloadCompatibleWithTrack(activeDrag.payload, t.trackKind);
    const timeSec = computeDropTimeFromClientX(t.clientX, t.rect.left, pxPerSec);
    const canReplace =
      t.altKey &&
      Boolean(t.clipId) &&
      activeDrag.payload.type === "media-asset" &&
      t.clipKind === activeDrag.payload.kind;
    return {
      trackId: t.trackId!,
      timeSec,
      valid,
      label: t.trackLocked ? "Bloqueada" : !valid ? "Incompatible" : canReplace ? "Reemplazar" : formatTimecode(timeSec),
    };
  }, [activeDrag]);

  const addTextPreset = useCallback((preset: GraphicTextPreset) => {
    const cur = projectRef.current;
    const targetTrack = resolveTrackId(cur, "text");
    if (cur.tracks.find((t) => t.id === targetTrack)?.locked) {
      return notify("Desbloquea la pista de texto antes de añadir títulos.", "error");
    }
    const dur = preset.duration ?? 3;
    const projDur = getProjectDuration(cur.clips);
    const startAt =
      preset.placeAt === "start" ? 0
        : preset.placeAt === "end" ? Math.max(0, Number((projDur - dur).toFixed(2)))
          : Number(getPlayhead().toFixed(2));
    const clip: StudioClip = {
      id: makeClipId("txt"),
      trackId: targetTrack,
      kind: "text",
      name: preset.name,
      src: "",
      text: preset.text,
      timelineStart: startAt,
      duration: dur,
      sourceStart: 0,
      sourceDuration: 0,
      speed: 1,
      volume: 1,
      muted: false,
      hasEmbeddedAudio: false,
      scale: 1,
      posX: preset.posX ?? 50,
      posY: preset.posY,
      opacity: 1,
      color: preset.color,
      fontSize: preset.fontSize,
      fontWeight: preset.fontWeight ?? 700,
      textAlign: preset.textAlign ?? "center",
      bgColor: preset.bgColor ?? "#000000",
      bgOpacity: preset.bgOpacity ?? 0.65,
      words: [],
      ...DEFAULT_CLIP_FX,
      fadeIn: preset.fadeIn ?? 0,
      fadeOut: preset.fadeOut ?? 0,
    };
    commitFn((c) => ({ ...c, clips: [...c.clips, clip] }));
    selectSingleClip(clip.id);
    if (preset.placeAt === "start" || preset.placeAt === "end") setPlayhead(startAt);
  }, [activeTrackId, commitFn, notify, selectSingleClip]);

  const addSticker = useCallback((emoji: string, label: string) => {
    const cur = projectRef.current;
    const targetTrack = resolveTrackId(cur, "text");
    if (cur.tracks.find((t) => t.id === targetTrack)?.locked) {
      return notify("Desbloquea la pista de texto antes de añadir stickers.", "error");
    }
    const clip: StudioClip = {
      id: makeClipId("txt"),
      trackId: targetTrack,
      kind: "text",
      name: `Sticker · ${label}`,
      src: "",
      text: emoji,
      timelineStart: Number(getPlayhead().toFixed(2)),
      duration: 2.5,
      sourceStart: 0,
      sourceDuration: 0,
      speed: 1,
      volume: 1,
      muted: false,
      hasEmbeddedAudio: false,
      scale: 1,
      posX: 50,
      posY: 42,
      opacity: 1,
      color: "#FFFFFF",
      fontSize: 64,
      bgColor: "#000000",
      bgOpacity: 0,
      words: [],
      ...DEFAULT_CLIP_FX,
      fadeIn: 0.15,
      fadeOut: 0.2,
    };
    commitFn((c) => ({ ...c, clips: [...c.clips, clip] }));
    selectSingleClip(clip.id);
  }, [activeTrackId, commitFn, notify, selectSingleClip]);

  const pickWatermark = useCallback(async () => {
    try {
      const file = await pickLocalMediaFile("image");
      if (!file) return;
      const uploaded = await uploadFileToServer(file);
      const path = uploaded.path;
      cacheLocalFileAsync(path, file, {
        originalName: uploaded.originalName || file.name,
        kind: "image",
        mimeType: file.type,
        sizeBytes: uploaded.sizeBytes || file.size,
      });
      const cur = projectRef.current.watermark;
      const wm: StudioWatermark = {
        path,
        corner: cur?.corner ?? "tr",
        sizePct: cur?.sizePct ?? 12,
        opacity: cur?.opacity ?? 0.85,
        marginPct: cur?.marginPct ?? 3.5,
        enabled: true,
      };
      commitFn((c) => ({ ...c, watermark: wm }));
      void verifyMediaPaths({ ...projectRef.current, watermark: wm });
      notify(`Logo fijado: ${fileBaseName(path)}`);
    } catch (e) {
      notify(String(e), "error");
    }
  }, [cacheLocalFileAsync, commitFn, verifyMediaPaths, notify]);

  const updateWatermark = useCallback((patch: Partial<StudioWatermark> | null) => {
    commitFn(
      (c) => {
        if (patch === null) return { ...c, watermark: null };
        if (!c.watermark) return c;
        return { ...c, watermark: { ...c.watermark, ...patch } };
      },
      patch === null ? undefined : `wm-${Object.keys(patch).sort().join(",")}`
    );
  }, [commitFn]);

  const toggleClipMute = useCallback((clipId: string) => {
    const cur = projectRef.current;
    const selIds = getEffectiveSelectedIds(cur);
    const targetIds = selIds.has(clipId) && selIds.size > 1 ? selIds : new Set([clipId]);
    const primary = cur.clips.find((x) => x.id === clipId);
    const nextMuted = primary ? !primary.muted : true;
    const locked = new Set(cur.tracks.filter((t) => t.locked).map((t) => t.id));
    commitFn((c) => ({
      ...c,
      clips: c.clips.map((x) => (targetIds.has(x.id) && !locked.has(x.trackId) ? { ...x, muted: nextMuted } : x)),
    }));
  }, [commitFn, getEffectiveSelectedIds]);

  useEffect(() => {
    const preventNav = (e: DragEvent) => e.preventDefault();
    window.addEventListener("dragover", preventNav);
    window.addEventListener("drop", preventNav);
    return () => {
      window.removeEventListener("dragover", preventNav);
      window.removeEventListener("drop", preventNav);
    };
  }, []);

  useEffect(() => {
    const drainQueue = async () => {
      try {
        const raw = localStorage.getItem("aura-studio-import-queue-v1");
        if (!raw) return;
        const paths = JSON.parse(raw) as unknown;
        localStorage.removeItem("aura-studio-import-queue-v1");
        if (!Array.isArray(paths) || paths.length === 0) return;
        for (const p of paths) {
          if (typeof p === "string" && p.trim()) {
            await importMediaPath(p, { silent: paths.length > 1 });
          }
        }
        notify(paths.length > 1 ? `${paths.length} grabaciones importadas.` : "Grabación importada desde Dory.");
      } catch (e) {
        notify(String(e), "error");
      }
    };
    void drainQueue();
    const onFocus = () => void drainQueue();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [importMediaPath, notify]);

  useEffect(() => {
    const SUPPORTED = new Set([".mp4", ".mov", ".mkv", ".webm", ".avi", ".m4v", ".png", ".jpg", ".jpeg", ".webp", ".bmp", ".mp3", ".wav", ".m4a", ".aac", ".ogg", ".flac", ".srt", ".cube", ".json"]);
    const unlistenPromise = win.onDragDropEvent(async (ev) => {
      if (ev.payload.type === "leave") {
        setDragOver(false);
        setExtDropZone(null);
        setExtDropInd(null);
        return;
      }
      const dpr = window.devicePixelRatio || 1;
      const cx = (ev.payload.position?.x ?? 0) / dpr;
      const cy = (ev.payload.position?.y ?? 0) / dpr;
      const target = resolveDropTarget(cx, cy, false);

      if (ev.payload.type === "over" || ev.payload.type === "enter") {
        setDragOver(target?.zone === "preview-canvas" || target?.zone === "preview-stage" || !target);
        setExtDropZone(target?.zone ?? null);
        if (target?.zone === "timeline-lane" && target.trackId) {
          const pxEl = document.querySelector<HTMLElement>("[data-px-per-sec]");
          const pxPerSec = Number(pxEl?.dataset.pxPerSec) || 64;
          const timeSec = computeDropTimeFromClientX(cx, target.rect.left, pxPerSec);
          setExtDropInd({
            trackId: target.trackId,
            timeSec,
            valid: !target.trackLocked,
            label: target.trackLocked ? "Bloqueada" : formatTimecode(timeSec),
          });
        } else {
          setExtDropInd(null);
        }
        return;
      }

      if (ev.payload.type === "drop") {
        setDragOver(false);
        setExtDropZone(null);
        setExtDropInd(null);
        const paths = (ev.payload.paths ?? []).filter((p) => SUPPORTED.has(p.slice(p.lastIndexOf(".")).toLowerCase()));
        if (paths.length === 0) return notify("Formato de archivo no soportado.", "error");

        const pxEl = document.querySelector<HTMLElement>("[data-px-per-sec]");
        const pxPerSec = Number(pxEl?.dataset.pxPerSec) || 64;
        const dropOnLane = target?.zone === "timeline-lane" && target.trackId;
        const dropOnCanvas = target?.zone === "preview-canvas";
        let cursorTime = dropOnLane ? computeDropTimeFromClientX(cx, target.rect.left, pxPerSec) : undefined;
        const canvasPos = dropOnCanvas ? computePosPctFromClient(cx, cy, target.rect) : undefined;
        let okCount = 0;
        let errCount = 0;

        for (const p of paths) {
          try {
            const hasBase = projectRef.current.clips.some((c) => c.trackId === "v1");
            const ext = p.slice(p.lastIndexOf(".")).toLowerCase();
            const isVid = [".mp4", ".mov", ".mkv", ".webm", ".avi", ".m4v"].includes(ext);
            const forcedKind = dropOnCanvas && isVid && hasBase ? "overlay" : undefined;
            const res = await importMediaPath(p, {
              forcedKind,
              targetTrackId: dropOnLane ? target.trackId : undefined,
              timelineStart: cursorTime,
              posX: canvasPos?.posX,
              posY: canvasPos?.posY,
              silent: paths.length > 1,
            });
            if (res.status === "imported") {
              okCount += 1;
              if (cursorTime !== undefined && res.duration > 0) cursorTime = Number((cursorTime + res.duration).toFixed(2));
            } else {
              errCount += 1;
            }
          } catch (e) {
            errCount += 1;
            notify(String(e), "error");
          }
        }
        if (okCount > 0 && paths.length > 1) {
          notify(errCount > 0 ? `${okCount} importado(s), ${errCount} omitido(s).` : `${okCount} archivo(s) importado(s).`);
        } else if (okCount === 1 && errCount === 0 && paths.length === 1) {
          const ext = paths[0].slice(paths[0].lastIndexOf(".")).toLowerCase();
          if (ext !== ".cube" && ext !== ".json" && ext !== ".srt") {
            notify(`Importado: ${fileBaseName(paths[0])}`);
          }
        }
      }
    });
    return () => { void unlistenPromise.then((fn) => fn()); };
  }, [win, importMediaPath, notify]);

  const fitAudioToVideo = useCallback((clipId: string) => {
    const cur = projectRef.current;
    const clip = cur.clips.find((c) => c.id === clipId && c.kind === "audio");
    if (!clip) return;
    if (cur.tracks.find((t) => t.id === clip.trackId)?.locked) {
      return notify("Desbloquea la pista de audio primero.", "error");
    }
    const hidden = new Set(cur.tracks.filter((t) => t.hidden).map((t) => t.id));
    const visualEnd = cur.clips
      .filter((c) => (c.kind === "video" || c.kind === "image") && !hidden.has(c.trackId))
      .reduce((m, c) => Math.max(m, c.timelineStart + c.duration), 0);
    if (visualEnd <= clip.timelineStart + 0.5) {
      return notify("Añade un video o imagen más allá del inicio de este audio.", "info");
    }
    const maxAllowedDur = Math.max(0.5, Number((visualEnd - clip.timelineStart).toFixed(2)));
    const nextDur = Math.min(clip.duration, maxAllowedDur);
    const nextFadeOut = Number(Math.min(2.0, nextDur * 0.45).toFixed(2));
    commitFn((c) => ({
      ...c,
      autoDucking: true,
      clips: c.clips.map((x) =>
        x.id === clipId
          ? {
              ...x,
              duration: nextDur,
              fadeOut: Math.max(x.fadeOut, nextFadeOut),
              fadeIn: Math.min(x.fadeIn, Number((nextDur * 0.48).toFixed(2))),
              keyframes: scaleKeyframesForDuration(x.keyframes, x.duration, nextDur),
            }
          : x
      ),
    }));
    notify(`Audio ajustado al video (${nextDur.toFixed(1)} s) con salida suave y ducking activo.`);
  }, [commitFn, notify]);

  const applyDramaticZoom = useCallback(() => {
    const cur = projectRef.current;
    const sel = cur.clips.find((c) => c.id === selectedClipId);
    if (!sel || (sel.kind !== "video" && sel.kind !== "image")) {
      return notify("Selecciona un clip de video o imagen primero.", "info");
    }
    if (cur.tracks.find((t) => t.id === sel.trackId)?.locked) {
      return notify("Desbloquea la pista primero.", "error");
    }
    const ph = getPlayhead();
    const local = ph >= sel.timelineStart && ph < sel.timelineStart + sel.duration
      ? ph - sel.timelineStart
      : sel.duration * 0.5;
    const base = Math.max(0.15, sel.scale || 1);
    const peak = Number(Math.min(3.5, base * 1.28).toFixed(2));
    const t0 = Math.max(0, Number(local.toFixed(2)));
    const t1 = Math.min(sel.duration, Number((t0 + 0.22).toFixed(2)));
    const t2 = Math.min(sel.duration, Number((t1 + 0.85).toFixed(2)));
    let nextKfs = sel.keyframes;
    nextKfs = upsertKeyframe(nextKfs, { time: t0, prop: "scale", value: base, easing: "ease-out" });
    nextKfs = upsertKeyframe(nextKfs, { time: t1, prop: "scale", value: peak, easing: "ease-out" });
    if (t2 > t1 + 0.1) {
      nextKfs = upsertKeyframe(nextKfs, { time: t2, prop: "scale", value: base, easing: "ease-in-out" });
    }
    commitFn((c) => ({
      ...c,
      clips: c.clips.map((x) => (x.id === sel.id ? { ...x, keyframes: nextKfs } : x)),
    }));
    notify("Zoom dramático aplicado en el cabezal (Ctrl+Z para deshacer).");
  }, [selectedClipId, commitFn, notify]);

  const detachAudio = () => {
    const cur = projectRef.current;
    const clip = cur.clips.find((c) => c.id === selectedClipId);
    if (!clip || clip.kind !== "video" || !clip.hasEmbeddedAudio) return;
    if (lockedTrackIds.has(clip.trackId)) return notify("La pista está bloqueada.", "error");
    let blocked = false;
    let detached = false;
    commitFn((c) => {
      const { tracks, trackId } = ensureTrackForKind(c, "audio");
      if (tracks.find((t) => t.id === trackId)?.locked) {
        blocked = true;
        return c;
      }
      const audioClip: StudioClip = {
        ...clip,
        ...DEFAULT_CLIP_FX,
        id: makeClipId("aud"),
        trackId,
        kind: "audio",
        name: `Audio · ${clip.name}`,
        hasEmbeddedAudio: false,
        isVoice: false,
        scale: 1,
        posX: 50,
        posY: 50,
        opacity: 1,
        fadeIn: clip.fadeIn,
        fadeOut: clip.fadeOut,
        voiceEq: clip.voiceEq,
        voiceEffect: clip.voiceEffect,
        bgMaskPath: null,
        bgMaskSourceStart: null,
        bgMaskSourceDuration: null,
        colorAdjust: null,
        stabilize: false,
        linkedClipId: clip.id,
      };
      detached = true;
      return {
        ...c,
        tracks,
        clips: [...c.clips.map((x) => (x.id === clip.id ? { ...x, hasEmbeddedAudio: false, muted: true, linkedClipId: audioClip.id } : x)), audioClip],
      };
    });
    if (blocked) return notify("La pista de audio destino está bloqueada.", "error");
    if (detached) notify("Audio separado en su propia pista.");
  };

  const runBeatDetect = async () => {
    const cur = projectRef.current;
    const sel = cur.clips.find((c) => c.id === selectedClipId);
    const target =
      (sel && (sel.kind === "audio" || sel.hasEmbeddedAudio) ? sel : null)
      ?? cur.clips.find((c) => c.kind === "audio")
      ?? cur.clips.find((c) => c.kind === "video" && c.hasEmbeddedAudio)
      ?? null;
    if (!target) return notify("Añade un audio o video con sonido para detectar ritmo.", "error");
    if (lockedTrackIds.has(target.trackId)) return notify("La pista está bloqueada.", "error");
    const token = beginBusy("beats");
    if (token === null) return;
    let startEpoch = projectEpochRef.current;
    try {
      const syncRes = await ensurePathsOnServer([target.src]);
      if (!syncRes.ok) {
        if (syncRes.failedUploads.length === 0) {
          notify("El archivo de este clip no está disponible en el servidor ni en este dispositivo.", "error");
        }
        return;
      }
      if (syncRes.pathMap.size > 0) {
        startEpoch = projectEpochRef.current;
      }
      const mappedSrc = syncRes.pathMap.get(target.src) ?? target.src;
      const sliceDur = target.duration * (target.speed || 1);
      const rawBeats = await api.detectBeats(mappedSrc, target.sourceStart, sliceDur);
      if (projectEpochRef.current !== startEpoch) {
        return notify("El proyecto cambió durante la detección de ritmo.", "info");
      }
      const relBeats = rawBeats
        .map((b) => (b - target.sourceStart) / (target.speed || 1))
        .filter((r) => r >= 0 && r <= target.duration)
        .map((r) => Number((target.reversed ? target.duration - r : r).toFixed(2)))
        .sort((a, b) => a - b);
      commitFn((c) => ({
        ...c,
        clips: c.clips.map((cl) => (cl.id === target.id ? { ...cl, beats: relBeats } : cl)),
      }));
      notify(`${relBeats.length} marcas de ritmo ancladas a "${target.name}".`);
    } catch (e) { notify(String(e), "error"); }
    finally { endBusy(token); }
  };

  const activeSubTrackForFillers = useMemo(() => {
    const subTracks = project.tracks.filter((t) => t.kind === "subtitle");
    if (subTracks.length <= 1) return null;
    const active = subTracks.find((t) => t.id === activeTrackId && !t.locked && !t.hidden);
    return active?.id ?? subTracks.find((t) => !t.locked && !t.hidden)?.id ?? null;
  }, [project.tracks, activeTrackId]);

  const fillerRanges = useMemo(() => {
    const excluded = new Set(project.tracks.filter((t) => t.locked || t.hidden).map((t) => t.id));
    if (activeSubTrackForFillers) {
      for (const t of project.tracks) {
        if (t.kind === "subtitle" && t.id !== activeSubTrackForFillers) excluded.add(t.id);
      }
    }
    return findFillerRanges(project.clips, excluded);
  }, [project.clips, project.tracks, activeSubTrackForFillers]);

  const applyAutoCutStyle = useCallback((id: AutoCutStyleId) => {
    const preset = getAutoCutPreset(id);
    setAutoCutStyle(id);
    setAutoCutMinSec(preset.minSilence);
    setAutoCutLeadPad(preset.leadPad);
    setAutoCutTailPad(preset.tailPad);
    setAutoCutMinKeep(preset.minKeep);
    setAutoCutMicroFade(preset.microFade);
    setAutoCutPunchIn(preset.punchInScale > 1.01);
  }, []);

  const applyRippleCut = useCallback(
    (c: StudioProject, ranges: [number, number][], primaryTrackId = "v1", microFadeSec = 0): StudioProject =>
      applyRangesToProject(c, ranges, { primaryTrackId, microFadeSec }).project,
    []
  );

  const removeFillers = () => {
    if (fillerRanges.length === 0) return;
    const cur = projectRef.current;
    const primaryTrack = resolvePrimaryVideoTrackId(cur) ?? "v1";
    const trObj = cur.tracks.find((t) => t.id === primaryTrack);
    if (trObj?.locked) {
      return notify(`Desbloquea la pista de video (${trObj.label}) antes de quitar muletillas.`, "error");
    }
    commitFn((c) => applyRippleCut(c, fillerRanges, primaryTrack, Math.max(0.025, autoCutMicroFade)));
    setPlayhead(remapBoundForRanges(getPlayhead(), fillerRanges));
    selectSingleClip(null);
    notify(`${fillerRanges.length} muletilla(s) recortadas y suavizadas.`);
  };

  const cutSubClipFromVideo = (clipId: string) => {
    const cur = projectRef.current;
    const sub = cur.clips.find((c) => c.id === clipId);
    if (!sub) return;
    const primaryTrack = resolvePrimaryVideoTrackId(cur) ?? "v1";
    const trObj = cur.tracks.find((t) => t.id === primaryTrack);
    if (trObj?.locked) {
      return notify(`Desbloquea la pista de video (${trObj.label}) antes de cortar frases.`, "error");
    }
    const ranges: [number, number][] = [[sub.timelineStart, sub.timelineStart + sub.duration]];
    commitFn((c) => applyRippleCut(c, ranges, primaryTrack, Math.max(0.025, autoCutMicroFade)));
    setPlayhead(remapBoundForRanges(getPlayhead(), ranges));
    if (selectedClipId === clipId) selectSingleClip(null);
    notify("Frase cortada con transición suave.");
  };

  const runAutoCut = async () => {
    const cur = projectRef.current;
    const sel = cur.clips.find((c) => c.id === selectedClipId);
    if (!sel || sel.kind !== "video") return;
    if (lockedTrackIds.has(sel.trackId)) return notify("La pista está bloqueada.", "error");
    const token = beginBusy("autocut");
    if (token === null) return;
    const snapClip = { id: sel.id, src: sel.src, sourceStart: sel.sourceStart, duration: sel.duration, speed: sel.speed, trackId: sel.trackId };
    const stylePreset = getAutoCutPreset(autoCutStyle);
    try {
      const syncRes = await ensurePathsOnServer([sel.src]);
      if (!syncRes.ok) {
        if (syncRes.failedUploads.length === 0) {
          notify("El archivo de este clip no está disponible en el servidor ni en este dispositivo.", "error");
        }
        return;
      }
      const mappedSrc = syncRes.pathMap.get(sel.src) ?? sel.src;
      snapClip.src = mappedSrc;
      const srcEnd = sel.sourceStart + sel.duration * sel.speed;
      const smart = await api.detectSilenceSmart({
        path: mappedSrc,
        trimStart: sel.sourceStart,
        trimEnd: srcEnd,
        noiseDb: autoCutDb,
        minSilence: autoCutMinSec,
        leadPad: autoCutLeadPad,
        tailPad: autoCutTailPad,
        minKeep: autoCutMinKeep,
        autoThreshold: autoCutAutoDb,
        fps: cur.fps || 30,
      });
      const segs = smart.segments;
      const liveCheck = projectRef.current.clips.find((c) => c.id === snapClip.id);
      if (
        !liveCheck ||
        liveCheck.src !== snapClip.src ||
        Math.abs(liveCheck.sourceStart - snapClip.sourceStart) > 0.01 ||
        Math.abs(liveCheck.duration - snapClip.duration) > 0.01 ||
        Math.abs(liveCheck.speed - snapClip.speed) > 0.01
      ) {
        return notify("El clip cambió mientras se analizaban silencios. Inténtalo de nuevo.", "info");
      }
      if (segs.length === 0) {
        return notify("Todo el clip parece ser silencio con esta sensibilidad. Ajusta el control.", "info");
      }
      const rawRemoved = keptSourceSegmentsToRemovedTimelineRanges(sel, segs);
      // Honor preset keepPauseBreath by leaving a tiny natural breath inside long silences
      const breath = Math.max(0, stylePreset.keepPauseBreath || 0);
      const removedRanges: [number, number][] = breath > 0.01
        ? rawRemoved
            .map(([s, e]): [number, number] => {
              const span = e - s;
              const pad = Math.min(breath * 0.5, span * 0.25);
              return [Number((s + pad).toFixed(3)), Number((e - pad).toFixed(3))];
            })
            .filter(([s, e]) => e - s >= 0.08)
        : rawRemoved;
      if (removedRanges.length === 0) {
        return notify(smart.flatAudioWarning ?? "No se detectaron silencios claros para recortar.", "info");
      }
      const totalCutSec = removedRanges.reduce((acc, [s, e]) => acc + (e - s), 0);
      const selEnd = sel.timelineStart + sel.duration;
      const hadSubsInRange = cur.clips.some(
        (c) => c.kind === "subtitle" && c.timelineStart + c.duration > sel.timelineStart && c.timelineStart < selEnd
      );
      const subsLocked = cur.tracks.some((t) => t.kind === "subtitle" && t.locked);
      const punchScale = stylePreset.punchInScale > 1.01 ? stylePreset.punchInScale : 1.07;
      let nextSelectedId: string | null = null;
      let punchApplied = false;
      commitFn((latest) => {
        const updated = applyRippleCut(latest, removedRanges, sel.trackId, autoCutMicroFade);
        const newEnd = sel.timelineStart + sel.duration - totalCutSec;
        const doPunch = autoCutPunchIn && canPunchInSafely(sel, latest.aspect);
        const significantCutCount = removedRanges.filter(([s, e]) => e - s >= 0.45).length;
        const punchTargets = doPunch && significantCutCount > 0
          ? new Set(
              updated.clips
                .filter((c) => c.trackId === sel.trackId && c.kind === "video" && c.timelineStart >= sel.timelineStart - 0.05 && c.timelineStart < newEnd - 0.05)
                .sort((a, b) => a.timelineStart - b.timelineStart)
                .filter((c, idx) => {
                  const hasCustom =
                    Math.abs(c.scale - 1) > 0.005 ||
                    Math.abs(c.posX - 50) > 0.5 ||
                    Math.abs(c.posY - 50) > 0.5 ||
                    hasKeyframesFor(c, "posX") ||
                    hasKeyframesFor(c, "posY") ||
                    hasKeyframesFor(c, "scale");
                  return !hasCustom && idx % 2 === 1;
                })
                .map((c) => c.id)
            )
          : new Set<string>();
        const nextClips = punchTargets.size > 0
          ? updated.clips.map((c) => {
              if (!punchTargets.has(c.id)) return c;
              punchApplied = true;
              return { ...c, scale: punchScale, posX: 50, posY: 48.5 };
            })
          : updated.clips;
        const firstAfter = nextClips
          .filter((c) => c.trackId === sel.trackId && c.timelineStart >= sel.timelineStart - 0.05)
          .sort((a, b) => a.timelineStart - b.timelineStart)[0];
        nextSelectedId = firstAfter?.id ?? null;
        return doPunch ? { ...updated, clips: nextClips } : updated;
      });
      setPlayhead(remapBoundForRanges(getPlayhead(), removedRanges));
      selectSingleClip(nextSelectedId);
      const syncNote = hadSubsInRange
        ? subsLocked
          ? " · S1 bloqueada (subtítulos sin mover)"
          : " · subtítulos sincronizados"
        : "";
      const dbNote = autoCutAutoDb ? ` · ${smart.detectedDb.toFixed(0)} dB` : "";
      const punchNote = punchApplied ? ` · zoom ${punchScale.toFixed(2)}×` : "";
      const warnNote = smart.flatAudioWarning ? ` (${smart.flatAudioWarning})` : "";
      notify(`Cortes naturales: ${removedRanges.length} unión(es) (−${totalCutSec.toFixed(1)} s)${dbNote}${syncNote}${punchNote}${warnNote}`);
    } catch (e) {
      const msg = String(e);
      notify(msg, msg.toLowerCase().includes("cancelad") ? "info" : "error");
    }
    finally { endBusy(token); }
  };

  const detectHook = async () => {
    const cur = projectRef.current;
    const sel = cur.clips.find((c) => c.id === selectedClipId);
    if (!sel || sel.kind !== "video") return notify("Selecciona un clip de video para detectar el hook.", "error");
    const token = beginBusy("hook");
    if (token === null) return;
    try {
      const syncRes = await ensurePathsOnServer([sel.src]);
      if (!syncRes.ok) {
        if (syncRes.failedUploads.length === 0) {
          notify("El archivo de este clip no está disponible en el servidor ni en este dispositivo.", "error");
        }
        return;
      }
      const mappedSrc = syncRes.pathMap.get(sel.src) ?? sel.src;
      const speed = Math.max(0.5, sel.speed || 1);
      const h = await api.detectHookWindow(mappedSrc, sel.sourceStart, sel.duration * speed, 3.0);
      const tlStart = sel.reversed
        ? Number(Math.max(sel.timelineStart, sel.timelineStart + sel.duration - h.endOffset / speed).toFixed(2))
        : Number((sel.timelineStart + h.startOffset / speed).toFixed(2));
      const tlEnd = sel.reversed
        ? Number(Math.min(sel.timelineStart + sel.duration, sel.timelineStart + sel.duration - h.startOffset / speed).toFixed(2))
        : Number(Math.min(sel.timelineStart + sel.duration, sel.timelineStart + h.endOffset / speed).toFixed(2));
      setPlayhead(tlStart);
      notify(`Mejor inicio: ${tlStart.toFixed(1)} s – ${tlEnd.toFixed(1)} s`, "ok", {
        label: "Fijar rango",
        onClick: () => commitFn((c) => ({ ...c, rangeIn: tlStart, rangeOut: tlEnd })),
      });
    } catch (e) { notify(String(e), "error"); }
    finally { endBusy(token); }
  };

  const executeWhisper = useCallback(async (opts?: {
    targetTrackId?: string;
    createNewTrack?: boolean;
    clearWholeTrack?: boolean;
    explicitTargets?: StudioClip[];
  }) => {
    const cur = projectRef.current;
    const baseSubTrackId = opts?.targetTrackId ?? resolveSubtitleTrackId(cur);
    const createNewTrack = Boolean(opts?.createNewTrack);
    if (!createNewTrack && cur.tracks.find((t) => t.id === baseSubTrackId)?.locked) {
      return notify("La pista de subtítulos seleccionada está bloqueada.", "error");
    }
    const targets = opts?.explicitTargets && opts.explicitTargets.length > 0
      ? opts.explicitTargets
      : findSubtitleTargets(cur, selectedClipId);
    if (targets.length === 0) return notify("Selecciona un clip de video o audio con sonido para transcribir.", "error");
    if (targets.some((t) => t.reversed)) return notify("Desactiva Reversa antes de transcribir clips invertidos.", "error");
    const token = beginBusy("whisper");
    if (token === null) return;
    setSubProgress(null);
    setSubElapsedSec(0);
    setExportPct(0);
    let startEpoch = projectEpochRef.current;
    const snapMap = new Map(
      targets.map((t) => [
        t.id,
        { src: t.src, sourceStart: t.sourceStart, duration: t.duration, speed: Math.max(0.5, t.speed || 1) },
      ])
    );
    try {
      const syncRes = await ensurePathsOnServer(targets.map((t) => t.src));
      if (!syncRes.ok) {
        if (syncRes.failedUploads.length === 0) {
          notify("Faltan archivos de audio/video en el servidor y en este dispositivo para transcribir.", "error");
        }
        return;
      }
      if (syncRes.pathMap.size > 0) {
        startEpoch = projectEpochRef.current;
      }
      const batchInput = targets.map((t) => {
        const mappedSrc = syncRes.pathMap.get(t.src) ?? t.src;
        if (mappedSrc !== t.src) {
          const prevSnap = snapMap.get(t.id);
          if (prevSnap) snapMap.set(t.id, { ...prevSnap, src: mappedSrc });
        }
        return {
          id: t.id,
          path: mappedSrc,
          sourceStart: t.sourceStart,
          sourceDuration: t.duration * Math.max(0.5, t.speed || 1),
        };
      });
      const batchResults = await api.generateAutoSubtitlesBatch(batchInput, subLang, maxWords);
      if (projectEpochRef.current !== startEpoch) {
        notify("Transcripción descartada porque cambiaste de proyecto.", "info");
        return;
      }
      let addedCount = 0;
      let processedClips = 0;
      let failedClips = 0;
      let skippedMovedOrDeleted = 0;
      let blockedByLock = false;
      let createdTrackId: string | null = null;
      let createdTrackLabel: string | null = null;
      let nextProj: StudioProject | null = null;
      commitFn((latest) => {
        if (projectEpochRef.current !== startEpoch) return latest;
        let nextTracks = latest.tracks;
        let resolvedSubTrackId = baseSubTrackId;
        if (createNewTrack) {
          const label = nextSubtitleTrackLabel(latest.tracks);
          const id = `${label.toLowerCase()}-${Date.now().toString(36).slice(-2)}`;
          const newTrack = { id, label, kind: "subtitle" as const, muted: false, hidden: false, locked: false };
          nextTracks = [...latest.tracks, newTrack];
          resolvedSubTrackId = id;
          createdTrackId = id;
          createdTrackLabel = label;
        } else {
          const ensured = ensureTrackForKind(latest, "subtitle");
          nextTracks = ensured.tracks;
          resolvedSubTrackId = ensured.tracks.some((t) => t.id === baseSubTrackId) ? baseSubTrackId : ensured.trackId;
          if (ensured.tracks.find((t) => t.id === resolvedSubTrackId)?.locked) {
            blockedByLock = true;
            return latest;
          }
        }
        const allNewSubs: StudioClip[] = [];
        const clearedRanges: [number, number][] = [];
        for (const res of batchResults) {
          if (res.error) { failedClips += 1; continue; }
          if (res.cues.length === 0) continue;
          const liveTarget = latest.clips.find((cl) => cl.id === res.id);
          const snap = snapMap.get(res.id);
          if (
            !liveTarget ||
            !snap ||
            liveTarget.src !== snap.src ||
            Math.abs(liveTarget.sourceStart - snap.sourceStart) > 0.02 ||
            Math.abs(liveTarget.duration - snap.duration) > 0.02 ||
            Math.abs(Math.max(0.5, liveTarget.speed || 1) - snap.speed) > 0.01
          ) {
            skippedMovedOrDeleted += 1;
            continue;
          }
          const speed = Math.max(0.5, liveTarget.speed || 1);
          const subClips = cuesToSubtitleClips(res.cues, resolvedSubTrackId, liveTarget.timelineStart, speed);
          allNewSubs.push(...subClips);
          clearedRanges.push([liveTarget.timelineStart, liveTarget.timelineStart + liveTarget.duration]);
          processedClips += 1;
        }
        if (allNewSubs.length === 0) return latest;
        addedCount = allNewSubs.length;
        const clearAll = !createNewTrack && Boolean(opts?.clearWholeTrack);
        nextProj = {
          ...latest,
          tracks: nextTracks,
          subMeta: {
            model: WHISPER_MODEL_ID,
            lang: subLang,
            maxWords,
            count: addedCount,
            generatedAt: Date.now(),
          },
          clips: [
            ...latest.clips.filter((c) => {
              if (c.kind !== "subtitle" || c.trackId !== resolvedSubTrackId) return true;
              if (clearAll) return false;
              return !clearedRanges.some(
                ([rStart, rEnd]) => c.timelineStart + c.duration > rStart + 0.05 && c.timelineStart < rEnd - 0.05
              );
            }),
            ...allNewSubs,
          ],
        };
        return nextProj;
      });
      if (blockedByLock) return notify("La pista de subtítulos fue bloqueada mientras se transcribía.", "error");
      if (nextProj) {
        pruneSelectionFor(nextProj);
        if (createdTrackId) setActiveTrackId(createdTrackId);
      }
      if (addedCount === 0) {
        if (skippedMovedOrDeleted > 0) return notify("Los clips analizados fueron eliminados antes de finalizar.", "info");
        const firstErr = batchResults.find((r) => r.error)?.error;
        if (failedClips > 0 && firstErr) return notify(firstErr, "error");
        return notify("No se detectó voz clara en los clips seleccionados.", "error");
      }
      const clipNote = processedClips > 1 ? ` (${processedClips} clips)` : "";
      const trackNote = createdTrackLabel ? ` en ${createdTrackLabel}` : "";
      const errNote = failedClips > 0 ? ` · ${failedClips} omitido(s)` : "";
      const modelNote = SUB_MODEL_LABELS[WHISPER_MODEL_ID] ? ` · ${SUB_MODEL_LABELS[WHISPER_MODEL_ID]}` : "";
      notify(`${addedCount} subtítulo(s)${trackNote}${clipNote}${modelNote}${errNote}.`);
      void notifyDesktop("Dory Studio — Subtítulos listos", `${addedCount} subtítulo(s) generados${clipNote}.`);
    } catch (e) {
      const msg = String(e);
      notify(msg, msg.toLowerCase().includes("cancelad") ? "info" : "error");
    }
    finally { endBusy(token, true); }
  }, [selectedClipId, subLang, maxWords, commitFn, notify, beginBusy, endBusy, resolveSubtitleTrackId, ensureTrackForKind, pruneSelectionFor]);

  const runAutoSubs = useCallback((explicitClip?: StudioClip) => {
    const cur = projectRef.current;
    const targets = explicitClip ? [explicitClip] : findSubtitleTargets(cur, selectedClipId);
    if (targets.length === 0) {
      return notify("Selecciona un clip de video o audio con sonido para transcribir.", "error");
    }
    if (targets.length === 1 && targets[0].reversed) {
      return notify("Desactiva Reversa antes de transcribir este clip.", "error");
    }
    if (!hasWhisper) {
      return notify("Whisper no está disponible en el servidor en este momento.", "error");
    }
    const targetSubTrackId = resolveSubtitleTrackId(cur);
    const targetTrack = cur.tracks.find((t) => t.id === targetSubTrackId);
    const trackSubs = cur.clips.filter((c) => c.kind === "subtitle" && c.trackId === targetSubTrackId);
    if (trackSubs.length === 0) {
      if (targetTrack?.locked) {
        return notify("La pista de subtítulos seleccionada está bloqueada.", "error");
      }
      void executeWhisper({ targetTrackId: targetSubTrackId, explicitTargets: targets });
      return;
    }
    const ranges: [number, number][] = targets.map((t) => [t.timelineStart, t.timelineStart + t.duration]);
    const overlapping = getOverlappingSubtitles(cur.clips, targetSubTrackId, ranges);
    const orphanCount = Math.max(0, trackSubs.length - overlapping.length);
    const editedCount = countEditedSubtitles(trackSubs);
    const editedInRangeCount = countEditedSubtitles(overlapping);
    setRegenClearAll(false);
    setPendingSubRegen({
      targets,
      trackId: targetSubTrackId,
      trackLabel: targetTrack?.label ?? "S1",
      trackLocked: Boolean(targetTrack?.locked),
      nextTrackLabel: nextSubtitleTrackLabel(cur.tracks),
      overlapCount: overlapping.length,
      totalTrackSubs: trackSubs.length,
      orphanCount,
      editedCount,
      editedInRangeCount,
    });
  }, [hasWhisper, selectedClipId, resolveSubtitleTrackId, executeWhisper, notify]);

  const executeClearSubTrack = useCallback((trackId: string) => {
    let removed = 0;
    let blocked = false;
    let nextProj: StudioProject | null = null;
    commitFn((c) => {
      const target = c.tracks.find((t) => t.id === trackId);
      if (target?.locked) {
        blocked = true;
        return c;
      }
      const nextClips = c.clips.filter((cl) => !(cl.kind === "subtitle" && cl.trackId === trackId));
      removed = c.clips.length - nextClips.length;
      if (removed === 0) return c;
      const hasAnySubs = nextClips.some((cl) => cl.kind === "subtitle");
      nextProj = {
        ...c,
        clips: nextClips,
        subMeta: hasAnySubs ? c.subMeta : null,
      };
      return nextProj;
    });
    if (blocked) return notify("Desbloquea la pista de subtítulos antes de vaciarla.", "error");
    if (nextProj) pruneSelectionFor(nextProj);
    if (removed > 0) {
      notify(`${removed} subtítulo(s) eliminados (puedes deshacer con Ctrl+Z).`);
    }
  }, [commitFn, notify, pruneSelectionFor]);

  const handleClearSubTrack = useCallback((trackId?: string) => {
    const cur = projectRef.current;
    const resolvedId = trackId ?? resolveSubtitleTrackId(cur);
    const target = cur.tracks.find((t) => t.id === resolvedId);
    if (target?.locked) {
      return notify("Desbloquea la pista de subtítulos antes de vaciarla.", "error");
    }
    const trackSubs = cur.clips.filter((c) => c.kind === "subtitle" && c.trackId === resolvedId);
    if (trackSubs.length === 0) return;
    setPendingClearSubs({
      trackId: resolvedId,
      trackLabel: target?.label ?? "S1",
      count: trackSubs.length,
      editedCount: countEditedSubtitles(trackSubs),
    });
  }, [resolveSubtitleTrackId, notify]);

  const handleDeleteSubLine = useCallback((clipId: string) => {
    const cur = projectRef.current;
    const target = cur.clips.find((c) => c.id === clipId && c.kind === "subtitle");
    if (!target) return;
    if (cur.tracks.find((t) => t.id === target.trackId)?.locked) {
      return notify("Desbloquea la pista de subtítulos antes de borrar esta línea.", "error");
    }
    let nextProj: StudioProject | null = null;
    commitFn((c) => {
      const nextClips = c.clips.filter((cl) => cl.id !== clipId);
      const hasAnySubs = nextClips.some((cl) => cl.kind === "subtitle");
      nextProj = {
        ...c,
        clips: nextClips,
        subMeta: hasAnySubs ? c.subMeta : null,
      };
      return nextProj;
    });
    if (nextProj) pruneSelectionFor(nextProj);
    notify("Línea eliminada (Ctrl+Z para deshacer).");
  }, [commitFn, notify, pruneSelectionFor]);

  const handleGenerateSubsForClip = useCallback((clipId: string) => {
    const clip = projectRef.current.clips.find((c) => c.id === clipId);
    if (!clip) return;
    runAutoSubs(clip);
  }, [runAutoSubs]);

  const applySrtFromPath = useCallback(async (p: string, trackId?: string) => {
    try {
      const cues = await api.importSrtFile(p);
      if (cues.length === 0) {
        return notify("El archivo .SRT no contiene subtítulos válidos.", "error");
      }
      let nextProj: StudioProject | null = null;
      let blocked = false;
      commitFn((c) => {
        const ensured = ensureTrackForKind(c, "subtitle");
        const targetId = trackId && ensured.tracks.some((t) => t.id === trackId) ? trackId : ensured.trackId;
        if (ensured.tracks.find((t) => t.id === targetId)?.locked) {
          blocked = true;
          return c;
        }
        nextProj = {
          ...c,
          tracks: ensured.tracks,
          clips: [
            ...c.clips.filter((x) => !(x.kind === "subtitle" && x.trackId === targetId)),
            ...cuesToSubtitleClips(cues, targetId),
          ],
        };
        return nextProj;
      });
      if (blocked) return notify("La pista de subtítulos seleccionada está bloqueada.", "error");
      if (nextProj) pruneSelectionFor(nextProj);
      notify(`${cues.length} línea(s) importadas.`);
    } catch (e) { notify(String(e), "error"); }
  }, [commitFn, notify, ensureTrackForKind, pruneSelectionFor]);

  const importSrt = async () => {
    const targetSubTrackId = resolveSubtitleTrackId(projectRef.current);
    if (projectRef.current.tracks.find((t) => t.id === targetSubTrackId)?.locked) {
      return notify("La pista de subtítulos seleccionada está bloqueada.", "error");
    }
    try {
      const p = await api.pickMediaFile("srt");
      if (!p) return;
      if (projectRef.current.clips.some((c) => c.kind === "subtitle" && c.trackId === targetSubTrackId)) {
        setPendingSrt({ path: p, trackId: targetSubTrackId });
        return;
      }
      await applySrtFromPath(p, targetSubTrackId);
    } catch (e) { notify(String(e), "error"); }
  };

  const collectExportableSubtitleCues = (cur: StudioProject, preferredTrackId?: string) => {
    const dur = getProjectDuration(cur.clips);
    const hiddenIds = new Set(cur.tracks.filter((t) => t.hidden).map((t) => t.id));
    const rIn = Math.max(0, Math.min(Math.max(0, dur - 0.2), cur.rangeIn ?? 0));
    const rOut = Math.max(rIn + 0.2, Math.min(dur, cur.rangeOut ?? dur));
    const visibleSubs = cur.clips.filter(
      (c) =>
        c.kind === "subtitle" &&
        !hiddenIds.has(c.trackId) &&
        c.text.trim().length > 0 &&
        c.timelineStart + c.duration > rIn + 0.05 &&
        c.timelineStart < rOut
    );
    const distinctTracks = Array.from(new Set(visibleSubs.map((c) => c.trackId)));
    const scopedSubs =
      distinctTracks.length > 1 && preferredTrackId && distinctTracks.includes(preferredTrackId)
        ? visibleSubs.filter((c) => c.trackId === preferredTrackId)
        : visibleSubs;
    return {
      multiTrack: distinctTracks.length > 1,
      cues: subtitleClipsToCues(scopedSubs)
        .map((cue) => ({
          ...cue,
          start: Math.max(0, cue.start - rIn),
          end: Math.min(rOut - rIn, cue.end - rIn),
        }))
        .filter((cue) => cue.end > cue.start + 0.05),
    };
  };

  const exportSrt = async () => {
    try {
      const cur = projectRef.current;
      const activeSubId = resolveSubtitleTrackId(cur);
      const { cues, multiTrack } = collectExportableSubtitleCues(cur, activeSubId);
      if (cues.length === 0) {
        return notify("No hay subtítulos visibles en el rango activo para exportar.", "info");
      }
      const res = await api.exportSrtFile(cues, true);
      const cancelled = res.message.toLowerCase().includes("cancelad");
      const trackLabel = multiTrack ? cur.tracks.find((t) => t.id === activeSubId)?.label : null;
      notify(
        !cancelled && trackLabel ? `${res.message} (pista ${trackLabel})` : res.message,
        cancelled ? "info" : "ok"
      );
    } catch (e) { notify(String(e), "error"); }
  };

  const exportTranscriptTxt = async () => {
    try {
      const cur = projectRef.current;
      const hiddenIds = new Set(cur.tracks.filter((t) => t.hidden).map((t) => t.id));
      const text = buildTranscriptText(cur.clips, cur.name, hiddenIds);
      if (!text.trim()) return notify("No hay subtítulos para exportar como guion.", "info");
      const base = (cur.name || "Dory_Guion").replace(/[\\/:*?"<>|]/g, "_").trim() || "Dory_Guion";
      const res = await api.exportTranscriptTxt(text, `${base}_guion.txt`);
      const cancelled = res.message.toLowerCase().includes("cancelad");
      notify(res.message, cancelled ? "info" : "ok");
    } catch (e) { notify(String(e), "error"); }
  };

  const replaceSubText = useCallback((query: string, replacement: string, matchCase: boolean) => {
    const cur = projectRef.current;
    const locked = new Set(cur.tracks.filter((t) => t.locked).map((t) => t.id));
    const res = replaceTextInSubtitles(cur.clips, query, replacement, {
      matchCase,
      lockedTrackIds: locked,
    });
    if (res.totalMatches === 0) {
      return notify("No se encontraron coincidencias en pistas desbloqueadas.", "info");
    }
    commitFn((c) => ({ ...c, clips: res.clips }));
    notify(`${res.totalMatches} reemplazo(s) en ${res.changedClips} subtítulo(s).`);
  }, [commitFn, notify]);

  const pickLut = async () => {
    try {
      const file = await pickLocalMediaFile("lut");
      if (!file) return;
      const uploaded = await uploadFileToServer(file);
      const p = uploaded.path;
      if (p) {
        cacheLocalFileAsync(p, file, {
          originalName: uploaded.originalName || file.name,
          kind: "lut",
          mimeType: file.type || "text/plain",
          sizeBytes: uploaded.sizeBytes || file.size,
        });
        const next = { ...projectRef.current, lutPath: p };
        commitFn((c) => ({ ...c, lutPath: p }));
        void verifyMediaPaths(next);
        notify(`LUT cargado: ${fileBaseName(p)}`);
      }
    } catch (e) { notify(String(e), "error"); }
  };

  const executeOpenRecentProject = useCallback(async (path: string) => {
    try {
      const raw = await api.openStudioProjectPath(path);
      await loadProjectJsonString(raw, path);
    } catch (e) {
      notify(String(e), "error");
      void api.listRecentStudioProjects().then(setRecentProjects).catch(() => {});
    }
  }, [loadProjectJsonString, notify]);

  const openRecentProject = useCallback((path: string) => {
    if (dirtyRef.current && projectRef.current.clips.length > 0) {
      setPendingOpenAction({ kind: "recent", path });
      return;
    }
    void executeOpenRecentProject(path);
  }, [executeOpenRecentProject]);
  openRecentRef.current = openRecentProject;

  const handledLaunchNonceRef = useRef<number | null>(null);
  useEffect(() => {
    if (!launchIntent || handledLaunchNonceRef.current === launchIntent.nonce) return;
    handledLaunchNonceRef.current = launchIntent.nonce;
    const openLeftSurface = (nextTab: StudioLeftTab) => {
      setTab(nextTab);
      if (nextTab !== "color") setCompareColor(false);
      if (viewport.isMobile) setMobileSheet("left");
      else if (viewport.isTablet) setTabletDrawer("left");
    };
    switch (launchIntent.kind) {
      case "resume":
        break;
      case "new-video":
        openLeftSurface("media");
        break;
      case "slideshow": {
        const photos = projectRef.current.clips.filter((c) => c.kind === "image");
        if (photos.length > 0) {
          setSlideshowModalOpen(true);
        } else {
          openLeftSurface("media");
          notify("Sube tus fotos en Medios y luego toca Presentación.", "info");
        }
        break;
      }
      case "voiceover":
        openLeftSurface("audio");
        break;
      case "subtitles":
        openLeftSurface("subtitles");
        break;
      case "autocut":
        if (projectRef.current.clips.some((c) => c.kind === "video")) {
          notify("Selecciona un video en la cinta y toca Silencios.", "info");
        } else {
          openLeftSurface("media");
          notify("Sube un video para recortar silencios automáticamente.", "info");
        }
        break;
      case "color":
        openLeftSurface("color");
        break;
      case "text":
        openLeftSurface("text");
        break;
      case "audio":
        openLeftSurface("audio");
        break;
      case "thumbnail":
        if (projectRef.current.clips.some((c) => c.kind === "video" || c.kind === "image")) {
          setThumbnailModalOpen(true);
        } else {
          openLeftSurface("media");
          notify("Añade un video primero para crear su portada.", "info");
        }
        break;
      case "open-project-dialog":
        void openProjectFile();
        break;
      case "open-recent":
        if (launchIntent.recentPath) {
          openRecentRef.current(launchIntent.recentPath);
        }
        break;
    }
  }, [launchIntent, notify, openProjectFile, viewport.isMobile, viewport.isTablet]);

  const detectScenesForClip = useCallback(async (clipId?: string) => {
    const cur = projectRef.current;
    const id = clipId ?? selectedClipId;
    const target = id ? cur.clips.find((c) => c.id === id) : null;
    if (!target || target.kind !== "video") {
      return notify("Selecciona un clip de video para detectar escenas.", "info");
    }
    if (cur.tracks.find((t) => t.id === target.trackId)?.locked) {
      return notify("La pista del clip está bloqueada.", "error");
    }
    if (missingPaths.has(target.src)) {
      return notify("No se encontró el archivo de video en disco.", "error");
    }
    const token = beginBusy("scenes");
    if (token === null) return;
    const startEpoch = projectEpochRef.current;
    const sceneSnap = {
      src: target.src,
      sourceStart: target.sourceStart,
      duration: target.duration,
      speed: Math.max(0.5, target.speed || 1),
      trackId: target.trackId,
    };
    setBusyScenes(true);
    notify("Analizando cambios de escena…", "info");
    try {
      const speed = sceneSnap.speed;
      const relCuts = await api.detectSceneCuts(
        target.src,
        target.sourceStart,
        target.duration * speed,
        0.32
      );
      if (projectEpochRef.current !== startEpoch) {
        return notify("El proyecto cambió durante la detección de escenas; operación cancelada.", "info");
      }
      const liveClip = projectRef.current.clips.find((c) => c.id === target.id);
      if (
        !liveClip ||
        liveClip.src !== sceneSnap.src ||
        Math.abs(liveClip.sourceStart - sceneSnap.sourceStart) > 0.05 ||
        Math.abs(liveClip.duration - sceneSnap.duration) > 0.05 ||
        liveClip.trackId !== sceneSnap.trackId
      ) {
        return notify("El clip cambió durante la detección de escenas; vuelve a intentarlo.", "info");
      }
      if (relCuts.length === 0) {
        return notify("No se detectaron cambios de escena claros en este clip.", "info");
      }
      const tlCuts = relCuts
        .map((rel) =>
          target.reversed
            ? target.timelineStart + target.duration - rel / speed
            : target.timelineStart + rel / speed
        )
        .filter((t) => t > target.timelineStart + 0.35 && t < target.timelineStart + target.duration - 0.35)
        .sort((a, b) => b - a); // split right-to-left so the left clip keeps its start cleanly
      if (tlCuts.length === 0) {
        return notify("No hay cortes internos válidos para dividir.", "info");
      }
      const locked = new Set(projectRef.current.tracks.filter((t) => t.locked).map((t) => t.id));
      let working = projectRef.current.clips;
      let currentTargetId = target.id;
      let splitsDone = 0;
      for (const cutT of tlCuts) {
        const res = splitClipsWithLink(working, currentTargetId, cutT, locked, linkedMode);
        if (res) {
          working = res.nextClips;
          const leftClip = working.find(
            (c) => c.trackId === target.trackId && Math.abs(c.timelineStart - target.timelineStart) < 0.02
          );
          if (leftClip) currentTargetId = leftClip.id;
          splitsDone += 1;
        }
      }
      if (splitsDone === 0) {
        return notify("No se pudo dividir el clip.", "info");
      }
      commitFn((c) => ({ ...c, clips: working }));
      notify(`Video dividido en ${splitsDone + 1} escenas.`);
    } catch (e) {
      const msg = String(e);
      notify(msg, msg.toLowerCase().includes("cancelad") ? "info" : "error");
    } finally {
      endBusy(token);
      setBusyScenes(false);
    }
  }, [selectedClipId, missingPaths, linkedMode, commitFn, beginBusy, endBusy, notify]);

  const openRecorder = useCallback(async () => {
    try {
      await api.openRecorderWindow();
    } catch (e) {
      notify(String(e), "error");
    }
  }, [notify]);

  const handleProxyError = useCallback((src: string, badProxyPath: string) => {
    setProxyMap((prev) => {
      if (prev[src] !== badProxyPath) return prev;
      const next = { ...prev };
      delete next[src];
      return next;
    });
  }, []);

  const generateLightProxies = useCallback(async () => {
    const cur = projectRef.current;
    const uniqueVideos = Array.from(
      new Set(
        cur.clips
          .filter((c) => c.kind === "video" && c.src && !missingPaths.has(c.src))
          .map((c) => c.src)
      )
    );
    if (uniqueVideos.length === 0) {
      return notify("No hay videos disponibles para crear copias ligeras.", "info");
    }
    const token = beginBusy("proxy");
    if (token === null) return;
    const startEpoch = projectEpochRef.current;
    setBusyProxy(true);
    notify(`Creando copias ligeras para ${uniqueVideos.length} video(s)…`, "info");
    try {
      let created = 0;
      const total = uniqueVideos.length;
      for (let i = 0; i < total; i++) {
        const src = uniqueVideos[i];
        if (projectEpochRef.current !== startEpoch) break;
        if (proxyMap[src]) continue;
        notify(`Creando copia ligera ${i + 1}/${total}…`, "info");
        const pxPath = await api.generatePreviewProxy(src);
        if (projectEpochRef.current !== startEpoch) break;
        // Persist each completed proxy immediately so cancellation/errors don't lose earlier work
        setProxyMap((prev) => ({ ...prev, [src]: pxPath }));
        created += 1;
      }
      if (projectEpochRef.current === startEpoch && (!projectRef.current.previewQuality || projectRef.current.previewQuality === "full")) {
        commitFn((c) => ({ ...c, previewQuality: "half" }));
      }
      if (projectEpochRef.current === startEpoch) {
        notify(
          created > 0
            ? `Modo fluido activo con ${created} copia(s) ligera(s). Al exportar se usa el original.`
            : "Modo fluido activo con tus copias ligeras."
        );
      }
    } catch (e) {
      const msg = String(e);
      notify(msg, msg.toLowerCase().includes("cancelad") ? "info" : "error");
    } finally {
      endBusy(token);
      setBusyProxy(false);
    }
  }, [missingPaths, proxyMap, commitFn, beginBusy, endBusy, notify]);

  const updateClipColor = useCallback((clipId: string, patch: Partial<StudioClipColor> | null) => {
    commitFn(
      (c) => {
        const target = c.clips.find((x) => x.id === clipId);
        if (!target) return c;
        if (c.tracks.find((t) => t.id === target.trackId)?.locked) return c;
        const nextColor = patch === null
          ? null
          : sanitizeClipColor({ ...(target.colorAdjust ?? DEFAULT_CLIP_COLOR), ...patch });
        return {
          ...c,
          clips: c.clips.map((x) => (x.id === clipId ? { ...x, colorAdjust: nextColor } : x)),
        };
      },
      patch === null ? undefined : `clip-color-${clipId}-${Object.keys(patch).sort().join(",")}`
    );
  }, [commitFn]);

  const handleAutoEnhanceClip = useCallback(async (clipId: string) => {
    const cur = projectRef.current;
    const target = cur.clips.find((x) => x.id === clipId);
    if (!target || (target.kind !== "video" && target.kind !== "image")) return;
    if (cur.tracks.find((t) => t.id === target.trackId)?.locked) {
      return notify("La pista del clip está bloqueada.", "error");
    }
    if (target.src && missingPaths.has(target.src)) {
      return notify("No se encontró el archivo en disco.", "error");
    }
    const startEpoch = projectEpochRef.current;
    const snapColor = JSON.stringify(target.colorAdjust ?? null);
    setBusyAutoEnhance(true);
    try {
      const enhanced = await autoEnhanceClipFrame(target, getPlayhead());
      if (projectEpochRef.current !== startEpoch) {
        return notify("Auto-mejora descartada porque el proyecto cambió.", "info");
      }
      const live = projectRef.current.clips.find((x) => x.id === clipId);
      if (!live || projectRef.current.tracks.find((t) => t.id === live.trackId)?.locked) return;
      if (JSON.stringify(live.colorAdjust ?? null) !== snapColor) {
        return notify("Editaste el color mientras se analizaba; auto-mejora cancelada.", "info");
      }
      commitFn((c) => ({
        ...c,
        clips: c.clips.map((x) => (x.id === clipId ? { ...x, colorAdjust: enhanced } : x)),
      }));
      notify("Imagen mejorada automáticamente.");
    } catch (e) {
      notify(String(e), "error");
    } finally {
      setBusyAutoEnhance(false);
    }
  }, [commitFn, missingPaths, notify]);

  const setClipTransition = useCallback((clipId: string, transitionIn: StudioTransition, transitionDur: number) => {
    commitFn(
      (c) => {
        const target = c.clips.find((x) => x.id === clipId);
        if (!target || c.tracks.find((t) => t.id === target.trackId)?.locked) return c;
        return {
          ...c,
          clips: c.clips.map((x) =>
            x.id === clipId ? { ...x, transitionIn, transitionDur } : x
          ),
        };
      },
      `tr-${clipId}-${transitionIn}`
    );
  }, [commitFn]);

  const applyTransitionToAllCuts = useCallback((trackId: string, transitionIn: StudioTransition, transitionDur: number) => {
    const cur = projectRef.current;
    if (cur.tracks.find((t) => t.id === trackId)?.locked) {
      return notify("La pista está bloqueada.", "error");
    }
    const pairs = findAdjacentCutPairs(cur.clips, trackId);
    if (pairs.length === 0) {
      return notify("No hay cortes adyacentes en esta pista.", "info");
    }
    const targetIds = new Set(pairs.map((p) => p.next.id));
    commitFn((c) => ({
      ...c,
      clips: c.clips.map((x) =>
        targetIds.has(x.id) ? { ...x, transitionIn, transitionDur } : x
      ),
    }));
    notify(
      transitionIn === "none"
        ? `Transiciones quitadas de ${targetIds.size} corte(s).`
        : `Transición aplicada a ${targetIds.size} corte(s).`
    );
  }, [commitFn, notify]);

  const savePreset = (name: string) => {
    const cur = projectRef.current;
    const preset: StudioLookPreset = {
      id: makeClipId("prs"), name, filterPreset: cur.filterPreset, brightness: cur.brightness,
      contrast: cur.contrast, saturation: cur.saturation, vignette: cur.vignette, temperature: cur.temperature,
      tint: cur.tint, sharpness: cur.sharpness, shadows: cur.shadows, highlights: cur.highlights,
      lutPath: cur.lutPath, enhanceVoice: cur.enhanceVoice, normalizeLufs: cur.normalizeLufs,
      autoDucking: cur.autoDucking, subtitleStyle: cur.subtitleStyle,
    };
    const next = [preset, ...presets];
    setPresets(next);
    try {
      localStorage.setItem(PRESETS_KEY, JSON.stringify(next));
      notify(`Preset guardado: ${name}`);
    } catch {
      notify("No se pudo guardar el preset en el almacenamiento local.", "error");
    }
  };

  const applyPreset = (pr: StudioLookPreset) => {
    const next = { ...projectRef.current, lutPath: pr.lutPath };
    commitFn((c) => ({
      ...c, filterPreset: pr.filterPreset, brightness: pr.brightness, contrast: pr.contrast,
      saturation: pr.saturation, vignette: pr.vignette, temperature: pr.temperature, tint: pr.tint,
      sharpness: pr.sharpness, shadows: pr.shadows, highlights: pr.highlights, lutPath: pr.lutPath,
      enhanceVoice: pr.enhanceVoice, normalizeLufs: pr.normalizeLufs, autoDucking: pr.autoDucking,
      subtitleStyle: pr.subtitleStyle,
    }));
    void verifyMediaPaths(next);
    notify(`Preset aplicado: ${pr.name}`);
  };

  const deletePreset = (id: string) => {
    const next = presets.filter((x) => x.id !== id);
    setPresets(next);
    try {
      localStorage.setItem(PRESETS_KEY, JSON.stringify(next));
    } catch {
      notify("No se pudo actualizar la lista de presets guardados.", "error");
    }
  };

  const resolveAudioTrack = useCallback(
    (cur: StudioProject) => resolveTrackId(cur, "audio"),
    [activeTrackId]
  );

  const handleVoiceClipReady = useCallback(
    (clip: StudioClip, blob?: Blob) => {
      if (blob && clip.src) {
        cacheLocalFileAsync(clip.src, blob, {
          originalName: clip.fingerprint?.originalName || clip.name,
          kind: "audio",
          mimeType: blob.type || "audio/webm",
          sizeBytes: blob.size,
        });
      }
      let insertedId = clip.id;
      commitFn((cur) => {
        const curTrack = cur.tracks.find((t) => t.id === clip.trackId);
        const ensured = curTrack && !curTrack.locked
          ? { tracks: cur.tracks, trackId: curTrack.id }
          : ensureTrackForKind(cur, "audio");
        const placed = { ...clip, trackId: ensured.trackId };
        insertedId = placed.id;
        return { ...cur, tracks: ensured.tracks, clips: [...cur.clips, placed] };
      });
      selectSingleClip(insertedId);
    },
    [cacheLocalFileAsync, commitFn, ensureTrackForKind, selectSingleClip]
  );

  const { isRecordingVoice, countdown: voiceCountdown, voiceElapsed, micLevel, micClipping, busyVoiceover, toggleVoiceover } = useStudioVoiceover({
    projectRef,
    resolveAudioTrack,
    onClipReady: handleVoiceClipReady,
    setPlaying,
    notify,
  });
  isRecordingVoiceRef.current = isRecordingVoice || voiceCountdown !== null || busyVoiceover;

  const cancelActiveTask = useCallback(async () => {
    batchCancelRef.current = true;
    try {
      await api.cancelHeavyJob();
      notify("Cancelando tarea en curso…");
    } catch (e) {
      notify(String(e), "error");
    }
  }, [notify]);

  const relinkWithUploadedItem = useCallback(async (
    oldSrc: string,
    item: UploadedMediaItem,
    kind: RelinkAssetKind
  ) => {
    try {
      if (kind === "lut") {
        const updated = {
          ...projectRef.current,
          lutPath: projectRef.current.lutPath === oldSrc ? item.path : projectRef.current.lutPath,
        };
        commitFn(() => updated);
        await verifyMediaPaths(updated);
        notify(`LUT reconectado: ${item.originalName || item.name}`);
        return;
      }
      const info = kind === "image"
        ? await api.probeVideoInfo(item.path).catch(() => null)
        : await api.probeVideoInfo(item.path);
      const dur = kind === "image"
        ? 4
        : Math.max(0.5, Number(((info?.durationSeconds ?? 0) > 0.1 ? info!.durationSeconds : 5).toFixed(2)));
      const origName = item.originalName || info?.name || fileBaseName(item.path);
      const sizeBytes = item.sizeBytes || info?.sizeBytes || undefined;
      const nextAsset = {
        src: item.path,
        name: info?.name || item.name || fileBaseName(item.path),
        kind,
        duration: dur,
        width: info?.width || undefined,
        height: info?.height || undefined,
        fps: info?.fps || undefined,
        videoBitrateKbps: info?.videoBitrateKbps ?? undefined,
        audioBitrateKbps: info?.audioBitrateKbps ?? undefined,
        sampleRate: info?.audioSampleRate ?? undefined,
        channels: info?.audioChannels ?? undefined,
        videoCodec: info?.videoCodec ?? undefined,
        audioCodec: info?.audioCodec ?? undefined,
        pixFmt: info?.pixFmt ?? undefined,
        colorSpace: info?.colorSpace ?? undefined,
        colorPrimaries: info?.colorPrimaries ?? undefined,
        colorTransfer: info?.colorTransfer ?? undefined,
        colorRange: info?.colorRange ?? undefined,
        hasAudio: kind === "video" ? Boolean(info?.hasAudio) : false,
        fingerprint: {
          originalName: origName,
          sizeBytes,
          durationSec: kind !== "image" ? dur : undefined,
          width: info?.width || undefined,
          height: info?.height || undefined,
        },
      };
      // Verify any referenced bgMaskPath actually exists in this session before keeping it,
      // avoiding a phantom missing-media banner and empty Reconnect modal after relinking.
      const prevClips = projectRef.current.clips.filter((c) => c.src === oldSrc && c.bgMaskPath);
      const maskPaths = Array.from(new Set(prevClips.map((c) => c.bgMaskPath!).filter(Boolean)));
      let existingMaskPaths: Set<string> | undefined;
      if (maskPaths.length > 0) {
        const existing = await api.checkFilesExist(maskPaths).catch(() => null);
        if (existing) {
          existingMaskPaths = new Set(existing);
        }
      }
      const updated = relinkMediaPath(projectRef.current, oldSrc, nextAsset, { existingMaskPaths });
      const droppedMissingMasks = existingMaskPaths
        ? maskPaths.some((mp) => !existingMaskPaths!.has(mp))
        : false;
      commitFn(() => updated);
      await verifyMediaPaths(updated);
      const baseMsg = item.deduplicated
        ? `Reconectado (sin duplicar): ${origName}`
        : `Medio reconectado: ${origName}`;
      notify(
        droppedMissingMasks
          ? `${baseMsg} · Se quitó la máscara de fondo porque no existe en esta sesión.`
          : baseMsg
      );
    } catch (e) {
      notify(formatUiError(e), "error");
    }
  }, [commitFn, verifyMediaPaths, notify]);

  const relinkAsset = useCallback(async (oldSrc: string, kind: RelinkAssetKind) => {
    try {
      const file = await pickLocalMediaFile(kind);
      if (!file) return;
      const uploaded = await uploadFileToServer(file);
      cacheLocalFileAsync(uploaded.path, file, {
        originalName: uploaded.originalName || file.name,
        kind: kind === "lut" ? "lut" : inferLocalMediaKind(file.name, file.type),
        mimeType: file.type,
        sizeBytes: uploaded.sizeBytes || file.size,
      });
      await relinkWithUploadedItem(oldSrc, uploaded, kind);
    } catch (e) {
      notify(String(e), "error");
    }
  }, [cacheLocalFileAsync, relinkWithUploadedItem, notify]);

  const relinkFromFile = useCallback(async (oldSrc: string, file: File, kind: RelinkAssetKind) => {
    try {
      const uploaded = await uploadFileToServer(file);
      cacheLocalFileAsync(uploaded.path, file, {
        originalName: uploaded.originalName || file.name,
        kind: kind === "lut" ? "lut" : inferLocalMediaKind(file.name, file.type),
        mimeType: file.type,
        sizeBytes: uploaded.sizeBytes || file.size,
      });
      await relinkWithUploadedItem(oldSrc, uploaded, kind);
    } catch (e) {
      notify(String(e), "error");
    }
  }, [cacheLocalFileAsync, relinkWithUploadedItem, notify]);

  const handleRecoverSessionDraft = useCallback(() => {
    const rec = pendingSessionRecovery;
    setPendingSessionRecovery(null);
    if (!rec) return;
    try { localStorage.setItem(AUTOSAVE_SID_KEY, rec.nextSid); } catch {}
    projectEpochRef.current += 1;
    const rev = nextRevSeqRef.current++;
    contentRevRef.current = rev;
    savedRevRef.current = 0;
    pastRevsRef.current = [];
    futureRevsRef.current = [];
    pastRef.current = [];
    futureRef.current = [];
    projectRef.current = rec.draft;
    setProject(rec.draft);
    setPast([]);
    setFuture([]);
    setProjectFilePath(null);
    persistProjectPath(null);
    setDirty(true);
    autosaveHydratedRef.current = true;
    const json = JSON.stringify(rec.draft);
    void api.writeStudioAutosave(json).catch(() => {});
    if (json.length < 2_500_000) {
      try {
        localStorage.setItem(AUTOSAVE_KEY, json);
        localStorage.setItem(AUTOSAVE_SID_KEY, rec.nextSid);
        localStorage.removeItem(AUTOSAVE_DISK_ONLY_KEY);
      } catch {}
    } else {
      try {
        localStorage.removeItem(AUTOSAVE_KEY);
        localStorage.setItem(AUTOSAVE_SID_KEY, rec.nextSid);
        localStorage.setItem(AUTOSAVE_DISK_ONLY_KEY, "1");
      } catch {}
    }
    void verifyMediaPaths(rec.draft);
    notify("Proyecto anterior recuperado. Reconecta los archivos de video para continuar.");
  }, [pendingSessionRecovery, verifyMediaPaths, notify]);

  const handleDiscardSessionDraft = useCallback(() => {
    const rec = pendingSessionRecovery;
    setPendingSessionRecovery(null);
    clearLocalAutosave();
    if (rec?.nextSid) {
      try { localStorage.setItem(AUTOSAVE_SID_KEY, rec.nextSid); } catch {}
    }
    projectEpochRef.current += 1;
    const resetRev = nextRevSeqRef.current++;
    contentRevRef.current = resetRev;
    savedRevRef.current = resetRev;
    pastRevsRef.current = [];
    futureRevsRef.current = [];
    pastRef.current = [];
    futureRef.current = [];
    diskOnlyRef.current = false;
    savedSnapshotRef.current = JSON.stringify(EMPTY_STUDIO_PROJECT);
    projectRef.current = EMPTY_STUDIO_PROJECT;
    setProject(EMPTY_STUDIO_PROJECT);
    setPast([]);
    setFuture([]);
    setDirty(false);
    setServerMissingPaths(new Set());
    for (const key of localKeysRef.current.values()) {
      localMediaStore.releaseLocalUrl(key);
    }
    localKeysRef.current.clear();
    setLocalUrlMap({});
    localMediaStore.revokeUnusedUrls();
    setProjectFilePath(null);
    persistProjectPath(null);
    autosaveHydratedRef.current = true;
    void api.clearStudioAutosave().catch(() => {});
    notify("Nuevo proyecto iniciado.");
  }, [pendingSessionRecovery, notify]);

  const validateExportAssets = useCallback(async (
    cur: StudioProject,
    opts?: { audioOnly?: boolean }
  ): Promise<{ ok: boolean; project: StudioProject }> => {
    const req = collectExportRequiredPaths(cur, opts);
    const allToCheck = [...req.mediaPaths, ...req.maskPaths, ...(req.lutPath ? [req.lutPath] : [])];
    if (allToCheck.length === 0) return { ok: true, project: cur };
    // Auto-upload any media missing on server that is available locally in OPFS/IndexedDB
    const syncRes = await ensurePathsOnServer(allToCheck);
    const nextProj = syncRes.pathMap.size > 0 ? remapProjectMediaPaths(cur, syncRes.pathMap) : cur;
    if (syncRes.ok) return { ok: true, project: nextProj };
    if (syncRes.missingOnBoth.length === 0 && syncRes.failedUploads.length > 0) {
      return { ok: false, project: nextProj };
    }
    const missingSet = new Set(syncRes.missingOnBoth);
    const missingMasks = req.maskPaths.filter((p) => missingSet.has(p));
    const missingMedia = req.mediaPaths.filter((p) => missingSet.has(p));
    if (missingMedia.length > 0) {
      notify(`Faltan ${missingMedia.length} medio(s) usados en el rango de exportación. Revincúlalos antes de exportar.`, "error");
      return { ok: false, project: nextProj };
    }
    if (missingMasks.length > 0) {
      notify(`Faltan ${missingMasks.length} recorte(s) de fondo en este tramo. Restaura el fondo o actualízalos antes de exportar.`, "error");
      return { ok: false, project: nextProj };
    }
    if (req.lutPath && missingSet.has(req.lutPath)) {
      notify("No se encontró el filtro de color (.cube). Búscalo o quítalo en Color antes de exportar.", "error");
      return { ok: false, project: nextProj };
    }
    return { ok: true, project: nextProj };
  }, [ensurePathsOnServer, notify]);

  const exportStudio = async (): Promise<boolean> => {
    let cur = projectRef.current;
    if (getProjectDuration(cur.clips) < 0.2) {
      notify("Añade al menos un clip antes de exportar.", "error");
      return false;
    }
    const check = await validateExportAssets(cur);
    if (!check.ok) return false;
    cur = check.project;
    const token = beginBusy("export");
    if (token === null) return false;
    setExportModalOpen(false);
    batchCancelRef.current = false;
    setExportPct(1);
    try {
      const res = await api.exportStudioProject(cur);
      const spec = [
        res.width && res.height ? `${res.width}×${res.height}` : null,
        res.fps ? `${Number.isInteger(res.fps) ? res.fps : res.fps.toFixed(2)} fps` : null,
        formatBytes(res.sizeBytes),
      ].filter(Boolean).join(" · ");
      notify(`Exportado: ${res.name} (${spec})`, "ok", {
        label: "Abrir carpeta",
        onClick: () => void api.openPath(res.path),
      });
      void notifyDesktop("Dory Studio — Exportación lista", `${res.name} (${spec})`);
      return true;
    } catch (e) {
      const msg = String(e);
      notify(msg, msg.toLowerCase().includes("cancelad") ? "ok" : "error");
      return false;
    }
    finally { endBusy(token, true); }
  };

  const exportBatch = async (opts: BatchExportOptions): Promise<boolean> => {
    let cur = projectRef.current;
    const dur = getProjectDuration(cur.clips);
    if (dur < 0.2) {
      notify("Añade al menos un clip antes de exportar.", "error");
      return false;
    }
    const check = await validateExportAssets(cur);
    if (!check.ok) return false;
    cur = check.project;
    const totalTasks = opts.aspects.length + (opts.includeThumbnail ? 1 : 0) + (opts.includeSrt ? 1 : 0);
    if (totalTasks === 0) return false;
    const token = beginBusy("batch");
    if (token === null) return false;
    setExportModalOpen(false);
    batchCancelRef.current = false;
    const unitWeight = 100 / totalTasks;
    const done: string[] = [];
    const failed: string[] = [];
    const failDetails: string[] = [];
    setExportPct(0);
    batchProgressRef.current = { active: true, basePct: 0, weightPct: unitWeight };
    try {
      for (let i = 0; i < opts.aspects.length; i++) {
        if (batchCancelRef.current) break;
        const aspect = opts.aspects[i];
        batchProgressRef.current = { active: true, basePct: i * unitWeight, weightPct: unitWeight };
        setExportPct(Math.round(i * unitWeight));
        notify(`Lote ${i + 1}/${opts.aspects.length}: exportando ${aspect}…`, "info");
        try {
          const adapted = adaptProjectForAspect(cur, aspect);
          const res = await api.exportStudioProject(adapted);
          done.push(`${aspect}: ${res.name}`);
        } catch (err) {
          if (batchCancelRef.current || String(err).toLowerCase().includes("cancelad")) break;
          failed.push(aspect);
          failDetails.push(`${aspect}: ${String(err)}`);
        }
      }
      if (opts.includeThumbnail && !batchCancelRef.current) {
        const idx = opts.aspects.length;
        batchProgressRef.current = { active: true, basePct: idx * unitWeight, weightPct: unitWeight };
        try {
          const thumbProj = opts.aspects.length > 0 ? adaptProjectForAspect(cur, opts.aspects[0]) : cur;
          const th = await api.exportStudioThumbnail(thumbProj, getPlayhead());
          done.push(`Portada: ${th.name}`);
        } catch (err) {
          failed.push("Portada PNG");
          failDetails.push(`Portada: ${String(err)}`);
        }
      }
      if (opts.includeSrt && !batchCancelRef.current) {
        const { cues } = collectExportableSubtitleCues(cur, resolveSubtitleTrackId(cur));
        if (cues.length > 0) {
          try {
            const baseStem = (cur.exportOptions?.fileStem?.trim() || cur.name?.trim() || "Dory_Studio")
              .replace(/[\\/:*?"<>|]/g, "_");
            await api.exportSrtFile(cues, false, `${baseStem}_Subtitulos`, cur.exportOptions?.outputDir ?? null);
            done.push("SRT exportado");
          } catch (err) {
            failed.push("SRT");
            failDetails.push(`SRT: ${String(err)}`);
          }
        } else {
          notify("Se omitió el archivo .SRT porque no hay subtítulos visibles en el rango.", "info");
        }
      }
      setExportPct(100);
      if (batchCancelRef.current) {
        notify(`Lote cancelado (${done.length} completado(s)).`, "info");
      } else if (failed.length > 0) {
        const hint = failDetails[0] ? ` (${failDetails[0]})` : "";
        const outDir = cur.exportOptions?.outputDir;
        notify(`Lote parcial: ${done.length} correcto(s), fallaron: ${failed.join(", ")}${hint}`, "error", {
          label: "Abrir carpeta",
          onClick: () => void (outDir ? api.openPath(outDir) : api.openExportsFolder()),
        });
      } else {
        const outDir = cur.exportOptions?.outputDir;
        notify(`Lote completado (${done.length} archivo(s)): ${done.map((d) => d.split(":")[0]).join(" · ")}.`, "ok", {
          label: "Abrir carpeta",
          onClick: () => void (outDir ? api.openPath(outDir) : api.openExportsFolder()),
        });
        void notifyDesktop("Dory Studio — Lote completado", `${done.length} archivo(s) exportados.`);
      }
      return failed.length === 0;
    } finally {
      batchProgressRef.current = { active: false, basePct: 0, weightPct: 100 };
      batchCancelRef.current = false;
      endBusy(token, true);
    }
  };

  const exportGifClip = async (): Promise<boolean> => {
    let cur = projectRef.current;
    if (getProjectDuration(cur.clips) < 0.2) {
      notify("Añade al menos un clip antes de exportar.", "error");
      return false;
    }
    const check = await validateExportAssets(cur);
    if (!check.ok) return false;
    cur = check.project;
    const token = beginBusy("gif");
    if (token === null) return false;
    setExportModalOpen(false);
    setExportPct(1);
    try {
      const res = await api.exportStudioGif(cur);
      notify(`GIF exportado: ${res.name} (${formatBytes(res.sizeBytes)})`, "ok", {
        label: "Abrir carpeta",
        onClick: () => void api.openPath(res.path),
      });
      void notifyDesktop("Dory Studio — GIF exportado", `${res.name} (${formatBytes(res.sizeBytes)})`);
      return true;
    } catch (e) {
      const msg = String(e);
      notify(msg, msg.toLowerCase().includes("cancelad") ? "info" : "error");
      return false;
    }
    finally { endBusy(token, true); }
  };

  const exportAudioClip = async (format: "mp3" | "m4a" | "wav" | "flac"): Promise<boolean> => {
    let cur = projectRef.current;
    if (getProjectDuration(cur.clips) < 0.2) {
      notify("Añade al menos un clip con audio antes de exportar.", "error");
      return false;
    }
    const check = await validateExportAssets(cur, { audioOnly: true });
    if (!check.ok) return false;
    cur = check.project;
    const token = beginBusy("audio");
    if (token === null) return false;
    setExportModalOpen(false);
    setExportPct(1);
    try {
      const res = await api.exportStudioAudio(cur, format);
      notify(`Audio exportado: ${res.name} (${formatBytes(res.sizeBytes)})`, "ok", {
        label: "Abrir carpeta",
        onClick: () => void api.openPath(res.path),
      });
      void notifyDesktop("Dory Studio — Audio exportado", `${res.name} (${formatBytes(res.sizeBytes)})`);
      return true;
    } catch (e) {
      const msg = String(e);
      notify(msg, msg.toLowerCase().includes("cancelad") ? "info" : "error");
      return false;
    }
    finally { endBusy(token, true); }
  };

  const captureThumb = async (atTimeSec?: number) => {
    let cur = projectRef.current;
    if (getProjectDuration(cur.clips) < 0.2) return;
    if (atTimeSec === undefined) {
      setThumbnailModalOpen(true);
      return;
    }
    const check = await validateExportAssets(cur);
    if (!check.ok) return;
    cur = check.project;
    const token = beginBusy("thumbnail");
    if (token === null) return;
    setThumbnailModalOpen(false);
    try {
      const res = await api.exportStudioThumbnail(cur, atTimeSec);
      notify(`Miniatura guardada: ${res.name}`, "ok", {
        label: "Abrir carpeta",
        onClick: () => void api.openPath(res.path),
      });
    } catch (e) { notify(String(e), "error"); }
    finally { endBusy(token, true); }
  };

  const applyRecipe = useCallback((recipe: "tiktok" | "class" | "meme" | "clean-audio") => {
    if (recipe === "tiktok") {
      setSafeZones(true);
      commitFn((c) => ({
        ...c,
        aspect: "9:16",
        autoDucking: true,
        subtitleStyle: {
          ...c.subtitleStyle,
          textColor: "#FFFFFF",
          highlightColor: "#FFE600",
          outlineColor: "#000000",
          outlineWidth: 4,
          bgBox: false,
          bold: true,
          uppercase: true,
          fontSize: 38,
          animation: "elastic",
          karaoke: true,
          position: "center",
        },
      }));
      notify("Receta TikTok / Reel lista: 9:16, zona segura, ducking y subtítulos dinámicos.");
    } else if (recipe === "class") {
      applyAutoCutStyle("natural");
      commitFn((c) => ({
        ...c,
        enhanceVoice: true,
        normalizeLufs: true,
        autoDucking: true,
        subtitleStyle: {
          ...c.subtitleStyle,
          textColor: "#F8F8F2",
          highlightColor: "#FFE600",
          outlineColor: "#000000",
          outlineWidth: 2,
          bgBox: true,
          bold: false,
          uppercase: false,
          fontSize: 26,
          animation: "fade",
          karaoke: false,
          position: "bottom",
        },
      }));
      notify("Receta Clase / Expo lista: voz clara, volumen nivelado y subtítulos limpios.");
    } else if (recipe === "meme") {
      setSafeZones(true);
      commitFn((c) => ({
        ...c,
        autoDucking: true,
        subtitleStyle: {
          ...c.subtitleStyle,
          textColor: "#FFFFFF",
          highlightColor: "#FFE600",
          outlineColor: "#000000",
          outlineWidth: 4,
          bgBox: false,
          bold: true,
          uppercase: true,
          fontSize: 38,
          animation: "elastic",
          karaoke: true,
        },
      }));
      notify("Receta Humor / Meme lista. Usa Más → Zoom dramático o Censurar («Piiii»).");
    } else {
      commitFn((c) => ({
        ...c,
        enhanceVoice: true,
        normalizeLufs: true,
        autoDucking: true,
      }));
      notify("Audio pro activado: limpieza de voz, nivelación y ducking.");
    }
  }, [applyAutoCutStyle, commitFn, notify]);

  const addTrack = (kind: "video" | "audio" | "text" | "subtitle") => {
    commitFn((cur) => {
      const count = cur.tracks.filter((t) => t.kind === kind).length + 1;
      const prefix = kind === "video" ? "V" : kind === "audio" ? "A" : kind === "text" ? "T" : "S";
      const id = `${prefix.toLowerCase()}${count}-${Date.now().toString(36).slice(-2)}`;
      const track = { id, label: `${prefix}${count}`, kind, muted: false, hidden: false, locked: false };
      setActiveTrackId(id);
      return { ...cur, tracks: kind === "video" ? [track, ...cur.tracks] : [...cur.tracks, track] };
    });
  };

  const canExportGif = project.clips.some((c) => c.kind === "video" || c.kind === "image");
  const canExportAudio = project.clips.some(
    (c) => !c.muted && (c.kind === "audio" || (c.kind === "video" && c.hasEmbeddedAudio))
  );
  const canExportMedia = canExportGif || canExportAudio;
  const hasRange = project.rangeIn !== null && project.rangeIn !== undefined
    || project.rangeOut !== null && project.rangeOut !== undefined;
  const busyLabel: Record<string, string> = {
    export: "Exportando video MP4…",
    batch: "Exportando varios formatos…",
    whisper: "Generando subtítulos…",
    autocut: "Buscando silencios…",
    hook: "Buscando el mejor inicio…",
    sfx: "Creando efecto de sonido…",
    reframe: "Siguiendo el rostro en el video…",
    bgremove: "Quitando el fondo…",
    beats: "Detectando el ritmo…",
    proxy: "Creando copias ligeras (modo fluido)…",
    scenes: "Analizando cambios de escena…",
    gif: "Creando GIF…",
    audio: "Exportando audio…",
    thumbnail: "Guardando miniatura…",
    "ai-whisper": "Instalando subtítulos automáticos…",
    "ai-opencv": "Instalando seguimiento de rostro…",
    "ai-bgmodel": "Descargando mejora para quitar fondo…",
  };

  const installAiOpencv = async () => {
    const token = beginBusy("ai-opencv");
    if (token === null) return;
    setExportPct(15);
    try {
      const res = await api.installOpencv();
      setHasOpencv(true);
      notify(res.message);
    } catch (e) {
      const msg = String(e);
      notify(msg, msg.toLowerCase().includes("cancelad") ? "info" : "error");
    }
    finally { endBusy(token, true); }
  };

  const installAiBgModel = async () => {
    const token = beginBusy("ai-bgmodel");
    if (token === null) return;
    setExportPct(10);
    try {
      const res = await api.installBgModel();
      setHasBgModel(true);
      notify(res.message);
    } catch (e) {
      const msg = String(e);
      notify(msg, msg.toLowerCase().includes("cancelad") ? "info" : "error");
    }
    finally { endBusy(token, true); }
  };

  const applySubEmojis = () => {
    const res = applyContextualEmojis(projectRef.current.clips, lockedTrackIds);
    if (res.changed === 0) return notify("No se encontraron frases nuevas para añadir emojis.");
    commitFn((c) => ({ ...c, clips: applyContextualEmojis(c.clips, new Set(c.tracks.filter((t) => t.locked).map((t) => t.id))).clips }));
    notify(`Emojis añadidos en ${res.changed} subtítulo(s).`);
  };

  const applySubEmphasis = () => {
    const res = applySmartEmphasis(projectRef.current.clips, lockedTrackIds);
    if (res.changed === 0) return notify("No se encontraron palabras nuevas para destacar.");
    commitFn((c) => ({ ...c, clips: applySmartEmphasis(c.clips, new Set(c.tracks.filter((t) => t.locked).map((t) => t.id))).clips }));
    notify(`Palabras destacadas en ${res.changed} subtítulo(s).`);
  };

  const ensureSfxTrack = (cur: StudioProject): { tracks: StudioProject["tracks"]; trackId: string } => {
    const existing = cur.tracks.find((t) => t.kind === "audio" && t.label.toLowerCase().includes("sfx"));
    if (existing) return { tracks: cur.tracks, trackId: existing.id };
    const id = `a-sfx-${Date.now().toString(36).slice(-3)}`;
    return {
      tracks: [...cur.tracks, { id, label: "SFX", kind: "audio", muted: false, hidden: false, locked: false }],
      trackId: id,
    };
  };

  const addSfxAtPlayhead = async (kind: "whoosh" | "pop" | "click" | "bass-hit" | "riser" | "bleep") => {
    const existingSfxTrack = projectRef.current.tracks.find((t) => t.kind === "audio" && t.label.toLowerCase().includes("sfx"));
    if (existingSfxTrack?.locked) return notify("La pista SFX está bloqueada.", "error");
    const token = beginBusy("sfx");
    if (token === null) return;
    try {
      const asset = await api.generateSfxAsset(kind);
      const t = Math.max(0, getPlayhead() - (kind === "riser" ? asset.duration * 0.9 : 0));
      commitFn((cur) => {
        const { tracks, trackId } = ensureSfxTrack(cur);
        const clip: StudioClip = {
          id: makeClipId("aud"),
          trackId,
          kind: "audio",
          name: `SFX · ${asset.label}`,
          src: asset.path,
          isSfx: true,
          audioRole: "sfx",
          text: "",
          timelineStart: Number(t.toFixed(3)),
          duration: asset.duration,
          sourceStart: 0,
          sourceDuration: asset.duration,
          speed: 1,
          volume: 0.65,
          muted: false,
          hasEmbeddedAudio: false,
          scale: 1, posX: 50, posY: 50, opacity: 1, color: "#FFFFFF", fontSize: 32, words: [],
          ...DEFAULT_CLIP_FX,
        };
        return { ...cur, tracks, clips: [...cur.clips, clip] };
      });
      notify(`SFX ${asset.label} añadido.`);
    } catch (e) { notify(String(e), "error"); }
    finally { endBusy(token); }
  };

  const autoSfxOnCuts = async () => {
    const cur = projectRef.current;
    const primaryTrack = resolvePrimaryVideoTrackId(cur) ?? "v1";
    const cuts = cur.clips
      .filter((c) => c.trackId === primaryTrack && (c.kind === "video" || c.kind === "image") && c.timelineStart > 0.15)
      .map((c) => Number(c.timelineStart.toFixed(2)))
      .sort((a, b) => a - b);
    const unique: number[] = [];
    for (const t of cuts) {
      if (unique.length === 0 || t - unique[unique.length - 1] > 0.35) unique.push(t);
    }
    if (unique.length === 0) return notify("No hay cortes visuales en la pista principal para sonorizar.");
    const existingSfxTrack = cur.tracks.find((t) => t.kind === "audio" && t.label.toLowerCase().includes("sfx"));
    if (existingSfxTrack?.locked) return notify("La pista SFX está bloqueada.", "error");
    const token = beginBusy("sfx");
    if (token === null) return;
    const startEpoch = projectEpochRef.current;
    try {
      const asset = await api.generateSfxAsset("whoosh");
      if (projectEpochRef.current !== startEpoch) return;
      let addedCount = 0;
      commitFn((latest) => {
        const { tracks, trackId } = ensureSfxTrack(latest);
        const existing = latest.clips.filter((c) => c.trackId === trackId);
        const added: StudioClip[] = [];
        for (const cutT of unique) {
          if (existing.some((e) => Math.abs(e.timelineStart - cutT) < 0.35)) continue;
          added.push({
            id: makeClipId("aud"),
            trackId,
            kind: "audio",
            name: `SFX · ${asset.label}`,
            src: asset.path,
            isSfx: true,
            audioRole: "sfx",
            text: "",
            timelineStart: Math.max(0, Number((cutT - asset.duration * 0.45).toFixed(3))),
            duration: asset.duration,
            sourceStart: 0,
            sourceDuration: asset.duration,
            speed: 1,
            volume: 0.45,
            muted: false,
            hasEmbeddedAudio: false,
            scale: 1, posX: 50, posY: 50, opacity: 1, color: "#FFFFFF", fontSize: 32, words: [],
            ...DEFAULT_CLIP_FX,
          });
        }
        addedCount = added.length;
        return added.length > 0 ? { ...latest, tracks, clips: [...latest.clips, ...added] } : latest;
      });
      notify(addedCount > 0 ? `SFX automáticos colocados en ${addedCount} corte(s).` : "Los cortes ya tienen SFX.");
    } catch (e) { notify(String(e), "error"); }
    finally { endBusy(token); }
  };

  const autoSfxOnBeats = async () => {
    const cur = projectRef.current;
    const existingSfxTrack = cur.tracks.find((t) => t.kind === "audio" && t.label.toLowerCase().includes("sfx"));
    if (existingSfxTrack?.locked) return notify("La pista SFX está bloqueada.", "error");
    const rawBeats = collectActiveBeatTimes(cur);
    const MAX_AUTO_BEATS = 60;
    const beats: number[] = [];
    for (const bt of rawBeats) {
      if (beats.length === 0 || bt - beats[beats.length - 1] >= 0.5) {
        beats.push(bt);
        if (beats.length >= MAX_AUTO_BEATS) break;
      }
    }
    if (beats.length === 0) return notify("Detecta primero las marcas de ritmo en una pista activa.");
    const token = beginBusy("sfx");
    if (token === null) return;
    const startEpoch = projectEpochRef.current;
    try {
      const asset = await api.generateSfxAsset("bass-hit");
      if (projectEpochRef.current !== startEpoch) return;
      let addedCount = 0;
      commitFn((latest) => {
        const { tracks, trackId } = ensureSfxTrack(latest);
        const existing = latest.clips.filter((c) => c.trackId === trackId);
        const added: StudioClip[] = [];
        for (const bt of beats) {
          if (existing.some((e) => Math.abs(e.timelineStart - bt) < 0.25)) continue;
          added.push({
            id: makeClipId("aud"),
            trackId,
            kind: "audio",
            name: `SFX · ${asset.label}`,
            src: asset.path,
            isSfx: true,
            audioRole: "sfx",
            text: "",
            timelineStart: Math.max(0, Number(bt.toFixed(3))),
            duration: asset.duration,
            sourceStart: 0,
            sourceDuration: asset.duration,
            speed: 1,
            volume: 0.4,
            muted: false,
            hasEmbeddedAudio: false,
            scale: 1, posX: 50, posY: 50, opacity: 1, color: "#FFFFFF", fontSize: 32, words: [],
            ...DEFAULT_CLIP_FX,
          });
        }
        addedCount = added.length;
        return added.length > 0 ? { ...latest, tracks, clips: [...latest.clips, ...added] } : latest;
      });
      const capNote = rawBeats.length > beats.length ? ` (limitado a ${MAX_AUTO_BEATS} golpes para mantener rendimiento)` : "";
      notify(addedCount > 0 ? `${addedCount} impacto(s) añadidos al ritmo${capNote}.` : "Los golpes ya tienen efecto.");
    } catch (e) { notify(String(e), "error"); }
    finally { endBusy(token); }
  };

  const changeClipSpeed = (clipId: string, nextSpeed: number) => {
    const safeSpeed = Math.min(2, Math.max(0.5, Number(nextSpeed.toFixed(2))));
    const curCheck = projectRef.current;
    const targetCheck = curCheck.clips.find((c) => c.id === clipId);
    if (targetCheck?.linkedClipId) {
      const linkedCheck = curCheck.clips.find((c) => c.id === targetCheck.linkedClipId);
      if (linkedCheck && lockedTrackIds.has(linkedCheck.trackId)) {
        return notify("El clip enlazado está en una pista bloqueada.", "error");
      }
    }
    commitFn((latest) => {
      const target = latest.clips.find((c) => c.id === clipId);
      if (!target) return latest;
      const locked = new Set(latest.tracks.filter((t) => t.locked).map((t) => t.id));
      if (locked.has(target.trackId)) return latest;
      const oldDur = target.duration;
      const oldEnd = target.timelineStart + oldDur;
      const nextDur = recalcDurationForSpeed(target, safeSpeed);
      const delta = Number((nextDur - oldDur).toFixed(3));
      const linked = target.linkedClipId ? latest.clips.find((c) => c.id === target.linkedClipId) : undefined;
      const shouldRipple = target.trackId === "v1" && Math.abs(delta) > 0.005;
      const speedRatio = oldDur / Math.max(0.01, nextDur);

      const nextClips = latest.clips.map((c) => {
        if (c.id === target.id) {
          const fades = clampFadesForDuration(c.fadeIn, c.fadeOut, nextDur);
          return {
            ...c,
            speed: safeSpeed,
            duration: nextDur,
            fadeIn: fades.fadeIn,
            fadeOut: fades.fadeOut,
            beats: c.beats ? c.beats.map((b) => Number((b / speedRatio).toFixed(2))) : c.beats,
            keyframes: scaleKeyframesForDuration(c.keyframes, oldDur, nextDur),
          };
        }
        if (linked && c.id === linked.id && !locked.has(c.trackId)) {
          const lDur = recalcDurationForSpeed(c, safeSpeed);
          const lRatio = c.duration / Math.max(0.01, lDur);
          const lFades = clampFadesForDuration(c.fadeIn, c.fadeOut, lDur);
          return {
            ...c,
            speed: safeSpeed,
            duration: lDur,
            fadeIn: lFades.fadeIn,
            fadeOut: lFades.fadeOut,
            beats: c.beats ? c.beats.map((b) => Number((b / lRatio).toFixed(2))) : c.beats,
            keyframes: scaleKeyframesForDuration(c.keyframes, c.duration, lDur),
          };
        }
        if (c.kind === "subtitle" && shouldRipple && !locked.has(c.trackId) && c.timelineStart >= target.timelineStart - 0.01 && c.timelineStart < oldEnd - 0.01) {
          const ratio = nextDur / Math.max(0.01, oldDur);
          const relS = c.timelineStart - target.timelineStart;
          return {
            ...c,
            timelineStart: Number((target.timelineStart + relS * ratio).toFixed(3)),
            duration: Math.max(0.25, Number((c.duration * ratio).toFixed(3))),
            words: c.words.map((w) => ({
              ...w,
              start: Number((w.start * ratio).toFixed(3)),
              end: Number((w.end * ratio).toFixed(3)),
            })),
          };
        }
        if (shouldRipple && !locked.has(c.trackId) && c.timelineStart >= oldEnd - 0.02) {
          return { ...c, timelineStart: Math.max(0, Number((c.timelineStart + delta).toFixed(3))) };
        }
        return c;
      });
      const remapBound = (v: number | null | undefined): number | null | undefined => {
        if (v === null || v === undefined || !shouldRipple) return v;
        if (v >= oldEnd - 0.02) return Math.max(0, Number((v + delta).toFixed(3)));
        if (v > target.timelineStart) {
          const ratio = nextDur / Math.max(0.01, oldDur);
          return Math.max(0, Number((target.timelineStart + (v - target.timelineStart) * ratio).toFixed(3)));
        }
        return v;
      };
      const remIn = remapBound(latest.rangeIn);
      const remOut = remapBound(latest.rangeOut);
      const invRange =
        remIn !== null && remIn !== undefined && remOut !== null && remOut !== undefined && remOut <= remIn + 0.1;
      return {
        ...latest,
        clips: nextClips,
        beatMarkers: shouldRipple
          ? latest.beatMarkers.map((b) => (b >= oldEnd - 0.02 ? Math.max(0, Number((b + delta).toFixed(3))) : b))
          : latest.beatMarkers,
        chapters: shouldRipple ? shiftChaptersForInsert(latest.chapters, oldEnd, delta) : latest.chapters,
        blurRegions: shouldRipple ? shiftBlurRegionsForInsert(latest.blurRegions, oldEnd, delta) : latest.blurRegions,
        rangeIn: invRange ? null : remIn,
        rangeOut: invRange ? null : remOut,
      };
    }, `speed-${clipId}`);
  };

  const applySpeedRamp = (presetId: SpeedRampId) => {
    const cur = projectRef.current;
    const sel = cur.clips.find((c) => c.id === selectedClipId);
    if (!sel || sel.kind !== "video") return;
    if (lockedTrackIds.has(sel.trackId)) return notify("La pista está bloqueada.", "error");
    const linked = sel.linkedClipId ? cur.clips.find((c) => c.id === sel.linkedClipId) : undefined;
    if (linked && lockedTrackIds.has(linked.trackId)) {
      return notify("El audio vinculado está en una pista bloqueada.", "error");
    }
    const segs = buildSpeedRampClips(sel, presetId);
    if (segs.length <= 1) {
      const minLabel = presetId === "hero" ? "3.0 s" : presetId === "flash" ? "2.8 s" : "0.9 s";
      return notify(`El clip es demasiado corto para aplicar esta rampa (mín. ${minLabel}).`, "error");
    }
    const linkedSegs = linked ? buildSpeedRampClips(linked, presetId) : [];
    const linkMatches = Boolean(linked && linkedSegs.length === segs.length);
    if (linked && linkMatches) {
      for (let i = 0; i < segs.length; i++) {
        segs[i].linkedClipId = linkedSegs[i].id;
        linkedSegs[i].linkedClipId = segs[i].id;
      }
    }
    const oldEnd = sel.timelineStart + sel.duration;
    const newEnd = segs[segs.length - 1].timelineStart + segs[segs.length - 1].duration;
    const delta = Number((newEnd - oldEnd).toFixed(3));
    const shouldRipple = sel.trackId === "v1" && Math.abs(delta) > 0.005;

    const baseSpeed = Math.max(0.5, sel.speed || 1);
    const mapTimeThroughRamp = (tlTime: number): number => {
      if (tlTime <= sel.timelineStart) return tlTime;
      if (tlTime >= oldEnd) return tlTime + delta;
      const origSrcOffset = (tlTime - sel.timelineStart) * baseSpeed;
      let accSrc = 0;
      for (const seg of segs) {
        const segSrc = seg.duration * Math.max(0.5, seg.speed || 1);
        if (origSrcOffset <= accSrc + segSrc || seg === segs[segs.length - 1]) {
          const frac = Math.max(0, Math.min(1, (origSrcOffset - accSrc) / Math.max(0.001, segSrc)));
          return seg.timelineStart + frac * seg.duration;
        }
        accSrc += segSrc;
      }
      return tlTime;
    };

    commitFn((latest) => {
      const locked = new Set(latest.tracks.filter((t) => t.locked).map((t) => t.id));
      const nextClips = latest.clips.flatMap((c) => {
        if (c.id === sel.id) return segs;
        if (linked && c.id === linked.id) {
          return linkMatches ? linkedSegs : [{ ...c, linkedClipId: undefined }];
        }
        if (c.kind === "subtitle" && shouldRipple && !locked.has(c.trackId) && c.timelineStart + c.duration > sel.timelineStart + 0.01 && c.timelineStart < oldEnd - 0.01) {
          const ns = mapTimeThroughRamp(c.timelineStart);
          const ne = mapTimeThroughRamp(c.timelineStart + c.duration);
          const nDur = Math.max(0.25, Number((ne - ns).toFixed(3)));
          return [{
            ...c,
            timelineStart: Number(ns.toFixed(3)),
            duration: nDur,
            words: c.words.map((w) => {
              const ws = Math.max(0, Number((mapTimeThroughRamp(c.timelineStart + w.start) - ns).toFixed(3)));
              const we = Math.max(ws + 0.05, Number((mapTimeThroughRamp(c.timelineStart + w.end) - ns).toFixed(3)));
              return { ...w, start: ws, end: we };
            }),
          }];
        }
        if (shouldRipple && !locked.has(c.trackId) && c.timelineStart >= oldEnd - 0.02) {
          return [{ ...c, timelineStart: Math.max(0, Number((c.timelineStart + delta).toFixed(3))) }];
        }
        return [c];
      });
      const remIn =
        shouldRipple && latest.rangeIn !== null && latest.rangeIn !== undefined
          ? Math.max(0, Number(mapTimeThroughRamp(latest.rangeIn).toFixed(3)))
          : latest.rangeIn;
      const remOut =
        shouldRipple && latest.rangeOut !== null && latest.rangeOut !== undefined
          ? Math.max(0, Number(mapTimeThroughRamp(latest.rangeOut).toFixed(3)))
          : latest.rangeOut;
      const invRange =
        remIn !== null && remIn !== undefined && remOut !== null && remOut !== undefined && remOut <= remIn + 0.1;
      return {
        ...latest,
        clips: nextClips,
        beatMarkers: shouldRipple
          ? latest.beatMarkers.map((b) => (b >= oldEnd - 0.02 ? Math.max(0, Number((b + delta).toFixed(3))) : b))
          : latest.beatMarkers,
        chapters: shouldRipple ? shiftChaptersForInsert(latest.chapters, oldEnd, delta) : latest.chapters,
        blurRegions: shouldRipple ? shiftBlurRegionsForInsert(latest.blurRegions, oldEnd, delta) : latest.blurRegions,
        rangeIn: invRange ? null : remIn,
        rangeOut: invRange ? null : remOut,
      };
    });
    selectSingleClip(segs[0].id);
    const shiftNote = shouldRipple ? ` · pistas sincronizadas (${delta >= 0 ? "+" : ""}${delta.toFixed(1)} s)` : "";
    notify(`Rampa "${presetId}" aplicada en ${segs.length} tramos${shiftNote}.`);
  };

  const runAutoReframe = async () => {
    const cur = projectRef.current;
    const sel = cur.clips.find((c) => c.id === selectedClipId);
    if (!sel || sel.kind !== "video") return notify("Selecciona un clip de video.", "error");
    if (lockedTrackIds.has(sel.trackId)) return notify("La pista está bloqueada.", "error");
    const token = beginBusy("reframe");
    if (token === null) return;
    let startEpoch = projectEpochRef.current;
    const snap = {
      id: sel.id,
      src: sel.src,
      sourceStart: sel.sourceStart,
      duration: sel.duration,
      speed: Math.max(0.5, sel.speed || 1),
      cropX: sel.cropX,
      cropY: sel.cropY,
      cropW: sel.cropW,
      cropH: sel.cropH,
      rotation: sel.rotation,
      flipH: sel.flipH,
      reversed: sel.reversed,
      aspect: cur.aspect,
    };
    try {
      const syncRes = await ensurePathsOnServer([sel.src]);
      if (!syncRes.ok) {
        if (syncRes.failedUploads.length === 0) {
          notify("El archivo de este clip no está disponible en el servidor ni en este dispositivo.", "error");
        }
        return;
      }
      if (syncRes.pathMap.size > 0) {
        startEpoch = projectEpochRef.current;
      }
      const mappedSrc = syncRes.pathMap.get(sel.src) ?? sel.src;
      snap.src = mappedSrc;
      const pts = await api.autoReframeFaces(mappedSrc, sel.sourceStart, sel.duration * snap.speed, snap.speed, {
        cropX: sel.cropX,
        cropY: sel.cropY,
        cropW: sel.cropW,
        cropH: sel.cropH,
        rotation: sel.rotation,
        flipH: sel.flipH,
      });
      if (projectEpochRef.current !== startEpoch) {
        return notify("Seguimiento descartado porque el proyecto cambió.", "info");
      }
      const live = projectRef.current.clips.find((c) => c.id === snap.id);
      if (
        !live ||
        projectRef.current.tracks.find((t) => t.id === live.trackId)?.locked ||
        live.src !== snap.src ||
        Math.abs(live.sourceStart - snap.sourceStart) > 0.02 ||
        Math.abs(live.duration - snap.duration) > 0.02 ||
        Math.abs(Math.max(0.5, live.speed || 1) - snap.speed) > 0.01 ||
        Math.abs(live.cropX - snap.cropX) > 0.002 ||
        Math.abs(live.cropY - snap.cropY) > 0.002 ||
        Math.abs(live.cropW - snap.cropW) > 0.002 ||
        Math.abs(live.cropH - snap.cropH) > 0.002 ||
        live.rotation !== snap.rotation ||
        live.flipH !== snap.flipH ||
        live.reversed !== snap.reversed ||
        projectRef.current.aspect !== snap.aspect
      ) {
        return notify("El clip o formato cambió durante el análisis. Vuelve a intentarlo.", "info");
      }
      if (pts.length === 0) return notify("No se detectó un rostro claro en este clip.", "error");
      const srcAspect = effectiveSourceAspect(live);
      const canvasAspect = resolveCanvasAspect(projectRef.current.aspect, live);
      // Cover any canvas narrower than source (9:16, 4:5, AND 1:1 square)
      const nextScale = srcAspect > canvasAspect + 0.02
        ? Math.max(live.scale, computeCoverScale(canvasAspect, srcAspect))
        : live.scale;
      const otherKfs = (live.keyframes ?? []).filter((k) => k.prop !== "posX" && k.prop !== "posY");
      const reframeKfs = pts
        .flatMap((pt) => {
          const kfTime = live.reversed
            ? Math.max(0, Number((live.duration - pt.time).toFixed(3)))
            : pt.time;
          const proj = projectFaceToCanvas({
            faceX: pt.faceX ?? 50,
            faceY: pt.faceY ?? 50,
            scale: nextScale,
            canvasAspect,
            srcAspect,
            flipH: false,
          });
          return [
            { id: makeClipId("rf"), time: kfTime, prop: "posX" as const, value: proj.posX, easing: "ease-in-out" as const },
            { id: makeClipId("rf"), time: kfTime, prop: "posY" as const, value: proj.posY, easing: "ease-in-out" as const },
          ];
        })
        .sort((a, b) => a.time - b.time);
      commitFn((latest) => ({
        ...latest,
        clips: latest.clips.map((c) =>
          c.id === live.id ? { ...c, scale: nextScale, keyframes: [...otherKfs, ...reframeKfs] } : c
        ),
      }));
      notify(`Seguimiento listo: ${pts.length} punto(s) de encuadre aplicados.`);
    } catch (e) { notify(String(e), "error"); }
    finally { endBusy(token); }
  };

  const runBgRemove = async () => {
    const cur = projectRef.current;
    const sel = cur.clips.find((c) => c.id === selectedClipId);
    if (!sel || (sel.kind !== "video" && sel.kind !== "image")) return;
    if (lockedTrackIds.has(sel.trackId)) return notify("La pista está bloqueada.", "error");
    const speed = Math.max(0.5, sel.speed || 1);
    const srcDur = sel.kind === "video" ? sel.duration * speed : 0;
    if (sel.kind === "video" && srcDur > 90.05) {
      return notify("Quitar fondo admite hasta 90 s por clip de video. Divide el clip primero.", "error");
    }
    const token = beginBusy("bgremove");
    if (token === null) return;
    let startEpoch = projectEpochRef.current;
    const snap = { id: sel.id, src: sel.src, sourceStart: sel.sourceStart, duration: sel.duration, speed };
    try {
      const syncRes = await ensurePathsOnServer([sel.src]);
      if (!syncRes.ok) {
        if (syncRes.failedUploads.length === 0) {
          notify("El archivo de este clip no está disponible en el servidor ni en este dispositivo.", "error");
        }
        return;
      }
      if (syncRes.pathMap.size > 0) {
        startEpoch = projectEpochRef.current;
      }
      const mappedSrc = syncRes.pathMap.get(sel.src) ?? sel.src;
      snap.src = mappedSrc;
      const res = await api.removeClipBackground(
        mappedSrc,
        sel.kind === "image",
        sel.sourceStart,
        srcDur
      );
      if (projectEpochRef.current !== startEpoch) {
        return notify("Recorte de fondo descartado porque el proyecto cambió.", "info");
      }
      const live = projectRef.current.clips.find((c) => c.id === snap.id);
      if (
        !live ||
        projectRef.current.tracks.find((t) => t.id === live.trackId)?.locked ||
        live.src !== snap.src ||
        Math.abs(live.sourceStart - snap.sourceStart) > 0.02 ||
        Math.abs(live.duration - snap.duration) > 0.02 ||
        Math.abs(Math.max(0.5, live.speed || 1) - snap.speed) > 0.01
      ) {
        return notify("El clip cambió mientras se quitaba el fondo. Vuelve a intentarlo.", "info");
      }
      commitFn((latest) => ({
        ...latest,
        clips: latest.clips.map((c) =>
          c.id === live.id
            ? {
                ...c,
                bgMaskPath: res.maskPath,
                bgMaskSourceStart: live.kind === "video" ? live.sourceStart : null,
                bgMaskSourceDuration: live.kind === "video" ? srcDur : null,
              }
            : c
        ),
      }));
      const modeLbl = res.modeUsed === "onnx-u2net" ? "alta precisión" : "modo rápido";
      notify(`Fondo quitado (${modeLbl}).`);
      void notifyDesktop("Dory Studio — Recorte listo", `Fondo quitado (${modeLbl}).`);
    } catch (e) { notify(String(e), "error"); }
    finally { endBusy(token); }
  };

  const handleSelectClip = useCallback((id: string | null) => {
    selectSingleClip(id);
    setCropMode(false);
  }, [selectSingleClip]);
  const handleSeek = useCallback((t: number) => setPlayhead(Math.max(0, t)), []);
  const handleToggleLinked = useCallback(() => setLinkedMode((v) => !v), []);
  const handleToggleRippleMode = useCallback(() => {
    setRippleMode((v) => {
      const next = !v;
      notify(next ? "Auto-ajustar activado: al borrar o recortar se cierran huecos." : "Huecos libres: podrás dejar espacios vacíos en la cinta.", "info");
      return next;
    });
  }, [notify]);
  const handleCloseGap = useCallback(
    (start: number, end: number, trackId: string) => {
      const cur = projectRef.current;
      if (cur.tracks.find((t) => t.id === trackId)?.locked) {
        return notify("Desbloquea la pista antes de cerrar el hueco.", "error");
      }
      const res = closeGapOnTrack(cur, start, end, trackId, getPlayhead());
      commitFn(() => res.project);
      if (res.nextPlayhead !== undefined) setPlayhead(res.nextPlayhead);
      notify(`Hueco cerrado (−${(end - start).toFixed(1)} s) y pistas sincronizadas.`);
    },
    [commitFn, notify]
  );
  const handleCompactGaps = useCallback(() => {
    const cur = projectRef.current;
    const primaryId = resolvePrimaryVideoTrackId(cur) ?? "v1";
    if (cur.tracks.find((t) => t.id === primaryId)?.locked) {
      return notify(`Desbloquea la pista principal (${primaryId.toUpperCase()}) antes de ajustar la cinta.`, "error");
    }
    const res = compactTrackGaps(cur, primaryId, getPlayhead());
    if (res.gapCount === 0) return notify("La cinta principal no tiene huecos vacíos.", "info");
    commitFn(() => res.project);
    if (res.nextPlayhead !== undefined) setPlayhead(res.nextPlayhead);
    notify(`Cinta ajustada: ${res.gapCount} hueco(s) cerrados (−${res.removedSec.toFixed(1)} s).`);
  }, [commitFn, notify]);
  const handleRippleTrimCommit = useCallback(
    (beforeClips: StudioClip[], afterClips: StudioClip[], removedRange: [number, number]) => {
      lastCommitRef.current = null;
      const cur = projectRef.current;
      const primaryId = resolvePrimaryVideoTrackId(cur) ?? "v1";
      const trimmedBase: StudioProject = { ...cur, clips: afterClips };
      const synced = applyRangesToProject(trimmedBase, [removedRange], {
        primaryTrackId: primaryId,
        microFadeSec: Math.max(0.02, autoCutMicroFade),
        playhead: getPlayhead(),
        syncLinked: linkedMode,
      });
      pastRef.current = [...pastRef.current.slice(-29), { ...cur, clips: beforeClips }];
      futureRef.current = [];
      pastRevsRef.current = [...pastRevsRef.current.slice(-29), contentRevRef.current];
      contentRevRef.current = nextRevSeqRef.current++;
      futureRevsRef.current = [];
      setPast(pastRef.current);
      setFuture([]);
      projectEpochRef.current += 1;
      projectRef.current = synced.project;
      setProject(synced.project);
      if (synced.nextPlayhead !== undefined) setPlayhead(synced.nextPlayhead);
      setDirty(true);
      notify(`Recortado y ajustado (−${(removedRange[1] - removedRange[0]).toFixed(2)} s).`);
    },
    [autoCutMicroFade, linkedMode, notify]
  );
  const handleUpdateClipsLive = useCallback(
    (clips: StudioClip[]) => setProject((prev) => ({ ...prev, clips })),
    []
  );
  const handleCommitClips = useCallback((beforeClips: StudioClip[], afterClips: StudioClip[]) => {
    lastCommitRef.current = null;
    const cur = projectRef.current;
    pastRef.current = [...pastRef.current.slice(-29), { ...cur, clips: beforeClips }];
    futureRef.current = [];
    pastRevsRef.current = [...pastRevsRef.current.slice(-29), contentRevRef.current];
    contentRevRef.current = nextRevSeqRef.current++;
    futureRevsRef.current = [];
    setPast(pastRef.current);
    setFuture([]);
    const next = { ...cur, clips: afterClips };
    projectEpochRef.current += 1;
    projectRef.current = next;
    setProject(next);
    setDirty(true);
  }, []);
  const handleReorderTracks = useCallback(
    (nextTracks: StudioProject["tracks"]) => commitFn((c) => ({ ...c, tracks: nextTracks })),
    [commitFn]
  );
  const handleToggleTrack = useCallback(
    (trackId: string, field: "muted" | "hidden" | "locked" | "solo") =>
      commitFn((c) => ({
        ...c,
        tracks: c.tracks.map((t) => (t.id === trackId ? { ...t, [field]: !t[field] } : t)),
      })),
    [commitFn]
  );
  const handleRenameTrack = useCallback(
    (trackId: string, label: string) =>
      commitFn((c) => ({
        ...c,
        tracks: c.tracks.map((t) => (t.id === trackId ? { ...t, label } : t)),
      })),
    [commitFn]
  );
  const executeDeleteTrack = useCallback(
    (trackId: string) => {
      let nextProj: StudioProject | null = null;
      let blocked = false;
      commitFn((c) => {
        const target = c.tracks.find((t) => t.id === trackId);
        if (!target) return c;
        if (target.locked) {
          blocked = true;
          return c;
        }
        const removedIds = new Set(c.clips.filter((cl) => cl.trackId === trackId).map((cl) => cl.id));
        const survivingClips = c.clips
          .filter((cl) => cl.trackId !== trackId)
          .map((cl) => (cl.linkedClipId && removedIds.has(cl.linkedClipId) ? { ...cl, linkedClipId: undefined } : cl));
        nextProj = {
          ...c,
          tracks: c.tracks.filter((t) => t.id !== trackId),
          clips: survivingClips,
        };
        return nextProj;
      });
      if (blocked) {
        notify("Desbloquea la pista antes de eliminarla.", "error");
        return;
      }
      if (nextProj) pruneSelectionFor(nextProj);
      if (activeTrackId === trackId) setActiveTrackId("v1");
    },
    [commitFn, notify, pruneSelectionFor, activeTrackId]
  );

  const handleDeleteTrack = useCallback(
    (trackId: string) => {
      const cur = projectRef.current;
      const target = cur.tracks.find((t) => t.id === trackId);
      if (!target) return;
      if (target.locked) {
        notify("Desbloquea la pista antes de eliminarla.", "error");
        return;
      }
      if (cur.clips.some((cl) => cl.trackId === trackId)) {
        setPendingDeleteTrackId(trackId);
        return;
      }
      executeDeleteTrack(trackId);
    },
    [executeDeleteTrack, notify]
  );
  const handleClearBeats = useCallback(
    () =>
      commitFn((c) => ({
        ...c,
        beatMarkers: [],
        clips: c.clips.map((cl) => (cl.beats ? { ...cl, beats: undefined } : cl)),
      })),
    [commitFn]
  );
  const handleClearRange = useCallback(
    () => commitFn((c) => ({ ...c, rangeIn: null, rangeOut: null })),
    [commitFn]
  );

  const requestCloseStudio = useCallback(() => {
    if (dirtyRef.current || busyRef.current !== null || isRecordingVoiceRef.current) {
      setConfirmCloseOpen(true);
      return;
    }
    allowCloseRef.current = true;
    void win.close();
  }, [win]);

  const confirmDiscardAndClose = useCallback(async () => {
    setConfirmCloseOpen(false);
    if (busyRef.current !== null) {
      await api.cancelHeavyJob().catch(() => {});
    }
    allowCloseRef.current = true;
    void win.close();
  }, [win]);

  const timelineActionsRef = useRef({
    addTrack,
    deleteSelected,
    freezeFrameAtPlayhead,
    runBeatDetect,
    runAutoCut,
    detectHook,
    captureThumb,
    toggleVoiceover,
  });
  timelineActionsRef.current = {
    addTrack,
    deleteSelected,
    freezeFrameAtPlayhead,
    runBeatDetect,
    runAutoCut,
    detectHook,
    captureThumb,
    toggleVoiceover,
  };

  const handleAddTrack = useCallback((k: "video" | "audio" | "text" | "subtitle") => timelineActionsRef.current.addTrack(k), []);
  const handleDeleteClip = useCallback(() => timelineActionsRef.current.deleteSelected(false), []);
  const handleRippleDeleteClip = useCallback(() => timelineActionsRef.current.deleteSelected(true), []);
  const handleFreezeFrame = useCallback(() => void timelineActionsRef.current.freezeFrameAtPlayhead(), []);
  const handleDetectBeats = useCallback(() => void timelineActionsRef.current.runBeatDetect(), []);
  const handleAutoCut = useCallback(() => void timelineActionsRef.current.runAutoCut(), []);
  const handleDetectHook = useCallback(() => void timelineActionsRef.current.detectHook(), []);
  const handleCaptureThumb = useCallback(() => void timelineActionsRef.current.captureThumb(), []);
  const handleToggleVoiceover = useCallback(() => void timelineActionsRef.current.toggleVoiceover(), []);

  const handleSplitterKey = useCallback(
    (panel: "left" | "right" | "timeline", e: React.KeyboardEvent) => {
      if (e.key === "Home") {
        e.preventDefault();
        e.stopPropagation();
        resetPanel(panel);
        return;
      }
      const step = e.shiftKey ? 32 : 12;
      if (panel === "left" && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
        e.preventDefault();
        e.stopPropagation();
        nudgePanel("left", e.key === "ArrowRight" ? step : -step);
      } else if (panel === "right" && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
        e.preventDefault();
        e.stopPropagation();
        nudgePanel("right", e.key === "ArrowLeft" ? step : -step);
      } else if (panel === "timeline" && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
        e.preventDefault();
        e.stopPropagation();
        nudgePanel("timeline", e.key === "ArrowUp" ? step : -step);
      }
    },
    [nudgePanel, resetPanel]
  );

  const leftPanelEl = (isSheet: boolean) => (
        <StudioLeftPanel
          tab={tab} project={project} selectedClip={selectedClip} selectedTrackLocked={selectedTrackLocked}
          activeTrackId={activeTrackId} fonts={fonts} busy={busy} busyAutoEnhance={busyAutoEnhance}
          subProgress={subProgress} subElapsedSec={subElapsedSec}
          subLang={subLang} maxWords={maxWords}
          widthPx={layout.leftWidth}
          mobileSheet={isSheet}
          onTabChange={(t) => { setTab(t); if (t !== "color") setCompareColor(false); }}
          onAddMedia={addMedia}
          onApplyRecipe={applyRecipe}
          onImportFavorite={(path, kind) => void importMediaPath(path, { forcedKind: kind })}
          onAddTextPreset={addTextPreset}
          onAddSticker={addSticker}
          onPickWatermark={() => void pickWatermark()}
          onUpdateWatermark={updateWatermark}
          onSelectClip={selectSingleClip} onSeek={setPlayhead}
          onUpdateProject={(patch) => commitFn((c) => ({ ...c, ...patch }), `proj-${Object.keys(patch).sort().join(",")}`)}
          onUpdateClipColor={updateClipColor}
          onAutoEnhanceClip={(id) => void handleAutoEnhanceClip(id)}
          onUpdateSubStyle={(patch: Partial<StudioSubStyle>) => commitFn((c) => ({ ...c, subtitleStyle: { ...c.subtitleStyle, ...patch } }), `sub-${Object.keys(patch).sort().join(",")}`)}
          onCompareColorChange={setCompareColor}
          onLangChange={setSubLang} onMaxWordsChange={setMaxWords}
          onAutoSubs={() => runAutoSubs()} fillerCount={fillerRanges.length} onRemoveFillers={removeFillers}
          onCutSubClip={cutSubClipFromVideo}
          onDeleteSubLine={handleDeleteSubLine}
          onClearSubs={handleClearSubTrack}
          onImportSrt={importSrt} onExportSrt={exportSrt}
          onExportTxt={() => void exportTranscriptTxt()}
          onReplaceSubText={replaceSubText}
          onApplySubEmojis={applySubEmojis}
          onApplySubEmphasis={applySubEmphasis}
          onAddSfx={(k) => void addSfxAtPlayhead(k)}
          onAutoSfxCuts={() => void autoSfxOnCuts()}
          onAutoSfxBeats={() => void autoSfxOnBeats()}
          onPickLut={() => void pickLut()}
          presets={presets} onSavePreset={savePreset} onApplyPreset={applyPreset} onDeletePreset={deletePreset}
          isRecordingVoice={isRecordingVoice} voiceCountdown={voiceCountdown} voiceElapsed={voiceElapsed}
          micLevel={micLevel} micClipping={micClipping} busyVoiceover={busyVoiceover}
          hasWhisper={hasWhisper} hasOpencv={hasOpencv} hasBgModel={hasBgModel}
          onInstallOpencv={() => void installAiOpencv()}
          onInstallBgModel={() => void installAiBgModel()}
          colorScopeOverride={colorScopeOverride}
          onCancelSubtitles={() => void cancelActiveTask()}
          activeSid={activeSid}
          missingPaths={missingPaths}
          localUrlMap={localUrlMap}
          localOnlyPaths={localOnlyPaths}
          externalDropZone={extDropZone}
          onBeginDrag={beginDrag}
          onRemoveBinAsset={(src) => {
            const next = { ...projectRef.current, mediaBin: (projectRef.current.mediaBin ?? []).filter((a) => a.src !== src) };
            commitFn((c) => ({ ...c, mediaBin: (c.mediaBin ?? []).filter((a) => a.src !== src) }));
            void verifyMediaPaths(next);
          }}
          onRelinkAsset={(oldSrc) => openRelinkModal(oldSrc)}
          onToggleVoiceover={() => void toggleVoiceover()}
          onAddSubLine={() => {
            const cur = projectRef.current;
            const targetSubTrackId = resolveSubtitleTrackId(cur);
            if (cur.tracks.find((t) => t.id === targetSubTrackId)?.locked) {
              return notify("La pista de subtítulos seleccionada está bloqueada.", "error");
            }
            const ensured = ensureTrackForKind(cur, "subtitle");
            const trackId = ensured.tracks.some((t) => t.id === targetSubTrackId) ? targetSubTrackId : ensured.trackId;
            const c: StudioClip = {
              id: makeClipId("sub"), trackId, kind: "subtitle", name: "Subtítulo", src: "",
              text: "Nuevo subtítulo", timelineStart: Number(getPlayhead().toFixed(2)), duration: 2.5,
              sourceStart: 0, sourceDuration: 0, speed: 1, volume: 1, muted: false, hasEmbeddedAudio: false,
              scale: 1, posX: 50, posY: 85, opacity: 1, color: "#FFFFFF", fontSize: 34, words: [],
              ...DEFAULT_CLIP_FX,
            };
            commitProject({ ...cur, tracks: ensured.tracks, clips: [...cur.clips, c] });
            selectSingleClip(c.id);
          }}
        />
  );

  const previewEl = (
        <StudioPreview
          project={project} selectedClipId={selectedClipId} selectedBlurId={selectedBlurId} cropMode={cropMode} playing={playing}
          looping={looping} playbackRate={playbackRate}
          compareOriginal={compareColor}
          safeZones={safeZones} showGuides={showGuides}
          proxyMap={proxyMap}
          onProxyError={handleProxyError}
          localUrlMap={localUrlMap}
          onLocalUrlError={handleLocalUrlError}
          localOnlyPaths={localOnlyPaths}
          missingPaths={missingPaths}
          onOpenRelink={(src) => openRelinkModal(src)}
          masterVolume={masterVolume} masterMuted={masterMuted}
          dragOver={dragOver}
          internalDragOver={activeDrag?.target?.zone === "preview-canvas"}
          onTogglePlay={togglePlay}
          onToggleLoop={() => setLooping((v) => !v)}
          onChangePreviewQuality={(previewQuality) => commitFn((c) => ({ ...c, previewQuality }))}
          onSeek={(t) => setPlayhead(Math.max(0, t))}
          onImportVideo={() => void addMedia("video")}
          onSelectClip={(id) => { selectSingleClip(id); setCropMode(false); }}
          onDeselectAll={() => { selectSingleClip(null); setSelectedBlurId(null); setCropMode(false); }}
          onSelectBlur={selectBlurRegion}
          onUpdateBlurLive={(id, patch) => setProject((prev) => ({
            ...prev,
            blurRegions: (prev.blurRegions ?? []).map((r) => (r.id === id ? { ...r, ...patch } : r)),
          }))}
          onCommitBlur={(id, before, patch) => {
            lastCommitRef.current = null;
            const cur = projectRef.current;
            const beforeProj = { ...cur, blurRegions: (cur.blurRegions ?? []).map((r) => (r.id === id ? before : r)) };
            const afterProj = { ...cur, blurRegions: (cur.blurRegions ?? []).map((r) => (r.id === id ? { ...r, ...patch } : r)) };
            pastRef.current = [...pastRef.current.slice(-29), beforeProj];
            futureRef.current = [];
            pastRevsRef.current = [...pastRevsRef.current.slice(-29), contentRevRef.current];
            contentRevRef.current = nextRevSeqRef.current++;
            futureRevsRef.current = [];
            setPast(pastRef.current);
            setFuture([]);
            projectEpochRef.current += 1;
            projectRef.current = afterProj;
            setProject(afterProj);
            setDirty(true);
          }}
          onUpdateProject={(patch) => commitFn((c) => ({ ...c, ...patch }))}
          onUpdateClipLive={(id, patch) => setProject((prev) => ({ ...prev, clips: prev.clips.map((c) => (c.id === id ? { ...c, ...patch } : c)) }))}
          onCommitClipPatch={(before, patch) => {
            lastCommitRef.current = null;
            const cur = projectRef.current;
            const beforeProj = { ...cur, clips: cur.clips.map((c) => (c.id === before.id ? before : c)) };
            const afterProj = { ...cur, clips: cur.clips.map((c) => (c.id === before.id ? { ...c, ...patch } : c)) };
            pastRef.current = [...pastRef.current.slice(-29), beforeProj];
            futureRef.current = [];
            pastRevsRef.current = [...pastRevsRef.current.slice(-29), contentRevRef.current];
            contentRevRef.current = nextRevSeqRef.current++;
            futureRevsRef.current = [];
            setPast(pastRef.current);
            setFuture([]);
            projectEpochRef.current += 1;
            projectRef.current = afterProj;
            setProject(afterProj);
            setDirty(true);
          }}
          onExitCropMode={() => setCropMode(false)}
          onEnterCropMode={() => setCropMode(true)}
          onToggleSafeZones={() => setSafeZones((v) => !v)}
          onToggleGuides={() => setShowGuides((v) => !v)}
          onMasterVolumeChange={(v) => { setMasterVolume(v); if (v > 0 && masterMuted) setMasterMuted(false); }}
          onToggleMasterMute={() => setMasterMuted((v) => !v)}
        />
  );

  const inspectorEl = (isSheet: boolean) => (
        <StudioInspector
          project={project} selectedClip={selectedClip} selectedBlurId={selectedBlurId} trackLocked={selectedTrackLocked} cropMode={cropMode}
          busyReframe={busy === "reframe"}
          busyBgRemove={busy === "bgremove"}
          busyAutoEnhance={busyAutoEnhance}
          busyScenes={busyScenes}
          widthPx={viewport.isTablet ? Math.min(340, Math.max(280, Math.round(window.innerWidth * 0.4))) : layout.rightWidth}
          mobileSheet={isSheet}
          requestedTab={requestedInspectorTab}
          onActiveTabChange={setActiveInspectorTab}
          missingCount={missingPaths.size}
          missingPaths={missingPaths}
          localOnlyPaths={localOnlyPaths}
          fonts={fonts}
          selectedCount={selectedClipIds.size}
          onNotify={notify}
          onRelinkClip={(clip) => {
            openRelinkModal(clip.src);
          }}
          onToggleCropMode={() => setCropMode((v) => !v)}
          onUpdateProject={(patch) => commitFn((c) => ({ ...c, ...patch }), `proj-${Object.keys(patch).sort().join(",")}`)}
          onUpdateClip={(id, patch) => commitFn((c) => {
            const target = c.clips.find((x) => x.id === id);
            if (!target || c.tracks.find((t) => t.id === target.trackId)?.locked) return c;
            return { ...c, clips: c.clips.map((x) => (x.id === id ? { ...x, ...patch } : x)) };
          }, `clip-${id}-${Object.keys(patch).sort().join(",")}`)}
          onUpdateClipsBatch={(patches) => commitFn((c) => {
            const locked = new Set(c.tracks.filter((t) => t.locked).map((t) => t.id));
            const patchMap = new Map(patches.map((p) => [p.id, p.patch]));
            return {
              ...c,
              clips: c.clips.map((x) => {
                const p = patchMap.get(x.id);
                if (!p || locked.has(x.trackId)) return x;
                return { ...x, ...p };
              }),
            };
          })}
          onSelectClip={selectSingleClip}
          onSeek={setPlayhead}
          onCutSubClip={cutSubClipFromVideo}
          onDuplicateClip={duplicateSelected} onDetachAudio={detachAudio}
          onFitAudioToVideo={fitAudioToVideo}
          onFreezeFrame={() => void freezeFrameAtPlayhead()}
          onRippleDelete={() => deleteSelected(true)} onDeleteClip={() => deleteSelected(false)}
          onApplySpeedRamp={applySpeedRamp}
          onChangeClipSpeed={changeClipSpeed}
          onAutoReframe={() => void runAutoReframe()}
          onRemoveBg={() => void runBgRemove()}
          onAutoEnhanceClip={(id) => void handleAutoEnhanceClip(id)}
          onOpenColorTab={() => {
            setColorScopeOverride({ scope: "clip", nonce: Date.now() });
            setTab("color");
          }}
          onDetectScenes={(id) => void detectScenesForClip(id)}
          onApplyTransitionToAll={applyTransitionToAllCuts}
          onAddBlurRegion={addBlurRegion}
          onSelectBlur={selectBlurRegion}
          onUpdateBlur={updateBlurRegion}
          onDuplicateBlur={duplicateBlurRegion}
          onDeleteBlur={deleteBlurRegion}
          onAddChapter={addChapterAtPlayhead}
          onUpdateChapter={updateChapterLabel}
          onDeleteChapter={deleteChapter}
          onCopyChapters={() => void copyChaptersToClipboard()}
          onCreateChapterTitles={createChapterTitleClips}
        />
  );

  const mobileSheetTitle =
    mobileSheet === "inspector"
      ? selectedClip
        ? `Editar ${selectedClip.name || "clip"}`
        : "Formato y lienzo"
      : tab === "media"
        ? "Medios"
        : tab === "text"
          ? "Texto y títulos"
          : tab === "subtitles"
            ? "Subtítulos"
            : tab === "color"
              ? "Color y filtros"
              : "Audio y SFX";

  const mobileTimelineHeight =
    winHeight < 500
      ? Math.max(122, Math.min(156, Math.round(winHeight * 0.34)))
      : Math.max(180, Math.min(230, Math.round(winHeight * 0.28)));

  const tabletTimelineHeight =
    winHeight < 600
      ? Math.max(150, Math.min(196, Math.round(winHeight * 0.32)))
      : Math.min(layout.timelineHeight, Math.round(winHeight * 0.36));

  return (
    <div className={`studio-shell h-full w-full flex flex-col overflow-hidden bg-[var(--studio-recess)] text-[var(--studio-text)] ${dragging === "timeline" ? "cursor-row-resize select-none" : dragging ? "cursor-col-resize select-none" : ""}`}>
      {viewport.isMobile ? (
        <MobileStudioTopBar
          projectName={project.name ?? ""}
          resolutionLabel={project.resolution ? project.resolution.toUpperCase() : "1080P"}
          busy={busy}
          exportPct={exportPct}
          hasMedia={project.clips.length > 0}
          onRenameProject={(name) => commitFn((c) => ({ ...c, name }), "project-name")}
          onBack={requestCloseStudio}
          onExport={() => setExportModalOpen(true)}
        />
      ) : (
        <StudioTitlebar
          projectName={project.name ?? ""}
          dirty={dirty}
          draftOnly={!projectFilePath && project.clips.length > 0}
          projectFilePath={projectFilePath}
          busy={busy}
          exportPct={exportPct}
          hasRange={hasRange}
          totalDur={totalDur}
          isTablet={viewport.isTablet}
          tabletDrawer={tabletDrawer}
          onToggleTabletDrawer={(side) => setTabletDrawer((cur) => (cur === side ? null : side))}
          onRenameProject={(name) => commitFn((c) => ({ ...c, name }), "project-name")}
          onNew={() => (project.clips.length > 0 ? setConfirmNewOpen(true) : resetProjectConfirmed())}
          onOpen={() => void openProjectFile()}
          onOpenRecent={(path) => void openRecentProject(path)}
          recentProjects={recentProjects}
          onSave={() => void saveProjectFile(false)}
          onSaveAs={() => void saveProjectFile(true)}
          onDownloadProject={() => downloadProjectJson(JSON.stringify(projectRef.current, null, 2), projectRef.current.name)}
          onOpenExportsFolder={() => setExportsModalOpen(true)}
          onOpenShortcuts={() => setShortcutsModalOpen(true)}
          onOpenExportModal={() => setExportModalOpen(true)}
          onMinimize={() => void win.minimize()}
          onToggleMaximize={() => void win.toggleMaximize()}
          onClose={requestCloseStudio}
          hideWindowControls={hideWindowControls}
        />
      )}

      <AnimatePresence initial={false}>
        {busy && (
          <motion.div
            key="studio-busy-bar"
            role="status"
            aria-live="polite"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto", transition: EASE_ENTER }}
            exit={{ opacity: 0, height: 0, transition: EASE_EXIT }}
            className="overflow-hidden bg-[var(--studio-panel)] border-b border-[var(--studio-border)] shrink-0"
          >
            <div className="px-4 py-1.5 flex items-center gap-3">
              {busy === "whisper" ? (
                <SubtitleProgressCard
                  progress={subProgress}
                  elapsedSec={subElapsedSec}
                  onCancel={() => void cancelActiveTask()}
                />
              ) : (
                <>
                  <span className="text-[11.5px] font-medium text-[var(--studio-text)] shrink-0">{busyLabel[busy] ?? "Procesando…"}</span>
                  {busy === "export" || busy === "batch" || busy === "gif" || busy === "audio" || busy === "ai-opencv" || busy === "ai-bgmodel" || busy === "ai-whisper" ? (
                    <>
                      <ProgressBar label="Progreso de tarea" percent={exportPct} color="var(--accent)" height={4} />
                      <span className="font-mono text-[11.5px] font-semibold tabular w-9 text-right">{exportPct}%</span>
                    </>
                  ) : (
                    <div className="flex-1 h-[4px] rounded-full overflow-hidden bg-[var(--studio-track)]">
                      <div className="h-full w-2/5 rounded-full bg-[var(--accent)] animate-pulse" />
                    </div>
                  )}
                  {(busy === "export" || busy === "batch" || busy === "gif" || busy === "audio" || busy === "autocut" || busy === "bgremove" || busy === "proxy" || busy === "scenes" || busy === "ai-whisper" || busy === "ai-opencv" || busy === "ai-bgmodel") && (
                    <button
                      type="button"
                      onClick={() => void cancelActiveTask()}
                      className="px-2.5 py-0.5 rounded-[5px] border border-[var(--danger)]/45 bg-[var(--danger-soft)] hover:brightness-110 text-[11px] font-medium text-[var(--danger)] cursor-pointer shrink-0"
                    >
                      Cancelar
                    </button>
                  )}
                </>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence initial={false}>
        {localOnlyPaths.size > 0 && missingPaths.size === 0 && !pendingSessionRecovery && (
          <motion.div
            key="studio-local-only-banner"
            role="status"
            aria-live="polite"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto", transition: EASE_ENTER }}
            exit={{ opacity: 0, height: 0, transition: EASE_EXIT }}
            className="overflow-hidden bg-[#0e2236] border-b border-sky-400/35 shrink-0"
          >
            <div className="px-3 lg:px-4 py-1.5 flex items-center justify-between gap-2.5">
              <div className="flex items-center gap-2 min-w-0 text-[11.5px] font-medium text-sky-100">
                <span className="w-2 h-2 rounded-full bg-sky-400 shrink-0" />
                <span className="truncate">
                  {localOnlyPaths.size === 1
                    ? "1 medio solo en este dispositivo · Reproducción local activa (se subirá al exportar o usar IA)."
                    : `${localOnlyPaths.size} medios solo en este dispositivo · Reproducción local activa (se subirán al exportar o usar IA).`}
                </span>
              </div>
              <button
                type="button"
                onClick={() => void ensurePathsOnServer(Array.from(localOnlyPaths))}
                className="px-2.5 py-1 rounded-[6px] bg-sky-500/25 hover:bg-sky-500/35 border border-sky-400/40 text-sky-100 text-[11px] font-semibold shrink-0 cursor-pointer active:scale-95 transition"
              >
                Subir ahora
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence initial={false}>
        {missingPaths.size > 0 && !pendingSessionRecovery && (
          <motion.div
            key="studio-missing-banner"
            role="status"
            aria-live="polite"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto", transition: EASE_ENTER }}
            exit={{ opacity: 0, height: 0, transition: EASE_EXIT }}
            className="overflow-hidden bg-[#2a1214] border-b border-[#ff453a]/40 shrink-0"
          >
            <div className="px-3 lg:px-4 py-1.5 flex items-center justify-between gap-2.5">
              <div className="flex items-center gap-2 min-w-0 text-[11.5px] font-medium text-[#ffd1cd]">
                <AlertTriangle className="w-3.5 h-3.5 text-[#ff6b6b] shrink-0" />
                <span className="truncate">
                  {missingPaths.size === 1
                    ? "1 archivo de medio sin conexión en esta sesión."
                    : `${missingPaths.size} archivos de medio sin conexión en esta sesión.`}
                </span>
              </div>
              <button
                type="button"
                onClick={() => openRelinkModal()}
                className="px-2.5 py-1 rounded-[6px] bg-[var(--danger-fill)] hover:brightness-110 text-white text-[11px] font-semibold flex items-center gap-1.5 shrink-0 cursor-pointer active:scale-95 transition"
              >
                <Link2 className="w-3 h-3" />
                Reconectar medios
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {viewport.isMobile ? (
        <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
          {previewEl}
        </div>
      ) : viewport.isTablet ? (
        <div className="relative flex-1 flex min-h-0 overflow-hidden">
          {previewEl}
          <AnimatePresence>
            {tabletDrawer === "left" && (
              <>
                <motion.button
                  key="tablet-left-backdrop"
                  type="button"
                  aria-label="Cerrar panel de herramientas"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.14 }}
                  onClick={() => setTabletDrawer(null)}
                  className="absolute inset-0 z-30 bg-black/35"
                />
                <motion.div
                  key="tablet-left-drawer"
                  initial={{ x: "-100%" }}
                  animate={{ x: 0 }}
                  exit={{ x: "-100%" }}
                  transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
                  className="absolute inset-y-0 left-0 z-40 flex w-[300px] max-w-[85%] border-r border-[var(--studio-border-strong)] shadow-[18px_0_48px_rgba(0,0,0,0.55)]"
                >
                  {leftPanelEl(true)}
                </motion.div>
              </>
            )}
            {tabletDrawer === "inspector" && (
              <>
                <motion.button
                  key="tablet-right-backdrop"
                  type="button"
                  aria-label="Cerrar inspector"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.14 }}
                  onClick={() => setTabletDrawer(null)}
                  className="absolute inset-0 z-30 bg-black/35"
                />
                <motion.div
                  key="tablet-right-drawer"
                  initial={{ x: "100%" }}
                  animate={{ x: 0 }}
                  exit={{ x: "100%" }}
                  transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
                  className="absolute inset-y-0 right-0 z-40 flex w-[300px] max-w-[85%] border-l border-[var(--studio-border-strong)] shadow-[-18px_0_48px_rgba(0,0,0,0.55)]"
                >
                  {inspectorEl(true)}
                </motion.div>
              </>
            )}
          </AnimatePresence>
        </div>
      ) : (
        <div className="flex-1 flex min-h-0 overflow-hidden">
          {leftPanelEl(false)}
          <div
            role="separator"
            tabIndex={0}
            aria-label="Ajustar ancho del panel izquierdo"
            aria-orientation="vertical"
            aria-valuenow={layout.leftWidth}
            aria-valuemin={230}
            aria-valuemax={420}
            title="Arrastra para ajustar ancho · Doble clic para restablecer"
            data-dragging={dragging === "left"}
            onPointerDown={(e) => startResize("left", e)}
            onKeyDown={(e) => handleSplitterKey("left", e)}
            onDoubleClick={() => resetPanel("left")}
            className="studio-splitter w-[4px] -mx-[2px] z-20 cursor-col-resize"
          />
          {previewEl}
          <div
            role="separator"
            tabIndex={0}
            aria-label="Ajustar ancho del inspector derecho"
            aria-orientation="vertical"
            aria-valuenow={layout.rightWidth}
            aria-valuemin={230}
            aria-valuemax={400}
            title="Arrastra para ajustar ancho · Doble clic para restablecer"
            data-dragging={dragging === "right"}
            onPointerDown={(e) => startResize("right", e)}
            onKeyDown={(e) => handleSplitterKey("right", e)}
            onDoubleClick={() => resetPanel("right")}
            className="studio-splitter w-[4px] -mx-[2px] z-20 cursor-col-resize"
          />
          {inspectorEl(false)}
        </div>
      )}

      {!viewport.isMobile && (
        <div
          role="separator"
          tabIndex={0}
          aria-label="Ajustar altura de la línea de tiempo"
          aria-orientation="horizontal"
          aria-valuenow={layout.timelineHeight}
          aria-valuemin={180}
          aria-valuemax={440}
          title="Arrastra para ajustar altura · Doble clic para restablecer"
          data-dragging={dragging === "timeline"}
          onPointerDown={(e) => startResize("timeline", e)}
          onKeyDown={(e) => handleSplitterKey("timeline", e)}
          onDoubleClick={() => resetPanel("timeline")}
          className="studio-splitter h-[4px] -my-[2px] z-20 cursor-row-resize"
        />
      )}

      <StudioTimeline
        tracks={project.tracks} clips={project.clips} selectedClipId={selectedClipId} selectedClipIds={selectedClipIds} activeTrackId={activeTrackId}
        missingPaths={missingPaths} localUrlMap={localUrlMap} localOnlyPaths={localOnlyPaths} linkedMode={linkedMode} rippleMode={rippleMode}
        canUndo={past.length > 0} canRedo={future.length > 0}
        canPaste={canPaste} canPasteStyle={canPasteStyle}
        busyAutoCut={busy === "autocut"} busyHook={busy === "hook"}
        heightPx={viewport.isMobile ? mobileTimelineHeight : viewport.isTablet ? tabletTimelineHeight : layout.timelineHeight}
        isMobile={viewport.isMobile}
        playing={playing}
        autoCutDb={autoCutDb} autoCutMinSec={autoCutMinSec} autoCutPunchIn={autoCutPunchIn}
        autoCutStyle={autoCutStyle} autoCutAutoDb={autoCutAutoDb}
        autoCutLeadPad={autoCutLeadPad} autoCutTailPad={autoCutTailPad}
        autoCutMinKeep={autoCutMinKeep} autoCutMicroFade={autoCutMicroFade}
        dropIndicator={extDropInd ?? internalDropIndicator}
        onAutoCutDbChange={setAutoCutDb} onAutoCutMinSecChange={setAutoCutMinSec} onAutoCutPunchInChange={setAutoCutPunchIn}
        onAutoCutStyleChange={applyAutoCutStyle} onAutoCutAutoDbChange={setAutoCutAutoDb}
        onAutoCutLeadPadChange={setAutoCutLeadPad} onAutoCutTailPadChange={setAutoCutTailPad}
        onAutoCutMinKeepChange={setAutoCutMinKeep} onAutoCutMicroFadeChange={setAutoCutMicroFade}
        onDetectHook={handleDetectHook}
        onSelectClip={handleSelectClip}
        onSelectClips={handleSelectClips}
        onSelectTrack={setActiveTrackId}
        onSeek={handleSeek}
        onToggleLinked={handleToggleLinked}
        onToggleRippleMode={handleToggleRippleMode}
        onCloseGap={handleCloseGap}
        onCompactGaps={handleCompactGaps}
        onRippleTrimCommit={handleRippleTrimCommit}
        onUpdateClipsLive={handleUpdateClipsLive}
        onCommitClips={handleCommitClips}
        onReorderTracks={handleReorderTracks}
        onToggleTrack={handleToggleTrack}
        onRenameTrack={handleRenameTrack}
        onDeleteTrack={handleDeleteTrack}
        onClearSubTrack={handleClearSubTrack}
        onGenerateSubsForClip={handleGenerateSubsForClip}
        subsBusy={busy !== null}
        onToggleClipMute={toggleClipMute}
        onAddTrack={handleAddTrack} onSplit={splitSelected}
        onCopy={copySelected} onCut={cutSelected} onPaste={pasteClipboard}
        onCopyStyle={copySelectedStyle} onPasteStyle={pasteStyleToSelected}
        onDuplicate={duplicateSelected} onDetachAudio={detachAudio}
        onDelete={handleDeleteClip} onRippleDelete={handleRippleDeleteClip}
        onFreezeFrame={handleFreezeFrame}
        onDramaticZoom={applyDramaticZoom}
        onBleepAtPlayhead={() => void addSfxAtPlayhead("bleep")}
        rangeIn={project.rangeIn ?? null} rangeOut={project.rangeOut ?? null}
        beatMarkers={project.beatMarkers ?? []} chapters={project.chapters ?? []} busyBeats={busy === "beats"} busyVoiceover={busyVoiceover} busyProxy={busyProxy} busyScenes={busyScenes}
        onDetectBeats={handleDetectBeats}
        onClearBeats={handleClearBeats}
        onSetRangeIn={setRangeIn} onSetRangeOut={setRangeOut}
        onClearRange={handleClearRange}
        onAutoCut={handleAutoCut} onCaptureThumb={handleCaptureThumb}
        onAddBlurRegion={addBlurRegion}
        onAddChapter={addChapterAtPlayhead}
        onOpenSlideshow={() => setSlideshowModalOpen(true)}
        onGenerateProxies={() => void generateLightProxies()}
        onDetectScenes={() => void detectScenesForClip()}
        isRecordingVoice={isRecordingVoice} voiceCountdown={voiceCountdown} onToggleVoiceover={handleToggleVoiceover}
        onUndo={undo} onRedo={redo}
        onSetClipTransition={setClipTransition}
        onApplyTransitionToAll={applyTransitionToAllCuts}
      />

      {viewport.isMobile && (
        <>
          <MobileStudioBottomBar
            selectedClip={selectedClip}
            activeSheet={mobileSheet}
            activeLeftTab={tab}
            activeInspectorTab={activeInspectorTab}
            cropMode={cropMode}
            onOpenTool={(t) => {
              setTab(t);
              if (t !== "color") setCompareColor(false);
              setMobileSheet("left");
            }}
            onOpenInspector={(nextTab) => {
              if (nextTab) {
                setRequestedInspectorTab({ tab: nextTab, nonce: Date.now() });
                setActiveInspectorTab(nextTab);
              }
              setMobileSheet("inspector");
            }}
            onDeselectClip={() => {
              selectSingleClip(null);
              setCropMode(false);
              setMobileSheet(null);
            }}
            onSplit={splitSelected}
            onDuplicate={duplicateSelected}
            onDelete={() => deleteSelected(false)}
            onToggleCrop={() => {
              setCropMode((v) => !v);
              setMobileSheet(null);
            }}
          />
          <MobileStudioSheet
            open={mobileSheet !== null}
            title={mobileSheetTitle}
            onClose={() => setMobileSheet(null)}
          >
            {mobileSheet === "left" ? leftPanelEl(true) : inspectorEl(true)}
          </MobileStudioSheet>
        </>
      )}

      <StudioExportModal
        open={exportModalOpen}
        project={project}
        totalDur={totalDur}
        canExportMedia={canExportMedia}
        canExportGif={canExportGif}
        canExportAudio={canExportAudio}
        hasVideo={project.clips.some((c) => c.kind === "video" || c.kind === "image")}
        hasSubs={project.clips.some((c) => {
          if (c.kind !== "subtitle" || !c.text.trim()) return false;
          const tr = project.tracks.find((t) => t.id === c.trackId);
          return !tr?.hidden;
        })}
        missingCount={project.clips.filter((c) => c.src && missingPaths.has(c.src)).length}
        localOnlyCount={project.clips.filter((c) => c.src && !missingPaths.has(c.src) && localOnlyPaths.has(c.src)).length}
        busy={busy}
        onClose={() => setExportModalOpen(false)}
        onUpdateProject={(patch) => commitFn((c) => ({ ...c, ...patch }))}
        onExportMp4={() => void exportStudio()}
        onExportBatch={(opts) => void exportBatch(opts)}
        onExportGif={() => void exportGifClip()}
        onExportAudio={(fmt) => void exportAudioClip(fmt)}
      />
      <StudioShortcutsModal open={shortcutsModalOpen} onClose={() => setShortcutsModalOpen(false)} />
      <StudioExportsModal open={exportsModalOpen} onClose={() => setExportsModalOpen(false)} />
      <StudioRelinkModal
        open={relinkModalOpen}
        project={project}
        missingPaths={missingPaths}
        focusPath={relinkFocusPath}
        busy={busy !== null}
        onClose={() => {
          setRelinkModalOpen(false);
          setRelinkFocusPath(null);
        }}
        onRelinkUpload={relinkAsset}
        onRelinkExisting={relinkWithUploadedItem}
      />
      <Dialog
        open={Boolean(pendingSessionRecovery)}
        onClose={() => {}}
        labelledBy="session-recovery-title"
        panelClassName="w-full max-w-[440px] rounded-t-[18px] sm:rounded-[14px] p-5 bg-[var(--bg-surface)] border border-[var(--border-hairline)] shadow-[var(--shadow-float)]"
      >
        {pendingSessionRecovery && (() => {
          const d = pendingSessionRecovery.draft;
          const dur = getProjectDuration(d.clips);
          return (
            <>
              <h2 id="session-recovery-title" className="text-[15.5px] font-semibold tracking-[-0.015em] text-[var(--text-primary)]">
                Recuperar tu proyecto anterior
              </h2>
              <p className="mt-2 text-[13px] leading-relaxed text-[var(--text-secondary)]">
                Tu sesión de DORY cambió o expiró, pero conservamos tu borrador{" "}
                <strong>{d.name || "Proyecto sin título"}</strong> ({d.clips.length} clip{d.clips.length === 1 ? "" : "s"} · {formatTimecode(dur)}).
              </p>
              <p className="mt-2 text-[12px] leading-relaxed text-[var(--text-secondary)]">
                Todos tus cortes, trims, subtítulos, keyframes y ajustes se conservarán. Los archivos de video se marcarán para reconectar.
              </p>
              <div className="mt-5 flex flex-wrap justify-end gap-2">
                <button
                  type="button"
                  onClick={handleDiscardSessionDraft}
                  className="aura-btn-secondary px-3.5 py-1.5 text-[12.5px] cursor-pointer"
                >
                  Empezar nuevo
                </button>
                <button
                  type="button"
                  data-autofocus
                  onClick={handleRecoverSessionDraft}
                  className="aura-btn-accent px-4 py-1.5 text-[12.5px] font-semibold cursor-pointer"
                >
                  Recuperar proyecto
                </button>
              </div>
            </>
          );
        })()}
      </Dialog>
      <Dialog
        open={Boolean(pendingUploadRelink)}
        onClose={() => setPendingUploadRelink(null)}
        labelledBy="upload-relink-title"
        panelClassName="w-full max-w-[440px] rounded-t-[18px] sm:rounded-[14px] p-5 bg-[var(--bg-surface)] border border-[var(--border-hairline)] shadow-[var(--shadow-float)]"
      >
        {pendingUploadRelink && (
          <>
            <h2 id="upload-relink-title" className="text-[15.5px] font-semibold tracking-[-0.015em] text-[var(--text-primary)]">
              ¿Reconectar archivo faltante?
            </h2>
            <p className="mt-2 text-[13px] leading-relaxed text-[var(--text-secondary)]">
              El archivo <strong>{pendingUploadRelink.file.name}</strong> ({formatBytes(pendingUploadRelink.file.size)}) coincide con{" "}
              <strong>{pendingUploadRelink.match.fingerprint?.originalName || pendingUploadRelink.match.name}</strong>
              {pendingUploadRelink.match.fingerprint?.sizeBytes
                ? ` (${formatBytes(pendingUploadRelink.match.fingerprint.sizeBytes)})`
                : ""}
              {pendingUploadRelink.match.clipCount > 0
                ? ` · ${pendingUploadRelink.match.clipCount} clip${pendingUploadRelink.match.clipCount === 1 ? "" : "s"} sin conexión`
                : ""}.
            </p>
            {Boolean(
              pendingUploadRelink.match.fingerprint?.sizeBytes &&
              pendingUploadRelink.match.fingerprint.sizeBytes !== pendingUploadRelink.file.size
            ) && (
              <p className="mt-2 text-[11.5px] leading-relaxed text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-[7px] px-2.5 py-1.5">
                El tamaño difiere del archivo original. Confirma que es el video correcto antes de reconectarlo.
              </p>
            )}
            <p className="mt-2 text-[12px] leading-relaxed text-[var(--text-secondary)]">
              Si lo reconectas en su sitio, se conservan todos tus cortes, trims, keyframes, subtítulos, transiciones y ajustes.
            </p>
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingUploadRelink(null)}
                className="aura-btn-secondary px-3 py-1.5 text-[12px] cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => {
                  const req = pendingUploadRelink;
                  setPendingUploadRelink(null);
                  void uploadFileToServer(req.file)
                    .then((uploaded) => {
                      cacheLocalFileAsync(uploaded.path, req.file, {
                        originalName: uploaded.originalName || req.file.name,
                        kind: req.kind === "overlay" ? "video" : req.kind,
                        mimeType: req.file.type,
                        sizeBytes: uploaded.sizeBytes || req.file.size,
                      });
                      return importMediaPath(uploaded.path, {
                        forcedKind: req.kind,
                        fingerprintMeta: {
                          originalName: uploaded.originalName || req.file.name,
                          sizeBytes: uploaded.sizeBytes || req.file.size,
                          deduplicated: uploaded.deduplicated,
                        },
                      });
                    })
                    .catch((e) => notify(String(e), "error"));
                }}
                className="aura-btn-secondary px-3.5 py-1.5 text-[12px] cursor-pointer"
              >
                Añadir como clip nuevo
              </button>
              <button
                type="button"
                data-autofocus
                onClick={() => {
                  const req = pendingUploadRelink;
                  setPendingUploadRelink(null);
                  const compatKind: RelinkAssetKind = req.kind === "overlay" ? "video" : req.kind;
                  void relinkFromFile(req.match.path, req.file, compatKind);
                }}
                className="aura-btn-accent px-4 py-1.5 text-[12.5px] font-semibold cursor-pointer"
              >
                Reconectar en su sitio
              </button>
            </div>
          </>
        )}
      </Dialog>
      <StudioSlideshowModal
        open={slideshowModalOpen}
        photoCount={collectSlideshowImages(project.clips, selectedClipIds, lockedTrackIds).length}
        beatCount={collectActiveBeatTimes(project).length}
        onClose={() => setSlideshowModalOpen(false)}
        onApply={applySlideshow}
      />
      <StudioThumbnailModal
        open={thumbnailModalOpen}
        project={project}
        currentPlayhead={getPlayhead()}
        busy={busy !== null}
        onEnsurePathsOnServer={ensurePathsOnServer}
        onClose={() => setThumbnailModalOpen(false)}
        onSaveAtTime={(tSec) => void captureThumb(tSec)}
      />

      <ModalConfirm
        open={confirmNewOpen}
        title="¿Crear un nuevo proyecto?"
        description="Se perderá el proyecto actual en la línea de tiempo y el autoguardado local."
        confirmLabel="Descartar y crear"
        danger
        onCancel={() => setConfirmNewOpen(false)}
        onConfirm={resetProjectConfirmed}
      />
      <ModalConfirm
        open={Boolean(pendingDropProject)}
        title="¿Cargar proyecto arrastrado?"
        description="Hay cambios sin guardar. Si abres este archivo se reemplazará tu edición actual."
        confirmLabel="Cargar proyecto"
        danger
        onCancel={() => setPendingDropProject(null)}
        onConfirm={() => {
          const pending = pendingDropProject;
          setPendingDropProject(null);
          if (pending) void loadProjectJsonString(pending.raw, pending.path).catch((e) => notify(String(e), "error"));
        }}
      />
      <ModalConfirm
        open={Boolean(pendingOpenAction)}
        title="¿Abrir otro proyecto sin guardar?"
        description="Tienes cambios sin guardar en el proyecto actual. Si continúas, se reemplazarán."
        confirmLabel="Descartar y abrir"
        danger
        onCancel={() => setPendingOpenAction(null)}
        onConfirm={() => {
          const action = pendingOpenAction;
          setPendingOpenAction(null);
          if (!action) return;
          if (action.kind === "dialog") void executeOpenProjectFile();
          else void executeOpenRecentProject(action.path);
        }}
      />
      <ModalConfirm
        open={confirmCloseOpen}
        title={busy ? "¿Cancelar tarea y cerrar Dory Studio?" : isRecordingVoice ? "¿Descartar grabación y cerrar?" : "¿Cerrar sin guardar?"}
        description={
          busy
            ? `Hay una tarea en curso (${busyLabel[busy] ?? "procesando"}). Si cierras ahora se cancelará.`
            : isRecordingVoice
              ? "Hay una grabación de voz en curso. Si cierras ahora se perderá."
              : !projectFilePath
                ? "Este proyecto es un borrador y aún no está guardado como archivo."
                : "Hay cambios sin guardar. Cancela para guardar con Ctrl+S o cierra para descartarlos."
        }
        confirmLabel={busy ? "Cancelar tarea y cerrar" : "Descartar y cerrar"}
        danger
        onCancel={() => setConfirmCloseOpen(false)}
        onConfirm={() => void confirmDiscardAndClose()}
      />
      <ModalConfirm
        open={Boolean(pendingSrt)}
        title="¿Reemplazar subtítulos existentes?"
        description="La pista seleccionada ya tiene subtítulos. Al importar este archivo .SRT se reemplazarán sus líneas."
        confirmLabel="Reemplazar subtítulos"
        danger
        onCancel={() => setPendingSrt(null)}
        onConfirm={() => {
          const pending = pendingSrt;
          setPendingSrt(null);
          if (pending) void applySrtFromPath(pending.path, pending.trackId);
        }}
      />
      <ModalConfirm
        open={Boolean(pendingDeleteTrackId)}
        title="¿Eliminar pista con clips?"
        description="Esta pista contiene clips. Al eliminarla se quitarán de la línea de tiempo (puedes deshacer con Ctrl+Z)."
        confirmLabel="Eliminar pista"
        danger
        onCancel={() => setPendingDeleteTrackId(null)}
        onConfirm={() => {
          const id = pendingDeleteTrackId;
          setPendingDeleteTrackId(null);
          if (id) executeDeleteTrack(id);
        }}
      />
      <ModalConfirm
        open={Boolean(pendingClearSubs)}
        title={`¿Vaciar subtítulos de ${pendingClearSubs?.trackLabel ?? "S1"}?`}
        description={
          pendingClearSubs
            ? pendingClearSubs.editedCount > 0
              ? `Se eliminarán ${pendingClearSubs.count} línea(s), incluidas ${pendingClearSubs.editedCount} editada(s) manualmente. La pista y su estilo se conservarán (puedes deshacer con Ctrl+Z).`
              : `Se eliminarán ${pendingClearSubs.count} línea(s) de subtítulos. La pista y su estilo se conservarán (puedes deshacer con Ctrl+Z).`
            : ""
        }
        confirmLabel="Vaciar subtítulos"
        danger
        onCancel={() => setPendingClearSubs(null)}
        onConfirm={() => {
          const target = pendingClearSubs;
          setPendingClearSubs(null);
          if (target) executeClearSubTrack(target.trackId);
        }}
      />
      <Dialog
        open={Boolean(pendingSubRegen)}
        onClose={() => setPendingSubRegen(null)}
        labelledBy="sub-regen-title"
        panelClassName="w-full max-w-[440px] rounded-t-[18px] sm:rounded-[14px] p-5 bg-[var(--bg-surface)] border border-[var(--border-hairline)] shadow-[var(--shadow-float)]"
      >
        {pendingSubRegen && (() => {
          const editsAtRisk = regenClearAll ? pendingSubRegen.editedCount : pendingSubRegen.editedInRangeCount;
          const willReplaceCount = regenClearAll ? pendingSubRegen.totalTrackSubs : pendingSubRegen.overlapCount;
          const modelLbl = SUB_MODEL_LABELS[WHISPER_MODEL_ID] ?? WHISPER_MODEL_ID;
          return (
            <>
              <h2 id="sub-regen-title" className="text-[15.5px] font-semibold tracking-[-0.015em] text-[var(--text-primary)]">
                ¿Qué hacer con los subtítulos existentes?
              </h2>
              <p className="mt-2 text-[13px] leading-relaxed text-[var(--text-secondary)]">
                La pista <strong>{pendingSubRegen.trackLabel}</strong> ya tiene{" "}
                <strong>{pendingSubRegen.totalTrackSubs} línea(s)</strong>
                {pendingSubRegen.overlapCount > 0 && pendingSubRegen.orphanCount > 0
                  ? ` (${pendingSubRegen.overlapCount} en el rango del clip)`
                  : ""}. Se generará con el modelo <strong>{modelLbl}</strong> conservando tu estilo actual.
              </p>
              {editsAtRisk > 0 && (
                <div className="mt-3 px-3 py-2 rounded-[8px] border border-amber-500/35 bg-amber-500/10 text-[12px] leading-snug text-amber-200">
                  Hay <strong>{editsAtRisk}</strong> subtítulo(s) editado(s) manualmente. Si reemplazas, perderás esas correcciones (puedes revertir con Ctrl+Z).
                </div>
              )}
              {pendingSubRegen.trackLocked && (
                <div className="mt-3 px-3 py-2 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--studio-elevated)] text-[12px] leading-snug text-[var(--text-secondary)]">
                  La pista {pendingSubRegen.trackLabel} está bloqueada. Puedes crear <strong>{pendingSubRegen.nextTrackLabel}</strong> sin tocarla.
                </div>
              )}
              {!pendingSubRegen.trackLocked && pendingSubRegen.orphanCount > 0 && (
                <label className="mt-3 flex items-start gap-2 text-[12px] text-[var(--text-secondary)] cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={regenClearAll}
                    onChange={(e) => setRegenClearAll(e.target.checked)}
                    className="mt-0.5 accent-[var(--accent)]"
                  />
                  <span>
                    Limpiar toda la pista (quitar también {pendingSubRegen.orphanCount} línea(s) fuera del clip)
                  </span>
                </label>
              )}
              <div className="mt-5 flex flex-wrap justify-end gap-2">
                <button
                  type="button"
                  data-autofocus
                  onClick={() => setPendingSubRegen(null)}
                  className="aura-btn-secondary px-3.5 py-1.5 text-[12.5px] cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const req = pendingSubRegen;
                    setPendingSubRegen(null);
                    void executeWhisper({ createNewTrack: true, explicitTargets: req.targets });
                  }}
                  className="px-3.5 py-1.5 text-[12.5px] font-medium rounded-[8px] border border-[var(--accent)]/50 bg-[var(--accent-soft)] text-[var(--studio-text)] hover:brightness-110 cursor-pointer transition"
                >
                  Crear pista {pendingSubRegen.nextTrackLabel}
                </button>
                <button
                  type="button"
                  disabled={pendingSubRegen.trackLocked}
                  onClick={() => {
                    const req = pendingSubRegen;
                    const clearAll = regenClearAll;
                    setPendingSubRegen(null);
                    void executeWhisper({
                      targetTrackId: req.trackId,
                      clearWholeTrack: clearAll,
                      explicitTargets: req.targets,
                    });
                  }}
                  className="px-3.5 py-1.5 text-[12.5px] font-medium text-white rounded-[8px] cursor-pointer transition hover:brightness-110 disabled:opacity-40 disabled:cursor-not-allowed active:scale-[0.98]"
                  style={{ background: editsAtRisk > 0 ? "var(--danger-fill)" : "var(--accent)" }}
                >
                  {willReplaceCount > 0 ? `Reemplazar (${willReplaceCount})` : `Añadir en ${pendingSubRegen.trackLabel}`}
                </button>
              </div>
            </>
          );
        })()}
      </Dialog>
      <StudioDragGhost active={activeDrag} />
      <Toast toast={toast} onDismiss={dismissToast} />
    </div>
  );
}
