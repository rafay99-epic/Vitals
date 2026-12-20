import { type Channel, channel } from "@vitals/app/lib/variant.ts";
import { CLIENT_VERSION } from "@vitals/app/state/remote.ts";
import { useStore } from "@vitals/app/state/useStore.ts";
import { formatDateTime } from "@vitals/shared";
import Constants from "expo-constants";
import { useEffect } from "react";
import { Linking, View } from "react-native";

import type { IconName } from "../../kit/Icon.tsx";
import { Txt } from "../../kit/Text.tsx";
import { Button, Note, Progress, Row, Screen, Section, Segmented, Status, type StatusTone } from "../../kit/parts.tsx";
import { toast } from "../../kit/toast.tsx";
import { checkNightly, installedBuild, nightlyState, nightlySupported } from "../../lib/nightly.ts";
import { checkPlay, installPlay, playSupported, startPlay } from "../../lib/play.ts";
import { playVersion, QUICK_UPDATES, type UpdateView } from "../../lib/updateModel.ts";
import { checkForUpdate, downloadUpdate, quickUpdates, restartIntoUpdate, setQuickUpdates, thisLaunch, updateState } from "../../lib/updates.ts";
import { useUpdateStatus } from "../../UpdateSync.tsx";

interface Copy {
  readonly title: string;
  readonly detail: string;
  readonly icon: IconName;
  readonly tone: StatusTone;
}

const copyOf = (view: UpdateView): Copy => {
  switch (view.kind) {
    case "off":
      return { title: "Updates are off in this build", detail: "Store and Nightly builds update themselves.", icon: "info", tone: "neutral" };
    case "current":
      return { title: "You're up to date", detail: view.checkedAt === null ? "Vitals checks by itself when you open it." : `Checked ${formatDateTime(view.checkedAt)}`, icon: "checkCircle", tone: "success" };
    case "checking":
      return { title: "Checking for updates", detail: playSupported ? "Quick updates and Google Play" : "Quick updates", icon: "arrowClockwise", tone: "neutral" };
    case "found":
      return { title: "Quick update ready", detail: view.notes === "" ? "Vitals asks before installing a quick update." : view.notes, icon: "downloadSimple", tone: "info" };
    case "downloading":
      return { title: "Downloading a quick update", detail: "Keep using the app, it carries on.", icon: "downloadSimple", tone: "info" };
    case "ready":
      return { title: "Ready to install", detail: `${view.notes === "" ? "" : `${view.notes} `}Vitals restarts in about a second. Your Mac isn't touched.`, icon: "arrowClockwise", tone: "success" };
    case "failed":
      return { title: view.step === "check" ? "Couldn't check" : "Download stopped", detail: view.reason, icon: "warningCircle", tone: "error" };
    case "play-found":
      return { title: "New version on Google Play", detail: `Vitals Remote ${playVersion(view.version)}, with changes a quick update can't carry.`, icon: "downloadSimple", tone: "info" };
    case "play-downloading":
      return { title: "Downloading from Google Play", detail: "Keep using the app, it carries on.", icon: "downloadSimple", tone: "info" };
    case "play-stopped":
      return view.reason === "blocked"
        ? { title: "Android paused the download", detail: "Charge your phone or free up space, then try again.", icon: "pause", tone: "warning" }
        : { title: "Download stopped", detail: "Try again in a moment.", icon: "warningCircle", tone: "error" };
    case "play-ready":
      return { title: "Downloaded from Google Play", detail: "Restart to install. Vitals reopens where you were.", icon: "checkCircle", tone: "success" };
    case "rolled-back":
      return { title: "Back on the previous version", detail: "The last quick update didn't start, so Vitals went back. Nothing on your Mac changed.", icon: "arrowCounterClockwise", tone: "warning" };
  }
};

const check = () => {
  void checkForUpdate(true);
  void checkPlay(true);
  void checkNightly();
};

const playStarted = (started: boolean) => started || toast.show("Google Play did not open. Try again.", { tone: "bad" });

