import type { ReactNode } from "react";
import { Platform, Text, type TextStyle } from "react-native";

import { type Theme, useTheme } from "./theme.ts";

/** One footnote line, for rows that reserve room for lines that arrive later (time left on a transfer). */
export const FOOTNOTE_LINE = Platform.OS === "ios" ? 18 : 20;

/** The body size, for text inputs that must match the rows around them. */
export const BODY_SIZE = Platform.OS === "ios" ? 17 : 16;

const variants = {
  hero: { fontSize: 36, lineHeight: 40, fontWeight: "700" },
  display: { fontSize: 48, lineHeight: 52, fontWeight: "700" },
  value: { fontSize: 30, lineHeight: 36, fontWeight: "700" },
  large: { fontSize: 22, lineHeight: 28, fontWeight: "700" },
  title: { fontSize: 18, lineHeight: 24, fontWeight: "700" },
  body: { fontSize: BODY_SIZE, lineHeight: 22, fontWeight: "400" },
  bodyStrong: { fontSize: Platform.OS === "ios" ? 17 : 16, lineHeight: 22, fontWeight: "600" },
  // Buttons and actions: body size, told apart by weight, so the scale has no 15 sp step between 14 and 16.
  label: { fontSize: BODY_SIZE, lineHeight: 22, fontWeight: "600" },
  // Details under 16 sp titles: 14 on Android (Material body-medium) so the step to the title stays readable; 13 on iOS.
  footnote: { fontSize: Platform.OS === "ios" ? 13 : 14, lineHeight: Platform.OS === "ios" ? 18 : 20, fontWeight: "400" },
  // Labels over numbers: the same size as footnote, told apart by weight, so the small text is one step, not two.
  caption: { fontSize: Platform.OS === "ios" ? 13 : 14, lineHeight: Platform.OS === "ios" ? 18 : 20, fontWeight: "500" },
} as const satisfies Record<string, TextStyle>;

export type Variant = keyof typeof variants;

export type Tone = "text" | "text2" | "text3" | "textInverted" | "brandText" | "success" | "warning" | "error" | "info" | "textDisabled" | "textStale";

type Props = {
  readonly children: ReactNode;
  readonly variant?: Variant;
  readonly tone?: Tone;
  readonly lines?: number;
  readonly middle?: boolean;
  readonly align?: TextStyle["textAlign"];
  readonly tabular?: boolean;
  readonly style?: TextStyle;
  readonly accessibilityRole?: "header" | "text";
  readonly selectable?: boolean;
  /** Stops growing at 1.3x like the big numbers: for a unit set beside one, so "MB/s" never outgrows "1.7". */
  readonly capped?: boolean;
};

const toneColor = (theme: Theme, tone: Tone): string => theme[tone];

const BIG: ReadonlySet<Variant> = new Set(["hero", "display", "value"]);

/** Big numbers stop growing early so a tile still fits; reading text follows the phone's text size much further. */
const maxScale = (variant: Variant): number => (BIG.has(variant) ? 1.3 : 2);

export function Txt({ children, variant = "body", tone = "text", lines, middle = false, align, tabular = false, style, accessibilityRole, selectable, capped = false }: Props) {
  const theme = useTheme();
  return (
    <Text
      numberOfLines={lines}
      ellipsizeMode={middle ? "middle" : "tail"}
      maxFontSizeMultiplier={capped ? 1.3 : maxScale(variant)}
      accessibilityRole={accessibilityRole}
      selectable={selectable}
      style={[variants[variant], { color: toneColor(theme, tone), textAlign: align, fontVariant: tabular ? ["tabular-nums"] : undefined }, style]}
    >
      {children}
    </Text>
  );
}
