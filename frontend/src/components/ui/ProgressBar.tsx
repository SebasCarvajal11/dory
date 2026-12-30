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
