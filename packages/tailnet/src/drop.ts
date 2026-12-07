import { NitroModules } from "react-native-nitro-modules";

import type { DropSummary, VitalsDrop } from "./specs/Tailnet.nitro.ts";

export type { DropSummary };

export interface DropEndpoint {
  readonly url: string;
  readonly pin: string | null;
  readonly tsnet: boolean;
}

export interface DropJob {
  readonly job: string;
  readonly title: string;
  readonly endpoints: ReadonlyArray<DropEndpoint>;
  readonly ticket: string;
  readonly dropId: string;
  readonly fileId: string;
  readonly size: number;
}

export interface UploadJob extends DropJob {
  readonly uri: string;
}

export interface DownloadJob extends DropJob {
  readonly name: string;
  readonly path: string | null;
  readonly mime: string | null;
}

export type TransferEvent =
  | { readonly type: "progress"; readonly job: string; readonly done: number; readonly total: number; readonly route: "lan" | "tailnet" }
  | { readonly type: "done"; readonly job: string; readonly sha256: string; readonly uri: string | null }
  | { readonly type: "error"; readonly job: string; readonly message: string; readonly retryable: boolean };

const native = NitroModules.createHybridObject<VitalsDrop>("VitalsDrop");

const transferListeners = new Set<(event: TransferEvent) => void>();
const tokenListeners = new Set<(dropId: string, token: string) => void>();

const emit = (event: TransferEvent) => transferListeners.forEach((listener) => listener(event));

native.listen(
  (job, done, total, route) => emit({ type: "progress", job, done, total, route }),
  (job, sha256, uri) => emit({ type: "done", job, sha256, uri: uri ?? null }),
  (job, message, retryable) => emit({ type: "error", job, message, retryable }),
  (dropId, token) => tokenListeners.forEach((listener) => listener(dropId, token)),
);

export const dropSupported = true;

export const canInstallApps = native.canInstallApps;

/** Uploads the native engine takes at once. The iPhone hands them all to iOS's background uploader, so it takes many. */
export const uploadSlots = native.uploadSlots;

export const summarizeDrop = (summary: DropSummary): void => native.summarize(summary);

export const uploadFile = (job: UploadJob): Promise<void> => native.upload(JSON.stringify(job));

export const downloadFile = (job: DownloadJob): Promise<void> => native.download(JSON.stringify(job));

export const cancelTransfer = (job: string): Promise<void> => native.cancel(job);

export const installApk = (uri: string): Promise<void> => native.installApk(uri);

export const openFile = (uri: string, mime: string | null): Promise<void> => native.openFile(uri, mime ?? undefined);

export const addTransferListener = (listener: (event: TransferEvent) => void): (() => void) => {
  transferListeners.add(listener);
  return () => transferListeners.delete(listener);
};

/** Each Live Activity's push token, which goes to the Mac so it can move the activity while the app sleeps. iPhone only. */
export const addActivityTokenListener = (listener: (dropId: string, token: string) => void): (() => void) => {
  tokenListeners.add(listener);
  return () => tokenListeners.delete(listener);
};
