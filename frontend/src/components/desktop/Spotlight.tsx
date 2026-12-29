import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ArrowRight, Palette, Search } from "lucide-react";
import { DORY_APPS, DORY_WALLPAPERS, type DoryAppId, type WallpaperId } from "./apps";
import { AppIcon } from "./AppIcon";

interface SpotlightProps {
  open: boolean;
  onClose: () => void;
  onLaunchApp: (id: DoryAppId) => void;
  onChangeWallpaper: (id: WallpaperId) => void;
}

export function Spotlight({
  open,
  onClose,
  onLaunchApp,
  onChangeWallpaper,
}: SpotlightProps) {
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQuery("");
      setTimeout(() => inputRef.current?.focus(), 30);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const filteredApps = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return DORY_APPS;
    return DORY_APPS.filter(
      (a) =>
        a.name.toLowerCase().includes(q) ||
        a.tagline.toLowerCase().includes(q) ||
        a.shortName.toLowerCase().includes(q)
    );
  }, [query]);

  const filteredWalls = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return DORY_WALLPAPERS.filter(
      (w) =>
        w.label.toLowerCase().includes(q) ||
        "fondo".includes(q) ||
        "wallpaper".includes(q)
    );
  }, [query]);

  return (
    <AnimatePresence>
      {open && (
        <div
          className="fixed inset-0 z-[1000] flex items-start justify-center bg-black/35 px-3 pt-[8vh] sm:pt-[16vh] backdrop-blur-[4px]"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: -12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: -10 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="dory-window w-full max-w-[540px] overflow-hidden rounded-2xl"
          >
            <div className="flex items-center gap-3 border-b border-white/10 px-4 py-3.5">
              <Search size={18} className="shrink-0 text-white/55" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && filteredApps[0]) {
                    onLaunchApp(filteredApps[0].id);
                    onClose();
                  }
                }}
                placeholder="Buscar aplicaciones o herramientas en DORY…"
                className="w-full min-w-0 bg-transparent text-[16px] sm:text-[15px] text-white outline-none placeholder:text-white/45"
              />
              <kbd className="hidden sm:inline rounded border border-white/15 bg-white/8 px-1.5 py-0.5 font-mono text-[10px] text-white/60">
                ESC
              </kbd>
            </div>

            <div className="aura-scroll max-h-[60dvh] sm:max-h-[360px] overflow-y-auto p-2">
              {filteredApps.length > 0 && (
                <div className="space-y-0.5">
                  {filteredApps.map((app) => (
                    <button
                      key={app.id}
                      type="button"
                      onClick={() => {
                        onLaunchApp(app.id);
                        onClose();
                      }}
                      className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left transition hover:bg-white/10"
                    >
                      <AppIcon appId={app.id} size={34} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="text-[13.5px] font-semibold text-white">
                            {app.name}
                          </span>
                          <span
                            className={`rounded-full px-1.5 py-0.5 text-[10px] font-medium ${
                              app.status === "ready"
                                ? "bg-emerald-500/20 text-emerald-300"
                                : "bg-white/10 text-white/60"
                            }`}
                          >
                            {app.status === "ready" ? "Activa" : "Próximamente"}
                          </span>
                        </div>
                        <p className="truncate text-[12px] text-white/55">{app.tagline}</p>
                      </div>
                      <ArrowRight size={14} className="text-white/35" />
                    </button>
                  ))}
                </div>
              )}

              {filteredWalls.length > 0 && (
                <div className="mt-2 border-t border-white/10 pt-2">
                  {filteredWalls.map((w) => (
                    <button
                      key={w.id}
                      type="button"
                      onClick={() => {
                        onChangeWallpaper(w.id);
                        onClose();
                      }}
                      className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left transition hover:bg-white/10"
                    >
                      <span
                        className="flex h-8 w-8 items-center justify-center rounded-lg ring-1 ring-white/20"
                        style={{ background: w.swatch }}
                      >
                        <Palette size={14} className="text-white" />
                      </span>
                      <span className="text-[13px] text-white/90">
                        Cambiar fondo a <strong>{w.label}</strong>
                      </span>
                    </button>
                  ))}
                </div>
              )}

              {filteredApps.length === 0 && filteredWalls.length === 0 && (
                <p className="py-10 text-center text-[13px] text-white/50">
                  No se encontraron resultados para “{query}”.
                </p>
              )}
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
