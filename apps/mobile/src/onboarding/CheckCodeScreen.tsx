import { type NearbyWait, sessions } from "@vitals/app/connection/session.ts";
import { useNow } from "@vitals/app/state/useVitals.ts";
import { StyleSheet, View } from "react-native";

import { Icon } from "../kit/Icon.tsx";
import { Txt } from "../kit/Text.tsx";
import { Button } from "../kit/parts.tsx";
import { radius, useTheme } from "../kit/theme.ts";
import { Headline, Page, STILL_WAITING, useSlow } from "./Page.tsx";

const clock = (ms: number): string => {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${String(Math.floor(seconds / 60))}:${String(seconds % 60).padStart(2, "0")}`;
};

function Digits({ code }: { readonly code: string }) {
  const theme = useTheme();
  return (
    <View style={styles.digits} accessible accessibilityLabel={`Code ${code.split("").join(" ")}`}>
      {code.split("").map((digit, index) => (
        <View key={`${String(index)}${digit}`} style={[styles.digit, { backgroundColor: theme.surface }]}>
          <Txt variant="display" tabular>{digit}</Txt>
        </View>
      ))}
    </View>
  );
}

function Waiting({ wait }: { readonly wait: NearbyWait }) {
  const theme = useTheme();
  const now = useNow(1000);
  const slow = useSlow(wait.code === null);
  const status =
    wait.code === null ? (slow ? STILL_WAITING : `Reaching ${wait.name}`) : wait.expiresAt === null ? "Waiting for Allow on your Mac" : `Waiting for Allow on your Mac · expires in ${clock(wait.expiresAt - now)}`;
  return (
    // A still clock: the countdown in the text is what moves.
    <View style={styles.waiting}>
      <Icon name="clock" size={20} color={theme.text3} />
      <Txt variant="footnote" tone="text2" tabular style={styles.status}>{status}</Txt>
    </View>
  );
}

/**
 * Step 2 of Wi-Fi pairing, titled like every pairing that is under way: the Mac shows a notification with the same four
 * digits; the user allows it there. Cancel, the back arrow and Android back all stop the pairing.
 */
export function CheckCodeScreen({ wait }: { readonly wait: NearbyWait }) {
  const cancel = () => sessions.cancelPairNearby();
  return (
    <Page title={`Pairing with ${wait.name}`} onBack={cancel} secondary={<Button type="tertiary" size="md" label={wait.code === null ? "Cancel" : "The numbers don't match"} onPress={cancel} />}>
      <Headline step="Step 2 of 3" title={`Pairing with ${wait.name}`} detail={wait.code === null ? "Connecting. A code shows here in a moment." : "Your Mac shows a notification with this code. Click Allow there if the numbers match."} />
      {wait.code === null ? null : <Digits code={wait.code} />}
      <Waiting wait={wait} />
    </Page>
  );
}

const styles = StyleSheet.create({
  digits: { flexDirection: "row", gap: 12 },
  digit: { flex: 1, aspectRatio: 1, maxHeight: 88, borderRadius: radius.l, alignItems: "center", justifyContent: "center" },
  waiting: { flexDirection: "row", alignItems: "center", gap: 10 },
  status: { flex: 1 },
});
