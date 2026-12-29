export type DoryAppId =
  | "studio"
  | "notes"
  | "pomodoro"
  | "flashcards"
  | "pdf"
  | "calculator"
  | "system";

export type WallpaperId = "ocean" | "forest" | "sunset" | "graphite";

export interface DoryAppMeta {
  id: DoryAppId;
  name: string;
  shortName: string;
  tagline: string;
  status: "ready" | "soon";
  defaultSize: { width: number; height: number };
  defaultMaximized?: boolean;
  hideInnerChrome?: boolean;
  showOnDesktop?: boolean;
}

export const DORY_WALLPAPERS: { id: WallpaperId; label: string; className: string; swatch: string }[] = [
  {
    id: "ocean",
    label: "Océano",
    className: "dory-wall-ocean",
    swatch: "linear-gradient(135deg, #0ea5e9, #1d4ed8)",
  },
  {
    id: "forest",
    label: "Bosque",
    className: "dory-wall-forest",
    swatch: "linear-gradient(135deg, #10b981, #0f766e)",
  },
  {
    id: "sunset",
    label: "Atardecer",
    className: "dory-wall-sunset",
    swatch: "linear-gradient(135deg, #fb923c, #e11d48)",
  },
  {
    id: "graphite",
    label: "Grafito",
    className: "dory-wall-graphite",
    swatch: "linear-gradient(135deg, #475569, #1e293b)",
  },
];

export const DORY_APPS: DoryAppMeta[] = [
  {
    id: "studio",
    name: "Dory Studio",
    shortName: "Studio",
    tagline: "Editor de video multipista con FFmpeg y Rust",
    status: "ready",
    defaultSize: { width: 1220, height: 740 },
    defaultMaximized: true,
    hideInnerChrome: true,
    showOnDesktop: true,
  },
  {
    id: "notes",
    name: "Notas",
    shortName: "Notas",
    tagline: "Apuntes Markdown organizados por materia",
    status: "soon",
    defaultSize: { width: 840, height: 540 },
    showOnDesktop: true,
  },
  {
    id: "pomodoro",
    name: "Pomodoro",
    shortName: "Pomodoro",
    tagline: "Bloques de estudio enfocados con métricas",
    status: "soon",
    defaultSize: { width: 520, height: 470 },
    showOnDesktop: true,
  },
  {
    id: "flashcards",
    name: "Flashcards",
    shortName: "Tarjetas",
    tagline: "Tarjetas de memoria con repetición espaciada",
    status: "soon",
    defaultSize: { width: 760, height: 520 },
    showOnDesktop: true,
  },
  {
    id: "pdf",
    name: "PDF & Apuntes",
    shortName: "PDF",
    tagline: "Lectura, subrayado y resúmenes rápidos",
    status: "soon",
    defaultSize: { width: 860, height: 560 },
    showOnDesktop: true,
  },
  {
    id: "calculator",
    name: "Calculadora",
    shortName: "Calc",
    tagline: "Cálculo científico, matrices y gráficas",
    status: "soon",
    defaultSize: { width: 420, height: 540 },
    showOnDesktop: false,
  },
  {
    id: "system",
    name: "Ajustes y Servidor",
    shortName: "Ajustes",
    tagline: "Estado del backend Rust, almacenamiento y fondo",
    status: "ready",
    defaultSize: { width: 820, height: 560 },
    showOnDesktop: false,
  },
];

export const DORY_APP_MAP: Record<DoryAppId, DoryAppMeta> = DORY_APPS.reduce(
  (acc, app) => {
    acc[app.id] = app;
    return acc;
  },
  {} as Record<DoryAppId, DoryAppMeta>
);
