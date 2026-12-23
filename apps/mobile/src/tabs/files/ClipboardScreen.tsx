import { useRemote } from "@vitals/app/connection/useRemote.ts";
import { clipMeta, clipTitle, isCommand, isSameDay } from "@vitals/app/features/clips/format.ts";
import { useStore } from "@vitals/app/state/useStore.ts";
import { useNow } from "@vitals/app/state/useVitals.ts";
import type { Clip, ClipKind, DeviceId } from "@vitals/contracts";
import * as Clipboard from "expo-clipboard";
import { Image } from "expo-image";
import { type Dispatch, type ReactNode, type SetStateAction, useMemo, useState } from "react";
import { Canvas, LinearGradient, Rect, Skia, vec } from "@shopify/react-native-skia";
import { ActivityIndicator, type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent, Platform, Pressable, ScrollView, SectionList, StyleSheet, View } from "react-native";

import { Icon, type IconName } from "../../kit/Icon.tsx";
import { Txt } from "../../kit/Text.tsx";
import { Away, Empty, Hairline, List, MORE_SIZE, Note, Row, Section, TextField, useScrollEdge, Waiting } from "../../kit/parts.tsx";
import { sheet } from "../../kit/sheet.tsx";
import { radius, useTheme } from "../../kit/theme.ts";
import { autoCopy, setAutoCopy } from "../../lib/autoCopy.ts";
import { batchOf, imageUri, pastedImage, pickFiles, pickPhotos, sendBatch, textItem } from "../../lib/clips.ts";
import { sendCopies, setSendCopies } from "../../lib/phoneCopies.ts";
import { useOnline } from "../../lib/drops.ts";
import { useAccess } from "../../lib/remote.ts";
import { pinnedHeight, toast } from "../../kit/toast.tsx";
import { clipSheet, MONO, sendSheet } from "./ClipSheets.tsx";
import { LEAD, LEAD_INSET } from "./FsRows.tsx";
import { TransferCard } from "./Transfers.tsx";
import { useReach } from "../../Reach.tsx";

const ios = Platform.OS === "ios";

const KIND_ICON: Readonly<Record<ClipKind, IconName>> = { text: "clipboardText", link: "link", image: "image", file: "fileText", folder: "folderSimple" };

type Filter = "all" | "pinned" | "text" | "link" | "image" | "file";

/** Files includes folders: both save the same way. */
const FILTERS: ReadonlyArray<{ readonly key: Filter; readonly label: string; readonly match: (clip: Clip) => boolean }> = [
  { key: "all", label: "All", match: () => true },
  { key: "pinned", label: "Pinned", match: (clip) => clip.pinned },
  { key: "text", label: "Text", match: (clip) => clip.kind === "text" },
  { key: "link", label: "Links", match: (clip) => clip.kind === "link" },
  { key: "image", label: "Images", match: (clip) => clip.kind === "image" },
  { key: "file", label: "Files", match: (clip) => clip.kind === "file" || clip.kind === "folder" },
];

/** What an empty filter says, named by what it holds. */
const NONE: Readonly<Record<Filter, string>> = { all: "Nothing copied yet", pinned: "Nothing pinned yet", text: "No text yet", link: "No links yet", image: "No images yet", file: "No files yet" };

const thumbOf = (clip: Clip): string | null => (clip.kind === "image" ? imageUri(clip) : null);

/** The leading slot file rows share: the image filling it when there is a preview, else the kind icon centered. */
function ClipIcon({ clip }: { readonly clip: Clip }) {
  const theme = useTheme();
  const uri = thumbOf(clip);
  if (uri !== null) return <Image source={uri} style={[styles.lead, { backgroundColor: theme.surface }]} accessibilityIgnoresInvertColors />;
  return (
    <View style={[styles.lead, styles.center]}>
      <Icon name={KIND_ICON[clip.kind]} size={22} color={theme.text2} />
    </View>
  );
}

/** One clip: icon, title (commands in monospace), meta with "Sent" for phone-sent clips, a pin mark, and the more mark for its sheet. */
function ClipRow({ clip, me, now, onPress }: { readonly clip: Clip; readonly me: DeviceId; readonly now: number; readonly onPress: () => void }) {
  const theme = useTheme();
  const title = clipTitle(clip);
  const line = clipMeta(clip, me, now, undefined, clip.deviceId === null ? null : "Sent");
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`${title}, ${line}${clip.pinned ? ", pinned" : ""}`} android_ripple={{ color: theme.selected }} style={({ pressed }) => [styles.row, { backgroundColor: pressed && ios ? theme.surface : "transparent" }]}>
      <ClipIcon clip={clip} />
      <View style={styles.grow}>
        <Txt lines={1} middle={clip.kind === "file" || clip.kind === "folder"} {...(isCommand(clip) ? { style: { fontFamily: MONO } } : {})}>{title}</Txt>
        <Txt variant="footnote" tone="text3" lines={1}>{line}</Txt>
      </View>
      {clip.pinned ? <Icon name="pushPin" size={16} color={theme.brandText} /> : null}
      <Icon name="dotsThree" size={MORE_SIZE} color={theme.text2} />
    </Pressable>
  );
}

