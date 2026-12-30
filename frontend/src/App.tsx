import { useCallback, useEffect, useRef, useState } from "react";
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
import { EditorStudioWindow, type StudioLaunchIntent } from "./views/EditorStudioWindow";
import { api, setUploadStatusHandler, type SessionInfo } from "./lib/api";
import {
  hasAutosavedDraft,
  loadAutosavedProject,
  loadSavedProjectPath,
} from "./lib/studioPersistence";
import { getProjectDuration } from "./types/studio";
import { registerHostWindowActions } from "./lib/tauriWindow";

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
  const [uploadBanner, setUploadBanner] = useState<string | null>(null);

  useEffect(() => {
    setUploadStatusHandler(setUploadBanner);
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

  // Refresh live session quota, recents, draft, and exports whenever returning to hub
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

  // Wire Dory Studio's close/back action directly back to the hub
  useEffect(() => {
    registerHostWindowActions({
      minimize: returnToHub,
      toggleMaximize: () => {},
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
        />
      ) : (
        <div className="h-[100dvh] w-screen overflow-hidden">
          <ErrorBoundary scope="Dory Studio">
            <EditorStudioWindow launchIntent={launchIntent} hideWindowControls />
          </ErrorBoundary>
        </div>
      )}

      {/* Exports modal accessible directly from hub */}
      <StudioExportsModal open={exportsOpen} onClose={() => setExportsOpen(false)} />

      {/* Settings & server status modal accessible directly from hub */}
      <Dialog
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        panelClassName="w-full max-w-[780px] max-h-[88dvh] flex flex-col rounded-t-[18px] sm:rounded-[16px] border border-[var(--studio-border-strong)] bg-[var(--studio-panel)] text-[var(--studio-text)] shadow-[var(--shadow-float)] overflow-hidden"
      >
        <div className="flex shrink-0 items-center justify-between border-b border-[var(--studio-border)] px-4 py-3 sm:px-5">
          <div>
            <h2 className="text-[15px] font-semibold tracking-[-0.015em]">
              Ajustes y almacenamiento
            </h2>
            <p className="text-[11.5px] text-[var(--studio-text-secondary)]">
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
          <SystemApp wallpaper={wallpaper} onChangeWallpaper={handleChangeWallpaper} />
        </div>
      </Dialog>

      {/* Upload progress pill */}
      {uploadBanner && (
        <div
          className="dory-window fixed bottom-20 left-1/2 z-[1050] flex max-w-[calc(100vw-32px)] -translate-x-1/2 items-center gap-2 rounded-xl px-3.5 py-2 text-[12px] font-medium text-white"
          style={{ marginBottom: "env(safe-area-inset-bottom, 0px)" }}
        >
          <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-sky-400" />
          <span className="truncate">{uploadBanner}</span>
        </div>
      )}
    </div>
  );
}
