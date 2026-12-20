import { useRemote } from "@vitals/app/connection/useRemote.ts";
import { isLink } from "@vitals/app/features/clips/format.ts";
import { useStore } from "@vitals/app/state/useStore.ts";
import * as Clipboard from "expo-clipboard";
import { Pressable, StyleSheet, View } from "react-native";
import Animated, { Easing, FadeOut, SlideInDown } from "react-native-reanimated";

import { Icon } from "../../kit/Icon.tsx";
import { Txt } from "../../kit/Text.tsx";
import { radius, useTheme } from "../../kit/theme.ts";
import { phoneCopy, sendPastedImage, sendText } from "../../lib/phoneCopies.ts";
import { useAccess } from "../../lib/remote.ts";

const DONE = "On your Mac's clipboard. Paste with ⌘V.";
const IN_MS = 240;
const OUT_MS = 160;

/** Takes a 40 dp control to a 48 dp target, and no further sideways than half the 12 dp gap. */
const SLOP = { top: 4, bottom: 4, left: 6, right: 6 } as const;

const preview = (text: string): string => text.replace(/^https?:\/\//, "").replace(/\s+/g, " ");

/** Above the tabs when this phone copied something: what it was, and one tap to send it to the Mac. */
export function CopyStrip() {
  const remote = useRemote();
  const theme = useTheme();
  const copy = useStore(phoneCopy);
  const access = useAccess();
  if (!access.operate || copy === null || (copy._tag === "Unread" && !Clipboard.isPasteButtonAvailable)) return null;
  const title = copy._tag === "Unread" ? "You copied something" : isLink(copy.text) ? "You copied a link" : "You copied text";
  const detail = copy._tag === "Unread" ? "Paste it to send it to your Mac" : preview(copy.text);
  return (
    <Animated.View
      entering={SlideInDown.duration(IN_MS).easing(Easing.out(Easing.cubic))}
      exiting={FadeOut.duration(OUT_MS)}
      accessibilityRole="alert"
      style={[styles.strip, { backgroundColor: theme.surface, borderColor: theme.line }]}
    >
      <Icon name="clipboardText" size={18} color={theme.brand} />
      <View style={styles.text}>
        <Txt variant="label" lines={1}>{title}</Txt>
        <Txt variant="caption" tone="text3" lines={1}>{detail}</Txt>
      </View>
      {copy._tag === "Unread" ? (
        <Clipboard.ClipboardPasteButton
          style={styles.paste}
          backgroundColor={theme.surface2}
          foregroundColor={theme.text}
          cornerStyle="capsule"
          displayMode="iconAndLabel"
          acceptedContentTypes={["plain-text", "url", "image"]}
          imageOptions={{ format: "png" }}
          onPress={(data) => void (data.type === "text" ? sendText(remote, data.text, DONE) : sendPastedImage(remote, data.data, DONE))}
        />
      ) : (
        <Pressable onPress={() => void sendText(remote, copy.text, DONE)} accessibilityRole="button" hitSlop={SLOP} style={[styles.pill, { backgroundColor: theme.brand }]}>
          <Txt variant="label" style={{ color: theme.onBrand }}>Send to Mac</Txt>
        </Pressable>
      )}
      <Pressable onPress={() => phoneCopy.set(null)} accessibilityRole="button" accessibilityLabel="Dismiss" hitSlop={SLOP} style={[styles.round, { backgroundColor: theme.surface2 }]}>
        <Icon name="x" size={16} color={theme.text} />
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  strip: { flexDirection: "row", alignItems: "center", gap: 12, marginHorizontal: 12, padding: 12, borderRadius: radius.l, borderWidth: StyleSheet.hairlineWidth },
  text: { flex: 1, gap: 1 },
  pill: { minHeight: 40, paddingHorizontal: 14, borderRadius: radius.full, alignItems: "center", justifyContent: "center" },
  round: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" },
  paste: { width: 96, height: 40 },
});
