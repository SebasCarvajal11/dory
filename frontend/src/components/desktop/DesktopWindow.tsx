import { useRef, useState, type ReactNode } from "react";
import { motion } from "motion/react";

interface DesktopWindowProps {
  title: string;
  zIndex: number;
  isFocused: boolean;
  isMaximized: boolean;
  isMobile?: boolean;
  defaultSize: { width: number; height: number };
  initialOffset: { x: number; y: number };
  hideHeader?: boolean;
  onFocus: () => void;
  onClose: () => void;
  onMinimize: () => void;
  onToggleMaximize: () => void;
  children: ReactNode;
}

export function DesktopWindow({
  title,
  zIndex,
  isFocused,
  isMaximized,
  isMobile = false,
  defaultSize,
  initialOffset,
  hideHeader = false,
  onFocus,
  onClose,
  onMinimize,
  onToggleMaximize,
  children,
}: DesktopWindowProps) {
  const [pos, setPos] = useState(initialOffset);
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(
    null
  );

  const handleHeaderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isMaximized) return;
    if ((e.target as HTMLElement).closest("button")) return;
    onFocus();
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: pos.x,
      origY: pos.y,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleHeaderPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    setPos({
      x: Math.max(-240, Math.min(window.innerWidth - 200, dragRef.current.origX + dx)),
      y: Math.max(28, Math.min(window.innerHeight - 120, dragRef.current.origY + dy)),
    });
  };

  const handleHeaderPointerUp = () => {
    dragRef.current = null;
  };

  const topOffset = isMobile && isMaximized ? 0 : 28;
  const frameStyle = isMaximized
    ? {
        top: topOffset,
        left: 0,
        right: 0,
        bottom: 0,
        width: "100vw",
        height: topOffset === 0 ? "100dvh" : "calc(100dvh - 28px)",
        borderRadius: 0,
        zIndex,
      }
    : {
        top: pos.y,
        left: pos.x,
        width: `min(${defaultSize.width}px, calc(100vw - 16px))`,
        height: `min(${defaultSize.height}px, calc(100dvh - 116px))`,
        borderRadius: 14,
        zIndex,
      };

  return (
    <motion.section
      initial={{ opacity: 0, scale: 0.96, y: 12 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.95, y: 16 }}
      transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
      onPointerDown={onFocus}
      style={frameStyle}
      className={`dory-window fixed flex flex-col overflow-hidden ${
        !isFocused ? "dory-window-unfocused" : ""
      }`}
      aria-label={title}
    >
      {!hideHeader && (
        <div
          onPointerDown={handleHeaderPointerDown}
          onPointerMove={handleHeaderPointerMove}
          onPointerUp={handleHeaderPointerUp}
          onDoubleClick={onToggleMaximize}
          className="flex h-10 shrink-0 cursor-default touch-none items-center justify-between border-b border-white/10 bg-[#141925]/85 px-3.5"
        >
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={onClose}
              aria-label={`Cerrar ${title}`}
              className="group flex h-7 w-7 items-center justify-center rounded-full"
            >
              <span className="h-3 w-3 rounded-full bg-[#ff5f57] ring-1 ring-black/25 transition group-hover:brightness-95" />
            </button>
            <button
              type="button"
              onClick={onMinimize}
              aria-label={`Minimizar ${title}`}
              className="group flex h-7 w-7 items-center justify-center rounded-full"
            >
              <span className="h-3 w-3 rounded-full bg-[#febc2e] ring-1 ring-black/25 transition group-hover:brightness-95" />
            </button>
            <button
              type="button"
              onClick={onToggleMaximize}
              aria-label={isMaximized ? `Restaurar ${title}` : `Maximizar ${title}`}
              className="group flex h-7 w-7 items-center justify-center rounded-full"
            >
              <span className="h-3 w-3 rounded-full bg-[#28c840] ring-1 ring-black/25 transition group-hover:brightness-95" />
            </button>
          </div>
          <span className="pointer-events-none text-[12.5px] font-semibold text-white/85">
            {title}
          </span>
          <div className="w-12" />
        </div>
      )}
      <div className="relative min-h-0 flex-1 overflow-hidden">{children}</div>
    </motion.section>
  );
}
