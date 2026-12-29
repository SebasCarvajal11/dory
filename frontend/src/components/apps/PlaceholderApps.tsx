import { CheckCircle2, Clock, Sparkles } from "lucide-react";
import { AppIcon } from "../desktop/AppIcon";
import { DORY_APP_MAP, type DoryAppId } from "../desktop/apps";

interface PlaceholderMeta {
  features: string[];
  previewNote: string;
}

const PLACEHOLDERS: Record<Exclude<DoryAppId, "studio" | "system">, PlaceholderMeta> = {
  notes: {
    features: [
      "Editor Markdown con vista previa en vivo y bloques de código",
      "Carpetas por semestre, materia y búsqueda instantánea en Rust",
      "Exportación directa a PDF y sincronización con tus proyectos DORY",
    ],
    previewNote: "Módulo listo para conectar con almacenamiento persistente en Rust.",
  },
  pomodoro: {
    features: [
      "Ciclos personalizables (25/5, 50/10 o modo examen)",
      "Historial diario y semanal de horas de enfoque por materia",
      "Sonidos ambientales suaves y notificaciones del navegador",
    ],
    previewNote: "Próxima iteración: estadísticas en tiempo real guardadas en el servidor.",
  },
  flashcards: {
    features: [
      "Algoritmo de repetición espaciada (SM-2) para preparar parciales",
      "Soporte para fórmulas matemáticas LaTeX y fragmentos de código",
      "Importación rápida desde Markdown o CSV",
    ],
    previewNote: "Diseñada para repasar rápido antes de cada clase o evaluación.",
  },
  pdf: {
    features: [
      "Lector rápido de artículos científicos y guías de clase",
      "Subrayado, marcadores por capítulo y notas al margen",
      "Vinculación directa de capturas hacia tus apuntes Markdown",
    ],
    previewNote: "Próxima iteración: procesamiento y búsqueda de texto desde Rust.",
  },
  calculator: {
    features: [
      "Evaluación simbólica, trigonometría, complejos y matrices",
      "Conversor rápido de unidades para física e ingeniería",
      "Historial persistente de cálculos copiables en un clic",
    ],
    previewNote: "Motor matemático de precisión pensado para carreras STEM.",
  },
};

export function PlaceholderAppView({
  appId,
  onOpenStudio,
}: {
  appId: Exclude<DoryAppId, "studio" | "system">;
  onOpenStudio: () => void;
}) {
  const app = DORY_APP_MAP[appId];
  const meta = PLACEHOLDERS[appId];

  return (
    <div
      className="aura-scroll flex h-full flex-col items-center overflow-y-auto bg-gradient-to-b from-[#131826] to-[#0f131f] p-5 sm:p-8 text-center"
      style={{ paddingBottom: "max(24px, env(safe-area-inset-bottom, 0px))" }}
    >
      <div className="my-auto flex w-full max-w-md flex-col items-center">
      <AppIcon appId={appId} size={68} className="mb-4 sm:mb-5" />
      <div className="mb-2 inline-flex items-center gap-1.5 rounded-full border border-white/12 bg-white/8 px-3 py-1 text-[11px] font-medium text-sky-300">
        <Clock size={12} />
        <span>Próximamente en DORY</span>
      </div>
      <h2 className="text-[24px] font-semibold tracking-tight text-white">{app.name}</h2>
      <p className="mt-1.5 max-w-md text-[13.5px] leading-relaxed text-white/65">
        {app.tagline}
      </p>

      <div className="mt-6 w-full max-w-md space-y-2.5 rounded-2xl border border-white/10 bg-white/[0.04] p-5 text-left">
        <div className="mb-2 flex items-center gap-2 text-[11.5px] font-semibold text-white/85">
          <Sparkles size={13} className="text-sky-300" />
          <span>Funciones planificadas</span>
        </div>
        {meta.features.map((feat) => (
          <div key={feat} className="flex items-start gap-2.5 text-[12.5px] text-white/75">
            <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-emerald-400/80" />
            <span>{feat}</span>
          </div>
        ))}
        <p className="border-t border-white/10 pt-3 text-[11.5px] text-white/50">
          {meta.previewNote}
        </p>
      </div>

      <button
        type="button"
        onClick={onOpenStudio}
        className="aura-btn-accent mt-6 min-h-[40px] px-4 py-2 text-[13px]"
      >
        Ir a Dory Studio (Editor activo)
      </button>
      </div>
    </div>
  );
}
