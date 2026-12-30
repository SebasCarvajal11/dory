import { useId, useState } from "react";
import { Images, Music2, Sparkles, X } from "lucide-react";
import type { StudioTransition } from "../types/studio";
import type { SlideshowOptions } from "../lib/studioSlideshow";
import { Dialog } from "./ui/Dialog";
import { PrecisionSlider } from "./ui/PrecisionSlider";
import { Switch } from "./ui/Switch";

interface StudioSlideshowModalProps {
  open: boolean;
  photoCount: number;
  beatCount: number;
  onClose: () => void;
  onApply: (opts: Omit<SlideshowOptions, "beatMarkers" | "selectedIds">) => void;
}

const MOTION_MODES: { id: SlideshowOptions["motionMode"]; label: string }[] = [
  { id: "alternate", label: "Variado" },
  { id: "zoom-in", label: "Zoom +" },
  { id: "zoom-out", label: "Zoom −" },
  { id: "pan", label: "Paneo" },
  { id: "none", label: "Fijo" },
];

const TR_MODES: { id: StudioTransition; label: string }[] = [
  { id: "dissolve", label: "Disolver" },
  { id: "fade", label: "Negro" },
  { id: "slideleft", label: "Deslizar" },
  { id: "zoom", label: "Zoom" },
  { id: "none", label: "Ninguna" },
];

export function StudioSlideshowModal({
  open,
  photoCount,
  beatCount,
  onClose,
  onApply,
}: StudioSlideshowModalProps) {
  const titleId = useId();
  const [durationSec, setDurationSec] = useState(3);
  const [motionMode, setMotionMode] = useState<SlideshowOptions["motionMode"]>("alternate");
  const [transitionIn, setTransitionIn] = useState<StudioTransition>("dissolve");
  const [transitionDur, setTransitionDur] = useState(0.6);
  const [useBeats, setUseBeats] = useState(false);

  const canBeats = beatCount >= 2;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      labelledBy={titleId}
      panelClassName="w-full max-w-[432px] max-h-[90dvh] flex flex-col rounded-t-[18px] sm:rounded-[14px] border border-[var(--studio-border-strong)] bg-[var(--studio-panel)] text-[var(--studio-text)] shadow-[var(--shadow-float)] overflow-hidden"
    >
      <div className="px-4 sm:px-5 py-3.5 border-b border-[var(--studio-border)] flex items-center justify-between shrink-0">
        <div>
          <h2 id={titleId} className="text-[15px] font-semibold tracking-[-0.015em] flex items-center gap-2">
            <Images className="w-4 h-4 text-[var(--accent-text)]" /> Presentación de fotos
          </h2>
          <p className="text-[11.5px] text-[var(--studio-text-secondary)] mt-0.5">
            {photoCount > 0
              ? `Ordena y anima ${photoCount} foto(s) en un clic.`
              : "Importa al menos una imagen para crear la presentación."}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Cerrar presentación de fotos"
          className="w-7 h-7 rounded-[6px] flex items-center justify-center text-[var(--studio-text-secondary)] hover:text-[var(--studio-text)] hover:bg-[var(--studio-hover)] cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="p-4 sm:p-5 flex flex-col gap-4 overflow-y-auto studio-scroll">
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between text-[11.5px] text-[var(--studio-text-secondary)]">
            <span className="font-medium">Duración por foto</span>
            <div className="flex items-center gap-1">
              {[2, 3, 4, 5].map((sec) => (
                <button
                  key={sec}
                  type="button"
                  onClick={() => setDurationSec(sec)}
                  className={`px-2 py-0.5 rounded-[5px] text-[10.5px] font-mono border cursor-pointer ${
                    durationSec === sec
                      ? "bg-[var(--accent-soft)] border-[var(--accent)] text-white"
                      : "bg-[var(--studio-elevated)] border-[var(--studio-border)] text-[var(--studio-text-secondary)]"
                  }`}
                >
                  {sec}s
                </button>
              ))}
            </div>
          </div>
          <PrecisionSlider
            label="Ajuste fino"
            value={durationSec}
            min={1}
            max={10}
            step={0.5}
            defaultValue={3}
            formatValue={(v) => `${v.toFixed(1)} s`}
            onChange={setDurationSec}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="text-[11.5px] font-medium text-[var(--studio-text-secondary)]">
            Movimiento suave (Ken Burns)
          </span>
          <div className="grid grid-cols-3 sm:grid-cols-5 gap-1">
            {MOTION_MODES.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setMotionMode(m.id)}
                className={`h-8 sm:h-7 rounded-[6px] text-[11px] border cursor-pointer transition-colors ${
                  motionMode === m.id
                    ? "bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--studio-text)] font-medium"
                    : "bg-[var(--studio-elevated)] border-[var(--studio-border)] text-[var(--studio-text-secondary)] hover:bg-[var(--studio-hover)]"
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-2">
          <span className="text-[11.5px] font-medium text-[var(--studio-text-secondary)]">
            Transición entre fotos
          </span>
          <div className="grid grid-cols-3 sm:grid-cols-5 gap-1">
            {TR_MODES.map((tr) => (
              <button
                key={tr.id}
                type="button"
                onClick={() => setTransitionIn(tr.id)}
                className={`h-8 sm:h-7 rounded-[6px] text-[11px] border cursor-pointer transition-colors ${
                  transitionIn === tr.id
                    ? "bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--studio-text)] font-medium"
                    : "bg-[var(--studio-elevated)] border-[var(--studio-border)] text-[var(--studio-text-secondary)] hover:bg-[var(--studio-hover)]"
                }`}
              >
                {tr.label}
              </button>
            ))}
          </div>
          {transitionIn !== "none" && (
            <PrecisionSlider
              label="Duración transición"
              value={transitionDur}
              min={0.2}
              max={1.2}
              step={0.1}
              defaultValue={0.6}
              formatValue={(v) => `${v.toFixed(1)} s`}
              onChange={setTransitionDur}
            />
          )}
        </div>

        <div className="p-2.5 rounded-[8px] border border-[var(--studio-border)] bg-[var(--studio-elevated)] flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-[12px] font-medium text-[var(--studio-text)] flex items-center gap-1.5">
              <Music2 className="w-3.5 h-3.5 text-[#fbbf24]" /> Ajustar al ritmo de la música
            </div>
            <div className="text-[11px] text-[var(--studio-text-muted)]">
              {canBeats
                ? `${beatCount} marcas de ritmo detectadas.`
                : "Usa Más → Detectar ritmo con una pista de música."}
            </div>
          </div>
          <Switch
            label="Ajustar fotos al ritmo de la música"
            checked={canBeats && useBeats}
            disabled={!canBeats}
            onChange={setUseBeats}
          />
        </div>

        <div className="pt-3 border-t border-[var(--studio-border)] flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded-[8px] text-[12px] text-[var(--studio-text-secondary)] hover:bg-[var(--studio-hover)] cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="button"
            data-autofocus
            disabled={photoCount === 0}
            onClick={() => {
              onClose();
              onApply({
                durationSec,
                motionMode,
                transitionIn,
                transitionDur,
                useBeats: canBeats && useBeats,
              });
            }}
            className="aura-btn-accent px-4 py-1.5 text-[12px] flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
          >
            <Sparkles className="w-3.5 h-3.5" /> Aplicar a {photoCount} foto(s)
          </button>
        </div>
      </div>
    </Dialog>
  );
}
