interface TelemetrySparklineProps {
  samples: number[];
  color?: string;
  height?: number;
}

export function TelemetrySparkline({
  samples,
  color = "var(--accent)",
  height = 24,
}: TelemetrySparklineProps) {
  if (samples.length < 2) return null;
  const width = 120;
  const padY = 3;
  const stepX = width / Math.max(1, samples.length - 1);

  const pts = samples.map((val, idx) => {
    const clamped = Math.max(0, Math.min(100, Number.isFinite(val) ? val : 0));
    const x = idx * stepX;
    const y = height - padY - (clamped / 100) * (height - padY * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });

  const last = pts[pts.length - 1].split(",");

  return (
    <svg
      aria-hidden="true"
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      className="w-full overflow-visible"
      style={{ height }}
    >
      <polyline
        fill="none"
        stroke={color}
        strokeWidth="1.35"
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
        points={pts.join(" ")}
        opacity="0.82"
      />
      <circle cx={last[0]} cy={last[1]} r="2" fill={color} />
    </svg>
  );
}
