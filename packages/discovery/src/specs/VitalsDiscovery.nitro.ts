import type { HybridObject } from "react-native-nitro-modules";

/** A Mac advertising `_vitals._tcp`, resolved to an address. */
export interface FoundMac {
  readonly name: string;
  readonly host: string;
  readonly port: number;
  readonly txt: Record<string, string>;
}

export type LocalNetworkPermission = "granted" | "denied" | "unsupported";

/** Bonjour browsing for Vitals on the local network. */
export interface VitalsDiscovery extends HybridObject<{ ios: "swift"; android: "kotlin" }> {
  /** Browses until `stop`; a second start while browsing is ignored. */
  start(onFound: (mac: FoundMac) => void, onLost: (name: string) => void, onFailed: (reason: string) => void): void;
  stop(): void;
  requestLocalNetwork(): Promise<LocalNetworkPermission>;
}
