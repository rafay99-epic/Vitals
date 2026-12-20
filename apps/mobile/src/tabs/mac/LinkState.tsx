import { sessions } from "@vitals/app/connection/session.ts";
import { useRemote } from "@vitals/app/connection/useRemote.ts";
import type { BrokenLink } from "@vitals/app/features/chart/LinkState.tsx";
import { SITE_URL } from "@vitals/app/lib/links.ts";
import { CLIENT_VERSION } from "@vitals/app/state/remote.ts";
import { outdatedSide } from "@vitals/contracts";
import { Linking } from "react-native";

import { Button, Note, Row, Screen, Section, Status } from "../../kit/parts.tsx";
import { macIcon, useMac } from "../../lib/remote.ts";
import { UpdateNeeded } from "../settings/UpdatesScreen.tsx";

export { isBroken } from "@vitals/app/features/chart/LinkState.tsx";

/**
 * The phone and the Mac speak different protocols. There is no backward compatibility, so this
 * names the side that is behind: this app (update it here), the Mac (update Vitals there), or,
 * when the Mac didn't say, both. Protocol numbers stay out: the rows say this app's version and what the Mac needs.
 */
function OutOfStep({ who, macProtocol }: { readonly who: string; readonly macProtocol: number | null }) {
  const remote = useRemote();
  const mac = useMac();
  const side = outdatedSide(macProtocol);
  if (side === "phone") return <UpdateNeeded who={who} />;
  return (
    <Screen>
      <Status
        icon="downloadSimple"
        tone="warning"
        title={side === "mac" ? "Update Vitals on your Mac" : "Update both apps"}
        detail={side === "mac" ? `${who} runs an older Vitals than this app. Both have to be on the same version to talk.` : `This app and Vitals on ${who} have to be on the same version to talk. Update both to the latest.`}
      />
      <Button label="Get Vitals for Mac" onPress={() => void Linking.openURL(SITE_URL)} />
      <Button label="Try again" type="secondary" onPress={() => remote.connection.wake("manual")} />
      <Note>{side === "mac" ? "On your Mac, open Vitals, then Settings and Check for Updates." : "On your Mac, open Vitals, then Settings and Check for Updates. Update this app from the App Store or Google Play."}</Note>
      <Section>
        <Row icon="deviceMobile" title="This app" trailing={{ kind: "value", text: CLIENT_VERSION }} />
        <Row icon={macIcon(mac)} title="Vitals on your Mac" trailing={{ kind: "value", text: side === "mac" ? "Needs an update" : "Unknown", tone: "warning" }} />
      </Section>
    </Screen>
  );
}

/** The Mac tab when the link can't recover by itself: this phone was removed, or the two sides speak different versions. */
export function LinkState({ state, who }: { readonly state: BrokenLink; readonly who: string }) {
  if (state._tag === "Revoked") {
    return (
      <Screen>
        <Status icon="xCircle" tone="error" title="Removed on your Mac" detail={`${who} no longer knows this phone.`} />
        <Button label="Pair again" onPress={() => void sessions.forget()} />
        <Note>You'll need a new code from your Mac.</Note>
      </Screen>
    );
  }
  return <OutOfStep who={who} macProtocol={state.serverProtocol} />;
}
