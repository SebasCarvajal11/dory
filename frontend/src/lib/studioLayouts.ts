import type { StudioClip, StudioMask, StudioProject } from "../types/studio";

export interface LayoutPreset {
  id: string;
  label: string;
  group: "pip" | "split" | "grid";
  patch: Partial<Pick<StudioClip, "posX" | "posY" | "scale" | "mask" | "cropX" | "cropY" | "cropW" | "cropH">>;
}

const RESET_CROP = { cropX: 0, cropY: 0, cropW: 1, cropH: 1 };

export const LAYOUT_PRESETS: LayoutPreset[] = [
  { id: "full", label: "Lleno", group: "pip", patch: { posX: 50, posY: 50, scale: 1, mask: "none" as StudioMask, ...RESET_CROP } },
  { id: "pip-tl", label: "PiP ↖", group: "pip", patch: { posX: 20, posY: 20, scale: 0.34, mask: "rounded" as StudioMask, ...RESET_CROP } },
  { id: "pip-tr", label: "PiP ↗", group: "pip", patch: { posX: 80, posY: 20, scale: 0.34, mask: "rounded" as StudioMask, ...RESET_CROP } },
  { id: "pip-bl", label: "PiP ↙", group: "pip", patch: { posX: 20, posY: 80, scale: 0.34, mask: "rounded" as StudioMask, ...RESET_CROP } },
  { id: "pip-br", label: "PiP ↘", group: "pip", patch: { posX: 80, posY: 80, scale: 0.34, mask: "rounded" as StudioMask, ...RESET_CROP } },
  { id: "pip-circle", label: "Cara ●", group: "pip", patch: { posX: 81, posY: 79, scale: 0.28, mask: "circle" as StudioMask, ...RESET_CROP } },
  { id: "split-l", label: "Mitad Izq", group: "split", patch: { posX: 25, posY: 50, scale: 0.5, mask: "none" as StudioMask, ...RESET_CROP } },
  { id: "split-r", label: "Mitad Der", group: "split", patch: { posX: 75, posY: 50, scale: 0.5, mask: "none" as StudioMask, ...RESET_CROP } },
  { id: "split-t", label: "Arriba", group: "split", patch: { posX: 50, posY: 25, scale: 1, mask: "none" as StudioMask, cropX: 0, cropY: 0.25, cropW: 1, cropH: 0.5 } },
  { id: "split-b", label: "Abajo", group: "split", patch: { posX: 50, posY: 75, scale: 1, mask: "none" as StudioMask, cropX: 0, cropY: 0.25, cropW: 1, cropH: 0.5 } },
  { id: "grid-1", label: "2×2 ①", group: "grid", patch: { posX: 25, posY: 25, scale: 0.5, mask: "none" as StudioMask, ...RESET_CROP } },
  { id: "grid-2", label: "2×2 ②", group: "grid", patch: { posX: 75, posY: 25, scale: 0.5, mask: "none" as StudioMask, ...RESET_CROP } },
  { id: "grid-3", label: "2×2 ③", group: "grid", patch: { posX: 25, posY: 75, scale: 0.5, mask: "none" as StudioMask, ...RESET_CROP } },
  { id: "grid-4", label: "2×2 ④", group: "grid", patch: { posX: 75, posY: 75, scale: 0.5, mask: "none" as StudioMask, ...RESET_CROP } },
];

export function adaptProjectForAspect(
  project: StudioProject,
  targetAspect: StudioProject["aspect"]
): StudioProject {
  if (targetAspect === project.aspect) return project;
  const isPortrait = targetAspect === "9:16" || targetAspect === "4:5";
  const wasPortrait = project.aspect === "9:16" || project.aspect === "4:5";
  return {
    ...project,
    aspect: targetAspect,
    clips: project.clips.map((c) => {
      if (c.kind === "text") {
        // Keep titles comfortably inside safe margins and scale symmetrically when toggling portrait <-> landscape
        const posX = Math.max(12, Math.min(88, c.posX));
        const posY = isPortrait ? Math.max(14, Math.min(78, c.posY)) : Math.max(10, Math.min(86, c.posY));
        const fontSize =
          isPortrait && !wasPortrait
            ? Math.max(14, Math.min(96, Math.round(c.fontSize * 0.85)))
            : !isPortrait && wasPortrait
              ? Math.max(14, Math.min(96, Math.round(c.fontSize / 0.85)))
              : c.fontSize;
        return { ...c, posX, posY, fontSize };
      }
      if ((c.kind === "video" || c.kind === "image") && c.trackId !== "v1") {
        return {
          ...c,
          posX: Math.max(15, Math.min(85, c.posX)),
          posY: Math.max(15, Math.min(82, c.posY)),
        };
      }
      return c;
    }),
  };
}

export function canPunchInSafely(clip: StudioClip, aspect: StudioProject["aspect"]): boolean {
  if (aspect === "original" || !clip.sourceWidth || !clip.sourceHeight) return true;
  const frameIsPortrait = aspect === "9:16" || aspect === "4:5";
  const srcIsPortrait = clip.sourceHeight > clip.sourceWidth;
  return frameIsPortrait === srcIsPortrait;
}

export interface BatchExportOptions {
  aspects: StudioProject["aspect"][];
  includeThumbnail: boolean;
  includeSrt: boolean;
}