/** Takes a 40 dp chip to a 48 dp target: 4 dp on every side. Chips sit 8 dp apart, so each side's slop meets the next chip's without overlapping it. */
const CHIP_SLOP = { top: 4, bottom: 4, left: 4, right: 4 } as const;

/**
 * A filter above the history: the picked one on the segment fill with a ring and full-strength text; the rest bare and
 * grey. The count sits beside the label in the same tone, set apart by weight (600 against 400).
 */
function FilterChip({ label, count, on, onPress }: { readonly label: string; readonly count: number; readonly on: boolean; readonly onPress: () => void }) {
  const theme = useTheme();
  return (
    <Pressable onPress={onPress} hitSlop={CHIP_SLOP} accessibilityRole="tab" accessibilityState={{ selected: on }} accessibilityLabel={`${label}, ${String(count)}`} android_ripple={{ color: theme.selected }} style={[styles.chip, on ? { backgroundColor: theme.segment, borderColor: theme.ring } : styles.chipOff]}>
      <Txt variant="label" tone={on ? "text" : "text2"}>{label}</Txt>
      <Txt variant="label" tone={on ? "text" : "text3"} tabular style={styles.count}>{String(count)}</Txt>
    </Pressable>
  );
}

/** How many clips each filter holds, counted in one pass. */
const countsOf = (clips: ReadonlyArray<Clip>): Readonly<Record<Filter, number>> => {
  const counts: Record<Filter, number> = { all: 0, pinned: 0, text: 0, link: 0, image: 0, file: 0 };
  for (const clip of clips) for (const item of FILTERS) if (item.match(clip)) counts[item.key] += 1;
  return counts;
};

const FADE = 24;

/** A short, still fade from clear to the page on one side of the chips, so a cut-off chip reads as "more this way". */
function Fade({ side, height }: { readonly side: "left" | "right"; readonly height: number }) {
  const theme = useTheme();
  const clear = Skia.Color(theme.bg);
  clear[3] = 0;
  const colors = side === "right" ? [clear, Skia.Color(theme.bg)] : [Skia.Color(theme.bg), clear];
  return (
    <Canvas style={[styles.fade, { height }, side === "right" ? styles.fadeRight : styles.fadeLeft]} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Rect x={0} y={0} width={FADE} height={height}>
        <LinearGradient start={vec(0, 0)} end={vec(FADE, 0)} colors={colors} />
      </Rect>
    </Canvas>
  );
}

/** The filter chips in a sideways scroll, with a fade on each side that still has chips past the edge. */
function ChipRow({ children }: { readonly children: ReactNode }) {
  const [view, setView] = useState({ at: 0, width: 0, height: 0, content: 0 });
  const onScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const at = event.nativeEvent.contentOffset.x;
    setView((current) => (current.at === at ? current : { ...current, at }));
  };
  const onLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    setView((current) => (current.width === width && current.height === height ? current : { ...current, width, height }));
  };
  const onContentSizeChange = (content: number) => setView((current) => (current.content === content ? current : { ...current, content }));
  return (
    <View style={styles.chipsScroll}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} accessibilityRole="tablist" contentContainerStyle={styles.chipsContent} onScroll={onScroll} scrollEventThrottle={32} onLayout={onLayout} onContentSizeChange={onContentSizeChange}>
        <View style={styles.chips}>{children}</View>
      </ScrollView>
      {view.at > 1 ? <Fade side="left" height={view.height} /> : null}
      {view.at + view.width < view.content - 1 ? <Fade side="right" height={view.height} /> : null}
    </View>
  );
}

