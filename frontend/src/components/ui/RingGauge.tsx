interface RingGaugeProps {
  percent: number;
  size?: number;
  stroke?: number;
  color: string;
  label?: string;
  sublabel?: string;
}

export function RingGauge({
  percent,
  size = 84,
  stroke = 5,
  color,
  label,
  sublabel,
}: RingGaugeProps) {
  const clamped = Math.max(0, Math.min(100, percent));
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference - (clamped / 100) * circumference;

  return (
    <div
      className="relative inline-flex items-center justify-center shrink-0"
      style={{ width: size, height: size }}
    >
      <svg width={size} height={size} className="-rotate-90">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="var(--bg-subtle-strong)"
          strokeWidth={stroke}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="butt"
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          style={{
            transition: "stroke-dashoffset 520ms cubic-bezier(0.22, 1, 0.36, 1)",
          }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center leading-none">
        <span className="text-[18px] font-medium tracking-[-0.04em] text-[var(--text-primary)] tabular">
          {label ?? `${Math.round(clamped)}%`}
        </span>
        {sublabel && (
          <span className="font-mono text-[11px] uppercase tracking-[0.05em] font-medium text-[var(--text-tertiary)] mt-1">
            {sublabel}
          </span>
        )}
      </div>
    </div>
  );
}
