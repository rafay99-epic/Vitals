import { sessions } from "@vitals/app/connection/session.ts";
import { haptics } from "@vitals/app/lib/haptics.ts";
import { parsePairingDeepLink, parsePairingUrl, type PairingLink } from "@vitals/client-runtime";
import * as Clipboard from "expo-clipboard";

/** A scanned or pasted pairing code: the Mac's `https://…/pair#code=…` link, or the app's own `vitals://pair?link=…`. */
export const linkFrom = (raw: string): PairingLink | null => parsePairingUrl(raw) ?? parsePairingDeepLink(raw);

/** True while a pairing runs. QR, Wi-Fi and pasted links share it, so only one ever runs at once. */
export const pairingBusy = (): boolean => sessions.pairing.get().busy;

/** Pairs with a link. Returns false at once, without trying, when it isn't one; true without starting another while one runs. */
export const pairWith = (link: PairingLink | null): boolean => {
  if (link === null) {
    haptics.error();
    return false;
  }
  if (pairingBusy()) return true;
  void sessions.handleLink(link).then((paired) => {
    if (paired) haptics.success();
    // A cancelled pairing leaves no error behind, and is nothing to buzz about.
    else if (sessions.pairing.get().error !== null) haptics.error();
  });
  return true;
};

/** Stops a code or QR pairing that is running. */
export const cancelPairing = (): void => sessions.cancelPair();

/** Pairs with the pairing link on the clipboard. Returns false when the clipboard holds none. */
export const pastePairingLink = async (): Promise<boolean> => pairWith(linkFrom(await Clipboard.getStringAsync().catch(() => "")));

/** Clears a pairing error the user has seen, so the next screen starts clean. */
export const clearPairingError = (): void => {
  const current = sessions.pairing.get();
  if (!current.busy && current.error !== null) sessions.pairing.set({ busy: false, error: null });
};
