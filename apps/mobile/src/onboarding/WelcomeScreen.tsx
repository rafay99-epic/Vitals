import { haptics } from "@vitals/app/lib/haptics.ts";
import { SITE_URL } from "@vitals/app/lib/links.ts";
import { finishOnboarding } from "@vitals/app/persistence/onboarding.ts";
import { Pressable, Share, StyleSheet, View } from "react-native";

import { Icon, type IconName } from "../kit/Icon.tsx";
import { Txt } from "../kit/Text.tsx";
import { Button } from "../kit/parts.tsx";
import { radius, useTheme } from "../kit/theme.ts";
import { Headline, Page } from "./Page.tsx";

const FEATURES: ReadonlyArray<{ readonly icon: IconName; readonly title: string; readonly detail: string }> = [
  { icon: "thermometerSimple", title: "Live readings", detail: "CPU, memory, battery and network, every second" },
  { icon: "bell", title: "Alerts that find you", detail: "Overheating and memory pressure, even with the app closed" },
  { icon: "paperPlaneTilt", title: "Files and clipboard", detail: "Send photos and files both ways over Wi-Fi or Tailscale" },
];

const SITE = SITE_URL.replace("https://", "");

function Feature({ icon, title, detail }: { readonly icon: IconName; readonly title: string; readonly detail: string }) {
  const theme = useTheme();
  return (
    <View style={styles.feature}>
      <View style={[styles.tile, { backgroundColor: theme.surface }]}>
        <Icon name={icon} size={20} color={theme.brandText} />
      </View>
      <View style={styles.featureText}>
        <Txt>{title}</Txt>
        <Txt variant="footnote" tone="text3">{detail}</Txt>
      </View>
    </View>
  );
}

/** First launch: what Vitals Remote does and what it needs. "Get started" goes on to finding the Mac. */
export function WelcomeScreen() {
  const theme = useTheme();
  const start = () => {
    haptics.select();
    finishOnboarding();
  };
  const shareSite = () => void Share.share({ message: `Vitals for Mac: ${SITE_URL}` }).catch(() => undefined);
  return (
    <Page
      footer={
        <>
          <Button label="Get started" onPress={start} />
          <Pressable onPress={shareSite} accessibilityRole="button" accessibilityHint="Shares the link to Vitals for Mac" hitSlop={8} style={styles.requirement}>
            <Txt variant="footnote" tone="text3" align="center">
              {"Needs Vitals on your Mac. Get it at "}
              <Txt variant="footnote" tone="brandText">{SITE}</Txt>
            </Txt>
          </Pressable>
        </>
      }
    >
      <View style={[styles.icon, { backgroundColor: theme.surface }]} accessible accessibilityLabel="Vitals Remote">
        <Icon name="desktopTower" size={44} color={theme.brandText} />
      </View>
      <Headline title={"Your Mac\nin your pocket"} detail="Live temperatures, memory and alerts from your Mac, files both ways, and power and apps in reach. Everything stays between your phone and your Mac." />
      <View style={styles.features}>
        {FEATURES.map((feature) => (
          <Feature key={feature.title} {...feature} />
        ))}
      </View>
    </Page>
  );
}

const styles = StyleSheet.create({
  icon: { width: 88, height: 88, borderRadius: 22, alignItems: "center", justifyContent: "center", marginTop: 32 },
  features: { gap: 20 },
  feature: { flexDirection: "row", alignItems: "center", gap: 16 },
  tile: { width: 40, height: 40, borderRadius: radius.m, alignItems: "center", justifyContent: "center" },
  featureText: { flex: 1, gap: 2 },
  requirement: { paddingVertical: 8 },
});
