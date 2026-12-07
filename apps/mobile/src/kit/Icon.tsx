import { Canvas, Path, Skia, type SkPath } from "@shopify/react-native-skia";
import { memo } from "react";

import { ICONS, type IconName } from "./icons.ts";

const cache = new Map<IconName, SkPath | null>();

const pathFor = (name: IconName): SkPath | null => {
  const hit = cache.get(name);
  if (hit !== undefined) return hit;
  const parsed = Skia.Path.MakeFromSVGString(ICONS[name]);
  cache.set(name, parsed);
  return parsed;
};

type Props = { readonly name: IconName; readonly size?: number; readonly color: string };

export const Icon = memo(function Icon({ name, size = 22, color }: Props) {
  const path = pathFor(name);
  if (path === null) return null;
  return (
    <Canvas key={color} style={{ width: size, height: size }} pointerEvents="none">
      <Path path={path} color={color} transform={[{ scale: size / 256 }]} />
    </Canvas>
  );
});

export type { IconName };
