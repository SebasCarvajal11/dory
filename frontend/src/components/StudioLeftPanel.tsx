import { useEffect, useMemo, useState } from "react";
import {
  BookmarkPlus,
  Captions,
  Check,
  Download,
  Eye,
  FileText,
  Film,
  FolderOpen,
  GripVertical,
  ImagePlus,
  Layers,
  Link2,
  Mic,
  Music,
  Palette,
  Pencil,
  Plus,
  ReplaceAll,
  RotateCcw,
  Scissors,
  Search,
  Sparkles,
  Square,
  Star,
  Trash2,
  Type,
  Upload,
  Volume2,
  X,
} from "lucide-react";
import { LayoutGroup, motion } from "motion/react";
import { SPRING_DETENT } from "../lib/motion";
import { Switch } from "./ui/Switch";
import { PrecisionSlider } from "./ui/PrecisionSlider";
import { MediaAssetThumb } from "./StudioClipMedia";
import { SubtitleProgressCard } from "./SubtitleProgressCard";
import type { SubtitleProgressPayload } from "../lib/api";
import { FILTER_PRESETS, formatTimecode, SUBTITLE_PRESETS } from "../lib/editorPresets";
import { countSubtitleMatches, formatSubMetaLabel } from "../lib/studioCaptions";
import { DEFAULT_CLIP_COLOR, hasClipColorAdjust } from "../lib/studioColor";
import { AUTOSAVE_SID_KEY } from "../lib/studioPersistence";
import { GRAPHIC_TEXT_PRESETS, STICKER_EMOJIS, type GraphicTextPreset } from "../lib/studioGraphics";
import { deriveMediaLibrary } from "../lib/studioDragHelpers";
import type { StudioDragPayload } from "../hooks/useStudioDrag";
import {
  fileBaseName,
  type StudioClip,
  type StudioClipColor,
  type StudioLookPreset,
  type StudioProject,
  type StudioSubStyle,
  type StudioWatermark,
} from "../types/studio";

export type StudioLeftTab = "media" | "text" | "subtitles" | "color" | "audio";

interface StudioLeftPanelProps {
  tab: StudioLeftTab;
  project: StudioProject;
  selectedClip?: StudioClip | null;
  selectedTrackLocked?: boolean;
  activeTrackId?: string | null;
  fonts: string[];
  busy: string | null;
  busyAutoEnhance?: boolean;
  subProgress?: SubtitleProgressPayload | null;
  subElapsedSec?: number;
  subLang: string;
  maxWords: number;
  widthPx: number;
  mobileSheet?: boolean;
  onTabChange: (t: StudioLeftTab) => void;
  onAddMedia: (kind: "video" | "overlay" | "image" | "audio" | "text") => void;
  onApplyRecipe?: (recipe: "tiktok" | "class" | "meme" | "clean-audio") => void;
  onImportFavorite?: (path: string, kind: "video" | "image" | "audio") => void;
  onAddTextPreset: (preset: GraphicTextPreset) => void;
  onAddSticker?: (emoji: string, label: string) => void;
  onPickWatermark?: () => void;
  onUpdateWatermark?: (patch: Partial<StudioWatermark> | null) => void;
  onSelectClip: (id: string) => void;
  onSeek: (sec: number) => void;
  onUpdateProject: (patch: Partial<StudioProject>) => void;
  onUpdateClipColor?: (clipId: string, patch: Partial<StudioClipColor> | null) => void;
  onAutoEnhanceClip?: (clipId: string) => void;
  onUpdateSubStyle: (patch: Partial<StudioSubStyle>) => void;
  onCompareColorChange: (comparing: boolean) => void;
  onLangChange: (v: string) => void;
  onMaxWordsChange: (v: number) => void;
  onAutoSubs: () => void;
  fillerCount: number;
  onRemoveFillers: () => void;
  onUpdateSubText?: (clipId: string, nextText: string) => void;
  onDeleteSubLine?: (clipId: string) => void;
  onClearSubs?: (trackId?: string) => void;
  onImportSrt: () => void;
  onExportSrt: () => void;
  onExportTxt: () => void;
  onReplaceSubText: (query: string, replacement: string, matchCase: boolean) => void;
  onAddSubLine: () => void;
  onApplySubEmojis: () => void;
  onApplySubEmphasis: () => void;
  onAddSfx: (kind: "whoosh" | "pop" | "click" | "bass-hit" | "riser" | "bleep") => void;
  onAutoSfxCuts: () => void;
  onAutoSfxBeats: () => void;
  onPickLut: () => void;
  presets: StudioLookPreset[];
  onSavePreset: (name: string) => void;
  onApplyPreset: (preset: StudioLookPreset) => void;
  onDeletePreset: (id: string) => void;
  isRecordingVoice: boolean;
  voiceCountdown?: number | null;
  voiceElapsed: number;
  micLevel?: number;
  micClipping?: boolean;
  busyVoiceover?: boolean;
  colorScopeOverride?: { scope: "clip" | "project"; nonce: number } | null;
  onCancelSubtitles?: () => void;
  activeSid?: string | null;
  hasWhisper?: boolean;
  hasOpencv?: boolean;
  hasBgModel?: boolean;
  missingPaths: Set<string>;
  localUrlMap?: Record<string, string>;
  localOnlyPaths?: Set<string>;
  onBeginDrag: (e: React.PointerEvent, payload: StudioDragPayload) => void;
  onRemoveBinAsset: (src: string) => void;
  onRelinkAsset: (oldSrc: string, kind: "video" | "image" | "audio") => void;
  onToggleVoiceover: () => void;
}

const TABS: { id: StudioLeftTab; label: string; icon: typeof Film }[] = [
  { id: "media", label: "Medios", icon: Film },
  { id: "text", label: "Texto", icon: Type },
  { id: "subtitles", label: "Subs", icon: Captions },
  { id: "color", label: "Color", icon: Palette },
  { id: "audio", label: "Audio", icon: Volume2 },
];

const TEXT_CATEGORY_LABELS: { id: GraphicTextPreset["category"]; label: string }[] = [
  { id: "titles", label: "Títulos" },
  { id: "lower-thirds", label: "Presentador" },
  { id: "callouts", label: "Flechas y tips" },
  { id: "intro-outro", label: "Inicio y cierre" },
];

