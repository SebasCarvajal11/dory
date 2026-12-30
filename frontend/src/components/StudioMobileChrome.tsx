import { type ReactNode, useEffect, useRef } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  ArrowLeft,
  Captions,
  ChevronLeft,
  Copy,
  Crop,
  Download,
  Film,
  Gauge,
  Music,
  Palette,
  Scissors,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Type,
  Volume2,
  X,
} from "lucide-react";
import type { StudioLeftTab } from "./StudioLeftPanel";
import type { StudioClip } from "../types/studio";

export type MobileSheetKind = "left" | "inspector" | null;
export type MobileInspectorTab = "basic" | "fx" | "speed" | "audio";

interface MobileStudioTopBarProps {
  projectName: string;
  resolutionLabel: string;
  busy: string | null;
  exportPct: number;
  hasMedia: boolean;
  onRenameProject: (name: string) => void;
  onBack: () => void;
  onExport: () => void;
}

export function MobileStudioTopBar(p: MobileStudioTopBarProps) {
  return (
    <header
      className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--studio-border)] bg-[var(--studio-panel)]"
      style={{
        paddingTop: "env(safe-area-inset-top, 0px)",
        paddingLeft: "max(8px, env(safe-area-inset-left, 0px))",
        paddingRight: "max(8px, env(safe-area-inset-right, 0px))",
        height: "calc(46px + env(safe-area-inset-top, 0px))",
      }}
    >
      <button
        type="button"
        onClick={p.onBack}
        aria-label="Volver al inicio"
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-[var(--studio-text-secondary)] active:bg-[var(--studio-hover)] active:text-[var(--studio-text)]"
      >
        <ArrowLeft className="h-5 w-5" />
      </button>

      <input
        type="text"
        value={p.projectName}
        onChange={(e) => p.onRenameProject(e.target.value)}
        placeholder="Sin título"
        aria-label="Nombre del proyecto"
        className="min-w-0 flex-1 rounded-lg bg-transparent px-2 py-1 text-center text-[15px] font-semibold tracking-[-0.015em] text-[var(--studio-text)] outline-none placeholder:text-[var(--studio-text-muted)] focus:bg-[var(--studio-elevated)]"
      />

      <button
        type="button"
        onClick={p.onExport}
        disabled={!p.hasMedia || (p.busy !== null && p.busy !== "export")}
        aria-label={p.busy === "export" ? `Exportando ${p.exportPct}%` : `Exportar video (${p.resolutionLabel || "1080P"})`}
        className="aura-btn-accent flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-[12.5px] font-semibold active:scale-95 disabled:opacity-45"
      >
        <Download className="h-3.5 w-3.5" strokeWidth={2.2} />
        <span className="tabular">
          {p.busy === "export" ? `${p.exportPct}%` : "Exportar"}
        </span>
      </button>
    </header>
  );
}

interface MobileStudioBottomBarProps {
  selectedClip: StudioClip | null;
  activeSheet: MobileSheetKind;
  activeLeftTab: StudioLeftTab;
  activeInspectorTab: MobileInspectorTab;
  cropMode: boolean;
  onOpenTool: (tab: StudioLeftTab) => void;
  onOpenInspector: (tab?: MobileInspectorTab) => void;
  onDeselectClip: () => void;
  onSplit: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onToggleCrop: () => void;
}

function DockAction({
  icon: Icon,
  label,
  active = false,
  danger = false,
  onClick,
}: {
  icon: typeof Film;
  label: string;
  active?: boolean;
  danger?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`relative flex min-w-[60px] shrink-0 flex-col items-center justify-center gap-1 rounded-[12px] px-2.5 py-1.5 transition-colors active:scale-95 ${
        danger
          ? "text-[var(--danger)] active:bg-[var(--danger-soft)]"
          : active
            ? "bg-[var(--accent-soft)] text-[var(--accent-text)]"
            : "text-[var(--studio-text-secondary)] active:bg-[var(--studio-hover)] active:text-[var(--studio-text)]"
      }`}
    >
      {active && !danger && (
        <span
          aria-hidden="true"
          className="absolute top-0 h-[2px] w-6 rounded-b-full bg-[var(--accent-hover)]"
        />
      )}
      <Icon className="h-[19px] w-[19px]" strokeWidth={active ? 2.2 : 1.9} />
      <span className={`whitespace-nowrap text-[11px] leading-tight ${active ? "font-semibold" : "font-medium"}`}>
        {label}
      </span>
    </button>
  );
}

