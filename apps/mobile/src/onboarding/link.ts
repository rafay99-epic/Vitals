import { sessions } from "@vitals/app/connection/session.ts";
import { haptics } from "@vitals/app/lib/haptics.ts";
import { parsePairingDeepLink, parsePairingUrl, type PairingLink } from "@vitals/client-runtime";
import * as Clipboard from "expo-clipboard";

/** A scanned or pasted pairing code: the Mac's `https://…/pair#code=…` link, or the app's own `vitals://pair?link=…`. */
export const linkFrom = (raw: string): PairingLink | null => parsePairingUrl(raw) ?? parsePairingDeepLink(raw);

/** Pairs with a link. Returns false at once, without trying, when it isn't one. */
export const pairWith = (link: PairingLink | null): boolean => {
  if (link === null) {
    haptics.error();
    return false;
  }
  void sessions.handleLink(link).then((paired) => (paired ? haptics.success() : haptics.error()));
  return true;
};

/** Pairs with the pairing link on the clipboard. Returns false when the clipboard holds none. */
export const pastePairingLink = async (): Promise<boolean> => pairWith(linkFrom(await Clipboard.getStringAsync().catch(() => "")));

/** Clears a pairing error the user has seen, so the next screen starts clean. */
export const clearPairingError = (): void => {
  const current = sessions.pairing.get();
  if (!current.busy && current.error !== null) sessions.pairing.set({ busy: false, error: null });
};
