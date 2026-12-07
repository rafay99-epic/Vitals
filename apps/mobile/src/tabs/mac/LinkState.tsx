import { sessions } from "@vitals/app/connection/session.ts";
import { useRemote } from "@vitals/app/connection/useRemote.ts";
import type { BrokenLink } from "@vitals/app/features/chart/LinkState.tsx";
import { SITE_URL } from "@vitals/app/lib/links.ts";
import { CLIENT_VERSION } from "@vitals/app/state/remote.ts";
import { outdatedSide, PROTOCOL_VERSION } from "@vitals/contracts";
import { Linking } from "react-native";

import { Button, Note, Row, Screen, Section, Status } from "../../kit/parts.tsx";
import { UpdateNeeded } from "../settings/UpdatesScreen.tsx";

export { isBroken } from "@vitals/app/features/chart/LinkState.tsx";

/**
 * The phone and the Mac speak different protocols. There is no backward compatibility, so this
 * names the side that is behind: this app (update it here), the Mac (update Vitals there), or,
 * when the Mac didn't say, both.
 */
function OutOfStep({ who, macProtocol }: { readonly who: string; readonly macProtocol: number | null }) {
  const remote = useRemote();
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
      <Note>{side === "mac" ? "On the Mac, open Vitals, then Settings and Check for Updates." : "On the Mac, open Vitals, then Settings and Check for Updates. Update this app from the App Store or Google Play."}</Note>
      <Section>
        <Row icon="deviceMobile" title="This app" trailing={{ kind: "value", text: `${CLIENT_VERSION} · protocol ${String(PROTOCOL_VERSION)}` }} />
        <Row icon="desktopTower" title="Vitals on the Mac" trailing={{ kind: "value", text: macProtocol === null ? "Protocol unknown" : `Protocol ${String(macProtocol)}`, tone: "warning" }} />
      </Section>
    </Screen>
  );
}

/** The Mac tab when the link can't recover by itself: this phone was removed, or the two sides speak different versions. */
export function LinkState({ state, who }: { readonly state: BrokenLink; readonly who: string }) {
  if (state._tag === "Revoked") {
    return (
      <Screen>
        <Status icon="xCircle" tone="error" title="Removed on the Mac" detail={`${who} no longer knows this phone.`} />
        <Button label="Pair again" onPress={() => void sessions.forget()} />
        <Note>Pairing again clears this phone's session.</Note>
      </Screen>
    );
  }
  return <OutOfStep who={who} macProtocol={state.serverProtocol} />;
}
