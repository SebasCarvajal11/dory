import { useEffect, useState } from "react";

export type ViewportMode = "mobile" | "tablet" | "desktop";

function getMode(): ViewportMode {
  if (typeof window === "undefined") return "desktop";
  const w = window.innerWidth;
  if (w < 768) return "mobile";
  if (w < 1024) return "tablet";
  return "desktop";
}

export function useViewportMode() {
  const [mode, setMode] = useState<ViewportMode>(getMode);

  useEffect(() => {
    const mqMobile = window.matchMedia("(max-width: 767px)");
    const mqTablet = window.matchMedia("(min-width: 768px) and (max-width: 1023px)");
    const update = () => setMode(getMode());
    mqMobile.addEventListener("change", update);
    mqTablet.addEventListener("change", update);
    window.addEventListener("resize", update);
    return () => {
      mqMobile.removeEventListener("change", update);
      mqTablet.removeEventListener("change", update);
      window.removeEventListener("resize", update);
    };
  }, []);

  return {
    mode,
    isMobile: mode === "mobile",
    isTablet: mode === "tablet",
    isDesktop: mode === "desktop",
  };
}
