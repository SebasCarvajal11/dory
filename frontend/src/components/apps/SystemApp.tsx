import { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  Download,
  Film,
  HardDrive,
  RefreshCw,
  Server,
  Trash2,
  XCircle,
} from "lucide-react";
import { api, type ExportListItem, type HealthInfo, type SessionInfo, type UploadedMediaItem } from "../../lib/api";
import { formatBytes } from "../../lib/format";
import { localMediaStore, type LocalMediaStats } from "../../lib/localMediaStore";
import { DORY_WALLPAPERS, type WallpaperId } from "../desktop/apps";

interface CacheStats {
  totalBytes: number;
  buckets: { id: string; label: string; bytes: number; files: number; path: string }[];
}

export function SystemApp({
  wallpaper,
  onChangeWallpaper,
  embedded = false,
}: {
  wallpaper: WallpaperId;
  onChangeWallpaper: (id: WallpaperId) => void;
  embedded?: boolean;
}) {
  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [aiStatus, setAiStatus] = useState<{
    hasWhisper: boolean;
    hasOpencv: boolean;
    hasOnnxruntime: boolean;
  } | null>(null);
  const [cache, setCache] = useState<CacheStats | null>(null);
  const [localStats, setLocalStats] = useState<LocalMediaStats | null>(null);
  const [confirmClearLocal, setConfirmClearLocal] = useState(false);
  const [uploads, setUploads] = useState<UploadedMediaItem[]>([]);
  const [exportsList, setExportsList] = useState<ExportListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmClearId, setConfirmClearId] = useState<string | null>(null);
  const [confirmDeleteUpload, setConfirmDeleteUpload] = useState<string | null>(null);
  const [confirmDeleteExport, setConfirmDeleteExport] = useState<string | null>(null);
  const [copiedDiag, setCopiedDiag] = useState(false);

  const handleCopyDiagnostic = async () => {
    const diag = [
      `DORY v${health?.version ?? "?"} (${health?.status ?? "offline"})`,
      `FFmpeg: ${health?.ffmpegAvailable ? health.ffmpegVersion || "ok" : "no"}`,
      `IA: whisper=${aiStatus?.hasWhisper ?? "?"} opencv=${aiStatus?.hasOpencv ?? "?"} onnx=${aiStatus?.hasOnnxruntime ?? "?"}`,
      `Sesión: #${session?.sessionId ?? "?"} (${formatBytes(session?.usedBytes ?? 0)} / ${formatBytes(session?.maxSessionBytes ?? 0)})`,
      `Local: ${localStats?.count ?? 0} archivo(s), ${formatBytes(localStats?.totalBytes ?? 0)}`,
      `Navegador: ${navigator.userAgent}`,
      `Pantalla: ${window.innerWidth}x${window.innerHeight} @${window.devicePixelRatio || 1}x`,
    ].join("\n");
    try {
      await navigator.clipboard.writeText(diag);
      setCopiedDiag(true);
      window.setTimeout(() => setCopiedDiag(false), 2000);
    } catch {
      setErrorMsg("No se pudo copiar el diagnóstico al portapapeles.");
    }
  };

  const refreshLocal = useCallback(async () => {
    try {
      const ls = await localMediaStore.getStats();
      setLocalStats(ls);
    } catch {
      setLocalStats(null);
    }
  }, []);

  const refresh = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [h, s, ai, c, u, e, ls] = await Promise.all([
        api.getHealth(),
        api.getSessionInfo().catch(() => null),
        api.getPythonRuntimeInfo().catch(() => null),
        api.getAuraCacheStats(),
        api.listUploadedMedia(),
        api.listExports(),
        localMediaStore.getStats().catch(() => null),
      ]);
      setHealth(h);
      setSession(s);
      setAiStatus(ai);
      setCache(c);
      setUploads(u);
      setExportsList(e);
      setLocalStats(ls);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
    return localMediaStore.subscribe(() => {
      void refreshLocal();
    });
  }, [refresh, refreshLocal]);

  const handleClearLocal = async () => {
    setBusy(true);
    setErrorMsg(null);
    setConfirmClearLocal(false);
    try {
      await localMediaStore.clearAll();
      await refreshLocal();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveLocalItem = async (key: string) => {
    setBusy(true);
    setErrorMsg(null);
    try {
      await localMediaStore.removeMedia(key);
      await refreshLocal();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleClearCache = async (id: string) => {
    setBusy(true);
    setErrorMsg(null);
    setConfirmClearId(null);
    try {
      await api.clearAuraCache([id]);
      await refresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteUpload = async (path: string) => {
    setBusy(true);
    setErrorMsg(null);
    try {
      await api.deleteUploadedMedia(path);
      await refresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteExport = async (path: string) => {
    setBusy(true);
    setErrorMsg(null);
    try {
      await api.deleteExport(path);
      await refresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="aura-scroll h-full overflow-y-auto bg-[var(--studio-bg)] p-4 sm:p-5 text-[var(--studio-text)]"
      style={{ paddingBottom: "max(24px, env(safe-area-inset-bottom, 0px))" }}
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2.5">
        {!embedded ? (
          <div className="min-w-0">
            <h2 className="text-[17px] sm:text-[18px] font-semibold tracking-[-0.02em]">
              Ajustes y almacenamiento
            </h2>
            <p className="text-[12.5px] text-[var(--studio-text-muted)]">
              Estado del servicio, espacio de tu sesión y tus archivos.
            </p>
          </div>
        ) : (
          <span className="text-[12px] font-medium text-[var(--studio-text-muted)]">
            {session ? `Sesión #${session.sessionId || "local"}` : "Diagnóstico del sistema"}
          </span>
        )}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => void handleCopyDiagnostic()}
            className="aura-btn-secondary flex min-h-[34px] cursor-pointer items-center gap-1.5 px-3 py-1.5 text-[12px]"
          >
            {copiedDiag ? "Copiado" : "Copiar diagnóstico"}
          </button>
          <button
            type="button"
            onClick={refresh}
            disabled={loading}
            className="aura-btn-secondary flex min-h-[34px] cursor-pointer items-center gap-1.5 px-3 py-1.5 text-[12px]"
          >
            <RefreshCw size={13} className={loading ? "animate-spin" : ""} />
            Actualizar
          </button>
        </div>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="select-text mb-4 flex items-center justify-between gap-2 rounded-[10px] border border-[var(--danger)]/35 bg-[var(--danger-soft)] px-3.5 py-2.5 text-[12px] text-[var(--studio-text)]"
        >
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="cursor-pointer rounded px-2 py-0.5 text-[11px] font-medium hover:bg-white/10"
          >
            Cerrar
          </button>
        </div>
      )}

      {/* Tema ambiental */}
      <section className="aura-card mb-3.5 p-4">
        <h3 className="mb-3 text-[13px] font-semibold text-[var(--studio-text)]">Tema ambiental</h3>
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          {DORY_WALLPAPERS.map((w) => {
            const active = wallpaper === w.id;
            return (
              <button
                key={w.id}
                type="button"
                onClick={() => onChangeWallpaper(w.id)}
                className={`group flex cursor-pointer flex-col gap-1.5 rounded-[11px] border p-2 text-left transition-colors ${
                  active
                    ? "border-[var(--accent-hover)] bg-[var(--accent-soft)]"
                    : "border-[var(--studio-border)] bg-[var(--studio-elevated)]/65 hover:border-[var(--studio-border-strong)] hover:bg-[var(--studio-elevated)]"
                }`}
              >
                <div
                  className="h-11 w-full rounded-[7px] ring-1 ring-white/15"
                  style={{ background: w.swatch }}
                />
                <span className="text-[12px] font-medium text-[var(--studio-text)]">{w.label}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Estado del servicio */}
      <section className="aura-card mb-3.5 p-4">
        <div className="mb-3 flex items-center gap-2 text-[13px] font-semibold text-[var(--studio-text)]">
          <Server size={15} className="text-[var(--accent-text)]" />
          <span>Estado del servidor</span>
        </div>
        {health ? (
          <div className="grid gap-2 text-[12.5px] sm:grid-cols-2">
            <div className="rounded-[9px] border border-[var(--studio-border)] bg-[var(--studio-bg)]/70 p-3">
              <div className="text-[11px] text-[var(--studio-text-muted)]">Servicio</div>
              <div className="mt-1 flex items-center gap-1.5 font-medium text-[var(--success)]">
                <CheckCircle2 size={14} />
                <span>DORY v{health.version}</span>
              </div>
            </div>
            <div className="rounded-[9px] border border-[var(--studio-border)] bg-[var(--studio-bg)]/70 p-3">
              <div className="text-[11px] text-[var(--studio-text-muted)]">Motor de video</div>
              <div
                className={`mt-1 flex items-center gap-1.5 font-medium ${
                  health.ffmpegAvailable ? "text-[var(--success)]" : "text-[var(--danger)]"
                }`}
              >
                {health.ffmpegAvailable ? <CheckCircle2 size={14} /> : <XCircle size={14} />}
                <span className="truncate">
                  {health.ffmpegAvailable ? "Disponible" : "No detectado"}
                </span>
              </div>
            </div>
            {aiStatus && (
              <>
                <div className="rounded-[9px] border border-[var(--studio-border)] bg-[var(--studio-bg)]/70 p-3">
                  <div className="text-[11px] text-[var(--studio-text-muted)]">Subtítulos automáticos</div>
                  <div className={`mt-1 flex items-center gap-1.5 font-medium ${aiStatus.hasWhisper ? "text-[var(--success)]" : "text-[var(--studio-text-muted)]"}`}>
                    {aiStatus.hasWhisper ? <CheckCircle2 size={14} /> : <XCircle size={14} />}
                    <span>{aiStatus.hasWhisper ? "Disponible" : "No disponible"}</span>
                  </div>
                </div>
                <div className="rounded-[9px] border border-[var(--studio-border)] bg-[var(--studio-bg)]/70 p-3">
                  <div className="text-[11px] text-[var(--studio-text-muted)]">Encuadre y recorte de fondo</div>
                  <div className={`mt-1 flex items-center gap-1.5 font-medium ${aiStatus.hasOpencv && aiStatus.hasOnnxruntime ? "text-[var(--success)]" : "text-[var(--warning)]"}`}>
                    {aiStatus.hasOpencv ? <CheckCircle2 size={14} /> : <XCircle size={14} />}
                    <span>
                      {aiStatus.hasOpencv ? "Seguir rostro activo" : "Seguir rostro no disponible"}
                      {aiStatus.hasOnnxruntime ? " · Quitar fondo activo" : ""}
                    </span>
                  </div>
                </div>
              </>
            )}
          </div>
        ) : (
          <p className="text-[12.5px] text-[var(--studio-text-muted)]">Cargando estado del servidor…</p>
        )}
      </section>

      {/* Almacenamiento y Caché */}
      <section className="aura-card mb-3.5 p-4">
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-[13px] font-semibold text-[var(--studio-text)]">
            <HardDrive size={15} className="text-[var(--accent-text)]" />
            <span>Almacenamiento de tu sesión</span>
          </div>
          {cache && (
            <span className="font-mono text-[12px] text-[var(--studio-text-secondary)] tabular">
              {formatBytes(session?.usedBytes ?? cache.totalBytes)}
              {session ? ` / ${formatBytes(session.maxSessionBytes)}` : ""}
            </span>
          )}
        </div>
        {session && (
          <div className="mb-3 rounded-[9px] border border-[var(--studio-border)] bg-[var(--studio-bg)]/70 px-3 py-2.5 text-[11.5px] text-[var(--studio-text-secondary)]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="select-text">
                Sesión aislada <code className="font-mono text-[var(--accent-text)]">#{session.sessionId || "local"}</code>
              </span>
              {session.freeDiskBytes !== null && (
                <span className="font-mono text-[11px] text-[var(--studio-text-muted)] tabular">
                  Libre en servidor: {formatBytes(session.freeDiskBytes)}
                </span>
              )}
            </div>
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[var(--studio-track)]">
              <div
                className="h-full rounded-full bg-[var(--accent-hover)] transition-all"
                style={{
                  width: `${Math.min(100, Math.round((session.usedBytes / Math.max(1, session.maxSessionBytes)) * 100))}%`,
                }}
              />
            </div>
            <p className="mt-1.5 text-[11px] text-[var(--studio-text-muted)]">
              Tus videos y proyectos están separados de otros dispositivos. Retención automática: {session.ttlDays} días sin uso.
            </p>
          </div>
        )}
        <div className="space-y-1.5">
          {cache?.buckets.map((b) => (
            <div
              key={b.id}
              className="flex items-center justify-between rounded-[9px] border border-[var(--studio-border)] bg-[var(--studio-bg)]/70 px-3 py-2 text-[12.5px]"
            >
              <div>
                <div className="font-medium text-[var(--studio-text)]">{b.label}</div>
                <div className="font-mono text-[11px] text-[var(--studio-text-muted)] tabular">
                  {b.files} archivos · {formatBytes(b.bytes)}
                </div>
              </div>
              {b.id !== "projects" && b.id !== "assets" && b.bytes > 0 && (
                confirmClearId === b.id ? (
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] text-[var(--studio-text-secondary)]">
                      {b.id === "cache" ? "¿Limpiar?" : "¿Borrar todo?"}
                    </span>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleClearCache(b.id)}
                      className="cursor-pointer rounded-[7px] bg-[var(--danger-fill)] px-2.5 py-1 text-[11px] font-semibold text-white hover:brightness-110"
                    >
                      Confirmar
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmClearId(null)}
                      className="cursor-pointer rounded-[7px] border border-[var(--studio-border-strong)] px-2 py-1 text-[11px] text-[var(--studio-text-secondary)] hover:bg-[var(--studio-hover)]"
                    >
                      No
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      b.id === "cache" ? handleClearCache(b.id) : setConfirmClearId(b.id)
                    }
                    className="cursor-pointer rounded-[7px] border border-[var(--danger)]/30 bg-[var(--danger-soft)] px-2.5 py-1 text-[11px] font-medium text-[var(--danger)] transition-colors hover:brightness-110"
                  >
                    Limpiar
                  </button>
                )
              )}
            </div>
          ))}
        </div>
      </section>

      {/* Caché Local en este dispositivo (OPFS / IndexedDB) */}
      <section className="aura-card mb-3.5 p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-[13px] font-semibold text-[var(--studio-text)]">
            <HardDrive size={15} className="text-[var(--accent-text)]" />
            <span>Copias locales (este dispositivo)</span>
          </div>
          <div className="flex items-center gap-2">
            {localStats && localStats.backend !== "none" && (
              <span className="rounded border border-[var(--accent-border)] bg-[var(--accent-soft)] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--accent-text)] uppercase">
                {localStats.backend === "mixed" ? "OPFS + IDB" : localStats.backend === "opfs" ? "OPFS" : "IndexedDB"}
              </span>
            )}
            <span className="font-mono text-[12px] text-[var(--studio-text-secondary)] tabular">
              {formatBytes(localStats?.totalBytes ?? 0)}
            </span>
          </div>
        </div>
        <div className="mb-3 rounded-[9px] border border-[var(--studio-border)] bg-[var(--studio-bg)]/70 px-3 py-2.5 text-[11.5px] text-[var(--studio-text-secondary)]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>
              {localMediaStore.isSupported()
                ? `${localStats?.count ?? 0} archivo(s) listos para reproducción instantánea sin red.`
                : "Este navegador no permite almacenamiento local persistente (HTTP sin dominio o modo privado)."}
            </span>
            {localStats?.quotaBytes ? (
              <span className="font-mono text-[11px] text-[var(--studio-text-muted)] tabular">
                Cuota: {formatBytes(localStats.usageBytes ?? 0)} / {formatBytes(localStats.quotaBytes)}
              </span>
            ) : null}
          </div>
          <p className="mt-1.5 text-[11px] text-[var(--studio-text-muted)]">
            Las copias locales aceleran el preview y protegen tus videos si el servidor limpia archivos antiguos.
          </p>
        </div>
        {localStats && localStats.count > 0 && (
          <>
            <div className="mb-2.5 flex justify-end">
              {confirmClearLocal ? (
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] text-[var(--studio-text-secondary)]">¿Borrar copias locales?</span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleClearLocal()}
                    className="cursor-pointer rounded-[7px] bg-[var(--danger-fill)] px-2.5 py-1 text-[11px] font-semibold text-white hover:brightness-110"
                  >
                    Confirmar
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClearLocal(false)}
                    className="cursor-pointer rounded-[7px] border border-[var(--studio-border-strong)] px-2 py-1 text-[11px] text-[var(--studio-text-secondary)] hover:bg-[var(--studio-hover)]"
                  >
                    No
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setConfirmClearLocal(true)}
                  className="cursor-pointer rounded-[7px] border border-[var(--danger)]/30 bg-[var(--danger-soft)] px-2.5 py-1 text-[11px] font-medium text-[var(--danger)] transition-colors hover:brightness-110"
                >
                  Limpiar copias locales
                </button>
              )}
            </div>
            <div className="space-y-1.5 max-h-[200px] overflow-y-auto studio-scroll">
              {localStats.items.map((it) => (
                <div
                  key={it.key}
                  className="flex items-center justify-between rounded-[9px] border border-[var(--studio-border)] bg-[var(--studio-bg)]/70 px-3 py-1.5 text-[12px]"
                >
                  <div className="min-w-0 flex-1 pr-3">
                    <div className="truncate font-medium text-[var(--studio-text)]">{it.originalName}</div>
                    <div className="font-mono text-[10.5px] text-[var(--studio-text-muted)] tabular">
                      {it.kind.toUpperCase()} · {formatBytes(it.sizeBytes)} · {it.backend === "opfs" ? "OPFS" : "IDB"}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleRemoveLocalItem(it.key)}
                    className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg text-[var(--studio-text-muted)] transition-colors hover:bg-[var(--danger-soft)] hover:text-[var(--danger)]"
                    aria-label={`Eliminar copia local ${it.originalName}`}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}
            </div>
          </>
        )}
      </section>

      {/* Exportaciones recientes */}
      <section className="aura-card mb-3.5 p-4">
        <div className="mb-3 flex items-center gap-2 text-[13px] font-semibold text-[var(--studio-text)]">
          <Download size={15} className="text-[var(--success)]" />
          <span>Exportaciones listas ({exportsList.length})</span>
        </div>
        {exportsList.length === 0 ? (
          <p className="text-[12px] text-[var(--studio-text-muted)]">
            Aún no hay videos o archivos exportados desde Dory Studio.
          </p>
        ) : (
          <div className="space-y-1.5">
            {exportsList.map((item) => (
              <div
                key={item.path}
                className="flex items-center justify-between rounded-[9px] border border-[var(--studio-border)] bg-[var(--studio-bg)]/70 px-3 py-2 text-[12px]"
              >
                <div className="min-w-0 flex-1 pr-3">
                  <div className="truncate font-medium text-[var(--studio-text)]">{item.name}</div>
                  <div className="font-mono text-[11px] text-[var(--studio-text-muted)] tabular">
                    {formatBytes(item.sizeBytes)}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <a
                    href={item.url}
                    download={item.name}
                    className="aura-btn-accent flex shrink-0 items-center gap-1.5 px-2.5 py-1 text-[11px]"
                  >
                    <Download size={12} />
                    Descargar
                  </a>
                  {confirmDeleteExport === item.path ? (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setConfirmDeleteExport(null);
                          void handleDeleteExport(item.path);
                        }}
                        className="cursor-pointer rounded-md bg-[var(--danger-fill)] px-2 py-1 text-[10.5px] font-semibold text-white hover:brightness-110"
                      >
                        Borrar
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteExport(null)}
                        className="cursor-pointer rounded-md border border-[var(--studio-border-strong)] px-1.5 py-1 text-[10.5px] text-[var(--studio-text-secondary)] hover:bg-[var(--studio-hover)]"
                      >
                        No
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setConfirmDeleteExport(item.path)}
                      className="flex h-8 w-8 sm:h-7 sm:w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg text-[var(--studio-text-muted)] transition-colors hover:bg-[var(--danger-soft)] hover:text-[var(--danger)]"
                      aria-label={`Eliminar exportación ${item.name}`}
                    >
                      <Trash2 size={13} />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Archivos multimedia subidos */}
      <section className="aura-card p-4">
        <div className="mb-3 flex items-center gap-2 text-[13px] font-semibold text-[var(--studio-text)]">
          <Film size={15} className="text-[var(--warning)]" />
          <span>Medios subidos ({uploads.length})</span>
        </div>
        {uploads.length === 0 ? (
          <p className="text-[12px] text-[var(--studio-text-muted)]">
            Los videos, audios e imágenes que subas al editor aparecerán aquí.
          </p>
        ) : (
          <div className="space-y-1.5">
            {uploads.map((u) => (
              <div
                key={u.path}
                className="flex items-center justify-between rounded-[9px] border border-[var(--studio-border)] bg-[var(--studio-bg)]/70 px-3 py-2 text-[12px]"
              >
                <div className="min-w-0 flex-1 pr-3">
                  <div className="truncate font-medium text-[var(--studio-text)]">{u.name}</div>
                  <div className="font-mono text-[11px] text-[var(--studio-text-muted)] tabular">
                    {u.kind.toUpperCase()} · {formatBytes(u.sizeBytes)}
                  </div>
                </div>
                {confirmDeleteUpload === u.path ? (
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setConfirmDeleteUpload(null);
                        void handleDeleteUpload(u.path);
                      }}
                      className="cursor-pointer rounded-md bg-[var(--danger-fill)] px-2 py-1 text-[10.5px] font-semibold text-white hover:brightness-110"
                    >
                      Borrar
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteUpload(null)}
                      className="cursor-pointer rounded-md border border-[var(--studio-border-strong)] px-1.5 py-1 text-[10.5px] text-[var(--studio-text-secondary)] hover:bg-[var(--studio-hover)]"
                    >
                      No
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setConfirmDeleteUpload(u.path)}
                    className="flex h-9 w-9 sm:h-7 sm:w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg text-[var(--studio-text-muted)] transition-colors hover:bg-[var(--danger-soft)] hover:text-[var(--danger)]"
                    aria-label={`Eliminar ${u.name}`}
                  >
                    <Trash2 size={14} />
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
