import { sessions } from "@vitals/app/connection/session.ts";
import { useSession } from "@vitals/app/connection/useRemote.ts";
import { useStore } from "@vitals/app/state/useStore.ts";
import { Modal, Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Button } from "./kit/parts.tsx";
import { SheetActions, SheetCancel, SheetTitle } from "./kit/sheet.tsx";
import { radius, useTheme } from "./kit/theme.ts";
import { useMac } from "./lib/remote.ts";

const hostOf = (baseUrl: string): string => {
  try {
    return new URL(baseUrl).host;
  } catch {
    return "a Mac on this Wi-Fi";
  }
};

function Replaces() {
  const mac = useMac();
  return <SheetTitle title="Pair with a different Mac?" detail={`This phone stops using ${mac?.name ?? "your Mac"}. Only go on if you just scanned a code on your own Mac.`} />;
}

/**
 * Asks before a pairing link from outside the app (the system camera, a web page) pairs this phone.
 * Over the pairing screens and the paired app alike, so it's a modal rather than a kit sheet,
 * which only exists inside the paired app.
 */
export function PairOffer() {
  const offer = useStore(sessions.offer);
  const { busy } = useStore(sessions.pairing);
  const session = useSession();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  if (offer === null) return null;
  const decline = () => sessions.declineOffer();
  return (
    <Modal transparent animationType="fade" statusBarTranslucent navigationBarTranslucent onRequestClose={decline}>
      <Pressable style={[StyleSheet.absoluteFill, { backgroundColor: theme.scrim }]} onPress={decline} accessibilityRole="button" accessibilityLabel="Cancel" />
      <View accessibilityViewIsModal style={[styles.panel, { backgroundColor: theme.surface, paddingBottom: Math.max(insets.bottom, 12) + 8 }]}>
        {session.status === "paired" ? <Replaces /> : <SheetTitle title="Pair with this Mac?" detail={`The link points to ${hostOf(offer.baseUrl)}.`} />}
        <SheetActions>
          <Button label="Pair" busy={busy} onPress={() => sessions.acceptOffer()} />
          <SheetCancel onPress={decline} />
        </SheetActions>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  panel: { position: "absolute", left: 0, right: 0, bottom: 0, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, paddingTop: 24, paddingHorizontal: 16 },
});
