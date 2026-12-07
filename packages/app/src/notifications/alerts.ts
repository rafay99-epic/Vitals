import type { Alert } from "@vitals/contracts";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";

import type { PermissionState } from "./permission.ts";
import { clearFromShade, inShade, type ShadeMatch } from "./shade.ts";
import { TRANSFER_CATEGORY, TRANSFER_CHANNEL, transferActions } from "./transfers.ts";

const CATEGORY = "pressure";
const CHANNEL = "pressure";
const CALM_ACTION = "calm";

// A quiet alert goes to the shade only, with no banner or sound. The poster marks it quiet when the
// app is on screen and already showing the alert.
Notifications.setNotificationHandler({
  handleNotification: async (notification) => {
    const loud = notification.request.content.data?.["quiet"] !== true;
    return { shouldShowBanner: loud, shouldShowList: true, shouldPlaySound: loud, shouldSetBadge: false };
  },
});

export const prepareNotifications = async (): Promise<boolean> => {
  if (Platform.OS === "android") {
    await Notifications.setNotificationChannelAsync(CHANNEL, {
      name: "Mac pressure",
      importance: Notifications.AndroidImportance.HIGH,
    });
    await Notifications.setNotificationChannelAsync(TRANSFER_CHANNEL, {
      name: "Transfers",
      importance: Notifications.AndroidImportance.HIGH,
    });
  }
  await Notifications.setNotificationCategoryAsync(CATEGORY, [
    { identifier: CALM_ACTION, buttonTitle: "Calm down", options: { opensAppToForeground: true } },
  ]);
  await Notifications.setNotificationCategoryAsync(TRANSFER_CATEGORY, [...transferActions]);
  return (await Notifications.getPermissionsAsync()).granted;
};

export const notificationPermission = async (): Promise<PermissionState> => {
  const current = await Notifications.getPermissionsAsync();
  return current.granted ? "granted" : current.canAskAgain ? "prompt" : "denied";
};

export const requestNotifications = async (): Promise<boolean> => (await Notifications.requestPermissionsAsync()).granted;

const isAlert =
  (id: string): ShadeMatch =>
  (identifier, data) =>
    identifier === id || data["alertId"] === id;

export const notifyAlert = async (alert: Alert, quiet: boolean): Promise<void> => {
  if (await inShade(isAlert(alert.id))) return;
  await Notifications.scheduleNotificationAsync({
    identifier: alert.id,
    content: {
      title: alert.severity === "critical" ? "Mac under heavy pressure" : "Mac under pressure",
      body: `${alert.summary}. ${alert.plan.summary}.`,
      categoryIdentifier: CATEGORY,
      data: { alertId: alert.id, quiet },
    },
    trigger: Platform.OS === "android" ? { channelId: CHANNEL } : null,
  });
};

export const dismissAlert = (id: string): Promise<void> => clearFromShade(isAlert(id));

export const forgetCalmAction = (): Promise<void> => Notifications.clearLastNotificationResponseAsync();

export const onCalmAction = (handler: () => void): (() => void) => {
  const handle = (response: Notifications.NotificationResponse) => {
    if (response.actionIdentifier !== CALM_ACTION) return;
    void Notifications.clearLastNotificationResponseAsync();
    handler();
  };
  const launchedBy = Notifications.getLastNotificationResponse();
  if (launchedBy !== null) handle(launchedBy);
  const subscription = Notifications.addNotificationResponseReceivedListener(handle);
  return () => subscription.remove();
};
