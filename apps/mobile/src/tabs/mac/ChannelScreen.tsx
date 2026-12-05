import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useRemote } from "@vitals/app/connection/useRemote.ts";
import { CHANNELS } from "@vitals/app/features/chart/channels.ts";
import { useLiveTopics } from "@vitals/app/features/chart/hooks.ts";
import { useLatest, useSignal } from "@vitals/app/state/useVitals.ts";
import type { Reading } from "@vitals/app/state/vitals.ts";
import { type Channel, channels, Trace } from "@vitals/ui";
import { useEffect } from "react";
import { View } from "react-native";

import { Txt } from "../../kit/Text.tsx";
import { Row, Screen, Section } from "../../kit/parts.tsx";
import { useTheme } from "../../kit/theme.ts";
import { useMac } from "../../lib/remote.ts";
import type { MacStackParams } from "../../navigation.ts";
import { CHANNEL_DETAILS } from "./ChannelDetails.tsx";
import { channelColor, pairColor } from "./Chart.tsx";
import { History } from "./History.tsx";

type Props = NativeStackScreenProps<MacStackParams, "Channel">;

const isChannel = (value: string): value is Channel => Object.keys(CHANNELS).includes(value);

const NO_PAIR = (): Reading => ({ value: "", unit: "" });

/** Detail for one reading. The channel comes from a deep link too, so an unknown one says so. */
export function ChannelScreen({ route, navigation }: Props) {
  const channel: string = route.params.channel;
  const title = isChannel(channel) ? channels[channel].label : "Nothing here";
  useEffect(() => navigation.setOptions({ title }), [navigation, title]);
  return isChannel(channel) ? <ChannelDetail channel={channel} /> : <Screen><Section><Row title="That reading does not exist." titleTone="text3" /></Section></Screen>;
}

/** The live value, a larger trace, history, and the extra numbers. */
function ChannelDetail({ channel }: { readonly channel: Channel }) {
  const def = CHANNELS[channel];
  useLiveTopics(def.topics);
  const remote = useRemote();
  const theme = useTheme();
  const reading = useLatest(def.reading);
  const pair = useLatest(def.pair?.reading ?? NO_PAIR);
  const signal = useSignal();
  const mac = useMac();
  const Details = CHANNEL_DETAILS[channel];
  const shown = signal && reading.value !== "--";
  const label = channels[channel].label;
  const showPair = signal && def.pair !== undefined && pair.value !== "--";
  const spoken = shown ? `${label}, ${reading.value} ${reading.unit}${showPair && def.pair !== undefined ? `, ${def.pair.label} ${pair.value} ${pair.unit}` : ""}` : `${label}, no signal`;
  return (
    <Screen>
      <View style={{ flexDirection: "row", alignItems: "baseline", gap: 6 }} accessible accessibilityLabel={spoken}>
        <Txt variant="display" tabular style={{ color: signal ? channelColor(theme, channel) : theme.textDisabled }}>{signal ? reading.value : "--"}</Txt>
        {signal && reading.unit !== "" ? <Txt variant="headline" tone="text3">{reading.unit}</Txt> : null}
        {showPair && def.pair !== undefined ? (
          <View style={{ marginLeft: 14 }}>
            <Txt variant="bodyStrong" tabular style={{ color: pairColor(theme, channel) ?? theme.text2 }}>{`${pair.value} ${pair.unit}`}</Txt>
            <Txt variant="caption" tone="text3">{def.pair.label}</Txt>
          </View>
        ) : null}
      </View>
      <Txt variant="footnote" tone="text3">{def.context}</Txt>
      <View style={{ paddingVertical: 8 }}>
        <Trace channel={channel} source={remote.live.series(def.series)} pair={def.pair === undefined ? undefined : remote.live.series(def.pair.series)} height={110} min={def.min} max={channel === "press" ? (mac?.memoryBytes ?? null) : def.max} beats={14} flat={!signal} palette={{ line: channelColor(theme, channel), pair: pairColor(theme, channel), head: theme.text, mute: theme.textDisabled }} />
      </View>
      <History channel={channel} />
      <View style={{ paddingTop: 12 }}>
        <Details />
      </View>
    </Screen>
  );
}
