import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Film,
  FolderSearch,
  Image as ImageIcon,
  Link2,
  Music,
  RefreshCw,
  Sparkles,
  Upload,
  X,
} from "lucide-react";
import { Dialog } from "./ui/Dialog";
import { api, type UploadedMediaItem } from "../lib/api";
import { formatTimecode } from "../lib/editorPresets";
import { formatBytes } from "../lib/format";
import {
  buildMissingMediaEntries,
  rankRelinkCandidates,
  type MissingMediaEntry,
  type RelinkAssetKind,
} from "../lib/studioRelink";
import type { StudioProject } from "../types/studio";

interface StudioRelinkModalProps {
  open: boolean;
  project: StudioProject;
  missingPaths: Set<string>;
  focusPath?: string | null;
  busy?: boolean;
  onClose: () => void;
  onRelinkUpload: (oldSrc: string, kind: RelinkAssetKind) => Promise<void>;
  onRelinkExisting: (oldSrc: string, item: UploadedMediaItem, kind: RelinkAssetKind) => Promise<void>;
}

function KindIcon({ kind }: { kind: RelinkAssetKind }) {
  if (kind === "image") return <ImageIcon className="w-4 h-4 text-sky-300" />;
  if (kind === "audio") return <Music className="w-4 h-4 text-emerald-300" />;
  if (kind === "lut") return <Sparkles className="w-4 h-4 text-violet-300" />;
  return <Film className="w-4 h-4 text-amber-300" />;
}

