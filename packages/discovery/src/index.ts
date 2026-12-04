import { NitroModules } from "react-native-nitro-modules";

import type { VitalsDiscovery } from "./specs/VitalsDiscovery.nitro.ts";
import type { DiscoveryEvent, FoundMac, LocalNetworkPermission } from "./types.ts";

export type { DiscoveryEvent, FoundMac, LocalNetworkPermission } from "./types.ts";

const native = NitroModules.createHybridObject<VitalsDiscovery>("VitalsDiscovery");

const listeners = new Set<(event: DiscoveryEvent) => void>();
const found = new Map<string, FoundMac>();

const emit = (event: DiscoveryEvent) => listeners.forEach((listener) => listener(event));

const onFound = (mac: FoundMac) => {
  found.set(mac.name, mac);
  emit({ _tag: "Found", mac });
};

const onLost = (name: string) => {
  found.delete(name);
  emit({ _tag: "Lost", name });
};

const onFailed = (reason: string) => emit({ _tag: "Failed", reason });

export const discoverySupported = true;

export const requestLocalNetwork = (): Promise<LocalNetworkPermission> => native.requestLocalNetwork();

export const browse = (onEvent: (event: DiscoveryEvent) => void): (() => void) => {
  const listener = (event: DiscoveryEvent) => onEvent(event);
  listeners.add(listener);
  found.forEach((mac) => listener({ _tag: "Found", mac }));
  if (listeners.size === 1) native.start(onFound, onLost, onFailed);
  return () => {
    if (!listeners.delete(listener) || listeners.size > 0) return;
    found.clear();
    native.stop();
  };
};
