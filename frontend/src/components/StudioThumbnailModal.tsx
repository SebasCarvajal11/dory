import { useEffect, useId, useRef, useState } from "react";
import { Camera, Check, Loader2, X } from "lucide-react";
import { Dialog } from "./ui/Dialog";
import { api } from "../lib/api";
import { formatTimecode } from "../lib/editorPresets";
import { safeConvertFileSrc as convertFileSrc } from "../lib/tauriWindow";
import { getProjectDuration, type StudioProject } from "../types/studio";

interface StudioThumbnailModalProps {
  open: boolean;
  project: StudioProject;
  currentPlayhead: number;
  busy: boolean;
  onEnsurePathsOnServer?: (paths: string[]) => Promise<{ ok: boolean; pathMap: Map<string, string> }>;
  onClose: () => void;
  onSaveAtTime: (timeSec: number) => void;
}

interface ThumbCandidate {
  timeSec: number;
  url: string;
}

const SAMPLE_FRACTIONS = [0.1, 0.28, 0.5, 0.72, 0.88];

export function StudioThumbnailModal({
  open,
  project,
  currentPlayhead,
  busy,
  onEnsurePathsOnServer,
  onClose,
  onSaveAtTime,
}: StudioThumbnailModalProps) {
  const titleId = useId();
  const [candidates, setCandidates] = useState<ThumbCandidate[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedTime, setSelectedTime] = useState<number>(currentPlayhead);
  const [error, setError] = useState<string | null>(null);
  const playheadRef = useRef(currentPlayhead);
  playheadRef.current = currentPlayhead;
  const videoKey = project.clips
    .filter((c) => c.kind === "video" && c.src)
    .map((c) => `${c.id}:${c.src}:${c.timelineStart}:${c.duration}:${c.sourceStart}:${c.speed}:${c.reversed ? 1 : 0}`)
    .join("|");

  useEffect(() => {
    if (!open) return;
    setSelectedTime(playheadRef.current);
    setError(null);
    let alive = true;
    const totalDur = getProjectDuration(project.clips);
    const videos = project.clips.filter((c) => c.kind === "video" && c.src);
    if (totalDur < 0.2 || videos.length === 0) {
      setCandidates([]);
      setLoading(false);
      setError("Este proyecto no tiene clips de video para sugerir fotogramas. Puedes usar una imagen o añadir un video primero.");
      return;
    }

    const load = async () => {
      setLoading(true);
      const out: ThumbCandidate[] = [];
      const seenTimes = new Set<number>();
      let pathMap = new Map<string, string>();
      if (onEnsurePathsOnServer) {
        const videoPaths = Array.from(new Set(videos.map((v) => v.src)));
        const syncRes = await onEnsurePathsOnServer(videoPaths).catch(() => null);
        if (!alive) return;
        if (syncRes?.pathMap) pathMap = syncRes.pathMap;
      }
      for (const frac of SAMPLE_FRACTIONS) {
        const tlTime = Math.max(0.05, Math.min(totalDur - 0.05, Number((totalDur * frac).toFixed(2))));
        if (seenTimes.has(tlTime)) continue;
        seenTimes.add(tlTime);
        const clip =
          videos.find((c) => tlTime >= c.timelineStart && tlTime < c.timelineStart + c.duration) ??
          videos[0];
        const local = Math.max(0, Math.min(clip.duration, tlTime - clip.timelineStart));
        const srcTime = clip.reversed
          ? clip.sourceStart + Math.max(0, clip.duration - local) * (clip.speed || 1)
          : clip.sourceStart + local * (clip.speed || 1);
        try {
          const resolvedSrc = pathMap.get(clip.src) ?? clip.src;
          const png = await api.extractFreezeFrame(resolvedSrc, srcTime);
          if (!alive) return;
          const url = convertFileSrc(png);
          if (url) out.push({ timeSec: tlTime, url });
        } catch {
          // Skip individual frame failure and keep other suggestions
        }
      }
      if (!alive) return;
      setCandidates(out);
      if (out.length > 0) setSelectedTime(out[Math.floor(out.length / 2)].timeSec);
      else setError("No se pudieron generar vistas previas automáticas. Aún puedes guardar el cabezal actual.");
      setLoading(false);
    };

    void load();
    return () => {
      alive = false;
    };
    // Depend on videoKey (not currentPlayhead) so scrubbing/playing never spawns 5 FFmpeg jobs
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, videoKey]);

  return (
    <Dialog
      open={open}
      onClose={onClose}
      labelledBy={titleId}
      panelClassName="w-full max-w-[640px] max-h-[90dvh] flex flex-col rounded-t-[18px] sm:rounded-[14px] border border-[var(--studio-border-strong)] bg-[var(--studio-panel)] text-[var(--studio-text)] shadow-[var(--shadow-float)] overflow-hidden"
    >
      <div className="px-4 sm:px-5 py-3.5 border-b border-[var(--studio-border)] flex items-center justify-between shrink-0">
        <div>
          <h2 id={titleId} className="text-[15px] font-semibold tracking-[-0.015em] flex items-center gap-2">
            <Camera className="w-4 h-4 text-[var(--accent-text)]" />
            Elegir portada del video
          </h2>
          <p className="text-[11.5px] text-[var(--studio-text-secondary)] mt-0.5">
            Selecciona el mejor fotograma o usa la posición actual del cabezal ({formatTimecode(currentPlayhead)}).
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Cerrar selector de portada"
          className="w-7 h-7 rounded-[6px] flex items-center justify-center text-[var(--studio-text-secondary)] hover:text-[var(--studio-text)] hover:bg-[var(--studio-hover)] cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="p-4 sm:p-5 flex flex-col gap-3 overflow-y-auto studio-scroll">
        {loading ? (
          <div className="py-10 flex flex-col items-center justify-center gap-2 text-[12px] text-[var(--studio-text-secondary)]">
            <Loader2 className="w-5 h-5 animate-spin text-[var(--accent-text)]" />
            <span>Buscando los mejores fotogramas…</span>
          </div>
        ) : (
          <>
            {error && (
              <div className="text-[11.5px] text-[var(--studio-text-secondary)] bg-[var(--studio-elevated)] border border-[var(--studio-border)] rounded-[8px] px-3 py-2">
                {error}
              </div>
            )}
            {candidates.length > 0 && (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                {candidates.map((cand) => {
                  const active = Math.abs(selectedTime - cand.timeSec) < 0.01;
                  return (
                    <button
                      key={cand.timeSec}
                      type="button"
                      onClick={() => setSelectedTime(cand.timeSec)}
                      className={`group relative rounded-[9px] overflow-hidden border bg-black cursor-pointer transition-[border-color,transform] hover:scale-[1.01] ${
                        active
                          ? "border-[var(--accent)] ring-2 ring-[var(--accent)]/40"
                          : "border-[var(--studio-border)] hover:border-[var(--studio-border-strong)]"
                      }`}
                    >
                      <img src={cand.url} alt={`Fotograma ${formatTimecode(cand.timeSec)}`} className="w-full aspect-video object-cover" />
                      <span className="absolute bottom-1.5 left-1.5 px-1.5 py-0.5 rounded bg-black/75 font-mono text-[10.5px] text-white">
                        {formatTimecode(cand.timeSec)}
                      </span>
                      {active && (
                        <span className="absolute top-1.5 right-1.5 w-5 h-5 rounded-full bg-[var(--accent)] text-white flex items-center justify-center shadow">
                          <Check className="w-3 h-3" />
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--studio-border)]">
          <button
            type="button"
            disabled={busy}
            onClick={() => setSelectedTime(currentPlayhead)}
            className="px-3 py-1.5 rounded-[8px] border border-[var(--studio-border)] bg-[var(--studio-elevated)] hover:bg-[var(--studio-hover)] text-[11.5px] text-[var(--studio-text)] cursor-pointer disabled:opacity-45"
          >
            Usar cabezal ({formatTimecode(currentPlayhead)})
          </button>
          <div className="flex items-center gap-2">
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
              disabled={busy || loading}
              onClick={() => onSaveAtTime(selectedTime)}
              className="aura-btn-accent px-4 py-1.5 text-[12px] flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
            >
              <Camera className="w-3.5 h-3.5" />
              Guardar portada PNG
            </button>
          </div>
        </div>
      </div>
    </Dialog>
  );
}
