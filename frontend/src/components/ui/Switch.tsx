import { useContext } from "react";
import { motion } from "motion/react";
import { SPRING_SNAPPY } from "../../lib/motion";
import { SettingRowTitleContext } from "./SettingRow";

interface SwitchProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  label?: string;
  labelledBy?: string;
}

export function Switch({ checked, onChange, disabled = false, label, labelledBy }: SwitchProps) {
  const rowTitleId = useContext(SettingRowTitleContext);
  const resolvedLabelledBy = label ? undefined : (labelledBy ?? rowTitleId);

  return (
    <motion.button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      aria-labelledby={resolvedLabelledBy}
      disabled={disabled}
      whileTap={disabled ? undefined : { scale: 0.94 }}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-[24px] w-[40px] shrink-0 items-center rounded-full border p-[3px] transition-colors duration-150 ${
        checked ? "justify-end" : "justify-start"
      } ${disabled ? "opacity-40 cursor-not-allowed" : "cursor-pointer"}`}
      style={{
        background: checked ? "var(--accent)" : "var(--bg-subtle-strong)",
        borderColor: checked ? "transparent" : "var(--border-hairline)",
      }}
    >
      <motion.span
        layout
        transition={SPRING_SNAPPY}
        className="pointer-events-none inline-block h-[16px] w-[16px] rounded-full bg-white shadow-[0_1px_3px_rgba(0,0,0,0.34)]"
      />
    </motion.button>
  );
}
