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
  const hasSound = p.clip.kind === "audio" || (p.clip.kind === "video" && p.clip.hasEmbeddedAudio);
  const canStyle = p.clip.kind !== "subtitle";
  const rowCount =
    5 + // header + split + duplicate + delete + ripple delete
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

  return (
    <>
      <div
        className="fixed inset-0 z-40"
        onClick={p.onClose}
        onContextMenu={(e) => {
          e.preventDefault();
          p.onClose();
        }}
      />
      <motion.div
        {...POPOVER_MOTION}
        role="menu"
        aria-label={`Acciones para ${p.clip.text || p.clip.name}`}
        style={{ left, top, width: w }}
        className="fixed z-50 max-h-[82vh] overflow-y-auto studio-scroll rounded-[10px] border border-[var(--studio-border-strong)] bg-[var(--studio-elevated)] p-1 shadow-[var(--shadow-float)] flex flex-col origin-top-left"
      >
        <div className="px-2.5 py-1 text-[11px] font-medium text-[var(--studio-text-muted)] truncate border-b border-[var(--studio-border)] mb-1">
          {p.clip.text || p.clip.name}
        </div>
        <button type="button" role="menuitem" disabled={p.locked} onClick={() => { p.onClose(); p.onSplit(); }} className="px-2.5 py-1.5 rounded-[6px] hover:bg-[var(--studio-hover)] disabled:opacity-35 text-[12px] text-[var(--studio-text)] flex items-center justify-between cursor-pointer">
          <span className="flex items-center gap-2"><Scissors className="w-3.5 h-3.5 text-[var(--studio-text-muted)]" /> Dividir en cabezal</span>
          <span className="font-mono text-[11px] text-[var(--studio-text-muted)]">S</span>
        </button>
        {p.onCopy && (
          <button type="button" role="menuitem" onClick={() => { p.onClose(); p.onCopy?.(); }} className="px-2.5 py-1.5 rounded-[6px] hover:bg-[var(--studio-hover)] text-[12px] text-[var(--studio-text)] flex items-center justify-between cursor-pointer">
            <span className="flex items-center gap-2"><Copy className="w-3.5 h-3.5 text-[var(--studio-text-muted)]" /> Copiar</span>
            <span className="font-mono text-[11px] text-[var(--studio-text-muted)]">Ctrl+C</span>
          </button>
        )}
        {p.onCut && (
          <button type="button" role="menuitem" disabled={p.locked} onClick={() => { p.onClose(); p.onCut?.(); }} className="px-2.5 py-1.5 rounded-[6px] hover:bg-[var(--studio-hover)] disabled:opacity-35 text-[12px] text-[var(--studio-text)] flex items-center justify-between cursor-pointer">
            <span className="flex items-center gap-2"><Scissors className="w-3.5 h-3.5 text-[var(--studio-text-muted)]" /> Cortar</span>
            <span className="font-mono text-[11px] text-[var(--studio-text-muted)]">Ctrl+X</span>
          </button>
        )}
        {p.onPaste && p.canPaste && (
          <button type="button" role="menuitem" onClick={() => { p.onClose(); p.onPaste?.(); }} className="px-2.5 py-1.5 rounded-[6px] hover:bg-[var(--studio-hover)] text-[12px] text-[var(--studio-text)] flex items-center justify-between cursor-pointer">
            <span className="flex items-center gap-2"><ClipboardPaste className="w-3.5 h-3.5 text-[var(--studio-text-muted)]" /> Pegar en cabezal</span>
            <span className="font-mono text-[11px] text-[var(--studio-text-muted)]">Ctrl+V</span>
          </button>
        )}
        <button type="button" role="menuitem" disabled={p.locked} onClick={() => { p.onClose(); p.onDuplicate(); }} className="px-2.5 py-1.5 rounded-[6px] hover:bg-[var(--studio-hover)] disabled:opacity-35 text-[12px] text-[var(--studio-text)] flex items-center justify-between cursor-pointer">
          <span className="flex items-center gap-2"><Copy className="w-3.5 h-3.5 text-[var(--studio-text-muted)]" /> Duplicar</span>
          <span className="font-mono text-[11px] text-[var(--studio-text-muted)]">Ctrl+D</span>
        </button>
        {canStyle && (p.onCopyStyle || p.onPasteStyle) && (
          <>
            <div className="h-px bg-[var(--studio-border)] my-1" role="separator" />
            {p.onCopyStyle && (
              <button type="button" role="menuitem" onClick={() => { p.onClose(); p.onCopyStyle?.(); }} className="px-2.5 py-1.5 rounded-[6px] hover:bg-[var(--studio-hover)] text-[12px] text-[var(--studio-text)] flex items-center justify-between cursor-pointer">
                <span className="flex items-center gap-2"><Paintbrush className="w-3.5 h-3.5 text-[var(--studio-text-muted)]" /> Copiar estilo</span>
                <span className="font-mono text-[10px] text-[var(--studio-text-muted)]">⇧Ctrl+C</span>
              </button>
            )}
            {p.onPasteStyle && (
              <button type="button" role="menuitem" disabled={p.locked || !p.canPasteStyle} onClick={() => { p.onClose(); p.onPasteStyle?.(); }} className="px-2.5 py-1.5 rounded-[6px] hover:bg-[var(--studio-hover)] disabled:opacity-35 text-[12px] text-[var(--studio-text)] flex items-center justify-between cursor-pointer">
                <span className="flex items-center gap-2"><ClipboardPaste className="w-3.5 h-3.5 text-[var(--accent)]" /> Pegar estilo</span>
                <span className="font-mono text-[10px] text-[var(--studio-text-muted)]">⇧Ctrl+V</span>
              </button>
            )}
          </>
        )}
        {p.canDetach && (
          <button type="button" role="menuitem" onClick={() => { p.onClose(); p.onDetachAudio(); }} className="px-2.5 py-1.5 rounded-[6px] hover:bg-[var(--studio-hover)] text-[12px] text-[var(--studio-text)] flex items-center gap-2 cursor-pointer text-left">
            <Unlink2 className="w-3.5 h-3.5 text-[var(--studio-text-muted)]" /> Separar audio
          </button>
        )}
        {p.clip.kind === "video" && (
          <button type="button" role="menuitem" disabled={p.locked} onClick={() => { p.onClose(); p.onFreezeFrame(); }} className="px-2.5 py-1.5 rounded-[6px] hover:bg-[var(--studio-hover)] disabled:opacity-35 text-[12px] text-[var(--studio-text)] flex items-center gap-2 cursor-pointer text-left">
            <Snowflake className="w-3.5 h-3.5 text-[var(--studio-text-muted)]" /> Congelar fotograma
          </button>
        )}
        {hasSound && (
          <button type="button" role="menuitem" disabled={p.locked} onClick={() => { p.onClose(); p.onToggleMute(); }} className="px-2.5 py-1.5 rounded-[6px] hover:bg-[var(--studio-hover)] disabled:opacity-35 text-[12px] text-[var(--studio-text)] flex items-center gap-2 cursor-pointer text-left">
            {p.clip.muted ? <Volume2 className="w-3.5 h-3.5 text-[var(--studio-text-muted)]" /> : <VolumeX className="w-3.5 h-3.5 text-[var(--studio-text-muted)]" />}
            {p.clip.muted ? "Activar audio" : "Silenciar clip"}
          </button>
        )}
        {hasSound && !p.clip.muted && !p.clip.reversed && p.onGenerateSubsForClip && (
          <button type="button" role="menuitem" disabled={p.subsBusy} onClick={() => { p.onClose(); p.onGenerateSubsForClip?.(); }} className="px-2.5 py-1.5 rounded-[6px] hover:bg-[var(--studio-hover)] disabled:opacity-35 text-[12px] text-[var(--studio-text)] flex items-center gap-2 cursor-pointer text-left">
            <Captions className="w-3.5 h-3.5 text-[var(--accent)]" />
            {p.hasOverlappingSubs ? "Regenerar subtítulos" : "Generar subtítulos"}
          </button>
        )}
        <div className="h-px bg-[var(--studio-border)] my-1" role="separator" />
        <button type="button" role="menuitem" disabled={p.locked} onClick={() => { p.onClose(); p.onDelete(); }} className="px-2.5 py-1.5 rounded-[6px] hover:bg-[var(--danger-soft)] disabled:opacity-35 text-[12px] text-[var(--danger)] flex items-center justify-between cursor-pointer">
          <span className="flex items-center gap-2"><Trash2 className="w-3.5 h-3.5" /> Eliminar</span>
          <span className="font-mono text-[11px] text-[var(--studio-text-muted)]">Supr</span>
        </button>
        <button type="button" role="menuitem" disabled={p.locked} onClick={() => { p.onClose(); p.onRippleDelete(); }} className="px-2.5 py-1.5 rounded-[6px] hover:bg-[var(--danger-soft)] disabled:opacity-35 text-[12px] text-[var(--danger)] flex items-center gap-2 cursor-pointer text-left">
          <ArrowLeftToLine className="w-3.5 h-3.5" /> Eliminar y cerrar hueco
        </button>
      </motion.div>
    </>
  );
}
