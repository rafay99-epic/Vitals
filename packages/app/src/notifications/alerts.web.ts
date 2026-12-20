import type { Alert } from "@vitals/contracts";

import type { PermissionState } from "./permission.ts";
import { alertTitle } from "./titles.ts";

export const notificationPermission = async (): Promise<PermissionState> => {
  if (!("Notification" in globalThis)) return "unsupported";
  return Notification.permission === "default" ? "prompt" : Notification.permission;
};

export const prepareNotifications = async (): Promise<boolean> => (await notificationPermission()) === "granted";

export const requestNotifications = async (): Promise<boolean> =>
  "Notification" in globalThis && (await Notification.requestPermission()) === "granted";

export const notifyAlert = async (alert: Alert, _quiet: boolean): Promise<void> => {
  if (!("Notification" in globalThis) || Notification.permission !== "granted") return;
  const notification = new Notification(alertTitle(alert), {
    body: alert.plan.actions.length > 0 ? `${alert.summary}. ${alert.plan.summary}.` : `${alert.summary}.`,
    tag: alert.id,
  });
  notification.addEventListener("click", () => globalThis.focus());
};

export const onAlertOpen = (_handler: () => void): (() => void) => () => {};

export const forgetCalmAction = async (): Promise<void> => {};

export const onCalmAction = (_handler: () => void): (() => void) => () => {};