/** iOS has Apple's paste button, which needs no "Allow Paste" prompt. Elsewhere the row reads the clipboard on tap. */
function PasteRow({ disabled, onText, onImage }: { readonly disabled: boolean; readonly onText: (text: string) => void; readonly onImage: (dataUri: string) => void }) {
  const theme = useTheme();
  if (Clipboard.isPasteButtonAvailable && !disabled) {
    return (
      <Row
        icon="clipboardText"
        title={PASTE}
        wide
        trailing={{
          kind: "custom",
          node: (
            <Clipboard.ClipboardPasteButton
              style={styles.paste}
              backgroundColor={theme.surface2}
              foregroundColor={theme.text}
              cornerStyle="capsule"
              displayMode="iconAndLabel"
              acceptedContentTypes={["plain-text", "url", "image"]}
              imageOptions={{ format: "png" }}
              onPress={(data) => (data.type === "text" ? onText(data.text) : onImage(data.data))}
            />
          ),
        }}
      />
    );
  }
  const read = async () => {
    if (await Clipboard.hasImageAsync()) {
      const image = await Clipboard.getImageAsync({ format: "png" });
      if (image !== null) return onImage(image.data);
    }
    const text = await Clipboard.getStringAsync();
    if (text.trim() === "") return toast.show("Nothing to paste. Copy something first.");
    onText(text);
  };
  return <Row icon="clipboardText" title={PASTE} disabled={disabled} onPress={() => void read()} wide />;
}

const PASTE = "Paste what you copied";

/** Pasted text joins whatever is already typed, after a space, so nothing typed is lost. */
const withPasted = (draft: string, text: string): string => (draft.trim() === "" ? text : `${draft.trimEnd()} ${text}`);

interface ClipSection {
  readonly key: string;
  readonly title: string;
  readonly data: ReadonlyArray<Clip>;
}

const sectionsOf = (clips: ReadonlyArray<Clip>, now: number): ReadonlyArray<ClipSection> => {
  const pinned = clips.filter((clip) => clip.pinned);
  const rest = clips.filter((clip) => !clip.pinned);
  return [
    { key: "pinned", title: "Pinned", data: pinned },
    { key: "today", title: "Today", data: rest.filter((clip) => isSameDay(clip.at, now)) },
    { key: "earlier", title: "Earlier", data: rest.filter((clip) => !isSameDay(clip.at, now)) },
  ].filter((section) => section.data.length > 0);
};

/** Older Macs only answer "what's on the clipboard now", as plain text. */
function OldMac() {
  const remote = useRemote();
  const theme = useTheme();
  const [text, setText] = useState<string | null>(null);
  const read = () =>
    void remote.connection.call((client) => client["clipboard.get"]({})).then((result) => {
      if (result.ok) setText(result.value.text ?? "Your Mac's clipboard is empty");
      else toast.show(result.error.message, { tone: "bad" });
    });
  return (
    <>
      <Empty icon="clipboardText" title="History needs a newer Vitals on your Mac" detail="Update Vitals on your Mac to see what it copied and to send photos and files" action="Get your Mac's clipboard" onAction={read} />
      {text === null ? null : (
        <View style={[styles.oldText, { backgroundColor: theme.surface }]}>
          <Txt variant="footnote" selectable style={{ fontFamily: MONO }}>{text}</Txt>
        </View>
      )}
    </>
  );
}

const copyMacCopies = (on: boolean) => {
  setAutoCopy(on);
  toast.show(on ? "New Mac copies land on this phone" : "Mac copies stay on your Mac");
};

const sendPhoneCopies = (on: boolean) => {
  setSendCopies(on);
  if (!on) return toast.show("Phone copies stay on the phone");
  toast.show(Platform.OS === "ios" ? "Vitals offers your copies with one tap" : "Your copies go to your Mac when you open Vitals");
};

/** "Keep in sync": whether Mac copies come here, and whether phone copies go to the Mac. */
function PhoneSwitches({ readable, canSend }: { readonly readable: boolean; readonly canSend: boolean }) {
  const copyHere = useStore(autoCopy);
  const copiesThere = useStore(sendCopies);
  if (!readable && !canSend) return null;
  return (
    <>
      <Section title="Keep in sync">
        {readable ? <Row icon="arrowDown" title="Mac copies come here" trailing={{ kind: "switch", on: copyHere, onChange: copyMacCopies }} wide /> : null}
        {canSend ? <Row icon="arrowUp" title="Phone copies go to your Mac" trailing={{ kind: "switch", on: copiesThere, onChange: sendPhoneCopies }} wide /> : null}
      </Section>
      <Note>Copies move only while Vitals is open</Note>
    </>
  );
}

/** How long the Mac keeps copies, for the History heading, or nothing when it hasn't said. */
const keptFor = (days: number | null): string | null => (days === null ? null : `Kept ${String(days)} ${days === 1 ? "day" : "days"}`);

