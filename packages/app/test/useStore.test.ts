import { describe, expect, test } from "bun:test";
import { type ConnectionState, Store } from "@vitals/client-runtime";
import { Hello, PROTOCOL_VERSION } from "@vitals/contracts";
import * as Schema from "effect/Schema";

import { selector } from "../src/state/useStore.ts";

const hello = Schema.decodeUnknownSync(Hello)({
  protocol: PROTOCOL_VERSION,
  mac: null,
  keepAwake: null,
  lastEventSeq: 0,
  alerts: [],
  serverTime: 1,
  scopes: ["read"],
});

const ready = (latencyMs: number): ConnectionState => ({ _tag: "Ready", hello, since: Date.now(), route: "lan", latencyMs });

const routeOf = (state: ConnectionState) => (state._tag === "Ready" ? { route: state.route, hello: state.hello } : null);

describe("selector", () => {
  test("a re-emitted Ready that selects to the same values keeps the last result", () => {
    const state = new Store<ConnectionState>(ready(5));
    const read = selector(state, routeOf);
    const first = read();
    state.set(ready(9));
    expect(read()).toBe(first);
  });

  test("a real change hands back the new value", () => {
    const state = new Store<ConnectionState>(ready(5));
    const read = selector(state, routeOf);
    read();
    state.set({ _tag: "Suspended" });
    expect(read()).toBeNull();
  });
});
