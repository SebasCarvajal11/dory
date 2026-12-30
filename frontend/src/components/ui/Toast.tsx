import { CheckCircle2, AlertCircle, Info, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { EASE_EXIT, SPRING_SNAPPY } from "../../lib/motion";

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastMessage {
  id: number;
  text: string;
  tone: "ok" | "error" | "info";
  action?: ToastAction;
}

interface ToastProps {
  toast: ToastMessage | null;
  onDismiss?: () => void;
}

export function Toast({ toast, onDismiss }: ToastProps) {
  return (
    <AnimatePresence>
      {toast && (
        <motion.div
          key={toast.id}
          role={toast.tone === "ok" ? "status" : "alert"}
          aria-live={toast.tone === "ok" ? "polite" : "assertive"}
          initial={{ opacity: 0, y: 14, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1, transition: SPRING_SNAPPY }}
          exit={{ opacity: 0, y: 10, scale: 0.96, transition: EASE_EXIT }}
          className="fixed bottom-[calc(72px+env(safe-area-inset-bottom,0px))] md:bottom-5 left-1/2 -translate-x-1/2 z-[1150] flex items-center gap-2.5 px-3.5 py-2.5 md:py-2 rounded-[11px] border border-[var(--studio-border-strong)] bg-[var(--studio-elevated)] text-[12.5px] font-medium text-[var(--studio-text)] max-w-[min(540px,calc(100vw-24px))]"
          style={{ boxShadow: "var(--shadow-float)" }}
        >
          {toast.tone === "ok" ? (
            <CheckCircle2 className="w-4 h-4 text-[var(--success)] shrink-0" />
          ) : toast.tone === "info" ? (
            <Info className="w-4 h-4 text-[var(--text-secondary)] shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 text-[var(--danger)] shrink-0" />
          )}
          <span className="select-text leading-snug break-words">{toast.text}</span>
          {toast.action && (
            <button
              type="button"
              onClick={() => {
                toast.action?.onClick();
                onDismiss?.();
              }}
              className="shrink-0 px-2.5 py-1 rounded-[6px] text-[11.5px] font-semibold bg-[var(--accent)] text-white hover:brightness-110 transition cursor-pointer"
            >
              {toast.action.label}
            </button>
          )}
          {onDismiss && (
            <button
              type="button"
              onClick={onDismiss}
              aria-label="Cerrar notificación"
              className="shrink-0 min-w-[24px] min-h-[24px] w-6 h-6 rounded-[6px] flex items-center justify-center text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] transition-colors cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
