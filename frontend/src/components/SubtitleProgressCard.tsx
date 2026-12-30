import { Check } from "lucide-react";
import type { SubtitleProgressPayload } from "../lib/api";
import { ProgressBar } from "./ui/ProgressBar";

const STAGES: { id: "extract" | "vocal_sep" | "asr" | "done"; label: string }[] = [
  { id: "extract", label: "Audio" },
  { id: "vocal_sep", label: "Voz" },
  { id: "asr", label: "IA" },
  { id: "done", label: "Listo" },
];

function stageRank(stage: string | undefined): number {
  switch (stage) {
    case "extract":
    case "loading":
      return 0;
    case "vocal_sep":
    case "vad":
      return 1;
    case "asr":
      return 2;
    case "done":
      return 3;
    default:
      return 0;
  }
}

export function formatDurationShort(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}m ${String(rem).padStart(2, "0")}s`;
}

interface SubtitleProgressCardProps {
  progress: SubtitleProgressPayload | null;
  elapsedSec: number;
  compact?: boolean;
  onCancel?: () => void;
}

export function SubtitleProgressCard({
  progress,
  elapsedSec,
  compact = false,
  onCancel,
}: SubtitleProgressCardProps) {
  const pct = Math.max(0, Math.min(100, Math.round(progress?.percent ?? 0)));
  const rank = stageRank(progress?.stage);
  const label = progress?.label || "Preparando subtítulos…";
  const detailParts: string[] = [];

  if (progress && progress.clipCount > 1) {
    detailParts.push(`Clip ${progress.clipIndex}/${progress.clipCount}`);
  }
  if (progress?.detail) {
    detailParts.push(progress.detail);
  }
  if (progress && typeof progress.cuesFound === "number" && progress.cuesFound > 0 && progress.stage !== "done") {
    detailParts.push(`${progress.cuesFound} subtítulo${progress.cuesFound === 1 ? "" : "s"}`);
  }

  const timeParts: string[] = [`${formatDurationShort(elapsedSec)} transcurridos`];
  if (progress && typeof progress.etaSeconds === "number" && progress.etaSeconds > 0 && pct < 100) {
    timeParts.push(`~${formatDurationShort(progress.etaSeconds)} rest.`);
  }

  return (
    <div
      className={
        compact
          ? "flex flex-col gap-2 p-2.5 rounded-[8px] border border-[var(--accent-border)]/60 bg-[var(--accent-soft)]/35"
          : "flex flex-col gap-1.5 w-full min-w-0"
      }
    >
      <div className="flex items-center justify-between gap-2 min-w-0">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className="w-2 h-2 rounded-full bg-[var(--accent)] animate-pulse shrink-0"
            aria-hidden="true"
          />
          <span className="text-[11.5px] font-semibold text-[var(--studio-text)] truncate">
            {label}
          </span>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <span className="font-mono text-[11.5px] font-bold tabular text-[var(--accent-text)]">
            {pct}%
          </span>
          {onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className="px-2.5 py-0.5 rounded-[5px] border border-[var(--danger)]/45 bg-[var(--danger-soft)] hover:brightness-110 text-[11px] font-medium text-[var(--danger)] cursor-pointer"
            >
              Cancelar
            </button>
          )}
        </div>
      </div>

      <ProgressBar label="Progreso de subtítulos" percent={pct} color="var(--accent)" height={compact ? 5 : 4} />

      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <div className="flex items-center gap-1" aria-label="Fases de transcripción">
          {STAGES.map((st, idx) => {
            const done = rank > idx || (st.id === "done" && pct >= 100);
            const active = rank === idx && pct < 100;
            return (
              <span
                key={st.id}
                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[4px] text-[10px] font-medium leading-none transition-colors ${
                  done
                    ? "bg-[#34d399]/15 text-[#34d399]"
                    : active
                      ? "bg-[var(--accent)]/20 text-[var(--accent-text)] ring-1 ring-[var(--accent-border)]/70"
                      : "bg-white/5 text-[var(--studio-text-muted)]"
                }`}
              >
                {done ? (
                  <Check className="w-2.5 h-2.5 shrink-0" />
                ) : (
                  <span className="opacity-70">{idx + 1}</span>
                )}
                {st.label}
              </span>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10.5px] text-[var(--studio-text-secondary)] min-w-0">
          {detailParts.length > 0 && (
            <span className="truncate font-medium">{detailParts.join(" · ")}</span>
          )}
          <span className="font-mono text-[10px] text-[var(--studio-text-muted)] whitespace-nowrap">
            {timeParts.join(" · ")}
          </span>
        </div>
      </div>
    </div>
  );
}
