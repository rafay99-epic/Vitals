import { PROTOCOL_VERSION } from "@vitals/contracts";

const OUT_OF_STEP_QUIET_MS = 10 * 60_000;
const NOTICES_PER_MINUTE = 3;
const REMEMBERED = 200;

export const sideToUpdate = (phoneProtocol: number): "phone" | "mac" => (phoneProtocol > PROTOCOL_VERSION ? "mac" : "phone");

export const outOfStepMessage = (side: "phone" | "mac"): string =>
  side === "phone"
    ? "This Mac runs a newer Vitals. Update Vitals Remote on this phone, then pair again."
    : "This Mac runs an older Vitals. Update Vitals on the Mac, then pair again.";

export const quietGate = (quietMs = OUT_OF_STEP_QUIET_MS) => {
  const last = new Map<string, number>();
  const recent: Array<number> = [];
  return (key: string, now = Date.now()): boolean => {
    const previous = last.get(key);
    if (previous !== undefined && now - previous < quietMs) return false;
    while (recent.length > 0 && (recent[0] ?? now) <= now - 60_000) recent.shift();
    if (recent.length >= NOTICES_PER_MINUTE) return false;
    recent.push(now);
    if (last.size >= REMEMBERED) last.clear();
    last.set(key, now);
    return true;
  };
};
