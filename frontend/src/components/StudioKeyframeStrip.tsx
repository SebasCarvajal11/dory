import { useState } from "react";
import { ChevronLeft, ChevronRight, Diamond, Trash2 } from "lucide-react";
import { usePlayhead } from "../lib/playheadStore";
import {
  EASING_OPTIONS,
  findAdjacentKeyframeTime,
  getAnimatedClipState,
  getPropKeyframes,
  KEYFRAME_PROPS,
  removeKeyframeAt,
  upsertKeyframe,
} from "../lib/studioKeyframes";
import type { KeyframeEasing, KeyframeProp, StudioClip } from "../types/studio";

interface StudioKeyframeStripProps {
  clip: StudioClip;
  defaultProp?: KeyframeProp;
  onUpdateClip: (id: string, patch: Partial<StudioClip>) => void;
  onSeek: (sec: number) => void;
}

const EASING_CURVES: Record<KeyframeEasing, string> = {
  linear: "M2 20 L46 4",
  "ease-in": "M2 20 Q28 20 46 4",
  "ease-out": "M2 20 Q20 4 46 4",
  "ease-in-out": "M2 20 C18 20 30 4 46 4",
};

export function StudioKeyframeStrip({ clip, defaultProp, onUpdateClip, onSeek }: StudioKeyframeStripProps) {
  const playhead = usePlayhead();
  const isAudioOnly = clip.kind === "audio";
  const isTextLike = clip.kind === "text" || clip.kind === "subtitle";
  const availableProps = isAudioOnly
    ? KEYFRAME_PROPS.filter((p) => p.id === "volume")
    : defaultProp === "volume"
      ? KEYFRAME_PROPS.filter((p) => p.id === "volume")
      : isTextLike
        ? KEYFRAME_PROPS.filter((p) => p.id !== "volume")
        : KEYFRAME_PROPS.filter((p) => p.id !== "volume" || clip.hasEmbeddedAudio);
  const [prop, setProp] = useState<KeyframeProp>(defaultProp ?? (isAudioOnly ? "volume" : "scale"));
  const activeProp = availableProps.some((p) => p.id === prop) ? prop : availableProps[0].id;
  const [easing, setEasing] = useState<KeyframeEasing>("ease-in-out");

  const localTime = Math.max(0, Math.min(clip.duration, playhead - clip.timelineStart));
  const kfs = getPropKeyframes(clip, activeProp);
  const existingHere = kfs.find((k) => Math.abs(k.time - localTime) <= 0.06) ?? null;
  const activeSegmentKf = existingHere ?? [...kfs].reverse().find((k) => k.time <= localTime + 0.06) ?? null;
  const hasHere = existingHere !== null;
  const prevT = findAdjacentKeyframeTime(clip.keyframes, activeProp, localTime, -1);
  const nextT = findAdjacentKeyframeTime(clip.keyframes, activeProp, localTime, 1);

  const animated = getAnimatedClipState(clip, localTime);
  const currentVal = animated[activeProp];
  const activeEasing = activeSegmentKf?.easing ?? easing;

  const toggleHere = () => {
    const next = hasHere
      ? removeKeyframeAt(clip.keyframes, activeProp, localTime)
      : upsertKeyframe(clip.keyframes, { time: localTime, prop: activeProp, value: currentVal, easing });
    onUpdateClip(clip.id, { keyframes: next });
  };

  const clearProp = () => {
    const next = (clip.keyframes ?? []).filter((k) => k.prop !== activeProp);
    onUpdateClip(clip.id, { keyframes: next });
  };

  return (
    <div className="flex flex-col gap-2 pt-2 border-t border-[var(--studio-border)]">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-semibold uppercase tracking-[0.05em] text-[var(--studio-text-muted)]">
          Animación {kfs.length > 0 && `(${kfs.length})`}
        </span>
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            disabled={prevT === null}
            onClick={() => prevT !== null && onSeek(clip.timelineStart + prevT)}
            title="Punto anterior"
            aria-label="Punto anterior"
            className="w-6 h-6 rounded flex items-center justify-center hover:bg-[var(--studio-hover)] disabled:opacity-30 cursor-pointer text-[var(--studio-text-secondary)]"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={toggleHere}
            title={hasHere ? "Quitar punto de animación" : "Marcar punto de animación aquí"}
            aria-label={hasHere ? "Quitar punto de animación" : "Marcar punto de animación aquí"}
            className={`w-6 h-6 rounded flex items-center justify-center cursor-pointer transition-colors ${
              hasHere
                ? "bg-[#fbbf24]/25 text-[#fbbf24]"
                : "hover:bg-[var(--studio-hover)] text-[var(--studio-text-secondary)]"
            }`}
          >
            <Diamond className="w-3 h-3" fill={hasHere ? "currentColor" : "none"} />
          </button>
          <button
            type="button"
            disabled={nextT === null}
            onClick={() => nextT !== null && onSeek(clip.timelineStart + nextT)}
            title="Siguiente punto"
            aria-label="Siguiente punto"
            className="w-6 h-6 rounded flex items-center justify-center hover:bg-[var(--studio-hover)] disabled:opacity-30 cursor-pointer text-[var(--studio-text-secondary)]"
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
          {kfs.length > 0 && (
            <button
              type="button"
              onClick={clearProp}
              title="Borrar animación de este ajuste"
              aria-label="Borrar animación"
              className="w-6 h-6 rounded flex items-center justify-center hover:bg-[var(--danger-soft)] text-[var(--studio-text-muted)] hover:text-[var(--danger)] cursor-pointer"
            >
              <Trash2 className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap gap-1">
        {availableProps.map((item) => {
          const active = item.id === activeProp;
          const count = getPropKeyframes(clip, item.id).length;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setProp(item.id)}
              className={`h-6 px-2 rounded-[5px] text-[10.5px] font-medium border cursor-pointer transition-colors ${
                active
                  ? "bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--studio-text)]"
                  : "bg-[var(--studio-elevated)] border-[var(--studio-border)] text-[var(--studio-text-secondary)] hover:text-[var(--studio-text)]"
              }`}
            >
              {item.label}{count > 0 ? ` ·${count}` : ""}
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-4 gap-1">
        {EASING_OPTIONS.map((eo) => (
          <button
            key={eo.id}
            type="button"
            onClick={() => {
              setEasing(eo.id);
              if (activeSegmentKf) {
                onUpdateClip(clip.id, {
                  keyframes: upsertKeyframe(clip.keyframes, {
                    time: activeSegmentKf.time,
                    prop: activeProp,
                    value: activeSegmentKf.value,
                    easing: eo.id,
                  }),
                });
              }
            }}
            className={`py-1 rounded-[5px] text-[10px] border cursor-pointer flex flex-col items-center gap-0.5 ${
              activeEasing === eo.id
                ? "bg-[#fbbf24]/20 border-[#fbbf24]/60 text-[var(--studio-text)] font-medium"
                : "bg-[var(--studio-elevated)] border-[var(--studio-border)] text-[var(--studio-text-muted)] hover:text-[var(--studio-text)]"
            }`}
          >
            <svg viewBox="0 0 48 24" className="w-8 h-3.5" fill="none">
              <path d={EASING_CURVES[eo.id]} stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
            </svg>
            {eo.label}
          </button>
        ))}
      </div>
    </div>
  );
}
