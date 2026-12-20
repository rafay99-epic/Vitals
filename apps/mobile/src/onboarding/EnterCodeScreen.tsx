import { normalizeCode, parsePairingUrl } from "@vitals/client-runtime";
import { PAIRING_CODE_LENGTH } from "@vitals/contracts";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { Txt } from "../kit/Text.tsx";
import { Button, TextAction, TextField } from "../kit/parts.tsx";
import { withScheme } from "./address.ts";
import { clearPairingError, pairWith, pastePairingLink } from "./link.ts";
import { Headline, Page } from "./Page.tsx";

/** "AAAABBBBCCCC" shown as "AAAA BBBB CCCC", so it reads and checks in groups. */
const grouped = (code: string): string => code.replace(/(.{4})(?=.)/g, "$1 ");

/** The address as the field shows it, `host:port`: a typed or pasted scheme is dropped, and `withScheme` adds the right one on submit. */
const bare = (typed: string): string => typed.replace(/^[a-z][a-z\d+.-]*:\/\//i, "");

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
 * An address that can't be one shows under Address. `codeError` is a code the Mac turned down; it shows under Code,
 * Pair stays off until the code changes, and the secondary button becomes Scan the QR code (`onScan`) with
 * Paste pairing link under the form. Anything else wrong (`error`, an empty clipboard) shows under the form.
 * The address lives with the flow (`address`, `onAddress`), so it survives a trip through the expired-code page.
 */
export function EnterCodeScreen({ busy, error, codeError, address, onAddress, onScan, onBack }: { readonly busy: boolean; readonly error: string | null; readonly codeError: string | null; readonly address: string; readonly onAddress: (next: string) => void; readonly onScan: () => void; readonly onBack: () => void }) {
  const [code, setCode] = useState("");
  const [addressError, setAddressError] = useState<string | null>(null);
  const [pasteError, setPasteError] = useState<string | null>(null);
  const shown = pasteError ?? error;
  const ready = code.length === PAIRING_CODE_LENGTH && address.trim().length > 0 && codeError === null;

  const submit = () => {
    if (!ready || busy) return;
    clearPairingError();
    setPasteError(null);
    const started = pairWith(parsePairingUrl(`${withScheme(address)}/pair#code=${normalizeCode(code)}`));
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
  const paste = () => void pastePairingLink().then((started) => setPasteError(started ? null : "There's no pairing link on the clipboard. Copy it on your Mac first."));

  return (
    <Page
      onBack={onBack}
      primary={<Button label="Pair" busy={busy} disabled={!ready} onPress={submit} />}
      secondary={codeError === null ? <Button type="tertiary" size="md" label="Paste pairing link" disabled={busy} onPress={paste} /> : <Button type="tertiary" size="md" label="Scan the QR code" disabled={busy} onPress={onScan} />}
    >
      <Headline step="Step 2 of 3" title="Type the code" detail="In Vitals on the Mac, open Remote, then Pair new device. Type the address and code shown there." />
      <View style={styles.fields}>
        <View style={styles.field}>
          <Txt variant="label" tone="text2">Address shown on your Mac</Txt>
          <TextField value={bare(address)} onChangeText={changeAddress} placeholder="192.168.1.20:47810" label="Address shown on your Mac" keyboardType="url" error={addressError} />
          <FieldError text={addressError} />
        </View>
        <View style={styles.field}>
          <Txt variant="label" tone="text2">Code</Txt>
          <TextField value={grouped(code)} onChangeText={changeCode} placeholder={`${String(PAIRING_CODE_LENGTH)} letters`} label="Code" onSubmit={submit} oneTimeCode error={codeError} />
          <FieldError text={codeError} />
        </View>
        <FieldError text={shown} />
        {codeError === null ? null : (
          <View style={styles.paste}>
            <TextAction label="Paste pairing link" disabled={busy} onPress={paste} />
          </View>
        )}
      </View>
    </Page>
  );
}

const styles = StyleSheet.create({
  fields: { gap: 16 },
  field: { gap: 6 },
  paste: { alignSelf: "flex-start" },
});
