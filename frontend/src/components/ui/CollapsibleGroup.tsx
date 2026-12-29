import { useId, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";

interface CollapsibleGroupProps {
  title: string;
  summary?: string;
  badge?: string;
  defaultOpen?: boolean;
  children: ReactNode;
}

export function CollapsibleGroup({
  title,
  summary,
  badge,
  defaultOpen = false,
  children,
}: CollapsibleGroupProps) {
  const [open, setOpen] = useState(defaultOpen);
  const contentId = useId();

  return (
    <section className="aura-card overflow-hidden">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={contentId}
        onClick={() => setOpen((v) => !v)}
        className="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-[var(--bg-surface-hover)] transition-colors cursor-pointer"
      >
        <div className="min-w-0 flex items-center gap-2.5 flex-wrap">
          <span className="text-[13px] font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
            {title}
          </span>
          {badge && (
            <span className="font-mono text-[11px] px-2 py-[1px] rounded-full bg-[var(--bg-subtle)] text-[var(--text-secondary)]">
              {badge}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2.5 shrink-0">
          {!open && summary && (
            <span className="hidden sm:inline font-mono text-[11.5px] text-[var(--text-tertiary)] truncate max-w-[260px]">
              {summary}
            </span>
          )}
          <ChevronDown
            className={`w-4 h-4 text-[var(--text-secondary)] transition-transform duration-200 ease-[var(--ease-out)] ${
              open ? "rotate-180" : ""
            }`}
          />
        </div>
      </button>
      <div
        id={contentId}
        className="grid transition-[grid-template-rows] duration-220 ease-[var(--ease-out)]"
        style={{ gridTemplateRows: open ? "1fr" : "0fr" }}
      >
        <div className="overflow-hidden">
          <div className="border-t border-[var(--border-subtle)] aura-grouped">
            {children}
          </div>
        </div>
      </div>
    </section>
  );
}
