import { useId, useState } from "react";

interface PrecisionSliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  defaultValue?: number;
  unit?: string;
  formatValue?: (val: number) => string;
  parseInput?: (raw: string) => number | null;
  onChange: (next: number) => void;
  onReset?: () => void;
  disabled?: boolean;
}

export function PrecisionSlider({
  label,
  value,
  min,
  max,
  step = 1,
  defaultValue,
  unit = "",
  formatValue,
  parseInput,
  onChange,
  onReset,
  disabled = false,
}: PrecisionSliderProps) {
  const id = useId();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const range = Math.max(0.0001, max - min);
  const pct = Math.max(0, Math.min(100, ((value - min) / range) * 100));
  const defaultPct =
    defaultValue !== undefined ? Math.max(0, Math.min(100, ((defaultValue - min) / range) * 100)) : null;
  const isModified = defaultValue !== undefined && Math.abs(value - defaultValue) > step * 0.4;
  const display = formatValue ? formatValue(value) : `${Number(value.toFixed(2))}${unit}`;

  const handleReset = () => {
    if (disabled) return;
    if (onReset) onReset();
    else if (defaultValue !== undefined) onChange(defaultValue);
  };

  const commitDraft = () => {
    setEditing(false);
    const trimmed = draft.trim();
    if (!trimmed) return;
    const cleaned = trimmed.replace(/[^0-9.-]/g, "");
    if (!cleaned || cleaned === "-" || cleaned === ".") return;
    const parsed = parseInput ? parseInput(trimmed) : Number(cleaned);
    if (parsed !== null && Number.isFinite(parsed)) {
      const clamped = Math.max(min, Math.min(max, parsed));
      onChange(Number(clamped.toFixed(4)));
    }
  };

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between gap-2 min-h-[24px]">
        <div className="flex items-center gap-0.5 min-w-0">
          <label
            htmlFor={id}
            onDoubleClick={handleReset}
            title={defaultValue !== undefined ? "Doble clic para restablecer" : undefined}
            className="text-[11.5px] font-medium text-[var(--studio-text-secondary)] select-none cursor-default truncate"
          >
            {label}
          </label>
          {isModified && (
            <button
              type="button"
              onClick={handleReset}
              aria-label={`Restablecer ${label}`}
              title="Restablecer valor"
              className="w-6 h-6 -my-1 rounded-[5px] flex items-center justify-center shrink-0 cursor-pointer hover:bg-[var(--studio-hover)] transition-colors"
            >
              <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)]" />
            </button>
          )}
        </div>
        {editing ? (
          <input
            type="text"
            autoFocus
            aria-label={`Valor numérico de ${label}`}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commitDraft}
            onKeyDown={(e) => {
              if (e.key === "Enter") commitDraft();
              if (e.key === "Escape") setEditing(false);
            }}
            className="w-[72px] min-h-[28px] sm:w-[62px] sm:h-6 sm:min-h-0 px-1.5 rounded-[4px] bg-[var(--studio-bg)] border border-[var(--accent)] font-mono tabular text-[11px] text-right text-[var(--studio-text)] outline-none"
          />
        ) : (
          <button
            type="button"
            disabled={disabled}
            onClick={() => {
              const numericText = display.replace(/[^0-9.-]/g, "");
              setDraft(numericText || String(Number(value.toFixed(2))));
              setEditing(true);
            }}
            title="Clic para escribir valor exacto"
            className="min-h-[24px] min-w-[34px] font-mono tabular text-[11px] text-[var(--studio-text-muted)] hover:text-[var(--studio-text)] px-1.5 rounded-[5px] hover:bg-[var(--studio-hover)] transition-colors cursor-text shrink-0 text-right"
          >
            {display}
          </button>
        )}
      </div>
      <div className="slider-hit-row relative h-6 flex items-center touch-none">
        <div className="w-full h-[3px] rounded-full bg-[var(--studio-track)] relative overflow-hidden">
          <div
            className="h-full rounded-full bg-[var(--accent)]"
            style={{ width: `${pct}%` }}
          />
        </div>
        {defaultPct !== null && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-[2px] h-[7px] rounded-full bg-[var(--studio-text-muted)]/60"
            style={{ left: `${defaultPct}%` }}
          />
        )}
        <span
          aria-hidden="true"
          className="slider-thumb pointer-events-none absolute top-1/2 -translate-y-1/2 -translate-x-1/2 rounded-full bg-[var(--studio-text)] border border-black/45 shadow-[0_1px_3px_rgba(0,0,0,0.45)]"
          style={{ left: `${pct}%` }}
        />
        <input
          id={id}
          name={`slider-${id}`}
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(Number(e.target.value))}
          onDoubleClick={handleReset}
          className="absolute inset-0 w-full h-full opacity-0 cursor-pointer disabled:cursor-not-allowed"
        />
      </div>
    </div>
  );
}
