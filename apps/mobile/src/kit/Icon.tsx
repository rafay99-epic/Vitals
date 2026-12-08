import { Image } from "expo-image";
import { memo } from "react";

import { ICONS, type IconName } from "./icons.ts";

const sources = new Map<string, { readonly uri: string }>();

/**
 * One Phosphor glyph as an SVG the image view draws and caches natively. A Skia canvas per icon
 * had to rebuild its surface every time a tab came back, so icons blinked out and in.
 */
const sourceFor = (name: IconName, color: string): { readonly uri: string } => {
  const key = `${name}|${color}`;
  const hit = sources.get(key);
  if (hit !== undefined) return hit;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256"><path fill="${color}" d="${ICONS[name]}"/></svg>`;
  // Base64, not a utf8 data URI: Android's image loader only reads the base64 form.
  const source = { uri: `data:image/svg+xml;base64,${btoa(svg)}` };
  sources.set(key, source);
  return source;
};

type Props = { readonly name: IconName; readonly size?: number; readonly color: string };

export const Icon = memo(function Icon({ name, size = 22, color }: Props) {
  return <Image source={sourceFor(name, color)} style={{ width: size, height: size }} contentFit="contain" cachePolicy="memory" transition={null} pointerEvents="none" accessible={false} />;
});

export type { IconName };
