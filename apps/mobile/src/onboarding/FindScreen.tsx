import { macKeyOf, nearby, startNearby, stopNearby } from "@vitals/app/connection/nearby.ts";
import { sessions } from "@vitals/app/connection/session.ts";
import { haptics } from "@vitals/app/lib/haptics.ts";
import { channel } from "@vitals/app/lib/variant.ts";
import { useStore } from "@vitals/app/state/useStore.ts";
import type { FoundMac } from "@vitals/discovery";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator } from "react-native";
import Animated, { FadeIn } from "react-native-reanimated";

import { Banner, Button, List, Row, TextAction } from "../kit/parts.tsx";
import { useTheme } from "../kit/theme.ts";
import { macIcon } from "../lib/remote.ts";
import { pairingBusy } from "./link.ts";
import { Headline, Page, STILL_WAITING, useSlow } from "./Page.tsx";

const nameOf = (mac: FoundMac): string => mac.txt["n"] ?? mac.name;

const CHANNEL_NAME: Record<string, string> = { stable: "Vitals Stable", nightly: "Vitals Nightly", dev: "Vitals Dev" };

/** Dev phones pair with Dev Macs; Stable and Nightly phones with Stable and Nightly Macs. */
const sameChannel = (mac: FoundMac): boolean => (mac.txt["c"] === "dev") === (channel === "dev");

const pairable = (macs: ReadonlyArray<FoundMac>): ReadonlyArray<FoundMac> => macs.filter((mac) => macKeyOf(mac) !== null && sameChannel(mac));

/** How long the search shows as running before it settles into "No Macs found yet". */
const SEARCH_MS = 8000;

/** The hint under both the searching row and the stuck one. */
const SAME_WIFI = "Both need to be on the same Wi-Fi";

/** Whether the search still shows as running: true for 8 s, then false. `again` browses afresh and starts the 8 s over. */
const useSearching = (): { readonly searching: boolean; readonly again: () => void } => {
  const [round, setRound] = useState(0);
  const [settled, setSettled] = useState(-1);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(round), SEARCH_MS);
    return () => clearTimeout(timer);
  }, [round]);
  const again = () => {
    stopNearby();
    startNearby();
    setRound((last) => last + 1);
  };
  return { searching: settled !== round, again };
};

const pick = (mac: FoundMac) => {
  if (pairingBusy()) return;
  haptics.select();
  void sessions.pairNearby(mac).then((paired) => {
    if (paired) haptics.success();
    else if (sessions.pairing.get().error !== null) haptics.error();
  });
};

/**
 * Step 1: Macs running Vitals with Remote on, found over Bonjour on this Wi-Fi. Tapping one starts
 * Wi-Fi pairing; the QR code and the checklist are the ways out when none shows up. After 8 s with none
 * found, "Looking for Macs" becomes "No Macs found yet" with Search again; both say the two need the same Wi-Fi.
 * Each new row fades in once (180 ms), and the first Mac found taps the phone. With exactly one Mac found, the
 * primary button pairs with it and the second is Scan the QR code; with none or several, Scan the QR code is the
 * primary and Can't see your Mac? the second. The two slots never move.
 */
export function FindScreen({ busy, error, onScan, onHelp, onWhy }: { readonly busy: boolean; readonly error: string | null; readonly onScan: () => void; readonly onHelp: () => void; readonly onWhy: () => void }) {
  const theme = useTheme();
  const macs = pairable(useStore(nearby));
  const { searching, again } = useSearching();
  const slow = useSlow(busy);
  const stuck = !searching && macs.length === 0;
  const found = macs.length > 0;
  const only = macs.length === 1 ? macs[0] : undefined;
  // Only a Mac that turns up while the page is open taps the phone, not one already there on the way back to it.
  const had = useRef(found);
  useEffect(() => {
    if (found && !had.current) haptics.select();
    had.current = found;
  }, [found]);
  return (
    <Page
      title="Find your Mac"
      primary={only === undefined ? <Button label="Scan the QR code" onPress={onScan} /> : <Button label={`Pair with ${nameOf(only)}`} busy={busy} onPress={() => pick(only)} />}
      secondary={only === undefined ? <Button type="tertiary" size="md" label="Can't see your Mac?" onPress={onHelp} /> : <Button type="tertiary" size="md" label="Scan the QR code" disabled={busy} onPress={onScan} />}
    >
      <Headline step="Step 1 of 3" title="Find your Mac" detail="On your Mac, open Vitals, choose Remote and turn it on. Macs on this Wi-Fi show up here." />
      {busy ? <Row icon="link" title="Pairing with your Mac" detail={slow ? STILL_WAITING : "Checking the code"} trailing={{ kind: "custom", node: <ActivityIndicator color={theme.brandText} /> }} /> : null}
      {error === null ? null : <Banner icon="warningCircle" tone="error" title="Pairing didn't finish" detail={error} action="Why?" onAction={onWhy} />}
      {/* Every row has an icon, so the hairlines start past it even though each row sits in its fade. */}
      <List inset={36}>
        {macs.map((mac) => (
          <Animated.View key={mac.name} entering={FadeIn.duration(180)}>
            <Row icon={macIcon(null)} title={nameOf(mac)} detail={CHANNEL_NAME[mac.txt["c"] ?? "stable"] ?? mac.host} trailing={{ kind: "chevron" }} onPress={() => pick(mac)} disabled={busy} />
          </Animated.View>
        ))}
        {stuck || searching ? (
          <Animated.View key={stuck ? "stuck" : "searching"} entering={FadeIn.duration(180)}>
            {stuck ? <Row icon="wifiHigh" title="No Macs found yet" detail={SAME_WIFI} trailing={{ kind: "custom", node: <TextAction label="Search again" onPress={again} /> }} /> : <Row icon="wifiHigh" title="Looking for Macs" detail={SAME_WIFI} />}
          </Animated.View>
        ) : null}
      </List>
    </Page>
  );
}