/**
 * Type a message for your Mac and send it with the round button, which keeps its fill and spins while it sends. The
 * text stays in the field until your Mac has it, so a failed send loses nothing; one send at a time. The screen holds
 * the draft, so Paste can fill it.
 */
function Compose({ draft, setDraft, disabled, onSend }: { readonly draft: string; readonly setDraft: Dispatch<SetStateAction<string>>; readonly disabled: boolean; readonly onSend: (text: string) => Promise<boolean> }) {
  const theme = useTheme();
  const [sending, setSending] = useState(false);
  const ready = !disabled && !sending && draft.trim() !== "";
  const send = () => {
    if (!ready) return;
    const text = draft;
    setSending(true);
    void onSend(text)
      .then((sent) => {
        // Clears only what was sent: anything typed after it meanwhile stays.
        if (sent) setDraft((current) => (current.startsWith(text) ? current.slice(text.length).trimStart() : current));
      })
      .finally(() => setSending(false));
  };
  return (
    <View style={styles.compose}>
      <View style={styles.grow}>
        <TextField value={draft} onChangeText={setDraft} placeholder="Type something for your Mac" onSubmit={send} />
      </View>
      <Pressable onPress={send} disabled={!ready} hitSlop={4} accessibilityRole="button" accessibilityLabel="Send to your Mac" accessibilityState={sending ? { disabled: true, busy: true } : { disabled: !ready }} android_ripple={{ color: theme.selected }} style={[styles.send, { backgroundColor: ready || sending ? theme.brand : theme.surface2 }]}>
        {sending ? <ActivityIndicator size="small" color={theme.onBrand} /> : <Icon name="arrowUp" size={20} color={ready ? theme.onBrand : theme.textDisabled} />}
      </Pressable>
    </View>
  );
}

