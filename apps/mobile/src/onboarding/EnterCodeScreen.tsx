import { normalizeCode, parsePairingUrl } from "@vitals/client-runtime";
import { PAIRING_CODE_LENGTH } from "@vitals/contracts";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { Txt } from "../kit/Text.tsx";
import { Button, TextField } from "../kit/parts.tsx";
import { clearPairingError, pairWith, pastePairingLink } from "./link.ts";
import { Headline, Page } from "./Page.tsx";

/** The address as typed, with `https://` added when it has no scheme and any trailing slash dropped. */
const withScheme = (typed: string): string => {
  const trimmed = typed.trim().replace(/\/+$/, "");
  return /^[a-z][a-z\d+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
};

/** "AAAABBBBCCCC" shown as "AAAA BBBB CCCC", so it reads and checks in groups. */
const grouped = (code: string): string => code.replace(/(.{4})(?=.)/g, "$1 ");

/**
 * Step 2 without the camera: the Mac's address and the 12-letter code it shows, typed or pasted as one link.
 * The code shows in groups of four; spaces typed or pasted are dropped, so it's kept and sent without them.
 * `codeError` is a code the Mac turned down; it shows under Code and clears once the code changes or is sent again.
 */
export function EnterCodeScreen({ busy, error, codeError, onBack }: { readonly busy: boolean; readonly error: string | null; readonly codeError: string | null; readonly onBack: () => void }) {
  const [address, setAddress] = useState("");
  const [code, setCode] = useState("");
  const [local, setLocal] = useState<string | null>(null);
  const shown = local ?? error;
  const ready = code.length === PAIRING_CODE_LENGTH && address.trim().length > 0;

  const submit = () => {
    if (!ready || busy) return;
    clearPairingError();
    const started = pairWith(parsePairingUrl(`${withScheme(address)}/pair#code=${normalizeCode(code)}`));
    setLocal(started ? null : "Check the Mac's address. It's shown under the code on your Mac.");
  };
  const changeCode = (value: string) => {
    setCode(normalizeCode(value).slice(0, PAIRING_CODE_LENGTH));
    if (codeError !== null) clearPairingError();
  };
  const paste = () => void pastePairingLink().then((started) => setLocal(started ? null : "There's no pairing link on the clipboard. Copy it on your Mac first."));

  return (
    <Page
      onBack={onBack}
      footer={
        <>
          <Button label="Pair" busy={busy} disabled={!ready} onPress={submit} />
          <Button type="tertiary" label="Paste pairing link" disabled={busy} onPress={paste} />
        </>
      }
    >
      <Headline step="Step 2 of 3" title="Type the code" detail="In Vitals on the Mac, open Remote, then Pair new device. Type the address and code shown there." />
      <View style={styles.fields}>
        <View style={styles.field}>
          <Txt variant="label" tone="text2">Address shown on your Mac</Txt>
          <TextField value={address} onChangeText={setAddress} placeholder="http://192.168.1.20:47810" label="Address shown on your Mac" keyboardType="url" />
        </View>
        <View style={styles.field}>
          <Txt variant="label" tone="text2">Code</Txt>
          <TextField value={grouped(code)} onChangeText={changeCode} placeholder={`${String(PAIRING_CODE_LENGTH)} letters`} label="Code" onSubmit={submit} oneTimeCode error={codeError} />
          <View accessibilityLiveRegion="polite">
            {codeError === null ? null : (
              <Txt variant="footnote" tone="error" accessibilityRole="text">
                {codeError}
              </Txt>
            )}
          </View>
        </View>
        <View accessibilityLiveRegion="polite">
          {shown === null ? null : (
            <Txt variant="footnote" tone="error" accessibilityRole="text">
              {shown}
            </Txt>
          )}
        </View>
      </View>
    </Page>
  );
}

const styles = StyleSheet.create({
  fields: { gap: 16 },
  field: { gap: 6 },
});
