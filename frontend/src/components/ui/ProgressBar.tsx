import type { StorageSegment } from "../../types/system";
import { formatBytes } from "../../lib/format";

interface ProgressBarProps {
  percent: number;
  color?: string;
  height?: number;
  label?: string;
}

export function ProgressBar({
  percent,
  color = "var(--accent)",
  height = 6,
  label = "Progreso",
}: ProgressBarProps) {
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={clamped}
      className="w-full rounded-full overflow-hidden bg-[var(--bg-subtle)]"
      style={{ height }}
    >
      <div
        className="h-full rounded-full transition-[width] duration-400 ease-[var(--ease-out)]"
        style={{ width: `${clamped}%`, background: color }}
      />
    </div>
  );
}

interface SegmentedStorageBarProps {
  segments: StorageSegment[];
  totalSpace: number;
  usedSpace: number;
}

export function SegmentedStorageBar({
  segments,
  totalSpace,
  usedSpace,
}: SegmentedStorageBarProps) {
  const safeTotal = Math.max(totalSpace, 1);
  const measured = segments.reduce((sum, s) => sum + s.sizeBytes, 0);
  const systemOther = Math.max(0, usedSpace - measured);
  const items = [
    ...segments.filter((s) => s.sizeBytes > 0),
    ...(systemOther > 0
      ? [{ id: "system-other", label: "Sistema y otros", color: "#6E7482", sizeBytes: systemOther, path: "" }]
      : []),
  ];

  return (
    <div className="flex flex-col gap-3">
      <div
        role="img"
        aria-label={`Uso de almacenamiento: ${formatBytes(usedSpace)} de ${formatBytes(totalSpace)}`}
        className="h-[16px] w-full rounded-[6px] overflow-hidden bg-[var(--bg-subtle)] flex gap-[1.5px] p-[1.5px]"
      >
        {items.map((seg) => {
          const pct = Math.max(1.2, (seg.sizeBytes / safeTotal) * 100);
          return (
            <div
              key={seg.id}
              title={`${seg.label}: ${formatBytes(seg.sizeBytes)}`}
              className="h-full first:rounded-l-[4px] last:rounded-r-[4px] transition-[width] duration-300"
              style={{ width: `${pct}%`, background: seg.color }}
            />
          );
        })}
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-2">
        {items.map((seg) => (
          <div key={seg.id} className="flex items-center gap-1.5 text-[12px]">
            <span
              className="w-2.5 h-2.5 rounded-[3px] shrink-0"
              style={{ background: seg.color }}
            />
            <span className="text-[var(--text-secondary)]">{seg.label}</span>
            <span className="text-[var(--text-primary)] font-mono font-medium tabular">
              {formatBytes(seg.sizeBytes)}
            </span>
          </div>
        ))}
        <div className="flex items-center gap-1.5 text-[12px]">
          <span className="w-2.5 h-2.5 rounded-[3px] shrink-0 bg-[var(--bg-subtle-strong)]" />
          <span className="text-[var(--text-secondary)]">Disponible</span>
          <span className="text-[var(--text-primary)] font-mono font-medium tabular">
            {formatBytes(Math.max(0, totalSpace - usedSpace))}
          </span>
        </div>
      </div>
    </div>
  );
}
