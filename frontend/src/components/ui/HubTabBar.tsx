import { LayoutGroup, motion } from "motion/react";
import { SPRING_DETENT } from "../../lib/motion";
import type { HubSubTab } from "../../lib/navigation";
import type { RouteId } from "../../types/system";

interface HubTabBarProps {
  hubId: string;
  tabs: HubSubTab[];
  active: RouteId;
  onSelect: (route: RouteId) => void;
}

export function HubTabBar({ hubId, tabs, active, onSelect }: HubTabBarProps) {
  return (
    <LayoutGroup id={`hub-tabs-${hubId}`}>
      <div
        role="tablist"
        aria-label="Subsecciones"
        className="flex items-center gap-1 border-b border-[var(--border-subtle)] mb-5 overflow-x-auto no-scrollbar"
      >
        {tabs.map((tab) => {
          const isActive = tab.route === active;
          return (
            <button
              key={tab.route}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => onSelect(tab.route)}
              className={`relative px-3.5 py-2.5 text-[12.5px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                isActive
                  ? "text-[var(--text-primary)]"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              {tab.label}
              {isActive && (
                <motion.span
                  layoutId={`hub-tab-indicator-${hubId}`}
                  transition={SPRING_DETENT}
                  aria-hidden="true"
                  className="absolute inset-x-2 bottom-0 h-[2px] rounded-full bg-[var(--accent)]"
                />
              )}
            </button>
          );
        })}
      </div>
    </LayoutGroup>
  );
}
