import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence } from "motion/react";
import { DORY_APPS, DORY_APP_MAP, DORY_WALLPAPERS, type DoryAppId, type WallpaperId } from "./components/desktop/apps";
import { AppIcon } from "./components/desktop/AppIcon";
import { MenuBar } from "./components/desktop/MenuBar";
import { Dock } from "./components/desktop/Dock";
import { DesktopWindow } from "./components/desktop/DesktopWindow";
import { Spotlight } from "./components/desktop/Spotlight";
import { PlaceholderAppView } from "./components/apps/PlaceholderApps";
import { SystemApp } from "./components/apps/SystemApp";
import { ErrorBoundary } from "./components/ui/ErrorBoundary";
import { EditorStudioWindow } from "./views/EditorStudioWindow";
import { useViewportMode } from "./hooks/useViewportMode";
import { api, setUploadStatusHandler } from "./lib/api";
import { registerHostWindowActions } from "./lib/tauriWindow";

interface WindowState {
  id: DoryAppId;
  zIndex: number;
  minimized: boolean;
  maximized: boolean;
  offset: { x: number; y: number };
}

const WALLPAPER_KEY = "dory-wallpaper";

export function App() {
  const [wallpaper, setWallpaper] = useState<WallpaperId>(() => {
    const saved = localStorage.getItem(WALLPAPER_KEY) as WallpaperId | null;
    return saved && DORY_WALLPAPERS.some((w) => w.id === saved) ? saved : "ocean";
  });
  const [windows, setWindows] = useState<WindowState[]>([]);
  const zCounterRef = useRef(100);
  const [spotlightOpen, setSpotlightOpen] = useState(false);
  const [backendOnline, setBackendOnline] = useState(false);
  const [ffmpegAvailable, setFfmpegAvailable] = useState(false);
  const [uploadBanner, setUploadBanner] = useState<string | null>(null);
  const { isMobile } = useViewportMode();

  useEffect(() => {
    setUploadStatusHandler(setUploadBanner);
    return () => setUploadStatusHandler(null);
  }, []);

  useEffect(() => {
    // Establish isolated session cookie before launching parallel API calls
    void api.ensureSession().catch(() => {});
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
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSpotlightOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const handleChangeWallpaper = useCallback((id: WallpaperId) => {
    setWallpaper(id);
    localStorage.setItem(WALLPAPER_KEY, id);
  }, []);

  const focusWindow = useCallback((id: DoryAppId) => {
    const next = ++zCounterRef.current;
    setWindows((prev) =>
      prev.map((w) => (w.id === id ? { ...w, zIndex: next, minimized: false } : w))
    );
  }, []);

  const launchApp = useCallback((id: DoryAppId) => {
    const next = ++zCounterRef.current;
    setWindows((prev) => {
      const existing = prev.find((w) => w.id === id);
      if (existing) {
        return prev.map((w) =>
          w.id === id ? { ...w, minimized: false, zIndex: next } : w
        );
      }
      const meta = DORY_APP_MAP[id];
      const cascade = (prev.length % 5) * 28;
      const winW = Math.min(meta.defaultSize.width, window.innerWidth - 40);
      const winH = Math.min(meta.defaultSize.height, window.innerHeight - 130);
      const startMaximized = Boolean(meta.defaultMaximized) || window.innerWidth < 768;
      return [
        ...prev,
        {
          id,
          zIndex: next,
          minimized: false,
          maximized: startMaximized,
          offset: {
            x: Math.max(8, Math.round((window.innerWidth - winW) / 2) + cascade - 20),
            y: Math.max(36, Math.round((window.innerHeight - winH - 60) / 2) + cascade - 20),
          },
        },
      ];
    });
  }, []);

  const closeWindow = useCallback((id: DoryAppId) => {
    setWindows((prev) => prev.filter((w) => w.id !== id));
  }, []);

  const minimizeWindow = useCallback((id: DoryAppId) => {
    setWindows((prev) => prev.map((w) => (w.id === id ? { ...w, minimized: true } : w)));
  }, []);

  const toggleMaximize = useCallback((id: DoryAppId) => {
    setWindows((prev) =>
      prev.map((w) => (w.id === id ? { ...w, maximized: !w.maximized } : w))
    );
  }, []);

  const minimizeAll = useCallback(() => {
    setWindows((prev) => prev.map((w) => ({ ...w, minimized: true })));
  }, []);

  // Wire Dory Studio's inner titlebar controls to the desktop window manager
  useEffect(() => {
    registerHostWindowActions({
      minimize: () => minimizeWindow("studio"),
      toggleMaximize: () => toggleMaximize("studio"),
      close: () => closeWindow("studio"),
    });
  }, [minimizeWindow, toggleMaximize, closeWindow]);

  const visibleWindows = windows.filter((w) => !w.minimized);
  const topWindow = visibleWindows.reduce<WindowState | null>(
    (best, w) => (!best || w.zIndex > best.zIndex ? w : best),
    null
  );
  const activeAppId = topWindow?.id ?? null;
  const hasMaximizedVisible = visibleWindows.some((w) => w.maximized || isMobile);
  const wallClass =
    DORY_WALLPAPERS.find((w) => w.id === wallpaper)?.className ?? "dory-wall-ocean";
  const readyApps = DORY_APPS.filter((a) => a.showOnDesktop && a.status === "ready");
  const soonApps = DORY_APPS.filter((a) => a.showOnDesktop && a.status === "soon");

  return (
    <div className={`relative h-[100dvh] w-screen overflow-hidden ${wallClass}`}>
      {/* Subtle atmospheric sheen */}
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          backgroundImage:
            "radial-gradient(circle at 50% 42%, rgba(255,255,255,0.06) 0%, transparent 55%)",
        }}
      />

      {/* Top macOS Menu Bar (hidden on mobile when a maximized app owns the screen) */}
      {!(isMobile && hasMaximizedVisible) && (
        <MenuBar
          activeAppId={activeAppId}
          backendOnline={backendOnline}
          ffmpegAvailable={ffmpegAvailable}
          wallpaper={wallpaper}
          onChangeWallpaper={handleChangeWallpaper}
          onOpenSpotlight={() => setSpotlightOpen(true)}
          onOpenApp={launchApp}
          onMinimizeAll={minimizeAll}
        />
      )}

      {/* Desktop Icons Grid + Subtle Welcome Badge */}
      <main
        className="aura-scroll relative flex h-full w-full flex-col justify-between overflow-y-auto px-4 sm:px-6 pb-28"
        style={{
          paddingTop: "calc(44px + env(safe-area-inset-top, 0px))",
          paddingLeft: "max(16px, env(safe-area-inset-left, 0px))",
          paddingRight: "max(16px, env(safe-area-inset-right, 0px))",
        }}
      >
        <div className="flex flex-col items-start gap-6 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex flex-col items-start gap-5">
            <div className="flex flex-wrap gap-4">
              {readyApps.map((app) => (
                <button
                  key={app.id}
                  type="button"
                  onClick={() => launchApp(app.id)}
                  className="group flex w-[92px] flex-col items-center gap-1.5 rounded-2xl p-2 text-center transition hover:bg-white/10 focus-visible:bg-white/15"
                >
                  <div className="transition-transform duration-150 group-hover:scale-105 group-active:scale-95">
                    <AppIcon appId={app.id} size={58} />
                  </div>
                  <span className="max-w-full truncate text-[12px] font-semibold text-white drop-shadow-[0_1px_4px_rgba(0,0,0,0.68)]">
                    {app.shortName}
                  </span>
                  <span className="rounded-full bg-sky-400/25 px-1.5 py-[1px] text-[9.5px] font-semibold uppercase tracking-wide text-sky-100 ring-1 ring-sky-200/35">
                    Listo
                  </span>
                </button>
              ))}
            </div>
            {soonApps.length > 0 && (
              <div className="rounded-2xl border border-white/12 bg-black/18 p-2.5 backdrop-blur-md">
                <div className="mb-2 px-1 text-[10px] font-semibold uppercase tracking-wider text-white/55">
                  Próximamente
                </div>
                <div className="flex flex-wrap gap-2">
                  {soonApps.map((app) => (
                    <button
                      key={app.id}
                      type="button"
                      onClick={() => launchApp(app.id)}
                      className="group flex w-[68px] flex-col items-center gap-1 rounded-xl p-1.5 text-center opacity-80 transition hover:bg-white/10 hover:opacity-100"
                    >
                      <AppIcon appId={app.id} size={38} />
                      <span className="max-w-full truncate text-[10.5px] font-medium text-white/85">
                        {app.shortName}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Center-right calm Student Toolkit welcome badge */}
          <div className="hidden max-w-sm rounded-2xl border border-white/15 bg-black/22 p-5 text-right text-white backdrop-blur-md md:block">
            <h1 className="text-[22px] font-semibold tracking-tight text-white">DORY</h1>
            <p className="mt-1 text-[13px] leading-relaxed text-white/75">
              Tu escritorio de herramientas para estudiar y crear. Todo el procesamiento corre sobre
              nuestro backend en <strong>Rust</strong>.
            </p>
            <div className="mt-3.5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => launchApp("studio")}
                className="rounded-lg bg-white/92 px-3 py-1.5 text-[12px] font-semibold text-slate-900 shadow-sm transition hover:bg-white"
              >
                Abrir Dory Studio
              </button>
              <button
                type="button"
                onClick={() => setSpotlightOpen(true)}
                className="rounded-lg border border-white/20 bg-white/10 px-3 py-1.5 text-[12px] font-medium text-white transition hover:bg-white/20"
              >
                Buscar ⌘K
              </button>
            </div>
          </div>
        </div>
      </main>

      {/* Active App Windows */}
      <AnimatePresence>
        {visibleWindows.map((win) => {
          const meta = DORY_APP_MAP[win.id];
          return (
            <DesktopWindow
              key={win.id}
              title={meta.name}
              zIndex={win.zIndex}
              isFocused={activeAppId === win.id}
              isMaximized={win.maximized || isMobile}
              isMobile={isMobile}
              defaultSize={meta.defaultSize}
              initialOffset={win.offset}
              hideHeader={meta.hideInnerChrome}
              onFocus={() => focusWindow(win.id)}
              onClose={() => closeWindow(win.id)}
              onMinimize={() => minimizeWindow(win.id)}
              onToggleMaximize={() => toggleMaximize(win.id)}
            >
              <ErrorBoundary scope={meta.name}>
                {win.id === "studio" ? (
                  <EditorStudioWindow />
                ) : win.id === "system" ? (
                  <SystemApp
                    wallpaper={wallpaper}
                    onChangeWallpaper={handleChangeWallpaper}
                  />
                ) : (
                  <PlaceholderAppView
                    appId={win.id}
                    onOpenStudio={() => launchApp("studio")}
                  />
                )}
              </ErrorBoundary>
            </DesktopWindow>
          );
        })}
      </AnimatePresence>

      {/* Upload progress pill (positioned away from titlebar Exportar & controls) */}
      {uploadBanner && (
        <div
          className="dory-window fixed bottom-20 left-1/2 z-[1050] flex max-w-[calc(100vw-32px)] -translate-x-1/2 items-center gap-2 rounded-xl px-3.5 py-2 text-[12px] font-medium text-white"
          style={{ marginBottom: "env(safe-area-inset-bottom, 0px)" }}
        >
          <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-sky-400" />
          <span className="truncate">{uploadBanner}</span>
        </div>
      )}

      {/* Bottom macOS Glass Dock */}
      <Dock
        openAppIds={windows.map((w) => w.id)}
        activeAppId={activeAppId}
        hiddenWhenMaximized={hasMaximizedVisible}
        onLaunchApp={launchApp}
        onOpenSpotlight={() => setSpotlightOpen(true)}
      />

      {/* Spotlight Launcher */}
      <Spotlight
        open={spotlightOpen}
        onClose={() => setSpotlightOpen(false)}
        onLaunchApp={launchApp}
        onChangeWallpaper={handleChangeWallpaper}
      />
    </div>
  );
}
