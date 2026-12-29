interface AuraMarkProps {
  variant?: "app" | "studio";
  subtitle?: string;
  compact?: boolean;
}

export function AuraMark({ variant = "app", subtitle, compact = false }: AuraMarkProps) {
  const isStudio = variant === "studio";
  return (
    <div className="flex items-center gap-2.5 min-w-0 select-none">
      <span
        aria-hidden="true"
        className={`relative w-[24px] h-[24px] rounded-[7px] flex items-center justify-center shrink-0 border ${
          isStudio
            ? "bg-[var(--studio-elevated)] border-[var(--studio-border-strong)]"
            : "bg-[var(--text-primary)] border-transparent"
        }`}
      >
        <svg viewBox="0 0 20 20" className="w-[14px] h-[14px]" fill="none">
          <circle
            cx="10"
            cy="10"
            r="6.25"
            stroke={isStudio ? "var(--studio-text)" : "var(--bg-surface)"}
            strokeWidth="1.65"
          />
          <circle
            cx="10"
            cy="10"
            r="2.1"
            fill={isStudio ? "var(--accent)" : "var(--accent)"}
          />
        </svg>
      </span>
      {!compact && (
        <div className="min-w-0 flex items-baseline gap-1.5">
          <span
            className={`text-[13px] font-semibold tracking-[0.06em] uppercase ${
              isStudio ? "text-[var(--studio-text)]" : "text-[var(--text-primary)]"
            }`}
          >
            DORY
          </span>
          {isStudio && (
            <span className="font-mono text-[11px] font-medium tracking-[0.04em] text-[var(--studio-text-muted)]">
              · STUDIO
            </span>
          )}
          {!isStudio && subtitle && (
            <span className="font-mono text-[11px] font-medium text-[var(--text-tertiary)] truncate">
              {subtitle}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