export function StudioLeftPanel(p: StudioLeftPanelProps) {
  const s = p.project.subtitleStyle;
  const [presetName, setPresetName] = useState("");
  const [subMode, setSubMode] = useState<"script" | "style">("script");
  const [textMode, setTextMode] = useState<"templates" | "stickers" | "logo">("templates");
  const favKey = useMemo(() => {
    if (p.activeSid) return `dory-studio-favs-${p.activeSid}`;
    try {
      const sid = localStorage.getItem(AUTOSAVE_SID_KEY) || "default";
      return `dory-studio-favs-${sid}`;
    } catch {
      return "dory-studio-favs-default";
    }
  }, [p.activeSid]);
  const readFavs = (key: string) => {
    try {
      const raw = localStorage.getItem(key);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed)
        ? parsed.filter((x) => x && typeof x.src === "string" && typeof x.name === "string" && (x.kind === "video" || x.kind === "image" || x.kind === "audio"))
        : [];
    } catch {
      return [];
    }
  };
  const [favorites, setFavorites] = useState<{ src: string; name: string; kind: "video" | "image" | "audio"; duration?: number }[]>(() => readFavs(favKey));
  useEffect(() => {
    setFavorites(readFavs(favKey));
  }, [favKey]);
  const toggleFavorite = (asset: { src: string; name: string; kind: "video" | "image" | "audio"; duration?: number }) => {
    setFavorites((prev) => {
      const exists = prev.some((x) => x.src === asset.src);
      const next = exists ? prev.filter((x) => x.src !== asset.src) : [asset, ...prev].slice(0, 20);
      try { localStorage.setItem(favKey, JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  };
  const favoriteSet = useMemo(() => new Set(favorites.map((f) => f.src)), [favorites]);
  const [subQuery, setSubQuery] = useState("");
  const [replaceOpen, setReplaceOpen] = useState(false);
  const [replaceWith, setReplaceWith] = useState("");
  const [matchCase, setMatchCase] = useState(false);
  const [editingSubId, setEditingSubId] = useState<string | null>(null);
  const [editingSubText, setEditingSubText] = useState("");
  const [colorScope, setColorScope] = useState<"clip" | "project">("project");

  const selectedVisualClip =
    p.selectedClip && (p.selectedClip.kind === "video" || p.selectedClip.kind === "image")
      ? p.selectedClip
      : null;
  const activeColorScope = selectedVisualClip ? colorScope : "project";
  const editingClipColor = activeColorScope === "clip" && selectedVisualClip;
  const cc = selectedVisualClip?.colorAdjust ?? DEFAULT_CLIP_COLOR;
  const colorLocked = Boolean(editingClipColor && p.selectedTrackLocked);

  useEffect(() => {
    if (!selectedVisualClip) {
      setColorScope("project");
      return;
    }
    setColorScope(hasClipColorAdjust(selectedVisualClip.colorAdjust) ? "clip" : "project");
  }, [selectedVisualClip?.id]);

  useEffect(() => {
    if (!p.colorScopeOverride) return;
    if (p.colorScopeOverride.scope === "clip" && selectedVisualClip) {
      setColorScope("clip");
    } else if (p.colorScopeOverride.scope === "project") {
      setColorScope("project");
    }
  }, [p.colorScopeOverride?.nonce, selectedVisualClip]);

  useEffect(() => {
    const resetCompare = () => p.onCompareColorChange(false);
    window.addEventListener("blur", resetCompare);
    return () => window.removeEventListener("blur", resetCompare);
  }, [p.onCompareColorChange]);

  const subClips = useMemo(
    () =>
      p.project.clips
        .filter((c) => c.kind === "subtitle")
        .sort((a, b) => a.timelineStart - b.timelineStart),
    [p.project.clips]
  );

  const filteredSubs = useMemo(() => {
    const q = subQuery.trim();
    if (!q) return subClips;
    return subClips.filter((c) =>
      matchCase ? c.text.includes(q) : c.text.toLowerCase().includes(q.toLowerCase())
    );
  }, [subClips, subQuery, matchCase]);

  const lockedSubTrackIds = useMemo(
    () => new Set(p.project.tracks.filter((t) => t.kind === "subtitle" && t.locked).map((t) => t.id)),
    [p.project.tracks]
  );

  const matchCount = useMemo(
    () => (replaceOpen && subQuery.trim() ? countSubtitleMatches(subClips, subQuery, matchCase, lockedSubTrackIds) : 0),
    [replaceOpen, subClips, subQuery, matchCase, lockedSubTrackIds]
  );

  const textClips = useMemo(
    () =>
      p.project.clips
        .filter((c) => c.kind === "text")
        .sort((a, b) => a.timelineStart - b.timelineStart),
    [p.project.clips]
  );

  const mediaAssets = useMemo(
    () => deriveMediaLibrary(p.project.clips, p.project.mediaBin),
    [p.project.clips, p.project.mediaBin]
  );

  const subTracks = p.project.tracks.filter((t) => t.kind === "subtitle");
  const targetSubTrack =
    subTracks.find((t) => t.id === p.activeTrackId) ??
    subTracks.find((t) => !t.locked) ??
    subTracks[0];
  const targetSubTrackId = targetSubTrack?.id ?? "s1";
  const targetSubCount = subClips.filter((c) => c.trackId === targetSubTrackId).length;
  const subMetaLabel = formatSubMetaLabel(p.project.subMeta);
  const subLocked = Boolean(targetSubTrack?.locked);
  const primaryVideoTrack = p.project.tracks.find((t) => t.id === "v1") ?? p.project.tracks.find((t) => t.kind === "video");
  const v1Locked = Boolean(primaryVideoTrack?.locked);
  const subLockHint = subLocked ? "Desbloquea la pista de subtítulos" : undefined;
  const v1LockHint = v1Locked ? `Desbloquea la pista de video principal (${primaryVideoTrack?.label ?? "V1"})` : undefined;

  const resetColor = () => {
    if (editingClipColor && selectedVisualClip && p.onUpdateClipColor) {
      p.onUpdateClipColor(selectedVisualClip.id, null);
      return;
    }
    p.onUpdateProject({
      filterPreset: "none",
      brightness: 0,
      contrast: 1,
      saturation: 1,
      temperature: 0,
      tint: 0,
      sharpness: 0,
      shadows: 0,
      highlights: 0,
      vignette: false,
      lutPath: null,
    });
  };

  const cVals = editingClipColor ? cc : p.project;
  const cPreset = editingClipColor ? (cc.filterPreset || "none") : p.project.filterPreset;
  const updateColor = (patch: Partial<StudioClipColor>) => {
    if (editingClipColor && selectedVisualClip && p.onUpdateClipColor) {
      p.onUpdateClipColor(selectedVisualClip.id, { ...patch, autoEnhanced: false });
    } else {
      p.onUpdateProject(patch);
    }
  };

  return (
    <aside
      aria-label="Herramientas de Dory Studio"
      style={p.mobileSheet ? undefined : { width: p.widthPx }}
      className={
        p.mobileSheet
          ? "flex-1 min-h-0 w-full bg-[var(--studio-panel)] flex flex-col"
          : "shrink-0 border-r border-[var(--studio-border)] bg-[var(--studio-panel)] flex flex-col min-w-[230px] max-w-[420px]"
      }
    >
      <LayoutGroup id="studio-left-tabs">
        <div
          role="tablist"
          aria-label="Pestañas de herramientas"
          className="grid grid-cols-5 p-1.5 gap-0.5 border-b border-[var(--studio-border)]"
        >
          {TABS.map((t) => {
            const Icon = t.icon;
            const active = p.tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => p.onTabChange(t.id)}
                className={`relative py-1.5 rounded-[7px] flex flex-col items-center gap-0.5 text-[11px] font-medium cursor-pointer transition-colors ${
                  active
                    ? "text-[var(--studio-text)]"
                    : "text-[var(--studio-text-muted)] hover:text-[var(--studio-text)] hover:bg-[var(--studio-hover)]/45"
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="studio-left-tab-pill"
                    transition={SPRING_DETENT}
                    aria-hidden="true"
                    className="absolute inset-0 rounded-[8px] bg-[var(--studio-elevated)] border border-[var(--studio-border-strong)] shadow-[var(--specular-top)]"
                  />
                )}
                <Icon
                  className="relative z-10 w-3.5 h-3.5 transition-colors"
                  style={{ color: active ? "var(--accent-text)" : undefined }}
                />
                <span className="relative z-10">{t.label}</span>
              </button>
            );
          })}
        </div>
      </LayoutGroup>

      <div className="flex-1 overflow-y-auto studio-scroll p-3 flex flex-col gap-3">
        {p.tab === "media" && (
          <div
            data-drop-zone="media-bin"
            className="flex flex-col gap-3 rounded-[9px] transition"
          >
            <div className="text-[11.5px] font-semibold text-[var(--studio-text-secondary)]">Importar</div>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={() => p.onAddMedia("video")} className="p-3 rounded-[14px] border border-white/10 bg-[#141a28] hover:border-[var(--accent-border)] hover:bg-[#192134] text-left cursor-pointer transition-colors flex flex-col gap-2">
                <span className="w-8 h-8 rounded-[10px] bg-blue-500/18 text-blue-300 flex items-center justify-center">
                  <Upload className="w-4 h-4" />
                </span>
                <div className="text-[12.5px] font-semibold text-white">Video base</div>
              </button>
              <button type="button" onClick={() => p.onAddMedia("overlay")} className="p-3 rounded-[14px] border border-white/10 bg-[#141a28] hover:border-indigo-400/40 hover:bg-[#192134] text-left cursor-pointer transition-colors flex flex-col gap-2">
                <span className="w-8 h-8 rounded-[10px] bg-indigo-500/18 text-indigo-300 flex items-center justify-center">
                  <Layers className="w-4 h-4" />
                </span>
                <div className="text-[12.5px] font-semibold text-white">Capa extra</div>
              </button>
              <button type="button" onClick={() => p.onAddMedia("image")} className="p-3 rounded-[14px] border border-white/10 bg-[#141a28] hover:border-purple-400/40 hover:bg-[#192134] text-left cursor-pointer transition-colors flex flex-col gap-2">
                <span className="w-8 h-8 rounded-[10px] bg-purple-500/18 text-purple-300 flex items-center justify-center">
                  <ImagePlus className="w-4 h-4" />
                </span>
                <div className="text-[12.5px] font-semibold text-white">Imagen</div>
              </button>
              <button type="button" onClick={() => p.onAddMedia("audio")} className="p-3 rounded-[14px] border border-white/10 bg-[#141a28] hover:border-emerald-400/40 hover:bg-[#192134] text-left cursor-pointer transition-colors flex flex-col gap-2">
                <span className="w-8 h-8 rounded-[10px] bg-emerald-500/18 text-emerald-300 flex items-center justify-center">
                  <Music className="w-4 h-4" />
                </span>
                <div className="text-[12.5px] font-semibold text-white">Audio / Música</div>
              </button>
            </div>

            {p.onApplyRecipe && (
              <div className="flex flex-col gap-1.5">
                <div className="text-[11.5px] font-semibold text-[var(--studio-text-secondary)] flex items-center gap-1.5">
                  <Sparkles className="w-3 h-3 text-[var(--accent-text)]" /> Recetas de 1 clic
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  {([
                    { id: "tiktok", label: "TikTok / Reel", sub: "9:16 + subs + guía" },
                    { id: "class", label: "Clase / Expo", sub: "Voz clara + subs" },
                    { id: "meme", label: "Humor / Meme", sub: "Estilo ágil" },
                    { id: "clean-audio", label: "Solo audio pro", sub: "Nivelar y limpiar" },
                  ] as const).map((rc) => (
                    <button
                      key={rc.id}
                      type="button"
                      onClick={() => p.onApplyRecipe?.(rc.id)}
                      className="px-2.5 py-2 rounded-[9px] border border-[var(--studio-border)] bg-[var(--studio-bg)]/70 hover:border-[var(--studio-border-strong)] hover:bg-[var(--studio-elevated)] text-left cursor-pointer transition-colors"
                    >
                      <div className="text-[11.5px] font-medium text-[var(--studio-text)] truncate">{rc.label}</div>
                      <div className="text-[10.5px] text-[var(--studio-text-muted)] truncate">{rc.sub}</div>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {favorites.length > 0 && (
              <>
                <div className="h-px bg-white/8" />
                <div className="flex items-center justify-between text-[11px] font-semibold text-white/65">
                  <span className="flex items-center gap-1">
                    <Star className="w-3 h-3 text-[#fbbf24] fill-[#fbbf24]" /> Favoritos ({favorites.length})
                  </span>
                </div>
                <div className="flex flex-col gap-1">
                  {favorites.map((fav) => {
                    const favMissing = p.missingPaths.has(fav.src);
                    const favLocalOnly = !favMissing && Boolean(p.localOnlyPaths?.has(fav.src));
                    return (
                    <div
                      key={fav.src}
                      onPointerDown={(e) => {
                        if (favMissing) return;
                        if ((e.target as HTMLElement).closest("button[data-bin-remove]")) return;
                        p.onBeginDrag(e, { type: "media-asset", src: fav.src, name: fav.name, kind: fav.kind });
                      }}
                      className={`group drag-card-touch select-none px-2 py-2 md:py-1.5 rounded-[7px] bg-white/4 flex items-center justify-between gap-1.5 ${
                        favMissing ? "opacity-60 cursor-not-allowed" : "hover:bg-white/9 cursor-pointer md:cursor-grab md:active:cursor-grabbing"
                      }`}
                    >
                      <button
                        type="button"
                        disabled={favMissing}
                        onClick={() => !favMissing && p.onImportFavorite?.(fav.src, fav.kind)}
                        title={favMissing ? "Archivo no disponible en esta sesión" : favLocalOnly ? `${fav.name} · Copia local en este dispositivo` : `Añadir favorito: ${fav.name}`}
                        className="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer disabled:cursor-not-allowed"
                      >
                        <MediaAssetThumb
                          src={fav.src}
                          kind={fav.kind}
                          duration={fav.duration}
                          missing={favMissing}
                          localUrl={p.localUrlMap?.[fav.src]}
                          localOnly={favLocalOnly}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="text-[11px] text-white/90 truncate leading-tight">{fav.name}</div>
                          {favMissing ? (
                            <div className="text-[9.5px] text-rose-300 leading-tight mt-0.5">No disponible en esta sesión</div>
                          ) : fav.duration && fav.kind !== "image" ? (
                            <div className="font-mono text-[9.5px] text-[var(--studio-text-muted)] tabular leading-tight mt-0.5">
                              {formatTimecode(fav.duration)}
                            </div>
                          ) : null}
                        </div>
                      </button>
                      <button
                        type="button"
                        data-bin-remove="true"
                        onClick={() => toggleFavorite(fav)}
                        title="Quitar de favoritos"
                        aria-label={`Quitar ${fav.name} de favoritos`}
                        className="p-0.5 rounded text-[#fbbf24] hover:bg-white/10 cursor-pointer shrink-0"
                      >
                        <Star className="w-3 h-3 fill-[#fbbf24]" />
                      </button>
                    </div>
                  );
                  })}
                </div>
              </>
            )}

            <div className="h-px bg-[var(--studio-border)]" />
            <div className="flex items-center justify-between text-[11.5px] font-semibold text-[var(--studio-text-secondary)]">
              <span>Biblioteca ({mediaAssets.length})</span>
              {mediaAssets.length > 0 && (
                <span className="text-[11px] font-normal text-[var(--studio-text-muted)]">
                  <span className="md:hidden">Toca + para añadir</span>
                  <span className="hidden md:inline">Arrastra abajo</span>
                </span>
              )}
            </div>
            <div className="flex flex-col gap-1.5">
              {mediaAssets.length === 0 && (
                <div className="text-[12px] text-[var(--studio-text-muted)] py-6 px-3 text-center border border-dashed border-[var(--studio-border-strong)] rounded-[10px] bg-[var(--studio-bg)]/45">
                  Importa o arrastra videos, imágenes o música aquí.
                </div>
              )}
              {mediaAssets.map((a) => {
                const isMissing = p.missingPaths.has(a.src);
                const isLocalOnly = !isMissing && Boolean(p.localOnlyPaths?.has(a.src));
                return (
                  <div
                    key={a.src}
                    onPointerDown={(e) => {
                      if ((e.target as HTMLElement).closest("button[data-bin-remove]")) return;
                      p.onBeginDrag(e, {
                        type: "media-asset",
                        src: a.src,
                        name: a.name,
                        kind: a.kind,
                        duration: a.duration,
                        width: a.width,
                        height: a.height,
                        hasAudio: a.hasAudio,
                      });
                    }}
                    title={isMissing ? `Archivo no encontrado: ${a.src}` : isLocalOnly ? `${a.name} · Solo en este dispositivo (reproducción local activa)` : `${a.name} · Toca + para añadir o arrastra a una pista`}
                    className={`group select-none px-2.5 py-2 rounded-[10px] border flex items-center justify-between gap-2 text-left transition-colors ${
                      isMissing
                        ? "bg-[var(--warning-soft)] border-[var(--warning)]/35"
                        : "border-[var(--studio-border)] bg-[var(--studio-bg)]/70 hover:border-[var(--studio-border-strong)] hover:bg-[var(--studio-elevated)]"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        if (a.firstId) {
                          p.onSelectClip(a.firstId);
                          p.onSeek(a.firstStart);
                        } else if (!isMissing && p.onImportFavorite) {
                          p.onImportFavorite(a.src, a.kind);
                        }
                      }}
                      className="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer"
                    >
                      <GripVertical className="hidden md:block w-3 h-3 text-white/30 group-hover:text-white/60 shrink-0 -mr-0.5" />
                      <MediaAssetThumb
                        src={a.src}
                        kind={a.kind}
                        duration={a.duration}
                        missing={isMissing}
                        localUrl={p.localUrlMap?.[a.src]}
                        localOnly={isLocalOnly}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="text-[11.5px] text-white/90 truncate leading-tight flex items-center gap-1">
                          <span className="truncate">{a.name}</span>
                          {isLocalOnly && (
                            <span className="shrink-0 px-1 py-[1px] rounded bg-sky-500/25 border border-sky-400/35 text-[8.5px] font-semibold text-sky-200 leading-none">
                              Local
                            </span>
                          )}
                        </div>
                        <div className="font-mono text-[9.5px] text-[var(--studio-text-muted)] tabular leading-tight mt-0.5 flex items-center gap-1.5">
                          <span>{a.kind === "image" ? "Imagen" : formatTimecode(a.duration || 0)}</span>
                          {a.width && a.height ? <span>{a.width}×{a.height}</span> : null}
                        </div>
                      </div>
                    </button>
                    {!isMissing && p.onImportFavorite && (
                      <button
                        type="button"
                        data-bin-remove="true"
                        onClick={() => p.onImportFavorite?.(a.src, a.kind)}
                        title="Añadir al timeline"
                        aria-label={`Añadir ${a.name} al timeline`}
                        className="p-1.5 rounded-[6px] bg-white/8 hover:bg-[var(--accent)] text-white/80 hover:text-white cursor-pointer shrink-0 transition"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      data-bin-remove="true"
                      onClick={() => toggleFavorite({ src: a.src, name: a.name, kind: a.kind, duration: a.duration })}
                      title={favoriteSet.has(a.src) ? "Quitar de favoritos" : "Guardar en favoritos"}
                      aria-label={favoriteSet.has(a.src) ? `Quitar ${a.name} de favoritos` : `Guardar ${a.name} en favoritos`}
                      className={`p-1 rounded hover:bg-white/10 cursor-pointer shrink-0 ${
                        favoriteSet.has(a.src)
                          ? "text-[#fbbf24]"
                          : "text-[var(--studio-text-muted)] md:text-white/25 md:opacity-0 md:group-hover:opacity-100 hover:text-[#fbbf24]"
                      }`}
                    >
                      <Star className={`w-3 h-3 ${favoriteSet.has(a.src) ? "fill-[#fbbf24]" : ""}`} />
                    </button>
                    {isMissing ? (
                      <button
                        type="button"
                        data-bin-remove="true"
                        onClick={() => p.onRelinkAsset(a.src, a.kind)}
                        title="Buscar archivo en tu equipo"
                        aria-label={`Buscar ${a.name}`}
                        className="px-1.5 py-0.5 rounded bg-[var(--danger-fill)] hover:brightness-110 text-[10px] font-medium text-white flex items-center gap-1 cursor-pointer shrink-0"
                      >
                        <Link2 className="w-2.5 h-2.5" /> Buscar
                      </button>
                    ) : a.count > 0 ? (
                      <span className="font-mono text-[11px] tabular text-[var(--studio-text-muted)] shrink-0 pr-0.5">{a.count}×</span>
                    ) : (
                      <button
                        type="button"
                        data-bin-remove="true"
                        onClick={() => p.onRemoveBinAsset(a.src)}
                        title="Quitar de la biblioteca"
                        aria-label="Quitar de la biblioteca"
                        className="p-0.5 rounded text-[var(--studio-text-muted)] hover:text-[#ff6b6b] hover:bg-white/10 cursor-pointer shrink-0"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {p.tab === "text" && (
          <>
            <div className="grid grid-cols-3 p-0.5 rounded-[7px] bg-white/6 border border-white/8">
              <button type="button" onClick={() => setTextMode("templates")} className={`py-1 rounded-[5px] text-[11px] font-medium cursor-pointer ${textMode === "templates" ? "bg-white/14 text-white" : "text-white/55"}`}>
                Títulos
              </button>
              <button type="button" onClick={() => setTextMode("stickers")} className={`py-1 rounded-[5px] text-[11px] font-medium cursor-pointer ${textMode === "stickers" ? "bg-white/14 text-white" : "text-white/55"}`}>
                Stickers
              </button>
              <button type="button" onClick={() => setTextMode("logo")} className={`py-1 rounded-[5px] text-[11px] font-medium cursor-pointer ${textMode === "logo" ? "bg-white/14 text-white" : "text-white/55"}`}>
                Logo
              </button>
            </div>

            {textMode === "templates" && (
              <>
                {TEXT_CATEGORY_LABELS.map((cat) => {
                  const items = GRAPHIC_TEXT_PRESETS.filter((tpl) => tpl.category === cat.id);
                  return (
                    <div key={cat.id} className="flex flex-col gap-1.5">
                      <div className="text-[11px] font-semibold uppercase tracking-[0.05em] text-[var(--studio-text-muted)]">
                        {cat.label}
                      </div>
                      {items.map((tpl) => (
                        <button
                          key={tpl.id}
                          type="button"
                          onPointerDown={(e) => p.onBeginDrag(e, {
                            type: "text-template",
                            name: tpl.name,
                            text: tpl.text,
                            fontSize: tpl.fontSize,
                            posX: tpl.posX,
                            posY: tpl.posY,
                            color: tpl.color,
                            bgColor: tpl.bgColor,
                            bgOpacity: tpl.bgOpacity,
                            fontWeight: tpl.fontWeight,
                            textAlign: tpl.textAlign,
                            duration: tpl.duration,
                            fadeIn: tpl.fadeIn,
                            fadeOut: tpl.fadeOut,
                          })}
                          onClick={() => p.onAddTextPreset(tpl)}
                          className="drag-card-touch select-none p-2.5 md:p-2 rounded-[8px] border border-white/10 bg-white/4 hover:bg-white/10 text-left cursor-pointer md:cursor-grab md:active:cursor-grabbing transition flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0 flex items-center gap-2">
                            <span
                              className="px-1.5 py-0.5 rounded-[4px] text-[11px] font-bold truncate max-w-[140px] shrink-0"
                              style={{
                                color: tpl.color,
                                background:
                                  (tpl.bgOpacity ?? 0) > 0.05
                                    ? tpl.bgColor || "rgba(0,0,0,0.65)"
                                    : "rgba(255,255,255,0.08)",
                              }}
                            >
                              {tpl.text.split("\n")[0]}
                            </span>
                            <span className="text-[10.5px] text-[var(--studio-text-muted)] truncate">{tpl.name}</span>
                          </div>
                          <Plus className="w-3.5 h-3.5 text-white/55 shrink-0" />
                        </button>
                      ))}
                    </div>
                  );
                })}
                <div className="h-px bg-white/8" />
                <div className="text-[11px] font-semibold text-white/65">En la línea de tiempo ({textClips.length})</div>
                <div className="flex flex-col gap-1">
                  {textClips.length === 0 && (
                    <div className="text-[11.5px] text-[var(--studio-text-muted)] py-3 text-center">Sin títulos añadidos todavía.</div>
                  )}
                  {textClips.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => { p.onSelectClip(c.id); p.onSeek(c.timelineStart); }}
                      className="px-2.5 py-1.5 rounded-[6px] bg-white/4 hover:bg-white/9 flex items-center gap-2 text-left cursor-pointer"
                    >
                      <span className="font-mono text-[11px] tabular text-[#fbbf24] shrink-0">{formatTimecode(c.timelineStart)}</span>
                      <span className="text-[11.5px] text-white/90 truncate">{c.text.replace(/\n/g, " · ")}</span>
                    </button>
                  ))}
                </div>
              </>
            )}

            {textMode === "stickers" && (
              <div className="flex flex-col gap-2">
                <p className="text-[11px] text-[var(--studio-text-muted)] leading-snug">
                  Haz clic para añadir un sticker al lienzo. Luego puedes moverlo, girarlo o cambiar su tamaño.
                </p>
                <div className="grid grid-cols-4 gap-1.5">
                  {STICKER_EMOJIS.map((st) => (
                    <button
                      key={st.emoji}
                      type="button"
                      title={st.label}
                      aria-label={`Añadir sticker ${st.label}`}
                      onClick={() => p.onAddSticker?.(st.emoji, st.label)}
                      className="h-11 rounded-[8px] border border-white/10 bg-white/5 hover:bg-white/14 hover:scale-105 transition flex items-center justify-center text-[22px] cursor-pointer"
                    >
                      {st.emoji}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {textMode === "logo" && (() => {
              const wm = p.project.watermark;
              return (
                <div className="flex flex-col gap-3">
                  <p className="text-[11px] text-[var(--studio-text-muted)] leading-snug">
                    Fija el logo de tu canal, escuela o marca en una esquina durante todo el video.
                  </p>
                  <button
                    type="button"
                    onClick={() => p.onPickWatermark?.()}
                    className="aura-btn-accent w-full py-2 text-[11.5px] flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <ImagePlus className="w-3.5 h-3.5" />
                    {wm?.path ? "Cambiar logo…" : "Elegir imagen de logo"}
                  </button>
                  {wm?.path && (
                    <>
                      <div className="p-2 rounded-[7px] bg-white/5 border border-white/10 flex items-center justify-between gap-2">
                        <span className="text-[11px] text-white/90 truncate">{fileBaseName(wm.path)}</span>
                        <button
                          type="button"
                          aria-label="Quitar logo"
                          onClick={() => p.onUpdateWatermark?.(null)}
                          className="p-1 rounded text-[var(--studio-text-muted)] hover:text-[var(--danger)] cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <div className="flex items-center justify-between text-[11.5px] text-white/80">
                        <span>Visible en el video</span>
                        <Switch
                          label="Mostrar logo en el video"
                          checked={wm.enabled}
                          onChange={(enabled) => p.onUpdateWatermark?.({ enabled })}
                        />
                      </div>
                      <div>
                        <div className="text-[11px] font-semibold text-white/65 mb-1.5">Esquina</div>
                        <div className="grid grid-cols-2 gap-1.5">
                          {([
                            { id: "tl", label: "↖ Arriba Izq." },
                            { id: "tr", label: "↗ Arriba Der." },
                            { id: "bl", label: "↙ Abajo Izq." },
                            { id: "br", label: "↘ Abajo Der." },
                          ] as const).map((co) => (
                            <button
                              key={co.id}
                              type="button"
                              onClick={() => p.onUpdateWatermark?.({ corner: co.id })}
                              className={`h-7 rounded-[6px] text-[11px] border cursor-pointer transition-colors ${
                                wm.corner === co.id
                                  ? "bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--studio-text)] font-medium"
                                  : "bg-[var(--studio-elevated)] border-[var(--studio-border)] text-[var(--studio-text-secondary)]"
                              }`}
                            >
                              {co.label}
                            </button>
                          ))}
                        </div>
                      </div>
                      <PrecisionSlider
                        label="Tamaño"
                        value={wm.sizePct}
                        min={5}
                        max={35}
                        step={1}
                        defaultValue={12}
                        formatValue={(v) => `${Math.round(v)}%`}
                        onChange={(sizePct) => p.onUpdateWatermark?.({ sizePct })}
                      />
                      <PrecisionSlider
                        label="Opacidad"
                        value={wm.opacity}
                        min={0.1}
                        max={1}
                        step={0.05}
                        defaultValue={0.8}
                        formatValue={(v) => `${Math.round(v * 100)}%`}
                        parseInput={(raw) => {
                          const n = Number(raw.replace(/[^0-9.-]/g, ""));
                          return Number.isFinite(n) ? n / 100 : null;
                        }}
                        onChange={(opacity) => p.onUpdateWatermark?.({ opacity })}
                      />
                      <PrecisionSlider
                        label="Margen"
                        value={wm.marginPct}
                        min={1}
                        max={12}
                        step={0.5}
                        defaultValue={3.5}
                        formatValue={(v) => `${v.toFixed(1)}%`}
                        onChange={(marginPct) => p.onUpdateWatermark?.({ marginPct })}
                      />
                    </>
                  )}
                </div>
              );
            })()}
          </>
        )}

        {p.tab === "subtitles" && (
          <>
            <div className="grid grid-cols-2 p-0.5 rounded-[7px] bg-white/6 border border-white/8">
              <button type="button" onClick={() => setSubMode("script")} className={`py-1 rounded-[5px] text-[11px] font-medium cursor-pointer ${subMode === "script" ? "bg-white/14 text-white" : "text-white/55"}`}>
                Guion ({subClips.length})
              </button>
              <button type="button" onClick={() => setSubMode("style")} className={`py-1 rounded-[5px] text-[11px] font-medium cursor-pointer ${subMode === "style" ? "bg-white/14 text-white" : "text-white/55"}`}>
                Estilo
              </button>
            </div>

            {subMode === "script" ? (
              <>
                <button
                  type="button"
                  disabled={p.busy !== null || p.hasWhisper === false}
                  title={p.hasWhisper === false ? "Whisper no está disponible en el servidor" : "Transcribir audio automáticamente"}
                  onClick={p.onAutoSubs}
                  className="aura-btn-accent w-full py-2 text-[12px] flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                >
                  <Sparkles className="w-3.5 h-3.5" />{" "}
                  {p.busy === "whisper"
                    ? `Generando… ${Math.max(0, Math.min(100, Math.round(p.subProgress?.percent ?? 0)))}%`
                    : p.hasWhisper === false
                      ? "Subtítulos IA no disponibles"
                      : "Generar automáticos"}
                </button>
                {p.busy === "whisper" && (
                  <SubtitleProgressCard
                    progress={p.subProgress ?? null}
                    elapsedSec={p.subElapsedSec ?? 0}
                    compact
                    onCancel={p.onCancelSubtitles}
                  />
                )}
                <div className="grid grid-cols-2 gap-1.5">
                  <select aria-label="Idioma de subtítulos" value={p.subLang} onChange={(e) => p.onLangChange(e.target.value)} className="px-2 py-1.5 rounded-[6px] bg-white/8 text-[11px] text-white">
                    <option value="es" className="bg-[#18181c]">Español (ES)</option>
                    <option value="en" className="bg-[#18181c]">Inglés (EN)</option>
                    <option value="pt" className="bg-[#18181c]">Portugués (PT)</option>
                    <option value="fr" className="bg-[#18181c]">Francés (FR)</option>
                    <option value="auto" className="bg-[#18181c]">Auto-detectar</option>
                  </select>
                  <select aria-label="Palabras por subtítulo" value={p.maxWords} onChange={(e) => p.onMaxWordsChange(Number(e.target.value))} className="px-2 py-1.5 rounded-[6px] bg-white/8 text-[11px] text-white">
                    <option value={0} className="bg-[#18181c]">Frases</option>
                    <option value={2} className="bg-[#18181c]">2 palabras</option>
                    <option value={3} className="bg-[#18181c]">3 palabras</option>
                    <option value={4} className="bg-[#18181c]">4 palabras</option>
                    <option value={6} className="bg-[#18181c]">6 palabras</option>
                  </select>
                </div>
                {p.hasWhisper && (
                  <div className="flex items-center justify-between gap-2 px-2 py-1 rounded-[6px] bg-[var(--accent-soft)]/60 border border-[var(--accent-border)]/50 text-[10.5px] text-[var(--studio-text-secondary)]">
                    <span>Motor IA</span>
                    <span className="font-mono font-semibold text-[var(--accent-text)]">Large v3 Turbo</span>
                  </div>
                )}
                {subMetaLabel && subClips.length > 0 && (
                  <div className="text-[10.5px] text-[var(--studio-text-muted)] px-0.5 truncate" title={subMetaLabel}>
                    {subMetaLabel}
                  </div>
                )}
                {!(p.hasWhisper && p.hasOpencv && p.hasBgModel) && (
                <div className="p-2 rounded-[7px] border border-[var(--studio-border)] bg-[var(--studio-elevated)]/60 flex flex-col gap-1.5 text-[10.5px]">
                  <div className="font-semibold text-[var(--studio-text-secondary)]">Estado IA en el servidor</div>
                  <div className="flex items-center justify-between gap-2">
                    <span>Subtítulos IA (Whisper)</span>
                    <span className={p.hasWhisper ? "text-[#34d399]" : "text-amber-300"}>
                      {p.hasWhisper ? "Listo" : "No disponible"}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span>Seguir rostro</span>
                    <span className={p.hasOpencv ? "text-[#34d399]" : "text-amber-300"}>
                      {p.hasOpencv ? "Listo" : "No disponible"}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span>Quitar fondo</span>
                    <span className={p.hasBgModel ? "text-[#34d399]" : "text-amber-300"}>
                      {p.hasBgModel ? "Listo" : "No disponible"}
                    </span>
                  </div>
                </div>
                )}
                {subClips.length > 0 && (
                  <button
                    type="button"
                    disabled={p.fillerCount === 0 || v1Locked || subLocked}
                    title={v1Locked ? v1LockHint : subLocked ? subLockHint : undefined}
                    onClick={p.onRemoveFillers}
                    className="w-full py-1.5 rounded-[7px] border border-white/12 bg-white/5 hover:bg-white/10 disabled:opacity-40 text-[11px] font-medium text-white/90 flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Scissors className="w-3 h-3" /> {p.fillerCount > 0 ? `Quitar ${p.fillerCount} muletilla(s)` : "Sin muletillas detectadas"}
                  </button>
                )}
                <div className="flex items-center gap-1">
                  <button type="button" disabled={subLocked} title={subLockHint} onClick={p.onImportSrt} className="flex-1 py-1.5 rounded-[6px] border border-white/10 bg-white/5 hover:bg-white/10 disabled:opacity-35 text-[11px] text-white/85 cursor-pointer truncate">Importar .SRT</button>
                  <button type="button" disabled={subClips.length === 0} onClick={p.onExportSrt} title="Exportar subtítulos con tiempos (.SRT)" className="px-2 py-1.5 rounded-[6px] border border-white/10 bg-white/5 hover:bg-white/10 disabled:opacity-35 text-[11px] text-white/85 flex items-center gap-1 cursor-pointer shrink-0"><Download className="w-3 h-3" />.SRT</button>
                  <button type="button" disabled={subClips.length === 0} onClick={p.onExportTxt} title="Exportar guion limpio para estudiar o entregar (.TXT)" className="px-2 py-1.5 rounded-[6px] border border-white/10 bg-white/5 hover:bg-white/10 disabled:opacity-35 text-[11px] text-white/85 flex items-center gap-1 cursor-pointer shrink-0"><FileText className="w-3 h-3" />.TXT</button>
                  <button type="button" disabled={subLocked} title={subLockHint ?? "Añadir línea"} aria-label="Añadir línea" onClick={p.onAddSubLine} className="p-1.5 rounded-[6px] border border-white/10 bg-white/5 hover:bg-white/10 disabled:opacity-35 text-white/85 cursor-pointer shrink-0"><Plus className="w-3.5 h-3.5" /></button>
                  {p.onClearSubs && (
                    <button
                      type="button"
                      disabled={subLocked || targetSubCount === 0}
                      title={subLockHint ?? (targetSubCount > 0 ? `Vaciar subtítulos de ${targetSubTrack?.label ?? "S1"} (${targetSubCount})` : "No hay subtítulos en esta pista")}
                      aria-label="Vaciar subtítulos de la pista"
                      onClick={() => p.onClearSubs?.(targetSubTrackId)}
                      className="p-1.5 rounded-[6px] border border-white/10 bg-white/5 hover:bg-[#ff6b6b]/18 hover:border-[#ff6b6b]/35 hover:text-[#ff8585] disabled:opacity-30 text-white/65 cursor-pointer shrink-0 transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                {(subClips.length > 0 || subQuery.length > 0) && (
                  <div className="flex flex-col gap-1.5">
                    <div className="flex items-center gap-1">
                      <div className="relative flex-1 min-w-0">
                        <Search className="w-3 h-3 text-[var(--studio-text-muted)] absolute left-2 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={subQuery}
                          onChange={(e) => setSubQuery(e.target.value)}
                          placeholder="Buscar palabra o frase…"
                          className="w-full pl-7 pr-6 py-1 rounded-[6px] bg-white/6 border border-white/10 text-[11px] text-white placeholder:text-[var(--studio-text-muted)]"
                        />
                        {subQuery.length > 0 && (
                          <button
                            type="button"
                            aria-label="Limpiar búsqueda"
                            onClick={() => setSubQuery("")}
                            className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[var(--studio-text-muted)] hover:text-white cursor-pointer"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                      <button
                        type="button"
                        aria-pressed={replaceOpen}
                        title="Buscar y reemplazar en todo el guion"
                        aria-label="Buscar y reemplazar"
                        onClick={() => setReplaceOpen((v) => !v)}
                        className={`h-[26px] w-[26px] shrink-0 rounded-[6px] border flex items-center justify-center cursor-pointer transition-colors ${
                          replaceOpen
                            ? "bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--studio-text)]"
                            : "bg-white/5 border-white/10 text-white/60 hover:text-white hover:bg-white/10"
                        }`}
                      >
                        <ReplaceAll className="w-3 h-3" />
                      </button>
                    </div>
                    {replaceOpen && (
                      <div className="p-2 rounded-[7px] border border-[var(--studio-border)] bg-[var(--studio-elevated)]/70 flex flex-col gap-1.5">
                        <div className="flex items-center gap-1">
                          <input
                            type="text"
                            value={replaceWith}
                            onChange={(e) => setReplaceWith(e.target.value)}
                            placeholder="Reemplazar por…"
                            onKeyDown={(e) => {
                              if (e.key === "Enter" && matchCount > 0 && !subLocked) {
                                p.onReplaceSubText(subQuery, replaceWith, matchCase);
                              }
                            }}
                            className="flex-1 min-w-0 px-2 py-1 rounded-[5px] bg-[var(--studio-bg)] border border-white/10 text-[11px] text-white placeholder:text-[var(--studio-text-muted)]"
                          />
                          <button
                            type="button"
                            aria-pressed={matchCase}
                            title="Distinguir mayúsculas y minúsculas"
                            onClick={() => setMatchCase((v) => !v)}
                            className={`h-[26px] px-1.5 rounded-[5px] border text-[10.5px] font-semibold cursor-pointer ${
                              matchCase
                                ? "bg-[var(--accent-soft)] border-[var(--accent)] text-white"
                                : "bg-[var(--studio-bg)] border-white/10 text-white/55 hover:text-white"
                            }`}
                          >
                            Aa
                          </button>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10.5px] text-[var(--studio-text-muted)] tabular">
                            {subQuery.trim()
                              ? matchCount > 0
                                ? `${matchCount} coincidencia(s)`
                                : "Sin coincidencias"
                              : "Escribe arriba qué buscar"}
                          </span>
                          <button
                            type="button"
                            disabled={subLocked || !subQuery.trim() || matchCount === 0}
                            title={subLockHint}
                            onClick={() => p.onReplaceSubText(subQuery, replaceWith, matchCase)}
                            className="px-2 py-1 rounded-[5px] aura-btn-accent disabled:opacity-35 text-[10.5px] font-medium cursor-pointer"
                          >
                            Reemplazar todo
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
                <div className="flex flex-col gap-1">
                  {filteredSubs.map((c) => {
                    const trLabel = subTracks.length > 1 ? subTracks.find((t) => t.id === c.trackId)?.label : null;
                    const rowLocked = Boolean(p.project.tracks.find((t) => t.id === c.trackId)?.locked);
                    const isEditing = editingSubId === c.id;
                    const commitInlineSub = () => {
                      const next = editingSubText;
                      setEditingSubId(null);
                      if (next === c.text) return;
                      p.onUpdateSubText?.(c.id, next);
                    };
                    return (
                    <div key={c.id} className={`px-2 py-1.5 rounded-[6px] flex gap-1.5 ${isEditing ? "flex-col bg-white/8 ring-1 ring-[var(--accent)]/60" : "items-center bg-white/4 hover:bg-white/8"}`}>
                      {isEditing ? (
                        <>
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono text-[10.5px] tabular text-[#c084fc]">
                              {trLabel ? `${trLabel} · ` : ""}{formatTimecode(c.timelineStart)}
                            </span>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={commitInlineSub}
                                aria-label="Guardar subtítulo"
                                title="Guardar (Enter)"
                                className="h-6 px-2 rounded-[5px] bg-[var(--accent)] text-white flex items-center gap-1 text-[10.5px] font-medium cursor-pointer hover:brightness-110"
                              >
                                <Check className="w-3 h-3" /> Guardar
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingSubId(null)}
                                aria-label="Cancelar edición"
                                title="Cancelar (Escape)"
                                className="h-6 w-6 rounded-[5px] bg-white/8 text-white/70 hover:text-white hover:bg-white/15 flex items-center justify-center cursor-pointer"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </div>
                          </div>
                          <textarea
                            rows={2}
                            autoFocus
                            value={editingSubText}
                            onChange={(e) => setEditingSubText(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" && !e.shiftKey) {
                                e.preventDefault();
                                commitInlineSub();
                              } else if (e.key === "Escape") {
                                e.preventDefault();
                                setEditingSubId(null);
                              }
                            }}
                            aria-label="Editar texto del subtítulo"
                            className="w-full p-1.5 rounded-[5px] bg-[var(--studio-bg)] border border-white/12 text-[12px] text-white resize-none focus:border-[var(--accent)] focus:outline-none"
                          />
                        </>
                      ) : (
                        <>
                          <button type="button" onClick={() => { p.onSelectClip(c.id); p.onSeek(c.timelineStart); }} className="flex-1 min-w-0 flex items-center gap-2 text-left cursor-pointer">
                            {trLabel && (
                              <span className="font-mono text-[9.5px] px-1 py-0.5 rounded bg-white/8 text-white/60 shrink-0">{trLabel}</span>
                            )}
                            <span className="font-mono text-[11px] tabular text-[#c084fc] shrink-0">{formatTimecode(c.timelineStart)}</span>
                            <span className="text-[11px] text-white/85 truncate">{c.text}</span>
                            {c.edited && (
                              <span
                                className="w-1.5 h-1.5 rounded-full bg-amber-400/90 shrink-0"
                                title="Editado manualmente"
                              />
                            )}
                          </button>
                          {p.onUpdateSubText && (
                            <button
                              type="button"
                              disabled={rowLocked}
                              onClick={() => {
                                p.onSelectClip(c.id);
                                p.onSeek(c.timelineStart);
                                setEditingSubId(c.id);
                                setEditingSubText(c.text);
                              }}
                              aria-label="Editar texto del subtítulo"
                              title={rowLocked ? "Pista bloqueada" : "Editar texto"}
                              className="p-1 rounded hover:bg-[var(--accent-soft)] disabled:opacity-30 text-white/55 hover:text-[var(--accent-text)] cursor-pointer shrink-0"
                            >
                              <Pencil className="w-3 h-3" />
                            </button>
                          )}
                          {p.onDeleteSubLine && (
                            <button
                              type="button"
                              disabled={rowLocked}
                              onClick={() => p.onDeleteSubLine?.(c.id)}
                              aria-label="Eliminar línea de subtítulo"
                              title={rowLocked ? "Pista bloqueada" : "Eliminar solo este subtítulo (no recorta el video)"}
                              className="p-1 rounded hover:bg-[#ff6b6b]/20 disabled:opacity-30 text-[var(--studio-text-muted)] hover:text-[#ff8585] cursor-pointer shrink-0"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          )}
                        </>
                      )}
                    </div>
                    );
                  })}
                </div>
              </>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-1.5">
                  {SUBTITLE_PRESETS.map((sp) => (
                    <button
                      key={sp.id}
                      type="button"
                      onPointerDown={(e) => p.onBeginDrag(e, { type: "subtitle-style", label: sp.label, style: sp.style as Partial<StudioSubStyle> })}
                      onClick={() => p.onUpdateSubStyle(sp.style as Partial<StudioSubStyle>)}
                      title="Clic o arrastra al lienzo o pista Subs"
                      className="drag-card-touch select-none p-2.5 md:p-2 rounded-[7px] bg-white/5 hover:bg-white/10 border border-white/8 flex flex-col items-center gap-0.5 cursor-pointer md:cursor-grab md:active:cursor-grabbing"
                    >
                      <span
                        className="text-[11px] leading-tight truncate max-w-full px-1.5 py-0.5 rounded-[3px]"
                        style={{
                          color: sp.style.textColor,
                          fontWeight: sp.style.bold ? 800 : 500,
                          textTransform: sp.style.uppercase ? "uppercase" : "none",
                          background: sp.style.bgBox ? "rgba(0,0,0,0.65)" : "transparent",
                          textShadow: sp.style.bgBox ? "none" : `0 1px 4px ${sp.style.outlineColor}`,
                        }}
                      >
                        Aa
                      </span>
                      <span className="text-[11px] text-[var(--studio-text-secondary)]">{sp.label}</span>
                    </button>
                  ))}
                </div>
                <div className="flex items-center justify-between text-[11.5px] text-white/80">
                  <span>Resaltar al hablar</span>
                  <Switch label="Resaltar al hablar" checked={s.karaoke} onChange={(karaoke) => p.onUpdateSubStyle({ karaoke })} />
                </div>
                <div className="grid grid-cols-5 gap-1">
                  {(["none", "pop", "elastic", "fade", "slide"] as const).map((anim) => (
                    <button key={anim} type="button" onClick={() => p.onUpdateSubStyle({ animation: anim })} className={`h-7 rounded-[6px] text-[10.5px] border cursor-pointer transition-colors ${s.animation === anim ? "bg-[var(--accent-soft)] text-[var(--studio-text)] border-[var(--accent)] font-medium" : "bg-[var(--studio-elevated)] border-[var(--studio-border)] text-[var(--studio-text-secondary)] hover:bg-[var(--studio-hover)]"}`}>
                      {anim === "none" ? "Fija" : anim === "pop" ? "Pop" : anim === "elastic" ? "Rebote" : anim === "fade" ? "Suave" : "Subir"}
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    disabled={subClips.length === 0 || subLocked}
                    title={subLockHint}
                    onClick={p.onApplySubEmphasis}
                    className="py-1.5 rounded-[7px] border border-[var(--studio-border)] bg-[var(--studio-elevated)] hover:bg-[var(--studio-hover)] disabled:opacity-35 text-[11px] font-medium text-[var(--studio-text)] cursor-pointer"
                  >
                    Destacar palabras
                  </button>
                  <button
                    type="button"
                    disabled={subClips.length === 0 || subLocked}
                    title={subLockHint}
                    onClick={p.onApplySubEmojis}
                    className="py-1.5 rounded-[7px] border border-[var(--studio-border)] bg-[var(--studio-elevated)] hover:bg-[var(--studio-hover)] disabled:opacity-35 text-[11px] font-medium text-[var(--studio-text)] cursor-pointer"
                  >
                    Añadir emojis
                  </button>
                </div>
                <div className="grid grid-cols-3 gap-1">
                  {(["top", "center", "bottom"] as const).map((pos) => (
                    <button key={pos} type="button" onClick={() => p.onUpdateSubStyle({ position: pos })} className={`h-7 rounded-[6px] text-[11px] border cursor-pointer transition-colors ${s.position === pos ? "bg-[var(--accent-soft)] text-[var(--studio-text)] border-[var(--accent)] font-medium" : "bg-[var(--studio-elevated)] border-[var(--studio-border)] text-[var(--studio-text-secondary)] hover:bg-[var(--studio-hover)]"}`}>
                      {pos === "top" ? "Arriba" : pos === "center" ? "Centro" : "Abajo"}
                    </button>
                  ))}
                </div>
                <select value={s.fontFamily} onChange={(e) => p.onUpdateSubStyle({ fontFamily: e.target.value })} className="px-2 py-1.5 rounded-[6px] bg-white/8 text-[11.5px] text-white">
                  {s.fontFamily && !p.fonts.includes(s.fontFamily) && (
                    <option value={s.fontFamily} className="bg-[#18181c]">{s.fontFamily} (no instalada)</option>
                  )}
                  {p.fonts.map((f) => <option key={f} value={f} className="bg-[#18181c]">{f}</option>)}
                </select>
                <div className="grid grid-cols-2 gap-2.5">
                  <PrecisionSlider label="Tamaño" value={s.fontSize} min={18} max={56} step={1} defaultValue={34} formatValue={(v) => `${Math.round(v)}px`} onChange={(fontSize) => p.onUpdateSubStyle({ fontSize })} />
                  <PrecisionSlider label="Borde" value={s.outlineWidth} min={0} max={8} step={1} defaultValue={3} formatValue={(v) => `${Math.round(v)}px`} onChange={(outlineWidth) => p.onUpdateSubStyle({ outlineWidth })} />
                </div>
                <div className="grid grid-cols-3 gap-1">
                  <button type="button" onClick={() => p.onUpdateSubStyle({ uppercase: !s.uppercase })} className={`h-7 rounded-[6px] text-[11px] border cursor-pointer transition-colors ${s.uppercase ? "bg-[var(--accent-soft)] text-[var(--studio-text)] border-[var(--accent)] font-medium" : "bg-[var(--studio-elevated)] border-[var(--studio-border)] text-[var(--studio-text-secondary)]"}`}>AA</button>
                  <button type="button" onClick={() => p.onUpdateSubStyle({ bold: !s.bold })} className={`h-7 rounded-[6px] text-[11px] border cursor-pointer transition-colors ${s.bold ? "bg-[var(--accent-soft)] text-[var(--studio-text)] border-[var(--accent)] font-bold" : "bg-[var(--studio-elevated)] border-[var(--studio-border)] text-[var(--studio-text-secondary)]"}`}>B</button>
                  <button type="button" onClick={() => p.onUpdateSubStyle({ bgBox: !s.bgBox })} className={`h-7 rounded-[6px] text-[11px] border cursor-pointer transition-colors ${s.bgBox ? "bg-[var(--accent-soft)] text-[var(--studio-text)] border-[var(--accent)] font-medium" : "bg-[var(--studio-elevated)] border-[var(--studio-border)] text-[var(--studio-text-secondary)]"}`}>Caja</button>
                </div>
                <div className="grid grid-cols-3 gap-1.5 text-[11px] text-[var(--studio-text-secondary)]">
                  <label className="flex flex-col gap-0.5">Texto<input type="color" value={s.textColor} onChange={(e) => p.onUpdateSubStyle({ textColor: e.target.value })} className="w-full h-6 rounded cursor-pointer bg-transparent" /></label>
                  <label className="flex flex-col gap-0.5">Resalte<input type="color" value={s.highlightColor} onChange={(e) => p.onUpdateSubStyle({ highlightColor: e.target.value })} className="w-full h-6 rounded cursor-pointer bg-transparent" /></label>
                  <label className="flex flex-col gap-0.5">Borde<input type="color" value={s.outlineColor} onChange={(e) => p.onUpdateSubStyle({ outlineColor: e.target.value })} className="w-full h-6 rounded cursor-pointer bg-transparent" /></label>
                </div>
              </>
            )}
          </>
        )}

        {p.tab === "color" && (
          <>
            {selectedVisualClip && (
              <div className="grid grid-cols-2 p-0.5 rounded-[7px] bg-white/6 border border-white/8">
                <button
                  type="button"
                  onClick={() => setColorScope("clip")}
                  className={`py-1 rounded-[5px] text-[11px] font-medium cursor-pointer flex items-center justify-center gap-1 ${
                    activeColorScope === "clip" ? "bg-[var(--accent)] text-white" : "text-white/60 hover:text-white"
                  }`}
                >
                  Este clip
                  {hasClipColorAdjust(selectedVisualClip.colorAdjust) && (
                    <span className="w-1.5 h-1.5 rounded-full bg-[#38bdf8]" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setColorScope("project")}
                  className={`py-1 rounded-[5px] text-[11px] font-medium cursor-pointer ${
                    activeColorScope === "project" ? "bg-white/14 text-white" : "text-white/60 hover:text-white"
                  }`}
                >
                  Todo el video
                </button>
              </div>
            )}

            {editingClipColor && selectedVisualClip && p.onAutoEnhanceClip && (
              <button
                type="button"
                disabled={Boolean(p.busyAutoEnhance) || colorLocked}
                onClick={() => p.onAutoEnhanceClip?.(selectedVisualClip.id)}
                className="aura-btn-accent w-full py-1.5 text-[11.5px] flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-45"
                title="Analiza la luz y el color de este clip y lo mejora automáticamente"
              >
                <Sparkles className="w-3.5 h-3.5" />
                {p.busyAutoEnhance
                  ? "Analizando imagen…"
                  : selectedVisualClip.colorAdjust?.autoEnhanced
                    ? "Volver a auto-mejorar"
                    : "Auto-mejorar este clip"}
              </button>
            )}

            <div className="flex items-center justify-between gap-1.5">
              <button
                type="button"
                onPointerDown={() => p.onCompareColorChange(true)}
                onPointerUp={() => p.onCompareColorChange(false)}
                onPointerLeave={() => p.onCompareColorChange(false)}
                onPointerCancel={() => p.onCompareColorChange(false)}
                className="flex-1 py-1.5 rounded-[6px] bg-white/6 hover:bg-white/12 border border-white/10 text-[11px] text-white/85 flex items-center justify-center gap-1.5 cursor-pointer"
                title="Mantén pulsado para comparar con la imagen original"
              >
                <Eye className="w-3 h-3" /> Antes / Después
              </button>
              <button
                type="button"
                disabled={colorLocked}
                onClick={resetColor}
                className="px-2.5 py-1.5 rounded-[6px] bg-white/6 hover:bg-white/12 disabled:opacity-40 border border-white/10 text-[11px] text-white/75 flex items-center gap-1 cursor-pointer"
                title={editingClipColor ? "Restablecer color de este clip" : "Restablecer todos los ajustes de color"}
              >
                <RotateCcw className="w-3 h-3" /> Reset
              </button>
            </div>

            {editingClipColor && selectedVisualClip && (
              <div className="text-[11px] text-[var(--studio-text-muted)] -mt-1.5 truncate">
                Ajustando: <span className="text-white/85">{selectedVisualClip.name}</span>
                {colorLocked ? " (pista bloqueada)" : ""}
              </div>
            )}

            <fieldset disabled={colorLocked} className="flex flex-col gap-3 border-0 p-0 m-0 min-w-0 disabled:opacity-50">
            <div className="grid grid-cols-2 gap-1.5">
              {FILTER_PRESETS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onPointerDown={(e) => {
                    if (!editingClipColor) p.onBeginDrag(e, { type: "filter-preset", id: f.id, label: f.label });
                  }}
                  onClick={() => updateColor({ filterPreset: f.id })}
                  title={editingClipColor ? "Aplicar filtro solo a este clip" : "Clic o arrastra al lienzo"}
                  className={`drag-card-touch select-none p-2 md:p-1.5 rounded-[7px] flex items-center gap-2 border cursor-pointer ${cPreset === f.id ? "border-[var(--accent)] bg-[var(--accent-soft)]" : "border-[var(--studio-border)] bg-[var(--studio-elevated)] hover:bg-[var(--studio-hover)]"}`}
                >
                  <span className="w-4 h-4 rounded-[4px] shrink-0" style={{ background: f.swatch }} />
                  <span className="text-[11px] text-white/90">{f.label}</span>
                </button>
              ))}
            </div>

            <div className="text-[11px] font-semibold uppercase tracking-[0.05em] text-[var(--studio-text-muted)] pt-1">Luz</div>
            <PrecisionSlider label="Brillo" value={cVals.brightness} min={-0.4} max={0.4} step={0.02} defaultValue={0} formatValue={(v) => `${Math.round(v * 100)}%`} parseInput={(s) => Number(s.replace(/[^0-9.-]/g, "")) / 100} onChange={(brightness) => updateColor({ brightness })} />
            <PrecisionSlider label="Contraste" value={cVals.contrast} min={0.6} max={1.6} step={0.02} defaultValue={1} formatValue={(v) => `${Math.round(v * 100)}%`} parseInput={(s) => Number(s.replace(/[^0-9.-]/g, "")) / 100} onChange={(contrast) => updateColor({ contrast })} />
            <PrecisionSlider label="Sombras" value={cVals.shadows} min={-0.5} max={0.5} step={0.05} defaultValue={0} formatValue={(v) => `${Math.round(v * 100)}%`} parseInput={(s) => Number(s.replace(/[^0-9.-]/g, "")) / 100} onChange={(shadows) => updateColor({ shadows })} />
            <PrecisionSlider label="Luces" value={cVals.highlights} min={-0.5} max={0.5} step={0.05} defaultValue={0} formatValue={(v) => `${Math.round(v * 100)}%`} parseInput={(s) => Number(s.replace(/[^0-9.-]/g, "")) / 100} onChange={(highlights) => updateColor({ highlights })} />

            <div className="text-[11px] font-semibold uppercase tracking-[0.05em] text-[var(--studio-text-muted)] pt-1">Balance y detalle</div>
            <PrecisionSlider label="Saturación" value={cVals.saturation} min={0} max={2} step={0.05} defaultValue={1} formatValue={(v) => `${Math.round(v * 100)}%`} parseInput={(s) => Number(s.replace(/[^0-9.-]/g, "")) / 100} onChange={(saturation) => updateColor({ saturation })} />
            <PrecisionSlider label="Temperatura" value={cVals.temperature} min={-1} max={1} step={0.05} defaultValue={0} formatValue={(v) => `${Math.round(v * 100)}%`} parseInput={(s) => Number(s.replace(/[^0-9.-]/g, "")) / 100} onChange={(temperature) => updateColor({ temperature })} />
            <PrecisionSlider label="Tinte" value={cVals.tint} min={-1} max={1} step={0.05} defaultValue={0} formatValue={(v) => `${Math.round(v * 100)}%`} parseInput={(s) => Number(s.replace(/[^0-9.-]/g, "")) / 100} onChange={(tint) => updateColor({ tint })} />
            <PrecisionSlider label="Nitidez" value={cVals.sharpness} min={0} max={2} step={0.1} defaultValue={0} formatValue={(v) => `${Math.round(v * 50)}%`} parseInput={(s) => Number(s.replace(/[^0-9.-]/g, "")) / 50} onChange={(sharpness) => updateColor({ sharpness })} />
            </fieldset>

            {!editingClipColor && (
            <>
            <div className="flex items-center justify-between text-[11.5px] text-white/80 pt-0.5">
              <span>Viñeta (bordes oscuros)</span>
              <Switch label="Viñeta (bordes oscuros)" checked={p.project.vignette} onChange={(vignette) => p.onUpdateProject({ vignette })} />
            </div>

            <div className="h-px bg-white/8 my-0.5" />
            <div
              data-drop-zone="color-lut"
              className="rounded-[8px] transition flex flex-col gap-1.5"
            >
            <div className="text-[11px] font-semibold text-white/65 flex items-center justify-between">
              <span>Filtro de color (.cube / LUT)</span>
              {p.project.lutPath && p.missingPaths.has(p.project.lutPath) && (
                <span className="text-[10px] text-[#ff8585] font-medium">No encontrado</span>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={p.onPickLut}
                className={`flex-1 py-1.5 px-2 rounded-[7px] border text-[11px] flex items-center justify-center gap-1.5 cursor-pointer truncate ${
                  p.project.lutPath && p.missingPaths.has(p.project.lutPath)
                    ? "border-[#ff453a]/60 bg-[#ff453a]/15 text-[#ffc4c0]"
                    : "border-white/10 bg-white/5 hover:bg-white/10 text-white/85"
                }`}
              >
                <FolderOpen className="w-3 h-3 shrink-0" />
                <span className="truncate">
                  {p.project.lutPath
                    ? p.missingPaths.has(p.project.lutPath)
                      ? `Buscar: ${fileBaseName(p.project.lutPath)}`
                      : fileBaseName(p.project.lutPath)
                    : "Cargar archivo .cube"}
                </span>
              </button>
              {p.project.lutPath && (
                <button type="button" aria-label="Quitar filtro" onClick={() => p.onUpdateProject({ lutPath: null })} className="p-1.5 rounded-[7px] border border-white/10 bg-white/5 hover:bg-white/10 text-white/65 cursor-pointer">
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
            </div>

            <div className="h-px bg-white/8 my-0.5" />
            <div className="text-[11px] font-semibold text-white/65">Estilos guardados</div>
            <p className="text-[11px] text-[var(--studio-text-muted)] -mt-1.5">Color, subtítulos y audio juntos.</p>
            <div className="flex items-center gap-1">
              <input
                type="text"
                value={presetName}
                onChange={(e) => setPresetName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    const n = presetName.trim();
                    if (!n) return;
                    p.onSavePreset(n);
                    setPresetName("");
                  }
                }}
                placeholder="Ej: Reel nocturno"
                className="flex-1 min-w-0 px-2 py-1 rounded-[6px] bg-white/6 border border-white/10 text-[11px] text-white placeholder:text-[var(--studio-text-muted)]"
              />
              <button
                type="button"
                aria-label="Guardar estilo completo"
                onClick={() => {
                  const n = presetName.trim();
                  if (!n) return;
                  p.onSavePreset(n);
                  setPresetName("");
                }}
                className="aura-btn-accent px-2.5 py-1.5 text-[11.5px] cursor-pointer shrink-0"
              >
                <BookmarkPlus className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="flex flex-col gap-1">
              {p.presets.map((pr) => (
                <div key={pr.id} className="flex items-center gap-1 rounded-[6px] bg-white/4 hover:bg-white/8 px-2 py-1">
                  <button type="button" onClick={() => p.onApplyPreset(pr)} className="flex-1 text-left text-[11px] text-white/90 truncate cursor-pointer">
                    {pr.name}
                  </button>
                  <button type="button" aria-label="Eliminar estilo" onClick={() => p.onDeletePreset(pr.id)} className="p-0.5 text-[var(--studio-text-muted)] hover:text-[#ff6b6b] cursor-pointer">
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
            </>
            )}
          </>
        )}

        {p.tab === "audio" && (
          <div className="flex flex-col gap-2.5">
            <div className="p-2.5 rounded-[8px] border border-white/10 bg-white/4 flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <div className="text-[12px] font-medium text-white">Voz en off</div>
                {p.voiceCountdown !== null && p.voiceCountdown !== undefined ? (
                  <span className="font-mono text-[12px] font-bold tabular text-[var(--warning)]">
                    Inicia en {p.voiceCountdown}…
                  </span>
                ) : p.isRecordingVoice && (
                  <span className="font-mono text-[11px] font-semibold tabular text-[var(--danger)] flex items-center gap-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-[var(--danger)] animate-pulse" />
                    {formatTimecode(p.voiceElapsed)}
                  </span>
                )}
              </div>
              {p.isRecordingVoice && (
                <div className="flex flex-col gap-1">
                  <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                    <div
                      className={`h-full transition-all duration-75 ${p.micClipping ? "bg-[var(--danger)]" : "bg-[#34d399]"}`}
                      style={{ width: `${Math.round((p.micLevel ?? 0) * 100)}%` }}
                    />
                  </div>
                  {p.micClipping && (
                    <span className="text-[10px] font-medium text-[var(--danger)]">
                      Nivel alto: aléjate un poco del micrófono para evitar saturación.
                    </span>
                  )}
                </div>
              )}
              <button
                type="button"
                disabled={p.busyVoiceover}
                onClick={p.onToggleVoiceover}
                className={`w-full py-2 rounded-[7px] text-[12px] font-medium flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 transition ${
                  p.isRecordingVoice || (p.voiceCountdown !== null && p.voiceCountdown !== undefined)
                    ? "bg-[var(--danger-fill)] hover:brightness-110 text-white"
                    : "aura-btn-accent"
                }`}
              >
                {p.busyVoiceover
                  ? "Procesando audio…"
                  : p.voiceCountdown !== null && p.voiceCountdown !== undefined
                    ? "Cancelar cuenta regresiva"
                    : p.isRecordingVoice
                      ? <><Square className="w-3.5 h-3.5" /> Detener y añadir</>
                      : <><Mic className="w-3.5 h-3.5" /> Grabar sobre el video</>}
              </button>
              <span className="text-[11.5px] text-[var(--studio-text-muted)] leading-snug">Graba desde la posición actual del cabezal.</span>
            </div>
            <div className="p-2.5 rounded-[8px] border border-[var(--studio-border)] bg-[var(--studio-elevated)] flex items-center justify-between gap-2">
              <div>
                <div className="text-[12px] font-medium text-[var(--studio-text)]">Limpiar voz</div>
                <div className="text-[11.5px] text-[var(--studio-text-muted)]">Reduce el ruido de fondo</div>
              </div>
              <Switch label="Limpiar voz" checked={p.project.enhanceVoice} onChange={(enhanceVoice) => p.onUpdateProject({ enhanceVoice })} />
            </div>
            <div className="p-2.5 rounded-[8px] border border-[var(--studio-border)] bg-[var(--studio-elevated)] flex items-center justify-between gap-2">
              <div>
                <div className="text-[12px] font-medium text-[var(--studio-text)]">Nivelar volumen</div>
                <div className="text-[11.5px] text-[var(--studio-text-muted)]">Estándar para redes (−14 LUFS)</div>
              </div>
              <Switch label="Nivelar volumen (-14 LUFS)" checked={p.project.normalizeLufs} onChange={(normalizeLufs) => p.onUpdateProject({ normalizeLufs })} />
            </div>
            <div className="p-2.5 rounded-[8px] border border-[var(--studio-border)] bg-[var(--studio-elevated)] flex items-center justify-between gap-2">
              <div>
                <div className="text-[12px] font-medium text-[var(--studio-text)]">Bajar música al hablar</div>
                <div className="text-[11.5px] text-[var(--studio-text-muted)]">Prioriza la voz automáticamente</div>
              </div>
              <Switch label="Bajar música al hablar" checked={p.project.autoDucking} onChange={(autoDucking) => p.onUpdateProject({ autoDucking })} />
            </div>
            <div className="p-2.5 rounded-[8px] border border-[var(--studio-border)] bg-[var(--studio-elevated)] flex flex-col gap-2">
              <div className="text-[12px] font-medium text-[var(--studio-text)]">Efectos de sonido</div>
              <div className="grid grid-cols-3 gap-1">
                {([
                  { id: "whoosh", label: "Whoosh" },
                  { id: "pop", label: "Pop" },
                  { id: "click", label: "Click" },
                  { id: "bass-hit", label: "Impacto" },
                  { id: "riser", label: "Subida" },
                  { id: "bleep", label: "Piiii" },
                ] as const).map((fx) => (
                  <button
                    key={fx.id}
                    type="button"
                    disabled={p.busy !== null}
                    onClick={() => p.onAddSfx(fx.id)}
                    className="h-7 px-1.5 rounded-[6px] border border-[var(--studio-border)] bg-[var(--studio-bg)] hover:bg-[var(--studio-hover)] disabled:opacity-40 text-[11px] font-medium text-[var(--studio-text)] cursor-pointer truncate"
                  >
                    + {fx.label}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  disabled={p.busy !== null}
                  onClick={p.onAutoSfxCuts}
                  className="py-1.5 rounded-[6px] border border-[var(--studio-border-strong)] bg-[var(--studio-bg)] hover:bg-[var(--studio-hover)] disabled:opacity-35 text-[11px] font-medium text-[var(--studio-text)] cursor-pointer"
                >
                  Sonido en cortes
                </button>
                <button
                  type="button"
                  disabled={
                    p.busy !== null ||
                    ((p.project.beatMarkers?.length ?? 0) === 0 &&
                      !p.project.clips.some((c) => (c.beats?.length ?? 0) > 0))
                  }
                  onClick={p.onAutoSfxBeats}
                  className="py-1.5 rounded-[6px] border border-[var(--studio-border-strong)] bg-[var(--studio-bg)] hover:bg-[var(--studio-hover)] disabled:opacity-35 text-[11px] font-medium text-[var(--studio-text)] cursor-pointer"
                >
                  Golpes al ritmo
                </button>
              </div>
            </div>
            <p className="text-[11.5px] text-[var(--studio-text-muted)] leading-snug pt-0.5">
              Selecciona un clip para ajustar su volumen, fundido y voz en el panel derecho.
            </p>
          </div>
        )}
      </div>
    </aside>
  );
}
