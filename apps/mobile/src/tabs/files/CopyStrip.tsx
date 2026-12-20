import { useRemote } from "@vitals/app/connection/useRemote.ts";
import { isLink } from "@vitals/app/features/clips/format.ts";
import { useStore } from "@vitals/app/state/useStore.ts";
import * as Clipboard from "expo-clipboard";
import { Pressable, StyleSheet, View } from "react-native";

import { Icon } from "../../kit/Icon.tsx";
import { Txt } from "../../kit/Text.tsx";
import { Button } from "../../kit/parts.tsx";
import { useTheme } from "../../kit/theme.ts";
import { Dock } from "../../kit/toast.tsx";
import { phoneCopy, sendPastedImage, sendText } from "../../lib/phoneCopies.ts";
import { useAccess } from "../../lib/remote.ts";

const DONE = "On your Mac's clipboard. Paste with ⌘V.";

/** Takes a 40 dp control to a 48 dp target, and no further sideways than half the 12 dp gap. */
const SLOP = { top: 4, bottom: 4, left: 6, right: 6 } as const;

const preview = (text: string): string => text.replace(/^https?:\/\//, "").replace(/\s+/g, " ");

/** In the dock above the tabs when this phone copied something: what it was, and one tap to send it to the Mac. */
export function CopyStrip() {
  const remote = useRemote();
  const theme = useTheme();
  const copy = useStore(phoneCopy);
  const access = useAccess();
  if (!access.operate || copy === null || (copy._tag === "Unread" && !Clipboard.isPasteButtonAvailable)) return null;
  const title = copy._tag === "Unread" ? "You copied something" : isLink(copy.text) ? "You copied a link" : "You copied text";
  const detail = copy._tag === "Unread" ? "Paste it to send it to your Mac" : preview(copy.text);
  return (
    <Dock>
      <View accessibilityRole="alert" style={styles.strip}>
        <Icon name="clipboardText" size={22} color={theme.brandText} />
        <View style={styles.text}>
          <Txt variant="label" lines={1}>{title}</Txt>
          <Txt variant="footnote" tone="text3" lines={1}>{detail}</Txt>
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
          <Button size="md" grow={false} label="Send to Mac" onPress={() => void sendText(remote, copy.text, DONE)} />
        )}
        <Pressable onPress={() => phoneCopy.set(null)} accessibilityRole="button" accessibilityLabel="Dismiss" hitSlop={SLOP} style={[styles.round, { backgroundColor: theme.surface2 }]}>
          <Icon name="x" size={16} color={theme.text} />
        </Pressable>
      </View>
    </Dock>
  );
}

const styles = StyleSheet.create({
  strip: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 48 },
  text: { flex: 1, gap: 2 },
  round: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" },
  paste: { width: 96, height: 40 },
});
