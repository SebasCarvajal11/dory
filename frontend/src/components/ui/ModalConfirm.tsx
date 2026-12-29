import { useId } from "react";
import { Dialog } from "./Dialog";

interface ModalConfirmProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export function ModalConfirm({
  open,
  title,
  description,
  confirmLabel = "Confirmar",
  cancelLabel = "Cancelar",
  danger = false,
  onCancel,
  onConfirm,
}: ModalConfirmProps) {
  const titleId = useId();

  return (
    <Dialog
      open={open}
      onClose={onCancel}
      labelledBy={titleId}
      panelClassName="w-full max-w-[400px] rounded-t-[18px] sm:rounded-[14px] p-5 bg-[var(--bg-surface)] border border-[var(--border-hairline)] shadow-[var(--shadow-float)]"
    >
      <h2
        id={titleId}
        className="text-[15.5px] font-semibold tracking-[-0.015em] text-[var(--text-primary)]"
      >
        {title}
      </h2>
      <p className="mt-2 text-[13px] leading-relaxed text-[var(--text-secondary)]">
        {description}
      </p>
      <div className="mt-5 flex justify-end gap-2">
        <button
          type="button"
          data-autofocus
          onClick={onCancel}
          className="aura-btn-secondary px-4 py-1.5 text-[12.5px] cursor-pointer"
        >
          {cancelLabel}
        </button>
        <button
          type="button"
          onClick={onConfirm}
          className="px-4 py-1.5 text-[12.5px] font-medium text-white rounded-[8px] cursor-pointer transition hover:brightness-110 active:scale-[0.98]"
          style={{ background: danger ? "var(--danger-fill)" : "var(--accent)" }}
        >
          {confirmLabel}
        </button>
      </div>
    </Dialog>
  );
}
