import type { PushTarget } from "@vitals/contracts";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";

import { type Channel, channel } from "../lib/variant.ts";

const TOPICS = {
  stable: "com.syntaxlabtechnology.vitals.remote",
  nightly: "com.syntaxlabtechnology.vitals.remote.nightly",
  dev: "com.syntaxlabtechnology.vitals.remote.dev",
} as const satisfies Record<Channel, PushTarget["topic"]>;

/**
 * Where the Mac sends this phone's pushes. iPhone only: Android keeps Vitals running while it works and has no Apple
 * push. Dev builds come from Xcode, so Apple delivers theirs through the sandbox.
 */
export const pushTarget: Omit<PushTarget, "token"> | null = Platform.OS === "ios" ? { topic: TOPICS[channel], environment: channel === "dev" ? "sandbox" : "production" } : null;

/** This phone's APNs token once notifications are allowed, else null. */
export const devicePushToken = async (): Promise<string | null> => {
  if (pushTarget === null || !(await Notifications.getPermissionsAsync()).granted) return null;
  const token = await Notifications.getDevicePushTokenAsync().catch(() => null);
  const hex = typeof token?.data === "string" ? token.data.replace(/[^0-9a-f]/gi, "").toLowerCase() : "";
  return hex.length >= 64 ? hex : null;
};
