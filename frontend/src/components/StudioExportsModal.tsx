import { useCallback, useEffect, useId, useState } from "react";
import { Download, FolderOpen, RefreshCw, Trash2, X } from "lucide-react";
import { Dialog } from "./ui/Dialog";
import { api, type ExportListItem } from "../lib/api";
import { formatBytes } from "../lib/format";

interface StudioExportsModalProps {
  open: boolean;
  onClose: () => void;
}

export function StudioExportsModal({ open, onClose }: StudioExportsModalProps) {
  const titleId = useId();
  const [items, setItems] = useState<ExportListItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyPath, setBusyPath] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const list = await api.listExports();
      setItems(list);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  const handleDelete = async (path: string) => {
    setBusyPath(path);
    setErrorMsg(null);
    try {
      await api.deleteExport(path);
      setItems((prev) => prev.filter((it) => it.path !== path));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyPath(null);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      labelledBy={titleId}
      panelClassName="w-full max-w-[580px] max-h-[88dvh] flex flex-col rounded-t-[18px] sm:rounded-[14px] border border-[var(--studio-border-strong)] bg-[var(--studio-panel)] text-[var(--studio-text)] shadow-[var(--shadow-float)] overflow-hidden"
    >
      <div className="px-4 sm:px-5 py-3.5 border-b border-[var(--studio-border)] flex items-center justify-between gap-2 shrink-0">
        <div className="min-w-0">
          <h2 id={titleId} className="text-[15px] font-semibold tracking-[-0.015em] flex items-center gap-2">
            <FolderOpen className="w-4 h-4 text-[var(--accent-text)]" />
            Mis exportaciones ({items.length})
          </h2>
          <p className="text-[11.5px] text-[var(--studio-text-secondary)] mt-0.5">
            Archivos guardados en tu sesión del servidor DORY. Descarga o elimina individualmente.
          </p>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            disabled={loading}
            onClick={() => void load()}
            aria-label="Actualizar lista de exportaciones"
            className="w-8 h-8 rounded-[6px] flex items-center justify-center text-[var(--studio-text-secondary)] hover:text-[var(--studio-text)] hover:bg-[var(--studio-hover)] cursor-pointer disabled:opacity-45"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar mis exportaciones"
            className="w-8 h-8 rounded-[6px] flex items-center justify-center text-[var(--studio-text-secondary)] hover:text-[var(--studio-text)] hover:bg-[var(--studio-hover)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="p-4 overflow-y-auto studio-scroll flex flex-col gap-2 min-h-[160px]">
        {errorMsg && (
          <div
            role="alert"
            className="select-text px-3 py-2 rounded-[8px] border border-rose-400/35 bg-rose-500/15 text-[11.5px] text-rose-100"
          >
            {errorMsg}
          </div>
        )}
        {loading && items.length === 0 ? (
          <div className="py-10 text-center text-[12px] text-[var(--studio-text-secondary)]">
            Cargando exportaciones…
          </div>
        ) : items.length === 0 ? (
          <div className="py-10 text-center text-[12px] text-[var(--studio-text-secondary)]">
            Todavía no tienes exportaciones en esta sesión.
          </div>
        ) : (
          items.map((item) => (
            <div
              key={item.path}
              className="flex items-center justify-between gap-3 rounded-[9px] border border-[var(--studio-border)] bg-[var(--studio-elevated)] px-3 py-2.5"
            >
              <div className="min-w-0 flex-1">
                <div className="text-[12.5px] font-medium text-[var(--studio-text)] truncate" title={item.name}>
                  {item.name}
                </div>
                <div className="text-[11px] text-[var(--studio-text-muted)] font-mono mt-0.5">
                  {formatBytes(item.sizeBytes)}
                  {item.modifiedAt > 0 && ` · ${new Date(item.modifiedAt * 1000).toLocaleString()}`}
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <a
                  href={item.url}
                  download={item.name}
                  className="aura-btn-accent px-2.5 py-1.5 text-[11.5px] flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  Descargar
                </a>
                <button
                  type="button"
                  disabled={busyPath === item.path}
                  onClick={() => void handleDelete(item.path)}
                  aria-label={`Eliminar ${item.name}`}
                  className="w-8 h-8 rounded-[7px] border border-[var(--studio-border)] flex items-center justify-center text-[var(--studio-text-secondary)] hover:bg-rose-500/18 hover:text-rose-200 hover:border-rose-400/30 cursor-pointer disabled:opacity-45"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </Dialog>
  );
}
