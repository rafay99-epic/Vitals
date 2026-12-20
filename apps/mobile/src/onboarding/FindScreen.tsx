import { macKeyOf, nearby } from "@vitals/app/connection/nearby.ts";
import { sessions } from "@vitals/app/connection/session.ts";
import { haptics } from "@vitals/app/lib/haptics.ts";
import { channel } from "@vitals/app/lib/variant.ts";
import { useStore } from "@vitals/app/state/useStore.ts";
import type { FoundMac } from "@vitals/discovery";
import { useEffect, useState } from "react";
import { ActivityIndicator, View } from "react-native";

import { Txt } from "../kit/Text.tsx";
import { Banner, Button, List, Row } from "../kit/parts.tsx";
import { useTheme } from "../kit/theme.ts";
import { pairingBusy } from "./link.ts";
import { Headline, Page } from "./Page.tsx";

const nameOf = (mac: FoundMac): string => mac.txt["n"] ?? mac.name;

const CHANNEL_NAME: Record<string, string> = { stable: "Vitals Stable", nightly: "Vitals Nightly", dev: "Vitals Dev" };

/** Dev phones pair with Dev Macs; Stable and Nightly phones with Stable and Nightly Macs. */
const sameChannel = (mac: FoundMac): boolean => (mac.txt["c"] === "dev") === (channel === "dev");

const pairable = (macs: ReadonlyArray<FoundMac>): ReadonlyArray<FoundMac> => macs.filter((mac) => macKeyOf(mac) !== null && sameChannel(mac));

/** How long the search shows as running before it settles into a still line. */
const SEARCH_MS = 8000;

const useSearching = (): boolean => {
  const [searching, setSearching] = useState(true);
  useEffect(() => {
    const timer = setTimeout(() => setSearching(false), SEARCH_MS);
    return () => clearTimeout(timer);
  }, []);
  return searching;
};

const pick = (mac: FoundMac) => {
  if (pairingBusy()) return;
  haptics.select();
  void sessions.pairNearby(mac).then((paired) => (paired ? haptics.success() : haptics.error()));
};

/**
 * Step 1: Macs running Vitals with Remote on, found over Bonjour on this Wi-Fi. Tapping one starts
 * Wi-Fi pairing; the QR code and the checklist are the ways out when none shows up. After 8 s with
 * none found the search stops spinning and "Can't see your Mac?" moves up.
 */
export function FindScreen({ busy, error, onScan, onHelp, onWhy }: { readonly busy: boolean; readonly error: string | null; readonly onScan: () => void; readonly onHelp: () => void; readonly onWhy: () => void }) {
  const theme = useTheme();
  const macs = pairable(useStore(nearby));
  const searching = useSearching();
  const stuck = !searching && macs.length === 0;
  return (
    <Page
      footer={
        <>
          {stuck ? <Button type="secondary" label="Can't see your Mac?" onPress={onHelp} /> : <Button type="secondary" label="Scan QR code instead" onPress={onScan} />}
          {stuck ? <Button type="tertiary" label="Scan QR code instead" onPress={onScan} /> : <Button type="tertiary" label="Can't see your Mac?" onPress={onHelp} />}
          <Txt variant="caption" tone="text3" align="center">Away from home? Pair once here, then Vitals reaches your Mac over Tailscale.</Txt>
        </>
      }
    >
      <Headline step="Step 1 of 3" title="Find your Mac" detail="On your Mac, open Vitals, choose Remote and turn it on. Macs on this Wi-Fi show up here." />
      {busy ? <Row icon="link" title="Pairing with your Mac" trailing={{ kind: "custom", node: <ActivityIndicator color={theme.brandText} /> }} /> : null}
      {error === null ? null : <Banner icon="warningCircle" tone="error" title="Pairing didn't finish" detail={error} action="Why?" onAction={onWhy} />}
      <View>
        <Txt variant="label" tone="text2">On this Wi-Fi</Txt>
        <List>
          {macs.map((mac) => (
            <Row key={mac.name} icon="laptop" title={nameOf(mac)} detail={CHANNEL_NAME[mac.txt["c"] ?? "stable"] ?? mac.host} trailing={{ kind: "chevron" }} onPress={() => pick(mac)} disabled={busy} />
          ))}
          {stuck ? (
            <Row icon="wifiHigh" title="No Macs found yet" detail="Check that Remote is on in Vitals on the Mac" />
          ) : searching ? (
            <Row
              icon="wifiHigh"
              title={macs.length === 0 ? "Looking for Macs" : "Looking for more Macs"}
              detail="Make sure both are on the same network"
              trailing={{ kind: "custom", node: <ActivityIndicator color={theme.text3} accessibilityLabel="Looking" /> }}
            />
          ) : null}
        </List>
      </View>
    </Page>
  );
}
