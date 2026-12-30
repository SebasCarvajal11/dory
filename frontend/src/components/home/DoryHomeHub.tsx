import { useMemo, useState } from "react";
import {
  Captions,
  Check,
  Clock,
  Copy,
  Download,
  Film,
  FolderOpen,
  HardDrive,
  Image as ImageIcon,
  Images,
  Mic,
  Music,
  Palette,
  Pencil,
  Play,
  Plus,
  Scissors,
  Search,
  Settings,
  SlidersHorizontal,
  Trash2,
  Type,
  X,
} from "lucide-react";
import { DoryMark } from "../desktop/DoryMark";
import { formatBytes } from "../../lib/format";
import { formatTimecode } from "../../lib/editorPresets";
import type { SessionInfo } from "../../lib/api";
import type { WallpaperId } from "../desktop/apps";

export type StudioLaunchKind =
  | "resume"
  | "new-video"
  | "slideshow"
  | "voiceover"
  | "subtitles"
  | "autocut"
  | "color"
  | "thumbnail"
  | "text"
  | "audio"
  | "open-project-dialog"
  | "open-recent";

export interface DraftSummary {
  name: string;
  clipCount: number;
  durationSec: number;
  hasSavedPath: boolean;
}

export interface RecentProjectItem {
  path: string;
  name: string;
  updatedAt: number;
}

interface DoryHomeHubProps {
  wallpaper: WallpaperId;
  backendOnline: boolean;
  ffmpegAvailable: boolean;
  session: SessionInfo | null;
  draft: DraftSummary | null;
  recents: RecentProjectItem[];
  exportsCount: number;
  onLaunchStudio: (kind: StudioLaunchKind, recentPath?: string) => void;
  onOpenExports: () => void;
  onOpenSettings: () => void;
  onDownloadDraft?: () => void;
  onDeleteDraft?: () => void;
  onDownloadRecent?: (item: RecentProjectItem) => void;
  onRenameRecent?: (item: RecentProjectItem, newName: string) => void;
  onDuplicateRecent?: (item: RecentProjectItem) => void;
  onDeleteRecent?: (item: RecentProjectItem) => void;
}

