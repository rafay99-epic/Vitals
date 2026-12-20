import { macKeyOf, nearby, startNearby, stopNearby } from "@vitals/app/connection/nearby.ts";
import { sessions } from "@vitals/app/connection/session.ts";
import { haptics } from "@vitals/app/lib/haptics.ts";
import { channel } from "@vitals/app/lib/variant.ts";
import { useStore } from "@vitals/app/state/useStore.ts";
import type { FoundMac } from "@vitals/discovery";
import { useEffect, useState } from "react";
import { ActivityIndicator } from "react-native";
import Animated, { FadeIn } from "react-native-reanimated";

import { Banner, Button, List, Row, TextAction } from "../kit/parts.tsx";
import { useTheme } from "../kit/theme.ts";
import { macIcon } from "../lib/remote.ts";
import { pairingBusy } from "./link.ts";
import { Headline, Page } from "./Page.tsx";

const nameOf = (mac: FoundMac): string => mac.txt["n"] ?? mac.name;

const CHANNEL_NAME: Record<string, string> = { stable: "Vitals Stable", nightly: "Vitals Nightly", dev: "Vitals Dev" };

/** Dev phones pair with Dev Macs; Stable and Nightly phones with Stable and Nightly Macs. */
const sameChannel = (mac: FoundMac): boolean => (mac.txt["c"] === "dev") === (channel === "dev");

const pairable = (macs: ReadonlyArray<FoundMac>): ReadonlyArray<FoundMac> => macs.filter((mac) => macKeyOf(mac) !== null && sameChannel(mac));

/** How many seconds the search shows as running before it settles into "No Macs found yet". */
const SEARCH_SECONDS = 8;

/** The hint under the searching row; the stuck row says it again after "Still looking", as the search goes on. */
const SAME_WIFI = "Both need to be on the same Wi-Fi";

/**
 * The seconds the search has left, 8 down to 1, ticking once a second; 0 once it settles. `again` browses afresh and
 * starts the 8 s over.
 */
const useSearching = (): { readonly left: number; readonly again: () => void } => {
  const [left, setLeft] = useState(SEARCH_SECONDS);
  const searching = left > 0;
  useEffect(() => {
    if (!searching) return;
    const timer = setInterval(() => setLeft((last) => Math.max(0, last - 1)), 1000);
    return () => clearInterval(timer);
  }, [searching]);
  const again = () => {
    stopNearby();
    startNearby();
    setLeft(SEARCH_SECONDS);
  };
  return { left, again };
};

const pick = (mac: FoundMac) => {
  if (pairingBusy()) return;
  haptics.select();
  void sessions.pairNearby(mac).then((paired) => (paired ? haptics.success() : haptics.error()));
};

/**
 * Step 1: Macs running Vitals with Remote on, found over Bonjour on this Wi-Fi. Tapping one starts
 * Wi-Fi pairing; the QR code and the checklist are the ways out when none shows up. After 8 s with none
 * found, "Looking for Macs" and its countdown ("8 s left" to "1 s left") become "No Macs found yet" with Search
 * again, which says it is still looking; both say the two need the same Wi-Fi.
 * Each new row fades in once (180 ms), and the first Mac found taps the phone. Scanning is the primary button from
 * the start, and the buttons never move.
 */
export function FindScreen({ busy, error, onScan, onHelp, onWhy }: { readonly busy: boolean; readonly error: string | null; readonly onScan: () => void; readonly onHelp: () => void; readonly onWhy: () => void }) {
  const theme = useTheme();
  const macs = pairable(useStore(nearby));
  const { left, again } = useSearching();
  const searching = left > 0;
  const stuck = !searching && macs.length === 0;
  const found = macs.length > 0;
  useEffect(() => {
    if (found) haptics.select();
  }, [found]);
  return (
    <Page
      title="Find your Mac"
      primary={<Button label="Scan the QR code" onPress={onScan} />}
      secondary={<Button type="tertiary" size="md" label="Can't see your Mac?" onPress={onHelp} />}
    >
      <Headline step="Step 1 of 3" title="Find your Mac" detail="On your Mac, open Vitals, choose Remote and turn it on. Macs on this Wi-Fi show up here." />
      {busy ? <Row icon="link" title="Pairing with your Mac" detail="Checking the code" trailing={{ kind: "custom", node: <ActivityIndicator color={theme.brandText} /> }} /> : null}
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
            {stuck ? <Row icon="wifiHigh" title="No Macs found yet" detail={`Still looking. ${SAME_WIFI}`} trailing={{ kind: "custom", node: <TextAction label="Search again" onPress={again} /> }} /> : <Row icon="wifiHigh" title="Looking for Macs" detail={SAME_WIFI} trailing={{ kind: "value", text: `${String(left)} s left` }} />}
          </Animated.View>
        ) : null}
      </List>
    </Page>
  );
}
