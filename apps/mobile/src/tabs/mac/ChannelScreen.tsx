import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useRemote } from "@vitals/app/connection/useRemote.ts";
import { CHANNEL_DETAILS } from "@vitals/app/features/chart/ChannelDetails.tsx";
import { CHANNELS } from "@vitals/app/features/chart/channels.ts";
import { History } from "@vitals/app/features/chart/History.tsx";
import { useLiveTopics } from "@vitals/app/features/chart/hooks.ts";
import { useLatest, useSignal } from "@vitals/app/state/useVitals.ts";
import type { Reading } from "@vitals/app/state/vitals.ts";
import { type Channel, type ChannelSpec, channels, Trace } from "@vitals/ui";
import { useEffect } from "react";
import { View } from "react-native";

import { Txt } from "../../kit/Text.tsx";
import { Row, Screen, Section } from "../../kit/parts.tsx";
import { useTheme } from "../../kit/theme.ts";
import { useMac } from "../../lib/remote.ts";
import type { MacStackParams } from "../../navigation.ts";

type Props = NativeStackScreenProps<MacStackParams, "Channel">;

const isChannel = (value: string): value is Channel => value in CHANNELS;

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
  const spec: ChannelSpec = channels[channel];
  const Details = CHANNEL_DETAILS[channel];
  return (
    <Screen>
      <View style={{ flexDirection: "row", alignItems: "baseline", gap: 6 }}>
        <Txt variant="display" tabular style={{ color: signal ? spec.color : theme.textDisabled }}>{signal ? reading.value : "--"}</Txt>
        {signal && reading.unit !== "" ? <Txt variant="headline" tone="text3">{reading.unit}</Txt> : null}
        {signal && def.pair !== undefined && pair.value !== "--" ? (
          <View style={{ marginLeft: 14 }}>
            <Txt variant="bodyStrong" tabular style={{ color: spec.pair }}>{`${pair.value} ${pair.unit}`}</Txt>
            <Txt variant="caption" tone="text3">{def.pair.label}</Txt>
          </View>
        ) : null}
      </View>
      <Txt variant="footnote" tone="text3">{def.context}</Txt>
      <View style={{ paddingVertical: 8 }}>
        <Trace channel={channel} source={remote.live.series(def.series)} pair={def.pair === undefined ? undefined : remote.live.series(def.pair.series)} height={110} min={def.min} max={channel === "press" ? (mac?.memoryBytes ?? null) : def.max} beats={14} flat={!signal} />
      </View>
      <View style={{ marginHorizontal: -16 }}>
        <History channel={channel} />
        <View style={{ paddingTop: 20 }}>
          <Details />
        </View>
      </View>
    </Screen>
  );
}
