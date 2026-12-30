import { useState } from "react";
import { motion } from "motion/react";
import { Search } from "lucide-react";
import { DORY_APPS, type DoryAppId } from "./apps";
import { AppIcon } from "./AppIcon";

interface DockProps {
  openAppIds: DoryAppId[];
  activeAppId: DoryAppId | null;
  hiddenWhenMaximized?: boolean;
  onLaunchApp: (id: DoryAppId) => void;
  onOpenSpotlight: () => void;
}

export function Dock({
  openAppIds,
  activeAppId,
  hiddenWhenMaximized = false,
  onLaunchApp,
  onOpenSpotlight,
}: DockProps) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [dockRevealed, setDockRevealed] = useState(false);

  const mainApps = DORY_APPS.filter((a) => a.id !== "system");
  const systemApp = DORY_APPS.find((a) => a.id === "system")!;

  const getScale = (idx: number) => {
    if (hoverIdx === null) return 1;
    const dist = Math.abs(idx - hoverIdx);
    if (dist === 0) return 1.24;
    if (dist === 1) return 1.11;
    return 1;
  };

  const shouldTuck = hiddenWhenMaximized && !dockRevealed;

  return (
    <>
      {hiddenWhenMaximized && (
        <div
          className="fixed inset-x-0 bottom-0 z-[840] flex h-5 items-end justify-center pb-1"
          onMouseEnter={() => setDockRevealed(true)}
        >
          <button
            type="button"
            onClick={() => setDockRevealed((v) => !v)}
            aria-label={dockRevealed ? "Ocultar Dock" : "Mostrar Dock"}
            className="pointer-events-auto flex h-3.5 w-24 items-center justify-center rounded-full bg-white/15 backdrop-blur-sm transition hover:bg-white/28 md:bg-transparent md:hover:bg-white/15"
          >
            <span className="h-1 w-12 rounded-full bg-white/60 shadow-sm" />
          </button>
        </div>
      )}
      {hiddenWhenMaximized && dockRevealed && (
        <button
          type="button"
          aria-label="Cerrar Dock"
          onClick={() => setDockRevealed(false)}
          className="fixed inset-0 z-[845] cursor-default bg-transparent [@media(hover:hover)]:hidden"
        />
      )}
      <div
        className={`pointer-events-none fixed inset-x-0 bottom-2.5 z-[850] flex justify-center transition-transform duration-300 ease-out ${
          shouldTuck ? "translate-y-[calc(100%+48px+env(safe-area-inset-bottom,0px))]" : "translate-y-0"
        }`}
        style={{
          paddingLeft: "max(8px, env(safe-area-inset-left, 0px))",
          paddingRight: "max(8px, env(safe-area-inset-right, 0px))",
        }}
        onMouseLeave={() => {
          setHoverIdx(null);
          if (hiddenWhenMaximized) setDockRevealed(false);
        }}
      >
        <nav
          className="dory-dock no-scrollbar pointer-events-auto flex max-w-full items-end gap-1.5 overflow-x-auto min-[640px]:[@media(hover:hover)]:overflow-visible rounded-[22px] px-2.5 pb-2 pt-2"
          style={{ marginBottom: "env(safe-area-inset-bottom, 0px)" }}
          aria-label="Dock de DORY"
        >
          {mainApps.map((app, idx) => {
            const isOpen = openAppIds.includes(app.id);
            const isActive = activeAppId === app.id;
            const scale = getScale(idx);
            return (
              <div
                key={app.id}
                className="group relative flex flex-col items-center"
                onMouseEnter={() => setHoverIdx(idx)}
              >
                <span className="hidden [@media(hover:hover)]:block pointer-events-none absolute -top-9 whitespace-nowrap rounded-lg border border-white/15 bg-[#101624]/92 px-2.5 py-1 text-[11px] font-medium text-white opacity-0 shadow-lg transition-opacity duration-150 group-hover:opacity-100">
                  {app.name}
                  {app.status === "soon" && (
                    <span className="ml-1.5 text-white/50">· Pronto</span>
                  )}
                </span>
                <motion.button
                  type="button"
                  onClick={() => {
                    if (hiddenWhenMaximized) setDockRevealed(false);
                    onLaunchApp(app.id);
                  }}
                  animate={{ scale, y: scale > 1 ? -(scale - 1) * 28 : 0 }}
                  transition={{ type: "spring", stiffness: 460, damping: 28 }}
                  className="relative rounded-2xl focus-visible:outline-sky-400"
                  aria-label={`Abrir ${app.name}`}
                >
                  <AppIcon appId={app.id} size={46} />
                </motion.button>
                <span
                  className={`mt-1 h-1 w-1 rounded-full transition-opacity ${
                    isOpen
                      ? isActive
                        ? "bg-white opacity-100"
                        : "bg-white/55 opacity-100"
                      : "opacity-0"
                  }`}
                />
              </div>
            );
          })}

          <div className="mx-1 mb-2.5 h-9 w-px bg-white/18" />

          <div
            className="group relative flex flex-col items-center"
            onMouseEnter={() => setHoverIdx(mainApps.length)}
          >
            <span className="hidden [@media(hover:hover)]:block pointer-events-none absolute -top-9 whitespace-nowrap rounded-lg border border-white/15 bg-[#101624]/92 px-2.5 py-1 text-[11px] font-medium text-white opacity-0 shadow-lg transition-opacity duration-150 group-hover:opacity-100">
              Buscar (Ctrl+K)
            </span>
            <motion.button
              type="button"
              onClick={() => {
                if (hiddenWhenMaximized) setDockRevealed(false);
                onOpenSpotlight();
              }}
              animate={{
                scale: getScale(mainApps.length),
                y: getScale(mainApps.length) > 1 ? -(getScale(mainApps.length) - 1) * 28 : 0,
              }}
              transition={{ type: "spring", stiffness: 460, damping: 28 }}
              className="flex h-[46px] w-[46px] items-center justify-center rounded-[12px] border border-white/20 bg-white/12 text-white shadow-lg backdrop-blur-md transition hover:bg-white/20"
              aria-label="Abrir Spotlight"
            >
              <Search size={20} strokeWidth={2} />
            </motion.button>
            <span className="mt-1 h-1 w-1 rounded-full opacity-0" />
          </div>

          <div
            className="group relative flex flex-col items-center"
            onMouseEnter={() => setHoverIdx(mainApps.length + 1)}
          >
            <span className="hidden [@media(hover:hover)]:block pointer-events-none absolute -top-9 whitespace-nowrap rounded-lg border border-white/15 bg-[#101624]/92 px-2.5 py-1 text-[11px] font-medium text-white opacity-0 shadow-lg transition-opacity duration-150 group-hover:opacity-100">
              {systemApp.name}
            </span>
            <motion.button
              type="button"
              onClick={() => {
                if (hiddenWhenMaximized) setDockRevealed(false);
                onLaunchApp("system");
              }}
              animate={{
                scale: getScale(mainApps.length + 1),
                y:
                  getScale(mainApps.length + 1) > 1
                    ? -(getScale(mainApps.length + 1) - 1) * 28
                    : 0,
              }}
              transition={{ type: "spring", stiffness: 460, damping: 28 }}
              className="relative rounded-2xl focus-visible:outline-sky-400"
              aria-label={`Abrir ${systemApp.name}`}
            >
              <AppIcon appId="system" size={46} />
            </motion.button>
            <span
              className={`mt-1 h-1 w-1 rounded-full transition-opacity ${
                openAppIds.includes("system")
                  ? activeAppId === "system"
                    ? "bg-white opacity-100"
                    : "bg-white/55 opacity-100"
                  : "opacity-0"
              }`}
            />
          </div>
        </nav>
      </div>
    </>
  );
}
