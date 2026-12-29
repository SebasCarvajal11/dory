import type { ReactNode } from "react";

interface GroupedSectionProps {
  title?: string;
  footer?: string;
  right?: ReactNode;
  children: ReactNode;
  className?: string;
}

export function GroupedSection({
  title,
  footer,
  right,
  children,
  className = "",
}: GroupedSectionProps) {
  return (
    <section className={`flex flex-col gap-2 ${className}`}>
      {(title || right) && (
        <div className="flex items-center justify-between px-0.5">
          {title ? (
            <h2 className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-tertiary)]">
              {title}
            </h2>
          ) : (
            <span />
          )}
          {right}
        </div>
      )}
      <div className="aura-card aura-grouped overflow-hidden">{children}</div>
      {footer && (
        <p className="px-0.5 text-[11.5px] leading-relaxed text-[var(--text-tertiary)]">
          {footer}
        </p>
      )}
    </section>
  );
}
