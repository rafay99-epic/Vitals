import { normalizeCode, parsePairingUrl } from "@vitals/client-runtime";
import { PAIRING_CODE_LENGTH } from "@vitals/contracts";
import { useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import { Txt } from "../kit/Text.tsx";
import { Button, TextAction, TextField } from "../kit/parts.tsx";
import { withScheme } from "./address.ts";
import { clearPairingError, pairWith, pastePairingLink } from "./link.ts";
import { Headline, ignoreBack, Page, useHardwareBack } from "./Page.tsx";

/** "AAAABBBBCCCC" shown as "AAAA BBBB CCCC", so it reads and checks in groups. */
const grouped = (code: string): string => code.replace(/(.{4})(?=.)/g, "$1 ");

/** The address as the field shows it, `host:port`: a typed or pasted scheme is dropped, and `withScheme` adds the right one on submit. */
const bare = (typed: string): string => typed.replace(/^[a-z][a-z\d+.-]*:\/\//i, "");

/** The least time Pair shows busy, so even a quick answer reads as Pair having worked on it. */
const MIN_BUSY_MS = 400;

/**
 * Busy as the form shows it: `busy`, or for `MIN_BUSY_MS` after `hold()` starts a pairing. Only the busy look is held;
 * a paired phone leaves this screen at once, and an error waits out the hold.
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

/**
 * Step 2 without the camera: the Mac's address and the 12-letter code it shows, typed or pasted as one link.
 * The code shows in groups of four; spaces typed or pasted are dropped, so it's kept and sent without them.
 * An address that can't be one shows under Address, and a whole code with no address gets a hint there. `codeError` is a code the Mac turned down; it shows under Code
 * with Scan the QR code (`onScan`) under it, the Code field takes focus again, and Pair stays off until the code
 * changes. Paste pairing link stays in the footer. Anything else wrong (`error`, an empty clipboard) shows under the
 * form. While Pair is busy (at least 400 ms) it reads "Pairing", the fields don't change, errors wait, and there is
 * no way back: no arrow, and Android back does nothing.
 * The address lives with the flow (`address`, `onAddress`), so it survives a trip through the expired-code page.
 */
export function EnterCodeScreen({ busy, error, codeError, address, onAddress, onScan, onBack }: { readonly busy: boolean; readonly error: string | null; readonly codeError: string | null; readonly address: string; readonly onAddress: (next: string) => void; readonly onScan: () => void; readonly onBack: () => void }) {
  const [code, setCode] = useState("");
  const [addressError, setAddressError] = useState<string | null>(null);
  const [pasteError, setPasteError] = useState<string | null>(null);
  const pairing = useShownBusy(busy);
  const shown = pairing.shown ? null : (pasteError ?? error);
  const wrongCode = pairing.shown ? null : codeError;
  // Each turned-down code remounts the Code field focused, so the keyboard is back on it for the fix.
  const [seenWrong, setSeenWrong] = useState(wrongCode);
  const [refocus, setRefocus] = useState(0);
  if (wrongCode !== seenWrong) {
    setSeenWrong(wrongCode);
    if (wrongCode !== null) setRefocus(refocus + 1);
  }
  const ready = code.length === PAIRING_CODE_LENGTH && address.trim().length > 0 && codeError === null;
  // A whole code with no address yet: the one thing keeping Pair off, said under Address.
  const needsAddress = code.length === PAIRING_CODE_LENGTH && address.trim().length === 0;
  useHardwareBack(pairing.shown ? ignoreBack : undefined);

  const submit = () => {
    if (!ready || pairing.shown) return;
    clearPairingError();
    setPasteError(null);
    const started = pairWith(parsePairingUrl(`${withScheme(address)}/pair#code=${normalizeCode(code)}`));
    if (started) pairing.hold();
    setAddressError(started ? null : "Check the Mac's address. It's shown under the code on your Mac.");
  };
  const changeAddress = (value: string) => {
    onAddress(bare(value));
    setAddressError(null);
  };
  const changeCode = (value: string) => {
    setCode(normalizeCode(value).slice(0, PAIRING_CODE_LENGTH));
    if (codeError !== null) clearPairingError();
  };
  const paste = () =>
    void pastePairingLink().then((started) => {
      if (started) pairing.hold();
      setPasteError(started ? null : "There's no pairing link on the clipboard. Copy it on your Mac first.");
    });

  return (
    <Page
      title="Type the code"
      onBack={pairing.shown ? undefined : onBack}
      primary={<Button label={pairing.shown ? "Pairing" : "Pair"} busy={pairing.shown} disabled={!ready} onPress={submit} />}
      secondary={<Button type="tertiary" size="md" label="Paste pairing link" disabled={pairing.shown} onPress={paste} />}
    >
      <Headline step="Step 2 of 3" title="Type the code" detail="In Vitals on the Mac, open Remote, then Pair new device. Type the address and code shown there." />
      <View style={styles.fields}>
        <View style={styles.field}>
          <Txt variant="label" tone="text2">Address shown on your Mac</Txt>
          <TextField value={bare(address)} onChangeText={changeAddress} placeholder="Like 192.168.1.20:47810" label="Address shown on your Mac" keyboardType="url" error={addressError} editable={!pairing.shown} />
          <FieldError text={addressError} />
          {addressError === null && needsAddress ? <Txt variant="footnote" tone="text3">Type the address shown under the code on your Mac.</Txt> : null}
        </View>
        <View style={styles.field}>
          <Txt variant="label" tone="text2">Code</Txt>
          <TextField key={refocus} autoFocus={refocus > 0} value={grouped(code)} onChangeText={changeCode} placeholder={`${String(PAIRING_CODE_LENGTH)} letters`} label="Code" onSubmit={submit} oneTimeCode error={wrongCode} editable={!pairing.shown} />
          <FieldError text={wrongCode} />
          {wrongCode === null ? null : (
            <View style={styles.scan}>
              <TextAction label="Scan the QR code" onPress={onScan} />
            </View>
          )}
        </View>
        <FieldError text={shown} />
      </View>
    </Page>
  );
}

const styles = StyleSheet.create({
  fields: { gap: 16 },
  field: { gap: 6 },
  // 12 dp from the error line above: the field's 6 dp gap plus 6.
  scan: { alignSelf: "flex-start", marginTop: 6 },
});
