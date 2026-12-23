import type { MemoryPressure, ThermalState } from "@vitals/contracts";

import type { Tone } from "../kit/Text.tsx";

type Word = { readonly word: string; readonly tone: Tone };

/** How full memory is, in the same words on the Memory screen, in Alerts and in alert rules. */
export const PRESSURE: Record<MemoryPressure, Word> = {
  normal: { word: "Normal", tone: "text" },
  warning: { word: "Tight", tone: "warning" },
  critical: { word: "Full", tone: "error" },
};

/** How hot the Mac runs, in the same words on the Temperature screen, in Alerts and in alert rules. */
export const HEAT: Record<ThermalState, Word> = {
  nominal: { word: "Cool", tone: "text" },
  fair: { word: "Warm", tone: "text" },
  serious: { word: "Hot", tone: "warning" },
  critical: { word: "Too hot", tone: "error" },
};
