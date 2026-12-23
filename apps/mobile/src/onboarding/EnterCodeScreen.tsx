import { normalizeCode, parsePairingUrl } from "@vitals/client-runtime";
import { PAIRING_CODE_LENGTH } from "@vitals/contracts";
import { useEffect, useRef, useState } from "react";
import { Keyboard, StyleSheet, View } from "react-native";

import { Txt } from "../kit/Text.tsx";
import { Button, TextField } from "../kit/parts.tsx";
import { toast } from "../kit/toast.tsx";
import { withScheme } from "./address.ts";
import { cancelPairing, clearPairingError, pairWith, pastePairingLink } from "./link.ts";
import { Headline, Page, STILL_WAITING, useSlow } from "./Page.tsx";

/** "AAAABBBBCCCC" shown as "AAAA BBBB CCCC", so it reads and checks in groups. */
const grouped = (code: string): string => code.replace(/(.{4})(?=.)/g, "$1 ");

/** The address as the field shows it, `host:port`: a typed or pasted scheme is dropped, and `withScheme` adds the right one on submit. */
const bare = (typed: string): string => typed.replace(/^[a-z][a-z\d+.-]*:\/\//i, "");

/** The least time Pair shows busy, so even a quick answer reads as Pair having worked on it. */
const MIN_BUSY_MS = 400;

/**
 * Busy as the form shows it: `busy`, or for `MIN_BUSY_MS` after `hold()` starts a pairing. Only the busy look is held;
 * a paired phone, or a code that gets its own page, leaves this screen at once; an error under the form waits out the hold.
 */
const useShownBusy = (busy: boolean): { readonly shown: boolean; readonly hold: () => void } => {
  const [holding, setHolding] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const hold = () => {
    setHolding(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setHolding(false), MIN_BUSY_MS);
  };
  return { shown: busy || holding, hold };
};

/** An error line under its field, read out when it appears. */
function FieldError({ text }: { readonly text: string | null }) {
  return (
    <View accessibilityLiveRegion="polite">
      {text === null ? null : (
        <Txt variant="footnote" tone="error" accessibilityRole="text">
          {text}
        </Txt>
      )}
    </View>
  );
}

/** A typed code the Mac turned down, said under Code; the footer then offers Scan the QR code. */
const CODE_WRONG = "That code didn't work. Type the code your Mac shows now.";

/**
 * The Code error's place, kept whether or not it shows: an unseen copy of the words holds their height at any width,
 * and the real line sits over it, so Address never moves when the error comes or goes.
 */
function CodeError({ shown }: { readonly shown: boolean }) {
  return (
    <View>
      <View style={styles.hidden} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Txt variant="footnote">{CODE_WRONG}</Txt>
      </View>
      <View style={StyleSheet.absoluteFill}>
        <FieldError text={shown ? CODE_WRONG : null} />
      </View>
    </View>
  );
}

/** The clipboard held no pairing link: said as a toast, as it answers the footer's Paste pairing link. */
const NOTHING_TO_PASTE = "Nothing to paste. Copy the pairing link on your Mac first.";

/**
 * Step 2 without the camera: the 12-letter code the Mac shows, then its address, typed or pasted as one link.
 * The code shows in groups of four; spaces typed or pasted are dropped, so it's kept and sent without them. Pair is on
 * once the code is whole, which also moves on to an empty Address; pressed with no address, it focuses Address and says so there. An address that can't be one,
 * or `addressError` (a typed Wi-Fi address no Mac answered at), shows under Address. `codeWrong` is a code the Mac
 * turned down; it shows under Code in a line kept for it, the Code field takes focus again with the code selected, Pair stays off until the
 * code changes, and the footer's second button becomes Scan the QR code (`onScan`). Otherwise that button is Paste
 * pairing link; an empty clipboard is a toast that goes once either field changes. Anything else wrong (`error`) shows under the form. While Pair is busy (at least
 * 400 ms) it reads "Pairing with your Mac", then "Still waiting for your Mac" after 5 s, the fields don't change, errors wait, and the back arrow is greyed.
 * The address lives with the flow (`address`, `onAddress`), so it survives a trip through the expired-code page.
 */
export function EnterCodeScreen({ busy, error, addressError: unanswered, codeWrong, address, onAddress, onScan, onBack }: { readonly busy: boolean; readonly error: string | null; readonly addressError: string | null; readonly codeWrong: boolean; readonly address: string; readonly onAddress: (next: string) => void; readonly onScan: () => void; readonly onBack: () => void }) {
  const [code, setCode] = useState("");
  const [addressError, setAddressError] = useState<string | null>(null);
  const [pasteFailed, setPasteFailed] = useState(false);
  // How the last pairing started: only a typed address can be the one no Mac answered at.
  const [typed, setTyped] = useState(false);
  const pairing = useShownBusy(busy);
  const slow = useSlow(busy);
  const missed = typed ? unanswered : null;
  const shown = pairing.shown || missed !== null ? null : error;
  const wrongCode = !pairing.shown && codeWrong;
  const wrongAddress = addressError ?? (pairing.shown ? null : missed);
  // Each turned-down code remounts the Code field focused, so the keyboard is back on it for the fix.
  const [seenWrong, setSeenWrong] = useState(wrongCode);
  const [refocus, setRefocus] = useState(0);
  if (wrongCode !== seenWrong) {
    setSeenWrong(wrongCode);
    if (wrongCode) setRefocus(refocus + 1);
  }
  // A whole code, or Pair pressed with no address, remounts the Address field focused, the same way.
  const [addressFocus, setAddressFocus] = useState(0);
  const ready = code.length === PAIRING_CODE_LENGTH && !codeWrong;

  const forgetPaste = () => {
    if (!pasteFailed) return;
    setPasteFailed(false);
    toast.hide();
  };
  const submit = () => {
    if (!ready || pairing.shown) return;
    if (address.trim().length === 0) {
      setAddressError("Type your Mac's address");
      setAddressFocus(addressFocus + 1);
      return;
    }
    clearPairingError();
    forgetPaste();
    setTyped(true);
    const started = pairWith(parsePairingUrl(`${withScheme(address)}/pair#code=${normalizeCode(code)}`));
    if (started) pairing.hold();
    setAddressError(started ? null : "Check your Mac's address. It's shown under the code there.");
  };
  const changeAddress = (value: string) => {
    onAddress(bare(value));
    setAddressError(null);
    forgetPaste();
    if (missed !== null) clearPairingError();
  };
  const changeCode = (value: string) => {
    const next = normalizeCode(value).slice(0, PAIRING_CODE_LENGTH);
    setCode(next);
    // The whole code is in: on to Address, which the keyboard can hide on a small phone.
    if (next.length === PAIRING_CODE_LENGTH && next !== code && address.trim() === "") setAddressFocus(addressFocus + 1);
    forgetPaste();
    if (codeWrong) clearPairingError();
  };
  const paste = () =>
    void pastePairingLink().then((started) => {
      setTyped(false);
      if (started) {
        pairing.hold();
        forgetPaste();
        return;
      }
      // Out of the way first, so the toast sits above the footer instead of over it.
      Keyboard.dismiss();
      setPasteFailed(true);
      toast.show(NOTHING_TO_PASTE, { tone: "bad" });
    });

  return (
    <Page
      title="Type the code"
      onBack={onBack}
      onCancel={cancelPairing}
      busy={busy}
      primary={<Button label={pairing.shown ? (slow ? STILL_WAITING : "Pairing with your Mac") : "Pair"} busy={pairing.shown} disabled={!ready} hint={codeWrong ? "Change the code to try again" : undefined} onPress={submit} />}
      secondary={busy ? <Button type="tertiary" size="md" label="Cancel" onPress={cancelPairing} /> : wrongCode ? <Button type="tertiary" size="md" label="Scan the QR code" onPress={onScan} /> : <Button type="tertiary" size="md" label="Paste pairing link" disabled={pairing.shown} onPress={paste} />}
    >
      <Headline step="Step 2 of 3" title="Type the code" detail="In Vitals on your Mac, open Remote, then Pair new device" />
      <View style={styles.fields}>
        <View style={styles.field}>
          <Txt variant="label" tone="text2">Code</Txt>
          <TextField key={refocus} autoFocus={refocus > 0} value={grouped(code)} onChangeText={changeCode} placeholder={`${String(PAIRING_CODE_LENGTH)} letters and numbers`} label="Code" onSubmit={submit} oneTimeCode error={wrongCode ? CODE_WRONG : null} editable={!pairing.shown} selectOnFocus={wrongCode} />
          <CodeError shown={wrongCode} />
        </View>
        <View style={styles.field}>
          <Txt variant="label" tone="text2">Address</Txt>
          <TextField key={addressFocus} autoFocus={addressFocus > 0} value={bare(address)} onChangeText={changeAddress} placeholder="Like 192.168.1.20:47810" label="Address" keyboardType="url" onSubmit={submit} error={wrongAddress} editable={!pairing.shown} />
          <FieldError text={wrongAddress} />
          <Txt variant="footnote" tone="text3">Shown under the code on your Mac</Txt>
        </View>
        <FieldError text={shown} />
      </View>
    </Page>
  );
}

const styles = StyleSheet.create({
  fields: { gap: 16 },
  field: { gap: 6 },
  hidden: { opacity: 0 },
});
