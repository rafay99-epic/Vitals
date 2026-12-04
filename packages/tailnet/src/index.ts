import { NitroModules } from "react-native-nitro-modules";

import type { VitalsTailnet } from "./specs/Tailnet.nitro.ts";

export interface TailnetState {
  readonly backend: string;
  readonly loginUrl: string | null;
}

const native = NitroModules.createHybridObject<VitalsTailnet>("VitalsTailnet");

export const tailnetSupported = true;

export const startTailnet = (hostname: string): Promise<void> => native.start(hostname);

export const tailnetState = async (): Promise<TailnetState> => {
  const [backend = "NoState", url = ""] = (await native.state()).split("|");
  return { backend, loginUrl: url.length > 0 ? url : null };
};

/** Asks for a new sign-in URL when a saved node lost its login (key expired, node removed). */
export const loginTailnet = (): Promise<void> => native.login();

/** Tells the node the phone switched networks; the native side reads the new default interface. */
export const tailnetNetworkChanged = (): Promise<void> => native.networkChanged();

export const forwardTo = (target: string): Promise<number> => native.forward(target);

export const stopTailnet = (): Promise<void> => native.stop();

/** Logs out, stops the node and deletes its saved login, so the next start signs in fresh. */
export const signOutTailnet = (): Promise<void> => native.signOut();
