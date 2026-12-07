import { PROTOCOL_VERSION } from "@vitals/contracts";

const OUT_OF_STEP_QUIET_MS = 10 * 60_000;

export const sideToUpdate = (phoneProtocol: number | undefined): "phone" | "mac" =>
  phoneProtocol !== undefined && phoneProtocol > PROTOCOL_VERSION ? "mac" : "phone";

export const outOfStepMessage = (side: "phone" | "mac"): string =>
  side === "phone"
    ? "This Mac runs a newer Vitals. Update Vitals Remote on this phone, then pair again."
    : "This Mac runs an older Vitals. Update Vitals on the Mac, then pair again.";

export const quietGate = (quietMs = OUT_OF_STEP_QUIET_MS) => {
  const last = new Map<string, number>();
  return (key: string, now = Date.now()): boolean => {
    const previous = last.get(key);
    if (previous !== undefined && now - previous < quietMs) return false;
    last.set(key, now);
    return true;
  };
};