export function MobileStudioBottomBar(p: MobileStudioBottomBarProps) {
  const isClip = Boolean(p.selectedClip);
  const clipKind = p.selectedClip?.kind;
  const isVisual = clipKind === "video" || clipKind === "image" || clipKind === "text" || clipKind === "subtitle";
  const hasAudio = clipKind === "audio" || (clipKind === "video" && Boolean(p.selectedClip?.hasEmbeddedAudio));

  return (
    <nav
      aria-label="Herramientas móviles del editor"
      className="no-scrollbar flex shrink-0 items-center gap-1 overflow-x-auto border-t border-[var(--studio-border)] bg-[var(--studio-panel)] pt-1.5"
      style={{
        paddingLeft: "max(8px, env(safe-area-inset-left, 0px))",
        paddingRight: "max(8px, env(safe-area-inset-right, 0px))",
        paddingBottom: "calc(6px + env(safe-area-inset-bottom, 0px))",
        minHeight: "calc(58px + env(safe-area-inset-bottom, 0px))",
        WebkitMaskImage: "linear-gradient(to right, transparent 0, black 10px, black calc(100% - 14px), transparent 100%)",
        maskImage: "linear-gradient(to right, transparent 0, black 10px, black calc(100% - 14px), transparent 100%)",
      }}
    >
      {!isClip ? (
        <>
          <DockAction
            icon={Film}
            label="Medios"
            active={p.activeSheet === "left" && p.activeLeftTab === "media"}
            onClick={() => p.onOpenTool("media")}
          />
          <DockAction
            icon={Music}
            label="Audio"
            active={p.activeSheet === "left" && p.activeLeftTab === "audio"}
            onClick={() => p.onOpenTool("audio")}
          />
          <DockAction
            icon={Type}
            label="Texto"
            active={p.activeSheet === "left" && p.activeLeftTab === "text"}
            onClick={() => p.onOpenTool("text")}
          />
          <DockAction
            icon={Captions}
            label="Subs"
            active={p.activeSheet === "left" && p.activeLeftTab === "subtitles"}
            onClick={() => p.onOpenTool("subtitles")}
          />
          <DockAction
            icon={Palette}
            label="Color"
            active={p.activeSheet === "left" && p.activeLeftTab === "color"}
            onClick={() => p.onOpenTool("color")}
          />
          <DockAction
            icon={SlidersHorizontal}
            label="Formato"
            active={p.activeSheet === "inspector"}
            onClick={() => p.onOpenInspector()}
          />
        </>
      ) : (
        <>
          <DockAction
            icon={ChevronLeft}
            label="Volver"
            onClick={p.onDeselectClip}
          />
          <DockAction
            icon={Scissors}
            label="Dividir"
            onClick={p.onSplit}
          />
          <DockAction
            icon={SlidersHorizontal}
            label="Editar"
            active={p.activeSheet === "inspector" && (p.activeInspectorTab === "basic" || (!isVisual && clipKind !== "audio"))}
            onClick={() => p.onOpenInspector(isVisual ? "basic" : "audio")}
          />
          {(clipKind === "video" || clipKind === "image") && (
            <DockAction
              icon={Sparkles}
              label="Efectos"
              active={p.activeSheet === "inspector" && p.activeInspectorTab === "fx"}
              onClick={() => p.onOpenInspector("fx")}
            />
          )}
          {(clipKind === "video" || clipKind === "audio") && (
            <DockAction
              icon={Gauge}
              label="Veloc."
              active={p.activeSheet === "inspector" && p.activeInspectorTab === "speed"}
              onClick={() => p.onOpenInspector("speed")}
            />
          )}
          {hasAudio && (
            <DockAction
              icon={Volume2}
              label="Audio"
              active={p.activeSheet === "inspector" && p.activeInspectorTab === "audio"}
              onClick={() => p.onOpenInspector("audio")}
            />
          )}
          {(clipKind === "video" || clipKind === "image") && (
            <>
              <DockAction
                icon={Crop}
                label="Recortar"
                active={p.cropMode}
                onClick={p.onToggleCrop}
              />
              <DockAction
                icon={Palette}
                label="Color"
                active={p.activeSheet === "left" && p.activeLeftTab === "color"}
                onClick={() => p.onOpenTool("color")}
              />
            </>
          )}
          <DockAction
            icon={Copy}
            label="Duplicar"
            onClick={p.onDuplicate}
          />
          <DockAction
            icon={Trash2}
            label="Eliminar"
            danger
            onClick={p.onDelete}
          />
        </>
      )}
    </nav>
  );
}

interface MobileStudioSheetProps {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}

export function MobileStudioSheet({
  open,
  title,
  onClose,
  children,
}: MobileStudioSheetProps) {
  const dragStartYRef = useRef<number | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-[940] flex flex-col justify-end">
          {/* Transparent tap-to-close backdrop keeping video preview visible above */}
          <motion.button
            type="button"
            aria-label="Cerrar panel"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={onClose}
            className="flex-1 bg-black/28"
          />
          <motion.div
            initial={{ y: "100%" }}
            animate={{ y: 0 }}
            exit={{ y: "100%" }}
            transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
            className="flex max-h-[64dvh] landscape:max-h-[82dvh] min-h-[36dvh] w-full flex-col overflow-hidden rounded-t-[18px] border-t border-[var(--studio-border-strong)] bg-[var(--studio-panel)] shadow-[0_-18px_48px_rgba(0,0,0,0.62)]"
            style={{
              paddingBottom: "env(safe-area-inset-bottom, 0px)",
              paddingLeft: "env(safe-area-inset-left, 0px)",
              paddingRight: "env(safe-area-inset-right, 0px)",
            }}
          >
            <div
              onPointerDown={(e) => {
                dragStartYRef.current = e.clientY;
              }}
              onPointerUp={(e) => {
                if (dragStartYRef.current !== null && e.clientY - dragStartYRef.current > 48) {
                  onClose();
                }
                dragStartYRef.current = null;
              }}
              onPointerCancel={() => {
                dragStartYRef.current = null;
              }}
              className="touch-none flex shrink-0 flex-col items-center border-b border-[var(--studio-border)] px-4 pb-1.5 pt-2"
            >
              <div className="mb-1 h-1 w-9 rounded-full bg-white/24" />
              <div className="flex w-full items-center justify-between">
                <h2 className="truncate pr-2 text-[13.5px] font-semibold tracking-[-0.015em] text-[var(--studio-text)]">
                  {title}
                </h2>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label={`Cerrar ${title}`}
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--studio-text-secondary)] active:bg-[var(--studio-hover)]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
              {children}
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
