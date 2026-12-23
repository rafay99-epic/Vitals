import { useRemote } from "@vitals/app/connection/useRemote.ts";
import { useState } from "react";

import { Button, Note, TextField } from "../../kit/parts.tsx";
import { sheet, SheetActions, SheetCancel, SheetTitle } from "../../kit/sheet.tsx";
import { send } from "../../lib/remote.ts";

const LINK = /^https?:\/\/\S+$/;

/** Open a link in the Mac's default browser. */
export function LinkSheet() {
  const remote = useRemote();
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const valid = LINK.test(url.trim());
  const open = () => {
    if (!valid || busy) return;
    setBusy(true);
    void send(remote, { _tag: "OpenUrl", url: url.trim() }, "Opened on your Mac").then((ok) => {
      setBusy(false);
      if (ok) sheet.close();
    });
  };
  return (
    <>
      <SheetTitle title="Open a link" detail="Opens in your Mac's default browser" />
      <TextField value={url} onChangeText={setUrl} placeholder="https://" keyboardType="url" autoFocus onSubmit={open} />
      {url.length > 0 && !valid ? <Note>Use a full link that starts with http or https</Note> : null}
      <SheetActions>
        <Button label="Open on your Mac" disabled={!valid} busy={busy} onPress={open} />
        <SheetCancel />
      </SheetActions>
    </>
  );
}
