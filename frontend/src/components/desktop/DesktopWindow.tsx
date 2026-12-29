import { useEffect, useRef, useState, type ReactNode } from "react";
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

  // Keep floating windows inside the viewport after rotation / resize
  useEffect(() => {
    const clampPos = () => {
      setPos((prev) => {
        const winW = Math.min(defaultSize.width, window.innerWidth - 16);
        const maxX = Math.max(8, window.innerWidth - Math.min(winW, window.innerWidth - 16) - 8);
        const minY = 34;
        const maxY = Math.max(minY, window.innerHeight - 130);
        const nx = Math.max(8, Math.min(maxX, prev.x));
        const ny = Math.max(minY, Math.min(maxY, prev.y));
        if (nx === prev.x && ny === prev.y) return prev;
        return { x: nx, y: ny };
      });
    };
    window.addEventListener("resize", clampPos);
    return () => window.removeEventListener("resize", clampPos);
  }, [defaultSize.width]);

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
        top: topOffset === 0 ? 0 : "calc(28px + env(safe-area-inset-top, 0px))",
        left: 0,
        right: 0,
        bottom: 0,
        height:
          topOffset === 0
            ? "100dvh"
            : "calc(100dvh - 28px - env(safe-area-inset-top, 0px))",
        borderRadius: 0,
        zIndex,
      }
    : {
        top: pos.y,
        left: Math.max(8, Math.min(pos.x, Math.max(8, window.innerWidth - Math.min(defaultSize.width, window.innerWidth - 16) - 8))),
        width: `min(${defaultSize.width}px, calc(100vw - 16px))`,
        height: `min(${defaultSize.height}px, calc(100dvh - 116px - env(safe-area-inset-top, 0px)))`,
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
          style={
            isMobile && isMaximized
              ? {
                  paddingTop: "env(safe-area-inset-top, 0px)",
                  height: "calc(44px + env(safe-area-inset-top, 0px))",
                  paddingLeft: "max(12px, env(safe-area-inset-left, 0px))",
                  paddingRight: "max(12px, env(safe-area-inset-right, 0px))",
                }
              : undefined
          }
          className="flex h-10 shrink-0 cursor-default touch-none items-center justify-between border-b border-white/10 bg-[#141925]/85 px-3.5"
        >
          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              onClick={onClose}
              aria-label={`Cerrar ${title}`}
              className="group flex h-8 w-8 sm:h-7 sm:w-7 items-center justify-center rounded-full"
            >
              <span className="h-3 w-3 rounded-full bg-[#ff5f57] ring-1 ring-black/25 transition group-hover:brightness-95" />
            </button>
            <button
              type="button"
              onClick={onMinimize}
              aria-label={`Minimizar ${title}`}
              className="group flex h-8 w-8 sm:h-7 sm:w-7 items-center justify-center rounded-full"
            >
              <span className="h-3 w-3 rounded-full bg-[#febc2e] ring-1 ring-black/25 transition group-hover:brightness-95" />
            </button>
            {!isMobile && (
              <button
                type="button"
                onClick={onToggleMaximize}
                aria-label={isMaximized ? `Restaurar ${title}` : `Maximizar ${title}`}
                className="group flex h-7 w-7 items-center justify-center rounded-full"
              >
                <span className="h-3 w-3 rounded-full bg-[#28c840] ring-1 ring-black/25 transition group-hover:brightness-95" />
              </button>
            )}
          </div>
          <span className="pointer-events-none truncate px-2 text-[12.5px] font-semibold text-white/85">
            {title}
          </span>
          <div className={isMobile ? "w-16 shrink-0" : "w-12 shrink-0"} />
        </div>
      )}
      <div className="relative min-h-0 flex-1 overflow-hidden">{children}</div>
    </motion.section>
  );
}