/** The button under the status: the step forward, or Check when nothing waits. */
function Actions({ view }: { readonly view: UpdateView }) {
  const quick = useStore(updateState);
  switch (view.kind) {
    case "off":
      return null;
    case "current":
    case "failed":
    case "rolled-back":
      return <Button type="secondary" label="Check for updates" onPress={check} />;
    case "checking":
      return <Button type="secondary" busy label="Checking" onPress={check} />;
    case "downloading":
    case "play-downloading":
      return <Button type="secondary" disabled label="Downloading" onPress={check} />;
    case "found":
      return quick._tag === "Found" ? <Button label="Download" onPress={() => void downloadUpdate(quick.id, quick.notes)} /> : null;
    case "ready":
      return <Button label="Restart now" onPress={() => void restartIntoUpdate()} />;
    case "play-found":
    case "play-stopped":
      return <Button label={view.kind === "play-found" ? "Update" : "Try again"} onPress={() => void startPlay().then(playStarted)} />;
    case "play-ready":
      return <Button label="Restart to install" onPress={installPlay} />;
  }
}

function NightlyButton({ type }: { readonly type: "primary" | "secondary" }) {
  const nightly = useStore(nightlyState);
  if (!nightlySupported || nightly._tag !== "Available") return null;
  return <Button type={type} label={`Download Nightly build ${String(nightly.build)}`} onPress={() => void Linking.openURL(nightly.url)} />;
}

/** Where this app came from, by its channel. */
const SOURCE: Record<Channel, string> = { stable: "Store", nightly: "Nightly", dev: "Dev build" };

const PROGRESS: Partial<Record<UpdateView["kind"], true>> = { downloading: true, "play-downloading": true };

/** Settings > Updates: one status in plain words, the next step, how quick updates download, and this version. */
export function UpdatesScreen() {
  const { view } = useUpdateStatus();
  const choice = useStore(quickUpdates);
  const copy = copyOf(view);
  const progress = "progress" in view ? view.progress : null;

  useEffect(() => {
    void checkPlay();
    void checkNightly();
  }, []);

  // The build the app shipped with has no launch time anyone knows, so only a quick update adds a line under the channel.
  const installed = thisLaunch.createdAt === null ? null : [thisLaunch.id, formatDateTime(thisLaunch.createdAt)].filter((part) => part !== null).join(" · ");

  return (
    <Screen>
      <Status icon={copy.icon} tone={copy.tone} size={view.kind === "off" ? "title" : "large"} title={copy.title} detail={copy.detail} />
      {progress !== null && PROGRESS[view.kind] === true ? (
        <View style={{ gap: 6, paddingBottom: 8 }}>
          <Progress value={progress} />
          <Txt variant="footnote" tone="text3" tabular>{`${String(Math.round(progress * 100))}%`}</Txt>
        </View>
      ) : null}
      <View style={{ gap: 8 }}>
        <Actions view={view} />
        <NightlyButton type="secondary" />
      </View>
      {view.kind === "off" ? null : (
        <Section title="Download quick updates">
          <Segmented options={QUICK_UPDATES} value={choice} onChange={setQuickUpdates} />
        </Section>
      )}
      <Section title="This version">
        <Row title="Vitals Remote" trailing={{ kind: "value", text: Constants.expoConfig?.version ?? CLIENT_VERSION }} />
        <Row title="Installed from" detail={installed === null ? undefined : `Quick update · ${installed}`} trailing={{ kind: "value", text: SOURCE[channel] }} />
      </Section>
      {view.kind === "off" ? null : (
        <>
          <Section title="Where updates come from">
            <Row title="Quick updates" detail="Small fixes, in seconds" trailing={{ kind: "value", text: "Over the air" }} />
            {playSupported ? <Row title="App updates" detail="New native builds" trailing={{ kind: "value", text: "Google Play" }} /> : null}
            {nightlySupported ? <Row title="Nightly builds" detail={`Build ${String(installedBuild)} installed`} trailing={{ kind: "value", text: "GitHub" }} /> : null}
          </Section>
          <Note>A downloaded quick update also installs by itself the next time you open Vitals.</Note>
        </>
      )}
    </Screen>
  );
}

/** Mac tab, when the Mac's Vitals speaks a newer protocol than this app: the one way forward is an update. */
export function UpdateNeeded({ who }: { readonly who: string }) {
  const { view } = useUpdateStatus();
  useEffect(check, []);
  return (
    <Screen>
      <Status icon="downloadSimple" tone="warning" title="Update needed" detail={`${who} runs a newer Vitals than this app can talk to. Update Vitals Remote to connect again.`} />
      <View style={{ gap: 8, paddingTop: 8 }}>
        <Actions view={view} />
        <NightlyButton type="primary" />
      </View>
      <Note>Nothing on your Mac changes.</Note>
    </Screen>
  );
}
