import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ChevronDown, Download, FilePlus2, FolderOpen, Keyboard, Minus, PanelLeft, PanelRight, Save, Square, X } from "lucide-react";
import { POPOVER_MOTION } from "../lib/motion";
import { AuraMark } from "./ui/AuraMark";

interface StudioTitlebarProps {
  projectName: string;
  dirty: boolean;
  draftOnly?: boolean;
  projectFilePath?: string | null;
  busy: string | null;
  exportPct: number;
  hasRange: boolean;
  totalDur: number;
  isTablet?: boolean;
  tabletDrawer?: "left" | "inspector" | null;
  onToggleTabletDrawer?: (side: "left" | "inspector") => void;
  onRenameProject: (name: string) => void;
  onNew: () => void;
  onOpen: () => void;
  onOpenRecent?: (path: string) => void;
  recentProjects?: { path: string; name: string; updatedAt: number }[];
  onSave: () => void;
  onSaveAs: () => void;
  onDownloadProject?: () => void;
  onOpenExportsFolder: () => void;
  onOpenShortcuts: () => void;
  onOpenExportModal: () => void;
  onMinimize: () => void;
  onToggleMaximize: () => void;
  onClose: () => void;
  hideWindowControls?: boolean;
}

export function StudioTitlebar(p: StudioTitlebarProps) {
  const [fileOpen, setFileOpen] = useState(false);

  useEffect(() => {
    if (!fileOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setFileOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [fileOpen]);

  return (
    <header className="app-drag h-[46px] shrink-0 px-2.5 lg:px-3 flex items-center justify-between gap-2 border-b border-[var(--studio-border)] bg-[var(--studio-panel)] relative z-30">
      <h1 className="sr-only">Dory Studio — Editor de video</h1>
      <div className="app-no-drag flex items-center gap-1.5 lg:gap-2.5 min-w-0 flex-1">
        <AuraMark variant="studio" />
        <span className="w-px h-4 bg-[var(--studio-border)] shrink-0" aria-hidden="true" />
        <div className="relative">
          <button
            type="button"
            aria-haspopup="menu"
            aria-expanded={fileOpen}
            onClick={() => setFileOpen((v) => !v)}
            className="px-2.5 py-1 rounded-[6px] hover:bg-[var(--studio-hover)] text-[12px] font-medium text-[var(--studio-text-secondary)] hover:text-[var(--studio-text)] flex items-center gap-1 transition-colors cursor-pointer"
          >
            Archivo <ChevronDown className="w-3 h-3 text-[var(--studio-text-muted)]" />
          </button>
          <AnimatePresence>
            {fileOpen && (
              <>
                <div className="fixed inset-0 z-30" onClick={() => setFileOpen(false)} />
                <motion.div
                  {...POPOVER_MOTION}
                  role="menu"
                  aria-label="Menú Archivo"
                  className="absolute left-0 top-9 z-40 w-[224px] rounded-[10px] border border-[var(--studio-border-strong)] bg-[var(--studio-elevated)] p-1 shadow-[var(--shadow-float)] origin-top-left"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => { setFileOpen(false); p.onNew(); }}
                    className="w-full px-2.5 py-1.5 rounded-[6px] hover:bg-[var(--studio-hover)] text-[12px] text-[var(--studio-text)] flex items-center gap-2 cursor-pointer"
                  >
                    <FilePlus2 className="w-3.5 h-3.5 text-[var(--studio-text-muted)]" /> Nuevo proyecto
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => { setFileOpen(false); p.onOpen(); }}
                    className="w-full px-2.5 py-1.5 rounded-[6px] hover:bg-[var(--studio-hover)] text-[12px] text-[var(--studio-text)] flex items-center justify-between cursor-pointer"
                  >
                    <span className="flex items-center gap-2">
                      <FolderOpen className="w-3.5 h-3.5 text-[var(--studio-text-muted)]" /> Abrir…
                    </span>
                    <span className="font-mono text-[11px] text-[var(--studio-text-muted)]">Ctrl+O</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => { setFileOpen(false); p.onSave(); }}
                    className="w-full px-2.5 py-1.5 rounded-[6px] hover:bg-[var(--studio-hover)] text-[12px] text-[var(--studio-text)] flex items-center justify-between cursor-pointer"
                  >
                    <span className="flex items-center gap-2">
                      <Save className="w-3.5 h-3.5 text-[var(--studio-text-muted)]" /> Guardar
                    </span>
                    <span className="font-mono text-[11px] text-[var(--studio-text-muted)]">Ctrl+S</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => { setFileOpen(false); p.onSaveAs(); }}
                    className="w-full px-2.5 py-1.5 rounded-[6px] hover:bg-[var(--studio-hover)] text-[12px] text-[var(--studio-text)] flex items-center justify-between cursor-pointer"
                  >
                    <span className="flex items-center gap-2">
                      <Save className="w-3.5 h-3.5 text-[var(--studio-text-muted)]" /> Guardar como…
                    </span>
                    <span className="font-mono text-[11px] text-[var(--studio-text-muted)]">Ctrl+Shift+S</span>
                  </button>
                  {p.onDownloadProject && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => { setFileOpen(false); p.onDownloadProject?.(); }}
                      className="w-full px-2.5 py-1.5 rounded-[6px] hover:bg-[var(--studio-hover)] text-[12px] text-[var(--studio-text)] flex items-center gap-2 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5 text-[var(--studio-text-muted)]" /> Descargar copia (.dory.json)
                    </button>
                  )}
                  <div className="h-px bg-[var(--studio-border)] my-1" role="separator" />
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => { setFileOpen(false); p.onOpenExportsFolder(); }}
                    className="w-full px-2.5 py-1.5 rounded-[6px] hover:bg-[var(--studio-hover)] text-[12px] text-[var(--studio-text-secondary)] hover:text-[var(--studio-text)] flex items-center gap-2 cursor-pointer"
                  >
                    <FolderOpen className="w-3.5 h-3.5 text-[var(--studio-text-muted)]" /> Mis exportaciones…
                  </button>
                  {p.onOpenRecent && (p.recentProjects?.length ?? 0) > 0 && (
                    <>
                      <div className="h-px bg-[var(--studio-border)] my-1" role="separator" />
                      <div className="px-2.5 py-1 text-[10.5px] font-semibold uppercase tracking-[0.05em] text-[var(--studio-text-muted)]">
                        Recientes
                      </div>
                      {(p.recentProjects ?? []).slice(0, 10).map((rp) => (
                        <button
                          key={rp.path}
                          type="button"
                          role="menuitem"
                          title={rp.path}
                          onClick={() => { setFileOpen(false); p.onOpenRecent?.(rp.path); }}
                          className="w-full px-2.5 py-1 rounded-[6px] hover:bg-[var(--studio-hover)] text-[11.5px] text-[var(--studio-text)] text-left truncate cursor-pointer"
                        >
                          {rp.name}
                        </button>
                      ))}
                    </>
                  )}
                </motion.div>
              </>
            )}
          </AnimatePresence>
        </div>
        <span className="hidden lg:block w-px h-4 bg-[var(--studio-border)] shrink-0" aria-hidden="true" />
        <input
          id="studio-project-name"
          name="project-name"
          type="text"
          value={p.projectName}
          placeholder="Proyecto sin título"
          aria-label="Nombre del proyecto"
          onChange={(e) => p.onRenameProject(e.target.value)}
          className="px-2 py-1 rounded-[6px] bg-transparent hover:bg-[var(--studio-hover)] focus:bg-[var(--studio-elevated)] text-[12.5px] font-semibold tracking-[-0.015em] text-[var(--studio-text)] min-w-[96px] w-[140px] lg:w-[210px] truncate transition-colors"
        />
        <span
          title={p.projectFilePath ? p.projectFilePath : "Aún no guardado como archivo de proyecto"}
          className="hidden lg:inline-flex text-[11px] font-medium px-2 py-0.5 rounded-full shrink-0 border"
          style={
            p.dirty || p.draftOnly
              ? { background: "var(--warning-soft)", color: "var(--warning)", borderColor: "transparent" }
              : { background: "var(--bg-subtle)", color: "var(--studio-text-secondary)", borderColor: "var(--studio-border)" }
          }
        >
          {p.draftOnly ? "Borrador" : p.dirty ? "Sin guardar" : "Guardado"}
        </span>
        {(p.dirty || p.draftOnly) && (
          <span
            aria-label={p.draftOnly ? "Borrador" : "Sin guardar"}
            title={p.draftOnly ? "Borrador" : "Sin guardar"}
            className="lg:hidden h-2 w-2 rounded-full bg-[var(--warning)] shrink-0"
          />
        )}
      </div>

      <div className="app-no-drag flex items-center gap-1 lg:gap-1.5 shrink-0">
        {p.isTablet && p.onToggleTabletDrawer && (
          <div className="flex items-center gap-1 mr-1">
            <button
              type="button"
              onClick={() => p.onToggleTabletDrawer?.("left")}
              aria-pressed={p.tabletDrawer === "left"}
              title="Herramientas y medios"
              aria-label="Mostrar herramientas y medios"
              className={`h-8 px-2.5 rounded-[7px] text-[11.5px] font-medium flex items-center gap-1.5 border cursor-pointer transition-colors ${
                p.tabletDrawer === "left"
                  ? "bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent-text)]"
                  : "border-[var(--studio-border)] bg-[var(--studio-elevated)] text-[var(--studio-text-secondary)] hover:text-[var(--studio-text)]"
              }`}
            >
              <PanelLeft className="w-3.5 h-3.5" />
              <span className="hidden min-[860px]:inline">Panel</span>
            </button>
            <button
              type="button"
              onClick={() => p.onToggleTabletDrawer?.("inspector")}
              aria-pressed={p.tabletDrawer === "inspector"}
              title="Inspector y formato"
              aria-label="Mostrar inspector y formato"
              className={`h-8 px-2.5 rounded-[7px] text-[11.5px] font-medium flex items-center gap-1.5 border cursor-pointer transition-colors ${
                p.tabletDrawer === "inspector"
                  ? "bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent-text)]"
                  : "border-[var(--studio-border)] bg-[var(--studio-elevated)] text-[var(--studio-text-secondary)] hover:text-[var(--studio-text)]"
              }`}
            >
              <PanelRight className="w-3.5 h-3.5" />
              <span className="hidden min-[860px]:inline">Inspector</span>
            </button>
          </div>
        )}
        <button
          type="button"
          onClick={p.onOpenShortcuts}
          aria-label="Atajos de teclado"
          title="Atajos de teclado"
          className="h-8 lg:h-auto px-2 lg:px-2.5 lg:py-1 rounded-[6px] hover:bg-[var(--studio-hover)] text-[11.5px] text-[var(--studio-text-secondary)] hover:text-[var(--studio-text)] flex items-center gap-1.5 transition-colors cursor-pointer"
        >
          <Keyboard className="w-3.5 h-3.5" />
          <span className="hidden lg:inline">Atajos</span>
        </button>
        <button
          type="button"
          disabled={p.busy !== null || p.totalDur < 0.2}
          onClick={p.onOpenExportModal}
          className="aura-btn-accent h-8 lg:h-auto px-3 lg:px-3.5 lg:py-1.5 text-[12px] flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
        >
          <Download className="w-3.5 h-3.5" />
          {p.busy === "export" || p.busy === "batch" ? `${p.exportPct}%` : p.hasRange ? "Exportar rango" : "Exportar"}
        </button>
        <span className="w-px h-4 bg-[var(--studio-border)] mx-0.5 lg:mx-1 shrink-0" aria-hidden="true" />
        {!p.hideWindowControls && (
          <>
            <button
              type="button"
              aria-label="Minimizar ventana"
              onClick={p.onMinimize}
              className="w-8 h-8 lg:w-7 lg:h-7 rounded-[6px] flex items-center justify-center text-[var(--studio-text-secondary)] hover:bg-[var(--studio-hover)] hover:text-[var(--studio-text)] transition-colors cursor-pointer"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              aria-label="Maximizar o restaurar ventana"
              onClick={p.onToggleMaximize}
              className="w-8 h-8 lg:w-7 lg:h-7 rounded-[6px] flex items-center justify-center text-[var(--studio-text-secondary)] hover:bg-[var(--studio-hover)] hover:text-[var(--studio-text)] transition-colors cursor-pointer"
            >
              <Square className="w-2.5 h-2.5" />
            </button>
          </>
        )}
        <button
          type="button"
          aria-label={p.hideWindowControls ? "Volver al inicio" : "Cerrar Dory Studio"}
          title={p.hideWindowControls ? "Volver al inicio" : "Cerrar Dory Studio"}
          onClick={p.onClose}
          className="w-8 h-8 lg:w-7 lg:h-7 rounded-[6px] flex items-center justify-center text-[var(--studio-text-secondary)] hover:bg-[var(--danger-fill)] hover:text-white transition-colors cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </header>
  );
}
