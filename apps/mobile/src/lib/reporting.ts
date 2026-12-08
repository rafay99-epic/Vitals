import * as Sentry from "@sentry/react-native";
import { Store } from "@vitals/client-runtime";
import { channel } from "@vitals/app/lib/variant.ts";
import { KEYCHAIN_OPTIONS } from "@vitals/app/persistence/credentials.ts";
import { clientLog } from "@vitals/app/state/clientLog.ts";
import type { ActivityLevel } from "@vitals/contracts";
import { scrubBreadcrumb, scrubEvent, scrubRecord, sentryDsn } from "@vitals/shared";
import * as SecureStore from "expo-secure-store";

import { scrubLog } from "./scrub.ts";

const KEY = "vitals.remote.errorReports";

const LOG: Record<ActivityLevel, (message: string, attributes: Record<string, unknown>) => void> = {
  debug: () => undefined,
  info: (message, attributes) => Sentry.logger.info(message, attributes),
  warn: (message, attributes) => Sentry.logger.warn(message, attributes),
  error: (message, attributes) => Sentry.logger.error(message, attributes),
};

const saved = (): boolean => {
  try {
    return SecureStore.getItem(KEY, KEYCHAIN_OPTIONS) !== "0";
  } catch {
    return true;
  }
};

export const errorReports = new Store<boolean>(saved());

let started = false;

const start = (): void => {
  if (started || __DEV__) return;
  started = true;
  Sentry.init({
    dsn: sentryDsn("remote", channel),
    environment: channel,
    sendDefaultPii: false,
    attachScreenshot: false,
    attachViewHierarchy: false,
    enableLogs: true,
    logsOrigin: "js",
    enableAutoConsoleLogs: false,
    beforeSend: (event) => (errorReports.get() ? scrubEvent(event) : null),
    beforeBreadcrumb: (crumb) => scrubBreadcrumb(crumb),
    beforeSendLog: (log) => (errorReports.get() ? scrubLog(log) : null),
  });
};

if (errorReports.get()) start();
const PRIVATE_TEXT = new Set(["client.ui.failure"]);

const CRUMB_LEVEL: Record<ActivityLevel, Sentry.SeverityLevel> = { debug: "debug", info: "info", warn: "warning", error: "error" };

clientLog.listen((event) => {
  if (!started || !errorReports.get() || event.kind === "client.app.fault") return;
  const data = PRIVATE_TEXT.has(event.kind) ? {} : scrubRecord(event.data);
  LOG[event.level](event.kind, data);
  // Connection steps ride along on any later crash or error, and the route tags every event.
  if (!event.kind.startsWith("client.conn.")) return;
  Sentry.addBreadcrumb({ category: "connection", message: event.kind, level: CRUMB_LEVEL[event.level], data });
  const route = event.data["route"];
  if (event.kind === "client.conn.ready" && typeof route === "string") Sentry.setTag("route", route);
  // Off the link there is no route: a crash while reconnecting must not carry the last session's.
  if (event.kind === "client.conn.state" && event.data["to"] !== "Ready") Sentry.setTag("route", "none");
});

export const setErrorReports = (on: boolean): void => {
  errorReports.set(on);
  void SecureStore.setItemAsync(KEY, on ? "1" : "0", KEYCHAIN_OPTIONS).catch(() => undefined);
  if (on) start();
  else if (started) {
    started = false;
    void Sentry.close();
  }
};
