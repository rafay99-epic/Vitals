import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { T } from "./Text.tsx";
import { Tap } from "./Tap.tsx";
import { sheet } from "../kit/sheet.tsx";
import { color } from "./tokens.ts";

export { sheet, SheetHost } from "../kit/sheet.tsx";

/** Title block at the top of a sheet. */
export function SheetHeader({ title, detail }: { readonly title: string; readonly detail?: string | undefined }) {
  return (
    <View style={styles.header}>
      <T v="heading" accessibilityRole="header">
        {title}
      </T>
      {detail === undefined ? null : (
        <T v="small" style={styles.detail}>
          {detail}
        </T>
      )}
    </View>
  );
}

/** Quiet text button at the bottom of a sheet. Closes it by default. */
export function SheetCancel({ label = "Cancel", onPress = sheet.close }: { readonly label?: string; readonly onPress?: () => void }) {
  return (
    <Tap onPress={onPress} accessibilityRole="button" style={styles.cancel}>
      <T v="body" color={color.dim}>
        {label}
      </T>
    </Tap>
  );
}

/** Padded body text inside a sheet. */
export function SheetNote({ children }: { readonly children: ReactNode }) {
  return (
    <T v="body" color={color.ink2} style={styles.note}>
      {children}
    </T>
  );
}

const styles = StyleSheet.create({
  header: { paddingHorizontal: 20, paddingBottom: 14 },
  detail: { marginTop: 4 },
  cancel: { alignItems: "center", paddingVertical: 14 },
  note: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 14 },
});
