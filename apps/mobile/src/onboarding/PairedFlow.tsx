import { sessions } from "@vitals/app/connection/session.ts";
import { haptics } from "@vitals/app/lib/haptics.ts";
import { notificationPermission, requestNotifications } from "@vitals/app/notifications/alerts.ts";
import { startAlertWatch } from "@vitals/app/notifications/background.ts";
import type { PermissionState } from "@vitals/app/notifications/permission.ts";
import { useEffect, useState } from "react";

import { Banner, Button, List, Row } from "../kit/parts.tsx";
import { useMac } from "../lib/remote.ts";
import { Headline, Outcome, Page } from "./Page.tsx";

const finish = () => sessions.finishWelcome();

/** Where the Tailscale route is set up; said once, here, rather than on Find. */
const AWAY = "Away from home it uses Tailscale. Set it up in Settings, Connection.";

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
        setError(cause instanceof Error ? cause.message : "Notifications could not be turned on.");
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
 * ask to follow, this page is the last step. The Mac's name shows once it is known, never its address.
 */
export function PairedFlow() {
  const mac = useMac();
  const [permission, setPermission] = useState<PermissionState | null>(null);
  const [step, setStep] = useState<"paired" | "alerts">("paired");

  useEffect(() => {
    void notificationPermission()
      .catch((): PermissionState => "unsupported")
      .then(setPermission);
  }, []);

  if (step === "alerts") return <AllowAlerts />;
  const next = () => (permission === "prompt" ? setStep("alerts") : finish());
  const last = permission !== null && permission !== "prompt";
  const ready = mac === null ? "Live readings start now. Alerts, files and controls are ready." : `This phone now watches ${mac.name}. Live readings start now, and alerts, files and controls are ready.`;
  return (
    <Outcome
      icon="checkCircle"
      tone="success"
      step={last ? "Step 3 of 3" : undefined}
      title="Paired"
      body={`${ready} ${AWAY}`}
      primary={<Button label="Continue" busy={permission === null} onPress={next} />}
    />
  );
}
