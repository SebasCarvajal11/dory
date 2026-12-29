import type { Transition } from "motion/react";

/** Critically damped optical detent — tabs, sidebar rail, segmented pills */
export const SPRING_DETENT: Transition = {
  type: "spring",
  stiffness: 480,
  damping: 38,
  mass: 0.78,
};

/** Snappy tactile micro-response — switches, buttons, active indicators */
export const SPRING_SNAPPY: Transition = {
  type: "spring",
  stiffness: 560,
  damping: 36,
  mass: 0.65,
};

/** Dialogs, command palette, and floating studio popovers */
export const SPRING_DIALOG: Transition = {
  type: "spring",
  stiffness: 420,
  damping: 34,
  mass: 0.85,
};

/** Fast, confident exits (always faster than entrances) */
export const EASE_EXIT: Transition = {
  duration: 0.12,
  ease: [0.4, 0, 1, 1],
};

export const EASE_ENTER: Transition = {
  duration: 0.18,
  ease: [0.16, 1, 0.3, 1],
};

export const VIEW_TRANSITION = {
  initial: { opacity: 0, y: 4 },
  animate: { opacity: 1, y: 0, transition: EASE_ENTER },
};

export const POPOVER_MOTION = {
  initial: { opacity: 0, scale: 0.96, y: -4 },
  animate: { opacity: 1, scale: 1, y: 0, transition: SPRING_SNAPPY },
  exit: { opacity: 0, scale: 0.97, y: -2, transition: EASE_EXIT },
};
