import { DoryMark } from "../desktop/DoryMark";

export function AuraMark() {
  return (
    <div className="flex items-center gap-2 min-w-0 select-none">
      <DoryMark size={22} />
      <div className="min-w-0 flex items-baseline gap-1.5">
        <span className="text-[13px] font-bold tracking-[0.03em] text-[var(--studio-text)]">
          DORY
        </span>
        <span className="hidden sm:inline font-mono text-[10.5px] font-medium tracking-[0.04em] text-[var(--studio-text-muted)]">
          STUDIO
        </span>
      </div>
    </div>
  );
}
