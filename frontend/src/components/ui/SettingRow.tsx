import { createContext, useId, type ReactNode } from "react";

export const SettingRowTitleContext = createContext<string | undefined>(undefined);

interface SettingRowProps {
  icon?: ReactNode;
  title: string;
  subtitle?: string;
  right?: ReactNode;
  onClick?: () => void;
}

export function SettingRow({ icon, title, subtitle, right, onClick }: SettingRowProps) {
  const titleId = useId();
  const interactive = Boolean(onClick);
  const Tag = interactive ? "button" : "div";

  return (
    <SettingRowTitleContext.Provider value={titleId}>
      <Tag
        type={interactive ? "button" : undefined}
        onClick={onClick}
        className={`w-full min-h-[52px] flex items-center justify-between gap-4 px-4 py-2.5 text-left transition-colors ${
          interactive ? "hover:bg-[var(--bg-surface-hover)] cursor-pointer" : ""
        }`}
      >
        <div className="flex items-center gap-3 min-w-0">
          {icon && (
            <span className="aura-badge w-[28px] h-[28px] flex items-center justify-center shrink-0">
              {icon}
            </span>
          )}
          <div className="min-w-0">
            <div
              id={titleId}
              className="text-[13px] font-medium leading-tight text-[var(--text-primary)] truncate"
            >
              {title}
            </div>
            {subtitle && (
              <div className="text-[11.5px] leading-snug text-[var(--text-tertiary)] truncate mt-[2px]">
                {subtitle}
              </div>
            )}
          </div>
        </div>
        {right && <div className="shrink-0 flex items-center gap-2">{right}</div>}
      </Tag>
    </SettingRowTitleContext.Provider>
  );
}
