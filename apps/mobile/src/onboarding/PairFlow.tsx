import { sessions } from "@vitals/app/connection/session.ts";
import { useStore } from "@vitals/app/state/useStore.ts";
import { discoverySupported, type LocalNetworkPermission, requestLocalNetwork } from "@vitals/discovery";
import { useEffect, useState } from "react";
import { AppState, Linking, Platform } from "react-native";

import type { IconName } from "../kit/Icon.tsx";
import { Button, List, Row } from "../kit/parts.tsx";
import { openCheck } from "../ConnectionCheck.tsx";
import { CheckCodeScreen } from "./CheckCodeScreen.tsx";
import { EnterCodeScreen } from "./EnterCodeScreen.tsx";
import { failureOf } from "./failure.ts";
import { FindScreen } from "./FindScreen.tsx";
import { clearPairingError } from "./link.ts";
import { Headline, Outcome, Page } from "./Page.tsx";
import { ScanScreen } from "./ScanScreen.tsx";

type Step = "find" | "help" | "scan" | "enter";

const ios = Platform.OS === "ios";

const CODE_PROBLEMS: Record<"expired" | "used" | "invalid", { readonly icon: IconName; readonly title: string; readonly body: string }> = {
  expired: { icon: "clock", title: "The code expired", body: "Pairing codes work for a few minutes. On your Mac, choose Pair new device for a fresh one." },
  used: { icon: "clock", title: "That code was already used", body: "Each code pairs one phone. On your Mac, choose Pair new device for a fresh one." },
  invalid: { icon: "warningCircle", title: "That code didn't work", body: "Check the letters, or scan the code on your Mac again." },
};

/** A typed code the Mac turned down, said under Code with Scan the QR code right below it. */
const TYPED_CODE_WRONG = "That code didn't work. Check the letters and try again.";

/**
 * iPhone only: whether Vitals may see devices on this Wi-Fi. Asked once, and again on coming back
 * to the app, since that's when the user may have changed it in Settings. Android has no such
 * permission, so it never reads as denied there.
 */
const useLocalNetwork = (): LocalNetworkPermission | null => {
  const [permission, setPermission] = useState<LocalNetworkPermission | null>(null);
  useEffect(() => {
    if (!ios) return;
    const ask = () => void requestLocalNetwork().then(setPermission);
    ask();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") ask();
    });
    return () => subscription.remove();
  }, []);
  return permission;
};

/** The checklist behind "Can't see your Mac?", with the two ways to pair without finding it: scan, or type the code. */
function CantFind({ onScan, onEnter, onBack }: { readonly onScan: () => void; readonly onEnter: () => void; readonly onBack: () => void }) {
  return (
    <Page
      onBack={onBack}
      primary={<Button label="Scan the QR code" onPress={onScan} />}
      secondary={<Button type="tertiary" size="md" label="Type the code" onPress={onEnter} />}
    >
      <Headline title="Can't see your Mac?" />
      <List>
        <Row icon="laptop" title="Open Vitals on the Mac" detail="Remote must be turned on" />
        <Row icon="wifiHigh" title="Use the same Wi-Fi" detail="Guest networks often block devices" />
        <Row icon="shieldCheck" title="Allow Local Network on the Mac" detail="macOS asks once. Check System Settings, Privacy & Security" />
        <Row icon="shareNetwork" title="Or use Tailscale" detail="Scan the QR code on the Mac, and pairing works across networks" />
      </List>
    </Page>
  );
}

/**
 * Everything before the phone is paired, after the welcome page: find the Mac on this Wi-Fi and
 * compare the code, or scan the QR, or type the code; plus each way that can fail.
 */
export function PairFlow() {
  const [step, setStep] = useState<Step>(discoverySupported ? "find" : "scan");
  // Kept here, not in the form, so a typed address survives the expired-code page.
  const [address, setAddress] = useState("");
  const pairing = useStore(sessions.pairing);
  const permission = useLocalNetwork();
  const wait = pairing.nearby ?? null;
  const failure = failureOf(pairing.error);
  const message = failure.kind === "other" ? failure.message : null;
  const go = (next: Step) => {
    clearPairingError();
    setStep(next);
  };
  const toFind = discoverySupported ? () => go("find") : undefined;

  if (wait !== null) return <CheckCodeScreen wait={wait} />;

  if (failure.kind === "unanswered") {
    return (
      <Outcome
        icon="clock"
        tone="warning"
        step="Step 2 of 3"
        title="Your Mac didn't confirm"
        body="Nobody approved the pairing on the Mac in time, or it was turned down. Nothing was paired."
        onBack={() => go("find")}
        primary={<Button label="Try again" onPress={() => go("find")} />}
        secondary={<Button type="tertiary" size="md" label="Nothing showed up on my Mac" onPress={() => go("help")} />}
      />
    );
  }

  // A mistyped code keeps the form as it was and says so under Code; only a code that can't work again gets its own page.
  const invalid = failure.kind === "code" && failure.reason === "invalid";
  const wrongCode = invalid ? `${CODE_PROBLEMS.invalid.title}. ${CODE_PROBLEMS.invalid.body}` : null;

  if (failure.kind === "code" && failure.reason !== "invalid") {
    const problem = CODE_PROBLEMS[failure.reason];
    return (
      <Outcome
        icon={problem.icon}
        tone="warning"
        step="Step 2 of 3"
        title={problem.title}
        body={problem.body}
        onBack={() => go(step)}
        primary={<Button label="Scan a new code" onPress={() => go("scan")} />}
        secondary={<Button type="tertiary" size="md" label="Type the code" onPress={() => go("enter")} />}
      />
    );
  }

  switch (step) {
    case "scan":
      return <ScanScreen busy={pairing.busy} error={message ?? wrongCode} onEnter={() => go("enter")} onBack={toFind} />;
    case "enter":
      return <EnterCodeScreen busy={pairing.busy} error={message} codeError={invalid ? TYPED_CODE_WRONG : null} address={address} onAddress={setAddress} onScan={() => go("scan")} onBack={() => go(discoverySupported ? "find" : "scan")} />;
    case "help":
      return <CantFind onScan={() => go("scan")} onEnter={() => go("enter")} onBack={() => go("find")} />;
    case "find":
      if (ios && permission === "denied") {
        return (
          <Outcome
            icon="wifiSlash"
            tone="warning"
            title="Let Vitals find your Mac"
            body="iPhone blocks apps from seeing devices on your Wi-Fi until you allow it. Turn on Local Network for Vitals in Settings."
            primary={<Button label="Open Settings" onPress={() => void Linking.openSettings()} />}
            secondary={<Button type="tertiary" size="md" label="Scan the QR code" onPress={() => go("scan")} />}
          />
        );
      }
      return <FindScreen busy={pairing.busy} error={message} onScan={() => go("scan")} onHelp={() => go("help")} onWhy={openCheck} />;
  }
}
