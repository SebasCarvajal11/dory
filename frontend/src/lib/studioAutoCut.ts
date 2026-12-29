export type AutoCutStyleId = "natural" | "balanced" | "snappy";

export interface AutoCutStylePreset {
  id: AutoCutStyleId;
  label: string;
  desc: string;
  minSilence: number;
  leadPad: number;
  tailPad: number;
  minKeep: number;
  microFade: number;
  punchInScale: number;
  keepPauseBreath: number; // keeps a tiny natural breath inside long silences when > 0
}

export const AUTO_CUT_PRESETS: AutoCutStylePreset[] = [
  {
    id: "natural",
    label: "Natural",
    desc: "Clases y familia · conserva aire",
    minSilence: 0.72,
    leadPad: 0.12,
    tailPad: 0.22,
    minKeep: 0.45,
    microFade: 0.045,
    punchInScale: 1.0,
    keepPauseBreath: 0.22,
  },
  {
    id: "balanced",
    label: "Equilibrado",
    desc: "YouTube y tutoriales · fluido",
    minSilence: 0.50,
    leadPad: 0.09,
    tailPad: 0.17,
    minKeep: 0.40,
    microFade: 0.035,
    punchInScale: 1.07,
    keepPauseBreath: 0.12,
  },
  {
    id: "snappy",
    label: "Dinámico",
    desc: "TikTok y Reels · ágil",
    minSilence: 0.36,
    leadPad: 0.06,
    tailPad: 0.11,
    minKeep: 0.32,
    microFade: 0.025,
    punchInScale: 1.11,
    keepPauseBreath: 0.0,
  },
];

export function getAutoCutPreset(id: AutoCutStyleId): AutoCutStylePreset {
  return AUTO_CUT_PRESETS.find((p) => p.id === id) ?? AUTO_CUT_PRESETS[1];
}
