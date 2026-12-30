import { useEffect } from "react";
import { motion } from "motion/react";
import { POPOVER_MOTION } from "../lib/motion";
import {
  ArrowLeftToLine,
  Captions,
  ClipboardPaste,
  Copy,
  Paintbrush,
  Scissors,
  Snowflake,
  Trash2,
  Unlink2,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import type { StudioClip } from "../types/studio";

interface StudioClipContextMenuProps {
  clip: StudioClip;
  x: number;
  y: number;
  locked: boolean;
  canDetach: boolean;
  canPaste?: boolean;
  canPasteStyle?: boolean;
  isMobile?: boolean;
  onClose: () => void;
  onSplit: () => void;
  onCopy?: () => void;
  onCut?: () => void;
  onPaste?: () => void;
  onCopyStyle?: () => void;
  onPasteStyle?: () => void;
  onDuplicate: () => void;
  onDetachAudio: () => void;
  onFreezeFrame: () => void;
  onToggleMute: () => void;
  onGenerateSubsForClip?: () => void;
  hasOverlappingSubs?: boolean;
  subsBusy?: boolean;
  onDelete: () => void;
  onRippleDelete: () => void;
}

export function StudioClipContextMenu(p: StudioClipContextMenuProps) {
  const isSheet = p.isMobile ?? (typeof window !== "undefined" && window.innerWidth < 768);
  const hasSound = p.clip.kind === "audio" || (p.clip.kind === "video" && p.clip.hasEmbeddedAudio);
  const canStyle = p.clip.kind !== "subtitle";
  const rowCount =
    5 +
    (p.onCopy ? 1 : 0) +
    (p.onCut ? 1 : 0) +
    (p.onPaste && p.canPaste ? 1 : 0) +
    (canStyle && p.onCopyStyle ? 1 : 0) +
    (canStyle && p.onPasteStyle ? 1 : 0) +
    (p.canDetach ? 1 : 0) +
    (p.clip.kind === "video" ? 1 : 0) +
    (hasSound ? 1 : 0) +
    (hasSound && !p.clip.muted && !p.clip.reversed && p.onGenerateSubsForClip ? 1 : 0);
  const w = 248;
  const h = Math.min(window.innerHeight - 16, rowCount * 32 + 28);
  const left = Math.max(8, Math.min(window.innerWidth - w - 8, p.x));
  const top = Math.max(8, Math.min(window.innerHeight - h - 8, p.y));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        p.onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [p.onClose]);

  const itemCls = isSheet
    ? "min-h-[44px] px-3 py-2 rounded-[10px] active:bg-[var(--studio-hover)] disabled:opacity-35 text-[13.5px] font-medium text-[var(--studio-text)] flex items-center justify-between cursor-pointer"
    : "px-2.5 py-1.5 rounded-[6px] hover:bg-[var(--studio-hover)] disabled:opacity-35 text-[12px] text-[var(--studio-text)] flex items-center justify-between cursor-pointer";
  const dangerCls = isSheet
    ? "min-h-[44px] px-3 py-2 rounded-[10px] active:bg-[var(--danger-soft)] disabled:opacity-35 text-[13.5px] font-medium text-[var(--danger)] flex items-center justify-between cursor-pointer"
    : "px-2.5 py-1.5 rounded-[6px] hover:bg-[var(--danger-soft)] disabled:opacity-35 text-[12px] text-[var(--danger)] flex items-center justify-between cursor-pointer";

  return (
    <>
      <div
        className={`fixed inset-0 z-[960] ${isSheet ? "bg-black/45" : ""}`}
        onClick={p.onClose}
        onContextMenu={(e) => {
          e.preventDefault();
          p.onClose();
        }}
      />
      <motion.div
        {...(isSheet
          ? {
              initial: { y: "100%", opacity: 0.9 },
              animate: { y: 0, opacity: 1 },
              exit: { y: "100%", opacity: 0.8 },
              transition: { duration: 0.22, ease: [0.16, 1, 0.3, 1] as const },
            }
          : POPOVER_MOTION)}
        role="menu"
        aria-label={`Acciones para ${p.clip.text || p.clip.name}`}
        style={
          isSheet
            ? { paddingBottom: "calc(8px + env(safe-area-inset-bottom, 0px))" }
            : { left, top, width: w }
        }
        className={
          isSheet
            ? "fixed inset-x-0 bottom-0 z-[970] max-h-[72dvh] overflow-y-auto studio-scroll rounded-t-[18px] border-t border-[var(--studio-border-strong)] bg-[var(--studio-elevated)] p-2 shadow-[0_-18px_48px_rgba(0,0,0,0.65)] flex flex-col gap-0.5"
            : "fixed z-[970] max-h-[82vh] overflow-y-auto studio-scroll rounded-[10px] border border-[var(--studio-border-strong)] bg-[var(--studio-elevated)] p-1 shadow-[var(--shadow-float)] flex flex-col origin-top-left"
        }
      >
        {isSheet && <div className="mx-auto mb-1.5 mt-0.5 h-1 w-10 rounded-full bg-white/22 shrink-0" />}
        <div className={`px-3 py-1.5 font-medium text-[var(--studio-text-muted)] border-b border-[var(--studio-border)] mb-1 flex items-center justify-between gap-2 ${isSheet ? "text-[12.5px]" : "text-[11px]"}`}>
          <span className="truncate">{p.clip.text || p.clip.name}</span>
          {isSheet && (
            <button
              type="button"
              onClick={p.onClose}
              aria-label="Cerrar menú"
              className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--studio-text-secondary)] active:bg-white/10"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
        <button type="button" role="menuitem" disabled={p.locked} onClick={() => { p.onClose(); p.onSplit(); }} className={itemCls}>
          <span className="flex items-center gap-2.5"><Scissors className="w-4 h-4 text-[var(--studio-text-muted)]" /> Dividir en cabezal</span>
          {!isSheet && <span className="font-mono text-[11px] text-[var(--studio-text-muted)]">S</span>}
        </button>
        {p.onCopy && (
          <button type="button" role="menuitem" onClick={() => { p.onClose(); p.onCopy?.(); }} className={itemCls}>
            <span className="flex items-center gap-2.5"><Copy className="w-4 h-4 text-[var(--studio-text-muted)]" /> Copiar</span>
            {!isSheet && <span className="font-mono text-[11px] text-[var(--studio-text-muted)]">Ctrl+C</span>}
          </button>
        )}
        {p.onCut && (
          <button type="button" role="menuitem" disabled={p.locked} onClick={() => { p.onClose(); p.onCut?.(); }} className={itemCls}>
            <span className="flex items-center gap-2.5"><Scissors className="w-4 h-4 text-[var(--studio-text-muted)]" /> Cortar</span>
            {!isSheet && <span className="font-mono text-[11px] text-[var(--studio-text-muted)]">Ctrl+X</span>}
          </button>
        )}
        {p.onPaste && p.canPaste && (
          <button type="button" role="menuitem" onClick={() => { p.onClose(); p.onPaste?.(); }} className={itemCls}>
            <span className="flex items-center gap-2.5"><ClipboardPaste className="w-4 h-4 text-[var(--studio-text-muted)]" /> Pegar en cabezal</span>
            {!isSheet && <span className="font-mono text-[11px] text-[var(--studio-text-muted)]">Ctrl+V</span>}
          </button>
        )}
        <button type="button" role="menuitem" disabled={p.locked} onClick={() => { p.onClose(); p.onDuplicate(); }} className={itemCls}>
          <span className="flex items-center gap-2.5"><Copy className="w-4 h-4 text-[var(--studio-text-muted)]" /> Duplicar</span>
          {!isSheet && <span className="font-mono text-[11px] text-[var(--studio-text-muted)]">Ctrl+D</span>}
        </button>
        {canStyle && (p.onCopyStyle || p.onPasteStyle) && (
          <>
            <div className="h-px bg-[var(--studio-border)] my-1" role="separator" />
            {p.onCopyStyle && (
              <button type="button" role="menuitem" onClick={() => { p.onClose(); p.onCopyStyle?.(); }} className={itemCls}>
                <span className="flex items-center gap-2.5"><Paintbrush className="w-4 h-4 text-[var(--studio-text-muted)]" /> Copiar estilo</span>
                {!isSheet && <span className="font-mono text-[10px] text-[var(--studio-text-muted)]">⇧Ctrl+C</span>}
              </button>
            )}
            {p.onPasteStyle && (
              <button type="button" role="menuitem" disabled={p.locked || !p.canPasteStyle} onClick={() => { p.onClose(); p.onPasteStyle?.(); }} className={itemCls}>
                <span className="flex items-center gap-2.5"><ClipboardPaste className="w-4 h-4 text-[var(--accent-text)]" /> Pegar estilo</span>
                {!isSheet && <span className="font-mono text-[10px] text-[var(--studio-text-muted)]">⇧Ctrl+V</span>}
              </button>
            )}
          </>
        )}
        {p.canDetach && (
          <button type="button" role="menuitem" onClick={() => { p.onClose(); p.onDetachAudio(); }} className={itemCls}>
            <span className="flex items-center gap-2.5"><Unlink2 className="w-4 h-4 text-[var(--studio-text-muted)]" /> Separar audio</span>
          </button>
        )}
        {p.clip.kind === "video" && (
          <button type="button" role="menuitem" disabled={p.locked} onClick={() => { p.onClose(); p.onFreezeFrame(); }} className={itemCls}>
            <span className="flex items-center gap-2.5"><Snowflake className="w-4 h-4 text-[var(--studio-text-muted)]" /> Congelar fotograma</span>
          </button>
        )}
        {hasSound && (
          <button type="button" role="menuitem" disabled={p.locked} onClick={() => { p.onClose(); p.onToggleMute(); }} className={itemCls}>
            <span className="flex items-center gap-2.5">
              {p.clip.muted ? <Volume2 className="w-4 h-4 text-[var(--studio-text-muted)]" /> : <VolumeX className="w-4 h-4 text-[var(--studio-text-muted)]" />}
              {p.clip.muted ? "Activar audio" : "Silenciar clip"}
            </span>
          </button>
        )}
        {hasSound && !p.clip.muted && !p.clip.reversed && p.onGenerateSubsForClip && (
          <button type="button" role="menuitem" disabled={p.subsBusy} onClick={() => { p.onClose(); p.onGenerateSubsForClip?.(); }} className={itemCls}>
            <span className="flex items-center gap-2.5">
              <Captions className="w-4 h-4 text-[var(--accent-text)]" />
              {p.hasOverlappingSubs ? "Regenerar subtítulos" : "Generar subtítulos"}
            </span>
          </button>
        )}
        <div className="h-px bg-[var(--studio-border)] my-1" role="separator" />
        <button type="button" role="menuitem" disabled={p.locked} onClick={() => { p.onClose(); p.onDelete(); }} className={dangerCls}>
          <span className="flex items-center gap-2.5"><Trash2 className="w-4 h-4" /> Eliminar</span>
          {!isSheet && <span className="font-mono text-[11px] text-[var(--studio-text-muted)]">Supr</span>}
        </button>
        <button type="button" role="menuitem" disabled={p.locked} onClick={() => { p.onClose(); p.onRippleDelete(); }} className={dangerCls}>
          <span className="flex items-center gap-2.5"><ArrowLeftToLine className="w-4 h-4" /> Eliminar y cerrar hueco</span>
        </button>
      </motion.div>
    </>
  );
}
