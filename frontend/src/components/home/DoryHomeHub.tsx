import { useMemo, useState } from "react";
import {
  ArrowRight,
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

const AMBIENT_MESH: Record<WallpaperId, string> = {
  ocean:
    "radial-gradient(ellipse 80% 45% at 18% -6%, rgba(47, 110, 255, 0.24), transparent 68%), radial-gradient(ellipse 60% 42% at 96% 4%, rgba(14, 165, 233, 0.14), transparent 66%)",
  forest:
    "radial-gradient(ellipse 80% 45% at 18% -6%, rgba(16, 185, 129, 0.22), transparent 68%), radial-gradient(ellipse 60% 42% at 96% 4%, rgba(20, 184, 166, 0.13), transparent 66%)",
  sunset:
    "radial-gradient(ellipse 80% 45% at 18% -6%, rgba(251, 146, 60, 0.22), transparent 68%), radial-gradient(ellipse 60% 42% at 96% 4%, rgba(244, 63, 94, 0.14), transparent 66%)",
  graphite:
    "radial-gradient(ellipse 80% 45% at 18% -6%, rgba(148, 163, 184, 0.14), transparent 68%), radial-gradient(ellipse 60% 42% at 96% 4%, rgba(71, 85, 105, 0.10), transparent 66%)",
};

const SLATE_GRADIENTS = [
  "linear-gradient(135deg, #162447 0%, #0d1322 100%)",
  "linear-gradient(135deg, #1e1b3a 0%, #0f1120 100%)",
  "linear-gradient(135deg, #102a2e 0%, #0c141c 100%)",
  "linear-gradient(135deg, #2b1d2e 0%, #100f1b 100%)",
];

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
      : "Listo";

  const tools: {
    id: string;
    label: string;
    icon: typeof Captions;
    wellBg: string;
    iconColor: string;
    onClick: () => void;
  }[] = [
    { id: "subtitles", label: "Subtítulos", icon: Captions, wellBg: "rgba(168,85,247,0.14)", iconColor: "#d8b4fe", onClick: () => onLaunchStudio("subtitles") },
    { id: "autocut", label: "Silencios", icon: Scissors, wellBg: "rgba(56,189,248,0.14)", iconColor: "#7dd3fc", onClick: () => onLaunchStudio("autocut") },
    { id: "color", label: "Color", icon: Palette, wellBg: "rgba(251,191,36,0.14)", iconColor: "#fcd34d", onClick: () => onLaunchStudio("color") },
    { id: "thumbnail", label: "Portadas", icon: ImageIcon, wellBg: "rgba(52,211,153,0.14)", iconColor: "#6ee7b7", onClick: () => onLaunchStudio("thumbnail") },
    { id: "text", label: "Texto", icon: Type, wellBg: "rgba(251,146,60,0.14)", iconColor: "#fdba74", onClick: () => onLaunchStudio("text") },
    { id: "audio", label: "Audio y SFX", icon: Music, wellBg: "rgba(45,212,191,0.14)", iconColor: "#5eead4", onClick: () => onLaunchStudio("audio") },
    { id: "open", label: "Abrir", icon: FolderOpen, wellBg: "rgba(96,165,250,0.14)", iconColor: "#93c5fd", onClick: () => onLaunchStudio("open-project-dialog") },
    { id: "settings", label: "Ajustes", icon: SlidersHorizontal, wellBg: "rgba(148,163,184,0.15)", iconColor: "#cbd5e1", onClick: onOpenSettings },
  ];

  return (
    <div
      className="relative flex h-[100dvh] w-screen flex-col overflow-hidden bg-[#07090e] text-[var(--studio-text)]"
      style={{ backgroundImage: AMBIENT_MESH[wallpaper] }}
    >
      {/* Top Bar */}
      <header
        className="mx-auto flex w-full max-w-[960px] shrink-0 items-center justify-between px-4 pb-2 sm:px-6"
        style={{ paddingTop: "max(14px, calc(env(safe-area-inset-top, 0px) + 10px))" }}
      >
        <div className="flex items-center gap-2.5">
          <DoryMark size={30} />
          <div className="flex items-center gap-2">
            <span className="text-[16px] font-bold tracking-[0.02em] text-white">DORY</span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.06] px-2 py-0.5 text-[10.5px] font-medium text-[var(--studio-text-secondary)]">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  statusOk
                    ? "bg-[var(--success)]"
                    : backendOnline
                      ? "bg-[var(--warning)]"
                      : "bg-[var(--danger)]"
                }`}
              />
              {statusLabel}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2">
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
            className={`flex h-10 w-10 cursor-pointer items-center justify-center rounded-full border transition-colors ${
              searchOpen
                ? "border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)]"
                : "border-white/10 bg-[#101520]/80 text-[var(--studio-text-secondary)] hover:bg-[#192031] hover:text-white"
            }`}
          >
            {searchOpen ? <X className="h-4 w-4" /> : <Search className="h-4 w-4" />}
          </button>
          <button
            type="button"
            aria-label="Ajustes y almacenamiento"
            onClick={onOpenSettings}
            className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-full border border-white/10 bg-[#101520]/80 text-[var(--studio-text-secondary)] transition-colors hover:bg-[#192031] hover:text-white"
          >
            <Settings className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Main Scrollable Content */}
      <main className="studio-scroll flex-1 overflow-y-auto px-4 pb-32 sm:px-6">
        <div className="mx-auto flex w-full max-w-[960px] flex-col gap-6 pt-3 sm:gap-7 sm:pt-5">
          {/* Hero Greeting */}
          <div className="flex items-end justify-between gap-3">
            <div>
              <h1 className="text-[26px] font-bold leading-[1.12] tracking-[-0.035em] text-white sm:text-[32px]">
                ¿Qué creamos hoy?
              </h1>
              <p className="mt-1 text-[13.5px] text-[var(--studio-text-muted)]">
                Edita clips, agrega subtítulos con IA y exporta en segundos.
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenSettings}
              title="Ver espacio de tu sesión"
              className="hidden sm:inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-[var(--accent-border)] bg-[var(--accent-soft)] px-3 text-[11.5px] font-medium text-[var(--accent-text)] transition-colors hover:brightness-110"
            >
              <HardDrive className="h-3.5 w-3.5" />
              <span className="font-mono tabular">
                {session ? formatBytes(session.usedBytes) : "Espacio"}
              </span>
            </button>
          </div>

          {/* Dramatic Hero Bento */}
          <section
            aria-label="Acciones principales"
            className="grid grid-cols-1 gap-3 sm:grid-cols-[1.55fr_1fr]"
          >
            {/* Primary Hero Card: Nuevo video with bespoke inline timeline motif */}
            <button
              type="button"
              onClick={() => onLaunchStudio("new-video")}
              className="group relative flex min-h-[152px] cursor-pointer flex-col justify-between overflow-hidden rounded-[24px] border border-white/20 p-5 text-left shadow-[inset_0_1px_0_rgba(255,255,255,0.28),0_22px_44px_-18px_rgba(47,110,255,0.68)] transition-[transform,filter] duration-150 hover:brightness-105 active:scale-[0.985] sm:min-h-[172px] sm:p-6"
              style={{
                background: "linear-gradient(135deg, #2563eb 0%, #1d4ed8 46%, #0ea5e9 115%)",
              }}
            >
              {/* Bespoke subtle timeline/waveform background artwork */}
              <svg
                aria-hidden="true"
                viewBox="0 0 360 140"
                className="pointer-events-none absolute -bottom-3 -right-4 h-[132px] w-[300px] opacity-22 transition-transform duration-300 group-hover:translate-x-1"
                fill="none"
              >
                <rect x="28" y="34" width="132" height="24" rx="7" fill="white" fillOpacity="0.5" />
                <rect x="168" y="34" width="96" height="24" rx="7" fill="white" fillOpacity="0.32" />
                <rect x="272" y="34" width="76" height="24" rx="7" fill="white" fillOpacity="0.22" />
                <rect x="52" y="68" width="184" height="18" rx="6" fill="white" fillOpacity="0.3" />
                <rect x="244" y="68" width="84" height="18" rx="6" fill="white" fillOpacity="0.18" />
                <rect x="18" y="96" width="290" height="16" rx="5" fill="white" fillOpacity="0.2" />
                <line x1="150" y1="8" x2="150" y2="128" stroke="#ff6b4a" strokeWidth="3.5" strokeLinecap="round" />
                <rect x="142" y="6" width="16" height="12" rx="4" fill="#ff6b4a" />
              </svg>

              <div className="relative flex w-full items-start justify-between">
                <span className="flex h-12 w-12 items-center justify-center rounded-[15px] bg-white text-[#1d4ed8] shadow-[0_8px_20px_-6px_rgba(0,0,0,0.4)] transition-transform duration-150 group-hover:scale-105">
                  <Plus className="h-6 w-6" strokeWidth={2.75} />
                </span>
                <span className="inline-flex items-center gap-1 rounded-full bg-white/18 px-3 py-1 text-[11.5px] font-semibold text-white backdrop-blur-sm">
                  Empezar
                  <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
                </span>
              </div>

              <div className="relative mt-5">
                <div className="text-[22px] font-bold tracking-[-0.025em] text-white sm:text-[24px]">
                  Nuevo video
                </div>
                <div className="mt-0.5 text-[13px] font-medium text-white/85">
                  Clips, subtítulos IA, transiciones y exportado HD
                </div>
              </div>
            </button>

            {/* Right secondary stack: Presentación + Grabar voz */}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-1">
              <button
                type="button"
                onClick={() => onLaunchStudio("slideshow")}
                className="group flex min-h-[118px] cursor-pointer flex-col justify-between rounded-[22px] border border-white/10 bg-[#111622] p-4 text-left shadow-[var(--shadow-card)] transition-colors hover:border-indigo-400/40 hover:bg-[#171e2f] active:scale-[0.985] sm:min-h-[80px] sm:flex-row sm:items-center sm:p-4"
                style={{
                  backgroundImage:
                    "radial-gradient(circle at 100% 0%, rgba(99,102,241,0.18), transparent 62%)",
                }}
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-3.5">
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[14px] bg-indigo-500/18 text-indigo-300 ring-1 ring-indigo-400/25 transition-transform group-hover:scale-105">
                    <Images className="h-5 w-5" strokeWidth={2} />
                  </span>
                  <div>
                    <div className="text-[15px] font-semibold tracking-[-0.015em] text-white">
                      Presentación
                    </div>
                    <div className="mt-0.5 text-[12px] text-[var(--studio-text-muted)]">
                      Fotos en video
                    </div>
                  </div>
                </div>
                <ArrowRight className="hidden h-4 w-4 text-[var(--studio-text-muted)] transition-transform group-hover:translate-x-0.5 group-hover:text-white sm:block" />
              </button>

              <button
                type="button"
                onClick={() => onLaunchStudio("voiceover")}
                className="group flex min-h-[118px] cursor-pointer flex-col justify-between rounded-[22px] border border-white/10 bg-[#111622] p-4 text-left shadow-[var(--shadow-card)] transition-colors hover:border-[#ff5133]/40 hover:bg-[#171e2f] active:scale-[0.985] sm:min-h-[80px] sm:flex-row sm:items-center sm:p-4"
                style={{
                  backgroundImage:
                    "radial-gradient(circle at 100% 0%, rgba(255,81,51,0.15), transparent 62%)",
                }}
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-3.5">
                  <span className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-[14px] bg-[#ff5133]/16 text-[#ff8670] ring-1 ring-[#ff5133]/28 transition-transform group-hover:scale-105">
                    <Mic className="h-5 w-5" strokeWidth={2} />
                    <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full bg-[#ff5133] ring-2 ring-[#111622]" />
                  </span>
                  <div>
                    <div className="text-[15px] font-semibold tracking-[-0.015em] text-white">
                      Grabar voz
                    </div>
                    <div className="mt-0.5 text-[12px] text-[var(--studio-text-muted)]">
                      Voz en off
                    </div>
                  </div>
                </div>
                <ArrowRight className="hidden h-4 w-4 text-[var(--studio-text-muted)] transition-transform group-hover:translate-x-0.5 group-hover:text-white sm:block" />
              </button>
            </div>
          </section>

          {/* Tools Grid — 4×2 soft-tinted obsidian squircles */}
          <section aria-label="Herramientas rápidas" className="flex flex-col gap-3">
            <h2 className="text-[13px] font-semibold uppercase tracking-[0.06em] text-[var(--studio-text-muted)]">
              Herramientas
            </h2>
            <div className="grid grid-cols-4 gap-x-2.5 gap-y-3.5 sm:gap-3.5">
              {tools.map((t) => {
                const Icon = t.icon;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={t.onClick}
                    className="group flex cursor-pointer flex-col items-center gap-2 active:scale-[0.95]"
                  >
                    <span className="flex h-[60px] w-full items-center justify-center rounded-[18px] border border-white/[0.08] bg-[#101520] shadow-[inset_0_1px_0_rgba(255,255,255,0.07),0_6px_18px_-10px_rgba(0,0,0,0.8)] transition-colors group-hover:border-white/18 group-hover:bg-[#161d2d] sm:h-[66px]">
                      <span
                        className="flex h-9 w-9 items-center justify-center rounded-[12px] transition-transform duration-150 group-hover:scale-108"
                        style={{ background: t.wellBg, color: t.iconColor }}
                      >
                        <Icon className="h-[19px] w-[19px]" strokeWidth={2} />
                      </span>
                    </span>
                    <span className="max-w-full truncate text-center text-[11.5px] font-medium leading-tight text-[var(--studio-text-secondary)] group-hover:text-white sm:text-[12.5px]">
                      {t.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Projects Gallery */}
          <section aria-label="Proyectos" className="flex flex-col gap-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h2 className="text-[20px] font-bold tracking-[-0.025em] text-white">
                  Proyectos
                </h2>
                {totalProjects > 0 && (
                  <span className="rounded-full bg-white/[0.08] px-2 py-0.5 font-mono text-[11px] font-semibold text-[var(--studio-text-secondary)] tabular">
                    {totalProjects}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={onOpenSettings}
                  title="Ver uso de almacenamiento"
                  className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-[var(--accent-border)] bg-[var(--accent-soft)] px-3 text-[11.5px] font-medium text-[var(--accent-text)] transition-colors hover:brightness-110 sm:hidden"
                >
                  <HardDrive className="h-3.5 w-3.5 shrink-0" />
                  <span className="font-mono tabular">
                    {session ? formatBytes(session.usedBytes) : "Espacio"}
                  </span>
                </button>
                <button
                  type="button"
                  aria-label="Abrir archivo de proyecto"
                  title="Abrir archivo .dory.json"
                  onClick={() => onLaunchStudio("open-project-dialog")}
                  className="flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-white/10 bg-[#101520] px-3 text-[11.5px] font-medium text-[var(--studio-text-secondary)] transition-colors hover:bg-[#192132] hover:text-white"
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                  <span>Abrir</span>
                </button>
              </div>
            </div>

            {searchOpen && (
              <div className="relative">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--studio-text-muted)]" />
                <input
                  type="text"
                  autoFocus
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Filtrar proyectos o borrador…"
                  className="w-full rounded-[14px] border border-white/14 bg-[#101520] py-2.5 pl-10 pr-10 text-[14px] text-white placeholder:text-[var(--studio-text-muted)] focus:border-[var(--accent-hover)] focus:outline-none"
                />
                {query && (
                  <button
                    type="button"
                    aria-label="Limpiar búsqueda"
                    onClick={() => setQuery("")}
                    className="absolute right-2.5 top-1/2 flex h-7 w-7 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full text-[var(--studio-text-muted)] hover:bg-white/10 hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            )}

            {showDraft || filteredRecents.length > 0 ? (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {showDraft && draft && (
                  <div className="group flex flex-col overflow-hidden rounded-[20px] border border-[var(--accent-border)] bg-[#101520] shadow-[var(--shadow-card)] transition-colors hover:bg-[#151c2b]">
                    <button
                      type="button"
                      onClick={() => onLaunchStudio("resume")}
                      className="relative flex h-[96px] w-full cursor-pointer items-center justify-center overflow-hidden text-left"
                      style={{
                        background: "linear-gradient(135deg, #1b3168 0%, #0f172a 70%, #0b1120 100%)",
                      }}
                    >
                      <span className="flex h-11 w-11 items-center justify-center rounded-full bg-white text-[#1d4ed8] shadow-[0_8px_20px_-6px_rgba(0,0,0,0.65)] transition-transform group-hover:scale-105">
                        <Play className="h-4.5 w-4.5 fill-current ml-0.5" />
                      </span>
                      <span className="absolute left-3 top-3 rounded-full bg-[var(--warning-soft)] px-2.5 py-0.5 text-[10.5px] font-semibold text-[var(--warning)] backdrop-blur-sm">
                        {draft.hasSavedPath ? "Abierto" : "Borrador"}
                      </span>
                      <span className="absolute bottom-2.5 right-3 rounded-md bg-black/55 px-2 py-0.5 font-mono text-[10.5px] font-semibold text-white tabular backdrop-blur-sm">
                        {formatTimecode(draft.durationSec)}
                      </span>
                    </button>

                    <div className="flex items-center justify-between gap-2 px-3.5 py-3">
                      <button
                        type="button"
                        onClick={() => onLaunchStudio("resume")}
                        className="min-w-0 flex-1 cursor-pointer text-left"
                      >
                        <div className="truncate text-[14px] font-semibold text-white">
                          {draft.name || "Proyecto sin título"}
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] text-[var(--studio-text-muted)] tabular">
                          {draft.clipCount} clip{draft.clipCount === 1 ? "" : "s"}
                        </div>
                      </button>
                      <div className="flex shrink-0 items-center gap-0.5">
                        {onDownloadDraft && (
                          <button
                            type="button"
                            onClick={onDownloadDraft}
                            title="Descargar copia (.dory.json)"
                            aria-label="Descargar borrador"
                            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-[var(--studio-text-muted)] hover:bg-white/10 hover:text-white"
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
                              className="cursor-pointer rounded-md bg-[var(--danger-fill)] px-2.5 py-1 text-[11px] font-semibold text-white"
                            >
                              Borrar
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteKey("__draft__")}
                              title="Descartar borrador"
                              aria-label="Descartar borrador"
                              className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-[var(--studio-text-muted)] hover:bg-[var(--danger-soft)] hover:text-[var(--danger)]"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {filteredRecents.map((item, idx) => {
                  const isEditing = editingPath === item.path;
                  return (
                    <div
                      key={item.path}
                      className="group flex flex-col overflow-hidden rounded-[20px] border border-white/[0.09] bg-[#101520] shadow-[var(--shadow-card)] transition-colors hover:border-white/18 hover:bg-[#151c2b]"
                    >
                      <button
                        type="button"
                        onClick={() => !isEditing && onLaunchStudio("open-recent", item.path)}
                        className="relative flex h-[96px] w-full cursor-pointer items-center justify-center overflow-hidden"
                        style={{ background: SLATE_GRADIENTS[idx % SLATE_GRADIENTS.length] }}
                      >
                        <span className="flex h-10 w-10 items-center justify-center rounded-full bg-white/12 text-white ring-1 ring-white/20 backdrop-blur-sm transition-transform group-hover:scale-105 group-hover:bg-white/20">
                          <Film className="h-4.5 w-4.5" />
                        </span>
                      </button>

                      <div className="flex items-center justify-between gap-2 px-3.5 py-3">
                        {isEditing ? (
                          <div className="flex min-w-0 flex-1 items-center gap-1.5">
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
                              className="min-w-0 flex-1 rounded-lg border border-[var(--accent-hover)] bg-[#090c12] px-2.5 py-1 text-[13px] font-medium text-white focus:outline-none"
                            />
                            <button
                              type="button"
                              onClick={() => submitRename(item)}
                              aria-label="Guardar nombre"
                              className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg bg-[var(--accent)] text-white"
                            >
                              <Check className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingPath(null)}
                              aria-label="Cancelar renombrado"
                              className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-[var(--studio-text-muted)] hover:bg-white/10"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => onLaunchStudio("open-recent", item.path)}
                              className="min-w-0 flex-1 cursor-pointer text-left"
                            >
                              <div className="truncate text-[14px] font-semibold text-white">
                                {item.name}
                              </div>
                              <div className="mt-0.5 flex items-center gap-1 text-[11px] text-[var(--studio-text-muted)]">
                                <Clock className="h-3 w-3 shrink-0" />
                                <span className="truncate">{formatRecentDate(item.updatedAt)}</span>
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
                                  className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-[var(--studio-text-muted)] hover:bg-white/10 hover:text-white"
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
                                  className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-[var(--studio-text-muted)] hover:bg-white/10 hover:text-white"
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
                                  className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-[var(--studio-text-muted)] hover:bg-white/10 hover:text-white"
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
                                    className="cursor-pointer rounded-md bg-[var(--danger-fill)] px-2.5 py-1 text-[11px] font-semibold text-white"
                                  >
                                    Borrar
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteKey(item.path)}
                                    title="Eliminar proyecto"
                                    aria-label={`Eliminar ${item.name}`}
                                    className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-[var(--studio-text-muted)] hover:bg-[var(--danger-soft)] hover:text-[var(--danger)]"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                )
                              )}
                            </div>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="dory-hatch-bg flex flex-col items-center justify-center rounded-[22px] border border-dashed border-white/14 bg-[#0d111a]/75 px-6 py-12 text-center">
                <span className="flex h-14 w-14 items-center justify-center rounded-[18px] border border-white/12 bg-[#161c29] text-[var(--accent-text)] shadow-[var(--shadow-card)]">
                  <Film className="h-6 w-6" />
                </span>
                <p className="mt-4 text-[15px] font-semibold text-white">
                  {q ? "Sin coincidencias" : "Tu espacio está listo"}
                </p>
                <p className="mt-1 max-w-[290px] text-[12.5px] leading-relaxed text-[var(--studio-text-muted)]">
                  {q
                    ? "Prueba con otro nombre o limpia la búsqueda."
                    : "Aquí aparecerán tus borradores y proyectos guardados."}
                </p>
                {!q && (
                  <button
                    type="button"
                    onClick={() => onLaunchStudio("new-video")}
                    className="aura-btn-accent mt-5 flex cursor-pointer items-center gap-1.5 rounded-full px-5 py-2.5 text-[13px]"
                  >
                    <Plus className="h-4 w-4" strokeWidth={2.5} />
                    Crear mi primer video
                  </button>
                )}
              </div>
            )}
          </section>
        </div>
      </main>

      {/* Floating Frosted Glass Capsule Bottom Dock */}
      <div
        className="pointer-events-none fixed inset-x-0 bottom-0 z-20 flex justify-center px-4"
        style={{ paddingBottom: "max(14px, calc(env(safe-area-inset-bottom, 0px) + 10px))" }}
      >
        <nav
          aria-label="Navegación principal"
          className="dory-glass-pill pointer-events-auto grid w-full max-w-[360px] grid-cols-3 items-center gap-1 rounded-full p-1.5"
        >
          <button
            type="button"
            aria-current="page"
            className="flex h-[46px] cursor-pointer flex-col items-center justify-center gap-0.5 rounded-full bg-[var(--accent)] text-white shadow-[0_6px_16px_-6px_rgba(47,110,255,0.85)]"
          >
            <Scissors className="h-[17px] w-[17px]" strokeWidth={2.3} />
            <span className="text-[10.5px] font-semibold">Inicio</span>
          </button>

          <button
            type="button"
            onClick={onOpenExports}
            className="relative flex h-[46px] cursor-pointer flex-col items-center justify-center gap-0.5 rounded-full text-[var(--studio-text-secondary)] transition-colors hover:bg-white/[0.06] hover:text-white"
          >
            <span className="relative">
              <Download className="h-[17px] w-[17px]" strokeWidth={2} />
              {exportsCount > 0 && (
                <span className="absolute -right-2.5 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--accent)] px-1 font-mono text-[9.5px] font-bold text-white tabular">
                  {exportsCount > 9 ? "9+" : exportsCount}
                </span>
              )}
            </span>
            <span className="text-[10.5px] font-medium">Exportados</span>
          </button>

          <button
            type="button"
            onClick={onOpenSettings}
            className="flex h-[46px] cursor-pointer flex-col items-center justify-center gap-0.5 rounded-full text-[var(--studio-text-secondary)] transition-colors hover:bg-white/[0.06] hover:text-white"
          >
            <Settings className="h-[17px] w-[17px]" strokeWidth={2} />
            <span className="text-[10.5px] font-medium">Ajustes</span>
          </button>
        </nav>
      </div>
    </div>
  );
}
