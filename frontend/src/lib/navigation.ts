import {
  AppWindow,
  Film,
  Laptop,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Video,
} from "lucide-react";
import type { RouteId } from "../types/system";

export interface HubSubTab {
  route: RouteId;
  label: string;
}

export interface NavHub {
  id: string;
  label: string;
  section: "Espacio" | "Creación" | "Sistema";
  shortcut: string;
  icon: typeof Laptop;
  defaultRoute: RouteId;
  tabs?: HubSubTab[];
}

export const NAV_HUBS: NavHub[] = [
  {
    id: "overview",
    label: "Resumen",
    section: "Espacio",
    shortcut: "1",
    icon: Laptop,
    defaultRoute: "overview",
  },
  {
    id: "storage-clean",
    label: "Limpieza y Disco",
    section: "Espacio",
    shortcut: "2",
    icon: Sparkles,
    defaultRoute: "cleaner",
    tabs: [
      { route: "cleaner", label: "Limpieza" },
      { route: "storage", label: "Almacenamiento" },
      { route: "maintenance", label: "Mantenimiento" },
    ],
  },
  {
    id: "apps-hub",
    label: "Aplicaciones",
    section: "Espacio",
    shortcut: "3",
    icon: AppWindow,
    defaultRoute: "apps",
    tabs: [
      { route: "apps", label: "Programas" },
      { route: "updates", label: "Actualizaciones" },
      { route: "startup", label: "Inicio y Procesos" },
    ],
  },
  {
    id: "recorder",
    label: "Grabador",
    section: "Creación",
    shortcut: "4",
    icon: Video,
    defaultRoute: "recorder",
  },
  {
    id: "studio",
    label: "Aura Studio",
    section: "Creación",
    shortcut: "5",
    icon: Film,
    defaultRoute: "editor",
  },
  {
    id: "system-hub",
    label: "Sistema",
    section: "Sistema",
    shortcut: "6",
    icon: SlidersHorizontal,
    defaultRoute: "tweaks",
    tabs: [
      { route: "tweaks", label: "Visual" },
      { route: "privacy", label: "Privacidad" },
      { route: "audio", label: "Audio" },
      { route: "network", label: "Red y Energía" },
    ],
  },
  {
    id: "settings",
    label: "Ajustes",
    section: "Sistema",
    shortcut: "7",
    icon: Settings,
    defaultRoute: "settings",
  },
];

export const HUB_SECTIONS: NavHub["section"][] = ["Espacio", "Creación", "Sistema"];

export function getHubForRoute(route: RouteId): NavHub {
  return (
    NAV_HUBS.find(
      (h) => h.defaultRoute === route || h.tabs?.some((t) => t.route === route)
    ) ?? NAV_HUBS[0]
  );
}

/** Lightweight fuzzy subsequence scorer: returns -1 on no match, higher is better. */
export function scoreFuzzy(query: string, text: string): number {
  const q = query.trim().toLowerCase();
  if (!q) return 1;
  const hay = text.toLowerCase();
  const idx = hay.indexOf(q);
  if (idx !== -1) return 100 - idx;

  let qi = 0;
  let score = 0;
  let consecutive = 0;
  for (let i = 0; i < hay.length && qi < q.length; i++) {
    if (hay[i] === q[qi]) {
      qi++;
      consecutive++;
      score += 4 + consecutive * 2;
    } else {
      consecutive = 0;
    }
  }
  return qi === q.length ? score : -1;
}
