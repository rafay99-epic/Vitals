import { createNavigationContainerRef, type NavigatorScreenParams, StackActions } from "@react-navigation/native";
import type { FsSource } from "@vitals/app/state/files.ts";
import type { DiskCategoryId, FsEntry, FsRecentKind, ProcessGroupId } from "@vitals/contracts";
import type { Channel } from "@vitals/ui";

/** What an alert is about, so the lists it opens sort by the same thing. */
export type SortBy = "cpu" | "memory";

/** How Apps opens: sorted by what an alert is about, or filtered to one program's processes. */
export type AppsParams = { readonly sortBy?: SortBy; readonly query?: string } | undefined;

export type MacStackParams = {
  Mac: undefined;
  Channel: { readonly channel: Channel };
  Apps: AppsParams;
  Terminal: undefined;
  Disk: undefined;
  DiskCategory: { readonly category: DiskCategoryId };
  /** The same Connection screen Settings has, so the Mac tab's connection line keeps its own back path. */
  Connection: undefined;
};

export type FilesStackParams = {
  Files: undefined;
  Clipboard: undefined;
  Folder: { readonly path: string; readonly source: FsSource; readonly trail: ReadonlyArray<string> };
  Recent: { readonly kind: FsRecentKind | "images"; readonly source: FsSource };
  Preview: { readonly entry: FsEntry; readonly source: FsSource; readonly parent: string; readonly local?: string; readonly siblings?: ReadonlyArray<FsEntry> | undefined };
  Transfers: undefined;
  /** The same This phone screen Settings has, so Files' sharing row keeps its own back path. */
  Phone: undefined;
};

export type AlertsStackParams = {
  Alerts: undefined;
  AlertRules: undefined;
  Apps: AppsParams;
  Calmed: undefined;
  Group: { readonly group: ProcessGroupId; readonly sortBy?: SortBy };
};

export type SettingsStackParams = {
  Settings: undefined;
  Connection: undefined;
  Appearance: undefined;
  AlertRules: undefined;
  Updates: undefined;
  Phone: undefined;
  Help: undefined;
  Diagnostics: undefined;
};

export type HomeStackParams = MacStackParams;

export type ControlStackParams = FilesStackParams & { readonly Control: undefined; readonly Terminal: undefined };

export type TabParams = {
  MacTab: NavigatorScreenParams<MacStackParams> | undefined;
  FilesTab: NavigatorScreenParams<FilesStackParams> | undefined;
  AlertsTab: NavigatorScreenParams<AlertsStackParams> | undefined;
  SettingsTab: NavigatorScreenParams<SettingsStackParams> | undefined;
};

export const navigationRef = createNavigationContainerRef<TabParams>();

/** Alerts at its root: a notification tap and the Mac tab's alert row both land here. */
export const openAlerts = (): void => {
  if (navigationRef.isReady()) navigationRef.navigate("AlertsTab", { screen: "Alerts", pop: true });
};

export const openClipboard = (): void => {
  if (navigationRef.isReady()) navigationRef.navigate("FilesTab", { screen: "Clipboard", initial: false });
};

export const openFiles = (): void => {
  if (navigationRef.isReady()) navigationRef.navigate("FilesTab", { screen: "Files", pop: true });
};

export const openPreview = (params: FilesStackParams["Preview"]): void => {
  if (navigationRef.isReady()) navigationRef.dispatch(StackActions.push("Preview", params));
};

export const openTransfers = (): void => {
  if (navigationRef.isReady()) navigationRef.navigate("FilesTab", { screen: "Transfers", initial: false });
};
