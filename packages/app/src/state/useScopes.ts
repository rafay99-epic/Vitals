import type { ConnectionState } from "@vitals/client-runtime";
import type { Scope } from "@vitals/contracts";

import { useRemote } from "../connection/useRemote.ts";
import { helloOf, useConnection } from "./useVitals.ts";

const scopesOf = (state: ConnectionState) => helloOf(state)?.scopes ?? null;

/** The session's scopes while connected, else the ones saved at pairing. */
export const useScopes = (): ReadonlyArray<Scope> => {
  const remote = useRemote();
  return useConnection(scopesOf) ?? remote.credentials.scopes;
};
