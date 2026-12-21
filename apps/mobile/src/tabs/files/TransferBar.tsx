import { useRemote } from "@vitals/app/connection/useRemote.ts";
import { dropLabel } from "@vitals/app/state/drops.ts";
import type { Drop } from "@vitals/contracts";
import { formatBytes } from "@vitals/shared";
import { useRef, useState, useSyncExternalStore } from "react";
import { Platform, Pressable, StyleSheet, useWindowDimensions, View } from "react-native";

import { Icon } from "../../kit/Icon.tsx";
import { FOOTNOTE_LINE, Txt } from "../../kit/Text.tsx";
import { Button } from "../../kit/parts.tsx";
import { useTheme } from "../../kit/theme.ts";
import { Dock } from "../../kit/toast.tsx";
import { isOffer, savedTo, useMyDrops, useOnline } from "../../lib/drops.ts";
import { navigationRef, openTransfers } from "../../navigation.ts";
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
  if (offer !== undefined) return <Offer key={offer.id} drop={offer} />;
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

/**
 * "From your Mac · 400 MB · saves to Downloads › Vitals": who offers it, how big, and where it will land. Offline it
 * ends with when it can be answered instead.
 */
const offerLine = (drop: Drop, online: boolean): string => `From ${drop.from._tag === "Mac" ? "your Mac" : drop.from.name} · ${formatBytes(drop.bytes)} · ${online ? `saves to ${savedTo}` : "answer when your Mac is back"}`;

type Answer = "accept" | "decline";

/**
 * An offer from the Mac or another phone waits here on every tab, so it never needs a trip to Files. Its text opens
 * Transfers. Its name keeps one line, cut in the middle; the line under it takes at most two and always keeps room for
 * two, so a shorter or longer line (going offline) never moves the buttons. One answer at a time: the pressed button
 * spins and both wait until the Mac replies. Offline both wait for the Mac.
 */
function Offer({ drop }: { readonly drop: Drop }) {
  const remote = useRemote();
  const theme = useTheme();
  const online = useOnline();
  const { fontScale } = useWindowDimensions();
  // Two footnote lines at the phone's text size, as far as the kit lets footnotes grow (2x).
  const room = { minHeight: 2 * FOOTNOTE_LINE * Math.min(fontScale, 2) };
  const [answering, setAnswering] = useState<Answer | null>(null);
  // Set in the same tap, before the re-render that disables the buttons, so a quick second tap sends nothing.
  const sent = useRef(false);
  const line = offerLine(drop, online);
  const answer = (which: Answer) => {
    if (sent.current) return;
    sent.current = true;
    setAnswering(which);
    void (which === "accept" ? remote.drops.accept(drop.id) : remote.drops.decline(drop.id)).then((ok) => {
      // A refused answer can be tried again; an accepted one ends the offer, and the bar moves on.
      if (ok) return;
      sent.current = false;
      setAnswering(null);
    });
  };
  const off = !online || answering !== null;
  return (
    <Dock>
      <View style={styles.offer} accessibilityRole="alert">
        <Pressable
          onPress={openTransfers}
          accessibilityRole="button"
          accessibilityLabel={`${dropLabel(drop)}. ${line}`}
          accessibilityHint="Shows the offer in Transfers"
          android_ripple={{ color: theme.selected }}
          style={({ pressed }) => [styles.top, { backgroundColor: pressed && Platform.OS === "ios" ? theme.surface : "transparent" }]}
        >
          <Icon name="arrowDown" size={22} color={theme.brandText} />
          <View style={styles.text}>
            <Txt variant="bodyStrong" lines={1} middle>{dropLabel(drop)}</Txt>
            <Txt variant="footnote" tone="text3" lines={2} tabular style={room}>{line}</Txt>
          </View>
        </Pressable>
        <View style={styles.buttons}>
          <View style={styles.half}>
            <Button type="secondary" size="md" label="Decline" busy={answering === "decline"} disabled={off} onPress={() => answer("decline")} />
          </View>
          <View style={styles.half}>
            <Button size="md" label="Accept" busy={answering === "accept"} disabled={off} onPress={() => answer("accept")} />
          </View>
        </View>
      </View>
    </Dock>
  );
}

const styles = StyleSheet.create({
  offer: { gap: 10, paddingVertical: 2 },
  top: { flexDirection: "row", alignItems: "flex-start", gap: 14, marginHorizontal: -16, paddingHorizontal: 16 },
  text: { flex: 1, gap: 2 },
  buttons: { flexDirection: "row", gap: 12 },
  half: { flex: 1 },
});
