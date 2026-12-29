import { useId } from "react";
import { X } from "lucide-react";
import { Dialog } from "./ui/Dialog";

interface StudioShortcutsModalProps {
  open: boolean;
  onClose: () => void;
}

const GROUPS = [
  {
    title: "Reproducción",
    items: [
      { key: "Espacio", label: "Reproducir / Pausar" },
      { key: "J / K / L", label: "Reversa / Pausar / Avance rápido (1×/2×/4×)" },
      { key: "← / →", label: "Retroceder / Avanzar 1 cuadro" },
      { key: "Shift + ← / →", label: "Saltar ±0.5 s" },
      { key: "I / O", label: "Marcar inicio / fin de rango" },
      { key: "M", label: "Añadir capítulo en cabezal" },
    ],
  },
  {
    title: "Edición",
    items: [
      { key: "S / Ctrl + B", label: "Dividir clip en cabezal" },
      { key: "Ctrl + C / X / V", label: "Copiar / Cortar / Pegar en cabezal" },
      { key: "Ctrl + Shift + C / V", label: "Copiar / Pegar estilo del clip" },
      { key: "Ctrl + D", label: "Duplicar clip seleccionado" },
      { key: "Ctrl + A", label: "Seleccionar todos los clips" },
      { key: "Supr / Backspace", label: "Eliminar clip" },
      { key: "Shift + Supr / Backspace", label: "Eliminar y cerrar hueco" },
      { key: "Esc", label: "Salir de modo recorte" },
    ],
  },
  {
    title: "Proyecto y vista",
    items: [
      { key: "Ctrl + Z", label: "Deshacer" },
      { key: "Ctrl + Y / Shift + Z", label: "Rehacer" },
      { key: "Ctrl + S", label: "Guardar proyecto" },
      { key: "Ctrl + Shift + S", label: "Guardar como…" },
      { key: "Ctrl + O", label: "Abrir proyecto" },
      { key: "Ctrl + Rueda", label: "Zoom en línea de tiempo" },
    ],
  },
];

export function StudioShortcutsModal({ open, onClose }: StudioShortcutsModalProps) {
  const titleId = useId();
  return (
    <Dialog
      open={open}
      onClose={onClose}
      labelledBy={titleId}
      panelClassName="w-full max-w-[440px] max-h-[90dvh] flex flex-col rounded-t-[18px] sm:rounded-[14px] border border-[var(--studio-border-strong)] bg-[var(--studio-panel)] text-[var(--studio-text)] shadow-[var(--shadow-float)] overflow-hidden"
    >
      <div className="px-4 sm:px-5 py-3.5 border-b border-[var(--studio-border)] flex items-center justify-between shrink-0">
        <h2 id={titleId} className="text-[15px] font-semibold tracking-[-0.015em]">
          Atajos de teclado
        </h2>
        <button
          type="button"
          data-autofocus
          onClick={onClose}
          aria-label="Cerrar atajos de teclado"
          className="w-7 h-7 rounded-[6px] flex items-center justify-center text-[var(--studio-text-secondary)] hover:text-[var(--studio-text)] hover:bg-[var(--studio-hover)] cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
      <div className="p-4 sm:p-5 flex flex-col gap-4 overflow-y-auto studio-scroll">
        {GROUPS.map((g) => (
          <div key={g.title}>
            <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--studio-text-muted)] mb-2">
              {g.title}
            </div>
            <div className="flex flex-col divide-y divide-[var(--studio-border)] border border-[var(--studio-border)] rounded-[9px] overflow-hidden">
              {g.items.map((it) => (
                <div
                  key={it.key}
                  className="px-3 py-2 bg-[var(--studio-elevated)]/60 flex items-center justify-between gap-3 text-[12px]"
                >
                  <span className="text-[var(--studio-text)]">{it.label}</span>
                  <kbd className="font-mono px-1.5 py-0.5 rounded-[5px] bg-[var(--studio-bg)] border border-[var(--studio-border-strong)] text-[11px] font-medium tabular text-[var(--studio-text-secondary)] shrink-0">
                    {it.key}
                  </kbd>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </Dialog>
  );
}
