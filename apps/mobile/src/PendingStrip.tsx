import { isOverdue, isPending, type Pending, secondsLeft } from "@vitals/app/state/countdown.ts";
import { useRemote } from "@vitals/app/connection/useRemote.ts";
import { orderLabel } from "@vitals/app/state/commands.ts";
import { useStore } from "@vitals/app/state/useStore.ts";
import { useNow } from "@vitals/app/state/useVitals.ts";
import { useState } from "react";

import { useAccess } from "./lib/remote.ts";
import { Strip, toast } from "./kit/toast.tsx";

const VERB: Readonly<Record<string, string>> = {
  ShutDown: "Shutting down",
  Restart: "Restarting",
  LogOut: "Logging out",
  Sleep: "Going to sleep",
};

/** One timed order's strip with its Cancel, which spins and takes no second tap while the cancel is on the way. */
function Countdown({ receipt }: { readonly receipt: Pending }) {
  const remote = useRemote();
  const access = useAccess();
  const now = useNow(1000);
  const [cancelling, setCancelling] = useState(false);
  if (isOverdue(receipt, now)) return null;
  const text = `${VERB[receipt.kind] ?? orderLabel(receipt.kind)} in ${secondsLeft(receipt.deadlineAt, now)}`;
  const cancel = () => {
    if (cancelling) return;
    setCancelling(true);
    void remote.cancel(receipt).then((ok) => {
      // A cancel that lands ends the countdown and this strip with it; one that didn't can be tried again.
      if (ok) toast.show("Cancelled");
      else setCancelling(false);
    });
  };
  return access.operate ? (
    <Strip tone="warn" text={text} action="Cancel" onAction={cancel} busy={cancelling} />
  ) : (
    <Strip tone="warn" text={text} />
  );
}

/** Pinned above the dock while timed orders (shut down, restart) count down on the Mac, one strip each. */
export function PendingStrip() {
  const pending = useStore(useRemote().events.receipts).filter(isPending);
  return pending.map((receipt) => <Countdown key={receipt.id} receipt={receipt} />);
}
