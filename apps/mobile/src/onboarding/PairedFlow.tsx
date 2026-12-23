import { sessions } from "@vitals/app/connection/session.ts";
import { useRemote } from "@vitals/app/connection/useRemote.ts";
import { haptics } from "@vitals/app/lib/haptics.ts";
import { notificationPermission, requestNotifications } from "@vitals/app/notifications/alerts.ts";
import { startAlertWatch } from "@vitals/app/notifications/background.ts";
import type { PermissionState } from "@vitals/app/notifications/permission.ts";
import { useStore } from "@vitals/app/state/useStore.ts";
import { useEffect, useState } from "react";

import { Banner, Button, List, Row } from "../kit/parts.tsx";
import { useMac } from "../lib/remote.ts";
import { isAwayRoute } from "@vitals/shared";
import { Headline, ignoreBack, Outcome, Page, useHardwareBack } from "./Page.tsx";

const finish = () => sessions.finishWelcome();

/** Step 3: asks for notifications, so the Mac's alerts reach the phone with the app closed. */
function AllowAlerts() {
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const allow = () => {
    setAsking(true);
    setError(null);
    void requestNotifications()
      .then(async (granted) => {
        if (granted) {
          haptics.success();
          await startAlertWatch();
        }
        finish();
      })
      .catch((cause: unknown) => {
        haptics.error();
        setAsking(false);
        setError(cause instanceof Error ? cause.message : "Notifications couldn't be turned on.");
      });
  };
  return (
    <Page
      title="Know when your Mac needs you"
      primary={<Button label="Allow notifications" busy={asking} onPress={allow} />}
      secondary={<Button type="tertiary" size="md" label="Not now" disabled={asking} onPress={finish} />}
    >
      <Headline step="Step 3 of 3" title="Know when your Mac needs you" detail="Vitals checks your Mac in the background and tells you, even with the app closed. You choose which alerts in Alerts." />
      {error === null ? null : <Banner icon="warningCircle" tone="error" title="Notifications are off" detail={`${error} Turn them on later in Settings.`} />}
      <List>
        <Row icon="warningCircle" title="Overheating and memory pressure" detail="From your Mac's alert rules" />
        <Row icon="paperPlaneTilt" title="Files that finished sending" detail="Both directions" />
        <Row icon="shieldCheck" title="Only from your own Mac" detail="No Vitals server sees your alerts" />
      </List>
    </Page>
  );
}

/**
 * Right after pairing: which Mac this phone now watches, then the notifications ask when it's still open. With no
 * ask to follow, this page is the last step. Android back here does what Continue does, and nothing while it waits. The Mac's name shows once it is known, never its address. With no
 * Tailscale route saved yet (a typed Wi-Fi address isn't one), Set up away from home asks for notifications first
 * when they are still open, and `onAway` opens Settings, Connection once onboarding ends; with one, the page says so.
 */
export function PairedFlow({ onAway }: { readonly onAway: () => void }) {
  const mac = useMac();
  // The same saved route Settings, Connection reads as "Not set up".
  const baseUrl = useStore(useRemote().link).baseUrl;
  const away = baseUrl !== null && isAwayRoute(baseUrl);
  const [permission, setPermission] = useState<PermissionState | null>(null);
  const [step, setStep] = useState<"paired" | "alerts">("paired");

  useEffect(() => {
    void notificationPermission()
      .catch((): PermissionState => "unsupported")
      .then(setPermission);
  }, []);

  const next = () => (permission === "prompt" ? setStep("alerts") : finish());
  useHardwareBack(step === "alerts" ? undefined : permission === null ? ignoreBack : next);
  if (step === "alerts") return <AllowAlerts />;
  const last = permission !== null && permission !== "prompt";
  const watches = `This phone now watches ${mac?.name ?? "your Mac"}`;
  const setUpAway = () => {
    onAway();
    if (permission === "prompt") setStep("alerts");
    else finish();
  };
  return (
    <Outcome
      icon="checkCircle"
      tone="success"
      step={last ? "Step 3 of 3" : undefined}
      title="Paired"
      body={away ? `${watches}. Away from home it uses Tailscale.` : watches}
      primary={<Button label="Continue" busy={permission === null} onPress={next} />}
      secondary={away ? undefined : <Button type="tertiary" size="md" label="Set up away from home" disabled={permission === null} onPress={setUpAway} />}
    />
  );
}
