import { addActivityTokenListener, addTransferListener, cancelTransfer, downloadFile, dropSupported, summarizeDrop, uploadFile, uploadSlots } from "@vitals/tailnet/drop";

import type { DropEngine } from "./drops.ts";

export const dropEngine: DropEngine = {
  supported: dropSupported,
  upload: uploadFile,
  download: downloadFile,
  cancel: cancelTransfer,
  listen: addTransferListener,
  uploadSlots,
  summarize: summarizeDrop,
  onActivityToken: addActivityTokenListener,
};
