import { Film, ImagePlus, Music, Palette, Sparkles, Type } from "lucide-react";
import { isPayloadCompatibleWithTrack, type ActiveDragState } from "../hooks/useStudioDrag";

export function StudioDragGhost({ active }: { active: ActiveDragState | null }) {
  if (!active) return null;
  const { payload, clientX, clientY, target, altKey } = active;
  const label =
    payload.type === "media-asset" ? payload.name
      : payload.type === "text-template" ? payload.text
        : payload.label;

  let badge: string | null = null;
  let tone = "border-[var(--accent)] bg-[var(--studio-elevated)]/95 text-[var(--studio-text)]";
  if (target) {
    if (target.zone === "timeline-lane") {
      if (target.trackLocked) {
        badge = "Pista bloqueada";
        tone = "border-[#ff453a] bg-[#2a1414]/95 text-[#ffc4c0]";
      } else if (!isPayloadCompatibleWithTrack(payload, target.trackKind)) {
        badge = "Pista incompatible";
        tone = "border-[#ff453a] bg-[#2a1414]/95 text-[#ffc4c0]";
      } else if (altKey && target.clipId && payload.type === "media-asset" && target.clipKind === payload.kind) {
        badge = "Reemplazar clip";
        tone = "border-[#f59e0b] bg-[#261d10]/95 text-[#fde68a]";
      } else {
        badge = "Soltar en pista";
      }
    } else if (target.zone === "preview-canvas") {
      badge =
        payload.type === "filter-preset" ? "Aplicar filtro"
          : payload.type === "subtitle-style" ? "Aplicar estilo"
            : "Colocar en lienzo";
    }
  }

  const Icon =
    payload.type === "media-asset"
      ? payload.kind === "audio" ? Music : payload.kind === "image" ? ImagePlus : Film
      : payload.type === "text-template" ? Type
        : payload.type === "subtitle-style" ? Sparkles : Palette;

  return (
    <div
      style={{ left: Math.max(8, Math.min(window.innerWidth - 220, clientX + 14)), top: Math.max(8, Math.min(window.innerHeight - 52, clientY + 12)) }}
      className={`fixed z-[80] pointer-events-none px-2.5 py-1.5 rounded-[8px] border shadow-2xl flex items-center gap-2 max-w-[210px] backdrop-blur-md ${tone}`}
    >
      <Icon className="w-3.5 h-3.5 shrink-0 opacity-90" />
      <div className="min-w-0">
        <div className="text-[11px] font-medium truncate">{label}</div>
        {badge && <div className="text-[9.5px] opacity-75 leading-tight">{badge}</div>}
      </div>
    </div>
  );
}
