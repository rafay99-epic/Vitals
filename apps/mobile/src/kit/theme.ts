import { Store } from "@vitals/client-runtime";
import { KEYCHAIN_OPTIONS } from "@vitals/app/persistence/credentials.ts";
import { useStore } from "@vitals/app/state/useStore.ts";
import * as SecureStore from "expo-secure-store";
import { Appearance as SystemAppearance, type ColorSchemeName, useColorScheme } from "react-native";

const dark = {
  bg: "#000000",
  surface: "#181818",
  surface2: "#272727",
  selected: "#313131",
  line: "#3C3C3C",
  line2: "#4A4A4A",
  text: "#F5F5F5",
  text2: "#C9C9C9",
  text3: "#A3A3A3",
  textDisabled: "#858585",
  // A kept reading the Mac can't confirm now: grey, but still body-text readable (4.5:1), unlike a disabled control.
  textStale: "#8C8C8C",
  textInverted: "#000000",
  brand: "#3DDC97",
  brandText: "#68E4AE",
  brandSubtle: "#175439",
  success: "#61D398",
  successSubtle: "#0E3420",
  warning: "#FFD56A",
  warningSubtle: "#423411",
  warningBorder: "#FFE090",
  error: "#FF6A5C",
  errorSubtle: "#42141C",
  errorBorder: "#FF6A5C",
  info: "#8FB1FF",
  infoSubtle: "#1D2842",
  inverted: "#FFFFFF",
  knob: "#FFFFFF",
  knobOff: "#FFFFFF",
  // Marks drawn over photos and thumbnails: white in both themes.
  onImage: "#FFFFFF",
  onBrand: "#000000",
  // The selected segment is the raised part in both themes: a lighter thumb with a ring.
  segment: "#444444",
  progress: "#F5F5F5",
  badge: "#C62828",
  ring: "#777777",
  switchOn: "#3DDC97",
  switchOff: "#6B6B6B",
  toast: "#272727",
  scrim: "rgba(0,0,0,0.6)",
  chart: { cpu: "#5CF2A6", gpu: "#F2EC6B", memory: "#FF6B8B", temperature: "#FFB45C", fans: "#74D4FF", battery: "#C8A8FF", power: "#6F9BFF", network: "#B9C4D0" },
} as const;

type Palette = { readonly [K in keyof typeof dark]: K extends "chart" ? { readonly [C in keyof (typeof dark)["chart"]]: string } : string };

const light: Palette = {
  bg: "#FFFFFF",
  surface: "#F5F5F5",
  surface2: "#E6E6E6",
  selected: "#C9C9C9",
  line: "#C4C4C4",
  line2: "#C9C9C9",
  text: "#000000",
  text2: "#3D3D3D",
  text3: "#616161",
  textDisabled: "#757575",
  textStale: "#686868",
  textInverted: "#FFFFFF",
  brand: "#1D6A48",
  brandText: "#1D6A48",
  brandSubtle: "#C5F4E0",
  success: "#1E7A4C",
  successSubtle: "#D6F4E5",
  warning: "#8F5A00",
  warningSubtle: "#FFF4D9",
  warningBorder: "#AD892C",
  error: "#B71C1C",
  errorSubtle: "#FFDBE2",
  errorBorder: "#B71C1C",
  info: "#3F5C9E",
  infoSubtle: "#E2EBFF",
  inverted: "#000000",
  // A white knob in both states, on the deep green track when on and a 4.5:1 grey track when off, so off reads as the
  // quieter state in both themes.
  knob: "#FFFFFF",
  knobOff: "#FFFFFF",
  onImage: "#FFFFFF",
  onBrand: "#FFFFFF",
  segment: "#FFFFFF",
  progress: "#000000",
  badge: "#B71C1C",
  ring: "#767676",
  switchOn: "#1D6A48",
  switchOff: "#767676",
  toast: "#1F1F1F",
  scrim: "rgba(0,0,0,0.35)",
  chart: { cpu: "#0E8F57", gpu: "#8A7F00", memory: "#C2244B", temperature: "#B05E00", fans: "#0577AD", battery: "#6A3FC2", power: "#2453C7", network: "#4D5866" },
};

export type Theme = Palette & { readonly scheme: "dark" | "light" };

export type Appearance = "system" | "light" | "dark";

const KEY = "vitals.remote.appearance";

export const appearance = new Store<Appearance>("system");

/**
 * Hands the choice to the phone, so what it draws for the app (dialogs, the keyboard, the iOS tab bar) matches the
 * app's own colors. Following the phone clears the dark style the app config starts with.
 */
const applyToPhone = (): void => {
  const choice = appearance.get();
  SystemAppearance.setColorScheme(choice === "system" ? "unspecified" : choice);
};
applyToPhone();
appearance.subscribe(applyToPhone);

let chosen = false;

void SecureStore.getItemAsync(KEY, KEYCHAIN_OPTIONS)
  .then((value) => {
    if (!chosen && (value === "light" || value === "dark" || value === "system")) appearance.set(value);
  })
  .catch(() => undefined);

export const setAppearance = (next: Appearance): void => {
  chosen = true;
  appearance.set(next);
  void SecureStore.setItemAsync(KEY, next, KEYCHAIN_OPTIONS).catch(() => undefined);
};

export const themes = { dark: { ...dark, scheme: "dark" }, light: { ...light, scheme: "light" } } as const satisfies Record<"dark" | "light", Theme>;

const schemeOf = (choice: Appearance, system: ColorSchemeName | null | undefined): "dark" | "light" => (choice === "system" ? (system === "light" ? "light" : "dark") : choice);

export const useTheme = (): Theme => {
  const system = useColorScheme();
  const choice = useStore(appearance);
  return themes[schemeOf(choice, system)];
};

/** The theme right now, outside React: for native surfaces such as the reload screen. */
export const currentTheme = (): Theme => themes[schemeOf(appearance.get(), SystemAppearance.getColorScheme())];

export const radius = { s: 8, m: 12, l: 16, xl: 24, full: 9999 } as const;
