export type WallpaperId = "ocean" | "forest" | "sunset" | "graphite";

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
