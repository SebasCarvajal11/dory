import { useId } from "react";
import { LayoutGroup, motion } from "motion/react";
import { SPRING_DETENT } from "../../lib/motion";

export interface SegmentOption<T extends string | number> {
  value: T;
  label: string;
}

interface SegmentedControlProps<T extends string | number> {
  options: SegmentOption<T>[];
  value: T;
  onChange: (next: T) => void;
  ariaLabel?: string;
}

export function SegmentedControl<T extends string | number>({
  options,
  value,
  onChange,
  ariaLabel = "Selector de opciones",
}: SegmentedControlProps<T>) {
  const groupId = useId();

  return (
    <LayoutGroup id={groupId}>
      <div
        role="radiogroup"
        aria-label={ariaLabel}
        className="inline-flex flex-wrap items-center p-[2px] rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-subtle)] gap-[2px] max-w-full"
      >
        {options.map((opt) => {
          const active = opt.value === value;
          return (
            <button
              key={String(opt.value)}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => onChange(opt.value)}
              className={`relative px-3 py-[4px] rounded-[6px] text-[12px] font-medium transition-colors cursor-pointer ${
                active
                  ? "text-[var(--text-pill-active)]"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              {active && (
                <motion.span
                  layoutId={`seg-pill-${groupId}`}
                  transition={SPRING_DETENT}
                  aria-hidden="true"
                  className="absolute inset-0 rounded-[6px] bg-[var(--bg-pill-active)] shadow-[0_1px_2px_rgba(0,0,0,0.16)]"
                />
              )}
              <span className="relative z-10">{opt.label}</span>
            </button>
          );
        })}
      </div>
    </LayoutGroup>
  );
}
