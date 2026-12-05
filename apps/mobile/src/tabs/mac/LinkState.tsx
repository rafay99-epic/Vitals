import { sessions } from "@vitals/app/connection/session.ts";
import type { BrokenLink } from "@vitals/app/features/chart/LinkState.tsx";
import { CLIENT_VERSION } from "@vitals/app/state/remote.ts";
import { PROTOCOL_VERSION } from "@vitals/contracts";

import { Button, Note, Row, Screen, Section, Status } from "../../kit/parts.tsx";

export { isBroken } from "@vitals/app/features/chart/LinkState.tsx";

/** The Mac tab when the link can't recover by itself: this phone was removed, or the two sides speak different versions. */
export function LinkState({ state, who }: { readonly state: BrokenLink; readonly who: string }) {
  if (state._tag === "Revoked") {
    return (
      <Screen>
        <Status icon="xCircle" tone="error" title="Removed on the Mac" detail={`${who} no longer knows this phone.`} />
        <Button label="Pair again" onPress={() => void sessions.forget()} />
        <Note>Pairing again clears this phone's session and alerts.</Note>
      </Screen>
    );
  }
  return (
    <Screen>
      <Status icon="warningCircle" tone="warning" title="Out of step" detail="Update this app or Vitals on the Mac to the same version." />
      <Section>
        <Row icon="deviceMobile" title="This app" trailing={{ kind: "value", text: `${CLIENT_VERSION} · protocol ${String(PROTOCOL_VERSION)}` }} />
        <Row icon="desktopTower" title="Vitals on the Mac" trailing={{ kind: "value", text: state.serverProtocol === null ? "Protocol unknown" : `Protocol ${String(state.serverProtocol)}`, tone: "warning" }} />
      </Section>
    </Screen>
  );
}
