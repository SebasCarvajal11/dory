import { useEffect, useState } from "react";
import { Palette, Search, Wifi, WifiOff } from "lucide-react";
import { DoryMark } from "./DoryMark";
import type { DoryAppId, WallpaperId } from "./apps";
import { DORY_APP_MAP, DORY_WALLPAPERS } from "./apps";

interface MenuBarProps {
  activeAppId: DoryAppId | null;
  backendOnline: boolean;
  ffmpegAvailable: boolean;
  wallpaper: WallpaperId;
  onChangeWallpaper: (id: WallpaperId) => void;
  onOpenSpotlight: () => void;
  onOpenApp: (id: DoryAppId) => void;
  onMinimizeAll: () => void;
}

export function MenuBar({
  activeAppId,
  backendOnline,
  ffmpegAvailable,
  wallpaper,
  onChangeWallpaper,
  onOpenSpotlight,
  onOpenApp,
  onMinimizeAll,
}: MenuBarProps) {
  const [now, setNow] = useState(() => new Date());
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 15_000);
    return () => window.clearInterval(id);
  }, []);

  const activeName = activeAppId ? DORY_APP_MAP[activeAppId].name : "Escritorio";
  const dateLabel = now.toLocaleDateString("es-CO", {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
  const timeLabel = now.toLocaleTimeString("es-CO", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

  const cycleWallpaper = () => {
    const idx = DORY_WALLPAPERS.findIndex((w) => w.id === wallpaper);
    const next = DORY_WALLPAPERS[(idx + 1) % DORY_WALLPAPERS.length];
    onChangeWallpaper(next.id);
  };

  return (
    <header
      className="dory-menubar fixed inset-x-0 top-0 z-[900] flex items-center justify-between gap-2 px-2.5 sm:px-3 text-[12px] text-white/90"
      style={{
        paddingTop: "env(safe-area-inset-top, 0px)",
        height: "calc(28px + env(safe-area-inset-top, 0px))",
        paddingLeft: "max(10px, env(safe-area-inset-left, 0px))",
        paddingRight: "max(10px, env(safe-area-inset-right, 0px))",
      }}
    >
      <div className="flex min-w-0 items-center gap-1">
        <div className="relative shrink-0">
          <button
            type="button"
            onClick={() => setMenuOpen((v) => !v)}
            className="flex h-6 items-center gap-1.5 rounded px-1.5 sm:px-2 font-semibold tracking-tight text-white transition hover:bg-white/14 whitespace-nowrap"
            aria-label="Menú DORY"
          >
            <DoryMark size={14} className="text-sky-300" />
            <span>DORY</span>
          </button>
          {menuOpen && (
            <>
              <div
                className="fixed inset-0 z-[901]"
                onClick={() => setMenuOpen(false)}
              />
              <div className="dory-window absolute left-0 top-7 z-[902] w-60 rounded-xl p-1.5 text-[12.5px] text-white/90">
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onOpenApp("studio");
                  }}
                  className="flex min-h-[38px] w-full items-center justify-between rounded-lg px-2.5 py-2 text-left hover:bg-sky-500/80 active:bg-sky-500/80"
                >
                  <span>Abrir Dory Studio</span>
                  <span className="text-[11px] text-white/60">Video</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onOpenApp("system");
                  }}
                  className="flex min-h-[38px] w-full items-center justify-between rounded-lg px-2.5 py-2 text-left hover:bg-sky-500/80 active:bg-sky-500/80"
                >
                  <span>Ajustes y Servidor…</span>
                </button>
                <div className="my-1 h-px bg-white/10" />
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onMinimizeAll();
                  }}
                  className="flex min-h-[38px] w-full items-center justify-between rounded-lg px-2.5 py-2 text-left hover:bg-sky-500/80 active:bg-sky-500/80"
                >
                  <span>Mostrar escritorio</span>
                </button>
              </div>
            </>
          )}
        </div>

        <span className="truncate px-1.5 sm:px-2 font-semibold text-white">{activeName}</span>
        <button
          type="button"
          onClick={() => onOpenApp("studio")}
          className="hidden h-5.5 items-center rounded px-2 text-white/75 transition hover:bg-white/12 hover:text-white sm:flex"
        >
          Editor
        </button>
        <button
          type="button"
          onClick={() => onOpenApp("system")}
          className="hidden h-5.5 items-center rounded px-2 text-white/75 transition hover:bg-white/12 hover:text-white sm:flex"
        >
          Archivos
        </button>
        <button
          type="button"
          onClick={onMinimizeAll}
          className="hidden h-5.5 items-center rounded px-2 text-white/75 transition hover:bg-white/12 hover:text-white md:flex"
        >
          Ventanas
        </button>
      </div>

      <div className="flex shrink-0 items-center gap-0.5 sm:gap-1.5">
        <button
          type="button"
          onClick={() => onOpenApp("system")}
          title={
            backendOnline
              ? ffmpegAvailable
                ? "Backend Rust y FFmpeg activos"
                : "Backend Rust activo (FFmpeg no detectado)"
              : "Conectando con el backend Rust…"
          }
          className="flex h-6 items-center gap-1.5 rounded px-1.5 sm:px-2 text-[11px] font-medium transition hover:bg-white/12 whitespace-nowrap"
        >
          {backendOnline ? (
            <Wifi size={12} className={ffmpegAvailable ? "text-emerald-300" : "text-amber-300"} />
          ) : (
            <WifiOff size={12} className="text-rose-300" />
          )}
          <span className="hidden text-white/80 sm:inline">
            {backendOnline ? "Rust OK" : "Sin conexión"}
          </span>
        </button>

        <button
          type="button"
          onClick={cycleWallpaper}
          title="Cambiar fondo de pantalla"
          aria-label="Cambiar fondo de pantalla"
          className="flex h-6 w-7 sm:w-6 items-center justify-center rounded text-white/80 transition hover:bg-white/12 hover:text-white"
        >
          <Palette size={12.5} />
        </button>

        <button
          type="button"
          onClick={onOpenSpotlight}
          title="Buscar en DORY (Ctrl+K)"
          aria-label="Buscar en DORY"
          className="flex h-6 w-7 sm:w-auto items-center justify-center gap-1 rounded px-1.5 text-white/85 transition hover:bg-white/12 hover:text-white"
        >
          <Search size={12.5} />
        </button>

        <span className="tabular whitespace-nowrap px-1 sm:px-1.5 text-[11.5px] font-medium text-white/95">
          <span className="hidden sm:inline">{dateLabel} </span>
          {timeLabel}
        </span>
      </div>
    </header>
  );
}
