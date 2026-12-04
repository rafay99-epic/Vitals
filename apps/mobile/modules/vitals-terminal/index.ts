import { Platform } from "react-native";
import { getHostComponent } from "react-native-nitro-modules";

import config from "./nitrogen/generated/shared/json/VitalsTerminalConfig.json";
import type { TerminalMethods, TerminalProps, TerminalTheme, VitalsTerminal } from "./specs/VitalsTerminal.nitro.ts";

export type { TerminalTheme };

/** The rendered view's methods, from its `hybridRef`. */
export type TerminalSurfaceHandle = VitalsTerminal;

/** The native terminal (Android). Wrap callback props with `callback` from react-native-nitro-modules. Null elsewhere. */
export const TerminalSurface = Platform.OS === "android" ? getHostComponent<TerminalProps, TerminalMethods>("VitalsTerminal", () => config) : null;
