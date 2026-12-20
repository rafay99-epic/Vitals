import { hostIn, isLocalHost } from "@vitals/shared";

/**
 * The Mac's address as typed, with any trailing slash dropped and a scheme added when it has none: `http://` for a
 * private IPv4 address or a `.local` name (the Wi-Fi listener has no certificate), `https://` for anything else.
 */
export const withScheme = (typed: string): string => {
  const trimmed = typed.trim().replace(/\/+$/, "");
  if (/^[a-z][a-z\d+.-]*:\/\//i.test(trimmed)) return trimmed;
  return `${isLocalHost(hostIn(trimmed)) ? "http" : "https"}://${trimmed}`;
};
