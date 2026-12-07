import { PROTOCOL_VERSION } from "@vitals/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { Bridge } from "../bridge/Bridge.ts";

const OUT_OF_STEP_QUIET_MS = 10 * 60_000;
const NOTICES_PER_MINUTE = 3;
const REMEMBERED = 200;

export const sideToUpdate = (phoneProtocol: number): "phone" | "mac" => (phoneProtocol > PROTOCOL_VERSION ? "mac" : "phone");

const decodeVersion = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Struct({ v: Schema.Number })));

export const protocolOf = (text: string): number | null => {
  const decoded = decodeVersion(text);
  return decoded._tag === "Some" ? decoded.value.v : null;
};

export const quietGate = (quietMs = OUT_OF_STEP_QUIET_MS) => {
  const last = new Map<string, number>();
  const recent: Array<number> = [];
  return (key: string, now = Date.now()): boolean => {
    const previous = last.get(key);
    if (previous !== undefined && now - previous < quietMs) return false;
    while (recent.length > 0 && (recent[0] ?? now) <= now - 60_000) recent.shift();
    if (recent.length >= NOTICES_PER_MINUTE) return false;
    recent.push(now);
    if (last.size >= REMEMBERED) {
      for (const [seen, at] of last) if (now - at >= quietMs) last.delete(seen);
    }
    last.set(key, now);
    return true;
  };
};

export class OutOfStep extends Context.Service<
  OutOfStep,
  { readonly notice: (key: string, phone: string, update: "phone" | "mac") => Effect.Effect<void> }
>()("@vitals/gateway/OutOfStep") {}

export const layer = Layer.effect(
  OutOfStep,
  Effect.gen(function* () {
    const bridge = yield* Bridge;
    const gate = quietGate();
    return {
      notice: (key, phone, update) => (gate(key) ? bridge.send({ t: "phoneOutOfStep", phone: phone.slice(0, 40), update }) : Effect.void),
    };
  }),
);