export function StudioRelinkModal({
  open,
  project,
  missingPaths,
  focusPath,
  busy = false,
  onClose,
  onRelinkUpload,
  onRelinkExisting,
}: StudioRelinkModalProps) {
  const [sessionMedia, setSessionMedia] = useState<UploadedMediaItem[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [expandedPath, setExpandedPath] = useState<string | null>(null);
  const [workingPath, setWorkingPath] = useState<string | null>(null);

  const entries = useMemo(
    () => buildMissingMediaEntries(project, missingPaths),
    [project, missingPaths]
  );

  const refreshSessionMedia = async () => {
    setLoadingList(true);
    try {
      const list = await api.listUploadedMedia();
      setSessionMedia(Array.isArray(list) ? list : []);
    } catch {
      setSessionMedia([]);
    } finally {
      setLoadingList(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    void refreshSessionMedia();
    if (focusPath) setExpandedPath(focusPath);
  }, [open, focusPath]);

  const handleUpload = async (entry: MissingMediaEntry) => {
    setWorkingPath(entry.path);
    try {
      await onRelinkUpload(entry.path, entry.kind);
      void refreshSessionMedia();
    } finally {
      setWorkingPath(null);
    }
  };

  const handlePickExisting = async (entry: MissingMediaEntry, item: UploadedMediaItem) => {
    setWorkingPath(entry.path);
    try {
      await onRelinkExisting(entry.path, item, entry.kind);
    } finally {
      setWorkingPath(null);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      labelledBy="relink-modal-title"
      panelClassName="w-full max-w-[680px] rounded-t-[18px] sm:rounded-[16px] bg-[var(--studio-panel)] border border-[var(--studio-border-strong)] shadow-[var(--shadow-float)] flex flex-col overflow-hidden"
    >
      <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-[var(--studio-border)] shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-[9px] bg-amber-500/15 border border-amber-500/35 flex items-center justify-center shrink-0">
            {entries.length > 0 ? (
              <Link2 className="w-4 h-4 text-amber-300" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-emerald-400" />
            )}
          </div>
          <div className="min-w-0">
            <h2
              id="relink-modal-title"
              className="text-[15.5px] font-semibold tracking-[-0.015em] text-[var(--text-primary)] truncate"
            >
              Reconectar medios
            </h2>
            <p className="text-[11.5px] text-[var(--text-secondary)] truncate">
              {entries.length > 0
                ? `${entries.length} archivo(s) sin conexión · Se conservan cortes, trims, subtítulos y ajustes.`
                : "Todos los archivos del proyecto están conectados."}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => void refreshSessionMedia()}
            disabled={loadingList}
            title="Actualizar lista de archivos de esta sesión"
            className="h-8 px-2.5 rounded-[7px] border border-[var(--studio-border)] bg-[var(--studio-elevated)] hover:bg-[var(--studio-hover)] text-[11.5px] text-[var(--studio-text-secondary)] flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingList ? "animate-spin" : ""}`} />
            <span className="hidden sm:inline">Actualizar</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar Reconectar medios"
            className="w-8 h-8 rounded-[7px] flex items-center justify-center text-[var(--studio-text-secondary)] hover:bg-[var(--studio-hover)] hover:text-[var(--studio-text)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-5 py-4 flex flex-col gap-3 max-h-[65dvh]">
        {entries.length === 0 ? (
          <div className="py-10 flex flex-col items-center justify-center text-center gap-2">
            <CheckCircle2 className="w-9 h-9 text-emerald-400" />
            <p className="text-[14px] font-medium text-[var(--text-primary)]">
              Todo está listo para editar y exportar
            </p>
            <p className="text-[12px] text-[var(--text-secondary)] max-w-[360px]">
              No quedan archivos pendientes de reconectar en este proyecto.
            </p>
          </div>
        ) : (
          entries.map((entry) => {
            const candidates = rankRelinkCandidates(entry, sessionMedia);
            const bestMatch = candidates[0] && candidates[0].score >= 60 ? candidates[0] : null;
            const isExpanded = expandedPath === entry.path;
            const isWorking = workingPath === entry.path || busy;
            const isFocused = focusPath === entry.path;
            const fp = entry.fingerprint;
            const displayName = fp?.originalName || entry.name;

            return (
              <div
                key={entry.path}
                className={`rounded-[11px] border p-3.5 flex flex-col gap-2.5 transition ${
                  isFocused
                    ? "border-amber-400/60 bg-amber-500/8"
                    : "border-[var(--studio-border-strong)] bg-[var(--studio-elevated)]"
                }`}
              >
                <div className="flex items-start gap-3">
                  <div className="w-9 h-9 rounded-[8px] bg-black/35 border border-white/10 flex items-center justify-center shrink-0">
                    <KindIcon kind={entry.kind} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[13px] font-semibold text-[var(--text-primary)] truncate max-w-full">
                        {displayName}
                      </span>
                      <span className="text-[10.5px] font-medium px-1.5 py-0.5 rounded bg-[#ff453a]/18 text-[#ffb4af] border border-[#ff453a]/35">
                        {entry.clipCount > 0
                          ? `${entry.clipCount} clip${entry.clipCount === 1 ? "" : "s"}`
                          : entry.usages.join(" · ") || "Sin uso"}
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 font-mono text-[10.5px] text-[var(--studio-text-secondary)]">
                      {fp?.sizeBytes ? <span>{formatBytes(fp.sizeBytes)}</span> : null}
                      {fp?.durationSec ? <span>{formatTimecode(fp.durationSec)}</span> : null}
                      {fp?.width && fp?.height ? (
                        <span>
                          {fp.width}×{fp.height}
                        </span>
                      ) : null}
                      {!fp?.sizeBytes && !fp?.durationSec && !(fp?.width && fp?.height) && (
                        <span className="text-[var(--studio-text-muted)]">Sin huella previa</span>
                      )}
                    </div>
                    <div
                      title={entry.path}
                      className="mt-0.5 text-[10.5px] text-[var(--studio-text-muted)] truncate font-mono"
                    >
                      {entry.path}
                    </div>
                  </div>
                </div>

                {bestMatch && (
                  <div className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-[8px] border border-emerald-500/35 bg-emerald-500/10">
                    <div className="min-w-0 flex-1 flex items-center gap-2">
                      <AlertTriangle className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
                      <div className="min-w-0">
                        <div className="text-[11px] font-medium text-emerald-200 truncate">
                          {bestMatch.reason === "exact"
                            ? "Coincidencia exacta encontrada en esta sesión"
                            : bestMatch.reason === "size"
                              ? "Coincidencia por tamaño en esta sesión"
                              : "Sugerencia por nombre en esta sesión"}
                        </div>
                        <div className="text-[10.5px] text-emerald-100/75 truncate font-mono">
                          {bestMatch.item.originalName || bestMatch.item.name} ·{" "}
                          {formatBytes(bestMatch.item.sizeBytes)}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={isWorking}
                      onClick={() => void handlePickExisting(entry, bestMatch.item)}
                      className="px-2.5 py-1 rounded-[6px] bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold cursor-pointer shrink-0 disabled:opacity-50"
                    >
                      {workingPath === entry.path ? "Conectando…" : "Reconectar"}
                    </button>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  <button
                    type="button"
                    disabled={isWorking}
                    onClick={() => void handleUpload(entry)}
                    className="aura-btn-accent px-3 py-1.5 text-[11.5px] flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    {workingPath === entry.path ? "Procesando…" : "Subir archivo"}
                  </button>
                  <button
                    type="button"
                    disabled={isWorking}
                    onClick={() => setExpandedPath((cur) => (cur === entry.path ? null : entry.path))}
                    className="aura-btn-secondary px-3 py-1.5 text-[11.5px] flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <FolderSearch className="w-3.5 h-3.5" />
                    {isExpanded ? "Ocultar archivos" : `Elegir de esta sesión (${candidates.length})`}
                  </button>
                </div>

                {isExpanded && (
                  <div className="mt-1 rounded-[8px] border border-[var(--studio-border)] bg-black/25 p-2 flex flex-col gap-1 max-h-[180px] overflow-y-auto">
                    {loadingList ? (
                      <div className="text-[11.5px] text-[var(--studio-text-muted)] py-3 text-center">
                        Cargando archivos subidos…
                      </div>
                    ) : candidates.length === 0 ? (
                      <div className="text-[11.5px] text-[var(--studio-text-muted)] py-3 text-center">
                        No hay archivos de tipo compatible subidos en esta sesión.
                      </div>
                    ) : (
                      candidates.map((cand) => (
                        <button
                          key={cand.item.path}
                          type="button"
                          disabled={isWorking}
                          onClick={() => void handlePickExisting(entry, cand.item)}
                          className="w-full px-2.5 py-2 rounded-[6px] hover:bg-white/10 flex items-center justify-between gap-2 text-left cursor-pointer disabled:opacity-50"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span className="text-[11.5px] text-[var(--text-primary)] truncate">
                                {cand.item.originalName || cand.item.name}
                              </span>
                              {cand.reason === "exact" && (
                                <span className="text-[9.5px] px-1.5 py-0.2 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/35 shrink-0">
                                  Exacto
                                </span>
                              )}
                              {cand.reason === "size" && (
                                <span className="text-[9.5px] px-1.5 py-0.2 rounded bg-sky-500/20 text-sky-300 border border-sky-500/35 shrink-0">
                                  Tamaño igual
                                </span>
                              )}
                              {cand.reason === "name" && (
                                <span className="text-[9.5px] px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-300 border border-amber-500/35 shrink-0">
                                  Nombre similar
                                </span>
                              )}
                            </div>
                            <div className="font-mono text-[10px] text-[var(--studio-text-muted)] truncate">
                              {formatBytes(cand.item.sizeBytes)} · {cand.item.path}
                            </div>
                          </div>
                          <span className="text-[11px] font-medium text-[var(--accent-text)] shrink-0">
                            Usar
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      <div className="flex items-center justify-between gap-2 px-5 py-3 border-t border-[var(--studio-border)] bg-[var(--studio-panel)] shrink-0">
        <span className="text-[11px] text-[var(--studio-text-muted)] hidden sm:inline">
          Sugerencia: también puedes subir el archivo desde Medios para reconectarlo.
        </span>
        <button
          type="button"
          onClick={onClose}
          className="aura-btn-secondary px-4 py-1.5 text-[12.5px] ml-auto cursor-pointer"
        >
          {entries.length > 0 ? "Cerrar" : "Listo"}
        </button>
      </div>
    </Dialog>
  );
}
