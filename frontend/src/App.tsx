import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { DORY_WALLPAPERS, type WallpaperId } from "./components/desktop/apps";
import { SystemApp } from "./components/apps/SystemApp";
import { StudioExportsModal } from "./components/StudioExportsModal";
import {
  DoryHomeHub,
  type DraftSummary,
  type RecentProjectItem,
  type StudioLaunchKind,
} from "./components/home/DoryHomeHub";
import { Dialog } from "./components/ui/Dialog";
import { ErrorBoundary } from "./components/ui/ErrorBoundary";
import type { StudioLaunchIntent } from "./views/EditorStudioWindow";
import {
  abortActiveUpload,
  api,
  downloadProjectJson,
  setUploadStatusHandler,
  type SessionInfo,
  type UploadProgressState,
} from "./lib/api";
import {
  clearLocalAutosave,
  hasAutosavedDraft,
  loadAutosavedProject,
  loadSavedProjectPath,
} from "./lib/studioPersistence";
import { getProjectDuration } from "./types/studio";
import { registerHostWindowActions } from "./lib/tauriWindow";

const EditorStudioWindow = lazy(() =>
  import("./views/EditorStudioWindow").then((m) => ({ default: m.EditorStudioWindow }))
);

const WALLPAPER_KEY = "dory-wallpaper";

function readDraftSummary(): DraftSummary | null {
  if (!hasAutosavedDraft()) return null;
  const proj = loadAutosavedProject();
  if (proj.clips.length === 0) return null;
  return {
    name: proj.name || "Proyecto sin título",
    clipCount: proj.clips.length,
    durationSec: getProjectDuration(proj.clips),
    hasSavedPath: Boolean(loadSavedProjectPath()),
  };
}

