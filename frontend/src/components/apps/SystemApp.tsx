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
}: {
  wallpaper: WallpaperId;
  onChangeWallpaper: (id: WallpaperId) => void;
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
      className="aura-scroll h-full overflow-y-auto bg-[#111622] p-4 sm:p-5 text-white"
      style={{ paddingBottom: "max(24px, env(safe-area-inset-bottom, 0px))" }}
    >
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-[17px] sm:text-[18px] font-semibold tracking-tight">Ajustes y almacenamiento</h2>
          <p className="text-[12.5px] text-white/60">
            Estado del servicio, espacio de tu sesión y tus archivos.
          </p>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => void handleCopyDiagnostic()}
            className="aura-btn-secondary flex min-h-[36px] items-center gap-1.5 px-3 py-1.5 text-[12px]"
          >
            {copiedDiag ? "Copiado" : "Copiar diagnóstico"}
          </button>
          <button
            type="button"
            onClick={refresh}
            disabled={loading}
            className="aura-btn-secondary flex min-h-[36px] items-center gap-1.5 px-3 py-1.5 text-[12px]"
          >
            <RefreshCw size={13} className={loading ? "animate-spin" : ""} />
            Actualizar
          </button>
        </div>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="select-text mb-4 flex items-center justify-between gap-2 rounded-xl border border-rose-400/35 bg-rose-500/15 px-3.5 py-2.5 text-[12px] text-rose-100"
        >
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="rounded px-2 py-0.5 text-[11px] font-medium hover:bg-rose-500/25"
          >
            Cerrar
          </button>
        </div>
      )}

      {/* Tema ambiental */}
      <section className="aura-card mb-4 p-4">
        <h3 className="mb-3 text-[13px] font-semibold text-white/90">Tema ambiental</h3>
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          {DORY_WALLPAPERS.map((w) => {
            const active = wallpaper === w.id;
            return (
              <button
                key={w.id}
                type="button"
                onClick={() => onChangeWallpaper(w.id)}
                className={`group flex flex-col gap-1.5 rounded-xl border p-2 text-left transition ${
                  active
                    ? "border-sky-400 bg-sky-500/12"
                    : "border-white/10 bg-white/[0.03] hover:bg-white/[0.07]"
                }`}
              >
                <div
                  className="h-12 w-full rounded-lg ring-1 ring-white/20"
                  style={{ background: w.swatch }}
                />
                <span className="text-[12px] font-medium text-white/90">{w.label}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Estado del servicio */}
      <section className="aura-card mb-4 p-4">
        <div className="mb-3 flex items-center gap-2 text-[13px] font-semibold text-white/90">
          <Server size={15} className="text-sky-300" />
          <span>Estado del servidor</span>
        </div>
        {health ? (
          <div className="grid gap-2.5 text-[12.5px] sm:grid-cols-2">
            <div className="rounded-lg border border-white/8 bg-white/[0.03] p-3">
              <div className="text-[11px] text-white/50">Servicio</div>
              <div className="mt-1 flex items-center gap-1.5 font-medium text-emerald-300">
                <CheckCircle2 size={14} />
                <span>DORY v{health.version}</span>
              </div>
            </div>
            <div className="rounded-lg border border-white/8 bg-white/[0.03] p-3">
              <div className="text-[11px] text-white/50">Motor de video</div>
              <div
                className={`mt-1 flex items-center gap-1.5 font-medium ${
                  health.ffmpegAvailable ? "text-emerald-300" : "text-rose-300"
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
                <div className="rounded-lg border border-white/8 bg-white/[0.03] p-3">
                  <div className="text-[11px] text-white/50">Subtítulos automáticos</div>
                  <div className={`mt-1 flex items-center gap-1.5 font-medium ${aiStatus.hasWhisper ? "text-emerald-300" : "text-white/50"}`}>
                    {aiStatus.hasWhisper ? <CheckCircle2 size={14} /> : <XCircle size={14} />}
                    <span>{aiStatus.hasWhisper ? "Disponible" : "No disponible"}</span>
                  </div>
                </div>
                <div className="rounded-lg border border-white/8 bg-white/[0.03] p-3">
                  <div className="text-[11px] text-white/50">Encuadre y recorte de fondo</div>
                  <div className={`mt-1 flex items-center gap-1.5 font-medium ${aiStatus.hasOpencv && aiStatus.hasOnnxruntime ? "text-emerald-300" : "text-amber-300"}`}>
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
          <p className="text-[12.5px] text-white/55">Cargando estado del servidor…</p>
        )}
      </section>

      {/* Almacenamiento y Caché */}
      <section className="aura-card mb-4 p-4">
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2 text-[13px] font-semibold text-white/90">
            <HardDrive size={15} className="text-sky-300" />
            <span>Almacenamiento de tu sesión</span>
          </div>
          {cache && (
            <span className="font-mono text-[12px] text-white/70">
              {formatBytes(session?.usedBytes ?? cache.totalBytes)}
              {session ? ` / ${formatBytes(session.maxSessionBytes)}` : ""}
            </span>
          )}
        </div>
        {session && (
          <div className="mb-3 rounded-lg border border-white/8 bg-white/[0.03] px-3 py-2 text-[11.5px] text-white/65">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="select-text">
                Sesión aislada <code className="font-mono text-sky-300">#{session.sessionId || "local"}</code>
              </span>
              {session.freeDiskBytes !== null && (
                <span>Disco libre servidor: {formatBytes(session.freeDiskBytes)}</span>
              )}
            </div>
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
              <div
                className="h-full rounded-full bg-sky-400 transition-all"
                style={{
                  width: `${Math.min(100, Math.round((session.usedBytes / Math.max(1, session.maxSessionBytes)) * 100))}%`,
                }}
              />
            </div>
            <p className="mt-1.5 text-[11px] text-white/45">
              Tus videos y proyectos están separados de otros dispositivos. Limpiar aquí solo afecta a tu sesión. Retención automática: {session.ttlDays} días sin uso.
            </p>
          </div>
        )}
        <div className="space-y-2">
          {cache?.buckets.map((b) => (
            <div
              key={b.id}
              className="flex items-center justify-between rounded-lg border border-white/8 bg-white/[0.03] px-3 py-2 text-[12.5px]"
            >
              <div>
                <div className="font-medium text-white/90">{b.label}</div>
                <div className="text-[11px] text-white/50">
                  {b.files} archivos · {formatBytes(b.bytes)}
                </div>
              </div>
              {b.id !== "projects" && b.id !== "assets" && b.bytes > 0 && (
                confirmClearId === b.id ? (
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] text-rose-200">
                      {b.id === "cache" ? "¿Limpiar caché?" : "¿Borrar todo?"}
                    </span>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleClearCache(b.id)}
                      className="rounded-lg bg-rose-500/80 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-rose-500"
                    >
                      Confirmar
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmClearId(null)}
                      className="rounded-lg border border-white/15 px-2 py-1 text-[11px] text-white/75 hover:bg-white/10"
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
                    className="rounded-lg border border-rose-400/25 bg-rose-500/12 px-2.5 py-1 text-[11px] font-medium text-rose-200 transition hover:bg-rose-500/22"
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
      <section className="aura-card mb-4 p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-[13px] font-semibold text-white/90">
            <HardDrive size={15} className="text-sky-300" />
            <span>Copias locales (este dispositivo)</span>
          </div>
          <div className="flex items-center gap-2">
            {localStats && localStats.backend !== "none" && (
              <span className="rounded bg-sky-500/20 border border-sky-400/35 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-sky-200 uppercase">
                {localStats.backend === "mixed" ? "OPFS + IDB" : localStats.backend === "opfs" ? "OPFS" : "IndexedDB"}
              </span>
            )}
            <span className="font-mono text-[12px] text-white/70">
              {formatBytes(localStats?.totalBytes ?? 0)}
            </span>
          </div>
        </div>
        <div className="mb-3 rounded-lg border border-white/8 bg-white/[0.03] px-3 py-2 text-[11.5px] text-white/65">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>
              {localMediaStore.isSupported()
                ? `${localStats?.count ?? 0} archivo(s) listos para reproducción instantánea sin red.`
                : "Este navegador no permite almacenamiento local persistente (modo privado o sin soporte)."}
            </span>
            {localStats?.quotaBytes ? (
              <span className="font-mono text-[11px] text-white/50">
                Cuota navegador: {formatBytes(localStats.usageBytes ?? 0)} / {formatBytes(localStats.quotaBytes)}
              </span>
            ) : null}
          </div>
          <p className="mt-1.5 text-[11px] text-white/45">
            Las copias locales aceleran el preview y mantienen tus videos accesibles si el servidor limpia archivos antiguos. Limpiar aquí no borra nada del servidor.
          </p>
        </div>
        {localStats && localStats.count > 0 && (
          <>
            <div className="mb-2.5 flex justify-end">
              {confirmClearLocal ? (
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] text-rose-200">¿Borrar copias locales?</span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleClearLocal()}
                    className="rounded-lg bg-rose-500/80 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-rose-500"
                  >
                    Confirmar
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClearLocal(false)}
                    className="rounded-lg border border-white/15 px-2 py-1 text-[11px] text-white/75 hover:bg-white/10"
                  >
                    No
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setConfirmClearLocal(true)}
                  className="rounded-lg border border-rose-400/25 bg-rose-500/12 px-2.5 py-1 text-[11px] font-medium text-rose-200 transition hover:bg-rose-500/22"
                >
                  Limpiar copias locales
                </button>
              )}
            </div>
            <div className="space-y-1.5 max-h-[200px] overflow-y-auto">
              {localStats.items.map((it) => (
                <div
                  key={it.key}
                  className="flex items-center justify-between rounded-lg border border-white/8 bg-white/[0.03] px-3 py-1.5 text-[12px]"
                >
                  <div className="min-w-0 flex-1 pr-3">
                    <div className="truncate font-medium text-white/90">{it.originalName}</div>
                    <div className="text-[10.5px] text-white/50 font-mono">
                      {it.kind.toUpperCase()} · {formatBytes(it.sizeBytes)} · {it.backend === "opfs" ? "OPFS" : "IDB"}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleRemoveLocalItem(it.key)}
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-white/55 transition hover:bg-rose-500/18 hover:text-rose-200"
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
      <section className="aura-card mb-4 p-4">
        <div className="mb-3 flex items-center gap-2 text-[13px] font-semibold text-white/90">
          <Download size={15} className="text-emerald-300" />
          <span>Exportaciones listas ({exportsList.length})</span>
        </div>
        {exportsList.length === 0 ? (
          <p className="text-[12px] text-white/50">
            Aún no hay videos o archivos exportados desde Dory Studio.
          </p>
        ) : (
          <div className="space-y-1.5">
            {exportsList.map((item) => (
              <div
                key={item.path}
                className="flex items-center justify-between rounded-lg border border-white/8 bg-white/[0.03] px-3 py-2 text-[12px]"
              >
                <div className="min-w-0 flex-1 pr-3">
                  <div className="truncate font-medium text-white/90">{item.name}</div>
                  <div className="text-[11px] text-white/50">{formatBytes(item.sizeBytes)}</div>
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
                        className="rounded-md bg-rose-500 px-2 py-1 text-[10.5px] font-semibold text-white hover:bg-rose-600"
                      >
                        Borrar
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteExport(null)}
                        className="rounded-md border border-white/15 px-1.5 py-1 text-[10.5px] text-white/75 hover:bg-white/10"
                      >
                        No
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setConfirmDeleteExport(item.path)}
                      className="flex h-8 w-8 sm:h-7 sm:w-7 shrink-0 items-center justify-center rounded-lg text-white/55 transition hover:bg-rose-500/18 hover:text-rose-200 active:bg-rose-500/22"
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
        <div className="mb-3 flex items-center gap-2 text-[13px] font-semibold text-white/90">
          <Film size={15} className="text-amber-300" />
          <span>Medios subidos ({uploads.length})</span>
        </div>
        {uploads.length === 0 ? (
          <p className="text-[12px] text-white/50">
            Los videos, audios e imágenes que subas al editor aparecerán aquí.
          </p>
        ) : (
          <div className="space-y-1.5">
            {uploads.map((u) => (
              <div
                key={u.path}
                className="flex items-center justify-between rounded-lg border border-white/8 bg-white/[0.03] px-3 py-2 text-[12px]"
              >
                <div className="min-w-0 flex-1 pr-3">
                  <div className="truncate font-medium text-white/90">{u.name}</div>
                  <div className="text-[11px] text-white/50">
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
                      className="rounded-md bg-rose-500 px-2 py-1 text-[10.5px] font-semibold text-white hover:bg-rose-600"
                    >
                      Borrar
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteUpload(null)}
                      className="rounded-md border border-white/15 px-1.5 py-1 text-[10.5px] text-white/75 hover:bg-white/10"
                    >
                      No
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setConfirmDeleteUpload(u.path)}
                    className="flex h-9 w-9 sm:h-7 sm:w-7 shrink-0 items-center justify-center rounded-lg text-white/55 transition hover:bg-rose-500/18 hover:text-rose-200 active:bg-rose-500/22"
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