/** Files > Clipboard: send to your Mac, whether copies move between the two, then what the Mac copied. */
export function ClipboardScreen() {
  const remote = useRemote();
  const access = useAccess();
  const theme = useTheme();
  const now = useNow(30_000);
  const pinned = useStore(pinnedHeight);
  const clips = useStore(remote.clips.clips);
  const enabled = useStore(remote.clips.enabled);
  const keepDays = useStore(remote.clips.keepDays);
  const supported = useStore(remote.clips.supported);
  const online = useOnline();
  const [filter, setFilter] = useState<Filter>("all");
  const [draft, setDraft] = useState("");
  const me = remote.credentials.deviceId;
  const canSend = access.operate;
  const canFiles = canSend && supported !== false;
  // Offline the history waits for the Mac: one quiet line, never a list it can't vouch for.
  const showHistory = online && access.clipboard && supported !== false && enabled === true;
  // Grants are only known while the Mac answers. Offline, Reach explains, and nothing claims a permission is off.
  const clipboardOff = online && !access.clipboard;
  const watchOnly = online && !canSend;

  const sendText = (text: string) => sendBatch(remote, batchOf([textItem(text)], "typed here"), "clipboard");
  const pick = (picker: typeof pickPhotos) => void picker().then((batch) => batch !== null && sheet.open(sendSheet(batch)));
  // iOS sends what Apple's paste button hands over. Android shows it first: text lands in the field for the send
  // button, a picture opens the send sheet.
  const pasteText = (text: string) => (ios ? void sendText(text) : setDraft((current) => withPasted(current, text)));
  const pasteImage = (data: string) => {
    const batch = batchOf([pastedImage(data)], "pasted");
    if (ios) void sendBatch(remote, batch, "clipboard");
    else sheet.open(sendSheet(batch));
  };

  const match = FILTERS.find((item) => item.key === filter)?.match ?? (() => true);
  const sections = showHistory ? sectionsOf(clips.filter(match), now) : [];
  const counts = useMemo(() => countsOf(clips), [clips]);
  // A filter with nothing in it hides, unless it is the one picked, so the list never loses its way back.
  const chips = FILTERS.filter((item) => counts[item.key] > 0 || item.key === filter);
  const [round, setRound] = useState(0);
  const { onScroll, edge } = useScrollEdge();
  const reach = useReach();
  const retry = () => {
    setRound((current) => current + 1);
    remote.connection.wake("manual");
  };

  const history = (): ReactNode => {
    if (!online) return <Away what="History" one />;
    if (clipboardOff) return <Note>Reading your Mac's clipboard is off for this phone</Note>;
    if (!access.clipboard) return null;
    if (supported === false) return <OldMac />;
    if (enabled === null) return <Waiting key={round} label="Loading history" onRetry={retry} />;
    if (!enabled) return <Empty icon="clipboardText" title="Clipboard history is off on your Mac" detail="Turn it on in Vitals on your Mac, under Remote" />;
    if (clips.length === 0) return null;
    return (
      <ChipRow>
        {chips.map((item) => (
          <FilterChip key={item.key} label={item.label} count={counts[item.key]} on={filter === item.key} onPress={() => setFilter(item.key)} />
        ))}
      </ChipRow>
    );
  };

  const historyBody = history();
  // Retention is the Mac's word on its history, so it shows only while that history shows.
  const kept = showHistory ? keptFor(keepDays) : null;
  const header = (
    <View>
      {reach === null ? null : <View style={styles.reach}>{reach}</View>}
      <Section first title="Send to your Mac's clipboard">
        <Compose draft={draft} setDraft={setDraft} disabled={!canSend} onSend={sendText} />
      </Section>
      {online || !canSend ? null : <Note>Sends when your Mac is back</Note>}
      <List>
        <PasteRow disabled={!canSend} onText={pasteText} onImage={pasteImage} />
        <Row icon="image" title="Photos" disabled={!canFiles} onPress={() => pick(pickPhotos)} wide />
        <Row icon="fileText" title="Files" disabled={!canFiles} onPress={() => pick(pickFiles)} wide />
      </List>
      {watchOnly ? <Note>This phone can only watch. Turn on control for it in Vitals on your Mac.</Note> : null}
      <TransferCard />
      <PhoneSwitches readable={!clipboardOff && supported !== false} canSend={canSend} />
      {historyBody === null && !showHistory ? null : (
        <Section title="History" meta={kept ?? undefined}>
          {historyBody}
        </Section>
      )}
    </View>
  );

  return (
    <View style={[styles.page, { backgroundColor: theme.bg }]}>
    <SectionList
      style={{ flex: 1, backgroundColor: theme.bg }}
      onScroll={onScroll}
      scrollEventThrottle={64}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={[styles.content, { paddingBottom: 160 + pinned }]}
      sections={sections}
      keyExtractor={(clip) => clip.id}
      renderItem={({ item }) => <ClipRow clip={item} me={me} now={now} onPress={() => sheet.open(clipSheet(item))} />}
      ItemSeparatorComponent={ClipLine}
      renderSectionHeader={({ section }) => <Txt variant="label" tone="text2" accessibilityRole="header" style={styles.day}>{section.title}</Txt>}
      ListHeaderComponent={header}
      ListEmptyComponent={
        !showHistory ? undefined : clips.length === 0 || filter === "all" ? (
          <Empty icon="clipboardText" title={NONE.all} detail="Copy something on your Mac and it shows here" />
        ) : (
          <Empty icon={filter === "pinned" ? "pushPin" : KIND_ICON[filter]} title={NONE[filter]} action="Show all" onAction={() => setFilter("all")} />
        )
      }
      stickySectionHeadersEnabled={false}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      initialNumToRender={14}
      maxToRenderPerBatch={12}
      windowSize={9}
    />
    {edge}
    </View>
  );
}

/** A hairline between clip rows, starting where their text does. */
function ClipLine() {
  return <Hairline inset={LEAD_INSET} />;
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  content: { paddingHorizontal: 16, paddingTop: 8 },
  day: { paddingTop: 8, paddingBottom: 4 },
  reach: { paddingBottom: 16 },
  grow: { flex: 1, gap: 2 },
  lead: { width: LEAD, height: LEAD, borderRadius: radius.s },
  center: { alignItems: "center", justifyContent: "center" },
  row: { flexDirection: "row", alignItems: "center", gap: 14, minHeight: 56, paddingVertical: 10, marginHorizontal: -16, paddingHorizontal: 16 },
  compose: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 8 },
  send: { width: 44, height: 44, borderRadius: 22, overflow: "hidden", alignItems: "center", justifyContent: "center" },
  paste: { width: 96, height: 44 },
  chipsScroll: { marginHorizontal: -16 },
  chipsContent: { paddingLeft: 16, paddingRight: 16 },
  chips: { flexDirection: "row", gap: 8, paddingVertical: 6 },
  fade: { position: "absolute", top: 0, width: FADE },
  fadeLeft: { left: 0 },
  fadeRight: { right: 0 },
  chip: { flexDirection: "row", alignItems: "center", gap: 4, minHeight: 40, paddingHorizontal: 12, borderRadius: radius.full, borderWidth: 1, overflow: "hidden" },
  count: { fontWeight: "400" },
  chipOff: { backgroundColor: "transparent", borderColor: "transparent" },
  oldText: { borderRadius: radius.m, padding: 12 },
});
