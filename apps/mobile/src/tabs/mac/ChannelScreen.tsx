import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useRemote } from "@vitals/app/connection/useRemote.ts";
import { CHANNELS } from "@vitals/app/features/chart/channels.ts";
import { useLiveTopics } from "@vitals/app/features/chart/hooks.ts";
import { memoryOf, useConnection, useFreshness, useLastReading, useNow, useSignal } from "@vitals/app/state/useVitals.ts";
import type { Reading } from "@vitals/app/state/vitals.ts";
import { type Channel, Trace } from "@vitals/ui";
import { useEffect } from "react";
import { View } from "react-native";

import { Txt } from "../../kit/Text.tsx";
import { Row, Screen, Section, ValueUnit } from "../../kit/parts.tsx";
import { useTheme } from "../../kit/theme.ts";
import type { MacStackParams } from "../../navigation.ts";
import { Reach } from "../../Reach.tsx";
import { CHANNEL_DETAILS, KeptReading } from "./ChannelDetails.tsx";
import { channelColor, pairColor } from "./Chart.tsx";
import { keptLine, shows } from "./freshness.ts";
import { History } from "./History.tsx";

type Props = NativeStackScreenProps<MacStackParams, "Channel">;

const isChannel = (value: string): value is Channel => Object.keys(CHANNELS).includes(value);

const NO_PAIR = (): Reading => ({ value: "", unit: "" });

/** The live trace's box: 64 dp, or 40 for readings that barely move (Power, GPU), so a flat line doesn't float in a tall gap. */
const traceHeight = (channel: Channel): number => (channel === "drip" || channel === "eeg" ? 40 : 64);

/** Detail for one reading, keyed by channel so a new reading never inherits scroll or range. A deep link can name an unknown one, which says so. */
export function ChannelScreen({ route, navigation }: Props) {
  const channel: string = route.params.channel;
  const title = isChannel(channel) ? (CHANNELS[channel].screen ?? CHANNELS[channel].label) : "Nothing here";
  useEffect(() => navigation.setOptions({ title }), [navigation, title]);
  return isChannel(channel) ? <ChannelDetail key={channel} channel={channel} /> : <Screen><Section><Row title="That reading doesn't exist." titleTone="text3" /></Section></Screen>;
}

/** The value (live, or the kept one in grey), its pair on one line under it in place of the caption, a trace, history, and the extra numbers. */
function ChannelDetail({ channel }: { readonly channel: Channel }) {
  const def = CHANNELS[channel];
  useLiveTopics(def.topics);
  const remote = useRemote();
  const theme = useTheme();
  const now = useNow(5000);
  const freshness = useFreshness(now);
  const kept = useLastReading(def.reading);
  const keptPair = useLastReading(def.pair?.reading ?? NO_PAIR);
  const context = useLastReading(def.context);
  const signal = useSignal();
  const memory = useConnection(memoryOf);
  const Details = CHANNEL_DETAILS[channel];
  const hue = channelColor(theme, channel);
  const live = freshness.kind === "live";
  // Connected, but the Mac hasn't sent a reading since the kept one: the number stays in full color and the trace stays, flat.
  const waiting = signal && freshness.kind === "saved";
  const current = live || waiting;
  const visible = shows(freshness);
  const reading = visible ? kept : def.reading(null);
  const pair = visible ? keptPair : NO_PAIR();
  const shown = reading.value !== "--";
  const label = def.label;
  const showPair = shown && def.pair !== undefined && pair.value !== "--" && pair.value !== "";
  // A paired reading names its half after the unit ("MB/s down"), so the line under it ("MB/s up") reads as its other half.
  const unit = def.pair === undefined || reading.unit === "" ? reading.unit : `${reading.unit} ${def.pair.main}`;
  const spoken = shown ? `${label}, ${reading.value} ${unit}${showPair && def.pair !== undefined ? `, ${def.pair.label} ${pair.value} ${pair.unit}` : ""}` : `${label}, no signal`;
  const line = waiting ? "Waiting for a new reading" : keptLine(freshness, now);
  const caption = line === null && showPair ? null : <Txt variant="footnote" tone="text3">{line ?? context}</Txt>;
  return (
    <Screen>
      <Reach />
      <View accessible accessibilityLabel={line === null ? spoken : `${spoken}. ${line}`}>
        {/* The number is plain text, so amber or red on a number always means state; the vital's hue stays on the trace. */}
        <ValueUnit variant="display" unitVariant="title" value={shown ? reading.value : "--"} unit={unit} tone={current ? "text" : "textStale"} />
        {showPair && def.pair !== undefined ? <Txt variant="footnote" tone={current ? "text2" : "textStale"} tabular style={{ marginTop: 8 }}>{`${pair.value} ${pair.unit} ${def.pair.label}`}</Txt> : null}
      </View>
      {signal ? (
        <>
          {caption}
          <View style={{ paddingVertical: 8 }}>
            <Trace channel={channel} source={remote.live.series(def.series)} pair={def.pair === undefined ? undefined : remote.live.series(def.pair.series)} height={traceHeight(channel)} flat={waiting} min={def.min} max={channel === "press" ? memory : def.max} beats={14} palette={{ line: hue, pair: pairColor(theme, channel), head: hue, mute: theme.textDisabled }} />
          </View>
        </>
      ) : (
        // Away: no trace and no chart, only the caption and one quiet history line, so the kept numbers sit close.
        <View style={{ gap: 2 }}>
          {caption}
          <Txt variant="footnote" tone="text3">History comes back with your Mac</Txt>
        </View>
      )}
      <History channel={channel} />
      <View style={{ paddingTop: signal ? 12 : 0 }}>
        <KeptReading value={{ shown: visible, live }}>
          <Details />
        </KeptReading>
      </View>
    </Screen>
  );
}
