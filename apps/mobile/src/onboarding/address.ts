/** 10/8, 172.16/12 and 192.168/16: the home and office networks a Mac's Wi-Fi address comes from. */
const PRIVATE_IPV4 = /^(10\.\d{1,3}|172\.(1[6-9]|2\d|3[01])|192\.168)\.\d{1,3}\.\d{1,3}$/;

/** The host of `address` (`host:port/path`, no scheme), lowercased. */
const hostIn = (address: string): string => (address.split("/")[0] ?? "").split(":")[0]?.toLowerCase() ?? "";

/** A private IPv4 address or a `.local` name: somewhere only this Wi-Fi reaches. */
const isLocalHost = (host: string): boolean => PRIVATE_IPV4.test(host) || host.endsWith(".local");

/**
 * The Mac's address as typed, with any trailing slash dropped and a scheme added when it has none: `http://` for a
 * private IPv4 address or a `.local` name (the Wi-Fi listener has no certificate), `https://` for anything else.
 */
export const withScheme = (typed: string): string => {
  const trimmed = typed.trim().replace(/\/+$/, "");
  if (/^[a-z][a-z\d+.-]*:\/\//i.test(trimmed)) return trimmed;
  return `${isLocalHost(hostIn(trimmed)) ? "http" : "https"}://${trimmed}`;
};

/**
 * A saved route that reaches the Mac away from home (Tailscale): `https://` to a host that isn't private or `.local`.
 * A typed Wi-Fi address is saved as a route too, and this keeps it from being called Tailscale.
 */
export const isAwayRoute = (url: string): boolean => {
  const match = /^https:\/\/(.*)$/i.exec(url.trim());
  return match?.[1] !== undefined && !isLocalHost(hostIn(match[1]));
};
