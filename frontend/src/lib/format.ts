export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const val = bytes / Math.pow(1024, idx);
  return `${val >= 100 || idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}

export function formatUptime(seconds: number): string {
  if (!seconds || seconds < 0) return "0 min";
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h ${mins}m`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins} min`;
}

export function formatPercent(part: number, total: number): number {
  if (!total || total <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round((part / total) * 100)));
}

export function formatDateShort(unixSec: number): string {
  if (!unixSec) return "—";
  return new Date(unixSec * 1000).toLocaleDateString("es-ES", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

export const DEFAULT_ACCENT = "#2563EB";

export const ACCENT_PRESETS = [
  { id: "cobalt", label: "Cobalto Señal", hex: "#2563EB" },
  { id: "vermilion", label: "Bermellón Precisión", hex: "#DC3826" },
  { id: "emerald", label: "Esmeralda Óptico", hex: "#0F7B58" },
  { id: "graphite", label: "Grafito Obsidiana", hex: "#464C59" },
] as const;
