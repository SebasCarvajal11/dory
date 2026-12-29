import {
  Calculator,
  FileText,
  Film,
  Layers,
  NotebookPen,
  Settings2,
  Timer,
} from "lucide-react";
import type { DoryAppId } from "./apps";

const ICON_CONFIG: Record<
  DoryAppId,
  { bg: string; icon: typeof Film; shadow: string }
> = {
  studio: {
    bg: "linear-gradient(155deg, #38bdf8 0%, #2563eb 52%, #1d4ed8 100%)",
    icon: Film,
    shadow: "0 10px 24px -8px rgba(37, 99, 235, 0.72)",
  },
  notes: {
    bg: "linear-gradient(155deg, #fde047 0%, #f59e0b 65%, #d97706 100%)",
    icon: NotebookPen,
    shadow: "0 10px 24px -8px rgba(245, 158, 11, 0.65)",
  },
  pomodoro: {
    bg: "linear-gradient(155deg, #fb7185 0%, #e11d48 62%, #be123c 100%)",
    icon: Timer,
    shadow: "0 10px 24px -8px rgba(225, 29, 72, 0.65)",
  },
  flashcards: {
    bg: "linear-gradient(155deg, #34d399 0%, #059669 65%, #047857 100%)",
    icon: Layers,
    shadow: "0 10px 24px -8px rgba(5, 150, 105, 0.65)",
  },
  pdf: {
    bg: "linear-gradient(155deg, #f97316 0%, #ea580c 60%, #c2410c 100%)",
    icon: FileText,
    shadow: "0 10px 24px -8px rgba(234, 88, 12, 0.65)",
  },
  calculator: {
    bg: "linear-gradient(155deg, #64748b 0%, #334155 62%, #0f172a 100%)",
    icon: Calculator,
    shadow: "0 10px 24px -8px rgba(15, 23, 42, 0.8)",
  },
  system: {
    bg: "linear-gradient(155deg, #94a3b8 0%, #475569 58%, #1e293b 100%)",
    icon: Settings2,
    shadow: "0 10px 24px -8px rgba(30, 41, 59, 0.78)",
  },
};

export function AppIcon({
  appId,
  size = 52,
  className = "",
}: {
  appId: DoryAppId;
  size?: number;
  className?: string;
}) {
  const cfg = ICON_CONFIG[appId];
  const Icon = cfg.icon;
  const radius = Math.round(size * 0.24);
  const iconSize = Math.round(size * 0.5);

  return (
    <div
      className={`relative flex shrink-0 items-center justify-center overflow-hidden text-white ${className}`}
      style={{
        width: size,
        height: size,
        borderRadius: radius,
        background: cfg.bg,
        boxShadow: `inset 0 1px 0 rgba(255,255,255,0.42), inset 0 -1px 0 rgba(0,0,0,0.22), ${cfg.shadow}`,
      }}
    >
      <div
        className="pointer-events-none absolute inset-x-0 top-0 h-1/2"
        style={{
          background:
            "linear-gradient(180deg, rgba(255,255,255,0.28) 0%, rgba(255,255,255,0) 100%)",
        }}
      />
      <Icon
        size={iconSize}
        strokeWidth={1.9}
        className="relative drop-shadow-[0_1px_2px_rgba(0,0,0,0.28)]"
      />
    </div>
  );
}
