import { useRemote } from "@vitals/app/connection/useRemote.ts";
import { dropLabel, senderOf } from "@vitals/app/state/drops.ts";
import type { Drop } from "@vitals/contracts";
import { formatBytes } from "@vitals/shared";
import { useSyncExternalStore } from "react";
import { StyleSheet, View } from "react-native";

import { Icon } from "../../kit/Icon.tsx";
import { Txt } from "../../kit/Text.tsx";
import { Button } from "../../kit/parts.tsx";
import { useTheme } from "../../kit/theme.ts";
import { Dock } from "../../kit/toast.tsx";
import { isOffer, useMyDrops } from "../../lib/drops.ts";
import { navigationRef } from "../../navigation.ts";
import { Running } from "./TransferRows.tsx";

const onRouteChange = (listener: () => void): (() => void) => navigationRef.addListener("state", listener);
const focusedRoute = (): string | null => (navigationRef.isReady() ? (navigationRef.getCurrentRoute()?.name ?? null) : null);

/** The screen in front right now, or null before navigation is ready. Docked rows hide on screens that list them. */
export const useFocusedRoute = (): string | null => useSyncExternalStore(onRouteChange, focusedRoute);

/** Screens that already list running transfers as rows, so the dock would show them twice. */
const LISTS_TRANSFERS: ReadonlySet<string> = new Set(["Files", "Transfers"]);

/** The newest transfer in the dock above the tabs, as the same row Files shows. An offer takes its place on every tab. */
export function TransferBar() {
  const remote = useRemote();
  const me = remote.credentials.deviceId;
  const drops = useMyDrops();
  const route = useFocusedRoute();
  const offer = drops.find((drop) => isOffer(drop, me));
  if (offer !== undefined) return <Offer drop={offer} />;
  if (route !== null && LISTS_TRANSFERS.has(route)) return null;
  const running = drops.filter((drop) => !isOffer(drop, me));
  const drop = running[0];
  if (drop === undefined) return null;
  return (
    <Dock>
      <Running drop={drop} me={me} more={running.length - 1} docked />
    </Dock>
  );
}

/** An offer from the Mac or another phone waits here on every tab, so it never needs a trip to Files. */
function Offer({ drop }: { readonly drop: Drop }) {
  const remote = useRemote();
  const theme = useTheme();
  return (
    <Dock>
      <View style={styles.offer} accessibilityRole="alert">
        <View style={styles.top} accessible accessibilityLabel={`${senderOf(drop)} wants to send ${dropLabel(drop)}, ${formatBytes(drop.bytes)}`}>
          <Icon name="arrowDown" size={22} color={theme.brand} />
          <View style={styles.text}>
            <Txt variant="label" lines={1} middle>{dropLabel(drop)}</Txt>
            <Txt variant="footnote" tone="text3" lines={2} tabular>{`${senderOf(drop)} · ${formatBytes(drop.bytes)}`}</Txt>
          </View>
        </View>
        <View style={styles.buttons}>
          <View style={styles.half}>
            <Button type="secondary" size="md" label="Decline" onPress={() => void remote.drops.decline(drop.id)} />
          </View>
          <View style={styles.half}>
            <Button size="md" label="Accept" onPress={() => void remote.drops.accept(drop.id)} />
          </View>
        </View>
      </View>
    </Dock>
  );
}

const styles = StyleSheet.create({
  offer: { gap: 10, paddingVertical: 2 },
  top: { flexDirection: "row", alignItems: "center", gap: 14 },
  text: { flex: 1, gap: 2 },
  buttons: { flexDirection: "row", gap: 12 },
  half: { flex: 1 },
});