export function App() {
  const [wallpaper, setWallpaper] = useState<WallpaperId>(() => {
    const saved = localStorage.getItem(WALLPAPER_KEY) as WallpaperId | null;
    return saved && DORY_WALLPAPERS.some((w) => w.id === saved) ? saved : "ocean";
  });
  const [view, setView] = useState<"hub" | "studio">("hub");
  const [launchIntent, setLaunchIntent] = useState<StudioLaunchIntent | null>(null);
  const intentNonceRef = useRef(1);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [exportsOpen, setExportsOpen] = useState(false);
  const [backendOnline, setBackendOnline] = useState(false);
  const [ffmpegAvailable, setFfmpegAvailable] = useState(false);
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [recents, setRecents] = useState<RecentProjectItem[]>([]);
  const [exportsCount, setExportsCount] = useState(0);
  const [draft, setDraft] = useState<DraftSummary | null>(null);
  const [uploadState, setUploadState] = useState<UploadProgressState | null>(null);

  useEffect(() => {
    setUploadStatusHandler(setUploadState);
    return () => setUploadStatusHandler(null);
  }, []);

  const refreshHubData = useCallback(async () => {
    try {
      const s = await api.ensureSession();
      setSession(s);
    } catch {
      // session endpoint offline
    }
    setDraft(readDraftSummary());
    const [rRes, eRes] = await Promise.allSettled([
      api.listRecentStudioProjects(),
      api.listExports(),
    ]);
    if (rRes.status === "fulfilled") setRecents(rRes.value);
    if (eRes.status === "fulfilled") setExportsCount(eRes.value.length);
  }, []);

  useEffect(() => {
    void refreshHubData();
    const check = () => {
      api
        .getHealth()
        .then((h) => {
          setBackendOnline(true);
          setFfmpegAvailable(Boolean(h.ffmpegAvailable));
        })
        .catch(() => {
          setBackendOnline(false);
          setFfmpegAvailable(false);
        });
    };
    check();
    const id = window.setInterval(check, 20_000);
    return () => window.clearInterval(id);
  }, [refreshHubData]);

  useEffect(() => {
    if (view === "hub" && !exportsOpen && !settingsOpen) {
      void refreshHubData();
    }
  }, [view, exportsOpen, settingsOpen, refreshHubData]);

  const handleChangeWallpaper = useCallback((id: WallpaperId) => {
    setWallpaper(id);
    localStorage.setItem(WALLPAPER_KEY, id);
  }, []);

  const returnToHub = useCallback(() => {
    setView("hub");
  }, []);

  const launchStudio = useCallback((kind: StudioLaunchKind, recentPath?: string) => {
    setLaunchIntent({
      nonce: intentNonceRef.current++,
      kind,
      recentPath,
    });
    setView("studio");
  }, []);

  const handleDownloadDraft = useCallback(() => {
    if (!hasAutosavedDraft()) return;
    const proj = loadAutosavedProject();
    downloadProjectJson(JSON.stringify(proj, null, 2), proj.name);
  }, []);

  const handleDeleteDraft = useCallback(() => {
    clearLocalAutosave();
    void api.clearStudioAutosave().catch(() => {});
    setDraft(null);
  }, []);

  const handleDownloadRecent = useCallback(async (item: RecentProjectItem) => {
    try {
      const json = await api.openStudioProjectPath(item.path);
      downloadProjectJson(json, item.name);
    } catch {
      // Ignore network failure silently on hub
    }
  }, []);

  const handleRenameRecent = useCallback(async (item: RecentProjectItem, newName: string) => {
    try {
      const updated = await api.renameStudioProject(item.path, newName);
      setRecents((prev) => [updated, ...prev.filter((r) => r.path !== item.path)]);
    } catch {
      // Ignore
    }
  }, []);

  const handleDuplicateRecent = useCallback(async (item: RecentProjectItem) => {
    try {
      const created = await api.duplicateStudioProject(item.path);
      setRecents((prev) => [created, ...prev.filter((r) => r.path !== created.path)]);
    } catch {
      // Ignore
    }
  }, []);

  const handleDeleteRecent = useCallback(async (item: RecentProjectItem) => {
    try {
      await api.deleteStudioProject(item.path);
      setRecents((prev) => prev.filter((r) => r.path !== item.path));
    } catch {
      // Ignore
    }
  }, []);

  useEffect(() => {
    registerHostWindowActions({
      close: returnToHub,
    });
  }, [returnToHub]);

  return (
    <div className="relative h-[100dvh] w-screen overflow-hidden bg-[var(--studio-bg)]">
      {view === "hub" ? (
        <DoryHomeHub
          wallpaper={wallpaper}
          backendOnline={backendOnline}
          ffmpegAvailable={ffmpegAvailable}
          session={session}
          draft={draft}
          recents={recents}
          exportsCount={exportsCount}
          onLaunchStudio={launchStudio}
          onOpenExports={() => setExportsOpen(true)}
          onOpenSettings={() => setSettingsOpen(true)}
          onDownloadDraft={handleDownloadDraft}
          onDeleteDraft={handleDeleteDraft}
          onDownloadRecent={(it) => void handleDownloadRecent(it)}
          onRenameRecent={(it, name) => void handleRenameRecent(it, name)}
          onDuplicateRecent={(it) => void handleDuplicateRecent(it)}
          onDeleteRecent={(it) => void handleDeleteRecent(it)}
        />
      ) : (
        <div className="h-[100dvh] w-screen overflow-hidden">
          <ErrorBoundary scope="Dory Studio">
            <Suspense
              fallback={
                <div className="flex h-full w-full flex-col items-center justify-center gap-3 bg-[var(--studio-bg)] text-[var(--studio-text-secondary)]">
                  <div className="h-7 w-7 animate-spin rounded-full border-2 border-[var(--studio-border-strong)] border-t-[var(--accent)]" />
                  <span className="text-[12.5px] font-medium">Cargando Dory Studio…</span>
                </div>
              }
            >
              <EditorStudioWindow launchIntent={launchIntent} />
            </Suspense>
          </ErrorBoundary>
        </div>
      )}

      {/* Exports modal accessible directly from hub */}
      <StudioExportsModal open={exportsOpen} onClose={() => setExportsOpen(false)} />

      {/* Settings & server status modal accessible directly from hub */}
      <Dialog
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        label="Ajustes y almacenamiento"
        panelClassName="w-full max-w-[780px] max-h-[88dvh] flex flex-col rounded-t-[18px] sm:rounded-[16px] border border-[var(--studio-border-strong)] bg-[var(--studio-bg)] text-[var(--studio-text)] shadow-[var(--shadow-float)] overflow-hidden"
      >
        <div className="flex shrink-0 items-center justify-between border-b border-[var(--studio-border)] bg-[var(--studio-panel)] px-4 py-3 sm:px-5">
          <div>
            <h2 className="text-[15.5px] font-semibold tracking-[-0.015em] text-[var(--studio-text)]">
              Ajustes y almacenamiento
            </h2>
            <p className="text-[11.5px] text-[var(--studio-text-muted)]">
              Estado del servidor, espacio de tu sesión y archivos
            </p>
          </div>
          <button
            type="button"
            aria-label="Cerrar ajustes"
            onClick={() => setSettingsOpen(false)}
            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-[var(--studio-text-secondary)] transition-colors hover:bg-[var(--studio-hover)] hover:text-[var(--studio-text)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="studio-scroll flex-1 overflow-y-auto">
          <SystemApp embedded wallpaper={wallpaper} onChangeWallpaper={handleChangeWallpaper} />
        </div>
      </Dialog>

      {/* Real upload progress pill with Cancel button */}
      {uploadState && (
        <div
          role="status"
          aria-live="polite"
          className="dory-window fixed bottom-20 left-1/2 z-[1050] flex w-[min(360px,calc(100vw-24px))] -translate-x-1/2 flex-col gap-2 rounded-[12px] px-3.5 py-2.5 text-[12px] font-medium text-[var(--studio-text)]"
          style={{ marginBottom: "env(safe-area-inset-bottom, 0px)" }}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-[var(--accent-hover)]" />
              <span className="truncate">{uploadState.label}</span>
            </div>
            {uploadState.canCancel && (
              <button
                type="button"
                onClick={abortActiveUpload}
                className="shrink-0 cursor-pointer rounded-[6px] border border-[var(--studio-border-strong)] bg-[var(--studio-elevated)] px-2 py-0.5 text-[11px] font-medium text-[var(--studio-text)] transition-colors hover:bg-[var(--danger-fill)] hover:border-transparent"
              >
                Cancelar
              </button>
            )}
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--studio-track)]">
            <div
              className="h-full rounded-full bg-[var(--accent-hover)] transition-[width] duration-150"
              style={{ width: `${Math.max(2, Math.min(100, uploadState.percent))}%` }}
            />
          </div>
        </div>
      )}
    </div>
  );
}
