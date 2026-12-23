import { CameraView, useCameraPermissions } from "expo-camera";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, AppState, Linking, Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Icon } from "../kit/Icon.tsx";
import { Txt } from "../kit/Text.tsx";
import { Button } from "../kit/parts.tsx";
import { radius, useTheme } from "../kit/theme.ts";
import { cancelPairing, linkFrom, pairWith } from "./link.ts";
import { Outcome, STILL_WAITING, useHardwareBack, useSlow } from "./Page.tsx";

const FRAME = 260;

const SCAN_STEP = "Step 2 of 3";

const SAME_SCAN_MS = 3000;
const CORNER = 48;

function Corners() {
  const theme = useTheme();
  const edge = [styles.corner, { borderColor: theme.brand }];
  return (
    <View style={styles.frame} pointerEvents="none">
      <View style={[...edge, styles.topLeft]} />
      <View style={[...edge, styles.topRight]} />
      <View style={[...edge, styles.bottomLeft]} />
      <View style={[...edge, styles.bottomRight]} />
    </View>
  );
}

/** Camera permission was refused: allow it, or type the code. While a pairing runs, back stops it. `error` is why the last pairing failed. */
function CameraBlocked({ canAsk, busy, error, onAsk, onEnter, onBack }: { readonly canAsk: boolean; readonly busy: boolean; readonly error: string | null; readonly onAsk: () => void; readonly onEnter: () => void; readonly onBack: (() => void) | undefined }) {
  return (
    <Outcome
      icon="camera"
      tone="neutral"
      step={SCAN_STEP}
      title="Camera access is off"
      body="Vitals uses the camera only to read the pairing code"
      onBack={onBack}
      onCancel={cancelPairing}
      busy={busy}
      primary={<Button label={canAsk ? "Allow camera" : "Open Settings"} onPress={canAsk ? onAsk : () => void Linking.openSettings()} />}
      secondary={<Button type="tertiary" size="md" label="Type the code" disabled={busy} onPress={onEnter} />}
    >
      {error === null ? null : <Txt variant="footnote" tone="error">{error}</Txt>}
    </Outcome>
  );
}

/**
 * Step 2 with the camera: reads the QR code Vitals shows on the Mac under Remote, Pair new device.
 * `busy` and `error` come from the pairing that a scan starts. While it is busy the arrow, Android back and Cancel
 * all stop it.
 */
export function ScanScreen({ busy, error, onEnter, onBack }: { readonly busy: boolean; readonly error: string | null; readonly onEnter: () => void; readonly onBack: (() => void) | undefined }) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const [permission, request, refresh] = useCameraPermissions();
  const [notOurs, setNotOurs] = useState(false);
  const last = useRef<{ readonly value: string; readonly at: number } | null>(null);
  // The code whose pairing was cancelled: ignored until it leaves the camera's view, or cancelling would only start it again.
  const cancelled = useRef<string | null>(null);
  const cancel = () => {
    cancelled.current = last.current?.value ?? null;
    if (last.current !== null) last.current = { value: last.current.value, at: Date.now() };
    cancelPairing();
  };
  const undetermined = permission?.status === "undetermined";
  useHardwareBack(busy ? cancel : onBack);
  const slow = useSlow(busy);

  useEffect(() => {
    if (undetermined) void request();
  }, [undetermined, request]);

  // Coming back from Settings with the camera allowed shows the scanner at once.
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") void refresh();
    });
    return () => subscription.remove();
  }, [refresh]);

  if (permission !== null && !permission.granted && !undetermined) {
    return <CameraBlocked canAsk={permission.canAskAgain} busy={busy} error={busy ? null : error} onAsk={() => void request()} onEnter={onEnter} onBack={onBack} />;
  }

  const scanned = (value: string) => {
    const now = Date.now();
    if (busy) return;
    const again = last.current?.value === value && now - last.current.at < SAME_SCAN_MS;
    if (!again || cancelled.current === value) last.current = { value, at: now };
    if (again) return;
    cancelled.current = null;
    setNotOurs(!pairWith(linkFrom(value)));
  };

  const status = busy ? null : notOurs ? "That isn't a Vitals pairing code" : error;
  return (
    <View style={[styles.fill, { backgroundColor: theme.bg }]}>
      {permission?.granted === true ? (
        <CameraView style={StyleSheet.absoluteFill} facing="back" barcodeScannerSettings={{ barcodeTypes: ["qr"] }} onBarcodeScanned={({ data }) => scanned(data)} />
      ) : null}
      <Corners />
      {onBack === undefined ? null : (
        <Pressable onPress={busy ? cancel : onBack} accessibilityRole="button" accessibilityLabel={busy ? "Cancel pairing" : "Back"} hitSlop={8} android_ripple={{ color: theme.selected, borderless: true, radius: 24 }} style={[styles.close, { top: insets.top + 8, backgroundColor: theme.surface }]}>
          <Icon name="arrowLeft" size={20} color={theme.text} />
        </Pressable>
      )}
      <View style={[styles.panel, { bottom: Math.max(insets.bottom, 16), backgroundColor: theme.surface }]} accessibilityLiveRegion="polite">
        <Txt variant="caption" tone="text2">{SCAN_STEP}</Txt>
        <Txt variant="title">{busy ? "Pairing with your Mac" : "Point at the code on your Mac"}</Txt>
        {busy ? (
          <View style={styles.busy}>
            <ActivityIndicator size="small" color={theme.brandText} />
            <Txt variant="footnote" tone="text2">{slow ? STILL_WAITING : "Checking the code"}</Txt>
          </View>
        ) : (
          <Txt variant="footnote" tone="text2">In Vitals on your Mac, open Remote, then Pair new device. The code works for a few minutes.</Txt>
        )}
        {status === null ? null : <Txt variant="footnote" tone="error">{status}</Txt>}
        <View style={styles.enter}>
          {busy ? <Button type="tertiary" size="md" grow={false} label="Cancel" onPress={cancel} /> : <Button type="tertiary" size="md" grow={false} label="Type the code instead" onPress={onEnter} />}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  frame: { position: "absolute", top: "50%", left: "50%", width: FRAME, height: FRAME, marginTop: -FRAME / 2 - 60, marginLeft: -FRAME / 2 },
  corner: { position: "absolute", width: CORNER, height: CORNER },
  topLeft: { top: 0, left: 0, borderTopWidth: 3, borderLeftWidth: 3, borderTopLeftRadius: radius.l },
  topRight: { top: 0, right: 0, borderTopWidth: 3, borderRightWidth: 3, borderTopRightRadius: radius.l },
  bottomLeft: { bottom: 0, left: 0, borderBottomWidth: 3, borderLeftWidth: 3, borderBottomLeftRadius: radius.l },
  bottomRight: { bottom: 0, right: 0, borderBottomWidth: 3, borderRightWidth: 3, borderBottomRightRadius: radius.l },
  close: { position: "absolute", left: 16, width: 48, height: 48, borderRadius: 24, alignItems: "center", justifyContent: "center" },
  panel: { position: "absolute", left: 16, right: 16, padding: 16, gap: 6, borderRadius: radius.xl },
  busy: { flexDirection: "row", alignItems: "center", gap: 8, paddingTop: 4 },
  enter: { marginLeft: -16, marginBottom: -8 },
});
