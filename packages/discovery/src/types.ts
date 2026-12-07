import type { FoundMac } from "./specs/VitalsDiscovery.nitro.ts";

export type { FoundMac, LocalNetworkPermission } from "./specs/VitalsDiscovery.nitro.ts";

export type DiscoveryEvent =
  | { readonly _tag: "Found"; readonly mac: FoundMac }
  | { readonly _tag: "Lost"; readonly name: string }
  | { readonly _tag: "Failed"; readonly reason: string };
