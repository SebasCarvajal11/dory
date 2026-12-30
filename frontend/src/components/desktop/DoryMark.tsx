export function DoryMark({
  size = 18,
  className = "",
  framed = true,
}: {
  size?: number;
  className?: string;
  framed?: boolean;
}) {
  const iconSize = framed ? Math.round(size * 0.68) : size;
  const svg = (
    <svg
      width={iconSize}
      height={iconSize}
      viewBox="0 0 24 24"
      fill="none"
      className={framed ? "text-white" : className}
      aria-hidden="true"
    >
      <path
        d="M4.2 13.4C6.6 9.6 10.6 7.7 15.8 8.3C17.2 8.5 18.5 9.2 19.4 10.2C18.2 11 17.5 11.9 17.5 11.9C17.5 11.9 18.2 12.8 19.4 13.6C18.5 14.6 17.2 15.3 15.8 15.5C10.6 16.1 6.6 14.2 4.2 13.4Z"
        fill="currentColor"
      />
      <circle cx="9.8" cy="11.4" r="1.25" fill="var(--studio-recess)" />
    </svg>
  );

  if (!framed) return svg;

  return (
    <span
      aria-hidden="true"
      style={{ width: size, height: size }}
      className={`inline-flex shrink-0 items-center justify-center rounded-[7px] bg-[var(--accent)] shadow-[inset_0_1px_0_rgba(255,255,255,0.28),0_1px_2px_rgba(0,0,0,0.4)] ${className}`}
    >
      {svg}
    </span>
  );
}
