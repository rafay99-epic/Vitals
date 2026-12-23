/** 10/8, 172.16/12 and 192.168/16: the home and office networks a Mac's Wi-Fi address comes from. */
const PRIVATE_IPV4 = /^(10\.\d{1,3}|172\.(1[6-9]|2\d|3[01])|192\.168)\.\d{1,3}\.\d{1,3}$/;

/** The host of `address` (`host:port/path`, no scheme), lowercased. */
export const hostIn = (address: string): string => (address.split("/")[0] ?? "").split(":")[0]?.toLowerCase() ?? "";

/** A private IPv4 address or a `.local` name: somewhere only this Wi-Fi reaches. */
export const isLocalHost = (host: string): boolean => PRIVATE_IPV4.test(host) || host.endsWith(".local");

/**
 * A saved route that reaches the Mac away from home (Tailscale): `https://` to a host that isn't private or `.local`.
 * A typed Wi-Fi address is saved as a route too, and this keeps it from being called Tailscale.
 */
export const isAwayRoute = (url: string | null): boolean => {
  if (url === null) return false;
  const match = /^https:\/\/(.*)$/i.exec(url.trim());
  return match?.[1] !== undefined && !isLocalHost(hostIn(match[1]));
};

/**
 * What to call a route: the connection layer labels every route that isn't the Noise Wi-Fi listener "tailnet", but a
 * saved Wi-Fi address is still Wi-Fi to the person holding the phone.
 */
export const routeWord = (kind: "lan" | "tailnet", baseUrl: string | null): "Wi-Fi" | "Tailscale" => (kind === "lan" || !isAwayRoute(baseUrl) ? "Wi-Fi" : "Tailscale");