function formatRecentDate(ts: number): string {
  const ms = ts > 1e12 ? ts : ts * 1000;
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("es-ES", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

const AMBIENT_GLOW: Record<WallpaperId, string> = {
  ocean:
    "radial-gradient(ellipse 70% 45% at 15% 0%, rgba(37, 99, 235, 0.16), transparent 70%), radial-gradient(ellipse 55% 40% at 92% 8%, rgba(14, 165, 233, 0.10), transparent 70%)",
  forest:
    "radial-gradient(ellipse 70% 45% at 15% 0%, rgba(16, 185, 129, 0.15), transparent 70%), radial-gradient(ellipse 55% 40% at 92% 8%, rgba(13, 148, 136, 0.10), transparent 70%)",
  sunset:
    "radial-gradient(ellipse 70% 45% at 15% 0%, rgba(251, 146, 60, 0.16), transparent 70%), radial-gradient(ellipse 55% 40% at 92% 8%, rgba(225, 29, 72, 0.10), transparent 70%)",
  graphite:
    "radial-gradient(ellipse 70% 45% at 15% 0%, rgba(100, 116, 139, 0.16), transparent 70%), radial-gradient(ellipse 55% 40% at 92% 8%, rgba(71, 85, 105, 0.10), transparent 70%)",
};

export function DoryHomeHub({
  wallpaper,
  backendOnline,
  ffmpegAvailable,
  session,
  draft,
  recents,
  exportsCount,
  onLaunchStudio,
  onOpenExports,
  onOpenSettings,
  onDownloadDraft,
  onDeleteDraft,
  onDownloadRecent,
  onRenameRecent,
  onDuplicateRecent,
  onDeleteRecent,
}: DoryHomeHubProps) {
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [confirmDeleteKey, setConfirmDeleteKey] = useState<string | null>(null);
  const [editingPath, setEditingPath] = useState<string | null>(null);
  const [editingName, setEditingName] = useState("");

  const submitRename = (item: RecentProjectItem) => {
    const trimmed = editingName.trim();
    setEditingPath(null);
    if (!trimmed || trimmed === item.name) return;
    onRenameRecent?.(item, trimmed);
  };

  const q = query.trim().toLowerCase();
  const showDraft = useMemo(() => {
    if (!draft) return false;
    if (!q) return true;
    return draft.name.toLowerCase().includes(q) || "borrador actual".includes(q);
  }, [draft, q]);

  const filteredRecents = useMemo(() => {
    if (!q) return recents;
    return recents.filter((r) => r.name.toLowerCase().includes(q));
  }, [recents, q]);

  const totalProjects = (draft ? 1 : 0) + recents.length;
  const statusOk = backendOnline && ffmpegAvailable;
  const statusLabel = !backendOnline
    ? "Sin conexión"
    : !ffmpegAvailable
      ? "Sin FFmpeg"
      : "En línea";

  const tools: {
    id: string;
    label: string;
    icon: typeof Captions;
    tint: string;
    onClick: () => void;
  }[] = [
    {
      id: "subtitles",
      label: "Subtítulos",
      icon: Captions,
      tint: "text-violet-300",
      onClick: () => onLaunchStudio("subtitles"),
    },
    {
      id: "autocut",
      label: "Silencios",
      icon: Scissors,
      tint: "text-sky-300",
      onClick: () => onLaunchStudio("autocut"),
    },
    {
      id: "color",
      label: "Color",
      icon: Palette,
      tint: "text-amber-300",
      onClick: () => onLaunchStudio("color"),
    },
    {
      id: "thumbnail",
      label: "Portadas",
      icon: ImageIcon,
      tint: "text-emerald-300",
      onClick: () => onLaunchStudio("thumbnail"),
    },
    {
      id: "text",
      label: "Texto",
      icon: Type,
      tint: "text-orange-300",
      onClick: () => onLaunchStudio("text"),
    },
    {
      id: "audio",
      label: "Audio y SFX",
      icon: Music,
      tint: "text-teal-300",
      onClick: () => onLaunchStudio("audio"),
    },
    {
      id: "open",
      label: "Abrir",
      icon: FolderOpen,
      tint: "text-blue-300",
      onClick: () => onLaunchStudio("open-project-dialog"),
    },
    {
      id: "settings",
      label: "Ajustes",
      icon: SlidersHorizontal,
      tint: "text-slate-300",
      onClick: onOpenSettings,
    },
  ];

  return (
    <div
      className="relative flex h-[100dvh] w-screen flex-col overflow-hidden bg-[var(--studio-bg)] text-[var(--studio-text)]"
      style={{
        backgroundImage: AMBIENT_GLOW[wallpaper],
      }}
    >
      {/* Top bar */}
      <header
        className="mx-auto flex w-full max-w-[920px] shrink-0 items-center justify-between px-4 pb-2 sm:px-6"
        style={{ paddingTop: "max(14px, calc(env(safe-area-inset-top, 0px) + 10px))" }}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex items-center gap-2 rounded-full border border-[var(--studio-border-strong)] bg-[var(--studio-panel)]/90 px-3 py-1.5 backdrop-blur-md">
            <DoryMark size={18} />
            <span className="text-[13px] font-bold tracking-[0.02em] text-[var(--studio-text)]">
              DORY
            </span>
            <span className="h-3 w-px bg-[var(--studio-border-strong)]" aria-hidden="true" />
            <span className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--studio-text-secondary)]">
              <span
                className={`h-2 w-2 rounded-full ${
                  statusOk
                    ? "bg-emerald-400"
                    : backendOnline
                      ? "bg-amber-400"
                      : "bg-rose-400"
                }`}
              />
              {statusLabel}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            aria-label={searchOpen ? "Cerrar búsqueda" : "Buscar proyectos"}
            aria-pressed={searchOpen}
            onClick={() => {
              setSearchOpen((v) => {
                if (v) setQuery("");
                return !v;
              });
            }}
            className={`flex h-9 w-9 cursor-pointer items-center justify-center rounded-full border transition-colors ${
              searchOpen
                ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-text)]"
                : "border-[var(--studio-border)] bg-[var(--studio-panel)] text-[var(--studio-text-secondary)] hover:bg-[var(--studio-hover)] hover:text-[var(--studio-text)]"
            }`}
          >
            {searchOpen ? <X className="h-4 w-4" /> : <Search className="h-4 w-4" />}
          </button>
          <button
            type="button"
            aria-label="Ajustes y almacenamiento"
            onClick={onOpenSettings}
            className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-full border border-[var(--studio-border)] bg-[var(--studio-panel)] text-[var(--studio-text-secondary)] transition-colors hover:bg-[var(--studio-hover)] hover:text-[var(--studio-text)]"
          >
            <Settings className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Main scrollable content */}
      <main className="studio-scroll flex-1 overflow-y-auto px-4 pb-28 sm:px-6">
        <div className="mx-auto flex w-full max-w-[920px] flex-col gap-5 pt-2 sm:gap-6 sm:pt-4">
          <h1 className="sr-only">Dory Studio — Inicio</h1>

          {/* Hero bento row inspired by CapCut, strictly real DORY actions */}
          <section
            aria-label="Acciones principales"
            className="grid grid-cols-2 gap-2.5 sm:grid-cols-[1.35fr_1fr_0.95fr] sm:gap-3"
          >
            {/* Primary hero: Nuevo video */}
            <button
              type="button"
              onClick={() => onLaunchStudio("new-video")}
              className="group relative flex min-h-[124px] cursor-pointer flex-col items-center justify-center gap-2 overflow-hidden rounded-[18px] border border-sky-300/25 p-4 text-center shadow-[0_14px_32px_-18px_rgba(37,99,235,0.75)] transition-transform duration-150 hover:brightness-105 active:scale-[0.985] sm:min-h-[138px]"
              style={{
                background: "linear-gradient(145deg, #2563eb 0%, #0ea5e9 100%)",
              }}
            >
              <span className="flex h-10 w-10 items-center justify-center rounded-[12px] bg-[#0b1220] text-white shadow-sm transition-transform duration-150 group-hover:scale-105">
                <Plus className="h-5 w-5" strokeWidth={2.5} />
              </span>
              <div>
                <div className="text-[15px] font-semibold tracking-[-0.015em] text-white">
                  Nuevo video
                </div>
                <div className="mt-0.5 text-[11.5px] font-medium text-white/80">
                  Editar clips multipista
                </div>
              </div>
            </button>

            {/* Secondary hero: Presentación */}
            <button
              type="button"
              onClick={() => onLaunchStudio("slideshow")}
              className="group flex min-h-[124px] cursor-pointer flex-col items-center justify-center gap-2 rounded-[18px] border border-[var(--studio-border-strong)] bg-[var(--studio-elevated)] p-4 text-center transition-colors duration-150 hover:bg-[var(--studio-hover)] active:scale-[0.985] sm:min-h-[138px]"
              style={{
                backgroundImage:
                  "linear-gradient(160deg, rgba(37,99,235,0.22) 0%, rgba(15,23,42,0.12) 100%)",
              }}
            >
              <span className="flex h-10 w-10 items-center justify-center rounded-[12px] bg-white/10 text-sky-200 ring-1 ring-white/15 transition-transform duration-150 group-hover:scale-105">
                <Images className="h-5 w-5" />
              </span>
              <div>
                <div className="text-[14.5px] font-semibold tracking-[-0.015em] text-[var(--studio-text)]">
                  Presentación
                </div>
                <div className="mt-0.5 text-[11.5px] text-[var(--studio-text-secondary)]">
                  Fotos en video
                </div>
              </div>
            </button>

            {/* Compact right pair: Grabar voz + Exportados */}
            <div className="col-span-2 grid grid-cols-2 gap-2.5 sm:col-span-1 sm:grid-cols-1 sm:gap-3">
              <button
                type="button"
                onClick={() => onLaunchStudio("voiceover")}
                className="flex cursor-pointer items-center gap-2.5 rounded-[14px] border border-[var(--studio-border)] bg-[var(--studio-panel)] px-3.5 py-3 text-left transition-colors hover:border-[var(--studio-border-strong)] hover:bg-[var(--studio-elevated)] active:scale-[0.985]"
              >
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[9px] bg-emerald-500/15 text-emerald-300">
                  <Mic className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <div className="truncate text-[13px] font-semibold text-[var(--studio-text)]">
                    Grabar voz
                  </div>
                  <div className="truncate text-[10.5px] text-[var(--studio-text-muted)]">
                    Voz en off
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={onOpenExports}
                className="flex cursor-pointer items-center justify-between gap-2 rounded-[14px] border border-[var(--studio-border)] bg-[var(--studio-panel)] px-3.5 py-3 text-left transition-colors hover:border-[var(--studio-border-strong)] hover:bg-[var(--studio-elevated)] active:scale-[0.985]"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[9px] bg-sky-500/15 text-sky-300">
                    <Download className="h-4 w-4" />
                  </span>
                  <div className="min-w-0">
                    <div className="truncate text-[13px] font-semibold text-[var(--studio-text)]">
                      Exportados
                    </div>
                    <div className="truncate text-[10.5px] text-[var(--studio-text-muted)]">
                      {exportsCount === 0
                        ? "Tus archivos"
                        : `${exportsCount} listo${exportsCount === 1 ? "" : "s"}`}
                    </div>
                  </div>
                </div>
                {exportsCount > 0 && (
                  <span className="shrink-0 rounded-full bg-[var(--accent-soft)] px-2 py-0.5 font-mono text-[10.5px] font-semibold text-[var(--accent-text)] tabular">
                    {exportsCount}
                  </span>
                )}
              </button>
            </div>
          </section>

          {/* 4×2 quick tools grid — 100% real DORY capabilities */}
          <section aria-label="Herramientas rápidas">
            <div className="grid grid-cols-4 gap-x-2 gap-y-3 sm:gap-3">
              {tools.map((t) => {
                const Icon = t.icon;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={t.onClick}
                    className="group flex cursor-pointer flex-col items-center gap-1.5 active:scale-[0.96]"
                  >
                    <span className="flex h-[54px] w-full items-center justify-center rounded-[14px] border border-[var(--studio-border)] bg-[var(--studio-panel)] transition-colors group-hover:border-[var(--studio-border-strong)] group-hover:bg-[var(--studio-elevated)] sm:h-[60px]">
                      <Icon className={`h-[21px] w-[21px] ${t.tint}`} strokeWidth={1.9} />
                    </span>
                    <span className="max-w-full truncate text-center text-[11px] font-medium leading-tight text-[var(--studio-text-secondary)] group-hover:text-[var(--studio-text)] sm:text-[12px]">
                      {t.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Projects section */}
          <section aria-label="Proyectos" className="mt-1 flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-baseline gap-2">
                <h2 className="text-[17px] font-semibold tracking-[-0.02em] text-[var(--studio-text)]">
                  Proyectos
                </h2>
                {totalProjects > 0 && (
                  <span className="font-mono text-[12px] text-[var(--studio-text-muted)] tabular">
                    {totalProjects}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={onOpenSettings}
                  title="Ver uso de almacenamiento de tu sesión"
                  className="flex cursor-pointer items-center gap-1.5 rounded-full border border-[var(--accent-border)] bg-[var(--accent-soft)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent-text)] transition-colors hover:brightness-110"
                >
                  <HardDrive className="h-3 w-3 shrink-0" />
                  <span className="font-mono tabular">
                    {session ? formatBytes(session.usedBytes) : "Espacio"}
                  </span>
                </button>
                <button
                  type="button"
                  aria-label="Abrir archivo de proyecto"
                  title="Abrir archivo .dory.json"
                  onClick={() => onLaunchStudio("open-project-dialog")}
                  className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-[var(--studio-border)] bg-[var(--studio-panel)] text-[var(--studio-text-secondary)] transition-colors hover:bg-[var(--studio-hover)] hover:text-[var(--studio-text)]"
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {searchOpen && (
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--studio-text-muted)]" />
                <input
                  type="text"
                  autoFocus
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Filtrar proyectos o borrador…"
                  className="w-full rounded-[10px] border border-[var(--studio-border-strong)] bg-[var(--studio-panel)] py-2 pl-9 pr-8 text-[13px] text-[var(--studio-text)] placeholder:text-[var(--studio-text-muted)] focus:border-[var(--accent)] focus:outline-none"
                />
                {query && (
                  <button
                    type="button"
                    aria-label="Limpiar búsqueda"
                    onClick={() => setQuery("")}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 cursor-pointer text-[var(--studio-text-muted)] hover:text-[var(--studio-text)]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            )}

            {showDraft || filteredRecents.length > 0 ? (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {showDraft && draft && (
                  <div className="group flex items-center gap-2 rounded-[14px] border border-[var(--accent-border)] bg-[var(--studio-panel)] p-2.5 text-left transition-colors hover:bg-[var(--studio-elevated)]">
                    <button
                      type="button"
                      onClick={() => onLaunchStudio("resume")}
                      className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 text-left"
                    >
                      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[10px] bg-[var(--accent-soft)] text-[var(--accent-text)]">
                        <Play className="h-4.5 w-4.5 fill-current" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-[13.5px] font-semibold text-[var(--studio-text)]">
                            {draft.name || "Proyecto sin título"}
                          </span>
                          <span className="shrink-0 rounded-full bg-[var(--warning-soft)] px-1.5 py-[1px] text-[10px] font-semibold text-[var(--warning)]">
                            {draft.hasSavedPath ? "Abierto" : "Borrador"}
                          </span>
                        </div>
                        <div className="mt-0.5 flex items-center gap-2 font-mono text-[11px] text-[var(--studio-text-muted)] tabular">
                          <span>{formatTimecode(draft.durationSec)}</span>
                          <span>·</span>
                          <span>
                            {draft.clipCount} clip{draft.clipCount === 1 ? "" : "s"}
                          </span>
                        </div>
                      </div>
                    </button>
                    <div className="flex shrink-0 items-center gap-0.5">
                      {onDownloadDraft && (
                        <button
                          type="button"
                          onClick={onDownloadDraft}
                          title="Descargar copia (.dory.json)"
                          aria-label="Descargar borrador"
                          className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-[var(--studio-text-muted)] hover:bg-[var(--studio-hover)] hover:text-[var(--studio-text)]"
                        >
                          <Download className="h-3.5 w-3.5" />
                        </button>
                      )}
                      {onDeleteDraft && (
                        confirmDeleteKey === "__draft__" ? (
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmDeleteKey(null);
                              onDeleteDraft();
                            }}
                            className="cursor-pointer rounded-md bg-rose-500 px-2 py-1 text-[10.5px] font-semibold text-white hover:bg-rose-600"
                          >
                            Borrar
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteKey("__draft__")}
                            title="Descartar borrador"
                            aria-label="Descartar borrador"
                            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-[var(--studio-text-muted)] hover:bg-rose-500/15 hover:text-rose-300"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )
                      )}
                    </div>
                  </div>
                )}

                {filteredRecents.map((item) => {
                  const isEditing = editingPath === item.path;
                  return (
                    <div
                      key={item.path}
                      className="group flex items-center gap-2 rounded-[14px] border border-[var(--studio-border)] bg-[var(--studio-panel)] p-2.5 text-left transition-colors hover:border-[var(--studio-border-strong)] hover:bg-[var(--studio-elevated)]"
                    >
                      {isEditing ? (
                        <div className="flex min-w-0 flex-1 items-center gap-2">
                          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[10px] bg-[var(--studio-elevated)] text-[var(--accent-text)]">
                            <Pencil className="h-4 w-4" />
                          </span>
                          <input
                            type="text"
                            autoFocus
                            value={editingName}
                            maxLength={120}
                            aria-label="Nuevo nombre del proyecto"
                            onChange={(e) => setEditingName(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                submitRename(item);
                              } else if (e.key === "Escape") {
                                e.preventDefault();
                                setEditingPath(null);
                              }
                            }}
                            className="min-w-0 flex-1 rounded-lg border border-[var(--accent)] bg-[var(--studio-bg)] px-2.5 py-1.5 text-[13px] font-medium text-[var(--studio-text)] focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => submitRename(item)}
                            title="Guardar nombre"
                            aria-label="Guardar nombre"
                            className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg bg-[var(--accent)] text-white hover:brightness-110"
                          >
                            <Check className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingPath(null)}
                            title="Cancelar"
                            aria-label="Cancelar renombrado"
                            className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-[var(--studio-text-muted)] hover:bg-[var(--studio-hover)] hover:text-[var(--studio-text)]"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => onLaunchStudio("open-recent", item.path)}
                            className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 text-left"
                          >
                            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[10px] bg-[var(--studio-elevated)] text-[var(--studio-text-secondary)] group-hover:text-[var(--studio-text)]">
                              <Film className="h-4.5 w-4.5" />
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-[13.5px] font-semibold text-[var(--studio-text)]">
                                {item.name}
                              </div>
                              <div className="mt-0.5 flex items-center gap-1 text-[11px] text-[var(--studio-text-muted)]">
                                <Clock className="h-3 w-3 shrink-0" />
                                <span className="truncate">{formatRecentDate(item.updatedAt)}</span>
                              </div>
                            </div>
                          </button>
                          <div className="flex shrink-0 items-center gap-0.5">
                            {onRenameRecent && (
                              <button
                                type="button"
                                onClick={() => {
                                  setConfirmDeleteKey(null);
                                  setEditingPath(item.path);
                                  setEditingName(item.name);
                                }}
                                title="Renombrar proyecto"
                                aria-label={`Renombrar ${item.name}`}
                                className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-[var(--studio-text-muted)] hover:bg-[var(--studio-hover)] hover:text-[var(--studio-text)]"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </button>
                            )}
                            {onDuplicateRecent && (
                              <button
                                type="button"
                                onClick={() => onDuplicateRecent(item)}
                                title="Duplicar proyecto"
                                aria-label={`Duplicar ${item.name}`}
                                className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-[var(--studio-text-muted)] hover:bg-[var(--studio-hover)] hover:text-[var(--studio-text)]"
                              >
                                <Copy className="h-3.5 w-3.5" />
                              </button>
                            )}
                            {onDownloadRecent && (
                              <button
                                type="button"
                                onClick={() => onDownloadRecent(item)}
                                title="Descargar copia (.dory.json)"
                                aria-label={`Descargar ${item.name}`}
                                className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-[var(--studio-text-muted)] hover:bg-[var(--studio-hover)] hover:text-[var(--studio-text)]"
                              >
                                <Download className="h-3.5 w-3.5" />
                              </button>
                            )}
                            {onDeleteRecent && (
                              confirmDeleteKey === item.path ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setConfirmDeleteKey(null);
                                    onDeleteRecent(item);
                                  }}
                                  className="cursor-pointer rounded-md bg-rose-500 px-2 py-1 text-[10.5px] font-semibold text-white hover:bg-rose-600"
                                >
                                  Borrar
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteKey(item.path)}
                                  title="Eliminar proyecto"
                                  aria-label={`Eliminar ${item.name}`}
                                  className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-[var(--studio-text-muted)] hover:bg-rose-500/15 hover:text-rose-300"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              )
                            )}
                          </div>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center rounded-[18px] border border-dashed border-[var(--studio-border-strong)] bg-[var(--studio-panel)]/50 px-6 py-12 text-center">
                <span className="flex h-12 w-12 items-center justify-center rounded-[14px] border border-[var(--studio-border-strong)] bg-[var(--studio-elevated)] text-[var(--studio-text-secondary)]">
                  <Film className="h-5 w-5" />
                </span>
                <p className="mt-3 text-[13.5px] font-medium text-[var(--studio-text)]">
                  {q ? "Sin coincidencias" : "Tus proyectos aparecerán aquí"}
                </p>
                <p className="mt-1 text-[12px] text-[var(--studio-text-muted)]">
                  {q
                    ? "Prueba con otro nombre o limpia la búsqueda."
                    : "Empieza creando tu primer video con «Nuevo video»."}
                </p>
              </div>
            )}
          </section>
        </div>
      </main>

      {/* Bottom navigation bar — strictly 3 real DORY tabs */}
      <nav
        aria-label="Navegación principal"
        className="fixed bottom-0 left-0 right-0 z-20 border-t border-[var(--studio-border)] bg-[var(--studio-panel)]/92 backdrop-blur-xl"
        style={{ paddingBottom: "env(safe-area-inset-bottom, 0px)" }}
      >
        <div className="mx-auto grid h-[58px] w-full max-w-[920px] grid-cols-3 items-center px-2">
          <button
            type="button"
            aria-current="page"
            className="flex cursor-pointer flex-col items-center justify-center gap-0.5 text-[var(--accent-text)]"
          >
            <Scissors className="h-[19px] w-[19px]" strokeWidth={2.2} />
            <span className="text-[11px] font-semibold">Inicio</span>
          </button>

          <button
            type="button"
            onClick={onOpenExports}
            className="relative flex cursor-pointer flex-col items-center justify-center gap-0.5 text-[var(--studio-text-secondary)] transition-colors hover:text-[var(--studio-text)]"
          >
            <span className="relative">
              <Download className="h-[19px] w-[19px]" />
              {exportsCount > 0 && (
                <span className="absolute -right-2 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--accent)] px-1 font-mono text-[9.5px] font-bold text-white tabular">
                  {exportsCount > 9 ? "9+" : exportsCount}
                </span>
              )}
            </span>
            <span className="text-[11px] font-medium">Exportados</span>
          </button>

          <button
            type="button"
            onClick={onOpenSettings}
            className="flex cursor-pointer flex-col items-center justify-center gap-0.5 text-[var(--studio-text-secondary)] transition-colors hover:text-[var(--studio-text)]"
          >
            <Settings className="h-[19px] w-[19px]" />
            <span className="text-[11px] font-medium">Ajustes</span>
          </button>
        </div>
      </nav>
    </div>
  );
}
